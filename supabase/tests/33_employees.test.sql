-- =====================================================================
-- Empleados: asistencia, productos y dinero que llevan, pago y ganancia final
-- =====================================================================
select set_config('tests.file', '33_employees', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('fc000000-0000-0000-0000-00000000000a', 'dueno.emp@test.local', '{"full_name":"Dueño Emp"}'),
  ('fc000000-0000-0000-0000-00000000000b', 'caja-b@emp.invalid', '{"full_name":"Caja Emp"}'),
  ('fc100000-0000-0000-0000-00000000000a', 'ajeno.emp@test.local', '{"full_name":"Ajeno"}');
select public.provision_store('Tienda Emp', 'fc000000-0000-0000-0000-00000000000a', 'Dueño Emp') as st \gset
select public.provision_store('Tienda Ajena Emp', 'fc100000-0000-0000-0000-00000000000a', 'Ajeno') as st2 \gset
select public.svc_create_pin_member(:'st', 'fc000000-0000-0000-0000-00000000000b', 'fc000000-0000-0000-0000-00000000000a',
  'Caja Emp', '2601', false, array['sales.create','cash.operate']) as cb \gset
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

select tests.ok(exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
  where r.store_id = :'st' and r.code = 'admin' and rp.permission_code = 'employees.manage'), 'el administrador maneja empleados');

set role authenticated;
select tests.login('fc000000-0000-0000-0000-00000000000a');
select private_today as today from (select (now() at time zone 'America/Managua')::date as private_today) x \gset
select public.save_employee(:'st', null, 'Juan Ayudante', '8888-1234', 'day', 300) as emp \gset
select tests.throws(format($q$select public.save_employee(%L, null, ' ', null, 'day', 300)$q$, :'st'), '23514', 'nombre vacío rechazado');
select tests.throws(format($q$select public.save_employee(%L, null, 'X Y', null, 'year', 300)$q$, :'st'), '23514', 'forma de pago no válida');
select tests.throws(format($q$select public.save_employee(%L, null, 'X Y', null, 'day', -1)$q$, :'st'), '23514', 'monto negativo rechazado');

-- Asistencia
select tests.ok(public.set_employee_attendance(:'st', :'emp', :'today', true), 'marca que vino hoy');
select public.set_employee_attendance(:'st', :'emp', (:'today'::date - 1), true) \gset
select public.set_employee_attendance(:'st', :'emp', :'today', true) \gset
select tests.eq((select count(*)::int from public.employee_attendance where employee_id = :'emp'), 2, 'marcar dos veces el mismo día no duplica');
select tests.throws(format($q$select public.set_employee_attendance(%L, %L, %L, true)$q$, :'st', :'emp', (:'today'::date + 1)), '22023', 'no se marca un día futuro');

-- Sin caja abierta no lleva nada
select public.create_product(:'st', jsonb_build_object('name', 'Gaseosa', 'base_unit_id', :'und', 'base_price', 25), '[]', 50, 15) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
select tests.throws(format($q$select public.employee_take_cash(%L, %L, gen_random_uuid(), 50, 'x')$q$, :'st', :'emp'), 'P0001', 'sin caja abierta: no saca dinero');

select public.open_cash_session(:'st', :'reg', 1000) as ses \gset
-- Llevó 2 gaseosas (C$ 50): es una venta y no deja dinero en caja
select public.employee_take_product(:'st', :'emp', '33000000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2))) as tp \gset
select tests.eq((:'tp'::jsonb->>'total')::numeric, 50::numeric, 'producto: 2 × 25 = 50');
select tests.eq((select status from public.sales where id = (:'tp'::jsonb->>'sale_id')::uuid), 'completed', 'quedó como venta');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 48::numeric, 'bajó el inventario');
select tests.eq((select 1000 + coalesce(sum(amount), 0) from public.cash_movements where session_id = :'ses'), 1000::numeric, 'la caja no cambia (la venta se cobra del salario)');
select tests.eq((public.employee_take_product(:'st', :'emp', '33000000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2)))->>'existing')::boolean, true, 'reintento no duplica');
-- Sacó C$ 100
select public.employee_take_cash(:'st', :'emp', '33000000-0000-0000-0000-000000000002', 100, 'Para el bus') as tc \gset
select tests.eq((select 1000 + coalesce(sum(amount), 0) from public.cash_movements where session_id = :'ses'), 900::numeric, 'el adelanto sale de caja');
select tests.throws(format($q$select public.employee_take_cash(%L, %L, gen_random_uuid(), 5000, 'x')$q$, :'st', :'emp'), 'P0001', 'no saca más de lo que hay');
-- Adelanto equivocado: se devuelve
select public.employee_take_cash(:'st', :'emp', gen_random_uuid(), 20, 'Error') as tc2 \gset
select public.employee_void_cash(:'st', :'tc2') \gset
select tests.eq((select 1000 + coalesce(sum(amount), 0) from public.cash_movements where session_id = :'ses'), 900::numeric, 'devolver el adelanto lo regresa a la caja');

-- Resumen
select public.employees_overview(:'st') as ov \gset
select tests.eq((:'ov'::jsonb->'employees'->0->>'pending_days')::int, 2, 'pendiente: 2 días');
select tests.eq((:'ov'::jsonb->'employees'->0->>'pending_products')::numeric, 50::numeric, 'pendiente: productos 50');
select tests.eq((:'ov'::jsonb->'employees'->0->>'pending_cash')::numeric, 100::numeric, 'pendiente: dinero 100 (el devuelto no cuenta)');

-- No se paga si lo que llevó es más que el salario
select tests.throws(format($q$select public.pay_employee(%L, %L, gen_random_uuid(), 100)$q$, :'st', :'emp'), 'P0001', 'salario menor que lo que llevó: no deja pagar');
-- Pagar 2 días × 300 = 600 − 50 − 100 = 450
select public.pay_employee(:'st', :'emp', '33000000-0000-0000-0000-000000000003', 600) as pay \gset
select tests.eq((:'pay'::jsonb->>'net')::numeric, 450::numeric, 'se le entregan 600 − 50 − 100 = 450');
select tests.eq((select 1000 + coalesce(sum(amount), 0) from public.cash_movements where session_id = :'ses'), 450::numeric, 'la caja queda 900 − 450');
select tests.eq((select count(*)::int from public.employee_attendance where employee_id = :'emp' and payment_id is null), 0, 'los días quedan pagados');
select tests.throws(format($q$select public.set_employee_attendance(%L, %L, %L, false)$q$, :'st', :'emp', :'today'), 'P0001', 'un día pagado no se desmarca');
select tests.eq((public.pay_employee(:'st', :'emp', '33000000-0000-0000-0000-000000000003', 600)->>'existing')::boolean, true, 'reintento del pago no paga dos veces');
select public.employees_overview(:'st') as ov2 \gset
select tests.eq((:'ov2'::jsonb->'employees'->0->>'pending_cash')::numeric + (:'ov2'::jsonb->'employees'->0->>'pending_products')::numeric, 0::numeric, 'después de pagar no queda nada pendiente');

-- Ganancia final: resta el salario completo; los adelantos/productos no se restan otra vez
select public.cash_withdrawals(:'st', :'today', :'today') as w \gset
select tests.eq((:'w'::jsonb->>'payroll_total')::numeric, 600::numeric, 'salarios del día: 600');
select tests.eq((:'w'::jsonb->>'total')::numeric, 0::numeric, 'adelantos y pago no cuentan como «Sacar dinero»');

-- Permisos
select tests.login('fc000000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.employees_overview(%L)$q$, :'st'), '42501', 'cajera sin permiso: no ve empleados');
select tests.throws(format($q$select public.employee_take_cash(%L, %L, gen_random_uuid(), 10, 'x')$q$, :'st', :'emp'), '42501', 'cajera sin permiso: no registra adelantos');
select tests.eq((select count(*)::int from public.employees), 0, 'cajera: la tabla no le muestra empleados');
select tests.throws($$insert into public.employees (store_id, full_name, pay_amount) values ('00000000-0000-0000-0000-000000000000', 'X', 1)$$, '42501', 'nadie escribe directo en la tabla');
select tests.login('fc100000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.pay_employee(%L, %L, gen_random_uuid(), 1)$q$, :'st2', :'emp'), 'P0002', 'otra tienda: el empleado no es suyo');
select tests.throws(format($q$select public.employees_overview(%L)$q$, :'st'), '42501', 'otra tienda: sin permiso');
reset role;
