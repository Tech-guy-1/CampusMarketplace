-- Signed-in functions for every user: profile, saved items, notifications, orders as a buyer,
-- messages and reports.

create function api_me() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); p profiles; s stores;
begin
  if u is null then return null; end if;
  perform rl('read', 240, 60);
  select * into p from profiles where id = u;
  if not found then return null; end if;
  select * into s from stores where owner_id = u;
  return jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name, 'avatar_url', p.avatar_url,
    'role', p.role, 'is_admin', p.is_admin,
    'store', case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug,
               'status', s.status, 'verified', s.is_verified, 'logo', s.logo_id) end,
    'unread_notifications', (select count(*) from notifications n where n.user_id = u and n.read_at is null),
    'unread_messages', (select coalesce(sum(
        (select count(*) from messages m where m.conversation_id = c.id and m.sender_id <> u
            and m.id > case when c.buyer_id = u then c.buyer_read_id else c.seller_read_id end)), 0)
        from conversations c where c.buyer_id = u or c.seller_id = u));
end $$;

create function api_update_profile(p_name text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); n text := trim(coalesce(p_name, ''));
begin
  perform rl('write', 60, 600);
  if char_length(n) not between 1 and 80 then perform bad('Enter your name (up to 80 characters).'); end if;
  update profiles set full_name = n where id = u;
  return jsonb_build_object('ok', true);
end $$;

create function api_toggle_saved(p_product uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('write', 60, 600);
  if exists (select 1 from saved_products where user_id = u and product_id = p_product) then
    delete from saved_products where user_id = u and product_id = p_product;
    return jsonb_build_object('saved', false);
  end if;
  if not exists (select 1 from products p where p.id = p_product and visible_product(p)) then perform bad('That listing is not available.'); end if;
  insert into saved_products (user_id, product_id) values (u, p_product);
  return jsonb_build_object('saved', true);
end $$;

create function api_saved() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(product_card(p) order by sp.created_at desc), '[]')
          from saved_products sp join products p on p.id = sp.product_id where sp.user_id = u and visible_product(p));
end $$;

create function api_products_by_ids(p_ids uuid[]) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(product_card(p)), '[]') from products p
          where p.id = any((coalesce(p_ids, '{}'::uuid[]))[1:24]) and visible_product(p));
end $$;

create function api_notifications() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(to_jsonb(n) - 'user_id' - 'group_key' order by n.created_at desc), '[]')
          from (select * from notifications where user_id = u order by created_at desc limit 50) n);
end $$;

create function api_read_notifications() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  update notifications set read_at = now() where user_id = u and read_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- ---- ordering (an order is a request to the seller; it is not a payment) ----------------

create function api_place_order(p_product uuid, p_qty integer, p_fulfilment text, p_note text, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); p products; s stores; o orders; num text; conv uuid; buyer_name text;
begin
  perform rl('order', 15, 600);
  if coalesce(p_token, '') = '' or char_length(p_token) > 64 then perform bad('Something went wrong. Please try again.'); end if;
  select * into o from orders where buyer_id = u and token = p_token;
  if found then return jsonb_build_object('number', o.number, 'repeat', true); end if;
  if p_fulfilment not in ('collection', 'delivery') then perform bad('Choose collection or delivery.'); end if;
  if coalesce(p_qty, 0) not between 1 and 50 then perform bad('Choose a quantity between 1 and 50.'); end if;
  select * into p from products where id = p_product for update;
  if not found or not visible_product(p) then perform bad('That listing is not available.'); end if;
  select * into s from stores where id = p.store_id;
  if s.owner_id = u then perform bad('You cannot order from your own store.'); end if;
  if p.stock < p_qty then perform bad(case when p.stock = 0 then 'This item is sold out.' else 'Only ' || p.stock || ' left in stock.' end); end if;
  update products set stock = stock - p_qty, updated_at = now() where id = p.id;
  num := 'CM-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('order_number_seq')::text, 6, '0');
  insert into orders (number, token, buyer_id, store_id, product_id, product_title, unit_price, quantity, total, fulfilment, note)
  values (num, p_token, u, s.id, p.id, p.title, p.price, p_qty, p.price * p_qty, p_fulfilment, left(coalesce(p_note, ''), 500))
  returning * into o;
  insert into order_events (order_id, actor_id, from_status, to_status) values (o.id, u, null, 'pending');
  insert into conversations (order_id, buyer_id, seller_id, store_id) values (o.id, u, s.owner_id, s.id);
  select full_name into buyer_name from profiles where id = u;
  perform notify(s.owner_id, 'order', 'New order ' || num, coalesce(nullif(buyer_name, ''), 'A buyer') || ' ordered ' || p.title, '#/seller/orders/' || num);
  return jsonb_build_object('number', num, 'repeat', false);
end $$;

create function order_json(o orders, viewer uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'number', o.number, 'status', o.status, 'product_title', o.product_title, 'unit_price', o.unit_price,
    'quantity', o.quantity, 'total', o.total, 'fulfilment', o.fulfilment, 'note', o.note, 'created_at', o.created_at,
    'updated_at', o.updated_at,
    'product_slug', (select slug from products where id = o.product_id),
    'cover', (select pi.image_id from product_images pi where pi.product_id = o.product_id order by pi.position, pi.id limit 1),
    'store', (select jsonb_build_object('name', s.name, 'slug', s.slug) from stores s where s.id = o.store_id),
    'buyer', (select jsonb_build_object('name', coalesce(nullif(p.full_name, ''), p.email), 'email', p.email) from profiles p where p.id = o.buyer_id),
    'role', case when o.buyer_id = viewer then 'buyer' else 'seller' end)
$$;

create function api_my_orders() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(order_json(o, u) order by o.created_at desc), '[]') from orders o where o.buyer_id = u);
end $$;

create function api_order(p_number text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); o orders;
begin
  perform rl('read', 120, 60);
  select * into o from orders where number = p_number;
  if not found then return null; end if;
  if o.buyer_id <> u and not exists (select 1 from stores s where s.id = o.store_id and s.owner_id = u) then return null; end if;
  return order_json(o, u) || jsonb_build_object('events',
    (select coalesce(jsonb_agg(jsonb_build_object('to', e.to_status, 'reason', e.reason, 'at', e.created_at,
        'by', case when e.actor_id = o.buyer_id then 'buyer' else 'seller' end) order by e.id), '[]')
     from order_events e where e.order_id = o.id));
end $$;

create function return_stock(o orders) returns void language sql security definer set search_path = public as $$
  update products set stock = stock + o.quantity, updated_at = now() where id = o.product_id
$$;

create function api_cancel_order(p_number text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); o orders; seller uuid;
begin
  perform rl('write', 60, 600);
  select * into o from orders where number = p_number and buyer_id = u for update;
  if not found then perform bad('Order not found.'); end if;
  if o.status not in ('pending', 'accepted') then perform bad('This order can no longer be cancelled.'); end if;
  update orders set status = 'cancelled', updated_at = now() where id = o.id;
  insert into order_events (order_id, actor_id, from_status, to_status) values (o.id, u, o.status, 'cancelled');
  perform return_stock(o);
  select owner_id into seller from stores where id = o.store_id;
  perform notify(seller, 'order', 'Order ' || o.number || ' was cancelled', 'The buyer cancelled this order.', '#/seller/orders/' || o.number);
  return jsonb_build_object('ok', true);
end $$;

-- Seller side. pending -> accepted | rejected; accepted -> ready; ready -> completed.
create function api_order_status(p_number text, p_to text, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); o orders; s stores;
begin
  perform rl('write', 60, 600);
  select o2.* into o from orders o2 join stores st on st.id = o2.store_id where o2.number = p_number and st.owner_id = u for update of o2;
  if not found then perform bad('Order not found.'); end if;
  select * into s from stores where id = o.store_id;
  if s.status <> 'active' then perform bad('Your store is not active.'); end if;
  if not ((o.status = 'pending' and p_to in ('accepted', 'rejected')) or (o.status = 'accepted' and p_to = 'ready')
       or (o.status = 'ready' and p_to = 'completed')) then
    perform bad('That change is not allowed for this order.');
  end if;
  if p_to = 'rejected' and char_length(trim(coalesce(p_reason, ''))) < 3 then perform bad('Tell the buyer why you are declining.'); end if;
  update orders set status = p_to, updated_at = now() where id = o.id;
  insert into order_events (order_id, actor_id, from_status, to_status, reason) values (o.id, u, o.status, p_to, left(coalesce(p_reason, ''), 300));
  if p_to = 'rejected' then perform return_stock(o); end if;
  perform notify(o.buyer_id, 'order', 'Order ' || o.number || ' is ' || p_to, o.product_title, '#/account/orders/' || o.number);
  return jsonb_build_object('ok', true);
end $$;

create function api_seller_orders() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(order_json(o, u) order by o.created_at desc), '[]')
          from orders o join stores s on s.id = o.store_id where s.owner_id = u);
end $$;

-- ---- messages -------------------------------------------------------------------------

create function api_conversations() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user();
begin
  perform rl('read', 120, 60);
  return (select coalesce(jsonb_agg(row order by last_at desc), '[]') from (
    select jsonb_build_object('number', o.number, 'product_title', o.product_title, 'status', o.status,
        'other', case when c.buyer_id = u then (select name from stores where id = c.store_id)
                      else (select coalesce(nullif(full_name, ''), email) from profiles where id = c.buyer_id) end,
        'last', (select left(body, 80) from messages m where m.conversation_id = c.id order by id desc limit 1),
        'unread', (select count(*) from messages m where m.conversation_id = c.id and m.sender_id <> u
                   and m.id > case when c.buyer_id = u then c.buyer_read_id else c.seller_read_id end)) as row,
      coalesce((select max(created_at) from messages m where m.conversation_id = c.id), c.created_at) as last_at
    from conversations c join orders o on o.id = c.order_id where c.buyer_id = u or c.seller_id = u) t);
end $$;

create function api_conversation(p_number text, p_after bigint default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); c conversations; o orders; latest bigint; msgs jsonb;
begin
  perform rl('poll', 90, 60);
  select c2.* into c from conversations c2 join orders o2 on o2.id = c2.order_id where o2.number = p_number and (c2.buyer_id = u or c2.seller_id = u);
  if not found then return null; end if;
  select * into o from orders where id = c.order_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.sender_id = u, 'body', m.body, 'at', m.created_at) order by m.id), '[]'), coalesce(max(m.id), 0)
    into msgs, latest from messages m where m.conversation_id = c.id and m.id > coalesce(p_after, 0);
  if latest > 0 then
    if c.buyer_id = u then update conversations set buyer_read_id = greatest(buyer_read_id, latest) where id = c.id;
    else update conversations set seller_read_id = greatest(seller_read_id, latest) where id = c.id; end if;
    update notifications set read_at = now() where user_id = u and group_key = 'conv:' || c.id and read_at is null;
  end if;
  return jsonb_build_object('number', o.number, 'product_title', o.product_title, 'status', o.status,
    'role', case when c.buyer_id = u then 'buyer' else 'seller' end,
    'other', case when c.buyer_id = u then (select name from stores where id = c.store_id)
                  else (select coalesce(nullif(full_name, ''), email) from profiles where id = c.buyer_id) end,
    'messages', msgs);
end $$;

create function api_send_message(p_number text, p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); c conversations; b text := trim(coalesce(p_body, '')); other uuid; mid bigint;
begin
  perform rl('message', 30, 60);
  if char_length(b) not between 1 and 2000 then perform bad('Write a message of up to 2000 characters.'); end if;
  select c2.* into c from conversations c2 join orders o2 on o2.id = c2.order_id where o2.number = p_number and (c2.buyer_id = u or c2.seller_id = u);
  if not found then perform bad('Conversation not found.'); end if;
  insert into messages (conversation_id, sender_id, body) values (c.id, u, b) returning id into mid;
  other := case when c.buyer_id = u then c.seller_id else c.buyer_id end;
  perform notify(other, 'message', 'New message about order ' || p_number, left(b, 80),
                 case when other = c.buyer_id then '#/account/messages/' else '#/seller/messages/' end || p_number, 'conv:' || c.id);
  return jsonb_build_object('id', mid);
end $$;

-- ---- reports ------------------------------------------------------------------------

create function api_report(p_kind text, p_target uuid, p_reason text, p_details text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := need_user(); pr products; st stores;
begin
  perform rl('report', 10, 3600);
  if p_reason not in ('scam', 'prohibited', 'misleading', 'offensive', 'other') then perform bad('Choose a reason.'); end if;
  if p_kind = 'product' then
    select * into pr from products where id = p_target;
    if not found or not visible_product(pr) then perform bad('That listing is not available.'); end if;
    select * into st from stores where id = pr.store_id;
    if st.owner_id = u then perform bad('You cannot report your own listing.'); end if;
    insert into reports (reporter_id, kind, product_id, reason, details) values (u, 'product', pr.id, p_reason, left(coalesce(p_details, ''), 1000));
  elsif p_kind = 'store' then
    select * into st from stores where id = p_target and status = 'active';
    if not found then perform bad('That store is not available.'); end if;
    if st.owner_id = u then perform bad('You cannot report your own store.'); end if;
    insert into reports (reporter_id, kind, store_id, reason, details) values (u, 'store', st.id, p_reason, left(coalesce(p_details, ''), 1000));
  else perform bad('Unknown report type.'); end if;
  return jsonb_build_object('ok', true);
exception when unique_violation then
  perform bad('You have already reported this. Our team will review it.');
end $$;
