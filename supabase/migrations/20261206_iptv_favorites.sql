-- Canais favoritos do IPTV, iguais em todos os aparelhos da conta. Pode rodar de novo sem problema.
BEGIN;

CREATE TABLE IF NOT EXISTS iptv_favorites (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id  uuid        REFERENCES profiles(id) ON DELETE CASCADE,
  provider    text        NOT NULL DEFAULT '', -- vazio = IPTV do FlixHome
  stream_id   text        NOT NULL,
  name        text        NOT NULL,
  stream_icon text,
  added_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE iptv_favorites ENABLE ROW LEVEL SECURITY; -- só o backend (service role)

CREATE UNIQUE INDEX IF NOT EXISTS idx_iptv_favorites_unique
  ON iptv_favorites (user_id, COALESCE(profile_id, '00000000-0000-0000-0000-000000000000'::uuid), provider, stream_id);

COMMIT;
