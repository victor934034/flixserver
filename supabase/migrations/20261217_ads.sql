-- Publicidade: só entra em título marcado como do próprio dono (ads_allowed).
ALTER TABLE movies ADD COLUMN IF NOT EXISTS ads_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE series ADD COLUMN IF NOT EXISTS ads_allowed boolean NOT NULL DEFAULT false;

-- cada publicação da configuração vira uma linha; a última é a que vale
CREATE TABLE IF NOT EXISTS ad_config (
  id bigserial PRIMARY KEY,
  config jsonb NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ad_events (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL,
  kind text NOT NULL,        -- seen | request | impression | paid | continued | reward
  format text,
  placement text,
  platform text,
  network text,
  value numeric,             -- receita estimada informada pelo SDK
  currency text,
  variant text,
  minutes integer,           -- duração da recompensa
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ad_events_user ON ad_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ad_events_time ON ad_events (created_at);

ALTER TABLE ad_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_events ENABLE ROW LEVEL SECURITY;
