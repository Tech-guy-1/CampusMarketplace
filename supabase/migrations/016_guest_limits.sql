-- 016: guests (people who buy a ticket without an account) may only buy tickets, pay, and see their own tickets.
create or replace function need_user() returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Please sign in.' using errcode = 'PT401';
  end if;
  if coalesce(current_setting('app.guest_ok', true), '') <> '1'
     and exists (select 1 from profiles where id = auth.uid() and email like '%@guest.invalid') then
    raise exception 'Please create an account or sign in to do that.' using errcode = 'PT403';
  end if;
  return auth.uid();
end $$;

-- the only three things a guest may do
create or replace function need_guest_user() returns uuid language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.guest_ok', '1', true);
  return need_user();
end $$;

do $mig$
declare f text; def text;
begin
  foreach f in array array['api_buy_tickets(uuid,integer,jsonb)', 'api_my_tickets()', 'api_payment(text)'] loop
    select pg_get_functiondef(f::regprocedure) into def;
    if position('need_user()' in def) = 0 then raise exception '% not as expected', f; end if;
    execute replace(def, 'need_user()', 'need_guest_user()');
  end loop;
end $mig$;

revoke execute on function need_guest_user() from public, anon, authenticated;
