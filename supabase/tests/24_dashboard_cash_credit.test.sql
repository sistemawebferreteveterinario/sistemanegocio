-- Panel principal: contado y crédito por separado; los abonos suman a lo cobrado.
select set_config('tests.file', '24_dashboard_cash_credit', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2400000-0000-0000-0000-00000000000a', 'dueno.panel@test.local', '{"full_name":"Dueño Panel"}');
select public.provision_store('Tienda Panel', 'a2400000-0000-0000-0000-00000000000a', 'Dueño Panel') as st \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

set role authenticated;
select tests.login('a2400000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10), '[]', 1000, 5) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Crédito', 5000) returning id as cust \gset
select public.open_cash_session(:'st', :'reg', 0, '');

-- Contado: 30. Crédito: 50 (de 50). Mixta: 20 total, 5 contado + 15 crédito.
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 3)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 30)));
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5)), '[]', :'cust');
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 5)), :'cust');

select public.dashboard_summary(:'st') as d1 \gset
select tests.eq((:'d1'::jsonb->>'sales_today_total')::numeric, 100::numeric, 'total vendido hoy (se mantiene)');
select tests.eq((:'d1'::jsonb->>'sales_today_cash')::numeric, 35::numeric, 'contado del día: 30 + 5');
select tests.eq((:'d1'::jsonb->>'sales_today_credit')::numeric, 65::numeric, 'crédito del día: 50 + 15, aparte');
select tests.eq((:'d1'::jsonb->>'payments_today')::numeric, 0::numeric, 'sin abonos todavía');

-- El cliente abona 40: suma a lo cobrado del día, no a las ventas.
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 40, 'cash') ->> 'payment_id' as pay \gset
select public.dashboard_summary(:'st') as d2 \gset
select tests.eq((:'d2'::jsonb->>'payments_today')::numeric, 40::numeric, 'abono del día');
select tests.eq((:'d2'::jsonb->>'sales_today_cash')::numeric, 35::numeric, 'el abono no cambia el contado de ventas');
select tests.eq((:'d2'::jsonb->>'sales_month_cash')::numeric, 35::numeric, 'contado del mes');
select tests.eq((:'d2'::jsonb->>'sales_month_credit')::numeric, 65::numeric, 'crédito del mes');
select tests.eq((:'d2'::jsonb->>'payments_month')::numeric, 40::numeric, 'abonos del mes');

-- Abono anulado: deja de sumar.
select public.void_customer_payment(:'st', (select id from public.customer_payments where store_id = :'st' limit 1), 'Se registró por error');
select public.dashboard_summary(:'st') as d3 \gset
select tests.eq((:'d3'::jsonb->>'payments_today')::numeric, 0::numeric, 'abono anulado no suma');

reset role;
