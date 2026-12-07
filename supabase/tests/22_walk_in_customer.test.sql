-- Cliente ocasional: nombre en el ticket sin registrar cliente (en línea, sin internet y al editar).
select set_config('tests.file', '22_walk_in_customer', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2200000-0000-0000-0000-00000000000a', 'dueno.ocasional@test.local', '{"full_name":"Dueño Ocasional"}');
select public.provision_store('Tienda Ocasional', 'a2200000-0000-0000-0000-00000000000a', 'Dueño Ocasional') as st \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select 'TokenOcasional_abcdefghijklmnopqrstuvwxyz01' as tok \gset
select public.svc_register_device('a2200000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok', 'sha256'), 'hex'), 'Caja 1') ->> 'device_id' as dev \gset

set role authenticated;
select tests.login('a2200000-0000-0000-0000-00000000000a');
select public.configure_pos_device(:'st', :'dev', 'Caja 1', :'reg', 'F1');
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10), '[]', 100, 5) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Fijo', 500) returning id as cust \gset
select public.open_cash_session(:'st', :'reg', 0, '');
select (select count(*) from public.customers where store_id = :'st') as n_cust \gset

-- En línea: solo el nombre, sin teléfono.
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 20)), p_customer_label => '  Don   Pedro  ') ->> 'sale_id' as s1 \gset
select tests.eq((select customer_label from public.sales where id = :'s1'), 'Don Pedro', 'el nombre queda en la venta (limpio)');
select tests.ok((select customer_id is null from public.sales where id = :'s1'), 'sin cliente registrado');
select tests.eq((select count(*) from public.customers where store_id = :'st'), :'n_cust'::bigint, 'no se crea un cliente');

select tests.throws(format($q$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',10)), p_customer_label => 'J')$q$, :'st', :'pu'),
  '23514', 'nombre de 1 letra: rechazado');
select tests.throws(format($q$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), '[]', %L, p_customer_label => 'Otro nombre')$q$, :'st', :'pu', :'cust'),
  '22023', 'cliente registrado y nombre ocasional a la vez: rechazado');
-- Al crédito exige cliente registrado (el nombre solo no alcanza).
select tests.throws(format($q$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), '[]', p_customer_label => 'Fiado')$q$, :'st', :'pu'),
  null, 'al crédito con solo un nombre: rechazado');

-- Una venta normal no hereda el nombre de la anterior (misma conexión).
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 10))) ->> 'sale_id' as s2 \gset
select tests.ok((select customer_label is null from public.sales where id = :'s2'), 'venta sin nombre: consumidor final');

-- Editar conserva el nombre.
select public.edit_sale(:'st', :'s1', gen_random_uuid(), 'Llevó una libra más',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 3)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 30))) ->> 'sale_id' as s3 \gset
select tests.eq((select customer_label from public.sales where id = :'s3'), 'Don Pedro', 'al editar se conserva el nombre');

-- Sin internet: el nombre viaja con la venta.
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'sale', 'op_id', 'c2200000-0000-0000-0000-000000000001',
  'seller_id', 'a2200000-0000-0000-0000-00000000000a', 'occurred_at', (now() - interval '10 minutes')::text, 'invoice_code', 'F1-000001',
  'customer_label', 'Doña Rosa', 'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1, 'unit_price', 10)),
  'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 10)), 'cash_received', 10)) as r1 \gset
select tests.eq(:'r1'::jsonb->>'status', 'applied', 'venta sin internet con nombre: aplicada');
select tests.eq((select customer_label from public.sales where id = (:'r1'::jsonb->>'sale_id')::uuid), 'Doña Rosa', 'sin internet: nombre guardado');
-- Un nombre demasiado largo desde el equipo se recorta (no se rechaza la venta).
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'sale', 'op_id', 'c2200000-0000-0000-0000-000000000002',
  'seller_id', 'a2200000-0000-0000-0000-00000000000a', 'occurred_at', (now() - interval '9 minutes')::text, 'invoice_code', 'F1-000002',
  'customer_label', repeat('a', 120), 'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1, 'unit_price', 10)),
  'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 10)), 'cash_received', 10)) as r2 \gset
select tests.eq((select length(customer_label) from public.sales where id = (:'r2'::jsonb->>'sale_id')::uuid), 80, 'nombre largo recortado a 80');
-- Con cliente registrado, el nombre ocasional se ignora.
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'sale', 'op_id', 'c2200000-0000-0000-0000-000000000003',
  'seller_id', 'a2200000-0000-0000-0000-00000000000a', 'occurred_at', (now() - interval '8 minutes')::text, 'invoice_code', 'F1-000003',
  'customer_id', :'cust', 'customer_label', 'Ignorado', 'items', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1, 'unit_price', 10)),
  'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 10)), 'cash_received', 10)) as r3 \gset
select tests.ok((select customer_label is null and customer_id is not null from public.sales where id = (:'r3'::jsonb->>'sale_id')::uuid), 'con cliente registrado no se guarda nombre ocasional');
reset role;

-- La venta es inalterable: el nombre no se cambia después.
select tests.throws(format($q$update public.sales set customer_label = 'x' where id = %L$q$, :'s2'), null, 'no se puede cambiar después');
