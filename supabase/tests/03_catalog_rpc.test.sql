-- =====================================================================
-- Fase 2 · Catálogo e inventario: create_product, adjust_inventory,
-- kardex, listado de productos, unidades y categorías vía API.
-- =====================================================================
select set_config('tests.file', '03_catalog_rpc', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('e0000000-0000-0000-0000-00000000000a', 'admin.c@test.local', '{"full_name":"Admin C"}'),
  ('e0000000-0000-0000-0000-00000000000b', 'vendedor.c@test.local', '{"full_name":"Vendedor C"}'),
  ('f0000000-0000-0000-0000-00000000000a', 'admin.d@test.local', '{"full_name":"Admin D"}');
select public.provision_store('Tienda C', 'e0000000-0000-0000-0000-00000000000a', 'Admin C') as st \gset
select public.provision_store('Tienda D', 'f0000000-0000-0000-0000-00000000000a', 'Admin D') as st_d \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', 'e0000000-0000-0000-0000-00000000000b', :'seller_role', 'e0000000-0000-0000-0000-00000000000a') \gset
select id as lb   from public.units where store_id = :'st' and code = 'lb' \gset
select id as qq   from public.units where store_id = :'st' and code = 'qq' \gset
select id as hlb  from public.units where store_id = :'st' and code = 'media_lb' \gset
select id as saco from public.units where store_id = :'st' and code = 'saco' \gset
select id as und  from public.units where store_id = :'st' and code = 'und' \gset
select id as lb_d from public.units where store_id = :'st_d' and code = 'lb' \gset
select id as cat  from public.categories where store_id = :'st' order by sort_order limit 1 \gset

-- ---------------------------------------------------------------------
-- Administrador
-- ---------------------------------------------------------------------
set role authenticated;
select tests.login('e0000000-0000-0000-0000-00000000000a');

select public.create_product(:'st',
  jsonb_build_object('name', 'Concentrado Engorde', 'base_unit_id', :'lb', 'base_price', 18, 'min_stock', 200, 'category_id', :'cat'),
  jsonb_build_array(
    jsonb_build_object('unit_id', :'hlb', 'name', 'Media libra', 'price', 10),
    jsonb_build_object('unit_id', :'qq', 'name', 'Quintal', 'price', 1650),
    jsonb_build_object('unit_id', :'saco', 'name', 'Saco 50 lb', 'factor', 50, 'price', 850)),
  1000, 15.5, '11111111-1111-1111-1111-111111111111') as p1 \gset

select tests.eq((select sku from public.products where id = :'p1'), 'P00001', 'SKU automático consecutivo');
select tests.eq((select count(*) from public.product_units where product_id = :'p1'), 4::bigint, 'presentación base + 3 presentaciones');
select tests.eq((select factor from public.product_units where product_id = :'p1' and name = 'Quintal'), 100.000000::numeric(16,6), 'factor del quintal tomado de la equivalencia (100)');
select tests.eq((select factor from public.product_units where product_id = :'p1' and name = 'Media libra'), 0.500000::numeric(16,6), 'factor de media libra tomado de la equivalencia (0.5)');
select tests.eq((select allows_fraction from public.product_units where product_id = :'p1' and is_base), true, 'la libra admite fracción por defecto (según la unidad)');
select tests.eq((select quantity from public.v_product_list where id = :'p1'), 1000.0000::numeric(16,4), 'existencia inicial 1,000 lb');
select tests.eq((select avg_cost from public.v_product_list where id = :'p1'), 15.500000::numeric(16,6), 'costo promedio inicial visible para el admin');
select tests.eq((select base_price from public.v_product_list where id = :'p1'), 18.00::numeric(14,2), 'precio base en el listado');
select tests.eq((select presentations_count from public.v_product_list where id = :'p1'), 4::bigint, 'conteo de presentaciones');
select tests.eq((select category_name is not null from public.v_product_list where id = :'p1'), true, 'listado incluye la categoría');

-- Idempotencia
select tests.eq(public.create_product(:'st', jsonb_build_object('name', 'Duplicado', 'base_unit_id', :'lb', 'base_price', 1),
                 '[]'::jsonb, null, null, '11111111-1111-1111-1111-111111111111'), :'p1'::uuid, 'create_product idempotente por client_op_id');
select tests.eq((select count(*) from public.products where store_id = :'st'), 1::bigint, 'no se duplicó el producto');

-- Validaciones
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Sin factor', 'base_unit_id', %L, 'base_price', 5), jsonb_build_array(jsonb_build_object('unit_id', %L, 'name', 'Saco', 'price', 100)))$$, :'st', :'lb', :'saco'),
  '23514', 'saco sin factor rechazado (no tiene equivalencia global)');
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Quintal mal', 'base_unit_id', %L, 'base_price', 5), jsonb_build_array(jsonb_build_object('unit_id', %L, 'name', 'Quintal', 'factor', 90, 'price', 100)))$$, :'st', :'lb', :'qq'),
  '23514', 'quintal con factor distinto a la equivalencia rechazado');
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Unidad ajena', 'base_unit_id', %L, 'base_price', 5))$$, :'st', :'lb_d'),
  '23514', 'no se puede usar una unidad de otra tienda');
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Sin precio', 'base_unit_id', %L))$$, :'st', :'lb'),
  '23514', 'precio base obligatorio');
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Frac', 'base_unit_id', %L, 'base_price', 5), '[]', 2.5)$$, :'st', :'und'),
  '23514', 'existencia inicial fraccionada rechazada en unidad entera');
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Duplicado SKU', 'sku', 'P00001', 'base_unit_id', %L, 'base_price', 5))$$, :'st', :'lb'),
  '23505', 'SKU repetido rechazado');
select tests.eq((select count(*) from public.products where store_id = :'st'), 1::bigint, 'las altas fallidas no dejaron residuos');

-- Ajustes ---------------------------------------------------------------
select id as pu_qq from public.product_units where product_id = :'p1' and name = 'Quintal' \gset
select id as pu_saco from public.product_units where product_id = :'p1' and name = 'Saco 50 lb' \gset

-- Entrada de 2 quintales a C$1,700 c/u → 200 lb a 17/lb
select public.adjust_inventory(:'st', :'p1', 'in', 2, 'Donación de proveedor', :'pu_qq', 1700, '22222222-2222-2222-2222-222222222222') as m1 \gset
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 1200.0000::numeric(16,4), 'entrada de 2 quintales = +200 lb');
reset role;  -- la columna de costo solo es legible como postgres o vía get_inventory_movements
select tests.eq((select unit_cost from public.inventory_movements where id = :'m1'), 17.000000::numeric(16,6), 'costo convertido a unidad base (1700/100)');
set role authenticated;
select tests.eq((select avg_cost from public.product_costs where product_id = :'p1'), round((1000*15.5 + 200*17)/1200.0, 6)::numeric(16,6), 'costo promedio ponderado recalculado');
select tests.eq(public.adjust_inventory(:'st', :'p1', 'in', 2, 'Donación de proveedor', :'pu_qq', 1700, '22222222-2222-2222-2222-222222222222'), :'m1'::bigint, 'ajuste idempotente por client_op_id');
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 1200.0000::numeric(16,4), 'el reintento no duplicó la entrada');

-- Salida de 1 saco (50 lb)
select public.adjust_inventory(:'st', :'p1', 'out', 1, 'Producto dañado', :'pu_saco') as m2 \gset
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 1150.0000::numeric(16,4), 'salida de 1 saco = −50 lb');
select tests.eq((select movement_type from public.inventory_movements where id = :'m2'), 'adjustment_out', 'tipo adjustment_out');
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'out', 20, 'Merma', %L)$$, :'st', :'p1', :'pu_qq'), 'INSUFFICIENT_STOCK', 'salida mayor que la existencia rechazada');
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'in', 1, 'x')$$, :'st', :'p1'), '23514', 'motivo obligatorio (mín. 3 caracteres)');
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'in', 0, 'Cero')$$, :'st', :'p1'), '23514', 'cantidad cero rechazada');
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'out', 1, 'Con costo', null, 5)$$, :'st', :'p1'), '23514', 'costo solo en entradas');
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'in', 1.5, 'Fracción', %L)$$, :'st', :'p1', :'pu_saco'), '23514', 'saco no admite fracción');

-- Conteo físico: 1,130.5 lb
select public.adjust_inventory(:'st', :'p1', 'set', 1130.5, 'Inventario mensual') as m3 \gset
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 1130.5000::numeric(16,4), 'conteo físico fija la existencia');
select tests.eq((select quantity from public.inventory_movements where id = :'m3'), -19.5000::numeric(16,4), 'el conteo registra solo la diferencia');
select tests.eq((select reason from public.inventory_movements where id = :'m3'), 'Conteo físico: Inventario mensual', 'motivo del conteo');
select tests.eq(public.adjust_inventory(:'st', :'p1', 'set', 1130.5, 'Sin cambios'), null::bigint, 'conteo igual a la existencia no genera movimiento');
select tests.eq((select count(*) from public.audit_logs where store_id = :'st' and action = 'inventory.adjust'), 3::bigint, 'cada ajuste queda en auditoría');

-- Kardex
select tests.eq((public.get_inventory_movements(:'st', :'p1')->>'total')::int, 4, 'kardex: 4 movimientos (inicial + 3 ajustes)');
select tests.eq((public.get_inventory_movements(:'st', :'p1')->'rows'->0->>'balance_after')::numeric, 1130.5::numeric, 'kardex ordenado del más reciente al más antiguo');
select tests.eq((public.get_inventory_movements(:'st', :'p1', 'adjustment_in')->>'total')::int, 1, 'kardex filtra por tipo');
select tests.ok((public.get_inventory_movements(:'st', :'p1')->'rows'->0->>'unit_cost') is not null, 'admin ve costos en el kardex');
select tests.eq((public.get_inventory_movements(:'st', :'p1')->'rows'->0->>'created_by_name'), 'Admin C', 'kardex muestra el usuario');

-- Unidades y categorías mediante la API (escritura directa con RLS)
select tests.lives(format($$insert into public.units (store_id, code, name, symbol, allows_fraction, ref_unit_id, ref_factor) values (%L, 'arroba', 'Arroba', '@', true, %L, 25)$$, :'st', :'lb'), 'admin crea unidad arroba = 25 lb');
select tests.eq(public.unit_conversion_factor((select id from public.units where store_id = :'st' and code = 'arroba'), :'qq'), 0.250000::numeric, '1 arroba = 0.25 quintal');
-- La política de UPDATE excluye unidades del sistema: la actualización afecta 0 filas.
update public.units set name = 'Libra X' where id = :'lb';
select tests.eq((select name from public.units where id = :'lb'), 'Libra', 'unidad del sistema no cambia (RLS)');
select tests.lives(format($$insert into public.categories (store_id, parent_id, name) values (%L, %L, 'Subcategoría prueba')$$, :'st', :'cat'), 'admin crea subcategoría');

-- Aislamiento entre tiendas
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'in', 1, 'Intruso')$$, :'st_d', :'p1'), '42501', 'admin C no ajusta en la tienda D');
select tests.throws(format($$select public.get_inventory_movements(%L)$$, :'st_d'), '42501', 'admin C no ve el kardex de la tienda D');
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'in', 1, 'Producto ajeno')$$, :'st', 'aaaaaaaa-0000-0000-0000-000000000000'), 'P0002', 'producto inexistente');

-- Acceso directo a costos del kardex bloqueado
select tests.throws('select unit_cost from public.inventory_movements limit 1', '42501', 'columna de costo del kardex no legible directamente');
select tests.lives('select id, quantity from public.inventory_movements limit 1', 'columnas no sensibles del kardex legibles');
select tests.throws(format($$insert into public.inventory_movements (store_id, product_id, movement_type, quantity, reason) values (%L, %L, 'adjustment_in', 5, 'directo')$$, :'st', :'p1'), '42501', 'no se insertan movimientos directamente');

-- ---------------------------------------------------------------------
-- Vendedor (products.view, sin products.manage / inventory.* / view_cost)
-- ---------------------------------------------------------------------
select tests.login('e0000000-0000-0000-0000-00000000000b');
select tests.eq((select count(*) from public.v_product_list), 1::bigint, 'vendedor ve el catálogo');
select tests.eq((select avg_cost from public.v_product_list where id = :'p1'), null::numeric, 'vendedor NO ve el costo promedio');
select tests.eq((select quantity from public.v_product_list where id = :'p1'), 1130.5000::numeric(16,4), 'vendedor ve la existencia');
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Vend', 'base_unit_id', %L, 'base_price', 5))$$, :'st', :'lb'), '42501', 'vendedor no crea productos');
select tests.throws(format($$select public.adjust_inventory(%L, %L, 'in', 1, 'Vendedor')$$, :'st', :'p1'), '42501', 'vendedor no ajusta inventario');
select tests.throws(format($$select public.get_inventory_movements(%L)$$, :'st'), '42501', 'vendedor no ve el kardex');
update public.product_units set price = 1 where product_id = :'p1';
select tests.eq((select price from public.product_units where product_id = :'p1' and is_base), 18.00::numeric(14,2), 'vendedor no cambia precios (RLS)');
select tests.throws(format($$insert into public.units (store_id, code, name, symbol) values (%L, 'zz', 'ZZ', 'zz')$$, :'st'), '42501', 'vendedor no crea unidades');

-- Admin de otra tienda no ve el catálogo
select tests.login('f0000000-0000-0000-0000-00000000000a');
select tests.eq((select count(*) from public.v_product_list where store_id = :'st'), 0::bigint, 'admin D no ve productos de la tienda C');
reset role;
