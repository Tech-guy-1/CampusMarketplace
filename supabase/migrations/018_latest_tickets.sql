-- 018: the store owner's "Latest tickets" list shows the name entered for each ticket and the check-in time
do $mig$
declare def text;
  a text := $a$select jsonb_build_object('buyer', coalesce(nullif(pr.full_name, ''), pr.email), 'type', tt.name, 'quantity', tp.quantity, 'amount', tp.amount, 'at', tp.created_at) r
        from ticket_purchases tp join profiles pr on pr.id = tp.buyer_id join ticket_types tt on tt.id = tp.ticket_type_id
        where tp.event_id = e.id and tp.status = 'paid' order by tp.created_at desc limit 20$a$;
  a2 text := $a$select jsonb_build_object('buyer', coalesce(nullif(t.holder, ''), nullif(pr.full_name, ''), pr.email), 'type', tt.name, 'amount', tt.price, 'checked_in_at', t.used_at) r
        from tickets t join profiles pr on pr.id = t.owner_id join ticket_types tt on tt.id = t.ticket_type_id
        where t.event_id = e.id order by t.created_at desc limit 20$a$;
begin
  select pg_get_functiondef('api_my_event(uuid)'::regprocedure) into def;
  if position(a in def) = 0 then raise exception 'api_my_event not as expected'; end if;
  execute replace(def, a, a2);
end $mig$;
