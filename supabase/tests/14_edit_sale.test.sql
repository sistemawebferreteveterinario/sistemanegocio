-- =====================================================================
-- Editar venta: anula la original y registra la corregida en una sola
-- operación. Candados, anti duplicados, fecha y saldos.
-- =====================================================================
select set_config('tests.file', '14_edit_sale', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('e1000000-0000-0000-0000-00000000000a', 'admin.edita@test.local', '{"full_name":"Admin Edita"}'),
  ('e1000000-0000-0000-0000-00000000000b', 'vendedor.edita@test.local', '{"full_name":"Vendedor Edita"}');
select public.provision_store('Tienda Edita', 'e1000000-0000-0000-0000-00000000000a', 'Admin Edita') as st \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', 'e1000000-0000-0000-0000-00000000000b', :'seller_role', 'e1000000-0000-0000-0000-00000000000a') \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta edita', 'Banco') returning id as acc \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Edita', 5000) returning id as cust \gset

set role authenticated;
select tests.login('e1000000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10), '[]', 200, 6) as maiz \gset
select public.create_product(:'st', jsonb_build_object('name', 'Jeringa', 'base_unit_id', :'und', 'base_price', 8), '[]', 10, 4) as jer \gset
select id as pu_maiz from public.product_units where product_id = :'maiz' and is_base \gset
select id as pu_jer from public.product_units where product_id = :'jer' and is_base \gset
select public.open_cash_session(:'st', :'reg', 500) \gset
select (now() at time zone (select timezone from public.stores where id = :'st'))::date as today \gset

-- Venta original: 10 lb maíz (100) + 2 jeringas (16) = 116 en efectivo
select public.create_sale(:'st', gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_maiz', 'quantity', 10), jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 2)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 116))) ->> 'sale_id' as s1 \gset
select id as it_maiz from public.sale_items where sale_id = :'s1' and product_id = :'maiz' \gset
select created_at as s1_date from public.sales where id = :'s1' \gset

-- El maíz sube de precio después de la venta
reset role;
update public.product_units set price = 12 where id = :'pu_maiz';
set role authenticated;
select tests.login('e1000000-0000-0000-0000-00000000000a');

-- Candados básicos ---------------------------------------------------------
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), '', '[]')$q$, :'st', :'s1'), '23514', 'motivo obligatorio');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Prueba', '[]')$q$, :'st', :'s1'), '23514', 'sin productos: rechazado');
select tests.eq((select status from public.sales where id = :'s1'), 'completed', 'un error no deja la venta a medias');
select tests.throws(format($q$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'source_item_id', %L)), jsonb_build_array(jsonb_build_object('method','cash','amount',10)))$q$,
  :'st', :'pu_maiz', :'it_maiz'), '22023', 'una venta nueva no puede usar precios de otra venta');

-- Vendedor sin permiso
select tests.login('e1000000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Cambio', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)))$q$, :'st', :'s1', :'pu_jer'),
  '42501', 'sin permiso «Editar ventas»: rechazado');
select tests.login('e1000000-0000-0000-0000-00000000000a');

-- Edición: maíz 10 → 15 lb (conserva precio 10), quita jeringas, agrega 1 jeringa nueva
select gen_random_uuid() as op1 \gset
select public.edit_sale(:'st', :'s1', :'op1', 'Cliente llevó más maíz',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_maiz', 'quantity', 15, 'source_item_id', :'it_maiz'),
                    jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 1)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 158))) as r1 \gset
select (:'r1'::jsonb->>'sale_id') as s2 \gset
select tests.eq((:'r1'::jsonb->>'total')::numeric, 158::numeric, 'nuevo total 150 + 8 = 158');
select tests.eq((:'r1'::jsonb->>'previous_total')::numeric, 116::numeric, 'devuelve el total anterior');
select tests.eq((select unit_price from public.sale_items where sale_id = :'s2' and product_id = :'maiz'), 10::numeric(14,2), 'línea conservada mantiene su precio original');
select tests.eq((select unit_price from public.sale_items where sale_id = :'s2' and product_id = :'jer'), 8::numeric(14,2), 'línea nueva usa el precio actual');
select tests.eq((select status from public.sales where id = :'s1'), 'voided', 'la original queda anulada');
select tests.eq((select replaced_by_sale_id::text from public.sales where id = :'s1'), :'s2', 'la original apunta a la nueva');
select tests.eq((select replaces_sale_id::text from public.sales where id = :'s2'), :'s1', 'la nueva apunta a la original');
select tests.eq((select created_at from public.sales where id = :'s2'), :'s1_date'::timestamptz, 'conserva la fecha original');
select tests.ok((select sale_number from public.sales where id = :'s2') > (select sale_number from public.sales where id = :'s1'), 'número nuevo consecutivo');
select tests.eq((select quantity from public.inventory_balances where product_id = :'maiz'), 185::numeric(16,4), 'inventario maíz: 200 − 15');
select tests.eq((select quantity from public.inventory_balances where product_id = :'jer'), 9::numeric(16,4), 'inventario jeringas: 10 − 1');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 658::numeric, 'caja: 500 + 158 (la diferencia de 42 entra hoy)');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{totals,total}')::numeric, 158::numeric, 'reporte cuenta solo la versión vigente');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{totals,count}')::numeric, 1::numeric, 'una sola venta');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{voided,count}')::numeric, 0::numeric, 'la editada no cuenta como anulada');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{edited,count}')::numeric, 1::numeric, 'cuenta como editada');
select tests.ok(exists (select 1 from public.audit_logs where entity_id = :'s2' and action = 'sale.edit'
                         and details#>>'{before,total}' = '116.00' and reason = 'Cliente llevó más maíz'), 'bitácora con antes, después y motivo');

-- Anti duplicados ----------------------------------------------------------
select public.edit_sale(:'st', :'s1', :'op1', 'Cliente llevó más maíz',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_maiz', 'quantity', 15, 'source_item_id', :'it_maiz')),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 150))) as r1b \gset
select tests.eq((:'r1b'::jsonb->>'existing')::boolean, true, 'reintento con el mismo identificador: no duplica');
select tests.eq((:'r1b'::jsonb->>'sale_id'), :'s2', 'reintento devuelve la misma venta');
select tests.eq((select count(*) from public.sales where store_id = :'st')::int, 2, 'siguen siendo 2 documentos');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Otra vez', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',8)))$q$, :'st', :'s1', :'pu_jer'),
  'SALE_ALREADY_EDITED', 'la original ya no se puede editar otra vez');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Otra', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'source_item_id', %L)), jsonb_build_array(jsonb_build_object('method','cash','amount',10)))$q$,
  :'st', :'s2', :'pu_maiz', :'it_maiz'), '23514', 'no se pueden usar líneas de otra venta');

-- Fecha --------------------------------------------------------------------
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Fecha', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',8)), null, now() + interval '2 days')$q$, :'st', :'s2', :'pu_jer'),
  '23514', 'fecha futura: rechazada');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Fecha', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',8)), null, now() - interval '40 days')$q$, :'st', :'s2', :'pu_jer'),
  '23514', 'fecha de hace más de 30 días: rechazada');
select id as it2_maiz from public.sale_items where sale_id = :'s2' and product_id = :'maiz' \gset
select public.edit_sale(:'st', :'s2', gen_random_uuid(), 'Venta del martes registrada tarde',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_maiz', 'quantity', 15, 'source_item_id', :'it2_maiz')),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 150)), null, now() - interval '2 days') ->> 'sale_id' as s3 \gset
select tests.ok(abs(extract(epoch from (select created_at from public.sales where id = :'s3') - (now() - interval '2 days'))) < 5, 'fecha cambiada a hace 2 días');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{totals,total}')::numeric, 0::numeric, 'hoy ya no aparece');
select tests.eq((public.report_sales(:'st', (:'today'::date - 2), (:'today'::date - 2))#>>'{totals,total}')::numeric, 150::numeric, 'aparece en su día');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 650::numeric, 'caja: se devolvieron las 8 de la jeringa');
select tests.eq((select quantity from public.inventory_balances where product_id = :'jer'), 10::numeric(16,4), 'jeringa regresa al inventario');
select tests.ok((select (details->>'date_changed')::boolean from public.audit_logs where entity_id = :'s3' and action = 'sale.edit'), 'bitácora marca el cambio de fecha');

-- Vendedor con «Editar ventas» pero sin «Cambiar fecha»
reset role;
insert into public.role_permissions (store_id, role_id, permission_code) values (:'st', :'seller_role', 'sales.edit');
set role authenticated;
select tests.login('e1000000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Fecha', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',8)), null, now() - interval '1 day')$q$, :'st', :'s3', :'pu_jer'),
  '42501', 'cambiar la fecha pide su propio permiso');
select tests.login('e1000000-0000-0000-0000-00000000000a');
select tests.eq((select status from public.sales where id = :'s3'), 'completed', 'sigue vigente');

-- Crédito ------------------------------------------------------------------
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 5)), '[]', :'cust') ->> 'sale_id' as c1 \gset
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 40::numeric(14,2), 'cliente debe 40');
select id as itc from public.sale_items where sale_id = :'c1' \gset
-- Pasa a contado con 3 jeringas
select public.edit_sale(:'st', :'c1', gen_random_uuid(), 'Pagó de contado',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 3, 'source_item_id', :'itc')),
  jsonb_build_array(jsonb_build_object('method', 'transfer', 'amount', 24, 'bank_account_id', :'acc')), :'cust') ->> 'sale_id' as c2 \gset
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 0::numeric(14,2), 'deuda cancelada');
select tests.eq((select sale_type from public.sales where id = :'c2'), 'cash', 'la nueva es de contado');
select tests.eq((select coalesce(sum(amount), 0) from public.bank_movements where account_id = :'acc'), 24::numeric, 'banco recibe la transferencia');
-- Venta al crédito con abono: no se edita
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 2)), '[]', :'cust') ->> 'sale_id' as c3 \gset
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 5, 'cash') \gset
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Cambio', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), '[]', %L)$q$, :'st', :'c3', :'pu_jer', :'cust'),
  'SALE_HAS_PAYMENTS', 'crédito con abonos: no se edita');

-- Venta antigua ------------------------------------------------------------
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 1)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 8))) ->> 'sale_id' as old1 \gset
reset role;
set session_replication_role = replica;
update public.sales set created_at = now() - interval '31 days' where id = :'old1';
set session_replication_role = origin;
set role authenticated;
select tests.login('e1000000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Cambio', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 2)), jsonb_build_array(jsonb_build_object('method','cash','amount',16)))$q$, :'st', :'old1', :'pu_jer'),
  'SALE_TOO_OLD', 'ventas de más de 30 días: no se editan');

-- Anular sigue funcionando igual y deja «reemplazada por» vacío
select public.void_sale(:'st', :'s3', 'Devolución total');
select tests.eq((select replaced_by_sale_id from public.sales where id = :'s3'), null::uuid, 'anulación normal sin enlace');
select tests.throws(format($q$select public.edit_sale(%L, %L, gen_random_uuid(), 'Cambio', jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',8)))$q$, :'st', :'s3', :'pu_jer'),
  'SALE_VOIDED', 'una venta anulada no se edita');
reset role;
