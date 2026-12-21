-- Payment settlement. These functions are callable ONLY by the Edge Functions (service role),
-- never by a browser. A payment is confirmed only after the Edge Function has read the charge
-- back from PayChangu and checked the amount.

create function svc_begin_stk(p_user uuid, p_reference text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where reference = p_reference and user_id = p_user for update;
  if not found then raise exception 'Payment not found.' using errcode = 'PT404'; end if;
  if p.status <> 'pending' then raise exception 'This payment is not waiting for money.' using errcode = 'PT400'; end if;
  if p.stk_sent_at is not null and p.stk_sent_at > now() - interval '45 seconds' then
    raise exception 'A prompt was just sent. Please wait a moment before sending another.' using errcode = 'PT429';
  end if;
  return jsonb_build_object('reference', p.reference, 'amount', p.amount, 'currency', p.currency);
end $$;

create function svc_record_stk(p_reference text, p_charge text, p_operator text, p_masked text) returns void
language sql security definer set search_path = public as $$
  update payments set charge_id = p_charge, operator = p_operator, mobile_masked = p_masked, stk_sent_at = now()
   where reference = p_reference and status = 'pending'
$$;

create function svc_payment_by_charge(p_charge text) returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object('reference', reference, 'amount', amount, 'currency', currency, 'status', status, 'charge_id', charge_id)
  from payments where charge_id = p_charge and p_charge <> ''
$$;

create function svc_payment(p_user uuid, p_reference text) returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object('reference', reference, 'amount', amount, 'currency', currency, 'status', status, 'charge_id', charge_id)
  from payments where reference = p_reference and user_id = p_user
$$;

create function svc_event(p_event text, p_reference text, p_status text, p_outcome text, p_raw jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into payment_events (payment_id, provider, event_id, status, outcome, raw)
  values ((select id from payments where reference = p_reference), 'paychangu', p_event, p_status, p_outcome, p_raw)
  on conflict (provider, event_id) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Idempotent: a second call for the same payment changes nothing.
create function svc_confirm_payment(p_reference text, p_txref text, p_via text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p payments; s stores; b boosts; days integer;
begin
  select * into p from payments where reference = p_reference for update;
  if not found then return jsonb_build_object('outcome', 'unknown_payment'); end if;
  if p.status = 'successful' then return jsonb_build_object('outcome', 'already_confirmed'); end if;
  if p.status = 'cancelled' then
    perform write_audit(null, 'payment.paid_after_cancel', 'payment', p.id::text, 'Money arrived for a cancelled payment: review manually', jsonb_build_object('txref', p_txref));
    return jsonb_build_object('outcome', 'cancelled');
  end if;
  update payments set status = 'successful', transaction_reference = coalesce(nullif(p_txref, ''), transaction_reference),
    confirmed_at = now(), confirmed_via = p_via where id = p.id;
  select * into s from stores where id = p.store_id for update;
  if p.purpose = 'store_registration' then
    if s.status = 'pending_payment' then
      update stores set status = 'active', is_verified = true, verified_at = now() where id = s.id;
      perform write_audit(null, 'store.activated_and_verified', 'store', s.id::text, 'Registration payment confirmed', jsonb_build_object('payment', p.reference, 'via', p_via));
      perform notify(s.owner_id, 'store', 'Your store is live', s.name || ' is now active and verified.', '#/seller');
    end if;
  else
    select * into b from boosts where payment_id = p.id for update;
    if found and b.status = 'pending' and s.status = 'active' then
      select (value #>> '{}')::integer into days from platform_settings where key = 'boost_days';
      update boosts set status = 'active', starts_at = now(), expires_at = now() + make_interval(days => b.duration_days) where id = b.id;
      perform write_audit(null, 'boost.activated', 'boost', b.id::text, 'Boost payment confirmed', jsonb_build_object('payment', p.reference, 'via', p_via));
      perform notify(s.owner_id, 'boost', 'Your boost is live', 'It runs for ' || b.duration_days || ' days.', '#/seller/boosts');
    else
      perform write_audit(null, 'payment.paid_but_inactive', 'payment', p.id::text, 'Payment confirmed but the boost could not start', jsonb_build_object('via', p_via));
    end if;
  end if;
  return jsonb_build_object('outcome', 'confirmed');
end $$;

create function svc_close_payment(p_reference text, p_status text) returns jsonb language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if p_status not in ('failed', 'cancelled') then raise exception 'bad status'; end if;
  select * into p from payments where reference = p_reference for update;
  if not found or p.status <> 'pending' then return jsonb_build_object('outcome', 'ignored'); end if;
  update payments set status = p_status where id = p.id;
  if p.purpose = 'boost' then update boosts set status = 'cancelled' where payment_id = p.id and status = 'pending'; end if;
  return jsonb_build_object('outcome', p_status);
end $$;

-- Rate limit for the Edge Functions, which run as the service role and so name the caller explicitly.
create function svc_rate_limit(p_bucket text, p_ident text, p_limit integer, p_seconds integer) returns boolean
language plpgsql security definer set search_path = public as $$
declare h integer;
begin
  insert into rate_limits as r (bucket, ident, window_start, hits) values (p_bucket, p_ident, now(), 1)
  on conflict (bucket, ident) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_seconds) then now() else r.window_start end
  returning hits into h;
  return h <= p_limit;
end $$;
