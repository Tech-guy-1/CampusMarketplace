-- 015: guest ticket buying, names on tickets, admin messages to anyone, admin edits tickets
-- ---------- guests (Supabase "anonymous sign-in"): a buyer can pay for a ticket without making an account ----------
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name, avatar_url, whatsapp)
  values (new.id, coalesce(lower(new.email), 'guest-' || new.id || '@guest.invalid'),
          left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 80),
          left(coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', ''), 500),
          coalesce(norm_whatsapp(new.raw_user_meta_data ->> 'whatsapp'), ''))
  on conflict (id) do nothing;
  return new;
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
    'whatsapp', p.whatsapp, 'is_guest', p.email like '%@guest.invalid', 'role', p.role, 'is_admin', p.is_admin,
    'store', case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug,
               'status', s.status, 'verified', s.is_verified, 'logo', s.logo_id) end,
    'unread_notifications', (select count(*) from notifications n where n.user_id = u and n.read_at is null),
    'unread_messages', (select coalesce(sum(
        (select count(*) from messages m where m.conversation_id = c.id and m.sender_id <> u
            and m.id > case when c.buyer_id = u then c.buyer_read_id else c.seller_read_id end)), 0)
        from conversations c where c.buyer_id = u or c.seller_id = u));
end $$;

-- ---------- names on tickets ----------
alter table ticket_purchases add column if not exists holders jsonb not null default '[]';
alter table tickets add column if not exists holder text not null default '';

drop function if exists api_buy_tickets(uuid, integer);
create function api_buy_tickets(p_type uuid, p_qty integer, p_holders jsonb default '[]') returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); tt ticket_types; e events; s stores; pay payments; left_ integer; holds integer; tp ticket_purchases;
        names jsonb := '[]'; i integer; j integer; one jsonb; n text; parts text[]; label text;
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
  -- one entry per ticket; each entry is the list of first names (one name for a single, two for a couple)
  if jsonb_typeof(coalesce(p_holders, '[]')) <> 'array' or jsonb_array_length(coalesce(p_holders, '[]')) <> p_qty then perform bad('Enter the name for each ticket.'); end if;
  for i in 0 .. p_qty - 1 loop
    one := p_holders -> i;
    if jsonb_typeof(one) <> 'array' or jsonb_array_length(one) <> tt.admits then perform bad('Enter ' || tt.admits || ' name(s) for each "' || tt.name || '" ticket.'); end if;
    parts := '{}';
    for j in 0 .. tt.admits - 1 loop
      n := regexp_replace(trim(coalesce(one ->> j, '')), '[[:cntrl:]]', '', 'g');
      if char_length(n) not between 1 and 30 then perform bad('Each name must be between 1 and 30 characters.'); end if;
      parts := parts || n;
    end loop;
    label := case when cardinality(parts) = 1 then parts[1]
                  else array_to_string(parts[1:cardinality(parts) - 1], ', ') || ' & ' || parts[cardinality(parts)] end;
    names := names || to_jsonb(label);
  end loop;
  select count(*) into holds from ticket_purchases x join payments p on p.id = x.payment_id
    where x.buyer_id = u and x.status = 'pending' and x.expires_at > now() and p.status = 'pending';
  if holds >= 3 then perform bad('You have unpaid ticket orders. Pay for them or wait 15 minutes before ordering more.'); end if;
  left_ := ticket_available(tt.id);
  if left_ < p_qty then perform bad(case when left_ = 0 then 'Sorry, this ticket is sold out.' else 'Only ' || left_ || ' of this ticket left.' end); end if;
  pay := new_payment(u, s.id, 'ticket', tt.price * p_qty);
  insert into ticket_purchases (buyer_id, event_id, ticket_type_id, quantity, amount, payment_id, expires_at, holders)
  values (u, e.id, tt.id, p_qty, tt.price * p_qty, pay.id, now() + interval '15 minutes', names) returning * into tp;
  return jsonb_build_object('payment', pay.reference);
end $$;

do $mig$
declare def text;
  a text := $a$insert into tickets (code, event_id, ticket_type_id, purchase_id, owner_id) values (new_ticket_code(), tp.event_id, tp.ticket_type_id, tp.id, tp.buyer_id);$a$;
  a2 text := $a$insert into tickets (code, event_id, ticket_type_id, purchase_id, owner_id, holder) values (new_ticket_code(), tp.event_id, tp.ticket_type_id, tp.id, tp.buyer_id, coalesce(tp.holders ->> made, ''));$a$;
begin
  select pg_get_functiondef('svc_confirm_payment(text,text,text)'::regprocedure) into def;
  if position(a in def) = 0 then raise exception 'svc_confirm_payment not as expected'; end if;
  execute replace(def, a, a2);
end $mig$;

create or replace function ticket_view(t tickets, state text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('state', state, 'code', t.code, 'event', e.title, 'type', tt.name, 'admits', tt.admits,
    'holder', coalesce(nullif(t.holder, ''), nullif(p.full_name, ''), p.email), 'used_at', t.used_at, 'starts_at', e.starts_at)
  from events e, ticket_types tt, profiles p where e.id = t.event_id and tt.id = t.ticket_type_id and p.id = t.owner_id
$$;

create or replace function api_my_tickets() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return jsonb_build_object(
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'status', t.status, 'used_at', t.used_at, 'type', tt.name, 'price', tt.price, 'admits', tt.admits,
        'reference', pay.reference, 'holder', coalesce(nullif(t.holder, ''), nullif(pr.full_name, ''), pr.email),
        'event', jsonb_build_object('title', e.title, 'slug', e.slug, 'venue', e.venue, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'design', e.design, 'accent', e.accent, 'status', e.status,
          'cover', e.cover_id, 'logo', e.logo_id, 'organiser', e.organiser, 'extra', e.extra, 'contact', e.contact),
        'store', (select name from stores where id = e.store_id)) order by e.starts_at desc, t.created_at), '[]')
      from tickets t join events e on e.id = t.event_id join ticket_types tt on tt.id = t.ticket_type_id
        join ticket_purchases tp on tp.id = t.purchase_id join payments pay on pay.id = tp.payment_id join profiles pr on pr.id = t.owner_id
      where t.owner_id = u),
    'pending', (select coalesce(jsonb_agg(jsonb_build_object('reference', p.reference, 'event', e.title, 'type', tt.name, 'quantity', tp.quantity, 'amount', tp.amount, 'expires_at', tp.expires_at) order by tp.created_at desc), '[]')
      from ticket_purchases tp join payments p on p.id = tp.payment_id join events e on e.id = tp.event_id join ticket_types tt on tt.id = tp.ticket_type_id
      where tp.buyer_id = u and tp.status = 'pending' and tp.expires_at > now() and p.status = 'pending'));
end $$;

-- ---------- the admin team can write to any user; only then can that person reply ----------
alter table conversations alter column store_id drop not null;
create unique index if not exists conv_admin_user on conversations (buyer_id, seller_id) where kind = 'admin' and store_id is null;

create or replace function conv_other(c conversations, u uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when c.kind = 'admin' and c.buyer_id <> u then 'Campus Marketplace team'
    when c.buyer_id = u then coalesce((select name from stores where id = c.store_id), (select coalesce(nullif(full_name, ''), email) from profiles where id = c.seller_id))
    else (select coalesce(nullif(full_name, ''), email) from profiles where id = c.buyer_id) end
$$;

create function api_admin_message_user(p_user uuid, p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); b text := trim(coalesce(p_body, '')); t profiles; c conversations; s stores;
begin
  perform rl('message', 60, 60);
  if char_length(b) not between 1 and 2000 then perform bad('Write a message of up to 2000 characters.'); end if;
  select * into t from profiles where id = p_user;
  if not found or t.email like '%@guest.invalid' then perform bad('That user cannot be messaged.'); end if;
  if t.id = a then perform bad('You cannot message yourself.'); end if;
  select * into s from stores where owner_id = t.id;
  if found then return api_admin_message_store(s.id, b); end if;
  select * into c from conversations where kind = 'admin' and buyer_id = a and seller_id = t.id and store_id is null;
  if not found then
    insert into conversations (kind, buyer_id, seller_id, store_id) values ('admin', a, t.id, null) returning * into c;
    perform write_audit(a, 'message.started_with_user', 'user', t.id::text, 'Admin started a conversation with a user');
  end if;
  insert into messages (conversation_id, sender_id, body) values (c.id, a, b);
  perform notify(t.id, 'message', 'Message from the Campus Marketplace team', left(b, 80), '#/messages/' || c.id, 'conv:' || c.id);
  return jsonb_build_object('ref', c.id);
end $$;

-- ---------- the admin can correct an event: details, ticket prices and numbers, then publish again ----------
create function api_admin_event(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare e events;
begin
  perform need_admin(); perform rl('read', 120, 60);
  select * into e from events where id = p_id;
  if not found then return null; end if;
  return event_card(e) || jsonb_build_object('description', e.description,
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price', t.price, 'quantity', t.quantity, 'admits', t.admits,
        'sold', (select count(*) from tickets x where x.ticket_type_id = t.id), 'available', ticket_available(t.id)) order by t.position), '[]') from ticket_types t where t.event_id = e.id));
end $$;

create function api_admin_edit_event(p_id uuid, p_title text, p_venue text, p_starts_at timestamptz, p_ends_at timestamptz, p_types jsonb, p_publish boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); why text := need_reason(p_reason); e events; s stores; x jsonb; tt ticket_types; used integer; changes jsonb := '[]';
begin
  perform rl('write', 60, 600);
  select * into e from events where id = p_id for update;
  if not found then perform bad('Event not found.'); end if;
  if e.status = 'cancelled' then perform bad('A cancelled event cannot be edited.'); end if;
  select * into s from stores where id = e.store_id;
  if char_length(trim(coalesce(p_title, ''))) not between 3 and 120 then perform bad('The event name must be 3 to 120 characters.'); end if;
  if char_length(trim(coalesce(p_venue, ''))) not between 2 and 160 then perform bad('Enter the venue.'); end if;
  if p_starts_at is null then perform bad('Enter the start date and time.'); end if;
  if p_ends_at is not null and p_ends_at <= p_starts_at then perform bad('The end must be after the start.'); end if;
  for x in select * from jsonb_array_elements(coalesce(p_types, '[]')) loop
    select * into tt from ticket_types where id = (x ->> 'id')::uuid and event_id = e.id for update;
    if not found then perform bad('Unknown ticket type.'); end if;
    if (x ->> 'price')::numeric not between 100 and 5000000 then perform bad('Price must be between MK100 and MK5,000,000.'); end if;
    used := tt.quantity - ticket_available(tt.id);
    if (x ->> 'quantity')::integer < used then perform bad('"' || tt.name || '": ' || used || ' are already sold or held, so the number cannot go below that.'); end if;
    if (x ->> 'quantity')::integer > 100000 then perform bad('Too many tickets.'); end if;
    if tt.price <> (x ->> 'price')::numeric or tt.quantity <> (x ->> 'quantity')::integer then
      changes := changes || jsonb_build_object('type', tt.name, 'price', jsonb_build_array(tt.price, (x ->> 'price')::numeric), 'quantity', jsonb_build_array(tt.quantity, (x ->> 'quantity')::integer));
    end if;
    update ticket_types set price = (x ->> 'price')::numeric, quantity = (x ->> 'quantity')::integer where id = tt.id;
  end loop;
  update events set title = trim(p_title), venue = trim(p_venue), starts_at = p_starts_at, ends_at = p_ends_at,
    status = case when coalesce(p_publish, false) and e.status in ('draft', 'suspended') then 'published' else e.status end where id = e.id;
  perform write_audit(a, 'event.edited_by_admin', 'event', e.id::text, why, jsonb_build_object('tickets', changes, 'publish', coalesce(p_publish, false)));
  perform notify(s.owner_id, 'event', 'An administrator updated your event', trim(p_title) || ': ' || why, '#/seller/events/' || e.id);
  return jsonb_build_object('ok', true);
end $$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('api_buy_tickets', 'api_my_tickets', 'api_admin_message_user', 'api_admin_event', 'api_admin_edit_event') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  revoke execute on function ticket_view(tickets, text) from public, anon, authenticated;
  revoke execute on function conv_other(conversations, uuid) from public, anon, authenticated;
end $g$;
