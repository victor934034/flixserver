-- Legendas automáticas: o que o serviço já procurou no OpenSubtitles e o que não encontrou.
-- Rode uma vez no SQL Editor do Supabase.
CREATE TABLE IF NOT EXISTS subtitle_search (
  kind        TEXT NOT NULL CHECK (kind IN ('movie', 'episode')),
  content_id  UUID NOT NULL,
  title       TEXT,
  status      TEXT NOT NULL CHECK (status IN ('found', 'missing', 'error')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  next_try_at TIMESTAMPTZ,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (kind, content_id)
);
CREATE INDEX IF NOT EXISTS idx_subtitle_search_status ON subtitle_search (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_subtitle_search_next ON subtitle_search (next_try_at);
ALTER TABLE subtitle_search ENABLE ROW LEVEL SECURITY; -- só o servidor (service role) acessa
