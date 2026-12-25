-- 017: one ticket per person for each event (enforced here, not only on the page)
do $mig$
declare def text;
  a text := $a$if coalesce(p_qty, 0) not between 1 and 10 then perform bad('You can buy between 1 and 10 tickets at a time.'); end if;$a$;
  a2 text := $a$if coalesce(p_qty, 0) <> 1 then perform bad('You can buy one ticket per person.'); end if;$a$;
  c text := $c$if s.owner_id = u then perform bad('You cannot buy tickets to your own event.'); end if;$c$;
  c2 text := $c$if s.owner_id = u then perform bad('You cannot buy tickets to your own event.'); end if;
  if exists (select 1 from tickets where owner_id = u and event_id = e.id) then perform bad('You already have a ticket for this event. It is one ticket per person.'); end if;$c$;
begin
  select pg_get_functiondef('api_buy_tickets(uuid,integer,jsonb)'::regprocedure) into def;
  if position(a in def) = 0 or position(c in def) = 0 then raise exception 'api_buy_tickets not as expected'; end if;
  execute replace(replace(def, a, a2), c, c2);
end $mig$;
