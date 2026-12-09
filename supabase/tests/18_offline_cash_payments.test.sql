-- =====================================================================
-- Caja y abonos sin internet (Fase 5): abrir, ingresos/egresos, abonos y
-- cerrar en el equipo; al volver el internet se envían con sync_offline_op.
-- =====================================================================
select set_config('tests.file', '18_offline_cash_payments', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a1800000-0000-0000-0000-00000000000a', 'dueno.caja@test.local', '{"full_name":"Dueño Caja"}'),
  ('a1800000-0000-0000-0000-00000000000b', 'perfil-cb@pin.invalid', '{"full_name":"Cajera Caja"}'),
  ('a1800000-0000-0000-0000-00000000000c', 'perfil-cc@pin.invalid', '{"full_name":"Ayudante"}'),
  ('a2800000-0000-0000-0000-00000000000a', 'ajeno.caja@test.local', '{"full_name":"Ajeno Caja"}');
select public.provision_store('Tienda Caja', 'a1800000-0000-0000-0000-00000000000a', 'Dueño Caja') as st \gset
select public.provision_store('Tienda Ajena Caja', 'a2800000-0000-0000-0000-00000000000a', 'Ajeno Caja') as st2 \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select public.svc_create_pin_member(:'st', 'a1800000-0000-0000-0000-00000000000b', 'a1800000-0000-0000-0000-00000000000a',
  'Cajera Caja', '2581', false, array['sales.create','cash.operate','payments.create']) as cajera \gset
select public.svc_create_pin_member(:'st', 'a1800000-0000-0000-0000-00000000000c', 'a1800000-0000-0000-0000-00000000000a',
  'Ayudante', '1594', false, array['sales.create']) as ayudante \gset

select 'TokenCajaUno_abcdefghijklmnopqrstuvwxyz0123' as tok, 'TokenCajaDos_abcdefghijklmnopqrstuvwxyz0123' as tok2 \gset
select public.svc_register_device('a1800000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok', 'sha256'), 'hex'), 'Caja 1') ->> 'device_id' as dev \gset
select public.svc_register_device('a1800000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok2', 'sha256'), 'hex'), 'Sin serie') ->> 'device_id' as dev2 \gset

set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000a');
select public.configure_pos_device(:'st', :'dev', 'Caja 1', :'reg', 'F1');
insert into public.customers (store_id, full_name, credit_limit, credit_days) values (:'st', 'Cliente Caja', 1000, 30) returning id as cust \gset
select public.create_product(:'st', jsonb_build_object('name', 'Producto Caja', 'base_unit_id', :'lb', 'base_price', 18), '[]', 10, 100) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset

create temporary table ops (k text primary key, op jsonb);
grant all on ops to authenticated;
-- Caja abierta en el equipo, sin internet (id generado en la computadora).
insert into ops values
  ('open', jsonb_build_object('kind', 'cash_open', 'op_id', 'c1800000-0000-0000-0000-000000000001',
     'seller_id', 'a1800000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '3 hours')::text,
     'session_id', 'd1800000-0000-0000-0000-000000000001', 'register_id', :'reg', 'opening_amount', 200, 'notes', 'Fondo')),
  ('pay', jsonb_build_object('kind', 'payment', 'op_id', 'c1800000-0000-0000-0000-000000000004',
     'seller_id', 'a1800000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '2 hours')::text,
     'receipt_code', 'F1-R000001', 'customer_id', :'cust', 'amount', 50, 'method', 'cash',
     'cash_session_id', 'd1800000-0000-0000-0000-000000000001'));

reset role;
insert into public.cash_open_permits (store_id, user_id, work_date)
select :'st', 'a1800000-0000-0000-0000-00000000000b', ((now() - interval '3 hours') at time zone s.timezone)::date from public.stores s where s.id = :'st';
set role authenticated;
-- 1) Abrir caja sin internet ------------------------------------------------------
select tests.login('a1800000-0000-0000-0000-00000000000b');
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'open')) as r1 \gset
select tests.eq(:'r1'::jsonb->>'status', 'applied', 'apertura sin internet: aplicada');
select tests.eq(:'r1'::jsonb->>'result_id', 'd1800000-0000-0000-0000-000000000001', 'la caja conserva el id del equipo');
reset role;
select tests.eq((select opening_amount from public.cash_sessions where id = 'd1800000-0000-0000-0000-000000000001'), 200::numeric, 'con su fondo');
select tests.eq((select opened_by::text from public.cash_sessions where id = 'd1800000-0000-0000-0000-000000000001'), 'a1800000-0000-0000-0000-00000000000b', 'a nombre de la cajera');
select tests.ok((select abs(extract(epoch from opened_at - (now() - interval '3 hours'))) < 5 from public.cash_sessions where id = 'd1800000-0000-0000-0000-000000000001'), 'abierta a la hora del equipo');
select tests.ok(exists (select 1 from public.audit_logs where action = 'cash.open' and entity_id = 'd1800000-0000-0000-0000-000000000001' and details->>'offline' = 'true'), 'auditada como apertura sin internet');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000b');
select tests.eq((public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'open'))->>'existing'), 'true', 'reenviar la apertura no la repite');
select tests.eq((select count(*) from public.cash_sessions where store_id = :'st')::int, 1, 'una sola caja');

-- 2) Venta sin internet en esa caja, y otra al crédito (por sync_offline_op) ------
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'sale', 'op_id', 'c1800000-0000-0000-0000-000000000002',
  'seller_id', 'a1800000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '170 minutes')::text, 'invoice_code', 'F1-000001',
  'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2, 'unit_price', 18)),
  'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 36)), 'cash_received', 36,
  'cash_session_id', 'd1800000-0000-0000-0000-000000000001')) as r2 \gset
select tests.eq(:'r2'::jsonb->>'status', 'applied', 'sync_offline_op también recibe ventas');
reset role;
select tests.eq((select session_id::text from public.cash_movements where reference_id = (:'r2'::jsonb->>'sale_id')::uuid), 'd1800000-0000-0000-0000-000000000001', 'el efectivo entra a la caja abierta sin internet');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000a');
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'sale', 'op_id', 'c1800000-0000-0000-0000-000000000003',
  'seller_id', 'a1800000-0000-0000-0000-00000000000a', 'occurred_at', (now() - interval '160 minutes')::text, 'invoice_code', 'F1-000002',
  'customer_id', :'cust', 'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5, 'unit_price', 18)),
  'payments', '[]'::jsonb)) as r3 \gset
select tests.eq(:'r3'::jsonb->>'status', 'applied', 'venta al crédito del dueño (sin efectivo, no necesita caja)');
reset role;
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 90::numeric, 'el cliente debe 90');
set role authenticated;

-- 3) Abono en efectivo sin internet -----------------------------------------------
select tests.login('a1800000-0000-0000-0000-00000000000b');
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'pay')) as r4 \gset
select tests.eq(:'r4'::jsonb->>'status', 'applied', 'abono sin internet: aplicado');
select tests.eq(:'r4'::jsonb->>'invoice_code', 'F1-R000001', 'conserva el recibo que se llevó el cliente');
select (:'r4'::jsonb->>'result_id') as p1 \gset
reset role;
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 40::numeric, 'baja la deuda');
select tests.eq((select offline_code from public.customer_payments where id = :'p1'), 'F1-R000001', 'el abono guarda el recibo del equipo');
select tests.eq((select created_by::text from public.customer_payments where id = :'p1'), 'a1800000-0000-0000-0000-00000000000b', 'a nombre de quien cobró');
select tests.eq((select payment_number from public.customer_payments where id = :'p1'), (:'r4'::jsonb->'extra'->>'payment_number')::bigint, 'con su número de abono');
select tests.eq((select sum(amount) from public.payment_allocations where payment_id = :'p1'), 50::numeric, 'aplicado a la factura');
select tests.eq((select amount from public.cash_movements where reference_id = :'p1'), 50::numeric, 'el efectivo entra a la caja');
select tests.eq((select session_id::text from public.cash_movements where reference_id = :'p1'), 'd1800000-0000-0000-0000-000000000001', 'en la caja abierta sin internet');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000b');
select tests.eq((public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'pay'))->>'existing'), 'true', 'reenviar el abono no lo duplica');
reset role;
select tests.eq((select count(*) from public.customer_payments where store_id = :'st')::int, 1, 'un solo abono');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000b');

-- 4) Abono mayor que la deuda (abonó en otra caja): se abona lo que debía y el resto se marca
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'pay')
  || jsonb_build_object('op_id', gen_random_uuid(), 'receipt_code', 'F1-R000002', 'amount', 60)) as r5 \gset
select tests.eq(:'r5'::jsonb->>'status', 'review', 'abono mayor que el saldo: para revisión');
select tests.ok((:'r5'::jsonb->'issues') @> '[{"code":"OVERPAYMENT","applied":40,"excess":20}]', 'indica lo aplicado y el excedente');
reset role;
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 0::numeric, 'la deuda queda en cero, no negativa');
select tests.eq((select amount from public.customer_payments where id = (:'r5'::jsonb->>'result_id')::uuid), 40::numeric, 'el abono registrado es lo que debía');
select tests.ok(exists (select 1 from public.cash_movements where session_id = 'd1800000-0000-0000-0000-000000000001'
  and movement_type = 'income' and amount = 20 and description like 'Excedente de abono sin internet F1-R000002%'), 'el excedente en efectivo entra a la caja para que cuadre');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000b');

-- 5) Sin deuda: no se inventa un abono
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'pay')
  || jsonb_build_object('op_id', gen_random_uuid(), 'receipt_code', 'F1-R000003', 'amount', 10, 'method', 'card')) as r6 \gset
select tests.ok((:'r6'::jsonb->'issues') @> '[{"code":"NO_BALANCE","excess":10}]', 'cliente sin deuda: se marca');
select tests.ok(:'r6'::jsonb->>'result_id' is null, 'y no se registra abono');

-- 6) Ingresos y egresos sin internet
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'cash_movement', 'op_id', 'c1800000-0000-0000-0000-000000000007',
  'seller_id', 'a1800000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '100 minutes')::text,
  'session_id', 'd1800000-0000-0000-0000-000000000001', 'type', 'expense', 'amount', 30, 'description', 'Compra de bolsas')) as r7 \gset
select tests.eq(:'r7'::jsonb->>'status', 'applied', 'egreso sin internet: aplicado');
reset role;
select tests.ok(exists (select 1 from public.cash_movements where client_op_id = 'c1800000-0000-0000-0000-000000000007' and amount = -30
  and session_id = 'd1800000-0000-0000-0000-000000000001'), 'sale de la caja');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000b');
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'cash_movement', 'op_id', gen_random_uuid(),
  'seller_id', 'a1800000-0000-0000-0000-00000000000b', 'occurred_at', now()::text,
  'session_id', 'd1800000-0000-0000-0000-000000000001', 'type', 'expense', 'amount', 5000, 'description', 'Pago grande')) as r8 \gset
select tests.ok((:'r8'::jsonb->'issues') @> '[{"code":"INSUFFICIENT_CASH"}]', 'egreso mayor que el efectivo: se marca');
select tests.eq((public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'cash_movement', 'op_id', gen_random_uuid(),
  'seller_id', 'a1800000-0000-0000-0000-00000000000b', 'occurred_at', now()::text,
  'session_id', 'd1800000-0000-0000-0000-000000000001', 'type', 'expense', 'amount', 5, 'description', 'ab'))->>'status'), 'rejected', 'sin motivo: rechazado');

-- 7) Cerrar caja sin internet
reset role;
select private.cash_expected('d1800000-0000-0000-0000-000000000001') as exp \gset
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000b');
insert into ops values ('close', jsonb_build_object('kind', 'cash_close', 'op_id', 'c1800000-0000-0000-0000-000000000009',
  'seller_id', 'a1800000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '1 minute')::text,
  'session_id', 'd1800000-0000-0000-0000-000000000001', 'counted_amount', 0, 'expected_estimate', :'exp', 'notes', 'Cierre sin internet'));
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'close')) as r9 \gset
select tests.eq(:'r9'::jsonb->>'status', 'applied', 'cierre sin internet: aplicado');
reset role;
select tests.eq((select status from public.cash_sessions where id = 'd1800000-0000-0000-0000-000000000001'), 'closed', 'la caja queda cerrada');
select tests.eq((select expected_amount from public.cash_sessions where id = 'd1800000-0000-0000-0000-000000000001'), :'exp'::numeric, 'con el esperado de la nube');
select tests.eq((select difference from public.cash_sessions where id = 'd1800000-0000-0000-0000-000000000001'), -(:'exp'::numeric), 'y la diferencia');
select tests.eq((select closed_by::text from public.cash_sessions where id = 'd1800000-0000-0000-0000-000000000001'), 'a1800000-0000-0000-0000-00000000000b', 'cerrada por la cajera');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000b');
select tests.eq((public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'close'))->>'existing'), 'true', 'reenviar el cierre no falla');
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'close') || jsonb_build_object('op_id', gen_random_uuid())) as r10 \gset
select tests.ok((:'r10'::jsonb->'issues') @> '[{"code":"ALREADY_CLOSED"}]', 'cerrar otra vez: se marca, no falla');
-- Un abono en efectivo sin caja abierta no se puede registrar: queda rechazado (no se pierde).
select tests.eq((public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'pay')
  || jsonb_build_object('op_id', gen_random_uuid(), 'receipt_code', 'F1-R000004'))->>'status'), 'rejected', 'abono en efectivo sin caja: rechazado');

-- 8) La persona ya tenía caja abierta en la nube: la apertura sin internet apunta a esa
select tests.login('a1800000-0000-0000-0000-00000000000a');
select public.open_cash_session(:'st', :'reg', 100) as online_sess \gset
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'open')
  || jsonb_build_object('op_id', gen_random_uuid(), 'seller_id', 'a1800000-0000-0000-0000-00000000000a',
       'session_id', 'd1800000-0000-0000-0000-000000000002', 'occurred_at', now()::text)) as r11 \gset
select tests.ok((:'r11'::jsonb->'issues') @> '[{"code":"CASH_ALREADY_OPEN"}]', 'ya tenía caja: se marca');
select tests.eq(:'r11'::jsonb->>'result_id', :'online_sess', 'y usa la caja que ya tenía');
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'cash_movement', 'op_id', 'c1800000-0000-0000-0000-000000000012',
  'seller_id', 'a1800000-0000-0000-0000-00000000000a', 'occurred_at', now()::text,
  'session_id', 'd1800000-0000-0000-0000-000000000002', 'type', 'income', 'amount', 15, 'description', 'Sencillo')) as r12 \gset
reset role;
select tests.eq((select session_id::text from public.cash_movements where client_op_id = 'c1800000-0000-0000-0000-000000000012'), :'online_sess', 'lo hecho en la caja del equipo va a esa caja');
set role authenticated;
select tests.login('a1800000-0000-0000-0000-00000000000a');
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'close')
  || jsonb_build_object('op_id', gen_random_uuid(), 'seller_id', 'a1800000-0000-0000-0000-00000000000a',
       'session_id', 'd1800000-0000-0000-0000-000000000002', 'counted_amount', 115, 'expected_estimate', 115)) as r13 \gset
select tests.eq(:'r13'::jsonb->>'status', 'applied', 'y el cierre del equipo cierra esa caja');
reset role;
select tests.eq((select status from public.cash_sessions where id = :'online_sess'), 'closed', 'cerrada');
set role authenticated;

-- 9) Caja ocupada por otra persona y sin permiso: se marca, no se abre dos veces
select tests.login('a1800000-0000-0000-0000-00000000000a');
select public.open_cash_session(:'st', :'reg', 0) as busy_sess \gset
select tests.login('a1800000-0000-0000-0000-00000000000c');
select public.sync_offline_op(:'st', :'tok', (select op from ops where k = 'open')
  || jsonb_build_object('op_id', gen_random_uuid(), 'seller_id', 'a1800000-0000-0000-0000-00000000000c',
       'session_id', 'd1800000-0000-0000-0000-000000000003')) as r14 \gset
select tests.ok((:'r14'::jsonb->'issues') @> '[{"code":"NOT_ALLOWED"},{"code":"REGISTER_BUSY"}]', 'caja ocupada y sin permiso: se marca');
select tests.ok(:'r14'::jsonb->>'result_id' is null, 'no se abre otra vez la misma caja');

-- 10) La descarga trae el último recibo y el fondo de las cajas abiertas
select tests.login('a1800000-0000-0000-0000-00000000000b');
select tests.eq((public.device_snapshot(:'st', :'tok')->'device'->>'last_receipt')::int, 4, 'último recibo sin internet de la serie');
select tests.ok((public.device_snapshot(:'st', :'tok')->'open_sessions') @> jsonb_build_array(jsonb_build_object('id', :'busy_sess', 'opening_amount', 0)), 'cajas abiertas con su fondo');

-- 11) Candados
select tests.throws(format($q$select public.sync_offline_op(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'pay') || jsonb_build_object('op_id', gen_random_uuid(), 'receipt_code', 'F2-R000001')), '22023', 'recibo de otra serie');
select tests.throws(format($q$select public.sync_offline_op(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'pay') || jsonb_build_object('op_id', gen_random_uuid(), 'receipt_code', 'F1-000001')), '22023', 'recibo mal formado');
select tests.throws(format($q$select public.sync_offline_op(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'pay') || jsonb_build_object('kind', 'borrar_todo')), '22023', 'tipo de operación desconocido');
select tests.throws(format($q$select public.sync_offline_op(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'open') || jsonb_build_object('op_id', 'c1800000-0000-0000-0000-000000000004')), '42501', 'no se reutiliza el id de otra operación');
select tests.throws(format($q$select public.sync_offline_op(%L, %L, %L)$q$, :'st', :'tok2', (select op from ops where k = 'open')), 'NO_SERIES', 'equipo sin serie');
select tests.throws(format($q$select public.sync_offline_op(%L, 'TokenFalso_abcdefghijklmnopqrstuvwxyz012345', %L)$q$, :'st',
  (select op from ops where k = 'open')), 'DEVICE', 'token falso');
select tests.throws(format($q$select public.sync_offline_op(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'pay') || jsonb_build_object('op_id', gen_random_uuid(), 'seller_id', 'a2800000-0000-0000-0000-00000000000a')),
  '42501', 'persona de otra tienda');
select tests.login('a2800000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.sync_offline_op(%L, %L, %L)$q$, :'st', :'tok', (select op from ops where k = 'open')), '42501', 'alguien de otra tienda no envía');
select tests.login('a1800000-0000-0000-0000-00000000000b');
select tests.throws($q$select private.offline_payment(null, null, null, null, null, null)$q$, '42501', 'las funciones internas no se llaman directo');
reset role;
drop table ops;
