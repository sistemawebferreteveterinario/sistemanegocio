-- =====================================================================
-- Ganancia cobrada: el crédito suma a la ganancia conforme se abona.
-- Producto: costo 15, precio 18 por libra → margen 1/6 de cada córdoba.
-- =====================================================================
select set_config('tests.file', '12_cash_profit', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('c9000000-0000-0000-0000-0000000000aa', 'admin.ganancia@test.local', '{"full_name":"Admin Ganancia"}');
select public.provision_store('Tienda G', 'c9000000-0000-0000-0000-0000000000aa', 'Admin Ganancia') as st \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select private.store_today(:'st') as today \gset

set role authenticated;
select tests.login('c9000000-0000-0000-0000-0000000000aa');
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado G', 'base_unit_id', :'lb', 'base_price', 18), '[]', 200, 15) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente G', 5000) returning id as cust \gset
select public.open_cash_session(:'st', :'reg', 100) \gset

-- Contado 10 lb = 180 (ganancia 30)
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 10)), '[{"method":"cash","amount":180}]') \gset
-- Crédito 20 lb = 360 (ganancia 60, nada cobrado)
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 20)), '[]', :'cust') \gset
-- 10 lb = 180: paga 90 al vender y 90 queda al crédito (ganancia 30: 15 cobrados, 15 pendientes)
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 10)), '[{"method":"cash","amount":90}]', :'cust') \gset

select public.report_sales(:'st', :'today', :'today') as r1 \gset
select tests.eq((:'r1'::jsonb#>>'{totals,profit_sales}')::numeric, 120::numeric, 'ganancia de lo vendido: 30 + 60 + 30');
select tests.eq((:'r1'::jsonb#>>'{totals,profit}')::numeric, 45::numeric, 'ganancia cobrada: solo contado 30 + 15 de la parte pagada');
select tests.eq((:'r1'::jsonb#>>'{totals,profit_pending}')::numeric, 75::numeric, 'ganancia por cobrar: 60 + 15');
select tests.eq((:'r1'::jsonb#>>'{totals,profit_from_payments}')::numeric, 0::numeric, 'sin abonos todavía');
select tests.eq((:'r1'::jsonb#>>'{by_day,0,profit}')::numeric, 45::numeric, 'el día muestra la ganancia cobrada');
select tests.eq((public.dashboard_summary(:'st')->>'profit_today')::numeric, 45::numeric, 'panel: ganancia de hoy cobrada');
select tests.eq((public.dashboard_summary(:'st')->>'profit_month_estimate')::numeric, 45::numeric, 'panel: ganancia del mes cobrada');

-- Abono de 180 → suma 30 (180 / 6)
select (public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 180, 'cash')->>'payment_id') as pay \gset
select public.report_sales(:'st', :'today', :'today') as r2 \gset
select tests.eq((:'r2'::jsonb#>>'{totals,profit}')::numeric, 75::numeric, 'el abono suma su parte de ganancia: 45 + 30');
select tests.eq((:'r2'::jsonb#>>'{totals,profit_from_payments}')::numeric, 30::numeric, 'ganancia que vino de abonos');
select tests.eq((:'r2'::jsonb#>>'{totals,profit_pending}')::numeric, 45::numeric, 'por cobrar baja a 45');
select tests.eq((:'r2'::jsonb#>>'{totals,profit_sales}')::numeric, 120::numeric, 'la ganancia de lo vendido no cambia');
select tests.eq((:'r2'::jsonb#>>'{totals,total}')::numeric, 720::numeric, 'el total vendido no cambia con abonos');
select tests.eq((public.dashboard_summary(:'st')->>'profit_today')::numeric, 75::numeric, 'panel: hoy sube con el abono');

-- Abono anulado → ya no cuenta
select public.void_customer_payment(:'st', :'pay', 'Abono mal registrado');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{totals,profit}')::numeric, 45::numeric, 'abono anulado deja de sumar');

-- Pagar todo: cobrado = vendido
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 450, 'cash') \gset
select public.report_sales(:'st', :'today', :'today') as r3 \gset
select tests.eq((:'r3'::jsonb#>>'{totals,profit}')::numeric, 120::numeric, 'todo cobrado: ganancia cobrada = ganancia de lo vendido');
select tests.eq((:'r3'::jsonb#>>'{totals,profit_pending}')::numeric, 0::numeric, 'nada por cobrar');

-- Abonos de ventas de otro mes suman en el día del abono (se simula moviendo las ventas atrás)
reset role;
set session_replication_role = replica;  -- solo en la prueba: saltar el bloqueo de edición de ventas
update public.sales set created_at = created_at - interval '40 days' where store_id = :'st';
set session_replication_role = origin;
set role authenticated;
select tests.login('c9000000-0000-0000-0000-0000000000aa');
select public.report_sales(:'st', :'today', :'today') as r4 \gset
select tests.eq((:'r4'::jsonb#>>'{totals,count}')::int, 0, 'hoy no hubo ventas');
select tests.eq((:'r4'::jsonb#>>'{totals,profit}')::numeric, 75::numeric, 'pero sí ganancia por abonos de hoy (90 + 360 cobrados hoy → 75)');
select tests.eq(jsonb_array_length(:'r4'::jsonb->'by_day'), 1, 'el día de los abonos aparece en el detalle');
reset role;
