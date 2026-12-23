-- 011: profile pictures, administrators cannot sell or buy, messages without orders, admin-to-store messages,
-- events with tickets (paid through PayChangu, unique codes, scanned once).
-- NEW project: run after 010 and before 099.   EXISTING project: run this file once on its own.

-- ============================== profile pictures ==============================
alter table profiles add column if not exists avatar_id uuid references images (id) on delete set null;

create or replace function drop_image_if_unused(p_image uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_image is null then return; end if;
  if not exists (select 1 from product_images where image_id = p_image) and not exists (select 1 from stores where logo_id = p_image)
     and not exists (select 1 from profiles where avatar_id = p_image) and not exists (select 1 from events where cover_id = p_image) then
    delete from images where id = p_image;
  end if;
end $$;

create or replace function api_me() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); p profiles; s stores;
begin
  if u is null then return null; end if;
  perform rl('read', 240, 60);
  select * into p from profiles where id = u;
  if not found then return null; end if;
  select * into s from stores where owner_id = u;
  return jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name, 'avatar_url', p.avatar_url, 'avatar_id', p.avatar_id,
    'whatsapp', p.whatsapp, 'role', p.role, 'is_admin', p.is_admin,
    'store', case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug,
               'status', s.status, 'verified', s.is_verified, 'logo', s.logo_id) end,
    'unread_notifications', (select count(*) from notifications n where n.user_id = u and n.read_at is null),
    'unread_messages', (select coalesce(sum(
        (select count(*) from messages m where m.conversation_id = c.id and m.sender_id <> u
            and m.id > case when c.buyer_id = u then c.buyer_read_id else c.seller_read_id end)), 0)
        from conversations c where c.buyer_id = u or c.seller_id = u));
end $$;

drop function if exists api_update_profile(text, text);
create function api_update_profile(p_name text, p_whatsapp text default null, p_avatar uuid default null, p_clear_avatar boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); n text := trim(coalesce(p_name, '')); w text; old uuid;
begin
  perform rl('write', 60, 600);
  if char_length(n) not between 1 and 80 then perform bad('Enter your name (up to 80 characters).'); end if;
  if p_whatsapp is not null then
    w := norm_whatsapp(p_whatsapp);
    if w is null then perform bad('Enter a Malawi WhatsApp number, for example 0990063000.'); end if;
  end if;
  select avatar_id into old from profiles where id = u;
  if p_avatar is not null then perform own_image(p_avatar, u); end if;
  update profiles set full_name = n,
    whatsapp = coalesce(w, whatsapp),
    avatar_id = case when p_clear_avatar then null when p_avatar is not null then p_avatar else avatar_id end
  where id = u;
  if old is not null and old is distinct from (select avatar_id from profiles where id = u) then perform drop_image_if_unused(old); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ============================== administrators oversee; they do not sell or buy ==============================
create or replace function block_admin_selling() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from profiles where id = new.owner_id and is_admin) then
    raise exception 'Administrator accounts cannot open stores.' using errcode = 'PT403';
  end if;
  return new;
end $$;
drop trigger if exists stores_no_admin on stores;
create trigger stores_no_admin before insert on stores for each row execute function block_admin_selling();

create or replace function block_admin_buying() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from profiles where id = new.buyer_id and is_admin) then
    raise exception 'Administrator accounts cannot place orders.' using errcode = 'PT403';
  end if;
  return new;
end $$;
drop trigger if exists orders_no_admin on orders;
create trigger orders_no_admin before insert on orders for each row execute function block_admin_buying();

-- Revenue on the admin overview is the platform's own income (fees). Ticket money belongs to the store owners.
create or replace function api_admin_overview() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'users', (select count(*) from profiles), 'sellers', (select count(*) from profiles where role = 'seller'),
    'stores', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from stores group by status) t),
    'products', (select count(*) from products where deleted_at is null),
    'orders', (select count(*) from orders),
    'open_reports', (select count(*) from reports where status = 'open'),
    'pending_payments', (select count(*) from payments where status = 'pending'),
    'revenue', coalesce((select sum(amount) from payments where status = 'successful' and purpose in ('store_registration', 'boost')), 0),
    'ticket_gross', coalesce((select sum(amount) from payments where status = 'successful' and purpose = 'ticket'), 0),
    'tickets_sold', (select count(*) from tickets),
    'events', (select count(*) from events where status = 'published'),
    'active_boosts', (select count(*) from boosts where status = 'active' and expires_at > now()),
    'boost_days', setting_num('boost_days'));
end $$;

-- ============================== messages without an order, and from the admin team ==============================
alter table conversations alter column order_id drop not null;
alter table conversations add column if not exists kind text not null default 'order' check (kind in ('order', 'inquiry', 'admin'));
alter table conversations add column if not exists product_id uuid references products (id) on delete set null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'conv_order_kind') then
    alter table conversations add constraint conv_order_kind check ((kind = 'order') = (order_id is not null));
  end if;
end $$;
create unique index if not exists conv_inquiry_product on conversations (buyer_id, product_id) where kind = 'inquiry' and product_id is not null;
create unique index if not exists conv_inquiry_store on conversations (buyer_id, store_id) where kind = 'inquiry' and product_id is null;
create unique index if not exists conv_admin_store on conversations (buyer_id, store_id) where kind = 'admin';

create or replace function conv_other(c conversations, u uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when c.kind = 'admin' and c.buyer_id <> u then 'Campus Marketplace team'
    when c.buyer_id = u then (select name from stores where id = c.store_id)
    else (select coalesce(nullif(full_name, ''), email) from profiles where id = c.buyer_id) end
$$;
create or replace function conv_title(c conversations, u uuid) returns text language sql stable security definer set search_path = public as $$
  select case c.kind
    when 'order' then (select 'Order ' || o.number || ': ' || o.product_title from orders o where o.id = c.order_id)
    when 'inquiry' then coalesce((select 'About: ' || title from products where id = c.product_id), 'Question for the store')
    else case when c.buyer_id = u then 'Message to the store owner' else 'Message from the team' end end
$$;
create or replace function conv_find(p_ref text, u uuid) returns conversations language plpgsql stable security definer set search_path = public as $$
declare c conversations;
begin
  select c2.* into c from conversations c2 where (c2.buyer_id = u or c2.seller_id = u) and (
      c2.id::text = p_ref or c2.order_id = (select o.id from orders o where o.number = p_ref));
  return c;
end $$;

drop function if exists api_conversations();
create function api_conversations() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(row order by last_at desc), '[]') from (
    select jsonb_build_object('ref', c.id, 'kind', c.kind, 'title', conv_title(c, u), 'other', conv_other(c, u),
        'role', case when c.buyer_id = u then 'buyer' else 'seller' end,
        'last', (select left(body, 80) from messages m where m.conversation_id = c.id order by id desc limit 1),
        'unread', (select count(*) from messages m where m.conversation_id = c.id and m.sender_id <> u
                   and m.id > case when c.buyer_id = u then c.buyer_read_id else c.seller_read_id end)) as row,
      coalesce((select max(created_at) from messages m where m.conversation_id = c.id), c.created_at) as last_at
    from conversations c where c.buyer_id = u or c.seller_id = u) t);
end $$;

drop function if exists api_conversation(text, bigint);
create function api_conversation(p_ref text, p_after bigint default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); c conversations; latest bigint; msgs jsonb;
begin
  perform rl('poll', 90, 60);
  c := conv_find(p_ref, u);
  if c.id is null then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.sender_id = u, 'body', m.body, 'at', m.created_at) order by m.id), '[]'), coalesce(max(m.id), 0)
    into msgs, latest from messages m where m.conversation_id = c.id and m.id > coalesce(p_after, 0);
  if latest > 0 then
    if c.buyer_id = u then update conversations set buyer_read_id = greatest(buyer_read_id, latest) where id = c.id;
    else update conversations set seller_read_id = greatest(seller_read_id, latest) where id = c.id; end if;
    update notifications set read_at = now() where user_id = u and group_key = 'conv:' || c.id and read_at is null;
  end if;
  return jsonb_build_object('ref', c.id, 'kind', c.kind, 'title', conv_title(c, u), 'other', conv_other(c, u),
    'role', case when c.buyer_id = u then 'buyer' else 'seller' end,
    'order_number', (select number from orders where id = c.order_id),
    'product_slug', (select slug from products where id = c.product_id),
    'store_slug', (select slug from stores where id = c.store_id),
    'messages', msgs);
end $$;

drop function if exists api_send_message(text, text);
create function api_send_message(p_ref text, p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); c conversations; b text := trim(coalesce(p_body, '')); other uuid; mid bigint; who text; ttl text;
begin
  perform rl('message', 30, 60);
  if char_length(b) not between 1 and 2000 then perform bad('Write a message of up to 2000 characters.'); end if;
  c := conv_find(p_ref, u);
  if c.id is null then perform bad('Conversation not found.'); end if;
  insert into messages (conversation_id, sender_id, body) values (c.id, u, b) returning id into mid;
  other := case when c.buyer_id = u then c.seller_id else c.buyer_id end;
  who := conv_other(c, other);
  ttl := case c.kind when 'order' then 'New message about order ' || (select number from orders where id = c.order_id)
                     when 'admin' then case when other = c.seller_id then 'Message from the Campus Marketplace team' else 'Reply from ' || who end
                     else 'New message from ' || who end;
  perform notify(other, 'message', ttl, left(b, 80), '#/messages/' || c.id, 'conv:' || c.id);
  return jsonb_build_object('id', mid);
end $$;

-- A buyer asks a store a question before ordering. One thread per buyer and product (or per buyer and store).
create function api_start_conversation(p_product uuid default null, p_store uuid default null, p_body text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); b text := trim(coalesce(p_body, '')); pr products; s stores; c conversations; me profiles;
begin
  perform rl('start_conv', 20, 3600);
  select * into me from profiles where id = u;
  if me.is_admin then perform bad('Administrators message store owners from the admin dashboard.'); end if;
  if char_length(b) not between 1 and 2000 then perform bad('Write a message of up to 2000 characters.'); end if;
  if p_product is not null then
    select * into pr from products where id = p_product;
    if not found or not visible_product(pr) then perform bad('That listing is not available.'); end if;
    select * into s from stores where id = pr.store_id;
  elsif p_store is not null then
    select * into s from stores where id = p_store and status = 'active';
    if not found then perform bad('That store is not available.'); end if;
  else perform bad('Choose a listing or a store to message.'); end if;
  if s.owner_id = u then perform bad('This is your own store.'); end if;
  select * into c from conversations where kind = 'inquiry' and buyer_id = u and store_id = s.id and product_id is not distinct from pr.id;
  if not found then
    insert into conversations (kind, buyer_id, seller_id, store_id, product_id) values ('inquiry', u, s.owner_id, s.id, pr.id) returning * into c;
  end if;
  insert into messages (conversation_id, sender_id, body) values (c.id, u, b);
  perform notify(s.owner_id, 'message', 'New message from ' || coalesce(nullif(me.full_name, ''), 'a buyer'), left(b, 80), '#/messages/' || c.id, 'conv:' || c.id);
  return jsonb_build_object('ref', c.id);
end $$;

-- The admin team writes to a store owner.
create function api_admin_message_store(p_store uuid, p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); b text := trim(coalesce(p_body, '')); s stores; c conversations;
begin
  perform rl('message', 60, 60);
  if char_length(b) not between 1 and 2000 then perform bad('Write a message of up to 2000 characters.'); end if;
  select * into s from stores where id = p_store;
  if not found then perform bad('Store not found.'); end if;
  select * into c from conversations where kind = 'admin' and buyer_id = a and store_id = s.id;
  if not found then
    insert into conversations (kind, buyer_id, seller_id, store_id) values ('admin', a, s.owner_id, s.id) returning * into c;
    perform write_audit(a, 'message.started_with_store', 'store', s.id::text, 'Admin started a conversation with the store owner');
  end if;
  insert into messages (conversation_id, sender_id, body) values (c.id, a, b);
  perform notify(s.owner_id, 'message', 'Message from the Campus Marketplace team', left(b, 80), '#/messages/' || c.id, 'conv:' || c.id);
  return jsonb_build_object('ref', c.id);
end $$;

-- ============================== events and tickets ==============================
alter table payments drop constraint if exists payments_purpose_check;
alter table payments add constraint payments_purpose_check check (purpose in ('store_registration', 'boost', 'ticket'));

create table events (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references stores (id),
  slug         text not null unique,
  title        text not null check (char_length(title) between 3 and 120),
  description  text not null default '' check (char_length(description) <= 4000),
  venue        text not null check (char_length(venue) between 2 and 160),
  starts_at    timestamptz not null,
  ends_at      timestamptz,
  cover_id     uuid references images (id) on delete set null,
  design       text not null default 'classic' check (design in ('classic', 'midnight', 'forest', 'sunrise', 'berry')),
  status       text not null default 'draft' check (status in ('draft', 'published', 'cancelled', 'suspended')),
  views        integer not null default 0,
  created_at   timestamptz not null default now()
);
create index events_public on events (starts_at) where status = 'published';
create index events_store on events (store_id, created_at desc);

create table ticket_types (
  id        uuid primary key default gen_random_uuid(),
  event_id  uuid not null references events (id) on delete cascade,
  name      text not null check (char_length(name) between 2 and 40),
  price     numeric(12, 2) not null check (price between 100 and 5000000),
  quantity  integer not null check (quantity between 1 and 100000),
  admits    integer not null default 1 check (admits between 1 and 10),
  position  integer not null default 0
);
create index ticket_types_event on ticket_types (event_id, position);

create table ticket_purchases (
  id              uuid primary key default gen_random_uuid(),
  buyer_id        uuid not null references profiles (id),
  event_id        uuid not null references events (id),
  ticket_type_id  uuid not null references ticket_types (id),
  quantity        integer not null check (quantity between 1 and 10),
  amount          numeric(12, 2) not null,
  payment_id      uuid not null unique references payments (id),
  status          text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  expires_at      timestamptz not null,
  created_at      timestamptz not null default now()
);
create index ticket_purchases_event on ticket_purchases (event_id, created_at desc);
create index ticket_purchases_buyer on ticket_purchases (buyer_id, created_at desc);

create table tickets (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique check (code ~ '^[A-Z0-9]{12}$'),
  event_id        uuid not null references events (id),
  ticket_type_id  uuid not null references ticket_types (id),
  purchase_id     uuid not null references ticket_purchases (id),
  owner_id        uuid not null references profiles (id),
  status          text not null default 'valid' check (status in ('valid', 'used', 'void')),
  used_at         timestamptz,
  used_by         uuid references profiles (id),
  created_at      timestamptz not null default now()
);
create index tickets_owner on tickets (owner_id, created_at desc);
create index tickets_event on tickets (event_id);

alter table events enable row level security;
alter table ticket_types enable row level security;
alter table ticket_purchases enable row level security;
alter table tickets enable row level security;
revoke all on events, ticket_types, ticket_purchases, tickets from anon, authenticated;

-- Tickets still on sale for one type: capacity, minus tickets issued, minus other people's unpaid holds (15 minutes).
create function ticket_available(p_type uuid, p_exclude uuid default null) returns integer language sql stable security definer set search_path = public as $$
  select greatest(tt.quantity
    - (select count(*) from tickets t where t.ticket_type_id = tt.id)
    - coalesce((select sum(tp.quantity) from ticket_purchases tp join payments pay on pay.id = tp.payment_id
                where tp.ticket_type_id = tt.id and tp.status = 'pending' and tp.expires_at > now() and pay.status = 'pending'
                  and tp.id is distinct from p_exclude), 0), 0)::integer
  from ticket_types tt where tt.id = p_type
$$;

-- 12 characters from a secure random source. A clash is caught by the unique index and retried.
create function new_ticket_code() returns text language sql volatile as $$
  select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
$$;

create function norm_code(p text) returns text language sql immutable as $$ select regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g') $$;

create function event_card(e events) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', e.id, 'slug', e.slug, 'title', e.title, 'venue', e.venue, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
    'cover', e.cover_id, 'design', e.design, 'status', e.status,
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'verified', s.is_verified, 'logo', s.logo_id),
    'from_price', (select min(price) from ticket_types where event_id = e.id),
    'available', (select coalesce(sum(ticket_available(id)), 0) from ticket_types where event_id = e.id))
  from stores s where s.id = e.store_id
$$;

-- payment page text: event tickets show the event and ticket type
create or replace function payment_json(p payments) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('reference', p.reference, 'purpose', p.purpose, 'amount', p.amount, 'currency', p.currency,
    'status', p.status, 'mobile_masked', p.mobile_masked, 'operator', p.operator, 'created_at', p.created_at,
    'waiting', p.status = 'pending' and p.charge_id <> '' and p.stk_sent_at is not null and p.stk_sent_at > now() - interval '180 seconds',
    'store', (select name from stores where id = p.store_id),
    'product', case when p.purpose = 'ticket'
      then (select e.title || ': ' || tp.quantity || ' x ' || tt.name from ticket_purchases tp join events e on e.id = tp.event_id join ticket_types tt on tt.id = tp.ticket_type_id where tp.payment_id = p.id)
      else (select title from products where id = p.product_id) end,
    'event_slug', (select e.slug from ticket_purchases tp join events e on e.id = tp.event_id where tp.payment_id = p.id))
$$;

-- ---- seller side ----
create function api_save_event(p_id uuid, p_title text, p_description text, p_venue text, p_starts_at timestamptz, p_ends_at timestamptz,
                               p_design text, p_cover uuid, p_types jsonb, p_publish boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; e events; t jsonb; tid uuid; tt ticket_types; n integer := 0; sold integer; keep uuid[] := '{}'; sl text; was_published boolean := false; old_cover uuid;
begin
  perform rl('event_save', 60, 3600);
  s := my_active_store(u);
  if char_length(trim(coalesce(p_title, ''))) not between 3 and 120 then perform bad('The event name must be 3 to 120 characters.'); end if;
  if char_length(trim(coalesce(p_venue, ''))) not between 2 and 160 then perform bad('Enter the venue.'); end if;
  if char_length(coalesce(p_description, '')) > 4000 then perform bad('The description is too long.'); end if;
  if p_design not in ('classic', 'midnight', 'forest', 'sunrise', 'berry') then perform bad('Choose a ticket design.'); end if;
  if p_starts_at is null then perform bad('Choose the date and time the event starts.'); end if;
  if p_ends_at is not null and p_ends_at <= p_starts_at then perform bad('The end time must be after the start time.'); end if;
  if jsonb_typeof(p_types) <> 'array' or jsonb_array_length(p_types) not between 1 and 6 then perform bad('Add between 1 and 6 ticket types.'); end if;
  perform own_image(p_cover, u);
  if p_id is null then
    if p_starts_at <= now() then perform bad('The event must start in the future.'); end if;
    sl := make_slug(p_title) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
    insert into events (store_id, slug, title, description, venue, starts_at, ends_at, cover_id, design)
    values (s.id, sl, trim(p_title), trim(coalesce(p_description, '')), trim(p_venue), p_starts_at, p_ends_at, p_cover, p_design) returning * into e;
  else
    select * into e from events where id = p_id and store_id = s.id for update;
    if not found then perform bad('Event not found.'); end if;
    if e.status in ('cancelled', 'suspended') then perform bad('This event can no longer be edited.'); end if;
    was_published := e.status = 'published';
    old_cover := e.cover_id;
    update events set title = trim(p_title), description = trim(coalesce(p_description, '')), venue = trim(p_venue), starts_at = p_starts_at, ends_at = p_ends_at,
      cover_id = p_cover, design = p_design where id = e.id returning * into e;
  end if;
  for t in select * from jsonb_array_elements(p_types) loop
    n := n + 1;
    if char_length(trim(coalesce(t ->> 'name', ''))) not between 2 and 40 then perform bad('Each ticket type needs a name of 2 to 40 characters.'); end if;
    if coalesce((t ->> 'price')::numeric, 0) not between 100 and 5000000 then perform bad('Ticket prices must be between MK100 and MK5,000,000.'); end if;
    if coalesce((t ->> 'quantity')::integer, 0) not between 1 and 100000 then perform bad('Enter how many tickets of each type you are selling.'); end if;
    if coalesce((t ->> 'admits')::integer, 1) not between 1 and 10 then perform bad('A ticket can admit between 1 and 10 people.'); end if;
    tid := nullif(t ->> 'id', '')::uuid;
    if tid is not null then
      select * into tt from ticket_types where id = tid and event_id = e.id for update;
      if not found then perform bad('A ticket type was not found.'); end if;
      select count(*) into sold from tickets where ticket_type_id = tt.id;
      if (t ->> 'quantity')::integer < sold then perform bad(tt.name || ': you have already sold ' || sold || ', so you cannot sell fewer than that.'); end if;
      if sold > 0 and coalesce((t ->> 'admits')::integer, 1) <> tt.admits then perform bad(tt.name || ': the number of people admitted cannot change after tickets are sold.'); end if;
      update ticket_types set name = trim(t ->> 'name'), price = (t ->> 'price')::numeric, quantity = (t ->> 'quantity')::integer,
        admits = coalesce((t ->> 'admits')::integer, 1), position = n where id = tt.id;
      keep := keep || tt.id;
    else
      insert into ticket_types (event_id, name, price, quantity, admits, position)
      values (e.id, trim(t ->> 'name'), (t ->> 'price')::numeric, (t ->> 'quantity')::integer, coalesce((t ->> 'admits')::integer, 1), n) returning id into tid;
      keep := keep || tid;
    end if;
  end loop;
  begin
    delete from ticket_types where event_id = e.id and not (id = any(keep));
  exception when foreign_key_violation then
    perform bad('A ticket type that already has sales cannot be removed.');
  end;
  if p_publish and e.status = 'draft' then
    if e.starts_at <= now() then perform bad('The event must start in the future to be published.'); end if;
    update events set status = 'published' where id = e.id;
  end if;
  if old_cover is not null and old_cover is distinct from p_cover then perform drop_image_if_unused(old_cover); end if;
  return jsonb_build_object('id', e.id, 'slug', e.slug);
exception when invalid_text_representation or numeric_value_out_of_range then
  perform bad('Check the ticket prices and quantities.');
end $$;

create function event_stats(p_event uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'sold', (select count(*) from tickets where event_id = p_event),
    'checked_in', (select count(*) from tickets where event_id = p_event and status = 'used'),
    'capacity', (select coalesce(sum(quantity), 0) from ticket_types where event_id = p_event),
    'revenue', (select coalesce(sum(amount), 0) from ticket_purchases where event_id = p_event and status = 'paid'))
$$;

create function api_my_events() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores;
begin
  perform rl('read', 120, 60);
  s := my_active_store(u);
  return (select coalesce(jsonb_agg(event_card(e) || event_stats(e.id) order by e.starts_at desc), '[]') from events e where e.store_id = s.id);
end $$;

create function api_my_event(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; e events;
begin
  perform rl('read', 120, 60);
  s := my_active_store(u);
  select * into e from events where id = p_id and store_id = s.id;
  if not found then return null; end if;
  return event_card(e) || event_stats(e.id) || jsonb_build_object('description', e.description,
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price', t.price, 'quantity', t.quantity, 'admits', t.admits,
         'sold', (select count(*) from tickets x where x.ticket_type_id = t.id), 'checked_in', (select count(*) from tickets x where x.ticket_type_id = t.id and x.status = 'used'),
         'available', ticket_available(t.id)) order by t.position), '[]') from ticket_types t where t.event_id = e.id),
    'recent', (select coalesce(jsonb_agg(r), '[]') from (
        select jsonb_build_object('buyer', coalesce(nullif(pr.full_name, ''), pr.email), 'type', tt.name, 'quantity', tp.quantity, 'amount', tp.amount, 'at', tp.created_at) r
        from ticket_purchases tp join profiles pr on pr.id = tp.buyer_id join ticket_types tt on tt.id = tp.ticket_type_id
        where tp.event_id = e.id and tp.status = 'paid' order by tp.created_at desc limit 20) x));
end $$;

create function api_set_event_status(p_id uuid, p_status text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; e events; sold integer;
begin
  perform rl('event_save', 60, 3600);
  s := my_active_store(u);
  select * into e from events where id = p_id and store_id = s.id for update;
  if not found then perform bad('Event not found.'); end if;
  if p_status not in ('draft', 'published', 'cancelled') then perform bad('Unknown status.'); end if;
  if e.status in ('cancelled', 'suspended') then perform bad('This event can no longer be changed.'); end if;
  select count(*) into sold from tickets where event_id = e.id;
  if p_status = 'published' and e.starts_at <= now() then perform bad('The event must start in the future to be published.'); end if;
  if p_status = 'cancelled' and sold > 0 then perform bad('Tickets have already been sold for this event. Contact the Campus Marketplace team to cancel it.'); end if;
  update events set status = p_status where id = e.id;
  return jsonb_build_object('ok', true);
end $$;

create function api_delete_event(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; e events;
begin
  perform rl('event_save', 60, 3600);
  s := my_active_store(u);
  select * into e from events where id = p_id and store_id = s.id for update;
  if not found then perform bad('Event not found.'); end if;
  if exists (select 1 from ticket_purchases where event_id = e.id) then perform bad('This event has ticket orders, so it cannot be deleted. Unpublish it instead.'); end if;
  delete from events where id = e.id;
  perform drop_image_if_unused(e.cover_id);
  return jsonb_build_object('ok', true);
end $$;

-- ---- scanning at the door: a code works once ----
create function ticket_view(t tickets, state text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('state', state, 'code', t.code, 'event', e.title, 'type', tt.name, 'admits', tt.admits,
    'holder', coalesce(nullif(p.full_name, ''), p.email), 'used_at', t.used_at, 'starts_at', e.starts_at)
  from events e, ticket_types tt, profiles p where e.id = t.event_id and tt.id = t.ticket_type_id and p.id = t.owner_id
$$;

create function api_check_ticket(p_code text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; t tickets; e events;
begin
  perform rl('scan', 240, 60);
  s := my_active_store(u);
  select tk.* into t from tickets tk join events ev on ev.id = tk.event_id where tk.code = norm_code(p_code) and ev.store_id = s.id;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  select * into e from events where id = t.event_id;
  if e.status in ('cancelled', 'suspended') then return ticket_view(t, 'event_off'); end if;
  return ticket_view(t, case t.status when 'valid' then 'valid' when 'used' then 'used' else 'void' end);
end $$;

create function api_redeem_ticket(p_code text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; t tickets; e events;
begin
  perform rl('scan', 240, 60);
  s := my_active_store(u);
  select tk.* into t from tickets tk join events ev on ev.id = tk.event_id where tk.code = norm_code(p_code) and ev.store_id = s.id for update of tk;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  select * into e from events where id = t.event_id;
  if e.status in ('cancelled', 'suspended') then return ticket_view(t, 'event_off'); end if;
  if t.status = 'used' then return ticket_view(t, 'used'); end if;
  if t.status <> 'valid' then return ticket_view(t, 'void'); end if;
  update tickets set status = 'used', used_at = now(), used_by = u where id = t.id returning * into t;
  return ticket_view(t, 'ok');
end $$;

-- ---- buyer side ----
create function api_events(p_q text default '', p_page integer default 1) returns jsonb language plpgsql security definer set search_path = public as $$
declare q text := '%' || lower(trim(coalesce(p_q, ''))) || '%'; pg integer := greatest(coalesce(p_page, 1), 1);
begin
  perform rl('read', 240, 60);
  return jsonb_build_object('page', pg,
    'total', (select count(*) from events e join stores s on s.id = e.store_id where e.status = 'published' and s.status = 'active' and coalesce(e.ends_at, e.starts_at) > now() and (lower(e.title) like q or lower(e.venue) like q)),
    'items', (select coalesce(jsonb_agg(event_card(e) order by e.starts_at), '[]') from (
        select e2.* from events e2 join stores s on s.id = e2.store_id where e2.status = 'published' and s.status = 'active'
          and coalesce(e2.ends_at, e2.starts_at) > now() and (lower(e2.title) like q or lower(e2.venue) like q)
        order by e2.starts_at offset (pg - 1) * 12 limit 12) e));
end $$;

create function api_event(p_slug text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); e events; s stores; owner boolean; adm boolean;
begin
  perform rl('read', 240, 60);
  select * into e from events where slug = p_slug;
  if not found then return null; end if;
  select * into s from stores where id = e.store_id;
  owner := u is not null and s.owner_id = u;
  adm := u is not null and exists (select 1 from profiles where id = u and is_admin);
  if not (owner or adm) and not (e.status = 'published' and s.status = 'active') then return null; end if;
  if not owner then update events set views = views + 1 where id = e.id; end if;
  return event_card(e) || jsonb_build_object('description', e.description, 'is_owner', owner, 'is_admin', adm,
    'store_id', s.id, 'ended', coalesce(e.ends_at, e.starts_at) <= now(),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price', t.price, 'admits', t.admits, 'available', ticket_available(t.id)) order by t.position), '[]')
              from ticket_types t where t.event_id = e.id));
end $$;

create function api_buy_tickets(p_type uuid, p_qty integer) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); tt ticket_types; e events; s stores; pay payments; left_ integer; holds integer; tp ticket_purchases;
begin
  perform rl('buy_ticket', 20, 3600);
  if exists (select 1 from profiles where id = u and is_admin) then perform bad('Administrator accounts cannot buy tickets.'); end if;
  if coalesce(p_qty, 0) not between 1 and 10 then perform bad('You can buy between 1 and 10 tickets at a time.'); end if;
  select * into tt from ticket_types where id = p_type for update;
  if not found then perform bad('That ticket is not available.'); end if;
  select * into e from events where id = tt.event_id;
  select * into s from stores where id = e.store_id;
  if e.status <> 'published' or s.status <> 'active' or coalesce(e.ends_at, e.starts_at) <= now() then perform bad('Tickets for this event are not on sale.'); end if;
  if s.owner_id = u then perform bad('You cannot buy tickets to your own event.'); end if;
  select count(*) into holds from ticket_purchases x join payments p on p.id = x.payment_id
    where x.buyer_id = u and x.status = 'pending' and x.expires_at > now() and p.status = 'pending';
  if holds >= 3 then perform bad('You have unpaid ticket orders. Pay for them or wait 15 minutes before ordering more.'); end if;
  left_ := ticket_available(tt.id);
  if left_ < p_qty then perform bad(case when left_ = 0 then 'Sorry, this ticket is sold out.' else 'Only ' || left_ || ' of this ticket left.' end); end if;
  pay := new_payment(u, s.id, 'ticket', tt.price * p_qty);
  insert into ticket_purchases (buyer_id, event_id, ticket_type_id, quantity, amount, payment_id, expires_at)
  values (u, e.id, tt.id, p_qty, tt.price * p_qty, pay.id, now() + interval '15 minutes') returning * into tp;
  return jsonb_build_object('payment', pay.reference);
end $$;

create function api_my_tickets() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return jsonb_build_object(
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'status', t.status, 'used_at', t.used_at, 'type', tt.name, 'admits', tt.admits,
        'event', jsonb_build_object('title', e.title, 'slug', e.slug, 'venue', e.venue, 'starts_at', e.starts_at, 'design', e.design, 'status', e.status, 'cover', e.cover_id),
        'store', (select name from stores where id = e.store_id)) order by e.starts_at desc, t.created_at), '[]')
      from tickets t join events e on e.id = t.event_id join ticket_types tt on tt.id = t.ticket_type_id where t.owner_id = u),
    'pending', (select coalesce(jsonb_agg(jsonb_build_object('reference', p.reference, 'event', e.title, 'type', tt.name, 'quantity', tp.quantity, 'amount', tp.amount, 'expires_at', tp.expires_at) order by tp.created_at desc), '[]')
      from ticket_purchases tp join payments p on p.id = tp.payment_id join events e on e.id = tp.event_id join ticket_types tt on tt.id = tp.ticket_type_id
      where tp.buyer_id = u and tp.status = 'pending' and tp.expires_at > now() and p.status = 'pending'));
end $$;

-- ---- payment confirmation and closing (the website server calls these, never a browser) ----
create or replace function svc_confirm_payment(p_reference text, p_txref text, p_via text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p payments; s stores; b boosts; days integer; tp ticket_purchases; ev events; ttl text; i integer; code text; made integer := 0;
begin
  select * into p from payments where reference = p_reference for update;
  if not found then return jsonb_build_object('outcome', 'unknown_payment'); end if;
  if p.status = 'successful' then return jsonb_build_object('outcome', 'already_confirmed'); end if;
  if p.status = 'cancelled' then
    perform write_audit(null, 'payment.paid_after_cancel', 'payment', p.id::text, 'Money arrived for a cancelled payment: review manually', jsonb_build_object('txref', p_txref));
    return jsonb_build_object('outcome', 'cancelled');
  end if;
  update payments set status = 'successful', transaction_reference = coalesce(nullif(p_txref, ''), transaction_reference),
    confirmed_at = now(), confirmed_via = p_via where id = p.id;
  select * into s from stores where id = p.store_id for update;
  if p.purpose = 'store_registration' then
    if s.status = 'pending_payment' then
      update stores set status = 'active', is_verified = true, verified_at = now() where id = s.id;
      perform write_audit(null, 'store.activated_and_verified', 'store', s.id::text, 'Registration payment confirmed', jsonb_build_object('payment', p.reference, 'via', p_via));
      perform notify(s.owner_id, 'store', 'Your store is live', s.name || ' is now active and verified.', '#/seller');
    end if;
  elsif p.purpose = 'boost' then
    select * into b from boosts where payment_id = p.id for update;
    if found and b.status = 'pending' and s.status = 'active' then
      update boosts set status = 'active', starts_at = now(), expires_at = now() + make_interval(days => b.duration_days) where id = b.id;
      perform write_audit(null, 'boost.activated', 'boost', b.id::text, 'Boost payment confirmed', jsonb_build_object('payment', p.reference, 'via', p_via));
      perform notify(s.owner_id, 'boost', 'Your boost is live', 'It runs for ' || b.duration_days || ' days.', '#/seller/boosts');
    else
      perform write_audit(null, 'payment.paid_but_inactive', 'payment', p.id::text, 'Payment confirmed but the boost could not start', jsonb_build_object('via', p_via));
    end if;
  elsif p.purpose = 'ticket' then
    select * into tp from ticket_purchases where payment_id = p.id for update;
    if found and tp.status = 'pending' then
      perform 1 from ticket_types where id = tp.ticket_type_id for update;
      select * into ev from events where id = tp.event_id;
      if ticket_available(tp.ticket_type_id, tp.id) >= tp.quantity then
        while made < tp.quantity loop
          begin
            insert into tickets (code, event_id, ticket_type_id, purchase_id, owner_id) values (new_ticket_code(), tp.event_id, tp.ticket_type_id, tp.id, tp.buyer_id);
            made := made + 1;
          exception when unique_violation then null; -- a clash of codes is astronomically rare; try another
          end;
        end loop;
        update ticket_purchases set status = 'paid' where id = tp.id;
        perform write_audit(null, 'tickets.issued', 'event', ev.id::text, 'Ticket payment confirmed', jsonb_build_object('payment', p.reference, 'quantity', tp.quantity, 'via', p_via));
        perform notify(tp.buyer_id, 'ticket', 'Your tickets are ready', ev.title, '#/tickets');
        perform notify(s.owner_id, 'ticket', 'Tickets sold', tp.quantity || ' ticket(s) sold for ' || ev.title, '#/seller/events/' || ev.id, 'tix:' || ev.id);
      else
        update ticket_purchases set status = 'failed' where id = tp.id;
        perform write_audit(null, 'payment.paid_but_inactive', 'payment', p.id::text, 'Tickets sold out before the payment arrived: refund the buyer manually', jsonb_build_object('via', p_via));
        perform notify(tp.buyer_id, 'ticket', 'Your payment arrived after the tickets sold out', 'Please contact the Campus Marketplace team about a refund.', '#/tickets');
      end if;
    end if;
  end if;
  return jsonb_build_object('outcome', 'confirmed');
end $$;

create or replace function svc_close_payment(p_reference text, p_status text) returns jsonb language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if p_status not in ('failed', 'cancelled') then raise exception 'bad status'; end if;
  select * into p from payments where reference = p_reference for update;
  if not found or p.status <> 'pending' then return jsonb_build_object('outcome', 'ignored'); end if;
  update payments set status = p_status where id = p.id;
  if p.purpose = 'boost' then update boosts set status = 'cancelled' where payment_id = p.id and status = 'pending'; end if;
  if p.purpose = 'ticket' then update ticket_purchases set status = 'failed' where payment_id = p.id and status = 'pending'; end if;
  return jsonb_build_object('outcome', p_status);
end $$;

-- ---- admin ----
create function api_admin_events(p_status text default '', p_q text default '', p_page integer default 1) returns jsonb language plpgsql security definer set search_path = public as $$
declare q text := '%' || lower(trim(coalesce(p_q, ''))) || '%';
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'total', (select count(*) from events e where (coalesce(p_status, '') = '' or e.status = p_status) and lower(e.title) like q),
    'items', (select coalesce(jsonb_agg(row order by created desc), '[]') from (
      select event_card(e) || event_stats(e.id) || jsonb_build_object('store_id', e.store_id) row, e.created_at created
      from events e where (coalesce(p_status, '') = '' or e.status = p_status) and lower(e.title) like q
      order by e.created_at desc offset page_of(p_page) limit 25) t));
end $$;

create function api_admin_event_action(p_id uuid, p_action text, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); e events; why text := need_reason(p_reason); s stores;
begin
  perform rl('write', 60, 600);
  select * into e from events where id = p_id for update;
  if not found then perform bad('Event not found.'); end if;
  select * into s from stores where id = e.store_id;
  if p_action = 'suspend' then
    if e.status = 'suspended' then perform bad('Already suspended.'); end if;
    update events set status = 'suspended' where id = e.id;
    perform notify(s.owner_id, 'event', 'An event was suspended', e.title || ': ' || why, '#/seller/events');
  elsif p_action = 'restore' then
    if e.status <> 'suspended' then perform bad('This event is not suspended.'); end if;
    update events set status = 'published' where id = e.id;
    perform notify(s.owner_id, 'event', 'An event was restored', e.title, '#/seller/events');
  else perform bad('Unknown action.'); end if;
  perform write_audit(a, 'event.' || p_action, 'event', e.id::text, why);
  return jsonb_build_object('ok', true);
end $$;

-- What each store has taken in ticket money (the platform collects it, so this is what is owed to store owners).
create function api_admin_ticket_sales() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform need_admin(); perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(row order by gross desc), '[]') from (
    select jsonb_build_object('store_id', s.id, 'store', s.name, 'owner', pr.email, 'tickets', count(t.*), 'checked_in', count(t.*) filter (where t.status = 'used'),
      'gross', coalesce((select sum(tp.amount) from ticket_purchases tp join events e2 on e2.id = tp.event_id where e2.store_id = s.id and tp.status = 'paid'), 0)) row,
      coalesce((select sum(tp.amount) from ticket_purchases tp join events e2 on e2.id = tp.event_id where e2.store_id = s.id and tp.status = 'paid'), 0) gross
    from stores s join profiles pr on pr.id = s.owner_id join events e on e.store_id = s.id left join tickets t on t.event_id = e.id
    group by s.id, s.name, pr.email) x);
end $$;

-- ============================== permissions for everything new ==============================
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = any(array['api_update_profile', 'api_conversations', 'api_conversation', 'api_send_message', 'api_start_conversation',
             'api_admin_message_store', 'api_save_event', 'api_my_events', 'api_my_event', 'api_set_event_status', 'api_delete_event', 'api_check_ticket', 'api_redeem_ticket',
             'api_events', 'api_event', 'api_buy_tickets', 'api_my_tickets', 'api_admin_events', 'api_admin_event_action', 'api_admin_ticket_sales']) loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
    if f.proname in ('api_events', 'api_event') then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
  -- internal helpers: only other database functions may call them
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = any(array['conv_other', 'conv_title', 'conv_find', 'ticket_available', 'new_ticket_code', 'norm_code', 'event_card', 'event_stats',
             'ticket_view', 'block_admin_selling', 'block_admin_buying']) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant execute on function svc_confirm_payment(text, text, text) to service_role;
grant execute on function svc_close_payment(text, text) to service_role;
