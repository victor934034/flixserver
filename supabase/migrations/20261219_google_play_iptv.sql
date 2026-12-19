begin;

alter table google_purchases add column id uuid not null default gen_random_uuid() unique;
alter table iptv_orders add column google_play_purchase_id uuid references google_purchases(id) on delete set null;
alter table iptv_orders add column google_play_expires_at timestamptz;
alter table iptv_orders add column google_play_panel_expires_at timestamptz;
alter table iptv_credentials add column google_play_order_id uuid references iptv_orders(id) on delete set null;

create unique index iptv_orders_google_play_order_idx on iptv_orders (provider_payment_id)
  where payment_provider = 'google_play';
create index iptv_orders_google_play_purchase_id_idx on iptv_orders (google_play_purchase_id) where google_play_purchase_id is not null;

create function sync_google_play_iptv(
  p_user_id uuid, p_token text, p_product text, p_base_plan text, p_plan_id uuid,
  p_state text, p_expires_at timestamptz, p_active boolean, p_google_order_id text,
  p_amount numeric, p_checked_at timestamptz
) returns jsonb language plpgsql set search_path = public as $$
declare
  buyer users%rowtype;
  plan iptv_plans%rowtype;
  purchase google_purchases%rowtype;
  target iptv_orders%rowtype;
  created boolean := false;
  access_end timestamptz;
begin
  select * into strict buyer from users where id = p_user_id for update;

  insert into google_purchases (purchase_token, user_id, product_id, base_plan_id, plan_id, state, expires_at, updated_at)
  values (p_token, p_user_id, p_product, p_base_plan, p_plan_id::text, p_state, p_expires_at, p_checked_at)
  on conflict (purchase_token) do nothing;

  select * into strict purchase from google_purchases where purchase_token = p_token for update;
  if purchase.user_id <> p_user_id then
    raise exception 'Compra vinculada a outro usuário.' using errcode = '42501';
  end if;
  if purchase.updated_at > p_checked_at then
    select * into target from iptv_orders where google_play_purchase_id = purchase.id order by created_at desc limit 1;
    return jsonb_build_object('created', false, 'order', to_jsonb(target));
  end if;

  update google_purchases set product_id = p_product, base_plan_id = p_base_plan, plan_id = p_plan_id::text,
    state = p_state, expires_at = p_expires_at, updated_at = p_checked_at where purchase_token = p_token;

  if p_active then
    select * into target from iptv_orders where payment_provider = 'google_play' and provider_payment_id = p_google_order_id for update;
    if not found then
      select * into strict plan from iptv_plans where id = p_plan_id and is_adult = false;
      insert into iptv_orders (user_id, user_name, user_email, plan_id, plan_name, amount,
        payment_provider, provider_payment_id, status, google_play_purchase_id, google_play_expires_at)
      values (p_user_id, buyer.name, buyer.email, plan.id, plan.name, p_amount,
        'google_play', p_google_order_id, 'pending', purchase.id, p_expires_at)
      returning * into target;
      created := true;
    elsif target.user_id <> p_user_id or target.google_play_purchase_id is distinct from purchase.id then
      raise exception 'Pedido vinculado a outra compra.' using errcode = '42501';
    else
      update iptv_orders set google_play_expires_at = p_expires_at where id = target.id returning * into target;
    end if;

    -- Só a cobrança atual pode ser ativada. Uma credencial já provisionada continua até seu vencimento.
    update iptv_orders set status = 'cancelled'
    where google_play_purchase_id = purchase.id and id <> target.id and status = 'pending';

    access_end := least(target.google_play_expires_at, target.google_play_panel_expires_at);
    if target.status = 'activated' and access_end > now() then
      update iptv_credentials set expires_at = access_end, active = (active or expires_at <= now()), updated_at = now()
      where user_id = p_user_id and google_play_order_id = target.id;
    end if;
  else
    update iptv_orders set google_play_expires_at = least(google_play_expires_at, now()),
      status = case when status = 'pending' and p_state in ('SUBSCRIPTION_STATE_EXPIRED', 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED')
        then 'cancelled' else status end
    where google_play_purchase_id = purchase.id;

    update iptv_credentials c set active = false, expires_at = least(c.expires_at, now()), updated_at = now()
    from iptv_orders o where c.google_play_order_id = o.id and o.google_play_purchase_id = purchase.id;
  end if;

  return jsonb_build_object('created', created, 'order', to_jsonb(target));
end;
$$;

revoke all on function sync_google_play_iptv(uuid,text,text,text,uuid,text,timestamptz,boolean,text,numeric,timestamptz) from public, anon, authenticated;
grant execute on function sync_google_play_iptv(uuid,text,text,text,uuid,text,timestamptz,boolean,text,numeric,timestamptz) to service_role;

create or replace function activate_iptv_order(
  p_order_id uuid, p_expires_at timestamptz, p_username text, p_password text, p_notes text
) returns iptv_orders language plpgsql set search_path = public as $$
declare
  target iptv_orders%rowtype;
  play_order_id uuid;
  access_end timestamptz := p_expires_at;
begin
  select * into strict target from iptv_orders where id = p_order_id for update;
  if target.status is distinct from 'pending' or target.user_id is null then
    raise exception 'O pedido precisa estar pendente e vinculado a um usuário.' using errcode = '23514';
  end if;
  if target.payment_provider = 'google_play' then
    if target.google_play_expires_at is null or target.google_play_expires_at <= now() then
      raise exception 'A compra na Google Play perdeu a validade.' using errcode = '23514';
    end if;
    play_order_id := target.id;
    access_end := least(p_expires_at, target.google_play_expires_at);
  end if;
  if p_expires_at is null or access_end <= now() then
    raise exception 'A validade do pedido deve estar no futuro.' using errcode = '23514';
  end if;

  if p_username is not null then
    insert into iptv_credentials (user_id, xc_username, xc_password, notes, active, access_type, plan_id, expires_at, updated_at, google_play_order_id)
    values (target.user_id, p_username, p_password, p_notes, true, 'plan', target.plan_id, access_end, now(), play_order_id)
    on conflict (user_id) do update set xc_username = excluded.xc_username, xc_password = excluded.xc_password,
      notes = excluded.notes, active = true, access_type = 'plan', plan_id = target.plan_id,
      expires_at = access_end, updated_at = now(), google_play_order_id = play_order_id;
  else
    update iptv_credentials set active = true, access_type = 'plan', plan_id = target.plan_id,
      expires_at = access_end, updated_at = now(), google_play_order_id = play_order_id where user_id = target.user_id;
    if not found then
      raise exception 'Vincule as credenciais IPTV antes de ativar o pedido.' using errcode = '23514';
    end if;
  end if;

  update iptv_trials set converted_at = now() where user_id = target.user_id and converted_at is null;
  update iptv_orders set status = 'activated', google_play_panel_expires_at = case when play_order_id is not null then p_expires_at end
  where id = p_order_id returning * into target;
  return target;
end;
$$;

commit;
