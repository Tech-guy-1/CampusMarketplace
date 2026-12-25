-- 019: product reviews (name + phone, one review per phone per product), store rating, delivery choice, richer product cards
alter table products add column if not exists delivery text not null default 'pickup';
alter table products drop constraint if exists products_delivery_check;
alter table products add constraint products_delivery_check check (delivery in ('free', 'pickup'));

create table if not exists product_reviews (
  id          bigint generated always as identity primary key,
  product_id  uuid not null references products (id) on delete cascade,
  name        text not null check (char_length(name) between 2 and 40),
  phone       text not null,
  rating      smallint not null check (rating between 1 and 5),
  comment     text not null default '' check (char_length(comment) <= 500),
  created_at  timestamptz not null default now(),
  unique (product_id, phone)
);
create index if not exists product_reviews_product on product_reviews (product_id, created_at desc);
alter table product_reviews enable row level security;

-- rating for one product, and for a whole store (the average of every star rating its products have received)
create or replace function product_stars(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('rating', coalesce(round(avg(rating)::numeric, 1), 0), 'reviews', count(*)) from product_reviews where product_id = p_id
$$;
create or replace function store_stars(s_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('rating', coalesce(round(avg(r.rating)::numeric, 1), 0), 'reviews', count(r.id))
  from product_reviews r join products p on p.id = r.product_id where p.store_id = s_id and p.deleted_at is null
$$;

create or replace function product_card(p products) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'title', p.title, 'price', p.price, 'condition', p.condition,
    'stock', p.stock, 'status', p.status, 'created_at', p.created_at, 'delivery', p.delivery,
    'category', (select jsonb_build_object('name', c.name, 'slug', c.slug, 'icon', c.icon, 'tone', c.tone) from categories c where c.id = p.category_id),
    'store', (select jsonb_build_object('name', s.name, 'slug', s.slug, 'verified', s.is_verified and s.status = 'active', 'logo', s.logo_id) from stores s where s.id = p.store_id),
    'cover', (select pi.image_id from product_images pi where pi.product_id = p.id order by pi.position, pi.id limit 1),
    'boosted', exists (select 1 from boosts b where b.product_id = p.id and b.status = 'active' and b.expires_at > now()),
    'stars', product_stars(p.id),
    'saved', auth.uid() is not null and exists (select 1 from saved_products sp where sp.user_id = auth.uid() and sp.product_id = p.id))
$$;

-- product page: reviews and the store rating
do $mig$
declare def text;
  a text := $a$'is_owner', viewer is not null and viewer = s.owner_id,$a$;
  a2 text := $a$'is_owner', viewer is not null and viewer = s.owner_id,
    'store_stars', store_stars(s.id),
    'reviews_list', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'rating', r.rating, 'comment', r.comment, 'at', r.created_at) order by r.created_at desc), '[]')
                     from (select * from product_reviews where product_id = p.id order by created_at desc limit 50) r),$a$;
begin
  select pg_get_functiondef('api_product(text)'::regprocedure) into def;
  if position(a in def) = 0 then raise exception 'api_product not as expected'; end if;
  execute replace(def, a, a2);
  select pg_get_functiondef('api_store(text)'::regprocedure) into def;
  a := $a$'verified', s.is_verified, 'logo', s.logo_id, 'since', s.created_at,$a$;
  a2 := $a$'verified', s.is_verified, 'logo', s.logo_id, 'since', s.created_at, 'stars', store_stars(s.id),$a$;
  if position(a in def) = 0 then raise exception 'api_store not as expected'; end if;
  execute replace(def, a, a2);
end $mig$;

create or replace function api_my_product(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u); p products;
begin
  perform rl('read', 120, 60);
  select * into p from products where id = p_id and store_id = s.id and deleted_at is null;
  if not found then return null; end if;
  return seller_product_json(p) || jsonb_build_object('delivery', p.delivery);
end $$;

create function api_set_delivery(p_id uuid, p_delivery text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); s stores := my_active_store(u);
begin
  perform rl('write', 120, 600);
  if p_delivery not in ('free', 'pickup') then perform bad('Choose free delivery or self pickup.'); end if;
  update products set delivery = p_delivery where id = p_id and store_id = s.id and deleted_at is null;
  if not found then perform bad('Product not found.'); end if;
  return jsonb_build_object('ok', true);
end $$;

create function api_add_review(p_product uuid, p_name text, p_phone text, p_rating integer, p_comment text default '') returns jsonb language plpgsql security definer set search_path = public as $$
declare p products; ph text := norm_whatsapp(p_phone); nm text := trim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'));
        cm text := trim(regexp_replace(coalesce(p_comment, ''), '[[:cntrl:]]', ' ', 'g')); owner uuid;
begin
  perform rl('review', 10, 3600);
  select * into p from products where id = p_product;
  if not found or not visible_product(p) then perform bad('That listing is not available.'); end if;
  select owner_id into owner from stores where id = p.store_id;
  if auth.uid() is not null and auth.uid() = owner then perform bad('You cannot review your own product.'); end if;
  if char_length(nm) not between 2 and 40 then perform bad('Enter your name (2 to 40 characters).'); end if;
  if ph is null then perform bad('Enter a valid phone number, for example 0999 123 456.'); end if;
  if coalesce(p_rating, 0) not between 1 and 5 then perform bad('Choose 1 to 5 stars.'); end if;
  if char_length(cm) > 500 then perform bad('Keep the comment under 500 characters.'); end if;
  begin
    insert into product_reviews (product_id, name, phone, rating, comment) values (p.id, nm, ph, p_rating, cm);
  exception when unique_violation then
    perform bad('This phone number has already left a review for this product.');
  end;
  return jsonb_build_object('ok', true, 'stars', product_stars(p.id));
end $$;

do $g$ begin
  revoke execute on function api_add_review(uuid, text, text, integer, text), api_set_delivery(uuid, text) from public;
  grant execute on function api_add_review(uuid, text, text, integer, text) to anon, authenticated;
  grant execute on function api_set_delivery(uuid, text) to authenticated;
  revoke execute on function product_stars(uuid), store_stars(uuid) from public, anon, authenticated;
end $g$;
