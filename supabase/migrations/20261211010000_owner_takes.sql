-- =====================================================================
-- Lo del dueño: lo que el dueño se lleva de la tienda y cómo lo paga.
--  * «Me llevo»: baja el inventario (kardex «Lo llevó el dueño») y se anota
--    A COSTO (costo promedio del producto). No es venta: no entra dinero ni
--    cambia la ganancia de ese día.
--  * Lo anotado se acumula como «debe». El dueño abona cuando quiera.
--  * Cada abono se resta de la GANANCIA GENERAL del día en que se hace
--    (no mueve la caja: el dinero ya es del negocio).
--  * Anular lo llevado: el producto vuelve al inventario (si no deja la
--    deuda por debajo de lo ya abonado). Anular un abono: vuelve a deberse.
--  * Solo quien tiene «owner.takes» (el administrador).
-- =====================================================================

insert into public.permissions (code, module, description, sort_order) values
  ('owner.takes', 'Empleados', 'Lo del dueño: anotar lo que se lleva y abonarlo de la ganancia', 106)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;

insert into public.role_permissions (store_id, role_id, permission_code)
select r.store_id, r.id, 'owner.takes' from public.roles r where r.code = 'admin'
on conflict do nothing;

create table public.owner_takes (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  client_op_id uuid not null,
  line_no integer not null check (line_no between 1 and 50),
  product_id uuid not null,
  product_unit_id uuid not null,
  product_name text not null,
  unit_name text not null,
  quantity numeric(16,4) not null check (quantity > 0),
  base_quantity numeric(16,4) not null check (base_quantity > 0),
  unit_cost numeric(16,6) not null check (unit_cost >= 0),
  amount numeric(14,2) not null check (amount > 0),
  movement_id bigint,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (void_reason is null or char_length(void_reason) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (store_id, client_op_id, line_no),
  foreign key (store_id, product_id) references public.products (store_id, id),
  foreign key (store_id, product_unit_id) references public.product_units (store_id, id)
);
create index owner_takes_store_idx on public.owner_takes (store_id, created_at desc);

create table public.owner_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  client_op_id uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  notes text check (notes is null or char_length(notes) <= 300),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (void_reason is null or char_length(void_reason) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (store_id, client_op_id)
);
create index owner_payments_store_idx on public.owner_payments (store_id, created_at desc);

alter table public.owner_takes enable row level security;
alter table public.owner_payments enable row level security;
create policy owner_takes_select on public.owner_takes for select to authenticated
  using (store_id in (select private.stores_with_permission('owner.takes')));
create policy owner_payments_select on public.owner_payments for select to authenticated
  using (store_id in (select private.stores_with_permission('owner.takes')));
-- Escribir solo por las funciones de abajo.
revoke all on public.owner_takes, public.owner_payments from anon, authenticated;
grant select on public.owner_takes, public.owner_payments to authenticated;

-- Lo que debe el dueño: llevado − abonado (sin lo anulado).
create or replace function private.owner_balance(p_store uuid)
returns table (taken numeric, paid numeric, debt numeric)
language sql stable security definer set search_path = ''
as $$
  with t as (select coalesce(sum(amount), 0) v from public.owner_takes where store_id = p_store and voided_at is null),
       p as (select coalesce(sum(amount), 0) v from public.owner_payments where store_id = p_store and voided_at is null)
  select t.v, p.v, t.v - p.v from t, p
$$;
revoke all on function private.owner_balance(uuid) from public, anon, authenticated;

-- Serializa los cambios del dueño en una tienda (evita abonar dos veces lo mismo).
create or replace function private.owner_lock(p_store uuid)
returns void
language sql volatile security definer set search_path = ''
as $$ select pg_advisory_xact_lock(hashtextextended('owner_takes:' || p_store::text, 0)) $$;
revoke all on function private.owner_lock(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- Me llevo
-- p_items: [{product_unit_id, quantity}]. Se anota al costo promedio de cada producto.
create or replace function public.owner_take_products(p_store_id uuid, p_client_op_id uuid, p_items jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  x jsonb; v_line int := 0; v_pu public.product_units; v_prod public.products; v_qty numeric; v_base numeric;
  v_cost numeric; v_amount numeric; v_total numeric := 0; v_mov bigint; v_neg boolean; v_id uuid; v_ids uuid[] := '{}';
begin
  perform private.require_permission(p_store_id, 'owner.takes');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  if exists (select 1 from public.owner_takes where store_id = p_store_id and client_op_id = p_client_op_id) then
    return jsonb_build_object('total', (select sum(amount) from public.owner_takes where store_id = p_store_id and client_op_id = p_client_op_id), 'existing', true);
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'Elija los productos' using errcode = '23514';
  end if;
  perform private.owner_lock(p_store_id);
  select coalesce(allow_negative_stock, false) into v_neg from public.business_settings where store_id = p_store_id;

  for x in select * from jsonb_array_elements(p_items) loop
    v_line := v_line + 1;
    begin
      v_qty := (x->>'quantity')::numeric;
    exception when others then
      raise exception 'Cantidad no válida' using errcode = '23514';
    end;
    select * into v_pu from public.product_units
     where id = nullif(x->>'product_unit_id', '')::uuid and store_id = p_store_id and active and deleted_at is null;
    if not found then raise exception 'Producto no disponible' using errcode = '23514'; end if;
    select * into v_prod from public.products where id = v_pu.product_id and store_id = p_store_id for update;
    if not found or not v_prod.active or v_prod.deleted_at is not null then
      raise exception 'Producto no disponible' using errcode = '23514';
    end if;
    if v_qty is null or v_qty <= 0 or v_qty > 999999 or v_qty <> round(v_qty, 4) then
      raise exception 'Cantidad no válida' using errcode = '23514';
    end if;
    if not v_pu.allows_fraction and v_qty <> trunc(v_qty) then
      raise exception 'Esa presentación no admite cantidades con decimales' using errcode = '23514';
    end if;
    v_base := round(v_qty * v_pu.factor, 4);
    select coalesce(c.avg_cost, 0) into v_cost from public.product_costs c where c.product_id = v_prod.id;
    v_cost := coalesce(v_cost, 0);
    v_amount := round(v_base * v_cost, 2);
    if v_amount <= 0 then
      raise exception '«%» no tiene costo. Póngale el costo primero.', v_prod.name using errcode = '23514', hint = 'NO_COST';
    end if;
    v_id := gen_random_uuid();
    v_mov := null;
    if v_prod.track_inventory then
      insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                              unit_quantity, unit_factor, reference_type, reference_id, reason, allow_negative, created_by)
      values (p_store_id, v_prod.id, 'adjustment_out', -v_base, v_cost, v_pu.id, v_qty, v_pu.factor,
              'adjustment', v_id, 'Lo llevó el dueño', v_neg, (select auth.uid()))
      returning id into v_mov;
    end if;
    insert into public.owner_takes (id, store_id, client_op_id, line_no, product_id, product_unit_id, product_name, unit_name,
                                    quantity, base_quantity, unit_cost, amount, movement_id)
    values (v_id, p_store_id, p_client_op_id, v_line, v_prod.id, v_pu.id, v_prod.name, v_pu.name, v_qty, v_base, v_cost, v_amount, v_mov);
    v_total := v_total + v_amount;
    v_ids := v_ids || v_id;
  end loop;

  perform private.log_audit(p_store_id, 'owner.take', 'owner_takes', p_client_op_id::text,
    jsonb_build_object('total', v_total, 'lines', v_line));
  return jsonb_build_object('total', v_total, 'ids', to_jsonb(v_ids), 'existing', false);
end;
$$;

-- ---------------------------------------------------------------- Anular lo llevado
create or replace function public.owner_void_take(p_store_id uuid, p_take_id uuid, p_reason text default null)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare t public.owner_takes; bal record; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_track boolean;
begin
  perform private.require_permission(p_store_id, 'owner.takes');
  if v_reason is not null and char_length(v_reason) > 300 then raise exception 'Motivo muy largo' using errcode = '23514'; end if;
  perform private.owner_lock(p_store_id);
  select * into t from public.owner_takes where id = p_take_id and store_id = p_store_id for update;
  if not found then raise exception 'No encontrado' using errcode = 'P0002'; end if;
  if t.voided_at is not null then return; end if;
  select * into bal from private.owner_balance(p_store_id);
  if bal.debt - t.amount < 0 then
    raise exception 'Ya abonó más de lo que quedaría debiendo. Anule primero un abono.' using errcode = 'P0001', hint = 'OWNER_OVERPAID';
  end if;
  if t.movement_id is not null then
    select track_inventory into v_track from public.products where id = t.product_id for update;
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, reason, created_by)
    values (p_store_id, t.product_id, 'adjustment_in', t.base_quantity, t.unit_cost, t.product_unit_id, t.quantity,
            round(t.base_quantity / t.quantity, 6), 'adjustment', t.id,
            left('Anulado: lo llevó el dueño' || coalesce(' · ' || v_reason, ''), 500), (select auth.uid()));
  end if;
  update public.owner_takes set voided_at = now(), voided_by = (select auth.uid()), void_reason = v_reason where id = t.id;
  perform private.log_audit(p_store_id, 'owner.take_void', 'owner_takes', t.id::text,
    jsonb_build_object('product', t.product_name, 'quantity', t.quantity, 'amount', t.amount), v_reason);
end;
$$;

-- ---------------------------------------------------------------- Abonar (de la ganancia)
create or replace function public.owner_pay(p_store_id uuid, p_client_op_id uuid, p_amount numeric, p_notes text default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id uuid; bal record; v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  perform private.require_permission(p_store_id, 'owner.takes');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  select id into v_id from public.owner_payments where store_id = p_store_id and client_op_id = p_client_op_id;
  if v_id is not null then return v_id; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 99999999 then
    raise exception 'Monto no válido' using errcode = '23514';
  end if;
  if v_notes is not null and char_length(v_notes) > 300 then raise exception 'Nota muy larga' using errcode = '23514'; end if;
  perform private.owner_lock(p_store_id);
  select * into bal from private.owner_balance(p_store_id);
  if p_amount > bal.debt then
    raise exception 'El abono (%) es más de lo que debe (%)', p_amount, bal.debt using errcode = 'P0001', hint = 'OWNER_OVERPAY';
  end if;
  insert into public.owner_payments (store_id, client_op_id, amount, notes) values (p_store_id, p_client_op_id, p_amount, v_notes)
  returning id into v_id;
  perform private.log_audit(p_store_id, 'owner.pay', 'owner_payments', v_id::text,
    jsonb_build_object('amount', p_amount, 'debt_after', bal.debt - p_amount), v_notes);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- Anular abono
create or replace function public.owner_void_payment(p_store_id uuid, p_payment_id uuid, p_reason text default null)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare p public.owner_payments; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform private.require_permission(p_store_id, 'owner.takes');
  if v_reason is not null and char_length(v_reason) > 300 then raise exception 'Motivo muy largo' using errcode = '23514'; end if;
  perform private.owner_lock(p_store_id);
  select * into p from public.owner_payments where id = p_payment_id and store_id = p_store_id for update;
  if not found then raise exception 'No encontrado' using errcode = 'P0002'; end if;
  if p.voided_at is not null then return; end if;
  update public.owner_payments set voided_at = now(), voided_by = (select auth.uid()), void_reason = v_reason where id = p.id;
  perform private.log_audit(p_store_id, 'owner.pay_void', 'owner_payments', p.id::text, jsonb_build_object('amount', p.amount), v_reason);
end;
$$;

-- ---------------------------------------------------------------- Resumen
create or replace function public.owner_overview(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare bal record;
begin
  perform private.require_permission(p_store_id, 'owner.takes');
  select * into bal from private.owner_balance(p_store_id);
  return jsonb_build_object(
    'taken', bal.taken, 'paid', bal.paid, 'debt', bal.debt,
    'takes', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'at', t.created_at, 'product_id', t.product_id, 'product_name', t.product_name,
               'unit_name', t.unit_name, 'quantity', t.quantity, 'unit_cost', t.unit_cost, 'amount', t.amount,
               'voided', t.voided_at is not null, 'void_reason', t.void_reason) order by t.created_at desc, t.line_no)
        from (select * from public.owner_takes where store_id = p_store_id order by created_at desc, line_no limit 300) t), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'amount', x.amount, 'notes', x.notes,
               'voided', x.voided_at is not null, 'void_reason', x.void_reason) order by x.created_at desc)
        from (select * from public.owner_payments where store_id = p_store_id order by created_at desc limit 200) x), '[]'::jsonb));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.owner_take_products(uuid, uuid, jsonb)',
    'public.owner_void_take(uuid, uuid, text)',
    'public.owner_pay(uuid, uuid, numeric, text)',
    'public.owner_void_payment(uuid, uuid, text)',
    'public.owner_overview(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------- Ganancia final: resta abonos del dueño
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
                          and bm.client_op_id is not null and bm.client_op_id = m.client_op_id)
       -- Lo devuelto a la caja por error ya no cuenta como sacado.
       and not exists (select 1 from public.cash_movements r where r.reverses_id = m.id)),
  pay as (
    select x.*, e.full_name from public.employee_payments x join public.employees e on e.id = x.employee_id
     where x.store_id = p_store_id and x.created_at >= b.v_start and x.created_at < b.v_end),
  own as (
    select x.* from public.owner_payments x
     where x.store_id = p_store_id and x.voided_at is null and x.created_at >= b.v_start and x.created_at < b.v_end)
  select jsonb_build_object(
    'total', (select coalesce(sum(-amount), 0) from w),
    'count', (select count(*) from w),
    'profit_total', (select coalesce(sum(-amount), 0) from w where from_profit),
    'sales_total', (select coalesce(sum(-amount), 0) from w where not from_profit),
    -- Salarios pagados (completos: lo entregado + productos + adelantos): se restan de la ganancia.
    'payroll_total', (select coalesce(sum(gross), 0) from pay),
    'payroll', coalesce((select jsonb_agg(jsonb_build_object('id', pay.id, 'at', pay.created_at, 'employee', pay.full_name, 'days', pay.days,
               'gross', pay.gross, 'products', pay.products_total, 'cash', pay.cash_total, 'net', pay.net) order by pay.created_at desc) from pay), '[]'::jsonb),
    -- Abonos del dueño por lo que se llevó: se restan de la ganancia general.
    'owner_total', (select coalesce(sum(amount), 0) from own),
    'owner', coalesce((select jsonb_agg(jsonb_build_object('id', own.id, 'at', own.created_at, 'amount', own.amount, 'notes', own.notes) order by own.created_at desc) from own), '[]'::jsonb),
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
