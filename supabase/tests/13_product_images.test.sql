-- =====================================================================
-- Imágenes de productos: límite del bucket y ruta dentro de la carpeta del producto.
-- =====================================================================
select set_config('tests.file', '13_product_images', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('da000000-0000-0000-0000-0000000000aa', 'admin.img@test.local', '{"full_name":"Admin Img"}');
select public.provision_store('Tienda Img', 'da000000-0000-0000-0000-0000000000aa', 'Admin Img') as st \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset

select tests.eq((select file_size_limit from storage.buckets where id = 'product-images'), 512000::bigint, 'bucket de imágenes: máximo 500 KB por archivo');
select tests.ok((select not public from storage.buckets where id = 'product-images'), 'bucket de imágenes privado');

set role authenticated;
select tests.login('da000000-0000-0000-0000-0000000000aa');
select public.create_product(:'st', jsonb_build_object('name', 'Producto con foto', 'base_unit_id', :'und', 'base_price', 10)) as p1 \gset
select public.create_product(:'st', jsonb_build_object('name', 'Otro producto', 'base_unit_id', :'und', 'base_price', 10)) as p2 \gset

select tests.lives(format($$update public.products set image_path = %L where id = %L$$, :'st' || '/' || :'p1' || '/a.webp', :'p1'), 'ruta dentro de la carpeta del producto');
select tests.throws(format($$update public.products set image_path = %L where id = %L$$, :'st' || '/' || :'p2' || '/a.webp', :'p1'), '23514', 'no puede apuntar a la carpeta de otro producto');
select tests.throws(format($$update public.products set image_path = %L where id = %L$$, '00000000-0000-0000-0000-000000000000/' || :'p1' || '/a.webp', :'p1'), '23514', 'no puede apuntar a otra tienda');
select tests.lives(format($$update public.products set image_path = null where id = %L$$, :'p1'), 'quitar la imagen');
reset role;
