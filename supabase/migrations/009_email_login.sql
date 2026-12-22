-- Email and password accounts: adds a WhatsApp number to each profile.
-- NEW project: run this after 008 and before 099.  EXISTING project (you already ran 001 to 099): run this file once on its own.

alter table profiles add column if not exists whatsapp text not null default '';

-- Turns 0990063000, 990063000, 265990063000 or +265 990 063 000 into 265990063000. Returns null if it is not a Malawi number.
create or replace function norm_whatsapp(p text) returns text language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
begin
  if d ~ '^265[0-9]{9}$' then return d; end if;
  if d ~ '^0[0-9]{9}$' then return '265' || substr(d, 2); end if;
  if d ~ '^[0-9]{9}$' then return '265' || d; end if;
  return null;
end $$;

-- New accounts (email or Google). The browser sends name and WhatsApp number as sign-up data; anyone can also call the
-- sign-up service directly, so nothing here is trusted: values are cut to length and an invalid number is simply left empty.
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name, avatar_url, whatsapp)
  values (new.id, lower(new.email),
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
  return jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name, 'avatar_url', p.avatar_url, 'whatsapp', p.whatsapp,
    'role', p.role, 'is_admin', p.is_admin,
    'store', case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug,
               'status', s.status, 'verified', s.is_verified, 'logo', s.logo_id) end,
    'unread_notifications', (select count(*) from notifications n where n.user_id = u and n.read_at is null),
    'unread_messages', (select coalesce(sum(
        (select count(*) from messages m where m.conversation_id = c.id and m.sender_id <> u
            and m.id > case when c.buyer_id = u then c.buyer_read_id else c.seller_read_id end)), 0)
        from conversations c where c.buyer_id = u or c.seller_id = u));
end $$;

drop function if exists api_update_profile(text);
create function api_update_profile(p_name text, p_whatsapp text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); n text := trim(coalesce(p_name, '')); w text;
begin
  perform rl('write', 60, 600);
  if char_length(n) not between 1 and 80 then perform bad('Enter your name (up to 80 characters).'); end if;
  if p_whatsapp is null then
    update profiles set full_name = n where id = u;
  else
    w := norm_whatsapp(p_whatsapp);
    if w is null then perform bad('Enter a Malawi WhatsApp number, for example 0990063000.'); end if;
    update profiles set full_name = n, whatsapp = w where id = u;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Permissions for the changed functions (099 does this for a fresh install; repeating it here is harmless).
revoke execute on function api_update_profile(text, text) from public, anon;
grant execute on function api_update_profile(text, text) to authenticated;
revoke execute on function norm_whatsapp(text) from public, anon, authenticated;
