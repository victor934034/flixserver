-- Teste grátis de IPTV (4h): uma linha por pessoa, para sempre
CREATE TABLE IF NOT EXISTS iptv_trials (
  id           uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id      uuid        REFERENCES users(id) ON DELETE SET NULL, -- apagar a conta não devolve o teste
  device_hash  text,                  -- sha256 do ID do aparelho
  ip           text,
  platform     text,                  -- android | ios | tv | web
  xc_username  text        NOT NULL,
  expires_at   timestamptz,
  converted_at timestamptz,           -- virou assinatura / acesso manual
  created_at   timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iptv_trials_user_uidx   ON iptv_trials (user_id)     WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS iptv_trials_device_uidx ON iptv_trials (device_hash) WHERE device_hash IS NOT NULL;
CREATE INDEX        IF NOT EXISTS iptv_trials_ip_idx      ON iptv_trials (ip);
ALTER TABLE iptv_trials ENABLE ROW LEVEL SECURITY; -- só o servidor (service role) acessa
