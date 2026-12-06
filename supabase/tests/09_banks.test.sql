-- =====================================================================
-- Bancos: cuentas, cobros con tarjeta/transferencia, reversos,
-- movimientos manuales y depósito de efectivo de la caja.
-- =====================================================================
select set_config('tests.file', '09_banks', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('b2000000-0000-0000-0000-00000000000a', 'admin.banco@test.local', '{"full_name":"Admin Banco"}'),
  ('b2000000-0000-0000-0000-00000000000b', 'vendedor.banco@test.local', '{"full_name":"Vendedor Banco"}'),
  ('b3000000-0000-0000-0000-00000000000a', 'admin.banco2@test.local', '{"full_name":"Admin Banco 2"}');
select public.provision_store('Tienda Banco', 'b2000000-0000-0000-0000-00000000000a', 'Admin Banco') as st \gset
select public.provision_store('Tienda Banco 2', 'b3000000-0000-0000-0000-00000000000a', 'Admin Banco 2') as st2 \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', 'b2000000-0000-0000-0000-00000000000b', :'seller_role', 'b2000000-0000-0000-0000-00000000000a') \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

select tests.ok(exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.store_id = :'st' and r.code = 'admin' and rp.permission_code = 'banks.manage'), 'administrador nuevo recibe permisos de bancos');
select tests.ok(not exists (select 1 from public.role_permissions where role_id = :'seller_role' and permission_code like 'banks.%'), 'vendedor no tiene permisos de bancos');

set role authenticated;
select tests.login('b2000000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado', 'base_unit_id', :'lb', 'base_price', 20), '[]', 500, 12) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
select public.open_cash_session(:'st', :'reg', 1000) as ses \gset

-- Sin cuentas no se cobra con tarjeta
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method', 'card', 'amount', 20)))$$, :'st', :'pu'),
  'BANK_ACCOUNT_REQUIRED', 'sin cuenta bancaria no se cobra con tarjeta');

-- Cuentas
insert into public.bank_accounts (store_id, name, bank_name, account_number, opening_balance, accepts_card, accepts_transfer)
  values (:'st', 'BAC córdobas', 'BAC', '3510-0001', 5000, true, true) returning id as bac \gset
select tests.throws(format($$insert into public.bank_accounts (store_id, name, bank_name) values (%L, 'bac córdobas ', 'BAC')$$, :'st'), '23505', 'nombre de cuenta único');
select tests.throws(format($$insert into public.bank_accounts (store_id, name, bank_name, account_number) values (%L, 'Otra', 'Banco', '<script>')$$, :'st'), '23514', 'número de cuenta con caracteres inválidos');

-- Una sola cuenta: se usa sola
select public.create_sale(:'st', 'b4000000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 10)),
  jsonb_build_array(jsonb_build_object('method', 'card', 'amount', 150, 'reference', 'AUT-77'), jsonb_build_object('method', 'cash', 'amount', 50))) as s1 \gset
select (:'s1'::jsonb->>'sale_id') as sale1 \gset
select tests.eq((select bank_account_id from public.sale_payments where sale_id = :'sale1' and method = 'card'), :'bac'::uuid, 'pago con tarjeta asignado a la única cuenta');
select tests.eq((select amount from public.bank_movements where reference_id = :'sale1' and movement_type = 'sale'), 150::numeric(14,2), 'la tarjeta entra al banco');
select tests.ok((select description like 'Venta % · tarjeta · ref. AUT-77' from public.bank_movements where reference_id = :'sale1'), 'descripción con factura, medio y referencia');
select tests.eq((public.get_my_cash_session(:'st')->>'cash_sales')::numeric, 50::numeric, 'solo el efectivo entra a la caja');
select tests.eq((select bank_account_id from public.sale_payments where sale_id = :'sale1' and method = 'cash'), null::uuid, 'el efectivo no va a banco');

-- Dos cuentas: hay que elegir o tener predeterminada
insert into public.bank_accounts (store_id, name, bank_name, accepts_card, accepts_transfer)
  values (:'st', 'Banpro transferencias', 'Banpro', false, true) returning id as banpro \gset
insert into public.bank_accounts (store_id, name, bank_name, accepts_card, accepts_transfer)
  values (:'st', 'Lafise', 'Lafise', true, true) returning id as lafise \gset
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method', 'transfer', 'amount', 20)))$$, :'st', :'pu'),
  'BANK_ACCOUNT_REQUIRED', 'con varias cuentas hay que elegir');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method', 'card', 'amount', 20, 'bank_account_id', %L)))$$, :'st', :'pu', :'banpro'),
  'BANK_ACCOUNT_INVALID', 'cuenta que no acepta tarjeta rechazada');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', %L, 'quantity', 1)), jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 20, 'bank_account_id', %L)))$$, :'st', :'pu', :'bac'),
  '23514', 'el efectivo no se asigna a un banco');
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5)),
  jsonb_build_array(jsonb_build_object('method', 'transfer', 'amount', 100, 'bank_account_id', :'banpro'))) as s2 \gset
select (:'s2'::jsonb->>'sale_id') as sale2 \gset
select tests.eq((select account_id from public.bank_movements where reference_id = :'sale2'), :'banpro'::uuid, 'transferencia a la cuenta elegida');

update public.business_settings set default_transfer_account_id = :'lafise' where store_id = :'st';
select tests.throws(format($$update public.business_settings set default_card_account_id = %L where store_id = %L$$, :'banpro', :'st'), '23514', 'predeterminada de tarjeta debe aceptar tarjeta');
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2)),
  jsonb_build_array(jsonb_build_object('method', 'transfer', 'amount', 40))) as s3 \gset
select tests.eq((select account_id from public.bank_movements where reference_id = (:'s3'::jsonb->>'sale_id')::uuid), :'lafise'::uuid, 'sin elegir se usa la predeterminada');

-- Anular venta revierte el banco
select public.void_sale(:'st', :'sale1', 'Cliente devolvió la mercadería');
select tests.eq((select amount from public.bank_movements where reference_id = :'sale1' and movement_type = 'sale_void'), -150::numeric(14,2), 'anulación revierte lo cobrado con tarjeta');
select tests.eq((select sum(amount) from public.bank_movements where reference_id = :'sale1'), 0::numeric, 'neto de la venta anulada en banco: 0');

-- Abono por transferencia
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Banco', 5000) returning id as cust \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 30)), '[]', :'cust') \gset
select public.register_customer_payment(:'st', 'b4000000-0000-0000-0000-000000000002', :'cust', 250, 'transfer', 'TRX-9', null, null, :'banpro') as p1 \gset
select (:'p1'::jsonb->>'payment_id') as pay1 \gset
select tests.eq((select amount from public.bank_movements where reference_id = :'pay1' and movement_type = 'customer_payment'), 250::numeric(14,2), 'abono por transferencia entra al banco');
select tests.eq((select account_id from public.bank_movements where reference_id = :'pay1'), :'banpro'::uuid, 'abono en la cuenta elegida');
select tests.eq((public.get_my_cash_session(:'st')->>'cash_payments')::numeric, 0::numeric, 'el abono por transferencia no entra a la caja');
select tests.throws(format($$select public.register_customer_payment(%L, gen_random_uuid(), %L, 10, 'cash', null, null, null, %L)$$, :'st', :'cust', :'bac'), '23514', 'abono en efectivo no va a banco');
select public.void_customer_payment(:'st', :'pay1', 'Transferencia rechazada por el banco');
select tests.eq((select amount from public.bank_movements where reference_id = :'pay1' and movement_type = 'payment_void'), -250::numeric(14,2), 'anular el abono revierte el banco');

-- Movimientos manuales
select public.register_bank_movement(:'st', :'bac', 'fee', 35.5, 'Comisión mensual POS', 'b4000000-0000-0000-0000-000000000003') as m1 \gset
select tests.eq(public.register_bank_movement(:'st', :'bac', 'fee', 35.5, 'Comisión mensual POS', 'b4000000-0000-0000-0000-000000000003'), :'m1'::bigint, 'reintento no duplica el movimiento');
select tests.eq((select amount from public.bank_movements where id = :'m1'::bigint), -35.50::numeric(14,2), 'comisión resta del saldo');
select tests.throws(format($$select public.register_bank_movement(%L, %L, 'sale', 10, 'Intento', gen_random_uuid())$$, :'st', :'bac'), '23514', 'no se registran ventas a mano');
select tests.throws(format($$select public.register_bank_movement(%L, %L, 'deposit', 10, 'x', gen_random_uuid())$$, :'st', :'bac'), '23514', 'descripción obligatoria');
select tests.throws(format($$select public.register_bank_movement(%L, %L, 'deposit', 10, 'Depósito', null)$$, :'st', :'bac'), '22023', 'identificador de operación obligatorio');

-- Depósito de efectivo de la caja
select public.deposit_cash_to_bank(:'st', :'bac', 600, 'Depósito del día', 'b4000000-0000-0000-0000-000000000004') as d1 \gset
select tests.eq(public.deposit_cash_to_bank(:'st', :'bac', 600, 'Depósito del día', 'b4000000-0000-0000-0000-000000000004'), :'d1'::bigint, 'reintento del depósito no lo duplica');
select tests.eq((select count(*) from public.cash_movements where client_op_id = 'b4000000-0000-0000-0000-000000000004'), 1::bigint, 'un solo egreso de caja');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 1000 + 50 - 50 - 600::numeric, 'la caja baja con el depósito (y con la anulación en efectivo)');
select tests.eq((select amount from public.bank_movements where id = :'d1'::bigint), 600::numeric(14,2), 'el banco sube con el depósito');
select tests.throws(format($$select public.deposit_cash_to_bank(%L, %L, 99999, 'Demasiado', gen_random_uuid())$$, :'st', :'bac'), 'INSUFFICIENT_CASH', 'no se deposita más efectivo del que hay');

-- Resumen
select tests.eq((select (x->>'balance')::numeric from jsonb_array_elements(public.bank_accounts_summary(:'st')) x where x->>'id' = :'bac'), 5000 + 150 - 150 - 35.5 + 600::numeric, 'saldo BAC: inicial + movimientos');
select tests.eq((select (x->>'is_default_transfer')::boolean from jsonb_array_elements(public.bank_accounts_summary(:'st')) x where x->>'id' = :'lafise'), true, 'resumen marca la predeterminada');

-- Escrituras prohibidas
select tests.throws(format($$insert into public.bank_movements (store_id, account_id, movement_type, amount) values (%L, %L, 'deposit', 1000000)$$, :'st', :'bac'), '42501', 'no se insertan movimientos directamente');
select tests.throws(format($$update public.bank_movements set amount = 1 where id = %L$$, :'m1'), '42501', 'movimientos inmutables');
select tests.throws(format($$delete from public.bank_accounts where id = %L$$, :'bac'), '42501', 'las cuentas no se borran');
select tests.throws(format($$update public.bank_accounts set opening_balance = 999999 where id = %L$$, :'bac'), '42501', 'el saldo inicial no se cambia después');
update public.bank_accounts set active = false where id = :'lafise';
select tests.throws(format($$select public.register_bank_movement(%L, %L, 'deposit', 10, 'Depósito', gen_random_uuid())$$, :'st', :'lafise'), '23514', 'cuenta inactiva no recibe movimientos');

-- Vendedor: ve cuentas activas para cobrar, no saldos ni movimientos
select tests.login('b2000000-0000-0000-0000-00000000000b');
select tests.eq((select count(*) from public.bank_accounts where store_id = :'st'), 2::bigint, 'vendedor ve solo cuentas activas (para elegir destino)');
select tests.eq((select count(*) from public.bank_movements where store_id = :'st'), 0::bigint, 'vendedor no ve movimientos bancarios');
select tests.throws(format($$select public.bank_accounts_summary(%L)$$, :'st'), '42501', 'vendedor no ve saldos');
select tests.throws(format($$select public.register_bank_movement(%L, %L, 'withdrawal', 10, 'Retiro', gen_random_uuid())$$, :'st', :'bac'), '42501', 'vendedor no registra movimientos bancarios');
select tests.throws(format($$select public.deposit_cash_to_bank(%L, %L, 10, 'Depósito', gen_random_uuid())$$, :'st', :'bac'), '42501', 'vendedor no deposita al banco');
select tests.throws(format($$insert into public.bank_accounts (store_id, name, bank_name) values (%L, 'Mía', 'Banco')$$, :'st'), '42501', 'vendedor no crea cuentas');

-- Otro negocio
select tests.login('b3000000-0000-0000-0000-00000000000a');
select tests.eq((select count(*) from public.bank_accounts where store_id = :'st'), 0::bigint, 'otro negocio no ve las cuentas');
select tests.throws(format($$select public.bank_accounts_summary(%L)$$, :'st'), '42501', 'otro negocio no ve saldos');
select tests.throws(format($$select public.create_sale(%L, gen_random_uuid(), '[]', jsonb_build_array(jsonb_build_object('method', 'card', 'amount', 1, 'bank_account_id', %L)))$$, :'st2', :'bac'), null, 'no se usa una cuenta de otro negocio');
reset role;
