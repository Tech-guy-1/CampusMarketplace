-- Public read functions: anyone, signed in or not, may call these.

create function visible_product(p products) returns boolean language sql stable security definer set search_path = public as $$
  select p.status = 'active' and p.deleted_at is null
     and exists (select 1 from stores s where s.id = p.store_id and s.status = 'active')
$$;

create function product_card(p products) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'title', p.title, 'price', p.price, 'condition', p.condition,
    'stock', p.stock, 'status', p.status, 'created_at', p.created_at,
    'category', (select jsonb_build_object('name', c.name, 'slug', c.slug, 'icon', c.icon, 'tone', c.tone) from categories c where c.id = p.category_id),
    'store', (select jsonb_build_object('name', s.name, 'slug', s.slug, 'verified', s.is_verified and s.status = 'active', 'logo', s.logo_id) from stores s where s.id = p.store_id),
    'cover', (select pi.image_id from product_images pi where pi.product_id = p.id order by pi.position, pi.id limit 1),
    'boosted', exists (select 1 from boosts b where b.product_id = p.id and b.status = 'active' and b.expires_at > now()))
$$;

create function api_categories() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'icon', c.icon, 'tone', c.tone,
    'count', (select count(*) from products p join stores s on s.id = p.store_id
              where p.category_id = c.id and p.status = 'active' and p.deleted_at is null and s.status = 'active')) order by c.position, c.id), '[]')
  from categories c
$$;

create function api_home() returns jsonb language plpgsql security definer set search_path = public as $$
declare boosted jsonb; latest jsonb;
begin
  perform rl('read', 120, 60);
  select coalesce(jsonb_agg(product_card(p)), '[]') into boosted from (
    select p.* from products p join boosts b on b.product_id = p.id and b.status = 'active' and b.expires_at > now()
    where visible_product(p) order by b.starts_at desc limit 4) p;
  select coalesce(jsonb_agg(product_card(p)), '[]') into latest from (
    select p.* from products p where visible_product(p) order by p.created_at desc limit 8) p;
  return jsonb_build_object('boosted', boosted, 'latest', latest, 'categories', api_categories(),
    'stats', jsonb_build_object(
      'listings', (select count(*) from products p where visible_product(p)),
      'stores', (select count(*) from stores where status = 'active')));
end $$;

create function api_products(p_q text default '', p_category text default '', p_condition text default '',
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
  if pg = 1 then
    select coalesce(jsonb_agg(product_card(p)), '[]') into boosted from (
      select p.* from products p
      join boosts b on b.product_id = p.id and b.status = 'active' and b.expires_at > now()
      where p.id = any(ids) order by b.starts_at desc limit 4) p;
  else boosted := '[]'; end if;
  return jsonb_build_object('items', items, 'boosted', boosted, 'total', total, 'page', pg, 'pages', greatest(ceil(total::numeric / size), 1));
end $$;

create function api_product(p_slug text) returns jsonb language plpgsql security definer set search_path = public as $$
declare p products; s stores; viewer uuid := auth.uid();
begin
  perform rl('read', 120, 60);
  select * into p from products where slug = p_slug and deleted_at is null;
  if not found then return null; end if;
  select * into s from stores where id = p.store_id;
  -- The owner may preview their own unpublished product; everyone else only sees visible ones.
  if not visible_product(p) and not (viewer is not null and viewer = s.owner_id) then return null; end if;
  if rl_ok('view:' || p.id, 3, 3600) then update products set views = views + 1 where id = p.id; end if;
  return product_card(p) || jsonb_build_object(
    'description', p.description, 'views', p.views,
    'images', (select coalesce(jsonb_agg(pi.image_id order by pi.position, pi.id), '[]') from product_images pi where pi.product_id = p.id),
    'store_info', jsonb_build_object('name', s.name, 'slug', s.slug, 'description', s.description, 'location', s.location,
                   'verified', s.is_verified and s.status = 'active', 'logo', s.logo_id),
    'is_owner', viewer is not null and viewer = s.owner_id,
    'saved', viewer is not null and exists (select 1 from saved_products sp where sp.user_id = viewer and sp.product_id = p.id),
    'related', (select coalesce(jsonb_agg(product_card(r)), '[]') from (
        select r.* from products r where r.category_id = p.category_id and r.id <> p.id and visible_product(r)
        order by r.created_at desc limit 4) r));
end $$;

create function api_store(p_slug text) returns jsonb language plpgsql security definer set search_path = public as $$
declare s stores;
begin
  perform rl('read', 120, 60);
  select * into s from stores where slug = p_slug and status = 'active';
  if not found then return null; end if;
  return jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'description', s.description, 'location', s.location,
    'verified', s.is_verified, 'logo', s.logo_id, 'since', s.created_at,
    'products', (select coalesce(jsonb_agg(product_card(p) order by p.created_at desc), '[]')
                 from products p where p.store_id = s.id and visible_product(p)));
end $$;

create function api_check_store_name(p_name text) returns jsonb language plpgsql security definer set search_path = public as $$
declare k text := lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
begin
  perform rl('name_check', 40, 60);
  return jsonb_build_object('available', char_length(k) >= 3 and not exists (select 1 from stores where name_key = k));
end $$;
