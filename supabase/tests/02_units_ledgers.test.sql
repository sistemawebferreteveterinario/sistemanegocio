-- =====================================================================
-- Fase 1 · Integridad del modelo: unidades y equivalencias, kardex,
-- costo promedio ponderado, libro mayor de clientes e inmutabilidad.
-- (Las RPC de venta/compra/abono llegan en fases 2–5; aquí se prueba
--  la capa de integridad que esas RPC usarán.)
-- =====================================================================
select set_config('tests.file', '02_units_ledgers', false);

insert into auth.users (id, email) values ('d0000000-0000-0000-0000-00000000000a', 'admin.u@test.local');
select public.provision_store('Tienda U', 'd0000000-0000-0000-0000-00000000000a') as st \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta de prueba', 'Banco de prueba');  -- cobros con tarjeta/transferencia
select id as lb  from public.units where store_id = :'st' and code = 'lb' \gset
select id as qq  from public.units where store_id = :'st' and code = 'qq' \gset
select id as hlb from public.units where store_id = :'st' and code = 'media_lb' \gset
select id as saco from public.units where store_id = :'st' and code = 'saco' \gset
select id as kg  from public.units where store_id = :'st' and code = 'kg' \gset
select id as g   from public.units where store_id = :'st' and code = 'g' \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset

-- Conversiones -----------------------------------------------------------
select tests.eq(public.unit_conversion_factor(:'qq', :'lb'), 100.000000::numeric, '1 quintal = 100 libras');
select tests.eq(public.unit_conversion_factor(:'lb', :'qq'), 0.010000::numeric, '1 libra = 0.01 quintal');
select tests.eq(public.unit_conversion_factor(:'hlb', :'lb'), 0.500000::numeric, '1 media libra = 0.5 libras');
select tests.eq(public.unit_conversion_factor(:'hlb', :'qq'), 0.005000::numeric, '1 media libra = 0.005 quintal');
select tests.eq(public.unit_conversion_factor(:'g', :'kg'), 0.001000::numeric, '1 gramo = 0.001 kg');
select tests.eq(public.unit_conversion_factor(:'lb', :'kg'), null::numeric, 'libra y kilogramo sin equivalencia configurada → NULL (no se inventa)');
select tests.eq(public.unit_conversion_factor(:'saco', :'lb'), null::numeric, 'saco sin equivalencia global → se define por producto');
select tests.throws(format($$update public.units set ref_unit_id = %L, ref_factor = 0.01 where id = %L$$, :'qq', :'lb'), '23514', 'equivalencia cíclica rechazada');

-- Producto con unidad base libra --------------------------------------------
insert into public.products (store_id, sku, name, base_unit_id, min_stock)
values (:'st', 'CON-001', 'Concentrado para perro', :'lb', 100) returning id as prod \gset
insert into public.product_units (store_id, product_id, unit_id, name, factor, price, is_base, allows_fraction)
values (:'st', :'prod', :'lb', 'Libra', 1, 18, true, true) returning id as pu_lb \gset
select tests.lives(format($$insert into public.product_units (store_id, product_id, unit_id, name, factor, price) values (%L, %L, %L, 'Media libra', 0.5, 10)$$, :'st', :'prod', :'hlb'), 'presentación media libra (0.5) válida');
select tests.lives(format($$insert into public.product_units (store_id, product_id, unit_id, name, factor, price, allows_fraction) values (%L, %L, %L, 'Quintal', 100, 1600, true)$$, :'st', :'prod', :'qq'), 'presentación quintal (100) válida');
select tests.throws(format($$insert into public.product_units (store_id, product_id, unit_id, name, factor, price) values (%L, %L, %L, 'Quintal raro', 90, 1500)$$, :'st', :'prod', :'qq'), '23514', 'quintal con factor 90 rechazado (no coincide con la equivalencia)');
select tests.lives(format($$insert into public.product_units (store_id, product_id, unit_id, name, factor, price) values (%L, %L, %L, 'Saco 50 lb', 50, 820)$$, :'st', :'prod', :'saco'), 'saco con factor propio del producto');
select tests.throws(format($$insert into public.product_units (store_id, product_id, unit_id, name, factor, price, allows_fraction) values (%L, %L, %L, 'Unidad frac', 1, 5, true)$$, :'st', :'prod', :'und'), '23514', 'unidad que no admite fracción no puede venderse fraccionada');
select tests.throws(format($$insert into public.product_units (store_id, product_id, unit_id, name, factor, price, is_base) values (%L, %L, %L, 'Base 2', 1, 5, true)$$, :'st', :'prod', :'lb'), '23505', 'solo una presentación base por producto');
select tests.throws(format($$update public.product_units set factor = 2 where id = %L$$, :'pu_lb'), null, 'no se puede cambiar el factor de una presentación existente');
select tests.throws(format($$update public.units set ref_factor = 90 where id = %L$$, :'qq'), '23514', 'no se cambia la equivalencia de una unidad en uso');

-- Historial de precios
update public.product_units set price = 19 where id = :'pu_lb';
select tests.eq((select count(*) from public.product_prices where product_unit_id = :'pu_lb'), 2::bigint, 'cambio de precio genera historial');
select tests.eq((select previous_price from public.product_prices where product_unit_id = :'pu_lb' order by id desc limit 1), 18.00::numeric(14,2), 'historial guarda el precio anterior');

-- Kardex: 10 quintales = 1000 lb; venta de 25 lb → 975 lb = 9.75 qq ----------
insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, reference_type)
values (:'st', :'prod', 'initial', 1000, 16, 'initial');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 1000.0000::numeric(16,4), 'existencia inicial 1,000 lb');
insert into public.inventory_movements (store_id, product_id, movement_type, quantity, product_unit_id, unit_quantity, unit_factor, reference_type)
values (:'st', :'prod', 'sale', -25, :'pu_lb', 25, 1, 'sale');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 975.0000::numeric(16,4), 'tras vender 25 lb quedan 975 lb');
select tests.eq((select round(quantity / public.unit_conversion_factor(:'qq', :'lb'), 4) from public.inventory_balances where product_id = :'prod'), 9.7500::numeric, 'equivalen a 9.75 quintales');
select tests.eq((select unit_cost from public.inventory_movements where product_id = :'prod' and movement_type = 'sale'), 16.000000::numeric(16,6), 'salida valorada al costo promedio');
select tests.eq((select balance_after from public.inventory_movements where product_id = :'prod' and movement_type = 'sale'), 975.0000::numeric(16,4), 'el movimiento guarda el saldo resultante');

-- Venta de 1 quintal (100 lb) y media libra
insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_quantity, unit_factor, reference_type)
values (:'st', :'prod', 'sale', -100, 1, 100, 'sale'), (:'st', :'prod', 'sale', -0.5, 1, 0.5, 'sale');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 874.5000::numeric(16,4), '1 qq + ½ lb descontados correctamente (874.5 lb)');

-- Sin existencias negativas por defecto
select tests.throws(format($$insert into public.inventory_movements (store_id, product_id, movement_type, quantity, reference_type) values (%L, %L, 'sale', -900, 'sale')$$, :'st', :'prod'), 'INSUFFICIENT_STOCK', 'venta mayor a la existencia rechazada');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 874.5000::numeric(16,4), 'existencia intacta tras el rechazo');
update public.business_settings set allow_negative_stock = true where store_id = :'st';
select tests.throws(format($$insert into public.inventory_movements (store_id, product_id, movement_type, quantity, reference_type) values (%L, %L, 'sale', -900, 'sale')$$, :'st', :'prod'), 'INSUFFICIENT_STOCK', 'negativo requiere además autorización expresa en el movimiento');
select tests.lives(format($$insert into public.inventory_movements (store_id, product_id, movement_type, quantity, reference_type, allow_negative) values (%L, %L, 'sale', -900, 'sale', true)$$, :'st', :'prod'), 'negativo permitido con configuración + autorización');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), -25.5000::numeric(16,4), 'saldo negativo registrado');
update public.business_settings set allow_negative_stock = false where store_id = :'st';

-- Ajustes requieren motivo
select tests.throws(format($$insert into public.inventory_movements (store_id, product_id, movement_type, quantity) values (%L, %L, 'adjustment_in', 30)$$, :'st', :'prod'), '23514', 'ajuste sin motivo rechazado');
select tests.throws(format($$insert into public.inventory_movements (store_id, product_id, movement_type, quantity) values (%L, %L, 'sale', 5)$$, :'st', :'prod'), '23514', 'una venta no puede sumar existencia');

-- Saldos y kardex no editables
select tests.throws(format($$update public.inventory_balances set quantity = 5000 where product_id = %L$$, :'prod'), '42501', 'existencia no editable sin movimiento (ni siquiera como dueño)');
select tests.throws(format($$update public.product_costs set avg_cost = 1 where product_id = %L$$, :'prod'), '42501', 'costo promedio no editable directamente');
select tests.throws($$update public.inventory_movements set quantity = 1$$, '42501', 'kardex inmutable (update)');
select tests.throws($$delete from public.inventory_movements$$, '42501', 'kardex inmutable (delete)');

-- Costo promedio ponderado -----------------------------------------------
insert into public.products (store_id, sku, name, base_unit_id) values (:'st', 'VIT-01', 'Vitamina', :'und') returning id as vit \gset
insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost) values (:'st', :'vit', 'purchase', 10, 50);
insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost) values (:'st', :'vit', 'purchase', 30, 60);
select tests.eq((select avg_cost from public.product_costs where product_id = :'vit'), 57.500000::numeric(16,6), 'promedio ponderado (10×50 + 30×60)/40 = 57.5');
insert into public.inventory_movements (store_id, product_id, movement_type, quantity) values (:'st', :'vit', 'sale', -20);
select tests.eq((select avg_cost from public.product_costs where product_id = :'vit'), 57.500000::numeric(16,6), 'las salidas no alteran el promedio');
insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost) values (:'st', :'vit', 'purchase_void', -10, 60);
select tests.eq((select avg_cost from public.product_costs where product_id = :'vit'), 55.000000::numeric(16,6), 'anular compra retira su costo: (20×57.5 − 10×60)/10 = 55');
select tests.eq((select last_cost from public.product_costs where product_id = :'vit'), 60.000000::numeric(16,6), 'último costo de compra conservado');

-- Libro mayor del cliente --------------------------------------------------
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Juan Pérez', 5000) returning id as cus \gset
insert into public.sales (store_id, sale_number, invoice_code, client_op_id, customer_id, sale_type, subtotal, total, credit_amount, created_by)
values (:'st', 1, 'F-1', gen_random_uuid(), :'cus', 'credit', 1000, 1000, 1000, 'd0000000-0000-0000-0000-00000000000a') returning id as s1 \gset
insert into public.sales (store_id, sale_number, invoice_code, client_op_id, customer_id, sale_type, subtotal, total, credit_amount, created_by)
values (:'st', 2, 'F-2', gen_random_uuid(), :'cus', 'credit', 250, 250, 250, 'd0000000-0000-0000-0000-00000000000a') returning id as s2 \gset
insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id) values (:'st', :'cus', 'charge', 1000, :'s1');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cus'), 1000.00::numeric(14,2), 'crédito inicial C$1,000');
insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id) values (:'st', :'cus', 'charge', 250, :'s2');
select tests.eq((select balance_before || '→' || balance_after from public.customer_account_movements where sale_id = :'s2'), '1000.00→1250.00', 'saldo anterior 1,000 + compra 250 = 1,250');
insert into public.customer_payments (store_id, payment_number, client_op_id, customer_id, amount, method, reference, balance_before, balance_after, created_by)
values (:'st', 1, gen_random_uuid(), :'cus', 400, 'transfer', 'TRX-1', 1250, 850, 'd0000000-0000-0000-0000-00000000000a') returning id as p1 \gset
insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, payment_id) values (:'st', :'cus', 'payment', -400, :'p1');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cus'), 850.00::numeric(14,2), 'abono 400 → saldo 850');
select tests.throws(format($$insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, payment_id) values (%L, %L, 'payment', -900, %L)$$, :'st', :'cus', :'p1'), 'NEGATIVE_BALANCE', 'abono mayor al saldo rechazado');
select tests.throws(format($$insert into public.customer_account_movements (store_id, customer_id, movement_type, amount) values (%L, %L, 'adjustment', -10)$$, :'st', :'cus'), '23514', 'ajuste de saldo sin motivo rechazado');
select tests.throws(format($$update public.customer_accounts set balance = 0 where customer_id = %L$$, :'cus'), '42501', 'saldo de cliente no editable directamente');
select tests.throws($$update public.customer_account_movements set amount = 1$$, '42501', 'libro del cliente inmutable');

-- Documentos: solo anulación controlada --------------------------------------
select tests.throws(format($$update public.sales set total = 1 where id = %L$$, :'s1'), '42501', 'venta no editable');
select tests.throws(format($$delete from public.sales where id = %L$$, :'s1'), '42501', 'venta no borrable');
select tests.throws(format($$update public.sales set status = 'voided', voided_at = now(), voided_by = created_by, void_reason = 'prueba' where id = %L$$, :'s1'), '42501', 'anulación fuera de la RPC autorizada rechazada');
begin;
select set_config('app.allow_document_void', 'on', true);
select tests.throws(format($$update public.sales set total = 1, status = 'voided', voided_at = now(), voided_by = created_by, void_reason = 'prueba' where id = %L$$, :'s1'), '42501', 'la anulación no puede alterar importes');
select tests.lives(format($$update public.sales set status = 'voided', voided_at = now(), voided_by = created_by, void_reason = 'Error de digitación' where id = %L$$, :'s1'), 'anulación controlada permitida');
select tests.throws(format($$update public.sales set void_reason = 'otra vez' where id = %L$$, :'s1'), 'P0001', 'no se anula dos veces');
rollback;
select tests.throws(format($$insert into public.sales (store_id, sale_number, invoice_code, client_op_id, sale_type, subtotal, total, paid_amount, credit_amount, created_by) values (%L, 3, 'F-3', gen_random_uuid(), 'credit', 100, 100, 0, 100, 'd0000000-0000-0000-0000-00000000000a')$$, :'st'), '23514', 'venta al crédito sin cliente rechazada');
select tests.throws(format($$insert into public.sales (store_id, sale_number, invoice_code, client_op_id, sale_type, subtotal, total, paid_amount, created_by) values (%L, 4, 'F-4', gen_random_uuid(), 'cash', 100, 100, 90, 'd0000000-0000-0000-0000-00000000000a')$$, :'st'), '23514', 'pagado + crédito debe igualar el total');
select client_op_id as op from public.sales where id = :'s2' \gset
select tests.throws(format($$insert into public.sales (store_id, sale_number, invoice_code, client_op_id, sale_type, subtotal, total, paid_amount, created_by) values (%L, 5, 'F-5', %L, 'cash', 10, 10, 10, 'd0000000-0000-0000-0000-00000000000a')$$, :'st', :'op'), '23505', 'idempotencia: client_op_id repetido rechazado');

-- Caja: un movimiento sobre sesión cerrada se rechaza
select id as reg from public.cash_registers where store_id = :'st' \gset
insert into public.cash_sessions (store_id, register_id, opened_by, opening_amount) values (:'st', :'reg', 'd0000000-0000-0000-0000-00000000000a', 500) returning id as cs \gset
select tests.throws(format($$insert into public.cash_sessions (store_id, register_id, opened_by, opening_amount) values (%L, %L, 'd0000000-0000-0000-0000-00000000000a', 0)$$, :'st', :'reg'), '23505', 'no hay dos sesiones abiertas en la misma caja');
select tests.throws(format($$insert into public.cash_movements (store_id, session_id, movement_type, amount) values (%L, %L, 'expense', -50)$$, :'st', :'cs'), '23514', 'egreso sin descripción rechazado');
select tests.throws(format($$update public.cash_sessions set status = 'closed' where id = %L$$, :'cs'), '42501', 'cierre de caja solo mediante función');
