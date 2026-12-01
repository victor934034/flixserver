-- Executar depois de 20261130_iptv_trial.sql.
BEGIN;

ALTER TABLE iptv_credentials ADD COLUMN IF NOT EXISTS server_url text;
ALTER TABLE iptv_credentials ALTER COLUMN server_url DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS iptv_expires_at timestamptz;
ALTER TABLE iptv_credentials
  ADD COLUMN IF NOT EXISTS access_type text CHECK (access_type IN ('trial', 'plan', 'manual')),
  ADD COLUMN IF NOT EXISTS plan_id uuid,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

UPDATE iptv_credentials c
SET access_type = 'trial', expires_at = t.expires_at
FROM iptv_trials t
WHERE c.access_type IS NULL AND c.user_id = t.user_id AND c.xc_username = t.xc_username
  AND t.converted_at IS NULL AND t.expires_at IS NOT NULL;

WITH latest_order AS (
  SELECT DISTINCT ON (user_id) user_id, plan_id
  FROM iptv_orders WHERE status = 'activated'
  ORDER BY user_id, created_at DESC, id DESC
)
UPDATE iptv_credentials c
SET access_type = 'plan', plan_id = o.plan_id, expires_at = u.iptv_expires_at
FROM users u JOIN latest_order o ON o.user_id = u.id
WHERE c.user_id = u.id AND c.access_type IS NULL AND u.iptv_expires_at IS NOT NULL;

UPDATE iptv_credentials SET active = false, updated_at = now()
WHERE active AND expires_at <= now();

CREATE INDEX IF NOT EXISTS iptv_credentials_active_expiry_idx
  ON iptv_credentials (expires_at) WHERE active AND expires_at IS NOT NULL;

CREATE OR REPLACE FUNCTION activate_iptv_order(
  p_order_id uuid, p_expires_at timestamptz, p_username text, p_password text, p_notes text
) RETURNS iptv_orders
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  target iptv_orders%ROWTYPE;
BEGIN
  SELECT * INTO STRICT target FROM iptv_orders WHERE id = p_order_id FOR UPDATE;
  IF target.status IS DISTINCT FROM 'pending' OR target.user_id IS NULL THEN
    RAISE EXCEPTION 'O pedido precisa estar pendente e vinculado a um usuário.' USING ERRCODE = '23514';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'A validade do pedido deve estar no futuro.' USING ERRCODE = '23514';
  END IF;

  IF p_username IS NOT NULL THEN
    INSERT INTO iptv_credentials (user_id, xc_username, xc_password, notes, active, access_type, plan_id, expires_at, updated_at)
    VALUES (target.user_id, p_username, p_password, p_notes, true, 'plan', target.plan_id, p_expires_at, now())
    ON CONFLICT (user_id) DO UPDATE SET
      xc_username = EXCLUDED.xc_username, xc_password = EXCLUDED.xc_password, notes = EXCLUDED.notes,
      active = true, access_type = 'plan', plan_id = target.plan_id, expires_at = p_expires_at, updated_at = now();
  ELSE
    UPDATE iptv_credentials
    SET active = true, access_type = 'plan', plan_id = target.plan_id, expires_at = p_expires_at, updated_at = now()
    WHERE user_id = target.user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Vincule as credenciais IPTV antes de ativar o pedido.' USING ERRCODE = '23514';
    END IF;
  END IF;

  UPDATE iptv_trials SET converted_at = now() WHERE user_id = target.user_id AND converted_at IS NULL;
  UPDATE iptv_orders SET status = 'activated' WHERE id = p_order_id RETURNING * INTO target;
  RETURN target;
END;
$$;

REVOKE ALL ON FUNCTION activate_iptv_order(uuid, timestamptz, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION activate_iptv_order(uuid, timestamptz, text, text, text) TO service_role;

COMMIT;
