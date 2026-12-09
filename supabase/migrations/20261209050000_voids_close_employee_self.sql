-- =====================================================================
-- 1) Cierre de caja: lo anulado se resta de «Ventas/Abonos en efectivo»
--    cuando la venta o el abono es de la misma caja. Solo queda aparte lo
--    anulado de cajas anteriores. El efectivo esperado no cambia.
-- 2) El empleado anota lo que él mismo lleva (producto o dinero) desde su
--    usuario: permiso «employees.self» y su usuario vinculado al empleado.
--    Solo puede agregar; no ve a otros empleados ni puede borrar.
-- =====================================================================

create or replace function private.cash_session_summary(p_session uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with mv as (
    select m.movement_type, m.amount,
           -- ¿La venta/abono anulado se cobró en esta misma caja?
           case when m.movement_type in ('sale_void', 'payment_void') then exists (
             select 1 from public.cash_movements o
              where o.session_id = m.session_id and o.reference_id = m.reference_id
                and o.movement_type = case m.movement_type when 'sale_void' then 'sale' else 'customer_payment' end)
           end as same_session
      from public.cash_movements m where m.session_id = p_session
  )
  select jsonb_build_object(
    'session_id', s.id,
    'register_id', s.register_id,
    'register_name', r.name,
    'opened_by', s.opened_by,
    'opened_at', s.opened_at,
    'status', s.status,
    'opening_amount', s.opening_amount,
    'cash_sales', coalesce((select sum(amount) from mv where movement_type = 'sale' or (movement_type = 'sale_void' and same_session)), 0),
    'cash_payments', coalesce((select sum(amount) from mv where movement_type = 'customer_payment' or (movement_type = 'payment_void' and same_session)), 0),
    'income', coalesce((select sum(amount) from mv where movement_type = 'income'), 0),
    'expense', coalesce((select sum(amount) from mv where movement_type = 'expense'), 0),
    'refunds', coalesce((select sum(amount) from mv where movement_type in ('sale_void', 'payment_void') and not same_session), 0),
    'voided_same', coalesce((select -sum(amount) from mv where movement_type in ('sale_void', 'payment_void') and same_session), 0),
    'expected_amount', s.opening_amount + coalesce((select sum(amount) from mv), 0),
    'sales_count', (select count(*) from public.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'card_total', coalesce((select sum(p.amount) from public.sale_payments p join public.sales x on x.id = p.sale_id
                            where x.cash_session_id = s.id and x.status = 'completed' and p.method = 'card'), 0),
    'transfer_total', coalesce((select sum(p.amount) from public.sale_payments p join public.sales x on x.id = p.sale_id
                                where x.cash_session_id = s.id and x.status = 'completed' and p.method = 'transfer'), 0),
    'credit_total', coalesce((select sum(x.credit_amount) from public.sales x where x.cash_session_id = s.id and x.status = 'completed'), 0)
  )
  from public.cash_sessions s join public.cash_registers r on r.id = s.register_id
  where s.id = p_session
$$;
revoke all on function private.cash_session_summary(uuid) from public;

-- ---------------------------------------------------------------- Empleado: se anota solo
insert into public.permissions (code, module, description, sort_order) values
  ('employees.self', 'Empleados', 'Anotar lo que él mismo lleva (producto o dinero); no puede borrarlo', 106)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;

alter table public.employees add column user_id uuid references public.profiles (id) on delete set null;
create unique index employees_store_user_uq on public.employees (store_id, user_id) where user_id is not null;

-- El empleado vinculado a mi usuario (con «employees.self») o el que elija quien maneja empleados.
create or replace function private.employee_for_charge(p_store uuid, p_employee uuid)
returns public.employees
language plpgsql stable security definer set search_path = ''
as $$
declare e public.employees;
begin
  select * into e from public.employees where id = p_employee and store_id = p_store;
  if private.has_permission(p_store, 'employees.manage') then
    if not found then raise exception 'Empleado no encontrado' using errcode = 'P0002'; end if;
    return e;
  end if;
  if found and e.user_id = (select auth.uid()) and private.has_permission(p_store, 'employees.self') then
    return e;
  end if;
  raise exception 'No tiene permiso para esta acción' using errcode = '42501';
end;
$$;
revoke all on function private.employee_for_charge(uuid, uuid) from public;

create or replace function public.employee_take_product(p_store_id uuid, p_employee_id uuid, p_client_op_id uuid, p_items jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  e public.employees; v_session uuid; v_total numeric := 0; v_sale jsonb; v_sale_id uuid; v_code text;
  v_mov bigint; v_charge uuid; v_desc text; ex public.employee_charges;
begin
  e := private.employee_for_charge(p_store_id, p_employee_id);
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  select * into ex from public.employee_charges where store_id = p_store_id and client_op_id = p_client_op_id;
  if found then return jsonb_build_object('charge_id', ex.id, 'sale_id', ex.sale_id, 'total', ex.amount, 'existing', true); end if;
  if not e.active then raise exception 'El empleado está inactivo' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'Elija los productos' using errcode = '23514';
  end if;
  v_session := private.my_open_session(p_store_id);
  -- Mismo precio que usa la venta (precio de la presentación, sin descuentos).
  select coalesce(sum(round((x->>'quantity')::numeric * pu.price, 2)), 0),
         string_agg(trim(to_char((x->>'quantity')::numeric, 'FM999999990.###')) || ' ' || pu.name || ' ' || p.name, ', ')
    into v_total, v_desc
    from jsonb_array_elements(p_items) x
    join public.product_units pu on pu.id = nullif(x->>'product_unit_id', '')::uuid and pu.store_id = p_store_id
    join public.products p on p.id = pu.product_id;
  if (select count(*) from jsonb_array_elements(p_items)) <>
     (select count(*) from jsonb_array_elements(p_items) x join public.product_units pu
        on pu.id = nullif(x->>'product_unit_id', '')::uuid and pu.store_id = p_store_id) then
    raise exception 'Producto no disponible' using errcode = '23514';
  end if;
  if v_total <= 0 then raise exception 'El total debe ser mayor que cero' using errcode = '23514'; end if;
  v_sale := public.create_sale(p_store_id, p_client_op_id,
    (select jsonb_agg(jsonb_build_object('product_unit_id', x->>'product_unit_id', 'quantity', (x->>'quantity')::numeric)) from jsonb_array_elements(p_items) x),
    jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', v_total)),
    null, 0, v_total, null, 'Lo llevó el empleado ' || e.full_name, false, 'Empleado: ' || e.full_name);
  v_sale_id := (v_sale->>'sale_id')::uuid;
  if (select total from public.sales where id = v_sale_id) <> v_total then
    raise exception 'El precio cambió; intente de nuevo' using errcode = 'P0001';
  end if;
  select invoice_code into v_code from public.sales where id = v_sale_id;
  -- El dinero de esa venta no entra a caja: se cobra del salario.
  v_charge := gen_random_uuid();
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id, created_by, from_profit)
  values (p_store_id, v_session, 'expense', -v_total, left('Producto para empleado ' || e.full_name || ' (' || v_code || ')', 300),
          'employee_charge', v_charge, (select auth.uid()), false)
  returning id into v_mov;
  insert into public.employee_charges (id, store_id, employee_id, client_op_id, kind, amount, description, sale_id, cash_movement_id)
  values (v_charge, p_store_id, e.id, p_client_op_id, 'product', v_total, left(coalesce(v_desc, 'Producto'), 300), v_sale_id, v_mov);
  perform private.log_audit(p_store_id, 'employee.product', 'employee_charges', v_charge::text,
    jsonb_build_object('employee', e.full_name, 'total', v_total, 'sale', v_code));
  return jsonb_build_object('charge_id', v_charge, 'sale_id', v_sale_id, 'invoice_code', v_code, 'total', v_total, 'existing', false);
end;
$$;


create or replace function public.employee_take_cash(p_store_id uuid, p_employee_id uuid, p_client_op_id uuid, p_amount numeric, p_description text)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare e public.employees; v_session uuid; v_mov bigint; v_charge uuid; v_desc text := nullif(btrim(coalesce(p_description, '')), '');
begin
  e := private.employee_for_charge(p_store_id, p_employee_id);
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  select id into v_charge from public.employee_charges where store_id = p_store_id and client_op_id = p_client_op_id;
  if v_charge is not null then return v_charge; end if;
  if not e.active then raise exception 'El empleado está inactivo' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 99999999 then
    raise exception 'Monto no válido' using errcode = '23514';
  end if;
  if v_desc is not null and char_length(v_desc) > 200 then raise exception 'Motivo muy largo' using errcode = '23514'; end if;
  v_session := private.my_open_session(p_store_id);
  if p_amount > private.cash_expected(v_session) then
    raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
      using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
  end if;
  v_charge := gen_random_uuid();
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id, created_by, from_profit)
  values (p_store_id, v_session, 'expense', -p_amount, left('Adelanto a ' || e.full_name || coalesce(' · ' || v_desc, ''), 300),
          'employee_charge', v_charge, (select auth.uid()), false)
  returning id into v_mov;
  insert into public.employee_charges (id, store_id, employee_id, client_op_id, kind, amount, description, cash_movement_id)
  values (v_charge, p_store_id, e.id, p_client_op_id, 'cash', p_amount, coalesce(v_desc, 'Dinero'), v_mov);
  perform private.log_audit(p_store_id, 'employee.cash', 'employee_charges', v_charge::text,
    jsonb_build_object('employee', e.full_name, 'amount', p_amount), v_desc);
  return v_charge;
end;
$$;


drop function public.save_employee(uuid, uuid, text, text, text, numeric, boolean);
create or replace function public.save_employee(
  p_store_id uuid, p_id uuid, p_full_name text, p_phone text, p_pay_period text, p_pay_amount numeric,
  p_active boolean default true, p_user_id uuid default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id uuid; v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  perform private.require_permission(p_store_id, 'employees.manage');
  if char_length(btrim(coalesce(p_full_name, ''))) < 2 or char_length(btrim(p_full_name)) > 120 then
    raise exception 'Escriba el nombre del empleado' using errcode = '23514';
  end if;
  if p_pay_period is null or p_pay_period not in ('day', 'week', 'month') then
    raise exception 'Forma de pago no válida' using errcode = '23514';
  end if;
  if p_pay_amount is null or p_pay_amount < 0 or p_pay_amount <> round(p_pay_amount, 2) or p_pay_amount > 99999999 then
    raise exception 'Monto del pago no válido' using errcode = '23514';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9+() -]{6,25}$' then
    raise exception 'Teléfono no válido' using errcode = '23514';
  end if;
  if p_user_id is not null and not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = p_user_id) then
    raise exception 'Ese usuario no es de este negocio' using errcode = '23514';
  end if;
  if p_user_id is not null and exists (select 1 from public.employees x where x.store_id = p_store_id and x.user_id = p_user_id and x.id is distinct from p_id) then
    raise exception 'Ese usuario ya está vinculado a otro empleado' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.employees (store_id, full_name, phone, pay_period, pay_amount, active, user_id)
    values (p_store_id, btrim(p_full_name), v_phone, p_pay_period, p_pay_amount, coalesce(p_active, true), p_user_id)
    returning id into v_id;
  else
    update public.employees set full_name = btrim(p_full_name), phone = v_phone, pay_period = p_pay_period,
           pay_amount = p_pay_amount, active = coalesce(p_active, true), user_id = p_user_id
     where id = p_id and store_id = p_store_id returning id into v_id;
    if v_id is null then raise exception 'Empleado no encontrado' using errcode = 'P0002'; end if;
  end if;
  perform private.log_audit(p_store_id, 'employee.save', 'employees', v_id::text,
    jsonb_build_object('name', btrim(p_full_name), 'pay_period', p_pay_period, 'pay_amount', p_pay_amount,
                       'active', coalesce(p_active, true), 'user', private.user_name(p_user_id)));
  return v_id;
end;
$$;

create or replace function public.employees_overview(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_tz text; v_today date;
begin
  perform private.require_permission(p_store_id, 'employees.manage');
  select timezone into v_tz from public.stores where id = p_store_id;
  v_today := (now() at time zone v_tz)::date;
  return jsonb_build_object('today', v_today, 'employees', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'user_id', e.user_id, 'user_name', private.user_name(e.user_id), 'full_name', e.full_name, 'phone', e.phone, 'pay_period', e.pay_period, 'pay_amount', e.pay_amount, 'active', e.active,
      'pending_days', p.days, 'pending_products', p.products, 'pending_cash', p.cash,
      'came_today', exists (select 1 from public.employee_attendance a where a.employee_id = e.id and a.work_date = v_today),
      'attendance', coalesce((select jsonb_agg(jsonb_build_object('date', a.work_date, 'paid', a.payment_id is not null) order by a.work_date desc)
          from public.employee_attendance a where a.employee_id = e.id and a.work_date >= v_today - 41), '[]'::jsonb),
      'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'amount', c.amount, 'description', c.description,
                 'at', c.created_at, 'sale_id', c.sale_id, 'invoice_code', s.invoice_code, 'sale_voided', coalesce(s.status = 'voided', false)) order by c.created_at desc)
          from public.employee_charges c left join public.sales s on s.id = c.sale_id
         where c.employee_id = e.id and c.payment_id is null and c.voided_at is null), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'days', x.days, 'gross', x.gross,
                 'products', x.products_total, 'cash', x.cash_total, 'net', x.net) order by x.created_at desc)
          from (select * from public.employee_payments x where x.employee_id = e.id order by x.created_at desc limit 10) x), '[]'::jsonb)
    ) order by e.active desc, e.full_name)
    from public.employees e cross join lateral private.employee_pending(e.id, v_today) p
    where e.store_id = p_store_id), '[]'::jsonb),
    'users', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', private.user_name(m.user_id)) order by private.user_name(m.user_id))
      from public.store_members m where m.store_id = p_store_id and m.active), '[]'::jsonb));
end;
$$;


-- Lo que yo (empleado) llevo sin pagar. Sin salario ni datos de otros.
create or replace function public.my_employee_charges(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare e public.employees;
begin
  perform private.require_permission(p_store_id, 'employees.self');
  select * into e from public.employees where store_id = p_store_id and user_id = (select auth.uid());
  if not found then return jsonb_build_object('employee', null, 'charges', '[]'::jsonb); end if;
  return jsonb_build_object(
    'employee', jsonb_build_object('id', e.id, 'full_name', e.full_name, 'active', e.active),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'amount', c.amount, 'description', c.description,
                 'at', c.created_at, 'invoice_code', s.invoice_code, 'sale_voided', coalesce(s.status = 'voided', false)) order by c.created_at desc)
          from public.employee_charges c left join public.sales s on s.id = c.sale_id
         where c.employee_id = e.id and c.payment_id is null and c.voided_at is null), '[]'::jsonb));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.save_employee(uuid, uuid, text, text, text, numeric, boolean, uuid)',
    'public.employee_take_product(uuid, uuid, uuid, jsonb)',
    'public.employee_take_cash(uuid, uuid, uuid, numeric, text)',
    'public.employees_overview(uuid)',
    'public.my_employee_charges(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
