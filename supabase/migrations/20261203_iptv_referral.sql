-- Indique 3 amigos que assinem o IPTV e ganhe 1 mês de IPTV grátis (repete a cada 3).
-- Executar depois de 20261127_referrals.sql e 20261130_iptv_validity.sql.
BEGIN;

ALTER TABLE referrals ADD COLUMN IF NOT EXISTS iptv_paid_at timestamptz; -- quando o amigo pagou o IPTV

-- Um prêmio por grupo de 3 amigos; (referrer_id, seq) único impede prêmio em dobro.
CREATE TABLE IF NOT EXISTS iptv_referral_rewards (
  id          uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  referrer_id uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seq         int         NOT NULL,
  months      int         NOT NULL DEFAULT 1,
  status      text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'granted')),
  note        text,
  created_at  timestamptz DEFAULT now(),
  granted_at  timestamptz,
  UNIQUE (referrer_id, seq)
);
ALTER TABLE iptv_referral_rewards ENABLE ROW LEVEL SECURITY; -- só o backend (service role)

INSERT INTO system_settings (key, value) VALUES
  ('iptv_referral_enabled', 'true'),
  ('iptv_referral_needed', '3'),
  ('iptv_referral_months', '1')
ON CONFLICT (key) DO NOTHING;

COMMIT;
