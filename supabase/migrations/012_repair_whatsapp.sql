-- Repair: adds the WhatsApp column and sign-up function from 009 if your database is missing them. Safe to run more than once.
-- Run this once in the Supabase SQL Editor. It does not touch anything else.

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
