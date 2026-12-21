-- Shared helpers: caller identity, rate limiting, audit, slugs, notifications.

create function req_headers() returns jsonb language sql stable as $$
  select coalesce(nullif(nullif(current_setting('request.headers', true), ''), '{}'), '{}')::jsonb
$$;

create function client_ip() returns text language sql stable as $$
  select coalesce(
    nullif(trim(split_part(req_headers() ->> 'x-forwarded-for', ',', 1)), ''),
    nullif(req_headers() ->> 'cf-connecting-ip', ''),
    'unknown')
$$;

-- Count one request and return how many have been made in the current window.
create function rl_hit(p_bucket text, p_seconds integer) returns integer
language plpgsql security definer set search_path = public as $$
declare who text := coalesce(auth.uid()::text, client_ip()); h integer;
begin
  insert into rate_limits as r (bucket, ident, window_start, hits) values (p_bucket, who, now(), 1)
  on conflict (bucket, ident) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_seconds) then now() else r.window_start end
  returning hits into h;
  return h;
end $$;

-- Refuse (HTTP 429) once the limit for the window is passed. Signed-in callers are
-- counted by account, everyone else by network address.
create function rl(p_bucket text, p_limit integer, p_seconds integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if rl_hit(p_bucket, p_seconds) > p_limit then
    raise exception 'Too many requests. Please wait a moment and try again.' using errcode = 'PT429';
  end if;
end $$;

-- Same count, but answers true/false instead of failing (used for view counters).
create function rl_ok(p_bucket text, p_limit integer, p_seconds integer) returns boolean
language sql security definer set search_path = public as $$
  select rl_hit(p_bucket, p_seconds) <= p_limit
$$;

create function need_user() returns uuid language plpgsql stable as $$
begin
  if auth.uid() is null then
    raise exception 'Please sign in.' using errcode = 'PT401';
  end if;
  return auth.uid();
end $$;

create function need_admin() returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  if not exists (select 1 from profiles where id = u and is_admin) then
    raise exception 'Not allowed.' using errcode = 'PT403';
  end if;
  return u;
end $$;

create function need_reason(p text) returns text language plpgsql immutable as $$
begin
  if char_length(trim(coalesce(p, ''))) < 5 then
    raise exception 'A reason of at least 5 characters is required.' using errcode = 'PT400';
  end if;
  return trim(p);
end $$;

create function bad(p_msg text) returns void language plpgsql as $$
begin
  raise exception '%', p_msg using errcode = 'PT400';
end $$;

create function write_audit(p_actor uuid, p_action text, p_type text, p_id text, p_reason text, p_meta jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into audit_log (actor_id, action, target_type, target_id, reason, meta)
  values (p_actor, p_action, p_type, p_id, coalesce(p_reason, ''), coalesce(p_meta, '{}'))
$$;

create function notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_group text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Messages in one conversation share a single unread notification.
  if p_group <> '' then
    update notifications set title = p_title, body = p_body, created_at = now()
     where user_id = p_user and group_key = p_group and read_at is null;
    if found then return; end if;
  end if;
  insert into notifications (user_id, kind, title, body, link, group_key) values (p_user, p_kind, p_title, p_body, p_link, p_group);
end $$;

create function make_slug(p_text text) returns text language sql immutable as $$
  select coalesce(nullif(trim(both '-' from regexp_replace(lower(p_text), '[^a-z0-9]+', '-', 'g')), ''), 'item')
$$;

create function setting_num(p_key text) returns numeric language sql stable security definer set search_path = public as $$
  select (value #>> '{}')::numeric from platform_settings where key = p_key
$$;

-- Clear out old counters (call from pg_cron, see maintenance.sql).
create function svc_purge_rate_limits() returns void language sql security definer set search_path = public as $$
  delete from rate_limits where window_start < now() - interval '1 day'
$$;
