package studio

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/istudio/server/internal/idgen"
)

const traceDBTimeout = 750 * time.Millisecond

const (
	traceRunning     = "running"
	traceSucceeded   = "succeeded"
	traceFailed      = "failed"
	traceCancelled   = "cancelled"
	traceInterrupted = "interrupted"
)

// Trace writes are best-effort. They do not own generation, delivery, a worker
// lease or credit settlement. A step is opened before work and closed even if
// the work context was cancelled. No unbounded background writes are spawned.
type generationTrace struct {
	server   *Service
	id       string
	last     string
	model    string
	secret   string // in memory only; scrubs the selected provider's credential
	input    any
	failed   bool
	provider bool
	warned   bool
}

type generationTraceKey uint8

const (
	traceRecorderKey generationTraceKey = iota
	tracePositionKey
)

type traceEvidence struct {
	ErrorCode         string         `json:"errorCode,omitempty"`
	ErrorMessage      string         `json:"errorMessage,omitempty"`
	HTTPStatus        int            `json:"httpStatus,omitempty"`
	ProviderRequestID string         `json:"providerRequestId,omitempty"`
	Method            string         `json:"method,omitempty"`
	Path              string         `json:"path,omitempty"`
	Protocol          string         `json:"protocol,omitempty"`
	Model             string         `json:"model,omitempty"`
	Channel           string         `json:"channel,omitempty"`
	TimeoutMS         int64          `json:"timeoutMs,omitempty"`
	Details           map[string]any `json:"details,omitempty"`
}

type traceSpan struct {
	trace    *generationTrace
	id       string
	stage    string
	started  time.Time
	evidence traceEvidence
}

func generationTraceFrom(ctx context.Context) *generationTrace {
	trace, _ := ctx.Value(traceRecorderKey).(*generationTrace)
	return trace
}

func withGenerationTrace(ctx context.Context, trace *generationTrace) context.Context {
	if trace == nil {
		return ctx
	}
	return context.WithValue(ctx, traceRecorderKey, trace)
}

func withTracePosition(ctx context.Context, position int) context.Context {
	if generationTraceFrom(ctx) == nil {
		return ctx
	}
	return context.WithValue(ctx, tracePositionKey, position)
}

func traceWriteContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), traceDBTimeout)
}

func (tr *generationTrace) warn(ctx context.Context, stage string) {
	if tr != nil && !tr.warned {
		tr.warned = true
		slog.WarnContext(ctx, "generation trace capture incomplete", "trace_id", tr.id, "stage", stage)
	}
}

const insertGenerationTraceSQL = `INSERT INTO generation_traces
	(id,user_id,kind,feature,task_id,reverse_task_id,status,model_name,started_at,input_encrypted,payload_expires_at)
	VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$9::timestamptz+interval '7 days')`

func (s *Service) newTextGenerationTrace(ctx context.Context, uid, feature string, started time.Time) *generationTrace {
	if s.db == nil || uid == "" {
		return nil
	}
	tr := &generationTrace{server: s, id: idgen.New()}
	write, cancel := traceWriteContext(ctx)
	defer cancel()
	if _, err := s.db.ExecContext(write, insertGenerationTraceSQL, tr.id, uid, "text", feature, nil, nil, "processing", "", started, nil); err != nil {
		tr.warn(ctx, "start")
		return nil
	}
	return tr
}

// Register the initial nodes before a queued job is visible to another Worker.
// A trace-specific database error can roll back to the savepoint without
// changing the reservation or job. Loss of the transaction connection itself
// is still handled by the caller's normal commit/error path.
func (s *Service) recordQueuedGenerationTrace(ctx context.Context, tx *sql.Tx, id, uid, kind, feature, model string, received time.Time, input any) {
	var task, reverse any
	if kind == "image" {
		task = id
	} else {
		reverse = id
	}
	admitted := time.Now()
	sealed := s.sealTracePayload(id+":input", input, "")
	tr := &generationTrace{server: s, id: id}
	write, cancel := traceWriteContext(ctx)
	defer cancel()
	if _, err := tx.ExecContext(write, `SAVEPOINT capture_generation_trace`); err != nil {
		tr.warn(ctx, "start")
		return
	}
	_, err := tx.ExecContext(write, `WITH root AS (`+insertGenerationTraceSQL+` RETURNING id)
		INSERT INTO generation_trace_steps(id,trace_id,depends_on,stage,state,started_at,finished_at,elapsed_ms)
		SELECT n.id,root.id,n.parent,n.stage,n.state,n.started,n.finished,n.elapsed FROM root CROSS JOIN (VALUES
			(1,$11::text,NULL::text,'received','succeeded',$9::timestamptz,$9::timestamptz,0::bigint),
			(2,$12::text,$11::text,'admission','succeeded',$9::timestamptz,$14::timestamptz,$15::bigint),
			(3,$13::text,$12::text,'queue','running',$14::timestamptz,NULL::timestamptz,NULL::bigint)
		) AS n(ordinal,id,parent,stage,state,started,finished,elapsed) ORDER BY n.ordinal`,
		id, uid, kind, feature, task, reverse, "queued", safeTraceText(model, "", 256), received, sealed,
		idgen.New(), idgen.New(), idgen.New(), admitted, max(0, admitted.Sub(received).Milliseconds()))
	if err != nil {
		tr.warn(ctx, "start")
		rollback, stop := traceWriteContext(ctx)
		defer stop()
		// The outer commit reports a failure if the transaction could not be recovered.
		if _, rollbackErr := tx.ExecContext(rollback, `ROLLBACK TO SAVEPOINT capture_generation_trace`); rollbackErr != nil {
			slog.WarnContext(ctx, "generation trace savepoint rollback failed", "trace_id", id)
		}
	}
}

func (s *Service) loadGenerationTrace(ctx context.Context, id string) (*generationTrace, *traceSpan) {
	if s.db == nil {
		return nil, nil
	}
	tr := &generationTrace{server: s, id: id}
	var stage, state string
	var started sql.NullTime
	var evidence []byte
	write, cancel := traceWriteContext(ctx)
	defer cancel()
	err := s.db.QueryRowContext(write, `SELECT COALESCE(n.id,''),COALESCE(n.stage,''),COALESCE(n.state,''),n.started_at,g.model_name,COALESCE(n.evidence,'{}'::jsonb)
		FROM generation_traces g LEFT JOIN LATERAL
		(SELECT id,stage,state,started_at,evidence FROM generation_trace_steps WHERE trace_id=g.id ORDER BY sequence DESC LIMIT 1)n ON true
		WHERE g.id=$1 AND g.finished_at IS NULL`, id).Scan(&tr.last, &stage, &state, &started, &tr.model, &evidence)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			tr.warn(ctx, "resume")
		}
		return nil, nil
	}
	if stage != "queue" || state != traceRunning || !started.Valid {
		return tr, nil
	}
	span := &traceSpan{trace: tr, id: tr.last, stage: stage, started: started.Time}
	if err := json.Unmarshal(evidence, &span.evidence); err != nil {
		tr.warn(ctx, stage)
		return tr, nil
	}
	return tr, span
}

func (s *Service) resumeGenerationTrace(ctx context.Context, id string, recovery bool) *generationTrace {
	tr, queue := s.loadGenerationTrace(ctx, id)
	if tr == nil {
		return nil
	}
	if queue != nil {
		queue.finish(ctx, traceSucceeded, "", "", nil)
	} else if recovery {
		// The old lease no longer owns the work. Its final upstream outcome is
		// unknown if the last step was left open; do not claim it timed out.
		write, cancel := traceWriteContext(ctx)
		_, err := s.db.ExecContext(write, `UPDATE generation_trace_steps SET state='interrupted',finished_at=now(),
			evidence=evidence||'{"errorCode":"worker_interrupted","errorMessage":"执行中断，未采集到该步骤的结束结果"}'::jsonb
			WHERE trace_id=$1 AND state='running'`, id)
		cancel()
		if err != nil {
			tr.warn(ctx, "recovery")
		}
		tr.start(ctx, "recovery", traceEvidence{}, nil).finish(ctx, traceSucceeded, "", "", nil)
	}
	return tr
}

func (tr *generationTrace) start(ctx context.Context, stage string, evidence traceEvidence, request any) *traceSpan {
	return tr.startAt(ctx, stage, time.Now(), evidence, request)
}

func (tr *generationTrace) startAt(ctx context.Context, stage string, started time.Time, evidence traceEvidence, request any) *traceSpan {
	if tr == nil {
		return nil
	}
	if stage == "provider" {
		tr.provider = true
		if evidence.Model != "" {
			tr.model = evidence.Model
		}
	}
	if tr.warned {
		return nil
	}
	span := &traceSpan{trace: tr, id: idgen.New(), stage: stage, started: started, evidence: evidence}
	position, _ := ctx.Value(tracePositionKey).(int)
	data, _ := json.Marshal(evidence)
	sealed := tr.server.sealTracePayload(span.id+":request", request, tr.secret)
	write, cancel := traceWriteContext(ctx)
	defer cancel()
	result, err := tr.server.db.ExecContext(write, `INSERT INTO generation_trace_steps
		(id,trace_id,depends_on,stage,state,position,started_at,evidence,request_encrypted)
		SELECT $1,id,NULLIF($2,''),$3,'running',$4,$5,$6::jsonb,
		CASE WHEN NOT payload_purged AND payload_expires_at>now() THEN $7::text END FROM generation_traces
		WHERE id=$8 AND finished_at IS NULL`, span.id, tr.last, stage, position, started, data, sealed, tr.id)
	if err != nil {
		tr.warn(ctx, stage)
		return nil
	}
	if rows, err := result.RowsAffected(); err != nil || rows != 1 {
		return nil
	}
	tr.last = span.id
	return span
}

func (sp *traceSpan) finish(ctx context.Context, state, code, message string, response any) {
	if sp == nil {
		return
	}
	end := time.Now()
	sp.evidence.ErrorCode, sp.evidence.ErrorMessage = code, message
	if state == traceFailed || state == traceCancelled || state == traceInterrupted {
		sp.trace.failed = true
	}
	data, _ := json.Marshal(sp.evidence)
	sealed := sp.trace.server.sealTracePayload(sp.id+":response", response, sp.trace.secret)
	write, cancel := traceWriteContext(ctx)
	defer cancel()
	_, err := sp.trace.server.db.ExecContext(write, `UPDATE generation_trace_steps n
		SET state=$2,finished_at=$3,elapsed_ms=$4,evidence=$5::jsonb,
		response_encrypted=CASE WHEN NOT g.payload_purged AND g.payload_expires_at>now() THEN $6::text END
		FROM generation_traces g WHERE n.id=$1 AND n.trace_id=g.id AND n.state='running'`,
		sp.id, state, end, max(0, end.Sub(sp.started).Milliseconds()), data, sealed)
	if err != nil {
		sp.trace.warn(ctx, sp.stage)
	}
}

func (tr *generationTrace) finish(ctx context.Context, status, message string, result any) {
	if tr == nil {
		return
	}
	input := tr.server.sealTracePayload(tr.id+":input", tr.input, tr.secret)
	output := tr.server.sealTracePayload(tr.id+":result", result, tr.secret)
	write, cancel := traceWriteContext(ctx)
	defer cancel()
	_, err := tr.server.db.ExecContext(write, `UPDATE generation_traces g
		SET status=$2,finished_at=now(),error_message=$3,model_name=COALESCE(NULLIF($4,''),model_name),
		input_encrypted=CASE WHEN NOT payload_purged AND payload_expires_at>now() THEN COALESCE($5,input_encrypted) END,
		result_encrypted=CASE WHEN NOT payload_purged AND payload_expires_at>now() THEN $6::text END
		WHERE id=$1 AND finished_at IS NULL
		AND (task_id IS NULL OR EXISTS(SELECT 1 FROM generation_tasks t WHERE t.id=g.task_id AND t.status=$2))
		AND (reverse_task_id IS NULL OR EXISTS(SELECT 1 FROM prompt_reverse_tasks t WHERE t.id=g.reverse_task_id AND t.status=$2))`,
		tr.id, status, message, tr.model, input, output)
	if err != nil {
		tr.warn(ctx, "finish")
	}
}

func traceInput(ctx context.Context, input any) {
	if tr := generationTraceFrom(ctx); tr != nil {
		tr.input = input
	}
}

// These handlers return one JSON response, not SSE. Observe application output
// separately from provider output, without intercepting or rereading HTTP bodies.
type traceTextReply struct {
	http.ResponseWriter
	status   int
	code     string
	result   any
	writeErr error
}

func (w *traceTextReply) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *traceTextReply) Write(data []byte) (int, error) {
	n, err := w.ResponseWriter.Write(data)
	if err != nil {
		w.writeErr = err
	}
	return n, err
}

func (s *Service) observeText(w http.ResponseWriter, r *http.Request, uid, feature string) (http.ResponseWriter, *http.Request, func()) {
	started := time.Now()
	tr := s.newTextGenerationTrace(r.Context(), uid, feature, started)
	if tr == nil {
		return w, r, func() {}
	}
	ctx := withGenerationTrace(r.Context(), tr)
	tr.startAt(ctx, "received", started, traceEvidence{}, nil).finish(ctx, traceSucceeded, "", "", nil)
	reply := &traceTextReply{ResponseWriter: w}
	return reply, r.WithContext(ctx), func() {
		switch {
		case errors.Is(ctx.Err(), context.Canceled):
			tr.start(ctx, "output", traceEvidence{}, nil).finish(ctx, traceCancelled, "request_cancelled", "请求已取消或连接已断开", nil)
			tr.finish(ctx, "cancelled", "请求已取消或连接已断开", nil)
		case reply.writeErr != nil:
			tr.start(ctx, "output", traceEvidence{}, nil).finish(ctx, traceFailed, "response_write_failed", "应用响应写入失败", nil)
			tr.finish(ctx, "failed", "应用响应写入失败", nil)
		case reply.status >= 200 && reply.status < 300:
			tr.start(ctx, "output", traceEvidence{Details: map[string]any{"applicationHttpStatus": reply.status}}, nil).finish(ctx, traceSucceeded, "", "", nil)
			tr.finish(ctx, "succeeded", "", reply.result)
		case reply.status == 0:
			tr.start(ctx, "output", traceEvidence{}, nil).finish(ctx, traceInterrupted, "request_interrupted", "未采集到应用响应", nil)
			tr.finish(ctx, "failed", "请求执行中断", nil)
		default:
			message := "应用未能完成请求"
			if !tr.failed {
				stage := "admission"
				message = "请求未通过应用检查，未调用上游"
				if tr.provider {
					stage, message = "validate", "上游已返回，应用校验或解析未通过"
				}
				tr.start(ctx, stage, traceEvidence{Details: map[string]any{"applicationHttpStatus": reply.status}}, nil).
					finish(ctx, traceFailed, reply.code, message, nil)
			}
			tr.finish(ctx, "failed", message, nil)
		}
	}
}

func (s *Service) pruneGenerationTraces(ctx context.Context) error {
	// Batch cleanup. Reads enforce the expiry separately, even if this job is
	// delayed. Clear child and parent snapshots within the same transaction.
	_, err := s.db.ExecContext(ctx, `WITH expired AS (
		SELECT id FROM generation_traces WHERE NOT payload_purged AND payload_expires_at<=now()
		ORDER BY payload_expires_at,id LIMIT 250 FOR UPDATE SKIP LOCKED
	), children AS (
		UPDATE generation_trace_steps SET request_encrypted=NULL,response_encrypted=NULL
		WHERE trace_id IN (SELECT id FROM expired)
	)
	UPDATE generation_traces SET input_encrypted=NULL,result_encrypted=NULL,payload_purged=true
	WHERE id IN (SELECT id FROM expired)`)
	if err != nil {
		return fmt.Errorf("purging generation trace payloads: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `DELETE FROM generation_traces WHERE id IN
		(SELECT id FROM generation_traces WHERE started_at<=now()-interval '30 days' ORDER BY started_at LIMIT 250 FOR UPDATE SKIP LOCKED)`)
	if err != nil {
		return fmt.Errorf("purging generation traces: %w", err)
	}
	return nil
}
