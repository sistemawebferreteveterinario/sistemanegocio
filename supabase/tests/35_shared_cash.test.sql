-- =====================================================================
-- Caja compartida: el administrador abre; todos trabajan en esa caja;
-- un empleado abre solo con autorización del día. Varias cajas: por asignación.
-- =====================================================================
select set_config('tests.file', '35_shared_cash', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('fe000000-0000-0000-0000-00000000000a', 'dueno.shared@test.local', '{"full_name":"Dueño Shared"}'),
  ('fe000000-0000-0000-0000-00000000000b', 'vend-b@shared.invalid', '{"full_name":"Vendedor B"}'),
  ('fe000000-0000-0000-0000-00000000000c', 'vend-c@shared.invalid', '{"full_name":"Vendedor C"}');
select public.provision_store('Tienda Shared', 'fe000000-0000-0000-0000-00000000000a', 'Dueño Shared') as st \gset
select public.svc_create_pin_member(:'st', 'fe000000-0000-0000-0000-00000000000b', 'fe000000-0000-0000-0000-00000000000a',
  'Vendedor B', '2611', false, array['sales.create','cash.operate']) as mb \gset
select public.svc_create_pin_member(:'st', 'fe000000-0000-0000-0000-00000000000c', 'fe000000-0000-0000-0000-00000000000a',
  'Vendedor C', '2612', false, array['sales.create','cash.operate']) as mc \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select (now() at time zone 'America/Managua')::date as today \gset

set role authenticated;
select tests.login('fe000000-0000-0000-0000-00000000000a');
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select public.create_product(:'st', jsonb_build_object('name', 'Jabón', 'base_unit_id', :'und', 'base_price', 18), '[]', 100, 10) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset

-- ---------------------------------------------------------------- El empleado no abre solo
select tests.login('fe000000-0000-0000-0000-00000000000b');
select tests.eq((public.cash_open_status(:'st')->>'can_open')::boolean, false, 'empleado sin autorización: no puede abrir');
select tests.throws(format($q$select public.open_cash_session(%L, %L, 100)$q$, :'st', :'reg'), 'CASH_OPEN_NOT_ALLOWED', 'abrir sin autorización se rechaza');
select tests.throws(format($q$select public.permit_cash_open(%L, %L, %L)$q$, :'st', 'fe000000-0000-0000-0000-00000000000b', :'today'), '42501', 'el empleado no se autoriza a sí mismo');
select tests.eq(public.get_my_cash_session(:'st'), null::jsonb, 'sin caja abierta: nada');
select tests.throws(format($q$select public.cash_open_permits_overview(%L)$q$, :'st'), '42501', 'el empleado no ve las autorizaciones de otros');

-- ---------------------------------------------------------------- Admin abre: todos trabajan en esa caja
select tests.login('fe000000-0000-0000-0000-00000000000a');
select tests.eq((public.cash_open_status(:'st')->>'can_open')::boolean, true, 'el administrador puede abrir');
select public.open_cash_session(:'st', :'reg', 500) as ses \gset
select tests.eq((public.get_my_cash_session(:'st')->>'can_close')::boolean, true, 'el administrador puede cerrar');

select tests.login('fe000000-0000-0000-0000-00000000000b');
select public.get_my_cash_session(:'st') as mine \gset
select tests.eq(:'mine'::jsonb->>'session_id', :'ses', 'el empleado trabaja en la caja del administrador');
select tests.eq((:'mine'::jsonb->>'opened_by_me')::boolean, false, 'no la abrió él');
select tests.eq((:'mine'::jsonb->>'can_close')::boolean, false, 'y no la puede cerrar');
select tests.eq(:'mine'::jsonb->>'opened_by_name', 'Dueño Shared', 'muestra quién la abrió');
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1)), '[{"method":"cash","amount":18}]') \gset
select tests.ok(public.register_cash_movement(:'st', 'expense', 10, 'Bolsas') > 0, 'el empleado registra un gasto');
select tests.eq((public.get_cash_session(:'ses')->>'expected_amount')::numeric, 508::numeric, 'venta y gasto del empleado entran a la misma caja');
select tests.eq((select count(*) from public.cash_sessions where store_id = :'st'), 1::bigint, 'el empleado ve la caja compartida');
select tests.throws(format($q$select public.close_cash_session(%L, 508)$q$, :'ses'), '42501', 'el empleado no cierra la caja');

select tests.login('fe000000-0000-0000-0000-00000000000c');
select tests.eq(public.get_my_cash_session(:'st')->>'session_id', :'ses', 'otro empleado: la misma caja');

select tests.login('fe000000-0000-0000-0000-00000000000a');
select tests.eq((public.close_cash_session(:'ses', 508)->>'difference')::numeric, 0::numeric, 'el administrador cierra cuadrado');
select tests.login('fe000000-0000-0000-0000-00000000000b');
select tests.eq(public.get_my_cash_session(:'st'), null::jsonb, 'cerrada: el empleado ya no tiene caja');

-- ---------------------------------------------------------------- Autorizar a un empleado un día
select tests.login('fe000000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.permit_cash_open(%L, %L, %L)$q$, :'st', 'fe000000-0000-0000-0000-00000000000b', (:'today'::date - 1)), '22023', 'no se autoriza un día pasado');
select tests.throws(format($q$select public.permit_cash_open(%L, %L, %L)$q$, :'st', gen_random_uuid(), :'today'), '23514', 'solo usuarios del negocio');
select public.permit_cash_open(:'st', 'fe000000-0000-0000-0000-00000000000b', (:'today'::date + 1), 250) as p_tom \gset
select tests.login('fe000000-0000-0000-0000-00000000000b');
select tests.eq((public.cash_open_status(:'st')->>'can_open')::boolean, false, 'autorizado para mañana: hoy no abre');
select tests.eq((select count(*) from public.cash_open_permits where store_id = :'st'), 1::bigint, 've su autorización');

select tests.login('fe000000-0000-0000-0000-00000000000a');
select public.permit_cash_open(:'st', 'fe000000-0000-0000-0000-00000000000b', :'today', 300) as p_today \gset
select tests.eq((select count(*) from public.audit_logs where entity_id::text = :'p_today' and action = 'cash.permit'), 1::bigint, 'queda en bitácora');
select tests.login('fe000000-0000-0000-0000-00000000000b');
select tests.eq(public.cash_open_status(:'st'), '{"can_open": true, "manager": false, "opening_amount": 300}'::jsonb, 'autorizado hoy con fondo de 300');
select tests.throws(format($q$select public.open_cash_session(%L, %L, 200)$q$, :'st', :'reg'), 'CASH_OPEN_AMOUNT', 'debe abrir con el fondo autorizado');
select public.open_cash_session(:'st', :'reg', 300) as ses_b \gset
select tests.eq((public.get_my_cash_session(:'st')->>'can_close')::boolean, true, 'quien la abrió con autorización la puede cerrar');
select tests.eq((public.cash_open_status(:'st')->>'can_open')::boolean, false, 'la autorización se usa una sola vez');
select tests.login('fe000000-0000-0000-0000-00000000000c');
select tests.eq(public.get_my_cash_session(:'st')->>'session_id', :'ses_b', 'los demás trabajan en la caja que abrió el empleado');

select tests.login('fe000000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.revoke_cash_open_permit(%L, %L)$q$, :'st', :'p_today'), 'P0002', 'una autorización usada no se borra');
select public.cash_open_permits_overview(:'st') as ov \gset
select tests.eq(jsonb_array_length(:'ov'::jsonb->'permits'), 2, 'la pantalla lista las autorizaciones de hoy y mañana');
select tests.eq(jsonb_array_length(:'ov'::jsonb->'members'), 2, 'y los empleados para autorizar');
select public.revoke_cash_open_permit(:'st', :'p_tom');
select tests.eq((select count(*) from public.cash_open_permits where id = :'p_tom'), 0::bigint, 'se quita la autorización de mañana');

-- ---------------------------------------------------------------- Varias cajas: cada uno en la suya
reset role;
insert into public.cash_registers (store_id, name) values (:'st', 'Caja 2') returning id as reg2 \gset
set role authenticated;
select tests.login('fe000000-0000-0000-0000-00000000000a');
select public.set_member_register(:'st', :'mc', :'reg2');
select tests.login('fe000000-0000-0000-0000-00000000000c');
select tests.eq(public.get_my_cash_session(:'st'), null::jsonb, 'asignado a la Caja 2 (cerrada): no usa la Caja 1');
select tests.eq((select count(*) from public.cash_sessions where store_id = :'st'), 0::bigint, 'y no ve las otras cajas');
select tests.throws(format($q$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), '[{"method":"cash","amount":18}]')$q$, :'st', :'pu'),
  'CASH_SESSION_REQUIRED', 'sin su caja abierta no vende en efectivo');
select tests.login('fe000000-0000-0000-0000-00000000000a');
select public.open_cash_session(:'st', :'reg2', 0) as ses2 \gset
select tests.login('fe000000-0000-0000-0000-00000000000c');
select tests.eq(public.get_my_cash_session(:'st')->>'session_id', :'ses2', 'abierta la Caja 2: trabaja en ella');
select tests.login('fe000000-0000-0000-0000-00000000000b');
select tests.eq(public.get_my_cash_session(:'st')->>'session_id', :'ses_b', 'el que abrió la Caja 1 sigue en la suya');
reset role;

-- ---------------------------------------------------------------- Parte del dueño (15 %)
select tests.eq((select owner_cut_percent from public.business_settings where store_id = :'st'), 15.00::numeric(5,2), 'parte del dueño: 15 % por defecto');
set role authenticated;
select tests.login('fe000000-0000-0000-0000-00000000000b');
update public.business_settings set owner_cut_percent = 0 where store_id = :'st';
reset role;
select tests.eq((select owner_cut_percent from public.business_settings where store_id = :'st'), 15.00::numeric(5,2), 'un empleado no la cambia');
set role authenticated;
select tests.login('fe000000-0000-0000-0000-00000000000a');
update public.business_settings set owner_cut_percent = 20 where store_id = :'st';
reset role;
select tests.eq((select owner_cut_percent from public.business_settings where store_id = :'st'), 20.00::numeric(5,2), 'el administrador sí la cambia');
select tests.throws(format($q$update public.business_settings set owner_cut_percent = 150 where store_id = %L$q$, :'st'), '23514', 'no pasa de 100 %');
