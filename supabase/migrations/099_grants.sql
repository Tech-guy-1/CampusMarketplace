-- Who may call what. Nothing is public by default.
-- anon (not signed in): the public read functions only.
-- authenticated: every api_* function (each checks the caller itself).
-- service_role (our Edge Functions only): the svc_* settlement functions.

revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  api_categories(), api_home(),
  api_products(text, text, text, numeric, numeric, text, integer, integer),
  api_product(text), api_store(text), api_check_store_name(text), api_me(),
  api_events(text, integer), api_event(text), api_trending(), api_add_review(uuid, text, text, integer, text)
to anon, authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'api\_%' loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'svc\_%' loop
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- Future functions are private until granted on purpose.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
