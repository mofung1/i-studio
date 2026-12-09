package studio

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

type adminGenerationRecord struct {
	ID             string          `json:"id"`
	Kind           string          `json:"kind"`
	Feature        string          `json:"feature"`
	Username       string          `json:"username"`
	Status         string          `json:"status"`
	CreatedAt      time.Time       `json:"createdAt"`
	ErrorMessage   string          `json:"errorMessage"`
	ModelName      string          `json:"modelName"`
	Reserved       int64           `json:"reserved"`
	Charged        int64           `json:"charged"`
	Refunded       int64           `json:"refunded"`
	Settled        bool            `json:"settled"`
	AspectRatio    string          `json:"aspectRatio,omitempty"`
	Resolution     string          `json:"resolution,omitempty"`
	RequestedCount int             `json:"requestedCount,omitempty"`
	ResultDetails  json.RawMessage `json:"resultDetails,omitempty"`
}

type adminTraceImage struct {
	ID          string `json:"id"`
	Position    *int   `json:"position,omitempty"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	ContentPath string `json:"contentPath"`
}

type adminTraceStep struct {
	ID         string          `json:"id"`
	DependsOn  string          `json:"dependsOn,omitempty"`
	Stage      string          `json:"stage"`
	State      string          `json:"state"`
	Position   int             `json:"position,omitempty"`
	StartedAt  time.Time       `json:"startedAt"`
	FinishedAt *time.Time      `json:"finishedAt,omitempty"`
	ElapsedMS  *int64          `json:"elapsedMs,omitempty"`
	Request    json.RawMessage `json:"request,omitempty"`
	Response   json.RawMessage `json:"response,omitempty"`
	traceEvidence
}

type adminGenerationTraceDetail struct {
	Record         adminGenerationRecord `json:"record"`
	TraceID        string                `json:"traceId,omitempty"`
	Availability   string                `json:"availability"`
	PayloadExpired bool                  `json:"payloadExpired,omitempty"`
	StartedAt      *time.Time            `json:"startedAt,omitempty"`
	FinishedAt     *time.Time            `json:"finishedAt,omitempty"`
	Input          json.RawMessage       `json:"input,omitempty"`
	Result         json.RawMessage       `json:"result,omitempty"`
	Steps          []adminTraceStep      `json:"steps"`
	Images         []adminTraceImage     `json:"images"`
}

const imageGenerationRecordsSQL = `SELECT t.id,t.user_id,'image'::text AS kind,
	COALESCE(NULLIF(t.input->>'taskType',''),'image_generation') AS feature,t.status,t.created_at,
	COALESCE(t.error_message,'') AS error_message,COALESCE(c.model_name,t.input->>'model','') AS model_name,
	COALESCE(c.unit_price*c.quantity,0) AS reserved,COALESCE(c.charged,0) AS charged,COALESCE(c.refunded,0) AS refunded,
	COALESCE(c.settled,true) AS settled,COALESCE(t.input->>'aspectRatio','') AS aspect_ratio,
	COALESCE(t.input->>'resolution','') AS resolution,COALESCE(c.quantity,0) AS requested_count
	FROM generation_tasks t LEFT JOIN generation_charges c ON c.task_id=t.id`

const textGenerationRecordsSQL = `SELECT g.id,g.user_id,g.kind,g.feature,
	CASE WHEN r.id IS NULL AND g.status='processing' AND g.started_at<now()-interval '15 minutes' THEN 'interrupted'
		ELSE COALESCE(r.status,g.status) END AS status,g.started_at AS created_at,
	CASE WHEN r.id IS NULL AND g.status='processing' AND g.started_at<now()-interval '15 minutes'
		THEN '应用未记录终态，执行结果未知' ELSE COALESCE(NULLIF(r.error_message,''),g.error_message) END AS error_message,
	g.model_name,0::bigint AS reserved,0::bigint AS charged,0::bigint AS refunded,true AS settled,
	'' AS aspect_ratio,'' AS resolution,0 AS requested_count
	FROM generation_traces g LEFT JOIN prompt_reverse_tasks r ON r.id=g.reverse_task_id
	WHERE g.kind='text' AND g.started_at>now()-interval '30 days'`

const generationRecordsFields = `g.id,g.kind,g.feature,u.username,g.status,g.created_at,g.error_message,g.model_name,
	g.reserved,g.charged,g.refunded,g.settled,g.aspect_ratio,g.resolution,g.requested_count,
	COALESCE((SELECT jsonb_agg(jsonb_build_object('width',a.width,'height',a.height,'elapsedMs',d.elapsed_ms)
		ORDER BY d.position NULLS LAST,a.created_at,a.id) FROM assets a
		LEFT JOIN generation_deliveries d ON d.task_id=a.task_id AND d.asset_id=a.id
		WHERE g.kind='image' AND a.task_id=g.id AND a.user_id=g.user_id),'[]'::jsonb)`

func adminGenerationRecordSources(kind string) string {
	switch kind {
	case "image":
		return imageGenerationRecordsSQL
	case "text":
		return textGenerationRecordsSQL
	case "all":
		return imageGenerationRecordsSQL + " UNION ALL " + textGenerationRecordsSQL
	default:
		return ""
	}
}

func scanAdminGenerationRecord(row interface{ Scan(...any) error }) (adminGenerationRecord, error) {
	var record adminGenerationRecord
	err := row.Scan(&record.ID, &record.Kind, &record.Feature, &record.Username, &record.Status, &record.CreatedAt, &record.ErrorMessage,
		&record.ModelName, &record.Reserved, &record.Charged, &record.Refunded, &record.Settled, &record.AspectRatio, &record.Resolution,
		&record.RequestedCount, &record.ResultDetails)
	return record, err
}

func (s *Service) adminGenerationRecords(w http.ResponseWriter, r *http.Request, kind string) {
	source := adminGenerationRecordSources(kind)
	if source == "" {
		s.error(w, 400, "GENERATION_KIND_INVALID", "生成类型不正确")
		return
	}
	from := ` FROM (` + source + `) g JOIN users u ON u.id=g.user_id`
	tx, page, err := s.beginAdminPage(r, `SELECT count(*)`+from)
	if err != nil {
		s.adminGenerationReadError(w)
		return
	}
	defer tx.Rollback()
	order := adminSortOrder(r, map[string]string{"createdAt": "g.created_at", "username": "u.username", "status": "g.status", "reserved": "g.reserved", "charged": "g.charged", "refunded": "g.refunded"}, "g.created_at DESC")
	rows, err := tx.QueryContext(r.Context(), `SELECT `+generationRecordsFields+from+` ORDER BY `+order+`,g.id DESC,g.kind LIMIT $1 OFFSET $2`, page.PageSize, page.offset())
	if err != nil {
		s.adminGenerationReadError(w)
		return
	}
	defer rows.Close()
	items := []adminGenerationRecord{}
	for rows.Next() {
		item, err := scanAdminGenerationRecord(rows)
		if err != nil {
			s.adminGenerationReadError(w)
			return
		}
		items = append(items, item)
	}
	if rows.Err() != nil || rows.Close() != nil || tx.Commit() != nil {
		s.adminGenerationReadError(w)
		return
	}
	s.json(w, 200, page.response("tasks", items))
}

func (s *Service) adminGenerationReadError(w http.ResponseWriter) {
	s.error(w, http.StatusInternalServerError, "GENERATION_TRACE_READ_FAILED", "生成记录读取失败，请稍后重试")
}

func (s *Service) adminGenerationTrace(w http.ResponseWriter, r *http.Request, kind, id string) {
	if (kind != "image" && kind != "text") || len(id) > 128 || id == "" {
		s.error(w, 404, "GENERATION_RECORD_NOT_FOUND", "生成记录不存在")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		s.adminGenerationReadError(w)
		return
	}
	defer tx.Rollback()
	source := adminGenerationRecordSources(kind)
	record, err := scanAdminGenerationRecord(tx.QueryRowContext(ctx, `SELECT `+generationRecordsFields+` FROM (`+source+`) g JOIN users u ON u.id=g.user_id WHERE g.id=$1`, id))
	if errors.Is(err, sql.ErrNoRows) {
		s.error(w, 404, "GENERATION_RECORD_NOT_FOUND", "生成记录不存在")
		return
	}
	if err != nil {
		s.adminGenerationReadError(w)
		return
	}
	detail := adminGenerationTraceDetail{Record: record, Availability: "unrecorded", Steps: []adminTraceStep{}, Images: []adminTraceImage{}}
	if kind == "image" {
		detail.Images, err = readAdminTraceImages(ctx, tx, id)
		if err != nil {
			s.adminGenerationReadError(w)
			return
		}
	}
	if err = s.readAdminTrace(ctx, tx, kind, id, &detail); err != nil || tx.Commit() != nil {
		s.adminGenerationReadError(w)
		return
	}
	s.json(w, http.StatusOK, detail)
}

func (s *Service) readAdminTrace(ctx context.Context, tx *sql.Tx, kind, id string, detail *adminGenerationTraceDetail) error {
	var input, output *string
	var pastRetention bool
	err := tx.QueryRowContext(ctx, `SELECT started_at,finished_at,
		payload_purged OR payload_expires_at<=now(),started_at<=now()-interval '30 days',
		CASE WHEN NOT payload_purged AND payload_expires_at>now() THEN input_encrypted END,
		CASE WHEN NOT payload_purged AND payload_expires_at>now() THEN result_encrypted END
		FROM generation_traces WHERE id=$1 AND kind=$2`, id, kind).
		Scan(&detail.StartedAt, &detail.FinishedAt, &detail.PayloadExpired, &pastRetention, &input, &output)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if pastRetention {
		detail.Availability = "expired"
		return nil
	}
	detail.Availability, detail.TraceID = "available", id
	detail.Input = s.openTracePayload(id+":input", input)
	detail.Result = s.openTracePayload(id+":result", output)
	rows, err := tx.QueryContext(ctx, `SELECT id,COALESCE(depends_on,''),stage,state,position,started_at,finished_at,elapsed_ms,evidence,
		CASE WHEN NOT $2::boolean THEN request_encrypted END,CASE WHEN NOT $2::boolean THEN response_encrypted END
		FROM generation_trace_steps WHERE trace_id=$1 ORDER BY sequence`, id, detail.PayloadExpired)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var n adminTraceStep
		var evidence []byte
		var request, response *string
		if err := rows.Scan(&n.ID, &n.DependsOn, &n.Stage, &n.State, &n.Position, &n.StartedAt, &n.FinishedAt, &n.ElapsedMS, &evidence, &request, &response); err != nil {
			return err
		}
		if err := json.Unmarshal(evidence, &n.traceEvidence); err != nil {
			return err
		}
		if n.State == traceRunning {
			switch detail.Record.Status {
			case "cancelled":
				n.State, n.ErrorCode, n.ErrorMessage = traceCancelled, "task_cancelled", "任务已取消，未记录该步骤的结束结果"
			case "failed", "expired", "succeeded", "interrupted":
				n.State, n.ErrorCode, n.ErrorMessage = traceInterrupted, "step_outcome_unknown", "任务已结束，未记录该步骤的结束结果"
			}
		}
		n.Request = s.openTracePayload(n.ID+":request", request)
		n.Response = s.openTracePayload(n.ID+":response", response)
		detail.Steps = append(detail.Steps, n)
	}
	return rows.Err()
}

func readAdminTraceImages(ctx context.Context, tx *sql.Tx, taskID string) ([]adminTraceImage, error) {
	rows, err := tx.QueryContext(ctx, `SELECT a.id,d.position,a.width,a.height FROM assets a
		JOIN generation_tasks t ON t.id=a.task_id AND t.user_id=a.user_id
		LEFT JOIN generation_deliveries d ON d.task_id=a.task_id AND d.asset_id=a.id
		WHERE t.id=$1 ORDER BY d.position NULLS LAST,a.created_at,a.id`, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	images := []adminTraceImage{}
	for rows.Next() {
		var image adminTraceImage
		if err := rows.Scan(&image.ID, &image.Position, &image.Width, &image.Height); err != nil {
			return nil, err
		}
		image.ContentPath = "/v1/admin/generation-traces/image/" + url.PathEscape(taskID) + "/images/" + url.PathEscape(image.ID)
		images = append(images, image)
	}
	return images, rows.Err()
}

func (s *Service) adminTraceImage(w http.ResponseWriter, r *http.Request, taskID, assetID string) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if len(taskID) > 128 || len(assetID) > 128 || s.storage == nil {
		s.error(w, 404, "GENERATION_IMAGE_NOT_FOUND", "生成图片不存在")
		return
	}
	var key, mime string
	var size int64
	err := s.db.QueryRowContext(r.Context(), `SELECT a.storage_key,a.mime,a.size_bytes FROM assets a
		JOIN generation_tasks t ON t.id=a.task_id AND t.user_id=a.user_id WHERE t.id=$1 AND a.id=$2`, taskID, assetID).
		Scan(&key, &mime, &size)
	if errors.Is(err, sql.ErrNoRows) {
		s.error(w, 404, "GENERATION_IMAGE_NOT_FOUND", "生成图片不存在")
		return
	}
	if err != nil {
		s.adminGenerationReadError(w)
		return
	}
	if (mime != "image/jpeg" && mime != "image/png" && mime != "image/webp" && mime != "image/gif") || size <= 0 || size > 32<<20 {
		s.error(w, 422, "GENERATION_IMAGE_PREVIEW_UNAVAILABLE", "该图片暂不支持在线预览")
		return
	}
	file, err := s.storage.Open(key)
	if err != nil {
		s.error(w, 404, "GENERATION_IMAGE_NOT_FOUND", "生成图片无法读取")
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Length", fmt.Sprint(size))
	_, _ = io.CopyN(w, file, size)
}
