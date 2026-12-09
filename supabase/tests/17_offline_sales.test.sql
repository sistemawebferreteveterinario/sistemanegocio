-- =====================================================================
-- Ventas sin internet (Fases 3 y 4): el equipo vende con su serie y, al
-- volver el internet, envía cada venta con sync_offline_sale.
-- =====================================================================
select set_config('tests.file', '17_offline_sales', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a1700000-0000-0000-0000-00000000000a', 'dueno.sync@test.local', '{"full_name":"Dueño Sync"}'),
  ('a1700000-0000-0000-0000-00000000000b', 'perfil-sb@pin.invalid', '{"full_name":"Cajera Sync"}'),
  ('a1700000-0000-0000-0000-00000000000c', 'perfil-sc@pin.invalid', '{"full_name":"Sin Caja"}'),
  ('a2700000-0000-0000-0000-00000000000a', 'ajeno.sync@test.local', '{"full_name":"Ajeno Sync"}');
select public.provision_store('Tienda Sync', 'a1700000-0000-0000-0000-00000000000a', 'Dueño Sync') as st \gset
select public.provision_store('Tienda Ajena Sync', 'a2700000-0000-0000-0000-00000000000a', 'Ajeno Sync') as st2 \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select public.svc_create_pin_member(:'st', 'a1700000-0000-0000-0000-00000000000b', 'a1700000-0000-0000-0000-00000000000a',
  'Cajera Sync', '2580', false, array['sales.create','cash.operate']) as cajera \gset
select public.svc_create_pin_member(:'st', 'a1700000-0000-0000-0000-00000000000c', 'a1700000-0000-0000-0000-00000000000a',
  'Sin Caja', '1593', false, array['sales.create']) as sincaja \gset

select 'TokenSyncUno_abcdefghijklmnopqrstuvwxyz0123' as tok, 'TokenSyncDos_abcdefghijklmnopqrstuvwxyz0123' as tok2 \gset
select public.svc_register_device('a1700000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok', 'sha256'), 'hex'), 'Caja 1') ->> 'device_id' as dev \gset
select public.svc_register_device('a1700000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok2', 'sha256'), 'hex'), 'Sin serie') ->> 'device_id' as dev2 \gset

set role authenticated;
select tests.login('a1700000-0000-0000-0000-00000000000a');
select public.configure_pos_device(:'st', :'dev', 'Caja 1', :'reg', 'F1');
insert into public.customers (store_id, full_name, credit_limit, credit_days) values (:'st', 'Cliente Sync', 100, 30) returning id as cust \gset
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado Sync', 'base_unit_id', :'lb', 'base_price', 18), '[]', 10, 12) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
select public.create_product(:'st', jsonb_build_object('name', 'Sal mineral Sync', 'base_unit_id', :'lb', 'base_price', 10), '[]', 100, 6) as prod2 \gset
select id as pu2 from public.product_units where product_id = :'prod2' and is_base \gset

-- La cajera abrió su caja con internet; luego se fue el internet.
reset role;
insert into public.cash_open_permits (store_id, user_id, work_date) values (:'st', 'a1700000-0000-0000-0000-00000000000b', private.store_today(:'st'));
set role authenticated;
select tests.login('a1700000-0000-0000-0000-00000000000b');
select public.open_cash_session(:'st', :'reg', 100) as sess \gset
select tests.ok((public.device_snapshot(:'st', :'tok')->'open_sessions') @> jsonb_build_array(jsonb_build_object('id', :'sess')),
  'la descarga trae las cajas abiertas');

-- Operación base (el equipo la arma igual)
create temporary table ops (k text primary key, op jsonb);
grant all on ops to authenticated;
insert into ops values ('base', jsonb_build_object(
  'op_id', 'b1700000-0000-0000-0000-000000000001', 'seller_id', 'a1700000-0000-0000-0000-00000000000b',
  'occurred_at', (now() - interval '2 hours')::text, 'invoice_code', 'F1-000001',
  'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2, 'discount_amount', 0, 'unit_price', 18)),
  'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 36)), 'cash_received', 50,
  'cash_session_id', :'sess'));

-- 1) Venta de contado sin internet ------------------------------------------------
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')) as r1 \gset
select tests.eq(:'r1'::jsonb->>'status', 'applied', 'venta sin diferencias: aplicada');
select tests.eq(:'r1'::jsonb->>'invoice_code', 'F1-000001', 'conserva el número del equipo');
select (:'r1'::jsonb->>'sale_id') as s1 \gset
reset role;
select tests.eq((select created_by::text from public.sales where id = :'s1'), 'a1700000-0000-0000-0000-00000000000b', 'queda a nombre de quien vendió');
select tests.ok((select abs(extract(epoch from created_at - (now() - interval '2 hours'))) < 5 from public.sales where id = :'s1'), 'con la hora en que se vendió');
select tests.eq((select offline_device_id::text from public.sales where id = :'s1'), :'dev', 'marcada como venta del equipo');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 8::numeric, 'descuenta existencia');
select tests.eq((select amount from public.cash_movements where reference_id = :'s1'), 36::numeric, 'el efectivo entra a la caja abierta');
select tests.eq((select session_id::text from public.cash_movements where reference_id = :'s1'), :'sess', 'en la caja de la cajera');
select tests.eq((select change_amount from public.sales where id = :'s1'), 14::numeric, 'vuelto correcto');
select tests.ok(exists (select 1 from public.audit_logs where action = 'sale.offline' and entity_id = :'s1'), 'queda en la auditoría como venta sin internet');
set role authenticated;
select tests.login('a1700000-0000-0000-0000-00000000000b');

-- 2) Reenvío: no se duplica
select tests.eq((public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base'))->>'sale_id'), :'s1', 'reenviar devuelve la misma venta');
select tests.eq((select count(*) from public.sales where store_id = :'st')::int, 1, 'sin ventas duplicadas');

-- 3) Precio distinto: vale el que se cobró, y se marca
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F1-000002',
       'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1, 'unit_price', 15)),
       'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 15)), 'cash_received', 15)) as r3 \gset
select tests.eq(:'r3'::jsonb->>'status', 'review', 'precio distinto: queda para revisión');
select tests.ok((:'r3'::jsonb->'issues') @> '[{"code":"PRICE_CHANGED","device_price":15,"current_price":18}]', 'indica precio del equipo y actual');
select tests.eq((select total from public.sales where id = (:'r3'::jsonb->>'sale_id')::uuid), 15::numeric, 'la venta queda por lo que se cobró');

-- 4) Existencia negativa: se registra (la mercadería ya salió) y se marca
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F1-000003',
       'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 20, 'unit_price', 18)),
       'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 360)), 'cash_received', 360)) as r4 \gset
select tests.eq(:'r4'::jsonb->>'status', 'review', 'sin existencia suficiente: queda para revisión');
select tests.ok((:'r4'::jsonb->'issues') @> '[{"code":"NEGATIVE_STOCK"}]', 'marca existencia negativa');
reset role;
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), -13::numeric, 'la existencia queda negativa para corregir');
set role authenticated;
select tests.login('a1700000-0000-0000-0000-00000000000b');
-- En línea sigue prohibido vender sin existencia.
select tests.throws(format($q$select public.create_sale(%L, gen_random_uuid(), %L, %L)$q$, :'st',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1)), jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 18))),
  'INSUFFICIENT_STOCK', 'en línea no se vende sin existencia');

-- 5) Crédito: sin permiso y sobre el límite, se registra la deuda y se marca
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F1-000004', 'customer_id', :'cust',
       'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 10, 'unit_price', 18)),
       'payments', '[]'::jsonb, 'cash_received', null)) as r5 \gset
select tests.eq(:'r5'::jsonb->>'status', 'review', 'crédito fuera de regla: para revisión');
select tests.ok((:'r5'::jsonb->'issues') @> '[{"code":"CREDIT_NOT_ALLOWED"},{"code":"CREDIT_LIMIT","limit":100,"credit":180}]', 'indica permiso y límite');
reset role;
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 180::numeric, 'la deuda del cliente queda registrada');
select tests.eq((select due_date from public.sales where id = (:'r5'::jsonb->>'sale_id')::uuid),
  ((now() - interval '2 hours') at time zone 'America/Managua')::date + 30, 'vence contando desde el día de la venta');
set role authenticated;
select tests.login('a1700000-0000-0000-0000-00000000000b');

-- 6) Número repetido (equipo reinstalado): toma el siguiente libre
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base') || jsonb_build_object('op_id', gen_random_uuid())) as r6 \gset
select tests.eq(:'r6'::jsonb->>'invoice_code', 'F1-000005', 'número repetido: siguiente de la serie');
select tests.ok((:'r6'::jsonb->'issues') @> '[{"code":"RENUMBERED","device_invoice":"F1-000001"}]', 'y avisa el cambio de número');

-- 7) Datos que no se pueden registrar: se guardan como rechazados (no se pierden)
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', 'b1700000-0000-0000-0000-000000000007', 'invoice_code', 'F1-000006',
       'items', jsonb_build_array(jsonb_build_object('product_unit_id', gen_random_uuid(), 'quantity', 1, 'unit_price', 5)))) as r7 \gset
select tests.eq(:'r7'::jsonb->>'status', 'rejected', 'producto inexistente: rechazada');
select tests.ok(:'r7'::jsonb->>'error' like '%producto no disponible%', 'con el motivo');
select tests.eq((public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', 'b1700000-0000-0000-0000-000000000007'))->>'status'), 'rejected', 'reenviar no la vuelve a intentar');

-- 8) Caja: sin caja abierta, la venta entra y se marca (el efectivo no se suma a ninguna caja)
reset role;
insert into public.cash_registers (store_id, name) values (:'st', 'Caja 2') returning id as reg_c \gset
update public.store_members set cash_register_id = :'reg_c' where store_id = :'st' and user_id = 'a1700000-0000-0000-0000-00000000000c';
set role authenticated;
select tests.login('a1700000-0000-0000-0000-00000000000b');
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F1-000007', 'seller_id', 'a1700000-0000-0000-0000-00000000000c',
       'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1, 'unit_price', 18)),
       'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 18)), 'cash_received', 18)) as r8 \gset
select tests.ok((:'r8'::jsonb->'issues') @> '[{"code":"NO_CASH_SESSION","cash":18}]', 'sin caja abierta: se marca');
reset role;
select tests.eq((select count(*) from public.cash_movements where reference_id = (:'r8'::jsonb->>'sale_id')::uuid)::int, 0, 'y no se inventa un movimiento de caja');
set role authenticated;

-- 9) Reloj adelantado: se usa la hora del servidor
select tests.login('a1700000-0000-0000-0000-00000000000b');
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F1-000008', 'occurred_at', (now() + interval '3 days')::text,
       'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1, 'unit_price', 18)),
       'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 18)), 'cash_received', 18)) as r9 \gset
select tests.ok((:'r9'::jsonb->'issues') @> '[{"code":"CLOCK_AHEAD"}]', 'reloj adelantado: se marca');
reset role;
select tests.ok((select created_at <= now() from public.sales where id = (:'r9'::jsonb->>'sale_id')::uuid), 'y la venta no queda en el futuro');
set role authenticated;

-- 10) Ya había llegado en línea (se cortó el internet al cobrar): no se duplica
select tests.login('a1700000-0000-0000-0000-00000000000b');
select public.create_sale(:'st', 'b1700000-0000-0000-0000-000000000010', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu2', 'quantity', 1)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 10))) ->> 'invoice_code' as online_code \gset
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', 'b1700000-0000-0000-0000-000000000010', 'invoice_code', 'F1-000009')) as r10 \gset
select tests.ok((:'r10'::jsonb->'issues') @> jsonb_build_array(jsonb_build_object('code', 'ALREADY_ONLINE', 'invoice', :'online_code')), 'venta que ya llegó en línea: se avisa');
select tests.eq((select count(*) from public.sales where client_op_id = 'b1700000-0000-0000-0000-000000000010')::int, 1, 'sin duplicar');

-- 11) Otra persona envía lo pendiente: queda a nombre de quien vendió
select tests.login('a1700000-0000-0000-0000-00000000000a');
select public.sync_offline_sale(:'st', :'tok', (select op from ops where k = 'base')
  || jsonb_build_object('op_id', 'b1700000-0000-0000-0000-000000000011', 'invoice_code', 'F1-000010',
       'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu2', 'quantity', 1, 'unit_price', 10)),
       'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 10)), 'cash_received', 10)) as r11 \gset
select tests.eq(:'r11'::jsonb->>'status', 'applied', 'el dueño envía la venta de la cajera');
select tests.eq((select created_by::text from public.sales where id = (:'r11'::jsonb->>'sale_id')::uuid), 'a1700000-0000-0000-0000-00000000000b', 'la venta sigue siendo de la cajera');
select tests.eq((select synced_by::text from public.offline_ops where id = 'b1700000-0000-0000-0000-000000000011'), 'a1700000-0000-0000-0000-00000000000a', 'y se anota quién la envió');

-- 12) Candados
select tests.throws(format($q$select public.sync_offline_sale(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'base') || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F2-000001')), '22023', 'otra serie: no se acepta');
select tests.throws(format($q$select public.sync_offline_sale(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'base') || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F1-1')), '22023', 'número mal formado');
select tests.throws(format($q$select public.sync_offline_sale(%L, %L, %L)$q$, :'st', :'tok2',
  (select op from ops where k = 'base') || jsonb_build_object('op_id', gen_random_uuid())), 'NO_SERIES', 'equipo sin serie no envía ventas');
select tests.throws(format($q$select public.sync_offline_sale(%L, 'TokenFalso_abcdefghijklmnopqrstuvwxyz012345', %L)$q$, :'st',
  (select op from ops where k = 'base')), 'DEVICE', 'token falso');
select tests.throws(format($q$select public.sync_offline_sale(%L, %L, %L)$q$, :'st', :'tok',
  (select op from ops where k = 'base') || jsonb_build_object('op_id', gen_random_uuid(), 'invoice_code', 'F1-000020', 'seller_id', 'a2700000-0000-0000-0000-00000000000a')),
  '42501', 'vendedor de otra tienda');
select tests.throws(format($q$select public.sync_offline_sale(%L, %L, '{"op_id":"x"}')$q$, :'st', :'tok'), '22023', 'operación mal formada');
select tests.login('a2700000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.sync_offline_sale(%L, %L, %L)$q$, :'st', :'tok', (select op from ops where k = 'base')), '42501', 'alguien de otra tienda no envía');
select tests.throws(format($q$select public.sync_offline_sale(%L, %L, %L)$q$, :'st2', :'tok', (select op from ops where k = 'base')), 'DEVICE', 'el equipo no sirve en otra tienda');

-- 13) Quién ve lo que llegó de los equipos
select tests.login('a1700000-0000-0000-0000-00000000000b');
select tests.eq((select count(*) from public.offline_ops)::int, 0, 'la cajera no ve el registro de envíos');
select tests.login('a1700000-0000-0000-0000-00000000000a');
select tests.ok((select count(*) from public.offline_ops where store_id = :'st') >= 9, 'el administrador sí');
select tests.eq((select count(*) from public.offline_ops where status = 'rejected')::int, 1, 'incluye las rechazadas');
select tests.throws($q$update public.offline_ops set status = 'applied'$q$, '42501', 'nadie lo modifica directamente');
reset role;
drop table ops;
