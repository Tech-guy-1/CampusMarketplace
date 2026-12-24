-- Ticket designs, artwork and extra ticket details.
-- NEW project: run after 011 (and 012) and before 099.   EXISTING project: run once on its own, after 011 and 012.

alter table events add column if not exists logo_id uuid references images (id) on delete set null;
alter table events add column if not exists organiser text not null default '' check (char_length(organiser) <= 60);
alter table events add column if not exists extra text not null default '' check (char_length(extra) <= 160);
alter table events add column if not exists contact text not null default '' check (char_length(contact) <= 30);
alter table events add column if not exists accent text not null default '' check (accent = '' or accent ~ '^#[0-9a-fA-F]{6}$');

-- six ticket layouts; events made with the earlier colour designs move to the flyer layout
alter table events drop constraint if exists events_design_check;
update events set design = 'flyer' where design not in ('movie', 'flyer', 'nightlife', 'bold', 'boarding', 'fair');
alter table events alter column design set default 'flyer';
alter table events add constraint events_design_check check (design in ('movie', 'flyer', 'nightlife', 'bold', 'boarding', 'fair'));

create or replace function drop_image_if_unused(p_image uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_image is null then return; end if;
  if not exists (select 1 from product_images where image_id = p_image) and not exists (select 1 from stores where logo_id = p_image)
     and not exists (select 1 from profiles where avatar_id = p_image) and not exists (select 1 from events where cover_id = p_image or logo_id = p_image) then
    delete from images where id = p_image;
  end if;
end $$;

create or replace function event_card(e events) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', e.id, 'slug', e.slug, 'title', e.title, 'venue', e.venue, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
    'cover', e.cover_id, 'logo', e.logo_id, 'design', e.design, 'accent', e.accent, 'organiser', e.organiser, 'extra', e.extra, 'contact', e.contact, 'status', e.status,
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'verified', s.is_verified, 'logo', s.logo_id),
    'from_price', (select min(price) from ticket_types where event_id = e.id),
    'available', (select coalesce(sum(ticket_available(id)), 0) from ticket_types where event_id = e.id))
  from stores s where s.id = e.store_id
$$;

drop function if exists api_save_event(uuid, text, text, text, timestamptz, timestamptz, text, uuid, jsonb, boolean);
create function api_save_event(p_id uuid, p_title text, p_description text, p_venue text, p_starts_at timestamptz, p_ends_at timestamptz,
                               p_design text, p_cover uuid, p_types jsonb, p_publish boolean default false,
                               p_logo uuid default null, p_organiser text default '', p_extra text default '', p_contact text default '', p_accent text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; e events; t jsonb; tid uuid; tt ticket_types; n integer := 0; sold integer; keep uuid[] := '{}'; sl text; was_published boolean := false; old_cover uuid; old_logo uuid;
begin
  perform rl('event_save', 60, 3600);
  s := my_active_store(u);
  if char_length(trim(coalesce(p_title, ''))) not between 3 and 120 then perform bad('The event name must be 3 to 120 characters.'); end if;
  if char_length(trim(coalesce(p_venue, ''))) not between 2 and 160 then perform bad('Enter the venue.'); end if;
  if char_length(coalesce(p_description, '')) > 4000 then perform bad('The description is too long.'); end if;
  if p_design not in ('movie', 'flyer', 'nightlife', 'bold', 'boarding', 'fair') then perform bad('Choose a ticket design.'); end if;
  if p_starts_at is null then perform bad('Choose the date and time the event starts.'); end if;
  if p_ends_at is not null and p_ends_at <= p_starts_at then perform bad('The end time must be after the start time.'); end if;
  if jsonb_typeof(p_types) <> 'array' or jsonb_array_length(p_types) not between 1 and 6 then perform bad('Add between 1 and 6 ticket types.'); end if;
  perform own_image(p_cover, u); perform own_image(p_logo, u);
  if char_length(coalesce(p_organiser, '')) > 60 then perform bad('The organiser name is too long (60 characters at most).'); end if;
  if char_length(coalesce(p_extra, '')) > 160 then perform bad('The extra line is too long (160 characters at most).'); end if;
  if char_length(coalesce(p_contact, '')) > 30 then perform bad('The contact number is too long.'); end if;
  if coalesce(p_accent, '') <> '' and p_accent !~ '^#[0-9a-fA-F]{6}$' then perform bad('Choose a colour from the list.'); end if;
  if p_id is null then
    if p_starts_at <= now() then perform bad('The event must start in the future.'); end if;
    sl := make_slug(p_title) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
    insert into events (store_id, slug, title, description, venue, starts_at, ends_at, cover_id, design, logo_id, organiser, extra, contact, accent)
    values (s.id, sl, trim(p_title), trim(coalesce(p_description, '')), trim(p_venue), p_starts_at, p_ends_at, p_cover, p_design, p_logo,
            trim(coalesce(p_organiser, '')), trim(coalesce(p_extra, '')), trim(coalesce(p_contact, '')), coalesce(p_accent, '')) returning * into e;
  else
    select * into e from events where id = p_id and store_id = s.id for update;
    if not found then perform bad('Event not found.'); end if;
    if e.status in ('cancelled', 'suspended') then perform bad('This event can no longer be edited.'); end if;
    was_published := e.status = 'published';
    old_cover := e.cover_id; old_logo := e.logo_id;
    update events set title = trim(p_title), description = trim(coalesce(p_description, '')), venue = trim(p_venue), starts_at = p_starts_at, ends_at = p_ends_at,
      cover_id = p_cover, design = p_design, logo_id = p_logo, organiser = trim(coalesce(p_organiser, '')), extra = trim(coalesce(p_extra, '')),
      contact = trim(coalesce(p_contact, '')), accent = coalesce(p_accent, '') where id = e.id returning * into e;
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
  if old_logo is not null and old_logo is distinct from p_logo then perform drop_image_if_unused(old_logo); end if;
  return jsonb_build_object('id', e.id, 'slug', e.slug);
exception when invalid_text_representation or numeric_value_out_of_range then
  perform bad('Check the ticket prices and quantities.');
end $$;

-- everything the ticket image needs, per ticket
create or replace function api_my_tickets() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return jsonb_build_object(
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'status', t.status, 'used_at', t.used_at, 'type', tt.name, 'price', tt.price, 'admits', tt.admits,
        'reference', pay.reference, 'holder', coalesce(nullif(pr.full_name, ''), pr.email),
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

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('api_save_event', 'api_my_tickets') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'event_card' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
