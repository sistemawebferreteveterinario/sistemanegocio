-- =====================================================================
-- Anular una venta mixta (efectivo + tarjeta + crédito): todo se revierte
-- en una sola operación y los reportes dejan de contarla.
-- =====================================================================
select set_config('tests.file', '10_void_sale', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('c1000000-0000-0000-0000-00000000000a', 'admin.anula@test.local', '{"full_name":"Admin Anula"}');
select public.provision_store('Tienda Anula', 'c1000000-0000-0000-0000-00000000000a', 'Admin Anula') as st \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta anula', 'Banco') returning id as acc \gset

set role authenticated;
select tests.login('c1000000-0000-0000-0000-00000000000a');
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Anula', 5000) returning id as cust \gset
select public.create_product(:'st', jsonb_build_object('name', 'Sal mineral', 'base_unit_id', :'lb', 'base_price', 10), '[]', 200, 6) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
select public.open_cash_session(:'st', :'reg', 500) \gset
select (now() at time zone (select timezone from public.stores where id = :'st'))::date as today \gset

-- 50 lb × 10 = 500: 200 efectivo + 100 tarjeta + 200 al crédito
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 50)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 200), jsonb_build_object('method', 'card', 'amount', 100)), :'cust') as r \gset
select (:'r'::jsonb->>'sale_id') as sale \gset
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 150::numeric(16,4), 'venta descuenta 50 lb');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 700::numeric, 'caja con el efectivo de la venta');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 200::numeric(14,2), 'cliente debe 200');
select tests.eq((select sum(amount) from public.bank_movements where account_id = :'acc'), 100::numeric, 'banco recibe la tarjeta');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{totals,total}')::numeric, 500::numeric, 'reporte cuenta la venta');

select public.void_sale(:'st', :'sale', 'Devolución completa del cliente');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 200::numeric(16,4), 'inventario regresa');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 500::numeric, 'caja baja lo cobrado en efectivo');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 0::numeric(14,2), 'deuda del cliente cancelada');
select tests.eq((select sum(amount) from public.bank_movements where account_id = :'acc'), 0::numeric, 'banco revierte la tarjeta');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{totals,total}')::numeric, 0::numeric, 'reporte deja de contarla');
select tests.eq((public.report_sales(:'st', :'today', :'today')#>>'{voided,total}')::numeric, 500::numeric, 'aparece como monto anulado');
select tests.ok(exists (select 1 from public.audit_logs where entity_id = :'sale' and action = 'sale.void'), 'anulación en la auditoría');
reset role;
