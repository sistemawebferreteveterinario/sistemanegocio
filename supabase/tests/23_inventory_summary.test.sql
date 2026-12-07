-- Resumen del inventario: unidades, valor a precio de venta y costo (solo con permiso).
select set_config('tests.file', '23_inventory_summary', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2300000-0000-0000-0000-00000000000a', 'dueno.resumen@test.local', '{"full_name":"Dueño Resumen"}'),
  ('a2300000-0000-0000-0000-00000000000b', 'vende.resumen@test.local', '{"full_name":"Vendedor Resumen"}'),
  ('a2300000-0000-0000-0000-00000000000c', 'otra.resumen@test.local', '{"full_name":"Otra Tienda"}');
select public.provision_store('Tienda Resumen', 'a2300000-0000-0000-0000-00000000000a', 'Dueño Resumen') as st \gset
select public.provision_store('Tienda Ajena', 'a2300000-0000-0000-0000-00000000000c', 'Otra Tienda') as st2 \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', 'a2300000-0000-0000-0000-00000000000b', :'seller_role', 'a2300000-0000-0000-0000-00000000000a') \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset

set role authenticated;
select tests.login('a2300000-0000-0000-0000-00000000000a');
-- Maíz: 100 lb a C$ 10 (costo 7). Vacuna: 4 und a C$ 150 (costo 100). Sal: sin existencia.
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10, 'min_stock', 5), '[]', 100, 7);
select public.create_product(:'st', jsonb_build_object('name', 'Vacuna', 'base_unit_id', :'und', 'base_price', 150, 'min_stock', 5), '[]', 4, 100);
select public.create_product(:'st', jsonb_build_object('name', 'Sal', 'base_unit_id', :'lb', 'base_price', 3), '[]', 0, 0);

select public.inventory_summary(:'st') as adm \gset
select tests.eq((:'adm'::jsonb->>'products')::int, 3, 'productos con control de inventario');
select tests.eq((:'adm'::jsonb->>'in_stock')::int, 2, 'con existencia');
select tests.eq((:'adm'::jsonb->>'out')::int, 1, 'agotados');
select tests.eq((:'adm'::jsonb->>'low')::int, 2, 'bajo mínimo (vacuna y sal)');
select tests.eq((:'adm'::jsonb->>'units')::numeric, 104::numeric, 'unidades disponibles');
select tests.eq((:'adm'::jsonb->>'sale_value')::numeric, 1600::numeric, 'valor a precio de venta: 100×10 + 4×150');
select tests.eq((:'adm'::jsonb->>'cost_value')::numeric, 1100::numeric, 'costo total: 100×7 + 4×100');
select tests.ok((:'adm'::jsonb->>'cost_visible')::boolean, 'el dueño ve el costo');

-- Vendedor: ve cantidades y precio de venta, pero no el costo.
select tests.login('a2300000-0000-0000-0000-00000000000b');
select public.inventory_summary(:'st') as sel \gset
select tests.eq((:'sel'::jsonb->>'sale_value')::numeric, 1600::numeric, 'vendedor: valor a precio de venta');
select tests.ok((:'sel'::jsonb->'cost_value') = 'null'::jsonb, 'vendedor: sin costo');
select tests.ok(not (:'sel'::jsonb->>'cost_visible')::boolean, 'vendedor: cost_visible falso');

-- Otra tienda: no puede consultar.
select tests.login('a2300000-0000-0000-0000-00000000000c');
select tests.throws(format('select public.inventory_summary(%L)', :'st'), '42501', 'otra tienda: sin acceso');

reset role;
