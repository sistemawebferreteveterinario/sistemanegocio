-- Devolver a la caja un retiro hecho por error: solo el administrador,
-- una sola vez, y el adelanto del empleado se le quita.
select set_config('tests.file', '37_return_withdrawal', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a3710000-0000-0000-0000-00000000000a', 'dueno.devuelve@test.local', '{"full_name":"Dueño Devuelve"}'),
  ('a3710000-0000-0000-0000-00000000000b', 'vende.devuelve@test.local', '{"full_name":"Vende Devuelve"}'),
  ('a3710000-0000-0000-0000-00000000000c', 'otro.devuelve@test.local', '{"full_name":"Otro Devuelve"}');
select public.provision_store('Tienda Devuelve', 'a3710000-0000-0000-0000-00000000000a', 'Dueño Devuelve') as st \gset
select public.provision_store('Tienda Otra Dev', 'a3710000-0000-0000-0000-00000000000c', 'Otro Devuelve') as st2 \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
insert into public.store_members (store_id, user_id, role_id) values (:'st', 'a3710000-0000-0000-0000-00000000000b', :'seller_role');

set role authenticated;
select tests.login('a3710000-0000-0000-0000-00000000000a');
select public.open_cash_session(:'st', :'reg', 1000) as ses \gset
select public.register_cash_movement(:'st', 'expense', 200, 'Almuerzo por error') as w1 \gset
select public.save_employee(:'st', null, 'Ayudante', null, 'day', 300) as emp \gset
select public.employee_take_cash(:'st', :'emp', gen_random_uuid(), 100, 'adelanto') as ch \gset
select cash_movement_id as w2 from public.employee_charges where id = :'ch' \gset
reset role;
select tests.eq(private.cash_expected(:'ses'), 700::numeric, 'antes: 1000 − 200 − 100 = 700');

-- El vendedor no puede devolver.
set role authenticated;
select tests.login('a3710000-0000-0000-0000-00000000000b');
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st', :'w1', 'Error'), '42501', 'vendedor: sin permiso');
-- Otra tienda tampoco.
select tests.login('a3710000-0000-0000-0000-00000000000c');
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st', :'w1', 'Error'), '42501', 'otra tienda: sin permiso');
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st2', :'w1', 'Error'), 'P0002', 'otra tienda: no lo encuentra');

select tests.login('a3710000-0000-0000-0000-00000000000a');
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st', :'w1', ''), '23514', 'pide motivo');
select public.return_cash_withdrawal(:'st', :'w1', 'Se registró por error') as r1 \gset
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st', :'w1', 'Otra vez'), 'P0001', 'solo una vez');
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st', :'r1', 'No sirve'), 'P0001', 'un ingreso no se devuelve');
select tests.eq((select amount from public.cash_movements where id = :'r1'), 200::numeric, 'entran 200 a la caja');
select tests.eq((select movement_type from public.cash_movements where id = :'r1'), 'income', 'como dinero metido');

-- Adelanto del empleado: se devuelve y se le quita el cargo.
select public.return_cash_withdrawal(:'st', :'w2', 'No lo tomó') as r2 \gset
select tests.ok((select voided_at is not null from public.employee_charges where id = :'ch'), 'al empleado se le quita el cargo');
select tests.eq((select count(*) from public.employee_charges where employee_id = :'emp' and voided_at is null and payment_id is null), 0::bigint, 'el empleado no debe nada');
select public.employee_void_cash(:'st', :'ch');
reset role;
select tests.eq((select count(*) from public.cash_movements where session_id = :'ses' and movement_type = 'income'), 2::bigint, 'desde Empleados no entra dinero otra vez');
select tests.eq(private.cash_expected(:'ses'), 1000::numeric, 'la caja vuelve a 1000');
select tests.eq((select count(*) from public.audit_logs where store_id = :'st' and action = 'cash.return'), 2::bigint, 'bitácora');

-- Reportes: lo devuelto ya no cuenta como sacado.
set role authenticated;
select tests.login('a3710000-0000-0000-0000-00000000000a');
select public.register_cash_movement(:'st', 'expense', 50, 'Gasolina') as w3 \gset
reset role;
select private.store_today(:'st') as today \gset
set role authenticated;
select tests.login('a3710000-0000-0000-0000-00000000000a');
select tests.eq((public.cash_withdrawals(:'st', :'today', :'today') ->> 'total')::numeric, 50::numeric, 'reporte: solo cuenta lo que de verdad se sacó');

-- Desde Empleados: devolver un adelanto lo enlaza a su retiro (y no se puede devolver otra vez desde Caja).
select public.employee_take_cash(:'st', :'emp', gen_random_uuid(), 30, 'otro') as ch2 \gset
select cash_movement_id as w4 from public.employee_charges where id = :'ch2' \gset
select public.employee_void_cash(:'st', :'ch2');
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st', :'w4', 'Doble'), 'P0001', 'no se devuelve dos veces por dos caminos');

-- Con la caja cerrada: entra a la caja abierta del administrador; sin caja abierta, avisa.
select public.close_cash_session(:'ses', 950, '') is not null;
select tests.throws(format('select public.return_cash_withdrawal(%L, %s, %L)', :'st', :'w3', 'Error'), 'P0001', 'sin caja abierta: avisa');
select public.open_cash_session(:'st', :'reg', 500) as ses2 \gset
select public.return_cash_withdrawal(:'st', :'w3', 'Era de ayer') as r3 \gset
select tests.eq((select session_id from public.cash_movements where id = :'r3'), :'ses2'::uuid, 'caja cerrada: entra a la caja abierta');
reset role;
select tests.eq(private.cash_expected(:'ses2'), 550::numeric, 'la caja nueva recibe los 50');
