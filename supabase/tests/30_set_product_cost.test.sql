-- =====================================================================
-- Cambiar a mano el costo de un producto («Lo compró a»)
-- =====================================================================
select set_config('tests.file', '30_set_product_cost', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('e3000000-0000-0000-0000-00000000000a', 'admin.cost@test.local', '{"full_name":"Admin Costo"}'),
  ('e3000000-0000-0000-0000-00000000000b', 'vend.cost@test.local', '{"full_name":"Vendedor Costo"}'),
  ('e3100000-0000-0000-0000-00000000000a', 'ajeno.cost@test.local', '{"full_name":"Ajeno Costo"}');
select public.provision_store('Tienda Costo', 'e3000000-0000-0000-0000-00000000000a', 'Admin Costo') as st \gset
select public.provision_store('Tienda Ajena Costo', 'e3100000-0000-0000-0000-00000000000a', 'Ajeno Costo') as st2 \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', 'e3000000-0000-0000-0000-00000000000b', :'seller_role', 'e3000000-0000-0000-0000-00000000000a') \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset

set role authenticated;
select tests.login('e3000000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Producto Costo', 'base_unit_id', :'lb', 'base_price', 20),
  '[]'::jsonb, 100, 12, 'aaaa3000-0000-0000-0000-000000000001') as p \gset
select tests.eq((select avg_cost from public.v_product_list where id = :'p'), 12.000000::numeric(16,6), 'costo inicial 12');

-- Sigue cerrado el cambio directo
select tests.throws(format('update public.product_costs set avg_cost = 1 where product_id = %L', :'p'), '42501', 'no se cambia el costo por la tabla');

-- El administrador lo corrige
select tests.eq(public.set_product_cost(:'st', :'p', 14.5, 'Precio nuevo del proveedor'), 14.500000::numeric, 'devuelve el costo nuevo');
select tests.eq((select avg_cost from public.v_product_list where id = :'p'), 14.500000::numeric(16,6), 'el listado muestra el costo nuevo');
select tests.ok(exists (select 1 from public.audit_logs where store_id = :'st' and action = 'product.cost'
  and details->>'after' = '14.500000' and reason = 'Precio nuevo del proveedor'), 'queda en la auditoría con motivo');
select tests.throws(format('select public.set_product_cost(%L, %L, -1)', :'st', :'p'), '23514', 'costo negativo rechazado');
select tests.throws(format('select public.set_product_cost(%L, %L, null)', :'st', :'p'), '23514', 'costo vacío rechazado');
select tests.throws(format('select public.set_product_cost(%L, gen_random_uuid(), 5)', :'st'), 'P0002', 'producto inexistente');

-- Después de corregirlo, una entrada con costo promedia desde el costo nuevo
select public.adjust_inventory(:'st', :'p', 'in', 100, 'Compra', null, 16.5, 'aaaa3000-0000-0000-0000-000000000002');
select tests.eq((select avg_cost from public.v_product_list where id = :'p'), 15.500000::numeric(16,6), 'promedio (100×14.5 + 100×16.5)/200 = 15.5');

-- Sin permiso de costos / editar productos
select tests.login('e3000000-0000-0000-0000-00000000000b');
select tests.throws(format('select public.set_product_cost(%L, %L, 1)', :'st', :'p'), '42501', 'vendedor: no cambia el costo');

-- Otra tienda
select tests.login('e3100000-0000-0000-0000-00000000000a');
select tests.throws(format('select public.set_product_cost(%L, %L, 1)', :'st2', :'p'), 'P0002', 'otra tienda: producto no encontrado');
select tests.throws(format('select public.set_product_cost(%L, %L, 1)', :'st', :'p'), '42501', 'otra tienda: sin permiso');

reset role;
