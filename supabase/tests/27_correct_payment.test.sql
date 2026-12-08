-- Corregir un abono: anula el original, registra el corregido con la fecha del
-- original y en las mismas facturas, la deuda y la caja cuadran.
select set_config('tests.file', '27_correct_payment', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2710000-0000-0000-0000-00000000000a', 'dueno.corrige@test.local', '{"full_name":"Dueño Corrige"}'),
  ('a2710000-0000-0000-0000-00000000000b', 'cajero.corrige@test.local', '{"full_name":"Cajero Corrige"}');
select public.provision_store('Tienda Corrige', 'a2710000-0000-0000-0000-00000000000a', 'Dueño Corrige') as st \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta de prueba', 'Banco de prueba');
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select id as cashier_role from public.roles where store_id = :'st' and code = 'seller' \gset
insert into public.store_members (store_id, user_id, role_id) values (:'st', 'a2710000-0000-0000-0000-00000000000b', :'cashier_role');
select private.store_today(:'st') as today \gset

set role authenticated;
select tests.login('a2710000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10), '[]', 100, 5) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Corrige', 5000) returning id as cust \gset
select public.open_cash_session(:'st', :'reg', 0, '') as sess \gset

-- Dos facturas al crédito: A = 50 (vence antes) y B = 30. Abono de 40 en efectivo (va a A).
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5)), '[]', :'cust', 0, null, :'today'::date + 5) ->> 'sale_id' as sale_a \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 3)), '[]', :'cust', 0, null, :'today'::date + 20) ->> 'sale_id' as sale_b \gset
select id as rec_a from public.receivables where sale_id = :'sale_a' \gset
select id as rec_b from public.receivables where sale_id = :'sale_b' \gset
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 40, 'cash') ->> 'payment_id' as pay \gset
reset role;

-- El abono se hizo hace dos días.
set session_replication_role = replica;
update public.customer_payments set created_at = created_at - interval '2 days' where id = :'pay';
set session_replication_role = origin;
select created_at as pay_at from public.customer_payments where id = :'pay' \gset

-- El cajero (sin permiso de anular abonos) no puede corregir.
set role authenticated;
select tests.login('a2710000-0000-0000-0000-00000000000b');
select tests.throws(format('select public.correct_customer_payment(%L, %L, gen_random_uuid(), 25, %L, %L)', :'st', :'pay', 'cash', 'Monto mal'), '42501', 'cajero: sin permiso para corregir');

select tests.login('a2710000-0000-0000-0000-00000000000a');
select tests.throws(format('select public.correct_customer_payment(%L, %L, gen_random_uuid(), 40, %L, %L)', :'st', :'pay', 'cash', 'Sin cambio'), 'P0001', 'sin cambios: no hace nada');
select tests.throws(format('select public.correct_customer_payment(%L, %L, gen_random_uuid(), 25, %L, %L)', :'st', :'pay', 'cash', ''), '23514', 'pide motivo');
select tests.throws(format('select public.correct_customer_payment(%L, %L, gen_random_uuid(), 81, %L, %L)', :'st', :'pay', 'cash', 'Mucho'), 'P0001', 'no supera lo que debe (80)');
select tests.eq((select status from public.customer_payments where id = :'pay'), 'applied', 'tras un error, el original sigue igual');

-- Corregir 40 → 25 en efectivo.
select gen_random_uuid() as op1 \gset
select public.correct_customer_payment(:'st', :'pay', :'op1', 25, 'cash', 'Me equivoqué de monto') as c1 \gset
select (:'c1'::jsonb->>'payment_id') as pay2 \gset
select tests.eq((select status from public.customer_payments where id = :'pay'), 'voided', 'el original queda anulado');
select tests.ok((select void_reason from public.customer_payments where id = :'pay') like 'Corregido: %', 'motivo del original dice «Corregido»');
select tests.eq((select replaces_payment_id from public.customer_payments where id = :'pay2'), :'pay'::uuid, 'el nuevo enlaza al original');
select tests.eq((select created_at from public.customer_payments where id = :'pay2'), :'pay_at'::timestamptz, 'el nuevo conserva la fecha del original');
select tests.eq((select amount from public.customer_payments where id = :'pay2'), 25::numeric, 'monto corregido 25');
select tests.eq((select paid_amount from public.receivables where id = :'rec_a'), 25::numeric, 'factura A: 25 abonado');
select tests.eq((select paid_amount from public.receivables where id = :'rec_b'), 0::numeric, 'factura B: sin abonos');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 55::numeric, 'deuda: 80 - 25 = 55');
select tests.eq((select sum(amount) from public.cash_movements where session_id = :'sess' and reference_type = 'customer_payment'), 25::numeric, 'caja: +40 −40 +25 = 25');

-- Reintento con el mismo identificador: no duplica.
select public.correct_customer_payment(:'st', :'pay', :'op1', 25, 'cash', 'Me equivoqué de monto') as c1b \gset
select tests.eq((:'c1b'::jsonb->>'existing')::boolean, true, 'reintento: devuelve la misma corrección');
select tests.eq((select count(*)::int from public.customer_payments where customer_id = :'cust'), 2, 'reintento: no crea otro abono');

-- El original ya no se puede corregir: se corrige el vigente.
select tests.throws(format('select public.correct_customer_payment(%L, %L, gen_random_uuid(), 30, %L, %L)', :'st', :'pay', 'cash', 'Otra vez'), 'P0001', 'el original ya fue corregido');

-- Reporte del día del abono: muestra el monto corregido; hoy no suma nada.
select public.report_sales(:'st', (:'pay_at'::timestamptz at time zone 'America/Managua')::date, (:'pay_at'::timestamptz at time zone 'America/Managua')::date) as r1 \gset
select tests.eq((:'r1'::jsonb->'collections'->>'total')::numeric, 25::numeric, 'reporte de su día: abono corregido 25');
select public.dashboard_summary(:'st') as d \gset
select tests.eq((:'d'::jsonb->>'payments_today')::numeric, 0::numeric, 'hoy no aparece el abono corregido');

-- Corregir 25 → 70 por transferencia: A queda pagada (50) y el resto (20) va a B.
select public.correct_customer_payment(:'st', :'pay2', gen_random_uuid(), 70, 'transfer', 'Fue más y por transferencia', null, 'T-123') ->> 'payment_id' as pay3 \gset
select tests.eq((select status from public.receivables where id = :'rec_a'), 'paid', 'factura A pagada');
select tests.eq((select paid_amount from public.receivables where id = :'rec_b'), 20::numeric, 'factura B: 20 abonado');
select tests.eq((select balance from public.customer_accounts where customer_id = :'cust'), 10::numeric, 'deuda: 80 - 70 = 10');
select tests.eq((select sum(amount) from public.cash_movements where session_id = :'sess' and reference_type = 'customer_payment'), 0::numeric, 'caja: el efectivo salió (ya no es efectivo)');
select tests.eq((select sum(amount) from public.bank_movements where reference_id = :'pay3'::uuid), 70::numeric, 'banco: entra la transferencia');
select tests.eq((select reference from public.customer_payments where id = :'pay3'), 'T-123', 'guarda la referencia');
select tests.ok(exists (select 1 from public.audit_logs where action = 'payment.correct' and entity_id = :'pay3'), 'queda en la bitácora');

-- Abonos de más de 30 días: no se corrigen.
reset role;
set session_replication_role = replica;
update public.customer_payments set created_at = now() - interval '31 days' where id = :'pay3';
set session_replication_role = origin;
set role authenticated;
select tests.login('a2710000-0000-0000-0000-00000000000a');
select tests.throws(format('select public.correct_customer_payment(%L, %L, gen_random_uuid(), 60, %L, %L)', :'st', :'pay3', 'transfer', 'Viejo'), 'P0001', 'más de 30 días: no se corrige');
reset role;
