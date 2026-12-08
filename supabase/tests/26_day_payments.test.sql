-- Contado y abonos por separado: panel por día, abonos en Ventas, lista de abonos
-- en el reporte, e inventario de vuelta al anular (contado y crédito).
select set_config('tests.file', '26_day_payments', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2610000-0000-0000-0000-00000000000a', 'dueno.abonos@test.local', '{"full_name":"Dueño Abonos"}');
select public.provision_store('Tienda Abonos', 'a2610000-0000-0000-0000-00000000000a', 'Dueño Abonos') as st \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select private.store_today(:'st') as today \gset

set role authenticated;
select tests.login('a2610000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10), '[]', 100, 5) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Abonos', 5000) returning id as cust \gset
select public.open_cash_session(:'st', :'reg', 0, '');

-- Contado 30 · crédito 50 · mixta 20 (5 + 15) · abono 40 en efectivo.
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 3)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 30))) ->> 'sale_id' as cash_sale \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5)), '[]', :'cust') ->> 'sale_id' as credit_sale \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 5)), :'cust');
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 40, 'cash') ->> 'payment_id' as pay \gset

-- Panel del día (sin fecha = hoy).
select public.dashboard_summary(:'st') as d \gset
select tests.eq((:'d'::jsonb->>'date')::date, :'today'::date, 'panel: hoy por defecto');
select tests.eq((:'d'::jsonb->>'is_today')::boolean, true, 'panel: marca que es hoy');
select tests.eq((:'d'::jsonb->>'sales_today_cash')::numeric, 35::numeric, 'panel: contado 30 + 5');
select tests.eq((:'d'::jsonb->>'payments_today')::numeric, 40::numeric, 'panel: abonos 40');
select tests.eq((:'d'::jsonb->>'payments_today_count')::int, 1, 'panel: un abono');
select tests.eq((:'d'::jsonb->>'sales_today_credit')::numeric, 65::numeric, 'panel: crédito aparte');
select tests.eq((:'d'::jsonb->>'sales_today_credit_count')::int, 2, 'panel: dos ventas con crédito');

-- Panel de otro día: sin movimientos.
select public.dashboard_summary(:'st', :'today'::date - 1) as y \gset
select tests.eq((:'y'::jsonb->>'is_today')::boolean, false, 'panel: ayer no es hoy');
select tests.eq((:'y'::jsonb->>'sales_today_cash')::numeric + (:'y'::jsonb->>'payments_today')::numeric, 0::numeric, 'panel: ayer sin cobros');
select tests.throws(format('select public.dashboard_summary(%L, %L)', :'st', (:'today'::date + 1)), '22023', 'panel: no acepta fechas futuras');

-- Ventas: total de abonos del periodo.
select public.sales_totals(:'st', :'today', :'today') as t \gset
select tests.eq((:'t'::jsonb->'payments'->>'total')::numeric, 40::numeric, 'ventas: abonos del periodo');
select tests.eq((:'t'::jsonb->'payments'->>'cash')::numeric, 40::numeric, 'ventas: abonos en efectivo');
select tests.eq((:'t'::jsonb->'payments'->>'count')::int, 1, 'ventas: un abono');

-- Reporte: lista de abonos con cliente y monto.
select public.report_sales(:'st', :'today', :'today') as r \gset
select tests.eq(jsonb_array_length(:'r'::jsonb->'collections_list'), 1, 'reporte: un abono en la lista');
select tests.eq((:'r'::jsonb->'collections_list'->0->>'customer'), 'Cliente Abonos', 'reporte: nombre del cliente');
select tests.eq((:'r'::jsonb->'collections_list'->0->>'amount')::numeric, 40::numeric, 'reporte: monto del abono');

-- Inventario al anular: de contado regresa de una vez.
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 90::numeric(16,4), 'inventario después de vender 10 lb');
select public.void_sale(:'st', :'cash_sale', 'Error de cobro');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 93::numeric(16,4), 'anular contado: regresan 3 lb');

-- Al crédito con abonos: primero se anula el abono, luego la venta; el producto regresa.
select tests.throws(format('select public.void_sale(%L, %L, %L)', :'st', :'credit_sale', 'Devolución'), 'P0001', 'crédito con abonos: pide anular abonos antes');
select public.void_customer_payment(:'st', :'pay', 'Devolución');
select public.void_sale(:'st', :'credit_sale', 'Devolución');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 98::numeric(16,4), 'anular crédito: regresan 5 lb');
select public.dashboard_summary(:'st') as d2 \gset
select tests.eq((:'d2'::jsonb->>'payments_today')::numeric, 0::numeric, 'abono anulado ya no suma');
reset role;
