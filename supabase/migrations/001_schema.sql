-- Campus Marketplace: tables. Money is in Malawi kwacha (MWK).
-- Nothing here is readable or writable directly by the browser: row level security is on
-- and no policies exist. The site talks to the database only through the api_* functions
-- in the later files, which check who is calling and enforce every rule.

create extension if not exists pgcrypto;

create table profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null unique,
  full_name   text not null default '',
  avatar_url  text not null default '',
  role        text not null default 'buyer' check (role in ('buyer', 'seller')),
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);

create table platform_settings (
  key    text primary key,
  value  jsonb not null
);
insert into platform_settings (key, value) values
  ('store_registration_fee', '500'), ('boost_fee', '500'), ('boost_days', '7'), ('currency', '"MWK"');

create table categories (
  id        smallserial primary key,
  name      text not null unique,
  slug      text not null unique,
  icon      text not null default 'tag',
  tone      smallint not null default 1,
  position  smallint not null default 0
);

-- Pictures are kept as base64 WebP text, a full size and a thumbnail. Lists never read them;
-- the "img" Edge Function serves them with a one-year cache header.
create table images (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid references profiles (id) on delete set null,
  data          text not null,
  thumb         text not null,
  content_type  text not null default 'image/webp',
  bytes         integer not null default 0,
  created_at    timestamptz not null default now()
);

create table stores (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null unique references profiles (id),
  name         text not null check (char_length(name) between 3 and 60),
  name_key     text not null unique,
  slug         text not null unique,
  description  text not null check (char_length(description) between 10 and 300),
  location     text not null default '',
  status       text not null default 'pending_payment'
               check (status in ('pending_payment', 'active', 'suspended', 'closed')),
  is_verified  boolean not null default false,
  verified_at  timestamptz,
  logo_id      uuid references images (id) on delete set null,
  created_at   timestamptz not null default now()
);

create table products (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references stores (id),
  category_id  smallint not null references categories (id),
  title        text not null check (char_length(title) between 3 and 120),
  slug         text not null unique,
  description  text not null default '' check (char_length(description) <= 4000),
  price        numeric(12, 2) not null check (price > 0),
  condition    text not null default 'good' check (condition in ('new', 'like_new', 'good', 'fair')),
  stock        integer not null default 1 check (stock >= 0),
  status       text not null default 'draft' check (status in ('draft', 'active', 'unavailable', 'suspended')),
  views        integer not null default 0,
  deleted_at   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index products_listing on products (status, created_at desc) where deleted_at is null;
create index products_store on products (store_id) where deleted_at is null;
create index products_category on products (category_id) where deleted_at is null;

create table product_images (
  id          bigserial primary key,
  product_id  uuid not null references products (id) on delete cascade,
  image_id    uuid not null references images (id),
  position    smallint not null default 0
);
create index product_images_product on product_images (product_id, position);

create table saved_products (
  user_id     uuid not null references profiles (id) on delete cascade,
  product_id  uuid not null references products (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, product_id)
);

create sequence order_number_seq;
create table orders (
  id             uuid primary key default gen_random_uuid(),
  number         text not null unique,
  token          text not null,
  buyer_id       uuid not null references profiles (id),
  store_id       uuid not null references stores (id),
  product_id     uuid not null references products (id),
  product_title  text not null,
  unit_price     numeric(12, 2) not null,
  quantity       integer not null check (quantity between 1 and 50),
  total          numeric(12, 2) not null,
  fulfilment     text not null check (fulfilment in ('collection', 'delivery')),
  note           text not null default '' check (char_length(note) <= 500),
  status         text not null default 'pending'
                 check (status in ('pending', 'accepted', 'rejected', 'ready', 'completed', 'cancelled')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (buyer_id, token)
);
create index orders_buyer on orders (buyer_id, created_at desc);
create index orders_store on orders (store_id, created_at desc);

create table order_events (
  id          bigserial primary key,
  order_id    uuid not null references orders (id) on delete cascade,
  actor_id    uuid references profiles (id),
  from_status text,
  to_status   text not null,
  reason      text not null default '',
  created_at  timestamptz not null default now()
);

create table conversations (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null unique references orders (id) on delete cascade,
  buyer_id         uuid not null references profiles (id),
  seller_id        uuid not null references profiles (id),
  store_id         uuid not null references stores (id),
  buyer_read_id    bigint not null default 0,
  seller_read_id   bigint not null default 0,
  created_at       timestamptz not null default now()
);

create table messages (
  id               bigserial primary key,
  conversation_id  uuid not null references conversations (id) on delete cascade,
  sender_id        uuid not null references profiles (id),
  body             text not null check (char_length(body) between 1 and 2000),
  created_at       timestamptz not null default now()
);
create index messages_conv on messages (conversation_id, id);

create table notifications (
  id          bigserial primary key,
  user_id     uuid not null references profiles (id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text not null default '',
  link        text not null default '',
  group_key   text not null default '',
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index notifications_user on notifications (user_id, created_at desc);

create table payments (
  id                     uuid primary key default gen_random_uuid(),
  reference              text not null unique,
  user_id                uuid not null references profiles (id),
  store_id               uuid not null references stores (id),
  purpose                text not null check (purpose in ('store_registration', 'boost')),
  product_id             uuid references products (id),
  amount                 numeric(12, 2) not null check (amount > 0),
  currency               text not null default 'MWK',
  provider               text not null default 'paychangu',
  status                 text not null default 'pending' check (status in ('pending', 'successful', 'failed', 'cancelled')),
  charge_id              text not null default '',
  operator               text not null default '',
  mobile_masked          text not null default '',
  stk_sent_at            timestamptz,
  transaction_reference  text,
  confirmed_at           timestamptz,
  confirmed_via          text not null default '',
  created_at             timestamptz not null default now()
);
create unique index payments_txref on payments (provider, transaction_reference) where transaction_reference is not null;
create unique index payments_one_pending_registration on payments (store_id) where purpose = 'store_registration' and status = 'pending';
create index payments_user on payments (user_id, created_at desc);
create index payments_charge on payments (charge_id) where charge_id <> '';

create table payment_events (
  id          bigserial primary key,
  payment_id  uuid references payments (id),
  provider    text not null,
  event_id    text not null,
  status      text not null,
  outcome     text not null default '',
  raw         jsonb,
  created_at  timestamptz not null default now(),
  unique (provider, event_id)
);

create table boosts (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references products (id),
  store_id       uuid not null references stores (id),
  payment_id     uuid not null unique references payments (id),
  status         text not null default 'pending' check (status in ('pending', 'active', 'expired', 'cancelled')),
  duration_days  integer not null,
  starts_at      timestamptz,
  expires_at     timestamptz,
  created_at     timestamptz not null default now()
);
create unique index boosts_one_open on boosts (product_id) where status in ('pending', 'active');
create index boosts_live on boosts (expires_at) where status = 'active';

create table reports (
  id           bigserial primary key,
  reporter_id  uuid not null references profiles (id),
  kind         text not null check (kind in ('product', 'store')),
  product_id   uuid references products (id),
  store_id     uuid references stores (id),
  reason       text not null check (reason in ('scam', 'prohibited', 'misleading', 'offensive', 'other')),
  details      text not null default '' check (char_length(details) <= 1000),
  status       text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
  admin_note   text not null default '',
  created_at   timestamptz not null default now(),
  check ((kind = 'product' and product_id is not null) or (kind = 'store' and store_id is not null))
);
create unique index reports_once_product on reports (reporter_id, product_id) where kind = 'product';
create unique index reports_once_store on reports (reporter_id, store_id) where kind = 'store';

-- Append-only record of every sensitive action. Updates and deletes are refused.
create table audit_log (
  id           bigserial primary key,
  actor_id     uuid references profiles (id),
  action       text not null,
  target_type  text not null default '',
  target_id    text not null default '',
  reason       text not null default '',
  meta         jsonb not null default '{}',
  created_at   timestamptz not null default now()
);
create function audit_log_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'The audit log cannot be changed.';
end $$;
create trigger audit_no_update before update or delete on audit_log
  for each row execute function audit_log_is_append_only();
create trigger audit_no_truncate before truncate on audit_log
  for each statement execute function audit_log_is_append_only();

-- Request counters for rate limiting. Unlogged: fast, and losing them in a crash is harmless.
create unlogged table rate_limits (
  bucket        text not null,
  ident         text not null,
  window_start  timestamptz not null default now(),
  hits          integer not null default 0,
  primary key (bucket, ident)
);

-- A profile for every Google account that signs in.
create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name, avatar_url)
  values (new.id, lower(new.email),
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
          coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', ''))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- Lock everything: the browser may call functions, never touch tables.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
