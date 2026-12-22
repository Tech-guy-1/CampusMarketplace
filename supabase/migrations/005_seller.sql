-- Seller functions: pictures, store, products, boosts, statistics, payments.

-- ---- pictures ---------------------------------------------------------------------
-- The browser shrinks every picture to WebP (full size + thumbnail) before sending it.
-- Here we only check it really is WebP text of a sensible size.
create function is_webp(p text) returns boolean language sql immutable as $$
  select encode(substring(decode(left(p, 16), 'base64') from 1 for 4), 'escape') = 'RIFF'
     and encode(substring(decode(left(p, 16), 'base64') from 9 for 4), 'escape') = 'WEBP' $$;
create function is_jpeg(p text) returns boolean language sql immutable as $$
  select encode(substring(decode(left(p, 16), 'base64') from 1 for 3), 'hex') = 'ffd8ff' $$;

create function api_upload_image(p_data text, p_thumb text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); new_id uuid;
begin
  perform rl('upload', 30, 600);
  if p_data is null or p_thumb is null or char_length(p_data) < 100 or char_length(p_data) > 420000 or char_length(p_thumb) > 70000 then
    perform bad('That picture is too large. Choose a smaller one.');
  end if;
  if p_data !~ '^[A-Za-z0-9+/]+=*$' or p_thumb !~ '^[A-Za-z0-9+/]+=*$' then perform bad('That file is not a valid picture.'); end if;
  -- WebP is preferred; JPEG is accepted for browsers that cannot make WebP (older Safari).
  if not (is_webp(p_data) or is_jpeg(p_data)) or not (is_webp(p_thumb) or is_jpeg(p_thumb)) then perform bad('That file is not a valid picture.'); end if;
  if (select count(*) from images where owner_id = u) >= 400 then perform bad('You have reached the picture limit.'); end if;
  insert into images (owner_id, data, thumb, content_type, bytes) values (u, p_data, p_thumb, case when is_webp(p_data) then 'image/webp' else 'image/jpeg' end, char_length(p_data) + char_length(p_thumb)) returning images.id into new_id;
  return jsonb_build_object('id', new_id);
end $$;

create function drop_image_if_unused(p_image uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_image is null then return; end if;
  if not exists (select 1 from product_images where image_id = p_image) and not exists (select 1 from stores where logo_id = p_image) then
    delete from images where id = p_image;
  end if;
end $$;

create function own_image(p_image uuid, p_user uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_image is not null and not exists (select 1 from images where id = p_image and owner_id = p_user) then
    perform bad('That picture could not be used.');
  end if;
end $$;

-- ---- payments ---------------------------------------------------------------------
create function new_payment(p_user uuid, p_store uuid, p_purpose text, p_amount numeric, p_product uuid default null) returns payments
language plpgsql security definer set search_path = public as $$
declare pay payments;
begin
  insert into payments (reference, user_id, store_id, purpose, product_id, amount, currency)
  values ('CMP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), p_user, p_store, p_purpose, p_product, p_amount, 'MWK')
  returning * into pay;
  return pay;
end $$;

create function payment_json(p payments) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('reference', p.reference, 'purpose', p.purpose, 'amount', p.amount, 'currency', p.currency,
    'status', p.status, 'mobile_masked', p.mobile_masked, 'operator', p.operator, 'created_at', p.created_at,
    'waiting', p.status = 'pending' and p.charge_id <> '' and p.stk_sent_at is not null and p.stk_sent_at > now() - interval '180 seconds',
    'store', (select name from stores where id = p.store_id),
    'product', (select title from products where id = p.product_id))
$$;

create function api_payment(p_reference text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); p payments;
begin
  perform rl('read', 120, 60);
  select * into p from payments where reference = p_reference and user_id = u;
  if not found then return null; end if;
  return payment_json(p);
end $$;

-- ---- store --------------------------------------------------------------------------
create function api_create_store(p_name text, p_description text, p_location text, p_logo uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); nm text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
        d text := trim(coalesce(p_description, '')); s stores; pay payments; sl text;
begin
  perform rl('store', 5, 3600);
  if exists (select 1 from stores where owner_id = u) then perform bad('You already have a store.'); end if;
  if char_length(nm) not between 3 and 60 then perform bad('The store name must be 3 to 60 characters.'); end if;
  if char_length(d) not between 10 and 300 then perform bad('The description must be 10 to 300 characters.'); end if;
  if exists (select 1 from stores where name_key = lower(nm)) then perform bad('That store name is already taken.'); end if;
  perform own_image(p_logo, u);
  sl := make_slug(nm);
  if exists (select 1 from stores where stores.slug = sl) then sl := sl || '-' || substr(md5(random()::text), 1, 4); end if;
  insert into stores (owner_id, name, name_key, slug, description, location, logo_id)
  values (u, nm, lower(nm), sl, d, left(trim(coalesce(p_location, '')), 80), p_logo) returning * into s;
  update profiles set role = 'seller' where id = u;
  pay := new_payment(u, s.id, 'store_registration', setting_num('store_registration_fee'));
  perform write_audit(u, 'store.created', 'store', s.id::text, '', jsonb_build_object('name', nm));
  return jsonb_build_object('slug', s.slug, 'payment', pay.reference);
exception when unique_violation then
  perform bad('That store name is already taken.');
end $$;

create function api_my_store() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; pay payments;
begin
  perform rl('read', 120, 60);
  select * into s from stores where owner_id = u;
  if not found then return null; end if;
  select * into pay from payments where store_id = s.id and purpose = 'store_registration' order by created_at desc limit 1;
  return jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'description', s.description, 'location', s.location,
    'status', s.status, 'verified', s.is_verified, 'logo', s.logo_id, 'created_at', s.created_at,
    'registration_payment', case when pay.id is null then null else payment_json(pay) end);
end $$;

-- A pending store gets a fresh payment if the last one failed or was cancelled.
create function api_retry_registration_payment() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; pay payments;
begin
  perform rl('write', 60, 600);
  select * into s from stores where owner_id = u and status = 'pending_payment';
  if not found then perform bad('Your store does not need a registration payment.'); end if;
  select * into pay from payments where store_id = s.id and purpose = 'store_registration' and status = 'pending';
  if not found then pay := new_payment(u, s.id, 'store_registration', setting_num('store_registration_fee')); end if;
  return jsonb_build_object('payment', pay.reference);
end $$;

create function api_update_store(p_description text, p_location text, p_logo uuid default null, p_remove_logo boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores; d text := trim(coalesce(p_description, '')); old uuid;
begin
  perform rl('write', 60, 600);
  select * into s from stores where owner_id = u;
  if not found or s.status in ('suspended', 'closed') then perform bad('Your store cannot be edited right now.'); end if;
  if char_length(d) not between 10 and 300 then perform bad('The description must be 10 to 300 characters.'); end if;
  perform own_image(p_logo, u);
  old := s.logo_id;
  update stores set description = d, location = left(trim(coalesce(p_location, '')), 80),
    logo_id = case when p_logo is not null then p_logo when p_remove_logo then null else logo_id end where id = s.id;
  if old is not null and old is distinct from (select logo_id from stores where id = s.id) then perform drop_image_if_unused(old); end if;
  return jsonb_build_object('ok', true);
end $$;

create function my_active_store(p_user uuid) returns stores language plpgsql security definer set search_path = public as $$
declare s stores;
begin
  select * into s from stores where owner_id = p_user;
  if not found then raise exception 'You need a store first.' using errcode = 'PT403'; end if;
  if s.status <> 'active' then raise exception 'Your store is not active.' using errcode = 'PT403'; end if;
  return s;
end $$;

-- ---- products -------------------------------------------------------------------------
create function seller_product_json(p products) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'slug', p.slug, 'title', p.title, 'description', p.description, 'price', p.price,
    'condition', p.condition, 'stock', p.stock, 'status', p.status, 'views', p.views, 'category_id', p.category_id,
    'created_at', p.created_at,
    'cover', (select pi.image_id from product_images pi where pi.product_id = p.id order by pi.position, pi.id limit 1),
    'boost', (select jsonb_build_object('status', b.status, 'expires_at', b.expires_at) from boosts b
              where b.product_id = p.id and b.status in ('pending', 'active') limit 1),
    'images', (select coalesce(jsonb_agg(jsonb_build_object('id', pi.id, 'image', pi.image_id) order by pi.position, pi.id), '[]')
               from product_images pi where pi.product_id = p.id))
$$;

create function api_my_products() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u);
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(seller_product_json(p) order by p.created_at desc), '[]')
          from products p where p.store_id = s.id and p.deleted_at is null);
end $$;

create function api_my_product(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products;
begin
  perform rl('read', 120, 60);
  select * into p from products where id = p_id and store_id = s.id and deleted_at is null;
  if not found then return null; end if;
  return seller_product_json(p);
end $$;

create function api_save_product(p_id uuid, p_title text, p_description text, p_price numeric, p_category integer,
  p_condition text, p_stock integer, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products; t text := trim(coalesce(p_title, ''));
begin
  perform rl('write', 60, 600);
  if char_length(t) not between 3 and 120 then perform bad('The title must be 3 to 120 characters.'); end if;
  if coalesce(p_price, 0) <= 0 or p_price > 100000000 then perform bad('Enter a price above zero.'); end if;
  if p_condition not in ('new', 'like_new', 'good', 'fair') then perform bad('Choose a condition.'); end if;
  if coalesce(p_stock, -1) not between 0 and 100000 then perform bad('Stock must be 0 or more.'); end if;
  if p_status not in ('draft', 'active', 'unavailable') then perform bad('Choose a status.'); end if;
  if not exists (select 1 from categories where id = p_category) then perform bad('Choose a category.'); end if;
  if char_length(coalesce(p_description, '')) > 4000 then perform bad('The description is too long.'); end if;
  if p_id is null then
    if (select count(*) from products where store_id = s.id and deleted_at is null) >= 500 then perform bad('You have reached the listing limit.'); end if;
    insert into products (store_id, category_id, title, slug, description, price, condition, stock, status)
    values (s.id, p_category, t, make_slug(t) || '-' || substr(md5(random()::text), 1, 6), coalesce(p_description, ''), round(p_price, 2), p_condition, p_stock, p_status)
    returning * into p;
  else
    select * into p from products where id = p_id and store_id = s.id and deleted_at is null for update;
    if not found then perform bad('Product not found.'); end if;
    if p.status = 'suspended' then perform bad('This listing was suspended by the platform and cannot be edited.'); end if;
    update products set category_id = p_category, title = t, description = coalesce(p_description, ''), price = round(p_price, 2),
      condition = p_condition, stock = p_stock, status = p_status, updated_at = now() where id = p.id returning * into p;
  end if;
  return jsonb_build_object('id', p.id, 'slug', p.slug);
end $$;

create function api_set_product_status(p_id uuid, p_status text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products;
begin
  perform rl('write', 60, 600);
  if p_status not in ('draft', 'active', 'unavailable') then perform bad('Choose a status.'); end if;
  select * into p from products where id = p_id and store_id = s.id and deleted_at is null;
  if not found then perform bad('Product not found.'); end if;
  if p.status = 'suspended' then perform bad('This listing was suspended by the platform.'); end if;
  update products set status = p_status, updated_at = now() where id = p.id;
  return jsonb_build_object('ok', true);
end $$;

create function api_delete_product(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products; b boosts;
begin
  perform rl('write', 60, 600);
  select * into p from products where id = p_id and store_id = s.id and deleted_at is null;
  if not found then perform bad('Product not found.'); end if;
  select * into b from boosts where product_id = p.id and status in ('pending', 'active');
  if found and b.status = 'active' then perform bad('This product is boosted. Delete it after the boost ends.'); end if;
  if found then
    update boosts set status = 'cancelled' where id = b.id;
    update payments set status = 'cancelled' where id = b.payment_id and status = 'pending';
  end if;
  update products set deleted_at = now(), status = 'draft' where id = p.id;
  delete from saved_products where product_id = p.id;
  return jsonb_build_object('ok', true);
end $$;

create function api_add_product_image(p_product uuid, p_image uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products; n integer;
begin
  perform rl('write', 60, 600);
  select * into p from products where id = p_product and store_id = s.id and deleted_at is null;
  if not found then perform bad('Product not found.'); end if;
  select count(*) into n from product_images where product_id = p.id;
  if n >= 6 then perform bad('A listing can have up to 6 pictures.'); end if;
  if not exists (select 1 from images where id = p_image and owner_id = u) then perform bad('That picture could not be used.'); end if;
  if exists (select 1 from product_images where image_id = p_image) then perform bad('That picture is already in use.'); end if;
  insert into product_images (product_id, image_id, position) values (p.id, p_image, n);
  return jsonb_build_object('ok', true);
end $$;

create function renumber_images(p_product uuid) returns void language sql security definer set search_path = public as $$
  update product_images pi set position = r.n from (
    select id, (row_number() over (order by position, id) - 1)::smallint as n from product_images where product_id = p_product) r
  where pi.id = r.id
$$;

create function api_remove_product_image(p_row bigint) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); r product_images;
begin
  perform rl('write', 60, 600);
  select pi.* into r from product_images pi join products p on p.id = pi.product_id where pi.id = p_row and p.store_id = s.id;
  if not found then perform bad('Picture not found.'); end if;
  delete from product_images where id = r.id;
  perform drop_image_if_unused(r.image_id);
  perform renumber_images(r.product_id);
  return jsonb_build_object('ok', true);
end $$;

create function api_set_cover(p_row bigint) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); r product_images;
begin
  perform rl('write', 60, 600);
  select pi.* into r from product_images pi join products p on p.id = pi.product_id where pi.id = p_row and p.store_id = s.id;
  if not found then perform bad('Picture not found.'); end if;
  update product_images set position = -1 where id = r.id;
  perform renumber_images(r.product_id);
  return jsonb_build_object('ok', true);
end $$;

-- ---- boosts (a paid, labelled, time-limited sponsored placement) --------------------------
create function boost_json(b boosts) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'status', case when b.status = 'active' and b.expires_at <= now() then 'expired' else b.status end,
    'starts_at', b.starts_at, 'expires_at', b.expires_at, 'duration_days', b.duration_days,
    'product_title', (select title from products where id = b.product_id), 'product_slug', (select slug from products where id = b.product_id),
    'payment', (select jsonb_build_object('reference', p.reference, 'status', p.status, 'amount', p.amount) from payments p where p.id = b.payment_id))
$$;

create function api_boosts() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u);
begin
  perform rl('read', 120, 60);
  return jsonb_build_object('fee', setting_num('boost_fee'), 'days', setting_num('boost_days'),
    'eligible', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by p.title), '[]') from products p
                 where p.store_id = s.id and p.status = 'active' and p.deleted_at is null
                   and not exists (select 1 from boosts b where b.product_id = p.id and b.status in ('pending', 'active'))),
    'boosts', (select coalesce(jsonb_agg(boost_json(b) order by b.created_at desc), '[]') from boosts b where b.store_id = s.id));
end $$;

create function api_request_boost(p_product uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products; pay payments;
begin
  perform rl('write', 60, 600);
  select * into p from products where id = p_product and store_id = s.id and deleted_at is null for update;
  if not found or p.status <> 'active' then perform bad('Only published products can be boosted.'); end if;
  if exists (select 1 from boosts where product_id = p.id and status in ('pending', 'active')) then perform bad('This product already has a boost.'); end if;
  pay := new_payment(u, s.id, 'boost', setting_num('boost_fee'), p.id);
  insert into boosts (product_id, store_id, payment_id, duration_days) values (p.id, s.id, pay.id, setting_num('boost_days')::integer);
  return jsonb_build_object('payment', pay.reference);
end $$;

create function api_cancel_boost(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); b boosts;
begin
  perform rl('write', 60, 600);
  select * into b from boosts where id = p_id and store_id = s.id for update;
  if not found or b.status <> 'pending' then perform bad('Only a boost that has not been paid can be cancelled.'); end if;
  update boosts set status = 'cancelled' where id = b.id;
  update payments set status = 'cancelled' where id = b.payment_id and status = 'pending';
  return jsonb_build_object('ok', true);
end $$;

create function svc_expire_boosts() returns integer language sql security definer set search_path = public as $$
  with x as (update boosts set status = 'expired' where status = 'active' and expires_at <= now() returning 1) select count(*)::integer from x
$$;

-- ---- statistics -------------------------------------------------------------------------
create function api_seller_stats() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u);
begin
  perform rl('read', 120, 60);
  return jsonb_build_object(
    'products', jsonb_build_object('total', (select count(*) from products where store_id = s.id and deleted_at is null),
       'active', (select count(*) from products where store_id = s.id and deleted_at is null and status = 'active')),
    'orders', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from orders where store_id = s.id group by status) t),
    'sales', coalesce((select sum(total) from orders where store_id = s.id and status = 'completed'), 0),
    'views', coalesce((select sum(views) from products where store_id = s.id and deleted_at is null), 0),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'views', views) order by views desc), '[]')
            from (select title, views from products where store_id = s.id and deleted_at is null order by views desc limit 5) t));
end $$;
