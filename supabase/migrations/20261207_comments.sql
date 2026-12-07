-- Comentários em filmes e séries, com moderação automática. Pode rodar de novo sem problema.
BEGIN;

CREATE TABLE IF NOT EXISTS comments (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id    uuid        REFERENCES profiles(id) ON DELETE SET NULL,
  content_type  text        NOT NULL CHECK (content_type IN ('movie', 'series')),
  content_id    text        NOT NULL,
  author_name   text        NOT NULL,
  body          text        NOT NULL,
  status        text        NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  hidden_reason text,                      -- auto | link | reports | admin
  reports       integer     NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE comments ENABLE ROW LEVEL SECURITY; -- só o backend (service role)

CREATE INDEX IF NOT EXISTS idx_comments_title ON comments (content_type, content_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_hidden ON comments (status, created_at DESC);

CREATE TABLE IF NOT EXISTS comment_reports (
  comment_id uuid        NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, user_id)
);
ALTER TABLE comment_reports ENABLE ROW LEVEL SECURITY;

COMMIT;
