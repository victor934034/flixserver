-- Minha Lista com filmes e séries do IPTV. Pode rodar de novo sem problema.
BEGIN;

CREATE TABLE IF NOT EXISTS iptv_watchlist (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id   uuid        REFERENCES profiles(id) ON DELETE CASCADE,
  provider     text        NOT NULL DEFAULT '', -- vazio = IPTV do FlixHome
  content_type text        NOT NULL CHECK (content_type IN ('movie', 'series')),
  vod_id       text        NOT NULL,
  title        text        NOT NULL,
  poster_url   text,
  year         int,
  kids_ok      boolean     NOT NULL DEFAULT false,
  added_at     timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE iptv_watchlist ENABLE ROW LEVEL SECURITY; -- só o backend (service role)

CREATE UNIQUE INDEX IF NOT EXISTS idx_iptv_watchlist_unique
  ON iptv_watchlist (user_id, COALESCE(profile_id, '00000000-0000-0000-0000-000000000000'::uuid), provider, content_type, vod_id);

COMMIT;
