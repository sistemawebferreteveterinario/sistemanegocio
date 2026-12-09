-- =====================================================================
-- Fase 3 · Punto de venta: caja, ventas (contado/crédito/mixta),
-- descuentos, límite de crédito, idempotencia, anulación, aislamiento.
-- =====================================================================
select set_config('tests.file', '04_pos_sales', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('10000000-0000-0000-0000-00000000000a', 'admin.v@test.local', '{"full_name":"Admin V"}'),
  ('10000000-0000-0000-0000-00000000000b', 'vendedor.v@test.local', '{"full_name":"Vendedor V"}'),
  ('20000000-0000-0000-0000-00000000000a', 'admin.w@test.local', '{"full_name":"Admin W"}');
select public.provision_store('Tienda V', '10000000-0000-0000-0000-00000000000a', 'Admin V') as st \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta de prueba', 'Banco de prueba');  -- cobros con tarjeta/transferencia
select public.provision_store('Tienda W', '20000000-0000-0000-0000-00000000000a', 'Admin W') as st_w \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', '10000000-0000-0000-0000-00000000000b', :'seller_role', '10000000-0000-0000-0000-00000000000a') \gset
select id as lb  from public.units where store_id = :'st' and code = 'lb' \gset
select id as qq  from public.units where store_id = :'st' and code = 'qq' \gset
select id as hlb from public.units where store_id = :'st' and code = 'media_lb' \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select id as reg_w from public.cash_registers where store_id = :'st_w' limit 1 \gset

-- Cliente con límite de crédito 1,000 (como postgres; su gestión llega en la Fase 4)
insert into public.customers (store_id, full_name, credit_limit, credit_days) values (:'st', 'Juan Pérez', 1000, 30) returning id as cust \gset
insert into public.customers (store_id, full_name, credit_limit, credit_blocked) values (:'st', 'Cliente Bloqueado', 5000, true) returning id as cust_blocked \gset

select private.store_today(:'st') + 30 as due30 \gset

set role authenticated;
select tests.login('10000000-0000-0000-0000-00000000000a');
-- Concentrado: base libra a 18, quintal 1,650, media libra 10; existencia 1,000 lb a costo 15
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado', 'base_unit_id', :'lb', 'base_price', 18),
  jsonb_build_array(jsonb_build_object('unit_id', :'qq', 'name', 'Quintal', 'price', 1650),
                    jsonb_build_object('unit_id', :'hlb', 'name', 'Media libra', 'price', 10)), 1000, 15) as prod \gset
select public.create_product(:'st', jsonb_build_object('name', 'Jeringa 5 ml', 'base_unit_id', :'und', 'base_price', 8), '[]', 10, 4) as jer \gset
select id as pu_lb from public.product_units where product_id = :'prod' and is_base \gset
select id as pu_qq from public.product_units where product_id = :'prod' and name = 'Quintal' \gset
select id as pu_hlb from public.product_units where product_id = :'prod' and name = 'Media libra' \gset
select id as pu_jer from public.product_units where product_id = :'jer' and is_base \gset

-- ---------------------------------------------------------------------
-- Caja del vendedor
-- ---------------------------------------------------------------------
select tests.login('10000000-0000-0000-0000-00000000000b');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',18)))$$, :'st', :'pu_lb'),
  'CASH_SESSION_REQUIRED', 'sin caja abierta no se vende');
select tests.eq(public.get_my_cash_session(:'st'), null::jsonb, 'sin sesión de caja');
select tests.throws(format($$select public.open_cash_session(%L, %L, 500)$$, :'st', :'reg'), 'CASH_OPEN_NOT_ALLOWED', 'el vendedor no abre caja sin autorización');
reset role;
insert into public.cash_open_permits (store_id, user_id, work_date) values (:'st', '10000000-0000-0000-0000-00000000000b', private.store_today(:'st'));
set role authenticated;
select public.open_cash_session(:'st', :'reg', 500) as ses \gset
select tests.eq((public.get_my_cash_session(:'st')->>'opening_amount')::numeric, 500::numeric, 'caja abierta con C$500');
select tests.throws(format($$select public.open_cash_session(%L, %L, 0)$$, :'st', :'reg'), 'CASH_ALREADY_OPEN', 'no abre dos cajas a la vez');

-- ---------------------------------------------------------------------
-- Venta de contado: 25 lb + 1 quintal = 450 + 1,650 = 2,100; paga con 2,200
-- ---------------------------------------------------------------------
select public.create_sale(:'st', '30000000-0000-0000-0000-000000000001',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 25, 'unit_price', 1),
                    jsonb_build_object('product_unit_id', :'pu_qq', 'quantity', 1)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 2100)), null, 0, 2200) as r1 \gset
select (:'r1'::jsonb->>'sale_id') as s1 \gset
select tests.eq(:'r1'::jsonb->>'invoice_code', 'F-000001', 'número de factura consecutivo F-000001');
select tests.eq((:'r1'::jsonb->>'total')::numeric, 2100::numeric, 'total con precios de la BD (se ignora el precio enviado por el cliente)');
select tests.eq((:'r1'::jsonb->>'change_amount')::numeric, 100::numeric, 'vuelto de C$100');
select tests.eq((select quantity from public.v_product_list where id = :'prod'), 875.0000::numeric(16,4), 'existencia: 1,000 − 25 − 100 = 875 lb');
select tests.eq((select sale_type from public.sales where id = :'s1'), 'cash', 'tipo contado');
select tests.eq((select count(*) from public.sale_items where sale_id = :'s1'), 2::bigint, 'dos líneas guardadas');
select tests.eq((select product_name || '|' || unit_name || '|' || unit_price from public.sale_items where sale_id = :'s1' and line_no = 2), 'Concentrado|Quintal|1650.00', 'línea guarda nombre, presentación y precio históricos');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 2600::numeric, 'efectivo esperado = 500 + 2,100');
select tests.throws('select cost_total from public.sales limit 1', '42501', 'vendedor no puede leer el costo de las ventas');
select tests.throws('select unit_cost from public.sale_items limit 1', '42501', 'vendedor no puede leer el costo por línea');
select tests.throws(format($$select public.get_sale_costs(%L)$$, :'s1'), '42501', 'vendedor no consulta costos/utilidad');

-- Idempotencia (doble clic / reintento)
select tests.eq((public.create_sale(:'st', '30000000-0000-0000-0000-000000000001',
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 25)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 450)))->>'existing')::boolean, true, 'reintento devuelve la venta existente');
select tests.eq((select count(*) from public.sales where store_id = :'st'), 1::bigint, 'no se duplicó la venta');
select tests.eq((select quantity from public.v_product_list where id = :'prod'), 875.0000::numeric(16,4), 'no se descontó dos veces');

-- Validaciones
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1.5)), jsonb_build_array(jsonb_build_object('method','cash','amount',15)))$$, :'st', :'pu_hlb'),
  '23514', 'media libra no admite 1.5 unidades');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',100)))$$, :'st', :'pu_lb'),
  '23514', 'pagos mayores al total rechazados');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 2)), jsonb_build_array(jsonb_build_object('method','cash','amount',16)), null, 0, 10)$$, :'st', :'pu_jer'),
  '23514', 'efectivo recibido menor al monto rechazado');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 11)), jsonb_build_array(jsonb_build_object('method','cash','amount',88)))$$, :'st', :'pu_jer'),
  'INSUFFICIENT_STOCK', 'no se vende más de la existencia');
select tests.eq((select count(*) from public.sales where store_id = :'st'), 1::bigint, 'ventas fallidas no dejan residuos');
select tests.eq((select quantity from public.v_product_list where id = :'jer'), 10.0000::numeric(16,4), 'existencia intacta tras venta fallida');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), '[]'::jsonb)$$, :'st'), '23514', 'venta sin productos rechazada');

-- Descuentos (vendedor: sales.discount, máx. 10 %)
select public.create_sale(:'st', gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 2, 'discount_amount', 1)),
  jsonb_build_array(jsonb_build_object('method', 'card', 'amount', 15, 'reference', 'VISA 1234'))) as r2 \gset
select tests.eq((:'r2'::jsonb->>'total')::numeric, 15::numeric, 'descuento de línea dentro del límite (6.25 %)');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 2600::numeric, 'pago con tarjeta no entra al efectivo de caja');
select tests.eq((public.get_my_cash_session(:'st')->>'card_total')::numeric, 15::numeric, 'resumen de caja suma tarjeta');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 10)), jsonb_build_array(jsonb_build_object('method','cash','amount',150)), null, 30)$$, :'st', :'pu_lb'),
  'DISCOUNT_LIMIT', 'descuento de 16.7 % supera el máximo del vendedor');

-- Descuento general prorrateado
select public.create_sale(:'st', gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 3), jsonb_build_object('product_unit_id', :'pu_jer', 'quantity', 1)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 59)), null, 3) as r3 \gset
select tests.eq((select sum(line_total) from public.sale_items where sale_id = (:'r3'::jsonb->>'sale_id')::uuid), 59.00::numeric, 'líneas suman el total tras prorratear el descuento general');
select tests.eq((select discount_total from public.sales where id = (:'r3'::jsonb->>'sale_id')::uuid), 3.00::numeric(14,2), 'descuento total registrado');

-- ---------------------------------------------------------------------
-- Crédito
-- ---------------------------------------------------------------------
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 10)))$$, :'st', :'pu_lb'),
  'CUSTOMER_REQUIRED', 'crédito sin cliente rechazado');
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 40)), '[]', :'cust') as r4 \gset
select (:'r4'::jsonb->>'sale_id') as s4 \gset
select tests.eq((select sale_type from public.sales where id = :'s4'), 'credit', 'venta al crédito');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 720.00::numeric(14,2), 'saldo del cliente 720');
select tests.eq((select customer_prev_balance || '→' || customer_new_balance from public.sales where id = :'s4'), '0.00→720.00', 'la venta guarda saldo anterior y nuevo');
select tests.eq((select original_amount from public.receivables where sale_id = :'s4'), 720.00::numeric(14,2), 'cuenta por cobrar creada');
select tests.eq((select due_date from public.receivables where sale_id = :'s4'), (:'due30')::date, 'vence según días de crédito del cliente');

-- Mixta: 300 total, 100 efectivo + 200 crédito → saldo 920
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_hlb', 'quantity', 30)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 100)), :'cust') as r5 \gset
select tests.eq((select sale_type || '|' || paid_amount || '|' || credit_amount from public.sales where id = (:'r5'::jsonb->>'sale_id')::uuid), 'mixed|100.00|200.00', 'venta mixta');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 920.00::numeric(14,2), 'saldo del cliente 920');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 10)), '[]', %L)$$, :'st', :'pu_lb', :'cust'),
  'CREDIT_LIMIT', 'supera el límite de crédito (920 + 180 > 1,000)');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 10)), '[]', %L, 0, null, null, null, true)$$, :'st', :'pu_lb', :'cust'),
  'CREDIT_LIMIT', 'vendedor sin credit.override_limit no puede autorizar el exceso');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), '[]', %L)$$, :'st', :'pu_lb', :'cust_blocked'),
  'CREDIT_BLOCKED', 'cliente con crédito bloqueado');
select tests.throws(format($$select public.void_sale(%L, %L, 'Error de digitación')$$, :'st', :'s1'), '42501', 'vendedor no anula ventas');

-- ---------------------------------------------------------------------
-- Administrador: autoriza exceso de límite y anula
-- ---------------------------------------------------------------------
select tests.login('10000000-0000-0000-0000-00000000000a');
-- La caja principal está ocupada por el vendedor.
select tests.throws(format($$select public.open_cash_session(%L, %L, 0)$$, :'st', :'reg'), 'REGISTER_BUSY', 'la caja ocupada por otro usuario no se abre');
insert into public.cash_registers (store_id, name) values (:'st', 'Caja 2') returning id as reg2 \gset
select public.open_cash_session(:'st', :'reg2', 1000) as ses_admin \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu_lb', 'quantity', 10)), '[]', :'cust', 0, null, null, null, true) as r6 \gset
select tests.eq((select credit_override_by::text from public.sales where id = (:'r6'::jsonb->>'sale_id')::uuid), '10000000-0000-0000-0000-00000000000a', 'exceso de límite autorizado queda registrado');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 1100.00::numeric(14,2), 'saldo 1,100 tras autorización');
select tests.eq((public.get_sale_costs(:'s1')->>'cost_total')::numeric, 1875.00::numeric, 'admin ve costo de la venta (125 lb × 15)');
select tests.eq((public.get_sale_costs(:'s1')->>'profit')::numeric, 225.00::numeric, 'utilidad de la venta');
select tests.eq((select count(*) from public.sales where store_id = :'st'), 6::bigint, 'admin ve todas las ventas');

-- Anular venta de contado → inventario y caja revertidos
select public.void_sale(:'st', :'s1', 'Cliente devolvió la mercadería');
select tests.eq((select status from public.sales where id = :'s1'), 'voided', 'venta anulada');
select tests.eq((select count(*) from public.inventory_movements where reference_id = :'s1' and movement_type = 'sale_void'), 2::bigint, 'dos movimientos de reversión');
select tests.eq((select sum(amount) from public.cash_movements where reference_id = :'s1' and movement_type = 'sale_void'), -2100.00::numeric, 'devolución de efectivo desde la caja de quien anula');
select tests.throws(format($$select public.void_sale(%L, %L, 'Otra vez')$$, :'st', :'s1'), 'P0001', 'no se anula dos veces');
select tests.throws(format($$select public.void_sale(%L, %L, 'x')$$, :'st', :'s4'), '23514', 'motivo obligatorio');

-- Anular venta al crédito → saldo del cliente revertido
select public.void_sale(:'st', :'s4', 'Venta registrada al cliente equivocado');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 380.00::numeric(14,2), 'saldo del cliente reducido en 720');
select tests.eq((select status from public.receivables where sale_id = :'s4'), 'voided', 'cuenta por cobrar anulada');
select tests.throws(format($$update public.sales set notes = 'x' where id = %L$$, :'s4'), '42501', 'ventas no editables directamente');

-- ---------------------------------------------------------------------
-- Cierre de caja del vendedor
-- ---------------------------------------------------------------------
select tests.login('10000000-0000-0000-0000-00000000000b');
select tests.eq((select count(*) from public.sales where store_id = :'st'), 5::bigint, 'vendedor solo ve sus ventas (no la del admin)');
select public.close_cash_session(:'ses', 2650) as cierre \gset
-- 500 + 2,100 (contado) + 59 (desc. general) + 100 (mixta) = 2,759 (la devolución salió de la caja del admin)
select tests.eq((:'cierre'::jsonb->>'expected_amount')::numeric, 2759::numeric, 'efectivo esperado al cierre');
select tests.eq((:'cierre'::jsonb->>'difference')::numeric, -109::numeric, 'faltante calculado');
select tests.throws(format($$select public.close_cash_session(%L, 0)$$, :'ses'), 'P0001', 'no se cierra dos veces');
select tests.eq((public.get_my_cash_session(:'st')->>'opened_by_me')::boolean, false, 'cerrada la suya, trabaja en la caja abierta del administrador');
select tests.eq((public.get_my_cash_session(:'st')->>'can_close')::boolean, false, 'y no puede cerrarla');
select tests.throws(format($$select public.close_cash_session(%L, 0)$$, public.get_my_cash_session(:'st')->>'session_id'), '42501', 'el vendedor no cierra la caja del administrador');
reset role;
update public.store_members set cash_register_id = :'reg' where store_id = :'st' and user_id = '10000000-0000-0000-0000-00000000000b';
set role authenticated;
select tests.login('10000000-0000-0000-0000-00000000000b');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',18)))$$, :'st', :'pu_lb'),
  'CASH_SESSION_REQUIRED', 'asignado a su caja (cerrada) no se vende');

-- Aislamiento
select tests.login('20000000-0000-0000-0000-00000000000a');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)))$$, :'st', :'pu_lb'), '42501', 'admin W no vende en la tienda V');
select public.open_cash_session(:'st_w', :'reg_w', 0) \gset
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method','cash','amount',18)))$$, :'st_w', :'pu_lb'), '23514', 'no se vende un producto de otra tienda');
select tests.eq((select count(*) from public.sales where store_id = :'st'), 0::bigint, 'admin W no ve ventas de la tienda V');
select tests.throws(format($$select public.close_cash_session(%L, 0)$$, :'ses_admin'), '42501', 'admin W no cierra cajas de la tienda V');
reset role;
