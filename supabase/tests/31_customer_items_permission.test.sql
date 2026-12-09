-- =====================================================================
-- Permiso «Ver los productos que llevaron los clientes» (customers.view_items)
-- =====================================================================
select set_config('tests.file', '31_customer_items_permission', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('fa000000-0000-0000-0000-00000000000a', 'dueno.items@test.local', '{"full_name":"Dueño Items"}'),
  ('fa000000-0000-0000-0000-00000000000b', 'vende-b@items.invalid', '{"full_name":"Vende B"}'),
  ('fa000000-0000-0000-0000-00000000000c', 'vende-c@items.invalid', '{"full_name":"Vende C"}'),
  ('fa100000-0000-0000-0000-00000000000a', 'ajeno.items@test.local', '{"full_name":"Ajeno"}');
select public.provision_store('Tienda Items', 'fa000000-0000-0000-0000-00000000000a', 'Dueño Items') as st \gset
select public.provision_store('Tienda Ajena Items', 'fa100000-0000-0000-0000-00000000000a', 'Ajeno') as st2 \gset
select public.svc_create_pin_member(:'st', 'fa000000-0000-0000-0000-00000000000b', 'fa000000-0000-0000-0000-00000000000a',
  'Vende B', '2581', false, array['sales.create','customers.view','credit.sell']) as mb \gset
select public.svc_create_pin_member(:'st', 'fa000000-0000-0000-0000-00000000000c', 'fa000000-0000-0000-0000-00000000000a',
  'Vende C', '2582', false, array['sales.create','customers.view','credit.sell','customers.view_items']) as mc \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

select tests.ok(exists (select 1 from public.permissions where code = 'customers.view_items'), 'existe el permiso customers.view_items');
select tests.ok(exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
  where r.store_id = :'st' and r.code = 'admin' and rp.permission_code = 'customers.view_items'), 'el rol administrador lo tiene');

set role authenticated;
select tests.login('fa000000-0000-0000-0000-00000000000a');
insert into public.customers (store_id, full_name, credit_limit, credit_days) values (:'st', 'Donald Prueba', 5000, 30) returning id as cust \gset
select public.create_product(:'st', jsonb_build_object('name', 'Matagusanos', 'base_unit_id', :'und', 'base_price', 450), '[]', 10, 200) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
select public.open_cash_session(:'st', :'reg', 0) \gset
-- Venta al crédito hecha por el dueño
select (public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1)), '[]', :'cust')->>'sale_id') as s_owner \gset
select tests.eq(jsonb_array_length(public.customer_sales_items(:'st', :'cust')->'lines'), 1, 'dueño: ve los productos');
select tests.ok(not (public.customer_sales_items(:'st', :'cust')->'lines'->0 ? 'unit_cost'), 'no devuelve costos');

-- Vendedor B (sin el permiso) no ve la venta del dueño, ni por tabla ni por la función
select tests.login('fa000000-0000-0000-0000-00000000000b');
select tests.eq(jsonb_array_length(public.customer_sales_items(:'st', :'cust')->'sales'), 0, 'sin permiso: no ve facturas de otros');
select tests.eq(jsonb_array_length(public.customer_sales_items(:'st', :'cust', array[:'s_owner']::uuid[])->'lines'), 0, 'sin permiso: tampoco pidiéndola por número');
select tests.eq((select count(*)::int from public.sales where id = :'s_owner'), 0, 'sin permiso: la tabla de ventas no la muestra');

-- Vendedor C (con el permiso) ve los productos del cliente, pero no el resto de ventas del negocio
select tests.login('fa000000-0000-0000-0000-00000000000c');
select tests.eq(jsonb_array_length(public.customer_sales_items(:'st', :'cust', null, true)->'lines'), 1, 'con permiso: ve lo que llevó al crédito');
select tests.eq((public.customer_sales_items(:'st', :'cust', array[:'s_owner']::uuid[])->'sales'->0->>'invoice_code') is not null, true, 'con permiso: ve el número de factura');
select tests.eq((select count(*)::int from public.sales where id = :'s_owner'), 0, 'con permiso: la lista general de ventas sigue sin mostrarla');

-- Otra tienda: nada
select tests.login('fa100000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.customer_sales_items(%L, %L)$q$, :'st', :'cust'), '42501', 'otra tienda: sin permiso');
select tests.throws(format($q$select public.customer_sales_items(%L, %L)$q$, :'st2', :'cust'), 'P0002', 'otra tienda: el cliente no es suyo');
reset role;
