package repository

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/istudio/server/internal/domain"
)

// ChatSession represents a persisted multi-turn AI image creation conversation.
type ChatSession struct {
	ID           string         `json:"id"`
	UserID       string         `json:"-"`
	Title        string         `json:"title"`
	ProjectID    string         `json:"projectId,omitempty"`
	Settings     map[string]any `json:"settings"`
	MessageCount int            `json:"messageCount"`
	LastPreview  string         `json:"lastPreview,omitempty"`
	CreatedAt    string         `json:"createdAt"`
	UpdatedAt    string         `json:"updatedAt"`
}

// ChatReferenceAsset records an uploaded or inherited asset attached to a chat message.
type ChatReferenceAsset struct {
	AssetID       string `json:"assetId"`
	ContentPath   string `json:"contentPath"`
	ThumbnailPath string `json:"thumbnailPath"`
	Name          string `json:"name,omitempty"`
}

// ChatMessage represents a single turn inside a chat session, optionally linked to a generation task.
type ChatMessage struct {
	ID              string                  `json:"id"`
	SessionID       string                  `json:"sessionId"`
	Role            string                  `json:"role"`
	Content         string                  `json:"content"`
	ReferenceAssets []ChatReferenceAsset    `json:"referenceAssets"`
	AgentUsed       bool                    `json:"agentUsed"`
	TaskID          string                  `json:"taskId,omitempty"`
	Task            *domain.GenerationTask  `json:"task,omitempty"`
	Plan            map[string]any          `json:"plan,omitempty"`
	Suggestions     []string                `json:"suggestions"`
	Status          string                  `json:"status"`
	ErrorMessage    string                  `json:"errorMessage,omitempty"`
	CreatedAt       string                  `json:"createdAt"`
}

func CreateChatSession(db *sql.DB, session ChatSession) (ChatSession, error) {
	settingsRaw, _ := json.Marshal(nonNilMap(session.Settings))
	var created, updated time.Time
	err := db.QueryRow(
		`INSERT INTO chat_sessions(id, user_id, title, project_id, settings)
		 VALUES($1, $2, $3, $4, $5::jsonb)
		 RETURNING created_at, updated_at`,
		session.ID,
		session.UserID,
		session.Title,
		NullableString(session.ProjectID),
		settingsRaw,
	).Scan(&created, &updated)
	if err != nil {
		return ChatSession{}, err
	}
	session.Settings = nonNilMap(session.Settings)
	session.CreatedAt = created.UTC().Format(time.RFC3339Nano)
	session.UpdatedAt = updated.UTC().Format(time.RFC3339Nano)
	return session, nil
}

func ListChatSessions(db *sql.DB, userID string, limit int) ([]ChatSession, error) {
	rows, err := db.Query(
		`SELECT s.id, s.title, COALESCE(s.project_id, ''), s.settings, s.created_at, s.updated_at,
		        (SELECT count(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count,
		        COALESCE((SELECT m.content FROM chat_messages m WHERE m.session_id = s.id AND m.content <> '' ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS last_preview
		 FROM chat_sessions s
		 WHERE s.user_id = $1
		 ORDER BY s.updated_at DESC, s.id DESC
		 LIMIT $2`,
		userID,
		limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]ChatSession, 0)
	for rows.Next() {
		var item ChatSession
		var settingsRaw []byte
		var created, updated time.Time
		if err := rows.Scan(&item.ID, &item.Title, &item.ProjectID, &settingsRaw, &created, &updated, &item.MessageCount, &item.LastPreview); err != nil {
			return nil, err
		}
		item.UserID = userID
		_ = json.Unmarshal(settingsRaw, &item.Settings)
		item.Settings = nonNilMap(item.Settings)
		item.CreatedAt = created.UTC().Format(time.RFC3339Nano)
		item.UpdatedAt = updated.UTC().Format(time.RFC3339Nano)
		list = append(list, item)
	}
	return list, rows.Err()
}

func GetChatSession(db *sql.DB, id, userID string) (ChatSession, bool, error) {
	var item ChatSession
	var settingsRaw []byte
	var created, updated time.Time
	err := db.QueryRow(
		`SELECT s.id, s.title, COALESCE(s.project_id, ''), s.settings, s.created_at, s.updated_at,
		        (SELECT count(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
		 FROM chat_sessions s
		 WHERE s.id = $1 AND s.user_id = $2`,
		id,
		userID,
	).Scan(&item.ID, &item.Title, &item.ProjectID, &settingsRaw, &created, &updated, &item.MessageCount)
	if err == sql.ErrNoRows {
		return ChatSession{}, false, nil
	}
	if err != nil {
		return ChatSession{}, false, err
	}
	item.UserID = userID
	_ = json.Unmarshal(settingsRaw, &item.Settings)
	item.Settings = nonNilMap(item.Settings)
	item.CreatedAt = created.UTC().Format(time.RFC3339Nano)
	item.UpdatedAt = updated.UTC().Format(time.RFC3339Nano)
	return item, true, nil
}

func UpdateChatSession(db *sql.DB, id, userID string, title *string, settings map[string]any) (ChatSession, bool, error) {
	current, ok, err := GetChatSession(db, id, userID)
	if err != nil || !ok {
		return ChatSession{}, ok, err
	}
	if title != nil {
		current.Title = *title
	}
	if settings != nil {
		current.Settings = settings
	}
	settingsRaw, _ := json.Marshal(nonNilMap(current.Settings))
	var updated time.Time
	err = db.QueryRow(
		`UPDATE chat_sessions SET title = $3, settings = $4::jsonb, updated_at = now()
		 WHERE id = $1 AND user_id = $2
		 RETURNING updated_at`,
		id,
		userID,
		current.Title,
		settingsRaw,
	).Scan(&updated)
	if err == sql.ErrNoRows {
		return ChatSession{}, false, nil
	}
	if err != nil {
		return ChatSession{}, false, err
	}
	current.UpdatedAt = updated.UTC().Format(time.RFC3339Nano)
	return current, true, nil
}

func TouchChatSession(db *sql.DB, id, userID, title string, settings map[string]any) error {
	if settings != nil {
		settingsRaw, _ := json.Marshal(settings)
		_, err := db.Exec(
			`UPDATE chat_sessions
			 SET title = CASE WHEN $3 <> '' AND title = '' THEN $3 ELSE title END,
			     settings = $4::jsonb,
			     updated_at = now()
			 WHERE id = $1 AND user_id = $2`,
			id,
			userID,
			title,
			settingsRaw,
		)
		return err
	}
	_, err := db.Exec(
		`UPDATE chat_sessions
		 SET title = CASE WHEN $3 <> '' AND title = '' THEN $3 ELSE title END,
		     updated_at = now()
		 WHERE id = $1 AND user_id = $2`,
		id,
		userID,
		title,
	)
	return err
}

func DeleteChatSession(db *sql.DB, id, userID string) (bool, error) {
	result, err := db.Exec(`DELETE FROM chat_sessions WHERE id = $1 AND user_id = $2`, id, userID)
	if err != nil {
		return false, err
	}
	n, _ := result.RowsAffected()
	return n > 0, nil
}

func InsertChatMessage(db *sql.DB, msg ChatMessage, userID string) (ChatMessage, error) {
	refsRaw, _ := json.Marshal(nonNilRefs(msg.ReferenceAssets))
	planRaw, _ := json.Marshal(nonNilMap(msg.Plan))
	suggestionsRaw, _ := json.Marshal(nonNilStrings(msg.Suggestions))
	var created time.Time
	err := db.QueryRow(
		`INSERT INTO chat_messages(id, session_id, user_id, role, content, reference_assets, agent_used, task_id, plan, suggestions, status, error_message)
		 VALUES($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10::jsonb, $11, $12)
		 RETURNING created_at`,
		msg.ID,
		msg.SessionID,
		userID,
		msg.Role,
		msg.Content,
		refsRaw,
		msg.AgentUsed,
		NullableString(msg.TaskID),
		planRaw,
		suggestionsRaw,
		msg.Status,
		msg.ErrorMessage,
	).Scan(&created)
	if err != nil {
		return ChatMessage{}, err
	}
	msg.ReferenceAssets = nonNilRefs(msg.ReferenceAssets)
	msg.Plan = nonNilMap(msg.Plan)
	msg.Suggestions = nonNilStrings(msg.Suggestions)
	msg.CreatedAt = created.UTC().Format(time.RFC3339Nano)
	return msg, nil
}

func UpdateChatMessage(db *sql.DB, msg ChatMessage, userID string) error {
	planRaw, _ := json.Marshal(nonNilMap(msg.Plan))
	suggestionsRaw, _ := json.Marshal(nonNilStrings(msg.Suggestions))
	_, err := db.Exec(
		`UPDATE chat_messages
		 SET content = $3,
		     task_id = $4,
		     plan = $5::jsonb,
		     suggestions = $6::jsonb,
		     status = $7,
		     error_message = $8
		 WHERE id = $1 AND user_id = $2`,
		msg.ID,
		userID,
		msg.Content,
		NullableString(msg.TaskID),
		planRaw,
		suggestionsRaw,
		msg.Status,
		msg.ErrorMessage,
	)
	return err
}

func ListChatMessages(db *sql.DB, sessionID, userID string) ([]ChatMessage, error) {
	rows, err := db.Query(
		`SELECT m.id, m.session_id, m.role, m.content, m.reference_assets, m.agent_used, COALESCE(m.task_id, ''),
		        m.plan, m.suggestions, m.status, m.error_message, m.created_at,
		        t.id, t.project_id, t.status, t.created_at, t.input, t.result_images, t.result_modules, t.error_message
		 FROM chat_messages m
		 LEFT JOIN generation_tasks t ON t.id = m.task_id AND t.user_id = m.user_id
		 WHERE m.session_id = $1 AND m.user_id = $2
		 ORDER BY m.created_at ASC, m.id ASC`,
		sessionID,
		userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]ChatMessage, 0)
	for rows.Next() {
		var item ChatMessage
		var refsRaw, planRaw, suggestionsRaw []byte
		var created time.Time
		var tID, tProject, tStatus, tCreated, tErr sql.NullString
		var tInput, tResults, tModules []byte
		if err := rows.Scan(
			&item.ID, &item.SessionID, &item.Role, &item.Content, &refsRaw, &item.AgentUsed, &item.TaskID,
			&planRaw, &suggestionsRaw, &item.Status, &item.ErrorMessage, &created,
			&tID, &tProject, &tStatus, &tCreated, &tInput, &tResults, &tModules, &tErr,
		); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(refsRaw, &item.ReferenceAssets)
		_ = json.Unmarshal(planRaw, &item.Plan)
		_ = json.Unmarshal(suggestionsRaw, &item.Suggestions)
		item.ReferenceAssets = nonNilRefs(item.ReferenceAssets)
		item.Plan = nonNilMap(item.Plan)
		item.Suggestions = nonNilStrings(item.Suggestions)
		item.CreatedAt = created.UTC().Format(time.RFC3339Nano)
		if tID.Valid && tID.String != "" {
			t := domain.GenerationTask{
				ID:           tID.String,
				UserID:       userID,
				ProjectID:    tProject.String,
				Status:       tStatus.String,
				CreatedAt:    tCreated.String,
				ErrorMessage: tErr.String,
			}
			_ = json.Unmarshal(tInput, &t.Input)
			_ = json.Unmarshal(tResults, &t.ResultImages)
			_ = json.Unmarshal(tModules, &t.ResultModules)
			item.Task = &t
		}
		list = append(list, item)
	}
	return list, rows.Err()
}

func nonNilMap(v map[string]any) map[string]any {
	if v == nil {
		return map[string]any{}
	}
	return v
}

func nonNilRefs(v []ChatReferenceAsset) []ChatReferenceAsset {
	if v == nil {
		return []ChatReferenceAsset{}
	}
	return v
}

func nonNilStrings(v []string) []string {
	if v == nil {
		return []string{}
	}
	return v
}
