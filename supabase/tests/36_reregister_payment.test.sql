-- Volver a registrar un abono anulado: recibo nuevo con fecha de hoy,
-- enlazado al anulado, una sola vez; la deuda baja otra vez.
select set_config('tests.file', '36_reregister_payment', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a3610000-0000-0000-0000-00000000000a', 'dueno.rereg@test.local', '{"full_name":"Dueño Rereg"}'),
  ('a3610000-0000-0000-0000-00000000000c', 'otro.rereg@test.local', '{"full_name":"Otro Rereg"}');
select public.provision_store('Tienda Rereg', 'a3610000-0000-0000-0000-00000000000a', 'Dueño Rereg') as st \gset
select public.provision_store('Tienda Otra', 'a3610000-0000-0000-0000-00000000000c', 'Otro Rereg') as st2 \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

set role authenticated;
select tests.login('a3610000-0000-0000-0000-00000000000a');
select public.create_product(:'st', jsonb_build_object('name', 'Maíz', 'base_unit_id', :'lb', 'base_price', 10), '[]', 100, 5) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Rereg', 5000) returning id as cust \gset
select public.open_cash_session(:'st', :'reg', 0, '') as sess \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 8)), '[]', :'cust', 0, null, null) ->> 'sale_id' as sale \gset
select public.register_customer_payment(:'st', gen_random_uuid(), :'cust', 30, 'cash') ->> 'payment_id' as pay \gset
select tests.throws(format('select public.reregister_customer_payment(%L, %L, gen_random_uuid(), 30, %L)', :'st', :'pay', 'cash'), 'P0001', 'un abono vigente no se vuelve a registrar');
select public.void_customer_payment(:'st', :'pay', 'Anulado por error');
select tests.eq((select balance from public.receivables where sale_id = :'sale'), 80::numeric, 'anulado: la deuda vuelve a 80');
reset role;

set session_replication_role = replica;
update public.customer_payments set created_at = created_at - interval '2 days' where id = :'pay';
set session_replication_role = origin;

-- Otra tienda no puede.
set role authenticated;
select tests.login('a3610000-0000-0000-0000-00000000000c');
select tests.throws(format('select public.reregister_customer_payment(%L, %L, gen_random_uuid(), 30, %L)', :'st', :'pay', 'cash'), '42501', 'otra tienda: sin permiso');
select tests.throws(format('select public.reregister_customer_payment(%L, %L, gen_random_uuid(), 30, %L)', :'st2', :'pay', 'cash'), 'P0002', 'otra tienda: no encuentra el abono');

select tests.login('a3610000-0000-0000-0000-00000000000a');
select tests.throws(format('select public.reregister_customer_payment(%L, %L, gen_random_uuid(), 81, %L)', :'st', :'pay', 'cash'), 'P0001', 'no supera la deuda');
select gen_random_uuid() as op \gset
select public.reregister_customer_payment(:'st', :'pay', :'op', 30, 'cash') as res \gset
select (:'res'::jsonb ->> 'payment_id') as pay2 \gset
select tests.eq((:'res'::jsonb ->> 'existing')::boolean, false, 'registrado');
select tests.eq((select replaces_payment_id from public.customer_payments where id = :'pay2'), :'pay'::uuid, 'enlazado al anulado');
select tests.ok((select created_at > now() - interval '1 hour' from public.customer_payments where id = :'pay2'), 'con fecha de hoy');
select tests.eq((select balance from public.receivables where sale_id = :'sale'), 50::numeric, 'la deuda baja otra vez a 50');
select tests.eq((select count(*) from public.cash_movements where session_id = :'sess' and reference_id = :'pay2'::uuid), 1::bigint, 'entra a la caja');
select tests.eq(((public.reregister_customer_payment(:'st', :'pay', :'op', 30, 'cash')) ->> 'payment_id'), :'pay2', 'reintento: mismo abono');
select tests.throws(format('select public.reregister_customer_payment(%L, %L, gen_random_uuid(), 30, %L)', :'st', :'pay', 'cash'), 'P0001', 'solo una vez');
reset role;
select tests.eq((select count(*) from public.audit_logs where entity_id = :'pay2' and action = 'payment.reregister'), 1::bigint, 'bitácora');
