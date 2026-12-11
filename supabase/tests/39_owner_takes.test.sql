-- Lo del dueño: se lleva productos a costo, abona de la ganancia y puede anular.
select set_config('tests.file', '39_owner_takes', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a3910000-0000-0000-0000-00000000000a', 'dueno.lleva@test.local', '{"full_name":"Dueño Lleva"}'),
  ('a3910000-0000-0000-0000-00000000000b', 'vende.lleva@test.local', '{"full_name":"Vende Lleva"}'),
  ('a3910000-0000-0000-0000-00000000000c', 'otro.lleva@test.local', '{"full_name":"Otro Lleva"}');
select public.provision_store('Tienda Lleva', 'a3910000-0000-0000-0000-00000000000a', 'Dueño Lleva') as st \gset
select public.provision_store('Tienda Otra Lleva', 'a3910000-0000-0000-0000-00000000000c', 'Otro Lleva') as st2 \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as saco from public.units where store_id = :'st' and code = 'saco' \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
insert into public.store_members (store_id, user_id, role_id) values (:'st', 'a3910000-0000-0000-0000-00000000000b', :'seller_role');

set role authenticated;
select tests.login('a3910000-0000-0000-0000-00000000000a');
-- Clavos: 100 und a costo 2.50; caja de 50 und.
select public.create_product(:'st', jsonb_build_object('name', 'Clavo 2"', 'base_unit_id', :'und', 'base_price', 5),
  jsonb_build_array(jsonb_build_object('unit_id', :'saco', 'name', 'Caja', 'factor', 50, 'price', 200)), 100, 2.5) as p1 \gset
select id as pu1 from public.product_units where product_id = :'p1' and is_base \gset
select id as pu_caja from public.product_units where product_id = :'p1' and not is_base \gset
-- Sin costo: no se puede anotar.
select public.create_product(:'st', jsonb_build_object('name', 'Regalo', 'base_unit_id', :'und', 'base_price', 10), '[]'::jsonb, 5, 0) as p0 \gset
select id as pu0 from public.product_units where product_id = :'p0' and is_base \gset

-- El vendedor no tiene el permiso.
select tests.login('a3910000-0000-0000-0000-00000000000b');
select tests.throws(format('select public.owner_overview(%L)', :'st'), '42501', 'vendedor: no ve lo del dueño');
select tests.throws(format('select public.owner_take_products(%L, gen_random_uuid(), %L)', :'st',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu1', 'quantity', 1))), '42501', 'vendedor: no anota');
select tests.eq((select count(*) from public.owner_takes), 0::bigint, 'vendedor: no lee la tabla');
-- Otra tienda tampoco.
select tests.login('a3910000-0000-0000-0000-00000000000c');
select tests.throws(format('select public.owner_pay(%L, gen_random_uuid(), 10)', :'st'), '42501', 'otra tienda: no abona');
select tests.throws(format('select public.owner_take_products(%L, gen_random_uuid(), %L)', :'st2',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu1', 'quantity', 1))), '23514', 'otra tienda: no usa productos ajenos');

select tests.login('a3910000-0000-0000-0000-00000000000a');
select tests.throws(format('select public.owner_take_products(%L, gen_random_uuid(), %L)', :'st',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu0', 'quantity', 1))), '23514', 'sin costo: pide ponerle costo');
select tests.throws(format('select public.owner_take_products(%L, gen_random_uuid(), %L)', :'st',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu1', 'quantity', 1.5))), '23514', 'sin decimales: no acepta 1.5');
select tests.throws(format('select public.owner_take_products(%L, gen_random_uuid(), %L)', :'st',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu1', 'quantity', 500))), 'P0001', 'no alcanza la existencia');
select tests.throws(format('select public.owner_pay(%L, gen_random_uuid(), 1)', :'st'), 'P0001', 'no se abona si no debe');

-- Se lleva 4 und y 1 caja: (4 + 50) × 2.50 = 135, a costo.
select gen_random_uuid() as op \gset
select public.owner_take_products(:'st', :'op', jsonb_build_array(
  jsonb_build_object('product_unit_id', :'pu1', 'quantity', 4),
  jsonb_build_object('product_unit_id', :'pu_caja', 'quantity', 1))) as r1 \gset
select tests.eq((:'r1'::jsonb ->> 'total')::numeric, 135::numeric, 'total a costo: 135');
select tests.eq((public.owner_take_products(:'st', :'op', '[]'::jsonb) ->> 'existing')::boolean, true, 'mismo envío: no se duplica');
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 46::numeric, 'inventario: 100 − 54 = 46');
select tests.eq((select count(*) from public.inventory_movements where product_id = :'p1' and reason = 'Lo llevó el dueño'), 2::bigint, 'kardex: «Lo llevó el dueño»');
select tests.eq((select count(*) from public.sales where store_id = :'st'), 0::bigint, 'no es venta');
select tests.eq((public.owner_overview(:'st') ->> 'debt')::numeric, 135::numeric, 'debe 135');

-- Abona 100 de la ganancia.
select tests.throws(format('select public.owner_pay(%L, gen_random_uuid(), 200)', :'st'), 'P0001', 'no abona más de lo que debe');
select tests.throws(format('select public.owner_pay(%L, gen_random_uuid(), 0)', :'st'), '23514', 'monto cero: no');
select public.owner_pay(:'st', gen_random_uuid(), 100, 'De la ganancia de hoy') as pay1 \gset
select tests.eq((public.owner_overview(:'st') ->> 'debt')::numeric, 35::numeric, 'debe 35');
select tests.eq((public.cash_withdrawals(:'st', current_date - 1, current_date + 1) ->> 'owner_total')::numeric, 100::numeric, 'la ganancia general resta 100');

-- La caja (50 und = 125) no se puede anular: dejaría la deuda en −90.
select id as take_caja from public.owner_takes where product_unit_id = :'pu_caja' \gset
select id as take_und from public.owner_takes where product_unit_id = :'pu1' \gset
select tests.throws(format('select public.owner_void_take(%L, %L)', :'st', :'take_caja'), 'P0001', 'no anula si ya abonó más');
-- Las 4 und (10) sí: vuelven al inventario.
select public.owner_void_take(:'st', :'take_und', 'Las devolvió');
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 50::numeric, 'vuelven 4 al inventario');
select tests.eq((public.owner_overview(:'st') ->> 'debt')::numeric, 25::numeric, 'debe 25');
select public.owner_void_take(:'st', :'take_und');
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 50::numeric, 'anular dos veces no suma otra vez');

-- Anula el abono: vuelve a deber y ya no se resta de la ganancia.
select public.owner_void_payment(:'st', :'pay1', 'Me equivoqué');
select tests.eq((public.owner_overview(:'st') ->> 'debt')::numeric, 125::numeric, 'debe 125 otra vez');
select tests.eq((public.cash_withdrawals(:'st', current_date - 1, current_date + 1) ->> 'owner_total')::numeric, 0::numeric, 'abono anulado no resta');
select public.owner_void_take(:'st', :'take_caja');
select tests.eq((select quantity from public.inventory_balances where product_id = :'p1'), 100::numeric, 'la caja vuelve: 100');
select tests.eq((public.owner_overview(:'st') ->> 'debt')::numeric, 0::numeric, 'no debe nada');
select tests.eq((select avg_cost from public.product_costs where product_id = :'p1'), 2.5::numeric, 'el costo promedio no cambia');

-- Bitácora.
select tests.eq((select count(*) from public.audit_logs where store_id = :'st' and action like 'owner.%'), 5::bigint, 'bitácora: 5 acciones (anular dos veces se anota una)');
-- Nadie escribe directo en las tablas.
select tests.throws(format('insert into public.owner_payments (store_id, client_op_id, amount) values (%L, gen_random_uuid(), 5)', :'st'), '42501', 'insertar directo: no');
select tests.throws(format('update public.owner_takes set amount = 1 where id = %L', :'take_caja'), '42501', 'editar directo: no');
reset role;
