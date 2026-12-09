CREATE TABLE generation_traces (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'text')),
  feature TEXT NOT NULL,
  task_id TEXT UNIQUE REFERENCES generation_tasks(id) ON DELETE CASCADE,
  reverse_task_id TEXT UNIQUE REFERENCES prompt_reverse_tasks(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  model_name TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  input_encrypted TEXT,
  result_encrypted TEXT,
  payload_expires_at TIMESTAMPTZ NOT NULL,
  payload_purged BOOLEAN NOT NULL DEFAULT FALSE,
  CHECK (task_id IS NULL OR (kind = 'image' AND id = task_id)),
  CHECK (reverse_task_id IS NULL OR (kind = 'text' AND id = reverse_task_id))
);

CREATE INDEX generation_traces_started_idx ON generation_traces (started_at, id);
CREATE INDEX generation_traces_kind_started_idx ON generation_traces (kind, started_at DESC, id DESC);
CREATE INDEX generation_traces_payload_expiry_idx ON generation_traces (payload_expires_at, id) WHERE NOT payload_purged;

CREATE TABLE generation_trace_steps (
  id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL REFERENCES generation_traces(id) ON DELETE CASCADE,
  sequence BIGINT GENERATED ALWAYS AS IDENTITY,
  depends_on TEXT,
  stage TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running', 'succeeded', 'failed', 'cancelled', 'interrupted')),
  position INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  elapsed_ms BIGINT,
  evidence JSONB NOT NULL DEFAULT '{}',
  request_encrypted TEXT,
  response_encrypted TEXT
);

CREATE INDEX generation_trace_steps_order_idx ON generation_trace_steps (trace_id, sequence);
