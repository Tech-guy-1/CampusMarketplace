-- 014: "Trending now" (boosted items, max 20 live, the rest wait in a queue)
alter table boosts drop constraint if exists boosts_status_check;
alter table boosts add constraint boosts_status_check check (status in ('pending', 'queued', 'active', 'expired', 'cancelled'));
drop index if exists boosts_one_open;
create unique index boosts_one_open on boosts (product_id) where status in ('pending', 'queued', 'active');

create or replace function promote_boosts() returns void language plpgsql security definer set search_path = public as $$
declare free integer; r record;
begin
  perform pg_advisory_xact_lock(14014);
  update boosts set status = 'expired' where status = 'active' and expires_at <= now();
  select 20 - count(*) into free from boosts where status = 'active' and expires_at > now();
  if free <= 0 then return; end if;
  for r in select b.id, b.duration_days, s.owner_id from boosts b join stores s on s.id = b.store_id
           where b.status = 'queued' order by b.created_at limit free loop
    update boosts set status = 'active', starts_at = now(), expires_at = now() + make_interval(days => r.duration_days) where id = r.id;
    perform notify(r.owner_id, 'boost', 'Your boost is live', 'It runs for ' || r.duration_days || ' days.', '#/seller/boosts');
  end loop;
end $$;

-- when a paid boost would be the 21st, it waits instead of going live
do $mig$
declare def text;
  a text := $a$update boosts set status = 'active', starts_at = now(), expires_at = now() + make_interval(days => b.duration_days) where id = b.id;$a$;
  a2 text := $a$perform promote_boosts();
      if (select count(*) from boosts where status = 'active' and expires_at > now()) >= 20 then
        update boosts set status = 'queued' where id = b.id;
        perform notify(s.owner_id, 'boost', 'Your boost is waiting', 'Trending now is full. Your boost starts automatically when a slot frees up.', '#/seller/boosts');
      else
        update boosts set status = 'active', starts_at = now(), expires_at = now() + make_interval(days => b.duration_days) where id = b.id;
      end if;$a$;
  n text := $n$perform notify(s.owner_id, 'boost', 'Your boost is live', 'It runs for ' || b.duration_days || ' days.', '#/seller/boosts');$n$;
  n2 text := $n2$if (select status from boosts where id = b.id) = 'active' then perform notify(s.owner_id, 'boost', 'Your boost is live', 'It runs for ' || b.duration_days || ' days.', '#/seller/boosts'); end if;$n2$;
begin
  select pg_get_functiondef('svc_confirm_payment(text,text,text)'::regprocedure) into def;
  if position(a in def) = 0 or position(n in def) = 0 then raise exception 'svc_confirm_payment not as expected'; end if;
  def := replace(replace(def, a, a2), n, n2);
  execute def;
end $mig$;

create or replace function boost_json(b boosts) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'status', case when b.status = 'active' and b.expires_at <= now() then 'expired' else b.status end,
    'starts_at', b.starts_at, 'expires_at', b.expires_at, 'duration_days', b.duration_days,
    'product_title', (select title from products where id = b.product_id), 'product_slug', (select slug from products where id = b.product_id),
    'payment', (select jsonb_build_object('reference', p.reference, 'status', p.status, 'amount', p.amount) from payments p where p.id = b.payment_id))
$$;

create or replace function svc_expire_boosts() returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  select count(*) into n from boosts where status = 'active' and expires_at <= now();
  perform promote_boosts();
  return n;
end $$;

create or replace function api_boosts() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u);
begin
  perform rl('read', 120, 60);
  perform promote_boosts();
  return jsonb_build_object('fee', setting_num('boost_fee'), 'days', setting_num('boost_days'),
    'eligible', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by p.title), '[]') from products p
                 where p.store_id = s.id and p.status = 'active' and p.deleted_at is null
                   and not exists (select 1 from boosts b where b.product_id = p.id and b.status in ('pending', 'queued', 'active'))),
    'boosts', (select coalesce(jsonb_agg(boost_json(b) order by b.created_at desc), '[]') from boosts b where b.store_id = s.id));
end $$;

create or replace function api_request_boost(p_product uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products; pay payments;
begin
  perform rl('write', 60, 600);
  select * into p from products where id = p_product and store_id = s.id and deleted_at is null for update;
  if not found or p.status <> 'active' then perform bad('Only published products can be boosted.'); end if;
  if exists (select 1 from boosts where product_id = p.id and status in ('pending', 'queued', 'active')) then perform bad('This product already has a boost.'); end if;
  pay := new_payment(u, s.id, 'boost', setting_num('boost_fee'), p.id);
  insert into boosts (product_id, store_id, payment_id, duration_days) values (p.id, s.id, pay.id, setting_num('boost_days')::integer);
  return jsonb_build_object('payment', pay.reference);
end $$;

create or replace function api_admin_boost_cancel(p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); r text := need_reason(p_reason); b boosts;
begin
  select * into b from boosts where id = p_id and status in ('pending', 'queued', 'active') for update;
  if not found then perform bad('Only an open boost can be cancelled.'); end if;
  update boosts set status = 'cancelled' where id = b.id;
  perform write_audit(a, 'boost.cancelled', 'boost', b.id::text, r);
  perform promote_boosts();
  return jsonb_build_object('ok', true);
end $$;

-- the Trending now list: live boosts only, newest first, max 20
create or replace function api_trending() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform rl('read', 120, 60);
  perform promote_boosts();
  return (select coalesce(jsonb_agg(product_card(p)), '[]') from (
    select p.* from products p join boosts b on b.product_id = p.id and b.status = 'active' and b.expires_at > now()
    where visible_product(p) order by b.starts_at desc limit 20) p);
end $$;

-- home and search no longer carry boosted items (they live in Trending now)
create or replace function api_home() returns jsonb language plpgsql security definer set search_path = public as $$
declare latest jsonb;
begin
  perform rl('read', 120, 60);
  select coalesce(jsonb_agg(product_card(p)), '[]') into latest from (
    select p.* from products p where visible_product(p) order by p.created_at desc limit 8) p;
  return jsonb_build_object('boosted', api_trending(), 'latest', latest, 'categories', api_categories(),
    'stats', jsonb_build_object(
      'listings', (select count(*) from products p where visible_product(p)),
      'stores', (select count(*) from stores where status = 'active')));
end $$;

do $g$ begin
  grant execute on function api_trending() to anon, authenticated;
  revoke all on function promote_boosts() from public, anon, authenticated;
  grant execute on function api_boosts(), api_request_boost(uuid), api_admin_boost_cancel(uuid, text) to authenticated;
end $g$;

create or replace function api_products(p_q text default '', p_category text default '', p_condition text default '',
  p_min numeric default null, p_max numeric default null, p_sort text default 'newest',
  p_page integer default 1, p_size integer default 12) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q text := trim(coalesce(p_q, '')); pat text; ids uuid[]; total integer; items jsonb; boosted jsonb;
        size integer := least(greatest(coalesce(p_size, 12), 1), 48); pg integer := greatest(coalesce(p_page, 1), 1);
begin
  perform rl('search', 90, 60);
  pat := '%' || replace(replace(replace(left(q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  select coalesce(array_agg(p.id), '{}') into ids
    from products p join categories c on c.id = p.category_id
    where visible_product(p)
      and (q = '' or p.title ilike pat or p.description ilike pat)
      and (coalesce(p_category, '') = '' or c.slug = p_category)
      and (coalesce(p_condition, '') = '' or p.condition = p_condition)
      and (p_min is null or p.price >= p_min) and (p_max is null or p.price <= p_max);
  total := cardinality(ids);
  select coalesce(jsonb_agg(product_card(p) order by
      case when p_sort = 'price_asc' then p.price end asc,
      case when p_sort = 'price_desc' then p.price end desc, p.created_at desc), '[]')
    into items from (select p.* from products p where p.id = any(ids)
      order by case when p_sort = 'price_asc' then p.price end asc, case when p_sort = 'price_desc' then p.price end desc, p.created_at desc
      offset (pg - 1) * size limit size) p;
  boosted := '[]';
  return jsonb_build_object('items', items, 'boosted', boosted, 'total', total, 'page', pg, 'pages', greatest(ceil(total::numeric / size), 1));
end $$;
