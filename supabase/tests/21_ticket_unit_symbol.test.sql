-- Unidad de medida abreviada en el ticket: cada línea guarda el símbolo (lb, saco, L…).
select set_config('tests.file', '21_ticket_unit_symbol', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2100000-0000-0000-0000-00000000000a', 'dueno.unid@test.local', '{"full_name":"Dueño Unidad"}');
select public.provision_store('Tienda Unidad', 'a2100000-0000-0000-0000-00000000000a', 'Dueño Unidad') as st \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as saco from public.units where store_id = :'st' and code = 'saco' \gset
select id as lt from public.units where store_id = :'st' and code = 'l' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

set role authenticated;
select tests.login('a2100000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado', 'base_unit_id', :'lb', 'base_price', 18),
  jsonb_build_array(jsonb_build_object('unit_id', :'saco', 'name', 'Saco 100 lb', 'factor', 100, 'price', 1700)), 500, 10) as p1 \gset
select public.create_product(:'st', jsonb_build_object('name', 'Desinfectante', 'base_unit_id', :'lt', 'base_price', 90), '[]', 20, 50) as p2 \gset
select id as pu_lb from public.product_units where product_id = :'p1' and is_base \gset
select id as pu_saco from public.product_units where product_id = :'p1' and not is_base \gset
select id as pu_l from public.product_units where product_id = :'p2' and is_base \gset
select public.open_cash_session(:'st', :'reg', 0, '');
select public.create_sale(:'st', gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 2),
                    jsonb_build_object('product_unit_id', :'pu_saco', 'quantity', 1),
                    jsonb_build_object('product_unit_id', :'pu_l', 'quantity', 0.5)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 1781))) ->> 'sale_id' as sale \gset

select tests.eq((select unit_symbol from public.sale_items where sale_id = :'sale' and product_unit_id = :'pu_lb'), 'lb', 'libra: lb');
select tests.eq((select unit_symbol from public.sale_items where sale_id = :'sale' and product_unit_id = :'pu_saco'), 'saco', 'saco: saco');
select tests.eq((select unit_symbol from public.sale_items where sale_id = :'sale' and product_unit_id = :'pu_l'), 'L', 'litro: L');
select tests.eq((select unit_name from public.sale_items where sale_id = :'sale' and product_unit_id = :'pu_saco'), 'Saco 100 lb', 'el nombre de la presentación se conserva');

-- Cambiar el símbolo después no altera lo ya vendido.
reset role;
update public.units set symbol = 'Lbs' where id = :'lb';
select tests.eq((select unit_symbol from public.sale_items where sale_id = :'sale' and product_unit_id = :'pu_lb'), 'lb', 'el ticket emitido no cambia');

-- La descarga sin internet trae el símbolo de cada presentación.
select 'TokenUnidad_abcdefghijklmnopqrstuvwxyz01234' as tok \gset
select public.svc_register_device('a2100000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok', 'sha256'), 'hex'), 'Caja 1') ->> 'device_id' as dev \gset
set role authenticated;
select tests.login('a2100000-0000-0000-0000-00000000000a');
select public.device_snapshot(:'st', :'tok') as snap \gset
select tests.eq((select p->>'unit_symbol' from jsonb_array_elements(:'snap'::jsonb->'presentations') p where p->>'id' = :'pu_saco'), 'saco', 'descarga: símbolo de la presentación');
select tests.eq((select p->>'unit_symbol' from jsonb_array_elements(:'snap'::jsonb->'presentations') p where p->>'id' = :'pu_lb'), 'Lbs', 'descarga: símbolo actual');
reset role;
