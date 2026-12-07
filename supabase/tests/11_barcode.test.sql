-- =====================================================================
-- Código de barras único entre productos y presentaciones de una tienda.
-- =====================================================================
select set_config('tests.file', '11_barcode', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('bc100000-0000-0000-0000-0000000000aa', 'admin.bc@test.local', '{"full_name":"Admin BC"}'),
  ('bc200000-0000-0000-0000-0000000000aa', 'admin.bd@test.local', '{"full_name":"Admin BD"}');
select public.provision_store('Tienda BC', 'bc100000-0000-0000-0000-0000000000aa', 'Admin BC') as st \gset
select public.provision_store('Tienda BD', 'bc200000-0000-0000-0000-0000000000aa', 'Admin BD') as st2 \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as und2 from public.units where store_id = :'st2' and code = 'und' \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as saco from public.units where store_id = :'st' and code = 'saco' \gset

set role authenticated;
select tests.login('bc100000-0000-0000-0000-0000000000aa');

select public.create_product(:'st', jsonb_build_object('name', 'Shampoo perro', 'base_unit_id', :'und', 'base_price', 120, 'barcode', '7501234567890')) as pa \gset
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado', 'base_unit_id', :'lb', 'base_price', 18),
  jsonb_build_array(jsonb_build_object('unit_id', :'saco', 'name', 'Saco 50 lb', 'factor', 50, 'price', 850, 'barcode', '7409999000011'))) as pb \gset

-- Producto con el código de una presentación de otro producto
select tests.throws(format($$select public.create_product(%L, jsonb_build_object('name', 'Otro', 'base_unit_id', %L, 'base_price', 5, 'barcode', '7409999000011'))$$, :'st', :'und'),
  '23505', 'producto con código ya usado por una presentación rechazado');
-- Presentación con el código de otro producto
select tests.throws(format($$update public.product_units set barcode = '7501234567890' where product_id = %L and is_base$$, :'pb'),
  '23505', 'presentación con código ya usado por un producto rechazada');
-- Mensaje claro con el nombre del dueño del código
do $$
begin
  update public.products set barcode = '7409999000011' where name = 'Shampoo perro';
  perform tests.ok(false, 'mensaje de código repetido');
exception when unique_violation then
  perform tests.ok(sqlerrm like '%ya está asignado a la presentación «Saco 50 lb» de «Concentrado»%', 'mensaje indica a qué producto pertenece el código', sqlerrm);
end $$;
-- Mismo producto sin cambiar el código: se puede editar
select tests.lives(format($$update public.products set name = 'Shampoo perro 500 ml', barcode = '7501234567890' where id = %L$$, :'pa'), 'editar sin cambiar el código funciona');
-- Quitar y reasignar
select tests.lives(format($$update public.products set barcode = null where id = %L$$, :'pa'), 'quitar código');
select tests.lives(format($$update public.product_units set barcode = '7501234567890' where product_id = %L and is_base$$, :'pb'), 'código liberado se puede usar en otra presentación');

-- Otra tienda puede usar el mismo código
select tests.login('bc200000-0000-0000-0000-0000000000aa');
select tests.lives(format($$select public.create_product(%L, jsonb_build_object('name', 'Shampoo', 'base_unit_id', %L, 'base_price', 100, 'barcode', '7409999000011'))$$, :'st2', :'und2'),
  'el mismo código en otra tienda es válido');
reset role;
