-- Fix: "function gen_random_bytes(integer) does not exist" when opening a store.
-- Supabase keeps pgcrypto in its own "extensions" area, which our functions cannot see. This version uses the built-in
-- gen_random_uuid() instead, and makes the same 16-character reference (CMP- plus 16 letters and digits).
-- EXISTING project: run this file once on its own. NEW project: run it after 009 and before 099 (harmless either way).
create or replace function new_payment(p_user uuid, p_store uuid, p_purpose text, p_amount numeric, p_product uuid default null) returns payments
language plpgsql security definer set search_path = public as $$
declare pay payments;
begin
  insert into payments (reference, user_id, store_id, purpose, product_id, amount, currency)
  values ('CMP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), p_user, p_store, p_purpose, p_product, p_amount, 'MWK')
  returning * into pay;
  return pay;
end $$;
