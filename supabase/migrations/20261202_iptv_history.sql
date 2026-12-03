-- "Continuar assistindo" para filmes e episódios que vêm do IPTV (os ids do IPTV não são do FlixHome,
-- então não cabem em watch_history). Rode uma vez no SQL Editor do Supabase.
CREATE TABLE IF NOT EXISTS iptv_history (
  id             UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id     UUID,
  ref            TEXT NOT NULL,                 -- m:<id do filme> | s:<id da série>:<T>x<E> | o:<id da nossa série>:<T>x<E>
  kind           TEXT NOT NULL CHECK (kind IN ('movie', 'episode')),
  vod_kind       TEXT CHECK (vod_kind IN ('movies', 'series')),
  vod_id         TEXT,                          -- id do título na lista do IPTV
  our_series_id  UUID,                          -- quando é episódio extra de uma série nossa
  season_number  INTEGER,
  episode_number INTEGER,
  title          TEXT,
  episode_title  TEXT,
  poster_url     TEXT,
  progress       INTEGER NOT NULL DEFAULT 0,
  duration       INTEGER NOT NULL DEFAULT 0,
  completed      BOOLEAN NOT NULL DEFAULT false,
  last_watched   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_iptv_history_unique
  ON iptv_history (user_id, COALESCE(profile_id, '00000000-0000-0000-0000-000000000000'::uuid), ref);
CREATE INDEX IF NOT EXISTS idx_iptv_history_user ON iptv_history (user_id, last_watched DESC);
ALTER TABLE iptv_history ENABLE ROW LEVEL SECURITY; -- só o servidor (service role) acessa
