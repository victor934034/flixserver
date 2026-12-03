-- IPTV de outro fornecedor: a pessoa cadastra o próprio servidor, usuário e senha (só canais ao vivo).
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

COMMIT;
