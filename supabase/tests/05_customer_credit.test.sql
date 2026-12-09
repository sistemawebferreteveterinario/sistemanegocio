-- =====================================================================
-- Fase 4 · Clientes, créditos y abonos: gestión de crédito con permisos,
-- abonos FIFO / dirigidos, idempotencia, caja, anulación, aislamiento.
-- =====================================================================
select set_config('tests.file', '05_customer_credit', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('40000000-0000-0000-0000-00000000000a', 'admin.cred@test.local', '{"full_name":"Admin C"}'),
  ('40000000-0000-0000-0000-00000000000b', 'vendedor.cred@test.local', '{"full_name":"Vendedor C"}'),
  ('50000000-0000-0000-0000-00000000000a', 'admin.cred2@test.local', '{"full_name":"Admin D"}');
select public.provision_store('Tienda C', '40000000-0000-0000-0000-00000000000a', 'Admin C') as st \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta de prueba', 'Banco de prueba');  -- cobros con tarjeta/transferencia
select public.provision_store('Tienda D', '50000000-0000-0000-0000-00000000000a', 'Admin D') as st_d \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', '40000000-0000-0000-0000-00000000000b', :'seller_role', '40000000-0000-0000-0000-00000000000a') \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

set role authenticated;

-- ---------------------------------------------------------------------
-- Gestión de clientes y crédito
-- ---------------------------------------------------------------------
select tests.login('40000000-0000-0000-0000-00000000000b');
select tests.throws(format($$insert into public.customers (store_id, full_name) values (%L, 'Sin permiso')$$, :'st'), '42501', 'vendedor no crea clientes (sin customers.manage)');

select tests.login('40000000-0000-0000-0000-00000000000a');
insert into public.customers (store_id, full_name, phone, credit_limit, credit_days) values (:'st', 'María López', '8888-1111', 2000, 15) returning id as cust \gset
insert into public.customers (store_id, full_name) values (:'st', 'Sin Deuda') returning id as cust_zero \gset
select tests.eq((select balance from public.v_customer_list where id = :'cust'), 0::numeric(14,2), 'cliente nuevo con saldo 0');
select tests.eq((select available_credit from public.v_customer_list where id = :'cust'), 2000::numeric(14,2), 'crédito disponible = límite');

-- Ventas al crédito: 300 (vence en 15 días) y 500 (vence en 5 días)
select public.create_product(:'st', jsonb_build_object('name', 'Desparasitante', 'base_unit_id', :'und', 'base_price', 100), '[]', 100, 60) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
select public.open_cash_session(:'st', :'reg', 0) as ses_admin \gset
select private_today as today from (select (now() at time zone 'America/Managua')::date as private_today) x \gset
select (public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 3)), '[]', :'cust')->>'sale_id') as s1 \gset
select (public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5)), '[]', :'cust', 0, null, (:'today'::date + 5))->>'sale_id') as s2 \gset
select id as r1 from public.receivables where sale_id = :'s1' \gset
select id as r2 from public.receivables where sale_id = :'s2' \gset
select tests.eq((select balance from public.v_customer_list where id = :'cust'), 800::numeric(14,2), 'saldo 800 tras dos ventas al crédito');
select tests.eq((select open_invoices from public.v_customer_list where id = :'cust'), 2, 'dos facturas pendientes');
select tests.eq((select is_overdue from public.v_customer_list where id = :'cust'), false, 'aún no está en mora');

-- ---------------------------------------------------------------------
-- Abonos del vendedor (asignado a la Caja 2, que está cerrada)
-- ---------------------------------------------------------------------
reset role;
insert into public.cash_registers (store_id, name) values (:'st', 'Caja 2') returning id as reg2 \gset
update public.store_members set cash_register_id = :'reg2' where store_id = :'st' and user_id = '40000000-0000-0000-0000-00000000000b';
set role authenticated;
select tests.login('40000000-0000-0000-0000-00000000000b');
update public.customers set credit_limit = 99999 where id = :'cust';
select tests.eq((select credit_limit from public.customers where id = :'cust'), 2000::numeric(14,2), 'vendedor no modifica el límite de crédito');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 100, 'cash')$$, :'st', :'cust'),
  'CASH_SESSION_REQUIRED', 'abono en efectivo exige caja abierta');
reset role;
insert into public.cash_open_permits (store_id, user_id, work_date) values (:'st', '40000000-0000-0000-0000-00000000000b', private.store_today(:'st'));
set role authenticated;
select tests.login('40000000-0000-0000-0000-00000000000b');
select public.open_cash_session(:'st', :'reg2', 100) as ses \gset

select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 50, 'cash')$$, :'st', :'cust_zero'), 'NO_BALANCE', 'cliente sin deuda no recibe abonos');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 900, 'cash')$$, :'st', :'cust'), 'AMOUNT_EXCEEDS_BALANCE', 'abono mayor al saldo rechazado');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 10.555, 'cash')$$, :'st', :'cust'), '23514', 'monto con más de 2 decimales rechazado');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 10, 'cheque')$$, :'st', :'cust'), '23514', 'forma de pago inválida');

-- Abono FIFO de 600: cubre la factura que vence primero (500) y 100 de la otra
select public.register_customer_payment(:'st', '60000000-0000-0000-0000-000000000001', :'cust', 600, 'cash', null, 'Abono quincenal') as p1 \gset
select (:'p1'::jsonb->>'payment_id') as pay1 \gset
select tests.eq((:'p1'::jsonb->>'balance_after')::numeric, 200::numeric, 'saldo después del abono: 200');
select tests.eq((select status || '|' || paid_amount from public.receivables where id = :'r2'), 'paid|500.00', 'factura que vence primero queda pagada');
select tests.eq((select status || '|' || paid_amount from public.receivables where id = :'r1'), 'open|100.00', 'la otra factura queda con abono parcial');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 200::numeric(14,2), 'saldo del libro mayor: 200');
select tests.eq((select count(*) from public.payment_allocations where payment_id = :'pay1'), 2::bigint, 'abono distribuido en dos facturas');
select tests.eq((public.get_my_cash_session(:'st')->>'cash_payments')::numeric, 600::numeric, 'abono en efectivo entra a la caja del vendedor');
select tests.eq((select payment_number from public.customer_payments where id = :'pay1'), 1::bigint, 'recibo consecutivo 1');

-- Idempotencia
select tests.eq((public.register_customer_payment(:'st', '60000000-0000-0000-0000-000000000001', :'cust', 600, 'cash')->>'existing')::boolean, true, 'reintento devuelve el abono existente');
select tests.eq((select count(*) from public.customer_payments where customer_id = :'cust'), 1::bigint, 'no se duplicó el abono');

-- Abono por transferencia dirigido a una factura
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 50, 'transfer', 'TRX-1', null, jsonb_build_array(jsonb_build_object('receivable_id', %L, 'amount', 50)))$$, :'st', :'cust', :'r2'),
  '23514', 'no se aplica a una factura ya pagada');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 50, 'transfer', 'TRX-1', null, jsonb_build_array(jsonb_build_object('receivable_id', %L, 'amount', 40)))$$, :'st', :'cust', :'r1'),
  '23514', 'la suma aplicada debe coincidir con el abono');
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 50, 'transfer', 'TRX-1', null, jsonb_build_array(jsonb_build_object('receivable_id', :'r1', 'amount', 50))) as p2 \gset
select (:'p2'::jsonb->>'payment_id') as pay2 \gset
select tests.eq((select paid_amount from public.receivables where id = :'r1'), 150::numeric(14,2), 'abono dirigido aplicado a la factura indicada');
select tests.eq((public.get_my_cash_session(:'st')->>'cash_payments')::numeric, 600::numeric, 'la transferencia no entra a la caja');

-- Escritura directa bloqueada
select tests.throws(format($$update public.receivables set paid_amount = 300 where id = %L$$, :'r1'), '42501', 'no se modifica una factura por fuera de los abonos');
select tests.throws(format($$insert into public.customer_payments (store_id, payment_number, client_op_id, customer_id, amount, method, balance_before, balance_after, created_by) values (%L, 99, gen_random_uuid(), %L, 1, 'card', 0, 0, auth.uid())$$, :'st', :'cust'), '42501', 'no se insertan abonos directamente');

-- ---------------------------------------------------------------------
-- Anulación de abonos
-- ---------------------------------------------------------------------
select tests.throws(format($$select public.void_customer_payment(%L, %L, 'error')$$, :'st', :'pay1'), '42501', 'vendedor no anula abonos (sin payments.void)');
select tests.throws(format($$select public.void_sale(%L, %L, 'prueba')$$, :'st', :'s2'), '42501', 'vendedor no anula ventas');

select tests.login('40000000-0000-0000-0000-00000000000a');
select tests.throws(format($$select public.void_sale(%L, %L, 'prueba')$$, :'st', :'s2'), 'SALE_HAS_PAYMENTS', 'venta con abonos no se anula');
select tests.throws(format($$select public.void_customer_payment(%L, %L, 'x')$$, :'st', :'pay1'), '23514', 'motivo obligatorio');
select public.void_customer_payment(:'st', :'pay1', 'Abono registrado por error');
select tests.eq((select status from public.customer_payments where id = :'pay1'), 'voided', 'abono anulado');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 750::numeric(14,2), 'saldo restaurado: 800 − 50 = 750');
select tests.eq((select status || '|' || paid_amount from public.receivables where id = :'r2'), 'open|0.00', 'factura vuelve a quedar abierta');
select tests.eq((select paid_amount from public.receivables where id = :'r1'), 50::numeric(14,2), 'se revierte solo lo aplicado por el abono anulado');
select tests.eq((public.get_my_cash_session(:'st')->>'refunds')::numeric, -600::numeric, 'devolución del efectivo registrada en la caja de quien anula');
select tests.throws(format($$select public.void_customer_payment(%L, %L, 'otra vez')$$, :'st', :'pay1'), 'P0001', 'no se anula dos veces');
select tests.eq((select count(*) from public.customer_account_movements where customer_id = :'cust'), 5::bigint, 'libro mayor: 2 cargos, 2 abonos y 1 reversión');
select tests.eq((select string_agg(movement_type || ':' || balance_after, ',' order by id) from public.customer_account_movements where customer_id = :'cust'),
  'charge:300.00,charge:800.00,payment:200.00,payment:150.00,payment_void:750.00', 'secuencia del estado de cuenta');
select tests.ok(exists (select 1 from public.audit_logs where action = 'payment.void' and entity_id = :'pay1'), 'anulación auditada');

-- Ahora la venta sin abonos sí se anula
select public.void_sale(:'st', :'s2', 'Devolución de mercadería');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 250::numeric(14,2), 'anular la venta de 500 deja saldo 250');

-- Gestión de crédito por el administrador
update public.customers set credit_blocked = true where id = :'cust';
select tests.eq((select credit_blocked from public.v_customer_list where id = :'cust'), true, 'admin bloquea el crédito');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), '[]', %L)$$, :'st', :'pu', :'cust'), 'CREDIT_BLOCKED', 'cliente bloqueado no compra al crédito');
select tests.ok((select count(*) from public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 250, 'card', 'POS-1')) = 1, 'cliente bloqueado sí puede abonar');
select tests.eq((select balance from public.v_customer_list where id = :'cust'), 0::numeric(14,2), 'deuda saldada');
select tests.eq((select open_invoices from public.v_customer_list where id = :'cust'), 0, 'sin facturas pendientes');

-- ---------------------------------------------------------------------
-- Aislamiento
-- ---------------------------------------------------------------------
select tests.login('50000000-0000-0000-0000-00000000000a');
select tests.eq((select count(*) from public.v_customer_list where store_id = :'st'), 0::bigint, 'admin D no ve clientes de la tienda C');
select tests.eq((select count(*) from public.customer_payments where store_id = :'st'), 0::bigint, 'admin D no ve abonos de la tienda C');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 1, 'card')$$, :'st', :'cust'), '42501', 'admin D no abona en la tienda C');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 1, 'card')$$, :'st_d', :'cust'), 'P0002', 'cliente de otra tienda no encontrado');
select tests.throws(format($$select public.void_customer_payment(%L, %L, 'intento')$$, :'st', :'pay2'), '42501', 'admin D no anula abonos de la tienda C');
reset role;
