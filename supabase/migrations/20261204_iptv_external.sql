-- IPTV de outro fornecedor: a pessoa cadastra o próprio servidor, usuário e senha.
-- Executar depois de 20261202_iptv_history.sql. Pode rodar de novo sem problema.
BEGIN;

CREATE TABLE IF NOT EXISTS iptv_external (
  user_id    uuid        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  server_url text,                 -- vazio = usa os servidores do FlixHome
  username   text        NOT NULL,
  password   text        NOT NULL, -- cifrada pelo servidor
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE iptv_external ENABLE ROW LEVEL SECURITY; -- só o backend (service role)

-- O "Continuar assistindo" de cada fornecedor é separado (os números dos títulos se repetem entre eles).
ALTER TABLE iptv_history ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT '';
DROP INDEX IF EXISTS idx_iptv_history_unique;
CREATE UNIQUE INDEX idx_iptv_history_unique
  ON iptv_history (user_id, COALESCE(profile_id, '00000000-0000-0000-0000-000000000000'::uuid), provider, ref);

COMMIT;
