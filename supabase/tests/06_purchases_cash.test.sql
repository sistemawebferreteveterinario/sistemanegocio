-- =====================================================================
-- Fase 5 · Compras (inventario, costo promedio, pago con caja,
-- anulación), proveedores, ingresos/egresos y consulta de cierres.
-- =====================================================================
select set_config('tests.file', '06_purchases_cash', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('70000000-0000-0000-0000-00000000000a', 'admin.compras@test.local', '{"full_name":"Admin Compras"}'),
  ('70000000-0000-0000-0000-00000000000b', 'vendedor.compras@test.local', '{"full_name":"Vendedor Compras"}'),
  ('80000000-0000-0000-0000-00000000000a', 'admin.otra@test.local', '{"full_name":"Admin Otra"}');
select public.provision_store('Tienda P', '70000000-0000-0000-0000-00000000000a', 'Admin Compras') as st \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta de prueba', 'Banco de prueba');  -- cobros con tarjeta/transferencia
select public.provision_store('Tienda Q', '80000000-0000-0000-0000-00000000000a', 'Admin Otra') as st_q \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', '70000000-0000-0000-0000-00000000000b', :'seller_role', '70000000-0000-0000-0000-00000000000a') \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as qq from public.units where store_id = :'st' and code = 'qq' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select private.store_today(:'st') as today \gset

set role authenticated;
select tests.login('70000000-0000-0000-0000-00000000000a');

-- Proveedores
insert into public.suppliers (store_id, name, phone) values (:'st', 'Distribuidora Agrícola', '2255-0000') returning id as sup \gset
select tests.throws(format($$insert into public.suppliers (store_id, name) values (%L, 'distribuidora agrícola ')$$, :'st'), '23505', 'nombre de proveedor único (sin distinguir mayúsculas)');
insert into public.suppliers (store_id, name, active) values (:'st', 'Proveedor Inactivo', false) returning id as sup_off \gset

-- Concentrado: libra a 18 y quintal (100 lb) a 1,650; 100 lb iniciales a costo 15
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado', 'base_unit_id', :'lb', 'base_price', 18),
  jsonb_build_array(jsonb_build_object('unit_id', :'qq', 'name', 'Quintal', 'price', 1650)), 100, 15) as prod \gset
select public.create_product(:'st', jsonb_build_object('name', 'Servicio', 'base_unit_id', :'lb', 'base_price', 50, 'track_inventory', false), '[]', 0, 0) as serv \gset
select id as pu_lb from public.product_units where product_id = :'prod' and is_base \gset
select id as pu_qq from public.product_units where product_id = :'prod' and name = 'Quintal' \gset
select id as pu_serv from public.product_units where product_id = :'serv' and is_base \gset

-- ---------------------------------------------------------------------
-- Compra: 3 quintales a 1,200 c/u (= 12 por libra) + 50 lb a 13
-- ---------------------------------------------------------------------
select public.create_purchase(:'st', '90000000-0000-0000-0000-000000000001',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_qq', 'quantity', 3, 'unit_cost', 1200),
                    jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 50, 'unit_cost', 13)),
  :'sup', 'FAC-778', null, 'Pedido semanal') as c1 \gset
select (:'c1'::jsonb->>'purchase_id') as p1 \gset
select tests.eq((:'c1'::jsonb->>'total')::numeric, 4250::numeric, 'total de la compra 3×1,200 + 50×13 = 4,250');
select tests.eq((:'c1'::jsonb->>'purchase_number')::int, 1, 'compra consecutiva 1');
select tests.eq((select quantity from public.v_product_list where id = :'prod'), 450.0000::numeric(16,4), 'existencia 100 + 300 + 50 = 450 lb');
-- promedio: (100×15 + 300×12 + 50×13) / 450 = (1500 + 3600 + 650) / 450 = 12.777778
select tests.eq((select round(avg_cost, 4) from public.product_costs where product_id = :'prod'), 12.7778::numeric, 'costo promedio ponderado recalculado');
select tests.eq((select count(*) from public.inventory_movements where reference_type = 'purchase' and reference_id = :'p1'), 2::bigint, 'dos entradas en el kardex');
reset role;  -- el costo del kardex no es legible por la API
select tests.eq((select unit_cost from public.inventory_movements where reference_id = :'p1' and product_unit_id = :'pu_qq'), 12.000000::numeric(16,6), 'costo del quintal convertido a costo por libra');
set role authenticated;
select tests.eq((select purchase_date from public.purchases where id = :'p1'), :'today'::date, 'fecha por defecto: hoy (zona de la tienda)');

-- Idempotencia
select tests.eq((public.create_purchase(:'st', '90000000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 1, 'unit_cost', 1)))->>'existing')::boolean, true, 'reintento devuelve la compra existente');
select tests.eq((select quantity from public.v_product_list where id = :'prod'), 450.0000::numeric(16,4), 'no se duplicó la entrada');

-- Validaciones
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), '[]')$$, :'st'), '23514', 'compra sin productos');
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'unit_cost', -1)))$$, :'st', :'pu_lb'), '23514', 'costo negativo');
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'unit_cost', 1)))$$, :'st', :'pu_serv'), '23514', 'producto sin inventario no se compra');
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'unit_cost', 1)), %L)$$, :'st', :'pu_lb', :'sup_off'), '23514', 'proveedor inactivo');
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'unit_cost', 1)), null, null, %L)$$, :'st', :'pu_lb', (:'today'::date + 1)), '23514', 'fecha futura');
select tests.throws(format($$insert into public.purchases (store_id, purchase_number, client_op_id, total, created_by) values (%L, 99, gen_random_uuid(), 0, auth.uid())$$, :'st'), '42501', 'no se insertan compras directamente');
select tests.throws(format($$update public.purchases set total = 1 where id = %L$$, :'p1'), '42501', 'la compra es inmutable');

-- ---------------------------------------------------------------------
-- Caja: ingresos, egresos, compra pagada con caja
-- ---------------------------------------------------------------------
select tests.throws(format($$select public.register_cash_movement(%L, 'income', 10, 'Cambio', null)$$, :'st'), 'CASH_SESSION_REQUIRED', 'sin caja no hay movimientos');
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'unit_cost', 10)), null, null, null, null, true)$$, :'st', :'pu_lb'),
  'CASH_SESSION_REQUIRED', 'pagar con caja exige caja abierta');
select public.open_cash_session(:'st', :'reg', 1000) as ses \gset
select tests.ok(public.register_cash_movement(:'st', 'income', 200, 'Fondo adicional de sencillo') > 0, 'ingreso registrado');
select tests.throws(format($$select public.register_cash_movement(%L, 'expense', 5000, 'Pago grande')$$, :'st'), 'INSUFFICIENT_CASH', 'egreso mayor al efectivo disponible');
select tests.throws(format($$select public.register_cash_movement(%L, 'expense', 10, 'x')$$, :'st'), '23514', 'motivo obligatorio');
select tests.throws(format($$select public.register_cash_movement(%L, 'transfer', 10, 'Algo')$$, :'st'), '23514', 'tipo inválido');
select tests.ok(public.register_cash_movement(:'st', 'expense', 150, 'Pago de flete') > 0, 'egreso registrado');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 1050::numeric, 'esperado: 1,000 + 200 − 150 = 1,050');

select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 2, 'unit_cost', 1200)), null, null, null, null, true)$$, :'st', :'pu_qq'),
  'INSUFFICIENT_CASH', 'no se paga con caja más de lo disponible');
select public.create_purchase(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 50, 'unit_cost', 13)),
  :'sup', null, null, 'Media carga', true) as c2 \gset
select (:'c2'::jsonb->>'purchase_id') as p2 \gset
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 400::numeric, 'compra de 650 pagada con caja: 1,050 − 650 = 400');
select tests.eq((select movement_type || '|' || amount || '|' || reference_type from public.cash_movements where reference_id = :'p2'), 'expense|-650.00|purchase', 'egreso vinculado a la compra');

-- ---------------------------------------------------------------------
-- Anulación de compras
-- ---------------------------------------------------------------------
select tests.throws(format($$select public.void_purchase(%L, %L, 'x')$$, :'st', :'p2'), '23514', 'motivo obligatorio para anular');
select public.void_purchase(:'st', :'p2', 'Mercadería devuelta al proveedor');
select tests.eq((select status from public.purchases where id = :'p2'), 'voided', 'compra anulada');
select tests.eq((select quantity from public.v_product_list where id = :'prod'), 450.0000::numeric(16,4), 'existencia vuelve a 450 lb');
select tests.eq((select round(avg_cost, 4) from public.product_costs where product_id = :'prod'), 12.7778::numeric, 'costo promedio restaurado');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 1050::numeric, 'reintegro del efectivo a la caja');
select tests.throws(format($$select public.void_purchase(%L, %L, 'otra vez')$$, :'st', :'p2'), 'P0001', 'no se anula dos veces');

-- Compra ya vendida: vender 400 lb y luego intentar anular la compra de 350 lb
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 400)),
  jsonb_build_array(jsonb_build_object('method', 'card', 'amount', 7200))) \gset
select tests.throws(format($$select public.void_purchase(%L, %L, 'Error de digitación')$$, :'st', :'p1'), 'INSUFFICIENT_STOCK', 'no se anula una compra cuya mercadería ya se vendió');

-- ---------------------------------------------------------------------
-- Permisos del vendedor y consulta de cierres
-- ---------------------------------------------------------------------
reset role;
insert into public.cash_registers (store_id, name) values (:'st', 'Caja 2') returning id as reg2 \gset
update public.store_members set cash_register_id = :'reg2' where store_id = :'st' and user_id = '70000000-0000-0000-0000-00000000000b';
set role authenticated;
select tests.login('70000000-0000-0000-0000-00000000000b');
select tests.eq((select count(*) from public.purchases where store_id = :'st'), 0::bigint, 'vendedor no ve compras (sin purchases.view)');
select tests.eq((select count(*) from public.suppliers where store_id = :'st'), 0::bigint, 'vendedor no ve proveedores');
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'unit_cost', 1)))$$, :'st', :'pu_lb'), '42501', 'vendedor no registra compras');
select tests.throws(format($$select public.get_cash_session(%L)$$, :'ses'), '42501', 'vendedor no ve la caja del administrador');
select tests.eq((select count(*) from public.cash_sessions where store_id = :'st'), 0::bigint, 'vendedor no lista cajas ajenas');
reset role;
insert into public.cash_open_permits (store_id, user_id, work_date) values (:'st', '70000000-0000-0000-0000-00000000000b', private.store_today(:'st'));
set role authenticated;
select tests.login('70000000-0000-0000-0000-00000000000b');
select public.open_cash_session(:'st', :'reg2', 50) as ses_v \gset
select tests.ok(public.register_cash_movement(:'st', 'expense', 20, 'Compra de bolsas') > 0, 'vendedor registra egresos en su caja');
select tests.eq((public.get_cash_session(:'ses_v')->>'expected_amount')::numeric, 30::numeric, 'vendedor consulta su propia caja');
select tests.eq((select name from public.cash_registers where id = :'reg2'), 'Caja 2', 'vendedor no renombra cajas (sin cash.manage)');

select tests.login('70000000-0000-0000-0000-00000000000a');
select public.close_cash_session(:'ses', 1050, null) \gset
select tests.eq((public.get_cash_session(:'ses')->>'status'), 'closed', 'admin consulta su cierre');
select tests.eq((public.get_cash_session(:'ses')->>'difference')::numeric, 0::numeric, 'cierre cuadrado');
select tests.eq((public.get_cash_session(:'ses_v')->>'opened_by_name'), 'Vendedor Compras', 'admin (cash.manage) consulta la caja del vendedor');
select tests.eq((select count(*) from public.cash_sessions where store_id = :'st'), 2::bigint, 'admin lista todas las cajas');
select tests.eq((public.close_cash_session(:'ses_v', 25, 'Faltan 5')->>'difference')::numeric, -5::numeric, 'admin cierra la caja del vendedor con faltante');
select tests.ok(exists (select 1 from public.audit_logs where action = 'purchase.void' and entity_id = :'p2'), 'anulación de compra auditada');
select tests.ok(exists (select 1 from public.audit_logs where action = 'cash.expense' and store_id = :'st'), 'egreso auditado');

-- ---------------------------------------------------------------------
-- Aislamiento
-- ---------------------------------------------------------------------
select tests.login('80000000-0000-0000-0000-00000000000a');
select tests.eq((select count(*) from public.purchases where store_id = :'st'), 0::bigint, 'otra tienda no ve compras');
select tests.eq((select count(*) from public.suppliers where store_id = :'st'), 0::bigint, 'otra tienda no ve proveedores');
select tests.throws(format($$select public.void_purchase(%L, %L, 'intento')$$, :'st', :'p1'), '42501', 'otra tienda no anula compras');
select tests.throws(format($$select public.get_cash_session(%L)$$, :'ses'), '42501', 'otra tienda no consulta cierres');
select tests.throws(format($$select public.create_purchase(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1, 'unit_cost', 1)))$$, :'st_q', :'pu_lb'), '23514', 'no se compra un producto de otra tienda');
reset role;
