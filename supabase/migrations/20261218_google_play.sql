-- Compras feitas pela Google Play (assinaturas do app Android)
create table if not exists google_purchases (
  purchase_token text primary key,
  user_id        uuid not null references users(id) on delete cascade,
  product_id     text not null,
  base_plan_id   text,
  plan_id        text not null,
  state          text not null,
  expires_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- só o servidor (service role) lê e grava
alter table google_purchases enable row level security;
