-- =====================================================================
-- Dinero sacado de caja (se descuenta de la ganancia)
-- =====================================================================
select set_config('tests.file', '32_cash_withdrawals', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('fb000000-0000-0000-0000-00000000000a', 'dueno.retiro@test.local', '{"full_name":"Dueño Retiro"}'),
  ('fb000000-0000-0000-0000-00000000000b', 'caja-b@retiro.invalid', '{"full_name":"Caja B"}'),
  ('fb100000-0000-0000-0000-00000000000a', 'ajeno.retiro@test.local', '{"full_name":"Ajeno"}');
select public.provision_store('Tienda Retiro', 'fb000000-0000-0000-0000-00000000000a', 'Dueño Retiro') as st \gset
select public.provision_store('Tienda Ajena Retiro', 'fb100000-0000-0000-0000-00000000000a', 'Ajeno') as st2 \gset
select public.svc_create_pin_member(:'st', 'fb000000-0000-0000-0000-00000000000b', 'fb000000-0000-0000-0000-00000000000a',
  'Caja B', '2591', false, array['sales.create','cash.operate']) as cb \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta Retiro', 'Banco') returning id as acc \gset

set role authenticated;
select tests.login('fb000000-0000-0000-0000-00000000000a');
select private_today as today from (select (now() at time zone 'America/Managua')::date as private_today) x \gset
select public.open_cash_session(:'st', :'reg', 2000) \gset
select public.create_product(:'st', jsonb_build_object('name', 'Bolsa', 'base_unit_id', :'und', 'base_price', 10), '[]', 0, 5) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset

-- Cuentan: sacar dinero con motivo
select public.register_cash_movement(:'st', 'expense', 150, 'Almuerzo del dueño', gen_random_uuid()) \gset
select public.register_cash_movement(:'st', 'expense', 50, 'Pago de flete', gen_random_uuid()) \gset
-- No cuentan: meter dinero, compra pagada con caja, depósito al banco
select public.register_cash_movement(:'st', 'income', 300, 'Sencillo adicional', gen_random_uuid()) \gset
select public.create_purchase(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 10, 'unit_cost', 5)),
  null, null, null, null, true) \gset
select public.deposit_cash_to_bank(:'st', :'acc', 400, null, gen_random_uuid()) \gset

select public.cash_withdrawals(:'st', :'today', :'today') as w \gset
select tests.eq((:'w'::jsonb->>'total')::numeric, 200::numeric, 'solo cuenta lo sacado con motivo: 150 + 50');
select tests.eq((:'w'::jsonb->>'count')::int, 2, 'dos retiros');
select tests.eq((:'w'::jsonb->'list'->0->>'cashier'), 'Dueño Retiro', 'dice quién lo sacó');
select tests.ok((:'w'::jsonb->'list') @> '[{"description":"Almuerzo del dueño"}]'::jsonb, 'incluye el motivo');
select tests.eq((:'w'::jsonb->'by_day'->0->>'total')::numeric, 200::numeric, 'total por día');
select tests.eq((public.cash_withdrawals(:'st', (:'today'::date - 3), (:'today'::date - 1))->>'total')::numeric, 0::numeric, 'otro periodo: nada');

-- «De lo vendido»: se saca de caja, pero no se resta de la ganancia
select public.register_cash_movement(:'st', 'expense', 80, 'Pago de luz con lo vendido', gen_random_uuid(), false) \gset
select public.cash_withdrawals(:'st', :'today', :'today') as w2 \gset
select tests.eq((:'w2'::jsonb->>'total')::numeric, 280::numeric, 'total sacado: 150 + 50 + 80');
select tests.eq((:'w2'::jsonb->>'profit_total')::numeric, 200::numeric, 'de la ganancia: 150 + 50');
select tests.eq((:'w2'::jsonb->>'sales_total')::numeric, 80::numeric, 'de lo vendido: 80');
select tests.ok((:'w2'::jsonb->'list') @> '[{"description":"Pago de luz con lo vendido","from_profit":false}]'::jsonb, 'la lista dice de dónde salió');
select tests.eq((select from_profit from public.cash_movements where store_id = :'st' and description = 'Almuerzo del dueño'), true, 'por omisión: de la ganancia');
select tests.eq((select from_profit from public.cash_movements where store_id = :'st' and description = 'Sencillo adicional'), true, 'meter dinero no cambia nada');

-- Sin permiso de reportes: no lo ve
select tests.login('fb000000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.cash_withdrawals(%L, %L, %L)$q$, :'st', :'today', :'today'), '42501', 'cajera sin reportes: no lo ve');
-- Otra tienda: no lo ve
select tests.login('fb100000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.cash_withdrawals(%L, %L, %L)$q$, :'st', :'today', :'today'), '42501', 'otra tienda: no lo ve');
reset role;
