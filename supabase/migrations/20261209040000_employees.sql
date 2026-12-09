-- =====================================================================
-- Empleados: pago por día / semana / mes, asistencia, lo que llevan y pago.
--  * «Llevó producto»: es una venta normal (baja inventario y su ganancia
--    cuenta en la ganancia del día). Se cobra de su salario: el dinero de esa
--    venta no se queda en caja (sale como «Producto para empleado»).
--  * «Sacó dinero»: adelanto que sale de la caja.
--  * «Pagar»: salario − productos − adelantos = lo que se le entrega (sale de
--    caja). El salario completo se resta de la ganancia del día en que se paga.
--    Los adelantos y productos ya no se restan otra vez (no son «Sacar dinero»).
--  * Solo quien tiene «employees.manage» (el administrador lo marca).
-- =====================================================================

insert into public.permissions (code, module, description, sort_order) values
  ('employees.manage', 'Empleados', 'Manejar empleados: asistencia, lo que llevan y sus pagos', 105)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;

insert into public.role_permissions (store_id, role_id, permission_code)
select r.store_id, r.id, 'employees.manage' from public.roles r where r.code = 'admin'
on conflict do nothing;

alter table public.cash_movements drop constraint if exists cash_movements_reference_type_check;
alter table public.cash_movements add constraint cash_movements_reference_type_check
  check (reference_type is null or reference_type in ('sale','customer_payment','purchase','employee_charge','employee_payment'));

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  phone text check (phone is null or phone ~ '^[0-9+() -]{6,25}$'),
  pay_period text not null default 'day' check (pay_period in ('day', 'week', 'month')),
  pay_amount numeric(14,2) not null check (pay_amount >= 0 and pay_amount <= 99999999),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index employees_store_idx on public.employees (store_id, active, full_name);

create table public.employee_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  employee_id uuid not null references public.employees (id),
  client_op_id uuid not null,
  days integer not null check (days >= 0),
  pay_period text not null,
  pay_amount numeric(14,2) not null,
  gross numeric(14,2) not null check (gross >= 0),
  products_total numeric(14,2) not null default 0,
  cash_total numeric(14,2) not null default 0,
  net numeric(14,2) not null check (net >= 0),
  notes text check (notes is null or char_length(notes) <= 300),
  cash_movement_id bigint,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (store_id, client_op_id)
);
create index employee_payments_store_idx on public.employee_payments (store_id, created_at desc);
create index employee_payments_emp_idx on public.employee_payments (employee_id, created_at desc);

create table public.employee_attendance (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores (id) on delete cascade,
  employee_id uuid not null references public.employees (id),
  work_date date not null,
  payment_id uuid references public.employee_payments (id),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (employee_id, work_date)
);
create index employee_attendance_pending_idx on public.employee_attendance (employee_id) where payment_id is null;

create table public.employee_charges (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  employee_id uuid not null references public.employees (id),
  client_op_id uuid not null,
  kind text not null check (kind in ('product', 'cash')),
  amount numeric(14,2) not null check (amount > 0),
  description text not null check (char_length(description) between 1 and 300),
  sale_id uuid references public.sales (id),
  cash_movement_id bigint,
  payment_id uuid references public.employee_payments (id),
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (store_id, client_op_id)
);
create index employee_charges_pending_idx on public.employee_charges (employee_id) where payment_id is null and voided_at is null;

alter table public.employees enable row level security;
alter table public.employee_payments enable row level security;
alter table public.employee_attendance enable row level security;
alter table public.employee_charges enable row level security;
create policy employees_select on public.employees for select to authenticated
  using (store_id in (select private.stores_with_permission('employees.manage')));
create policy employee_payments_select on public.employee_payments for select to authenticated
  using (store_id in (select private.stores_with_permission('employees.manage')));
create policy employee_attendance_select on public.employee_attendance for select to authenticated
  using (store_id in (select private.stores_with_permission('employees.manage')));
create policy employee_charges_select on public.employee_charges for select to authenticated
  using (store_id in (select private.stores_with_permission('employees.manage')));
-- Escribir solo por las funciones de abajo.
revoke all on public.employees, public.employee_payments, public.employee_attendance, public.employee_charges from anon, authenticated;
grant select on public.employees, public.employee_payments, public.employee_attendance, public.employee_charges to authenticated;

-- Caja abierta del usuario (bloqueada) o error claro.
create or replace function private.my_open_session(p_store uuid)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare v uuid;
begin
  select s.id into v from public.cash_sessions s
   where s.store_id = p_store and s.opened_by = (select auth.uid()) and s.status = 'open'
   for update;
  if v is null then
    raise exception 'Abra su caja primero' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  return v;
end;
$$;
revoke all on function private.my_open_session(uuid) from public;

create or replace function private.employee_of(p_store uuid, p_employee uuid)
returns public.employees
language plpgsql stable security definer set search_path = ''
as $$
declare e public.employees;
begin
  perform private.require_permission(p_store, 'employees.manage');
  select * into e from public.employees where id = p_employee and store_id = p_store;
  if not found then raise exception 'Empleado no encontrado' using errcode = 'P0002'; end if;
  return e;
end;
$$;
revoke all on function private.employee_of(uuid, uuid) from public;

-- ---------------------------------------------------------------- Ficha
create or replace function public.save_employee(
  p_store_id uuid, p_id uuid, p_full_name text, p_phone text, p_pay_period text, p_pay_amount numeric, p_active boolean default true)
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
  if p_id is null then
    insert into public.employees (store_id, full_name, phone, pay_period, pay_amount, active)
    values (p_store_id, btrim(p_full_name), v_phone, p_pay_period, p_pay_amount, coalesce(p_active, true))
    returning id into v_id;
  else
    update public.employees set full_name = btrim(p_full_name), phone = v_phone, pay_period = p_pay_period,
           pay_amount = p_pay_amount, active = coalesce(p_active, true)
     where id = p_id and store_id = p_store_id returning id into v_id;
    if v_id is null then raise exception 'Empleado no encontrado' using errcode = 'P0002'; end if;
  end if;
  perform private.log_audit(p_store_id, 'employee.save', 'employees', v_id::text,
    jsonb_build_object('name', btrim(p_full_name), 'pay_period', p_pay_period, 'pay_amount', p_pay_amount, 'active', coalesce(p_active, true)));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- Asistencia
create or replace function public.set_employee_attendance(p_store_id uuid, p_employee_id uuid, p_date date, p_present boolean)
returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare e public.employees; v_tz text; v_paid uuid;
begin
  e := private.employee_of(p_store_id, p_employee_id);
  select timezone into v_tz from public.stores where id = p_store_id;
  if p_date is null or p_date > (now() at time zone v_tz)::date then
    raise exception 'La fecha no puede ser futura' using errcode = '22023';
  end if;
  if p_date < (now() at time zone v_tz)::date - 62 then
    raise exception 'Solo se marcan los últimos 2 meses' using errcode = '22023';
  end if;
  select payment_id into v_paid from public.employee_attendance where employee_id = e.id and work_date = p_date;
  if v_paid is not null then
    raise exception 'Ese día ya está pagado' using errcode = 'P0001';
  end if;
  if p_present then
    insert into public.employee_attendance (store_id, employee_id, work_date) values (p_store_id, e.id, p_date)
    on conflict (employee_id, work_date) do nothing;
  else
    delete from public.employee_attendance where employee_id = e.id and work_date = p_date and payment_id is null;
  end if;
  return p_present;
end;
$$;

-- ---------------------------------------------------------------- Llevó producto
-- p_items: [{product_unit_id, quantity}]. Venta normal al precio de cada presentación.
create or replace function public.employee_take_product(p_store_id uuid, p_employee_id uuid, p_client_op_id uuid, p_items jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  e public.employees; v_session uuid; v_total numeric := 0; v_sale jsonb; v_sale_id uuid; v_code text;
  v_mov bigint; v_charge uuid; v_desc text; ex public.employee_charges;
begin
  e := private.employee_of(p_store_id, p_employee_id);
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

-- ---------------------------------------------------------------- Sacó dinero (adelanto)
create or replace function public.employee_take_cash(p_store_id uuid, p_employee_id uuid, p_client_op_id uuid, p_amount numeric, p_description text)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare e public.employees; v_session uuid; v_mov bigint; v_charge uuid; v_desc text := nullif(btrim(coalesce(p_description, '')), '');
begin
  e := private.employee_of(p_store_id, p_employee_id);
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

-- Devolver un adelanto mal registrado (entra otra vez a la caja). Los productos se corrigen anulando la venta.
create or replace function public.employee_void_cash(p_store_id uuid, p_charge_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare c public.employee_charges; e public.employees; v_session uuid;
begin
  perform private.require_permission(p_store_id, 'employees.manage');
  select * into c from public.employee_charges where id = p_charge_id and store_id = p_store_id for update;
  if not found then raise exception 'No encontrado' using errcode = 'P0002'; end if;
  if c.kind <> 'cash' then raise exception 'Solo se devuelve el dinero; un producto se corrige anulando su venta' using errcode = 'P0001'; end if;
  if c.payment_id is not null then raise exception 'Ya está pagado' using errcode = 'P0001'; end if;
  if c.voided_at is not null then return; end if;
  select * into e from public.employees where id = c.employee_id;
  v_session := private.my_open_session(p_store_id);
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id, created_by)
  values (p_store_id, v_session, 'income', c.amount, left('Devolución de adelanto de ' || e.full_name, 300), 'employee_charge', c.id, (select auth.uid()));
  update public.employee_charges set voided_at = now() where id = c.id;
  perform private.log_audit(p_store_id, 'employee.cash_void', 'employee_charges', c.id::text, jsonb_build_object('employee', e.full_name, 'amount', c.amount));
end;
$$;

-- Lo pendiente (sin pagar) de un empleado. Un producto cuya venta se anuló ya no cuenta.
create or replace function private.employee_pending(p_employee uuid, p_until date)
returns table (days integer, products numeric, cash numeric)
language sql stable security definer set search_path = ''
as $$
  select
    (select count(*)::int from public.employee_attendance a where a.employee_id = p_employee and a.payment_id is null and a.work_date <= p_until),
    (select coalesce(sum(c.amount), 0) from public.employee_charges c left join public.sales s on s.id = c.sale_id
      where c.employee_id = p_employee and c.payment_id is null and c.voided_at is null and c.kind = 'product' and coalesce(s.status, '') <> 'voided'),
    (select coalesce(sum(c.amount), 0) from public.employee_charges c
      where c.employee_id = p_employee and c.payment_id is null and c.voided_at is null and c.kind = 'cash')
$$;
revoke all on function private.employee_pending(uuid, date) from public;

-- ---------------------------------------------------------------- Pagar
-- p_gross: salario de este pago (la pantalla sugiere días × pago diario, o el pago de la semana/mes).
create or replace function public.pay_employee(p_store_id uuid, p_employee_id uuid, p_client_op_id uuid, p_gross numeric, p_notes text default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  e public.employees; v_tz text; v_today date; v_session uuid; pend record; v_net numeric; v_mov bigint; v_pay uuid;
  ex public.employee_payments;
begin
  e := private.employee_of(p_store_id, p_employee_id);
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  select * into ex from public.employee_payments where store_id = p_store_id and client_op_id = p_client_op_id;
  if found then return jsonb_build_object('payment_id', ex.id, 'net', ex.net, 'gross', ex.gross, 'existing', true); end if;
  if p_gross is null or p_gross < 0 or p_gross <> round(p_gross, 2) or p_gross > 99999999 then
    raise exception 'Salario no válido' using errcode = '23514';
  end if;
  if p_notes is not null and char_length(p_notes) > 300 then raise exception 'Nota muy larga' using errcode = '23514'; end if;
  select timezone into v_tz from public.stores where id = p_store_id;
  v_today := (now() at time zone v_tz)::date;
  v_session := private.my_open_session(p_store_id);
  perform 1 from public.employees where id = e.id for update;
  select * into pend from private.employee_pending(e.id, v_today);
  v_net := p_gross - pend.products - pend.cash;
  if v_net < 0 then
    raise exception 'Lo que llevó (%) es más que el salario (%)', pend.products + pend.cash, p_gross using errcode = 'P0001', hint = 'NET_NEGATIVE';
  end if;
  if v_net > private.cash_expected(v_session) then
    raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
      using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
  end if;
  insert into public.employee_payments (store_id, employee_id, client_op_id, days, pay_period, pay_amount, gross, products_total, cash_total, net, notes)
  values (p_store_id, e.id, p_client_op_id, pend.days, e.pay_period, e.pay_amount, p_gross, pend.products, pend.cash, v_net, nullif(btrim(coalesce(p_notes, '')), ''))
  returning id into v_pay;
  if v_net > 0 then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id, created_by, from_profit)
    values (p_store_id, v_session, 'expense', -v_net, left('Pago a ' || e.full_name, 300), 'employee_payment', v_pay, (select auth.uid()), false)
    returning id into v_mov;
    update public.employee_payments set cash_movement_id = v_mov where id = v_pay;
  end if;
  update public.employee_attendance set payment_id = v_pay where employee_id = e.id and payment_id is null and work_date <= v_today;
  update public.employee_charges c set payment_id = v_pay
   where c.employee_id = e.id and c.payment_id is null and c.voided_at is null
     and (c.kind = 'cash' or not exists (select 1 from public.sales s where s.id = c.sale_id and s.status = 'voided'));
  perform private.log_audit(p_store_id, 'employee.pay', 'employee_payments', v_pay::text,
    jsonb_build_object('employee', e.full_name, 'days', pend.days, 'gross', p_gross, 'products', pend.products, 'cash', pend.cash, 'net', v_net));
  return jsonb_build_object('payment_id', v_pay, 'days', pend.days, 'gross', p_gross, 'products', pend.products, 'cash', pend.cash, 'net', v_net, 'existing', false);
end;
$$;

-- ---------------------------------------------------------------- Vista general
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
      'id', e.id, 'full_name', e.full_name, 'phone', e.phone, 'pay_period', e.pay_period, 'pay_amount', e.pay_amount, 'active', e.active,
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
    where e.store_id = p_store_id), '[]'::jsonb));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.save_employee(uuid, uuid, text, text, text, numeric, boolean)',
    'public.set_employee_attendance(uuid, uuid, date, boolean)',
    'public.employee_take_product(uuid, uuid, uuid, jsonb)',
    'public.employee_take_cash(uuid, uuid, uuid, numeric, text)',
    'public.employee_void_cash(uuid, uuid)',
    'public.pay_employee(uuid, uuid, uuid, numeric, text)',
    'public.employees_overview(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------- Ganancia final: resta salarios
create or replace function public.cash_withdrawals(p_store_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_tz text;
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  select * into b from private.report_bounds(p_store_id, p_from, p_to);
  select s.timezone into v_tz from public.stores s where s.id = p_store_id;
  with w as (
    select m.* from public.cash_movements m
     where m.store_id = p_store_id and m.movement_type = 'expense' and m.reference_type is null
       and m.created_at >= b.v_start and m.created_at < b.v_end
       and not exists (select 1 from public.bank_movements bm
                        where bm.store_id = m.store_id and bm.movement_type = 'cash_deposit'
                          and bm.client_op_id is not null and bm.client_op_id = m.client_op_id)),
  pay as (
    select x.*, e.full_name from public.employee_payments x join public.employees e on e.id = x.employee_id
     where x.store_id = p_store_id and x.created_at >= b.v_start and x.created_at < b.v_end)
  select jsonb_build_object(
    'total', (select coalesce(sum(-amount), 0) from w),
    'count', (select count(*) from w),
    'profit_total', (select coalesce(sum(-amount), 0) from w where from_profit),
    'sales_total', (select coalesce(sum(-amount), 0) from w where not from_profit),
    -- Salarios pagados (completos: lo entregado + productos + adelantos): se restan de la ganancia.
    'payroll_total', (select coalesce(sum(gross), 0) from pay),
    'payroll', coalesce((select jsonb_agg(jsonb_build_object('id', pay.id, 'at', pay.created_at, 'employee', pay.full_name, 'days', pay.days,
               'gross', pay.gross, 'products', pay.products_total, 'cash', pay.cash_total, 'net', pay.net) order by pay.created_at desc) from pay), '[]'::jsonb),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'total', x.total) order by x.day)
        from (select (w.created_at at time zone v_tz)::date as day, sum(-w.amount) as total from w group by 1) x), '[]'::jsonb),
    'list', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'at', w.created_at, 'amount', -w.amount, 'from_profit', w.from_profit,
               'description', w.description, 'cashier', private.user_name(w.created_by)) order by w.created_at desc)
        from (select * from w order by created_at desc limit 500) w), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;
revoke all on function public.cash_withdrawals(uuid, date, date) from public, anon;
grant execute on function public.cash_withdrawals(uuid, date, date) to authenticated;
