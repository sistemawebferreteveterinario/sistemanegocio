-- Reporte de ventas «Por día»: Contado + Crédito = Total, y Contado + Abonos = Cobrado.
select set_config('tests.file', '25_report_day_paid', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2500000-0000-0000-0000-00000000000a', 'dueno.dia@test.local', '{"full_name":"Dueño Día"}');
select public.provision_store('Tienda Día', 'a2500000-0000-0000-0000-00000000000a', 'Dueño Día') as st \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select private.store_today(:'st') as today \gset

set role authenticated;
select tests.login('a2500000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10), '[]', 1000, 5) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Día', 5000) returning id as cust \gset
select public.open_cash_session(:'st', :'reg', 0, '');

-- Contado 30, crédito 50, mixta 20 (5 contado + 15 crédito), abono 40.
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 3)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 30)));
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5)), '[]', :'cust');
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 5)), :'cust');
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 40, 'cash');

select public.report_sales(:'st', :'today', :'today') as r \gset
select (:'r'::jsonb->'by_day'->0) as d \gset
select tests.eq(jsonb_array_length(:'r'::jsonb->'by_day'), 1, 'un solo día');
select tests.eq((:'d'::jsonb->>'paid')::numeric, 35::numeric, 'contado del día incluye el abono inicial de la mixta');
select tests.eq((:'d'::jsonb->>'credit')::numeric, 65::numeric, 'crédito del día');
select tests.eq((:'d'::jsonb->>'paid')::numeric + (:'d'::jsonb->>'credit')::numeric, (:'d'::jsonb->>'total')::numeric, 'contado + crédito = total');
select tests.eq((:'d'::jsonb->>'collections')::numeric, 40::numeric, 'abonos del día');
select tests.eq((:'d'::jsonb->>'paid')::numeric + (:'d'::jsonb->>'collections')::numeric,
  (:'r'::jsonb->'totals'->>'paid')::numeric + (:'r'::jsonb->'collections'->>'total')::numeric, 'contado + abonos = cobrado del periodo');

-- Un día con solo abonos también aparece.
reset role;
set session_replication_role = replica;
update public.customer_payments set created_at = created_at - interval '3 days' where store_id = :'st';
set session_replication_role = origin;
set role authenticated;
select tests.login('a2500000-0000-0000-0000-00000000000a');
select public.report_sales(:'st', (:'today'::date - 5), :'today') as r2 \gset
select tests.eq(jsonb_array_length(:'r2'::jsonb->'by_day'), 2, 'aparece el día que solo tuvo abonos');
select tests.eq(((:'r2'::jsonb->'by_day'->0)->>'collections')::numeric, 40::numeric, 'abono en su día');
select tests.eq(((:'r2'::jsonb->'by_day'->0)->>'count')::numeric, 0::numeric, 'ese día no tuvo ventas');
reset role;
