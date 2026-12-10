-- Eliminar producto / presentación y cambiar la unidad base desde «Editar».
select set_config('tests.file', '38_product_delete_base_unit', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a3810000-0000-0000-0000-00000000000a', 'dueno.elimina@test.local', '{"full_name":"Dueño Elimina"}'),
  ('a3810000-0000-0000-0000-00000000000b', 'vende.elimina@test.local', '{"full_name":"Vende Elimina"}'),
  ('a3810000-0000-0000-0000-00000000000c', 'otro.elimina@test.local', '{"full_name":"Otro Elimina"}');
select public.provision_store('Tienda Elimina', 'a3810000-0000-0000-0000-00000000000a', 'Dueño Elimina') as st \gset
select public.provision_store('Tienda Otra Elim', 'a3810000-0000-0000-0000-00000000000c', 'Otro Elimina') as st2 \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as media from public.units where store_id = :'st' and code = 'media_lb' \gset
select id as qq from public.units where store_id = :'st' and code = 'qq' \gset
select id as saco from public.units where store_id = :'st' and code = 'saco' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
insert into public.store_members (store_id, user_id, role_id) values (:'st', 'a3810000-0000-0000-0000-00000000000b', :'seller_role');

set role authenticated;
select tests.login('a3810000-0000-0000-0000-00000000000a');
-- Como el caso del cliente: «LIBRA» creada con unidad entera y una segunda presentación.
select public.create_product(:'st', jsonb_build_object('name', 'Alambre de amarre', 'base_unit_id', :'und', 'base_price', 45),
  jsonb_build_array(jsonb_build_object('unit_id', :'saco', 'name', 'Rollo', 'factor', 50, 'price', 2000, 'barcode', '7400001')), 10, 30) as p1 \gset
select id as pu_base from public.product_units where product_id = :'p1' and is_base \gset
select id as pu_rollo from public.product_units where product_id = :'p1' and not is_base \gset
select public.open_cash_session(:'st', :'reg', 0, '');
select public.create_sale(:'st', gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_base', 'quantity', 2)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 90))) ->> 'sale_id' as sale \gset

-- Antes: el cambio directo sigue bloqueado.
select tests.throws(format('update public.products set base_unit_id = %L where id = %L', :'lb', :'p1'), '23514', 'cambio directo de unidad base: bloqueado');

-- El vendedor no puede.
select tests.login('a3810000-0000-0000-0000-00000000000b');
select tests.throws(format('select public.change_product_base_unit(%L, %L, %L, true)', :'st', :'p1', :'lb'), '42501', 'vendedor: no cambia unidad');
select tests.throws(format('select public.delete_product_unit(%L, %L)', :'st', :'pu_rollo'), '42501', 'vendedor: no elimina presentación');
select tests.throws(format('select public.delete_product(%L, %L)', :'st', :'p1'), '42501', 'vendedor: no elimina producto');
-- Otra tienda tampoco.
select tests.login('a3810000-0000-0000-0000-00000000000c');
select tests.throws(format('select public.delete_product(%L, %L)', :'st2', :'p1'), 'P0002', 'otra tienda: no lo encuentra');
select tests.throws(format('select public.change_product_base_unit(%L, %L, %L, true)', :'st2', :'p1', :'lb'), 'P0002', 'otra tienda: no cambia');

select tests.login('a3810000-0000-0000-0000-00000000000a');
-- Decimales en una unidad que no los admite.
-- Decimales sin cambiar de unidad (la unidad «Unidad» es entera, el producto decide).
select public.change_product_base_unit(:'st', :'p1', :'und', true);
select tests.eq((select allows_fraction from public.product_units where id = :'pu_base'), true, 'und con decimales: permitido');
select tests.eq((select name from public.product_units where id = :'pu_base'), 'Unidad', 'mismo nombre si no cambia la unidad');
select public.create_sale(:'st', gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_base', 'quantity', 0.5)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 22.5))) ->> 'sale_id' as sale0 \gset
select tests.eq((select quantity from public.v_product_list where id = :'p1'), 7.5::numeric, 'vende 0.5 und: quedan 7.5');
select tests.throws(format('select public.change_product_base_unit(%L, %L, %L, true)', :'st', :'p1', 'a3810000-0000-0000-0000-00000000000a'), '23514', 'unidad inexistente');

-- Cambio a libra con decimales: la existencia no cambia.
select public.change_product_base_unit(:'st', :'p1', :'lb', true);
select tests.eq((select base_unit_id from public.products where id = :'p1'), :'lb'::uuid, 'unidad base: libra');
select tests.eq((select unit_id from public.product_units where id = :'pu_base'), :'lb'::uuid, 'presentación base: libra');
select tests.eq((select name from public.product_units where id = :'pu_base'), 'Libra', 'nombre de la presentación base: Libra');
select tests.eq((select allows_fraction from public.product_units where id = :'pu_base'), true, 'permite decimales');
select tests.eq((select quantity from public.v_product_list where id = :'p1'), 7.5::numeric, 'existencia igual: 7.5');
select tests.ok(exists (select 1 from public.audit_logs where entity_id = :'p1' and action = 'product.base_unit_change'), 'bitácora: cambio de unidad');

-- Ya se vende por media libra.
select public.create_sale(:'st', gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_base', 'quantity', 1.5)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 67.5))) ->> 'sale_id' as sale2 \gset
select tests.eq((select quantity from public.v_product_list where id = :'p1'), 6::numeric, 'vende 1.5 lb: quedan 6');

-- Quitar decimales en la misma unidad.
select public.change_product_base_unit(:'st', :'p1', :'lb', false);
select tests.eq((select allows_fraction from public.product_units where id = :'pu_base'), false, 'decimales quitados');
select public.change_product_base_unit(:'st', :'p1', :'lb', true);

-- Presentación con equivalencia fija que no cuadraría.
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10),
  jsonb_build_array(jsonb_build_object('unit_id', :'qq', 'name', 'Quintal', 'factor', 100, 'price', 900))) as p2 \gset
select tests.throws(format('select public.change_product_base_unit(%L, %L, %L, false)', :'st', :'p2', :'media'), '23514', 'quintal no cuadra con media libra');

-- Eliminar presentación.
select tests.throws(format('select public.delete_product_unit(%L, %L)', :'st', :'pu_base'), '23514', 'la base no se elimina');
select tests.throws(format('update public.product_units set deleted_at = now(), active = false where id = %L', :'pu_rollo'), '42501', 'borrar a mano: bloqueado');
select public.delete_product_unit(:'st', :'pu_rollo');
select tests.ok((select deleted_at is not null and not active and barcode is null from public.product_units where id = :'pu_rollo'), 'presentación eliminada');
select tests.eq((select presentations_count from public.v_product_list where id = :'p1'), 1::bigint, 'queda 1 presentación');
select tests.throws(format('update public.product_units set active = true where id = %L', :'pu_rollo'), '23514', 'eliminada: no se reactiva');
select tests.throws(format('select public.delete_product_unit(%L, %L)', :'st', :'pu_rollo'), 'P0002', 'no se elimina dos veces');
-- Se puede crear otra con el mismo nombre y código.
insert into public.product_units (store_id, product_id, unit_id, name, factor, price, barcode)
values (:'st', :'p1', :'saco', 'Rollo', 50, 2100, '7400001');
select tests.ok(exists (select 1 from public.audit_logs where entity_id = :'pu_rollo' and action = 'product_unit.delete'), 'bitácora: presentación eliminada');

-- Eliminar producto: la existencia queda en 0 en el kardex.
select public.delete_product(:'st', :'p1', 'Duplicado');
reset role;
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 0::numeric, 'existencia en 0');
select tests.ok(exists (select 1 from public.inventory_movements where product_id = :'p1' and reason like '%Producto eliminado'), 'kardex: ajuste por eliminación', (select string_agg(movement_type||' '||quantity||' '||coalesce(reason,'-'), '; ') from public.inventory_movements where product_id = :'p1'));
select tests.ok((select deleted_at is not null and not active and barcode is null from public.products where id = :'p1'), 'producto eliminado');
select tests.eq((select count(*) from public.product_units where product_id = :'p1' and deleted_at is null), 0::bigint, 'presentaciones eliminadas');
select tests.eq((select count(*) from public.sale_items where sale_id in (:'sale', :'sale0', :'sale2')), 3::bigint, 'ventas viejas intactas');
select tests.eq((select reason from public.audit_logs where entity_id = :'p1' and action = 'product.delete'), 'Duplicado', 'bitácora: producto eliminado con motivo');
set role authenticated;
select tests.login('a3810000-0000-0000-0000-00000000000a');
select tests.eq((select count(*) from public.v_product_list where id = :'p1'), 0::bigint, 'no aparece en el listado');
select tests.throws(format('update public.products set active = true where id = %L', :'p1'), '23514', 'eliminado: no se reactiva');
select tests.throws(format('select public.delete_product(%L, %L)', :'st', :'p1'), 'P0002', 'no se elimina dos veces');
select tests.throws(format('select public.change_product_base_unit(%L, %L, %L, true)', :'st', :'p1', :'lb'), 'P0002', 'eliminado: no cambia unidad');
-- No se vende.
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 45)))$$, :'st', :'pu_base'), null, 'eliminado: no se vende');
reset role;
set role authenticated;
select tests.login('a3810000-0000-0000-0000-00000000000a');
select tests.eq((select base_allows_fraction from public.v_product_list where id = :'p2'), true, 'listado: indica decimales de la base');
reset role;
