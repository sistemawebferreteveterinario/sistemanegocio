-- Latido para que el plan gratuito no pause el proyecto.
select set_config('tests.file', '20_keepalive', false);

update private.heartbeat set last_ping = now() - interval '1 day', pings = 0;
set role anon;
select public.keepalive() as k1 \gset
select tests.eq(:'k1'::jsonb->>'ok', 'true', 'responde sin sesión');
select tests.ok(not (:'k1'::jsonb ? 'pings'), 'no expone nada más que la hora');
select public.keepalive() as k2 \gset
select tests.throws($$select * from private.heartbeat$$, '42501', 'anónimo no lee la tabla');
reset role;
select tests.eq((select pings from private.heartbeat), 1::bigint, 'escribe como mucho una vez cada 10 minutos');
select tests.ok((select last_ping > now() - interval '1 minute' from private.heartbeat), 'actualiza la hora');
select tests.eq((select count(*) from private.heartbeat)::int, 1, 'una sola fila');
select tests.throws($$insert into private.heartbeat (id) values (2)$$, '23514', 'no admite más filas');
