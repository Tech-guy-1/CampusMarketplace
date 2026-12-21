-- Administrator functions. Each one checks is_admin itself; sensitive actions need a written reason
-- and are recorded in the append-only audit log. Admin rights can only be granted in the SQL editor:
--   update profiles set is_admin = true where email = 'you@gmail.com';

create function page_of(p_page integer) returns integer language sql immutable as $$ select (greatest(coalesce(p_page, 1), 1) - 1) * 25 $$;

create function api_admin_overview() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'users', (select count(*) from profiles), 'sellers', (select count(*) from profiles where role = 'seller'),
    'stores', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from stores group by status) t),
    'products', (select count(*) from products where deleted_at is null),
    'orders', (select count(*) from orders),
    'open_reports', (select count(*) from reports where status = 'open'),
    'pending_payments', (select count(*) from payments where status = 'pending'),
    'revenue', coalesce((select sum(amount) from payments where status = 'successful'), 0),
    'active_boosts', (select count(*) from boosts where status = 'active' and expires_at > now()),
    'boost_days', setting_num('boost_days'));
end $$;

create function api_admin_users(p_q text default '', p_page integer default 1) returns jsonb language plpgsql security definer set search_path = public as $$
declare pat text := '%' || replace(replace(replace(trim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'total', (select count(*) from profiles where email ilike pat or full_name ilike pat),
    'items', (select coalesce(jsonb_agg(row order by created desc), '[]') from (
      select jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role, 'is_admin', p.is_admin,
        'created_at', p.created_at, 'store', (select name from stores where owner_id = p.id)) row, p.created_at created
      from profiles p where p.email ilike pat or p.full_name ilike pat order by p.created_at desc offset page_of(p_page) limit 25) t));
end $$;

create function api_admin_stores(p_status text default '', p_q text default '', p_page integer default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pat text := '%' || replace(replace(replace(trim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'total', (select count(*) from stores where (coalesce(p_status, '') = '' or status = p_status) and name ilike pat),
    'items', (select coalesce(jsonb_agg(row order by created desc), '[]') from (
      select jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'status', s.status, 'verified', s.is_verified,
        'owner', (select email from profiles where id = s.owner_id), 'created_at', s.created_at,
        'products', (select count(*) from products where store_id = s.id and deleted_at is null)) row, s.created_at created
      from stores s where (coalesce(p_status, '') = '' or s.status = p_status) and s.name ilike pat
      order by s.created_at desc offset page_of(p_page) limit 25) t));
end $$;

create function api_admin_store(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare s stores;
begin
  perform need_admin(); perform rl('read', 240, 60);
  select * into s from stores where id = p_id;
  if not found then return null; end if;
  return jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'description', s.description, 'status', s.status,
    'verified', s.is_verified, 'created_at', s.created_at, 'owner', (select email from profiles where id = s.owner_id),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'reference', p.reference, 'purpose', p.purpose, 'amount', p.amount, 'status', p.status, 'created_at', p.created_at) order by p.created_at desc), '[]') from payments p where p.store_id = s.id),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'reason', a.reason, 'at', a.created_at) order by a.id desc), '[]')
                from (select * from audit_log where target_type = 'store' and target_id = s.id::text order by id desc limit 20) a));
end $$;

create function api_admin_store_action(p_id uuid, p_action text, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); r text := need_reason(p_reason); s stores;
begin
  perform rl('admin_write', 60, 600);
  select * into s from stores where id = p_id for update;
  if not found then perform bad('Store not found.'); end if;
  if p_action = 'suspend' and s.status = 'active' then update stores set status = 'suspended' where id = s.id;
  elsif p_action = 'reactivate' and s.status = 'suspended' then
    if not exists (select 1 from payments where store_id = s.id and purpose = 'store_registration' and status = 'successful') then
      perform bad('The registration payment has not been confirmed.');
    end if;
    update stores set status = 'active' where id = s.id;
  elsif p_action = 'close' and s.status <> 'closed' then update stores set status = 'closed' where id = s.id;
  elsif p_action = 'verify' and s.status = 'active' and not s.is_verified then update stores set is_verified = true, verified_at = now() where id = s.id;
  elsif p_action = 'unverify' and s.is_verified then update stores set is_verified = false where id = s.id;
  else perform bad('That action is not available for this store.'); end if;
  perform write_audit(a, 'store.' || p_action, 'store', s.id::text, r);
  perform notify(s.owner_id, 'store', 'Your store was updated by the platform', 'Action: ' || p_action || '. Reason: ' || r, '#/seller/store');
  return jsonb_build_object('ok', true);
end $$;

create function api_admin_products(p_status text default '', p_q text default '', p_page integer default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pat text := '%' || replace(replace(replace(trim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'total', (select count(*) from products where deleted_at is null and (coalesce(p_status, '') = '' or status = p_status) and title ilike pat),
    'items', (select coalesce(jsonb_agg(row order by created desc), '[]') from (
      select jsonb_build_object('id', p.id, 'slug', p.slug, 'title', p.title, 'price', p.price, 'status', p.status,
        'store', (select name from stores where id = p.store_id), 'created_at', p.created_at) row, p.created_at created
      from products p where p.deleted_at is null and (coalesce(p_status, '') = '' or p.status = p_status) and p.title ilike pat
      order by p.created_at desc offset page_of(p_page) limit 25) t));
end $$;

create function api_admin_product_action(p_id uuid, p_action text, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); r text := need_reason(p_reason); p products; owner uuid;
begin
  perform rl('admin_write', 60, 600);
  select * into p from products where id = p_id and deleted_at is null for update;
  if not found then perform bad('Product not found.'); end if;
  if p_action = 'suspend' and p.status <> 'suspended' then update products set status = 'suspended' where id = p.id;
  elsif p_action = 'restore' and p.status = 'suspended' then update products set status = 'draft' where id = p.id;
  else perform bad('That action is not available for this product.'); end if;
  perform write_audit(a, 'product.' || p_action, 'product', p.id::text, r);
  select owner_id into owner from stores where id = p.store_id;
  perform notify(owner, 'product', 'A listing was updated by the platform', p.title || '. Reason: ' || r, '#/seller/products');
  return jsonb_build_object('ok', true);
end $$;

create function api_admin_boosts() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform need_admin(); perform rl('read', 240, 60);
  return (select coalesce(jsonb_agg(boost_json(b) || jsonb_build_object('store', (select name from stores where id = b.store_id)) order by b.created_at desc), '[]')
          from (select * from boosts order by created_at desc limit 100) b);
end $$;

create function api_admin_boost_cancel(p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); r text := need_reason(p_reason); b boosts;
begin
  perform rl('admin_write', 60, 600);
  select * into b from boosts where id = p_id and status in ('pending', 'active') for update;
  if not found then perform bad('Only an open boost can be cancelled.'); end if;
  update boosts set status = 'cancelled' where id = b.id;
  perform write_audit(a, 'boost.cancelled', 'boost', b.id::text, r);
  return jsonb_build_object('ok', true);
end $$;

create function api_admin_set_boost_days(p_days integer, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); r text := need_reason(p_reason); old numeric := setting_num('boost_days');
begin
  perform rl('admin_write', 60, 600);
  if p_days not between 1 and 90 then perform bad('Choose between 1 and 90 days.'); end if;
  update platform_settings set value = to_jsonb(p_days) where key = 'boost_days';
  perform write_audit(a, 'settings.boost_days', 'setting', 'boost_days', r, jsonb_build_object('from', old, 'to', p_days));
  return jsonb_build_object('ok', true);
end $$;

create function api_admin_payments(p_status text default '', p_page integer default 1) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'total', (select count(*) from payments where coalesce(p_status, '') = '' or status = p_status),
    'items', (select coalesce(jsonb_agg(row order by created desc), '[]') from (
      select jsonb_build_object('id', p.id, 'reference', p.reference, 'purpose', p.purpose, 'amount', p.amount, 'currency', p.currency,
        'status', p.status, 'store', (select name from stores where id = p.store_id), 'created_at', p.created_at,
        'confirmed_via', p.confirmed_via) row, p.created_at created
      from payments p where coalesce(p_status, '') = '' or p.status = p_status
      order by p.created_at desc offset page_of(p_page) limit 25) t));
end $$;

create function api_admin_payment(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  perform need_admin(); perform rl('read', 240, 60);
  select * into p from payments where id = p_id;
  if not found then return null; end if;
  return payment_json(p) || jsonb_build_object('id', p.id, 'transaction_reference', p.transaction_reference, 'charge_id', p.charge_id,
    'confirmed_at', p.confirmed_at, 'confirmed_via', p.confirmed_via, 'owner', (select email from profiles where id = p.user_id),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('event_id', e.event_id, 'status', e.status, 'outcome', e.outcome, 'at', e.created_at) order by e.id desc), '[]')
               from payment_events e where e.payment_id = p.id));
end $$;

-- Only for a payment that really arrived but was never confirmed automatically. Always audited.
create function api_admin_reconcile(p_id uuid, p_txref text, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); r text := need_reason(p_reason); p payments; res jsonb;
begin
  perform rl('admin_write', 60, 600);
  if char_length(trim(coalesce(p_txref, ''))) < 3 then perform bad('Enter the provider transaction reference.'); end if;
  select * into p from payments where id = p_id;
  if not found or p.status not in ('pending', 'failed') then perform bad('This payment cannot be reconciled.'); end if;
  res := svc_confirm_payment(p.reference, trim(p_txref), 'admin_reconciliation');
  perform write_audit(a, 'payment.reconciled', 'payment', p.id::text, r, jsonb_build_object('txref', trim(p_txref), 'outcome', res ->> 'outcome'));
  return res;
end $$;

create function api_admin_reports(p_status text default '', p_page integer default 1) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object(
    'total', (select count(*) from reports where coalesce(p_status, '') = '' or status = p_status),
    'items', (select coalesce(jsonb_agg(row order by created desc), '[]') from (
      select jsonb_build_object('id', r.id, 'kind', r.kind, 'reason', r.reason, 'details', r.details, 'status', r.status,
        'admin_note', r.admin_note, 'created_at', r.created_at, 'reporter', (select email from profiles where id = r.reporter_id),
        'product', (select jsonb_build_object('id', id, 'title', title) from products where id = r.product_id),
        'store', (select jsonb_build_object('id', id, 'name', name) from stores where id = coalesce(r.store_id, (select store_id from products where id = r.product_id)))) row,
        r.created_at created
      from reports r where coalesce(p_status, '') = '' or r.status = p_status
      order by r.created_at desc offset page_of(p_page) limit 25) t));
end $$;

create function api_admin_report_action(p_id bigint, p_status text, p_note text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a uuid := need_admin(); n text := need_reason(p_note);
begin
  perform rl('admin_write', 60, 600);
  if p_status not in ('dismissed', 'actioned') then perform bad('Choose dismissed or actioned.'); end if;
  update reports set status = p_status, admin_note = n where id = p_id and status = 'open';
  if not found then perform bad('Report not found or already handled.'); end if;
  perform write_audit(a, 'report.' || p_status, 'report', p_id::text, n);
  return jsonb_build_object('ok', true);
end $$;

create function api_admin_audit(p_page integer default 1) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform need_admin(); perform rl('read', 240, 60);
  return jsonb_build_object('total', (select count(*) from audit_log),
    'items', (select coalesce(jsonb_agg(row order by id desc), '[]') from (
      select a.id, jsonb_build_object('action', a.action, 'target_type', a.target_type, 'target_id', a.target_id, 'reason', a.reason,
        'meta', a.meta, 'at', a.created_at, 'actor', coalesce((select email from profiles where id = a.actor_id), 'system')) row
      from audit_log a order by a.id desc offset page_of(p_page) limit 25) t));
end $$;
