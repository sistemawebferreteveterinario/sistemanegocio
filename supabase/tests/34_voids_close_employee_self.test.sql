-- =====================================================================
-- Cierre: lo anulado de la misma caja se resta de ventas/abonos.
-- Empleado: anota lo que él mismo lleva, sin borrar ni ver a otros.
-- =====================================================================
select set_config('tests.file', '34_voids_close_employee_self', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('fd000000-0000-0000-0000-00000000000a', 'dueno.self@test.local', '{"full_name":"Dueño Self"}'),
  ('fd000000-0000-0000-0000-00000000000b', 'emp-b@self.invalid', '{"full_name":"Empleado Self"}'),
  ('fd000000-0000-0000-0000-00000000000c', 'emp-c@self.invalid', '{"full_name":"Sin Ficha"}');
select public.provision_store('Tienda Self', 'fd000000-0000-0000-0000-00000000000a', 'Dueño Self') as st \gset
select public.svc_create_pin_member(:'st', 'fd000000-0000-0000-0000-00000000000b', 'fd000000-0000-0000-0000-00000000000a',
  'Empleado Self', '2602', false, array['sales.create','cash.operate','employees.self']) as mb \gset
select public.svc_create_pin_member(:'st', 'fd000000-0000-0000-0000-00000000000c', 'fd000000-0000-0000-0000-00000000000a',
  'Sin Ficha', '2603', false, array['employees.self']) as mc \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

-- ---------------------------------------------------------------- Cierre
set role authenticated;
select tests.login('fd000000-0000-0000-0000-00000000000a');
select public.open_cash_session(:'st', :'reg', 1000) as ses \gset
reset role;
insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id) values
  (:'st', :'ses', 'sale', 200, 'Venta A', 'sale', 'fd100000-0000-0000-0000-000000000001'),
  (:'st', :'ses', 'sale', 75, 'Venta B', 'sale', 'fd100000-0000-0000-0000-000000000002'),
  (:'st', :'ses', 'sale_void', -200, 'Anulación A', 'sale', 'fd100000-0000-0000-0000-000000000001'),
  (:'st', :'ses', 'customer_payment', 30, 'Abono 1', 'customer_payment', 'fd100000-0000-0000-0000-000000000011'),
  (:'st', :'ses', 'customer_payment', 30, 'Abono 2', 'customer_payment', 'fd100000-0000-0000-0000-000000000012'),
  (:'st', :'ses', 'customer_payment', 30, 'Abono 3', 'customer_payment', 'fd100000-0000-0000-0000-000000000013'),
  (:'st', :'ses', 'payment_void', -30, 'Anula 1', 'customer_payment', 'fd100000-0000-0000-0000-000000000011'),
  (:'st', :'ses', 'payment_void', -30, 'Anula 2', 'customer_payment', 'fd100000-0000-0000-0000-000000000012'),
  (:'st', :'ses', 'sale_void', -40, 'Anulación de otro día', 'sale', 'fd100000-0000-0000-0000-000000000099');
select private.cash_session_summary(:'ses') as sm \gset
select tests.eq((:'sm'::jsonb->>'cash_sales')::numeric, 75::numeric, 'ventas en efectivo ya sin la anulada');
select tests.eq((:'sm'::jsonb->>'cash_payments')::numeric, 30::numeric, 'abonos: 3 de 30 con 2 anulados = 30');
select tests.eq((:'sm'::jsonb->>'refunds')::numeric, -40::numeric, 'aparte solo lo anulado de otra caja');
select tests.eq((:'sm'::jsonb->>'voided_same')::numeric, 260::numeric, 'cuánto se anuló en esta caja');
select tests.eq((:'sm'::jsonb->>'expected_amount')::numeric, 1065::numeric, 'el efectivo esperado no cambia');
select tests.eq((:'sm'::jsonb->>'opening_amount')::numeric + (:'sm'::jsonb->>'cash_sales')::numeric + (:'sm'::jsonb->>'cash_payments')::numeric
  + (:'sm'::jsonb->>'refunds')::numeric, (:'sm'::jsonb->>'expected_amount')::numeric, 'las filas suman el esperado');

-- ---------------------------------------------------------------- Empleado se anota solo
set role authenticated;
select tests.login('fd000000-0000-0000-0000-00000000000a');
select public.save_employee(:'st', null, 'Empleado Self', null, 'day', 300, true, 'fd000000-0000-0000-0000-00000000000b') as emp \gset
select public.save_employee(:'st', null, 'Otro Empleado', null, 'day', 300) as emp2 \gset
select tests.throws(format($q$select public.save_employee(%L, null, 'Copia', null, 'day', 1, true, 'fd000000-0000-0000-0000-00000000000b')$q$, :'st'), '23505', 'un usuario solo en un empleado');
select tests.throws(format($q$select public.save_employee(%L, null, 'Ajeno', null, 'day', 1, true, gen_random_uuid())$q$, :'st'), '23514', 'solo usuarios del negocio');
select public.employees_overview(:'st') as ov \gset
select tests.eq((select e->>'user_id' from jsonb_array_elements(:'ov'::jsonb->'employees') e where e->>'id' = :'emp'), 'fd000000-0000-0000-0000-00000000000b', 'el resumen muestra el usuario vinculado');
select tests.ok(jsonb_array_length(:'ov'::jsonb->'users') >= 3, 'lista de usuarios para vincular');

select tests.login('fd000000-0000-0000-0000-00000000000b');
select public.my_employee_charges(:'st') as mine \gset
select tests.eq(:'mine'::jsonb->'employee'->>'id', :'emp', 'el empleado ve su propia ficha');
select tests.ok(not (:'mine'::jsonb->'employee' ? 'pay_amount'), 'no ve su salario por aquí');
select public.employee_take_cash(:'st', :'emp', gen_random_uuid(), 10, 'Pasaje') as self_mv \gset
reset role;
select tests.ok(exists (select 1 from public.employee_charges c join public.cash_movements m on m.id = c.cash_movement_id
  where c.id = :'self_mv' and m.session_id = :'ses'), 'se anota a sí mismo en la caja abierta del administrador');
set role authenticated;
select tests.login('fd000000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.employee_take_cash(%L, %L, gen_random_uuid(), 10, 'x')$q$, :'st', :'emp2'), '42501', 'no anota a otro empleado');
select tests.throws(format($q$select public.employee_void_cash(%L, gen_random_uuid())$q$, :'st'), '42501', 'no puede borrar');
select tests.throws(format($q$select public.set_employee_attendance(%L, %L, current_date, true)$q$, :'st', :'emp'), '42501', 'no marca asistencia');
select tests.throws(format($q$select public.employees_overview(%L)$q$, :'st'), '42501', 'no ve a los demás');
select tests.throws(format($q$select public.pay_employee(%L, %L, gen_random_uuid(), 1)$q$, :'st', :'emp'), '42501', 'no se paga a sí mismo');

select tests.login('fd000000-0000-0000-0000-00000000000c');
select tests.eq(public.my_employee_charges(:'st')->'employee', 'null'::jsonb, 'sin ficha vinculada: nada');
select tests.throws(format($q$select public.employee_take_cash(%L, %L, gen_random_uuid(), 10, 'x')$q$, :'st', :'emp'), '42501', 'no anota en la ficha de otro usuario');

-- ---------------------------------------------------------------- Anular producto de empleado
select tests.login('fd000000-0000-0000-0000-00000000000a');
select id as und from public.units where store_id = :'st' and code = 'und' \gset
select public.create_product(:'st', jsonb_build_object('name', 'Refresco', 'base_unit_id', :'und', 'base_price', 20), '[]', 10, 12) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
select (select coalesce(sum(amount), 0) from public.cash_movements where session_id = :'ses') as before \gset
select public.employee_take_product(:'st', :'emp2', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2))) as tp \gset
select public.void_sale(:'st', (:'tp'::jsonb->>'sale_id')::uuid, 'Se equivocó') \gset
select tests.eq((select coalesce(sum(amount), 0) from public.cash_movements where session_id = :'ses'), :'before'::numeric, 'anular producto de empleado: la caja queda igual');
select tests.ok((select voided_at is not null from public.employee_charges where id = (:'tp'::jsonb->>'charge_id')::uuid), 'lo anotado al empleado se deshace');
select tests.eq((select quantity from public.inventory_balances where product_id = :'prod'), 10::numeric, 'vuelve el inventario');
-- Ya pagado: no se anula
select public.employee_take_product(:'st', :'emp2', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1))) as tp2 \gset
select public.set_employee_attendance(:'st', :'emp2', (now() at time zone 'America/Managua')::date, true) \gset
select public.pay_employee(:'st', :'emp2', gen_random_uuid(), 300) \gset
select tests.throws(format($q$select public.void_sale(%L, %L, 'Error de prueba')$q$, :'st', :'tp2'::jsonb->>'sale_id'), 'P0001', 'ya descontado en su pago: no se anula');
reset role;
