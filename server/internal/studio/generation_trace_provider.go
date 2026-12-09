package studio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync/atomic"
	"time"
)

func traceChannel(endpoint endpointConfig) string {
	if endpoint.Name != "" {
		return endpoint.Name
	}
	return endpoint.ID
}

type providerTrace struct {
	trace   *generationTrace
	span    *traceSpan
	written atomic.Bool
	status  int
	state   string
	code    string
	message string
	body    map[string]any
}

func observeProviderRequest(req *http.Request, protocol, path, model, channel, key string, timeout time.Duration, request any) (*http.Request, *providerTrace) {
	tr := generationTraceFrom(req.Context())
	if tr == nil {
		return req, nil
	}
	tr.secret = key
	p := &providerTrace{trace: tr}
	// Use only the known protocol path, including its version when applicable.
	// Do not retain a configured host or custom base path (which may be private).
	if path == "/chat/completions" && strings.HasSuffix(req.URL.EscapedPath(), "/v1"+path) {
		path = "/v1" + path
	}
	if key != "" {
		path = strings.ReplaceAll(path, url.PathEscape(key), traceRedacted)
	}
	p.span = tr.start(req.Context(), "provider", traceEvidence{
		Method: req.Method, Path: safeTraceText(path, key, 320), Protocol: protocol,
		Model: safeTraceText(model, key, 256), Channel: safeTraceText(channel, key, 256), TimeoutMS: timeout.Milliseconds(),
	}, request)
	ctx := httptrace.WithClientTrace(req.Context(), &httptrace.ClientTrace{WroteRequest: func(info httptrace.WroteRequestInfo) {
		if info.Err == nil {
			p.written.Store(true)
		}
	}})
	return req.WithContext(ctx), p
}

func (p *providerTrace) received(resp *http.Response) {
	if p == nil {
		return
	}
	p.status = resp.StatusCode
	if p.span == nil {
		return
	}
	p.span.evidence.HTTPStatus = resp.StatusCode
	for _, header := range []string{"X-Request-Id", "Request-Id", "X-Goog-Request-Id", "X-Correlation-Id"} {
		if id := safeTraceCode(resp.Header.Get(header), p.trace.secret); id != "" {
			p.span.evidence.ProviderRequestID = id
			break
		}
	}
}

func (p *providerTrace) detail(k string, v any) {
	if p == nil || p.span == nil {
		return
	}
	if p.span.evidence.Details == nil {
		p.span.evidence.Details = make(map[string]any)
	}
	p.span.evidence.Details[k] = v
}

func providerTransportFailure(err error, written, received bool) (state, code, message, phase string) {
	phase = "request"
	if received {
		phase = "response_body"
	} else if written {
		phase = "response_headers"
	}
	var dns *net.DNSError
	if errors.As(err, &dns) {
		phase = "dns"
	}
	if errors.Is(err, context.Canceled) {
		return traceCancelled, "provider_cancelled", "上游调用已取消或中断", phase
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		switch phase {
		case "response_headers":
			message = "等待第三方响应头超时（未收到 HTTP 响应头）"
		case "response_body":
			message = "已收到第三方响应头，读取响应体超时"
		case "dns":
			message = "解析第三方域名超时"
		default:
			message = "第三方调用超过本服务等待时限（未收到 HTTP 响应头）"
		}
		return traceFailed, "provider_timeout", message, phase
	}
	if dns != nil {
		return traceFailed, "provider_dns_failed", "第三方域名解析失败", phase
	}
	if received {
		return traceFailed, "provider_response_read_failed", "读取第三方响应失败", phase
	}
	return traceFailed, "provider_network_failed", "第三方请求连接或传输失败（未收到 HTTP 响应头）", phase
}

func (p *providerTrace) transportError(err error) {
	if p == nil {
		return
	}
	if p.status >= http.StatusMultipleChoices {
		p.httpError(nil)
		p.detail("responseReadFailed", true)
		return
	}
	state, code, message, phase := providerTransportFailure(err, p.written.Load(), p.status != 0)
	p.state, p.code, p.message = state, code, message
	p.detail("phase", phase)
}

func (p *providerTrace) failure(code, message string) {
	if p != nil {
		p.state, p.code, p.message = traceFailed, code, message
	}
}

func (p *providerTrace) httpError(raw []byte) {
	if p == nil {
		return
	}
	code, label := "provider_http_error", "第三方接口返回异常"
	switch p.status {
	case http.StatusTooManyRequests:
		code, label = "provider_rate_limited", "第三方限流或额度不足"
	case http.StatusUnauthorized, http.StatusForbidden:
		code, label = "provider_auth_failed", "第三方授权失败"
	case http.StatusGatewayTimeout:
		code, label = "provider_gateway_timeout", "第三方网关返回超时"
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		code, label = "provider_request_rejected", "第三方拒绝了请求参数或内容"
	case http.StatusNotFound:
		code, label = "provider_resource_missing", "第三方接口或模型不存在"
	}
	p.failure(code, fmt.Sprintf("%s（HTTP %d）", label, p.status))
	p.errorMetadata(raw)
}

func (p *providerTrace) errorMetadata(raw []byte) {
	// Error messages and unknown fields may contain credentials or signed URLs.
	// Retain just validated identifiers from a small structured error object.
	if p == nil || len(raw) == 0 || len(raw) > 64<<10 {
		return
	}
	var payload struct {
		Error struct {
			Code   json.RawMessage `json:"code"`
			Type   string          `json:"type"`
			Status string          `json:"status"`
		} `json:"error"`
		RequestID string `json:"request_id"`
	}
	if json.Unmarshal(raw, &payload) != nil {
		return
	}
	var code string
	if json.Unmarshal(payload.Error.Code, &code) != nil {
		var number int
		if json.Unmarshal(payload.Error.Code, &number) == nil && number != 0 {
			code = fmt.Sprint(number)
		}
	}
	for _, field := range []struct{ name, value string }{
		{"upstreamCode", code}, {"upstreamType", payload.Error.Type}, {"upstreamStatus", payload.Error.Status},
	} {
		if value := safeTraceCode(field.value, p.trace.secret); value != "" {
			p.detail(field.name, value)
		}
	}
	if p.span != nil && p.span.evidence.ProviderRequestID == "" {
		p.span.evidence.ProviderRequestID = safeTraceCode(payload.RequestID, p.trace.secret)
	}
}

func (p *providerTrace) finish(ctx context.Context, err error) {
	if p == nil {
		return
	}
	if p.state == "" {
		switch {
		case err == nil:
			p.state = traceSucceeded
		case p.status >= http.StatusMultipleChoices:
			p.httpError(nil)
		default:
			p.failure("provider_invalid_result", "第三方未返回可解析的有效结果")
		}
	}
	if p.state != traceSucceeded {
		p.trace.failed = true
	}
	var response any
	if p.body != nil {
		response = p.body
	}
	p.span.finish(ctx, p.state, p.code, p.message, response)
}
