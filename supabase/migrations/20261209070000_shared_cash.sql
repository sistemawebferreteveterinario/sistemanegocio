-- =====================================================================
-- Caja compartida: una gaveta = una caja abierta para todos.
--  * Solo quien tiene «cash.manage» (el administrador) abre la caja. Un
--    empleado puede abrirla solo el día que el administrador lo autorice
--    (con el fondo fijo, si se lo dejó puesto).
--  * Mientras está abierta, todos venden, cobran y sacan dinero en ella
--    sin abrir nada. La cierra el administrador (o quien la abrió).
--  * Con varias cajas (gavetas): cada usuario trabaja en la suya
--    (store_members.cash_register_id); sin caja asignada, en la única abierta.
-- =====================================================================

alter table public.store_members add column if not exists cash_register_id uuid references public.cash_registers (id) on delete set null;

-- La caja abierta en la que trabaja un usuario.
create or replace function private.session_for(p_store uuid, p_user uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select s.id from public.cash_sessions s
      where s.store_id = p_store and s.opened_by = p_user and s.status = 'open' limit 1),
    (select s.id from public.cash_sessions s
       join public.store_members m on m.store_id = s.store_id and m.user_id = p_user and m.cash_register_id = s.register_id
      where s.store_id = p_store and s.status = 'open' limit 1),
    (select (array_agg(s.id))[1] from public.cash_sessions s
      where s.store_id = p_store and s.status = 'open'
        and not exists (select 1 from public.store_members m where m.store_id = p_store and m.user_id = p_user and m.cash_register_id is not null)
      having count(*) = 1))
  where p_user is not null
    and exists (select 1 from public.store_members m where m.store_id = p_store and m.user_id = p_user and m.active)
$$;
revoke all on function private.session_for(uuid, uuid) from public;

-- Para RLS: además de las propias, la caja compartida en la que trabajo.
create or replace function private.my_cash_session_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select cs.id from public.cash_sessions cs
   where cs.store_id in (select private.member_store_ids()) and cs.opened_by = (select auth.uid())
  union
  select x.id from (select private.session_for(m.sid, (select auth.uid())) as id
                      from (select private.member_store_ids() as sid) m) x
   where x.id is not null
$$;

-- ---------------------------------------------------------------- Autorizar a un empleado a abrir caja un día
create table public.cash_open_permits (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  work_date date not null,
  opening_amount numeric(14,2) check (opening_amount is null or (opening_amount >= 0 and opening_amount <= 99999999)),
  used_session_id uuid references public.cash_sessions (id),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (store_id, user_id, work_date)
);
alter table public.cash_open_permits enable row level security;
create policy cash_open_permits_select on public.cash_open_permits for select to authenticated
  using (store_id in (select private.stores_with_permission('cash.manage')) or user_id = (select auth.uid()));
revoke all on public.cash_open_permits from anon, authenticated;
grant select on public.cash_open_permits to authenticated;

create or replace function private.store_today(p_store uuid)
returns date
language sql stable security definer set search_path = ''
as $$ select (now() at time zone s.timezone)::date from public.stores s where s.id = p_store $$;
revoke all on function private.store_today(uuid) from public;

create or replace function public.permit_cash_open(p_store_id uuid, p_user_id uuid, p_date date, p_opening_amount numeric default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform private.require_permission(p_store_id, 'cash.manage');
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = p_user_id and m.active) then
    raise exception 'Ese usuario no es de este negocio' using errcode = '23514';
  end if;
  if p_date is null or p_date < private.store_today(p_store_id) or p_date > private.store_today(p_store_id) + 60 then
    raise exception 'Elija hoy o un día de los próximos 2 meses' using errcode = '22023';
  end if;
  if p_opening_amount is not null and (p_opening_amount < 0 or p_opening_amount <> round(p_opening_amount, 2) or p_opening_amount > 99999999) then
    raise exception 'Fondo inicial no válido' using errcode = '23514';
  end if;
  insert into public.cash_open_permits (store_id, user_id, work_date, opening_amount)
  values (p_store_id, p_user_id, p_date, p_opening_amount)
  on conflict (store_id, user_id, work_date) do update set opening_amount = excluded.opening_amount
  returning id into v_id;
  perform private.log_audit(p_store_id, 'cash.permit', 'cash_open_permits', v_id::text,
    jsonb_build_object('user', private.user_name(p_user_id), 'date', p_date, 'opening_amount', p_opening_amount));
  return v_id;
end;
$$;

create or replace function public.revoke_cash_open_permit(p_store_id uuid, p_permit_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare p public.cash_open_permits;
begin
  perform private.require_permission(p_store_id, 'cash.manage');
  delete from public.cash_open_permits where id = p_permit_id and store_id = p_store_id and used_session_id is null returning * into p;
  if not found then raise exception 'Autorización no encontrada o ya usada' using errcode = 'P0002'; end if;
  perform private.log_audit(p_store_id, 'cash.permit_revoke', 'cash_open_permits', p.id::text,
    jsonb_build_object('user', private.user_name(p.user_id), 'date', p.work_date));
end;
$$;

-- ¿Puedo abrir caja hoy? (para mostrar el botón o el aviso)
create or replace function public.cash_open_status(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare p public.cash_open_permits;
begin
  if not private.is_member(p_store_id) then raise exception 'No pertenece a este establecimiento' using errcode = '42501'; end if;
  if private.has_permission(p_store_id, 'cash.manage') then
    return jsonb_build_object('can_open', true, 'manager', true, 'opening_amount', null);
  end if;
  select * into p from public.cash_open_permits
   where store_id = p_store_id and user_id = (select auth.uid()) and work_date = private.store_today(p_store_id) and used_session_id is null;
  return jsonb_build_object('can_open', found and private.has_permission(p_store_id, 'cash.operate'), 'manager', false,
                            'opening_amount', case when found then p.opening_amount end);
end;
$$;

-- Asignar la caja (gaveta) de un usuario; solo hace falta con varias cajas.
create or replace function public.set_member_register(p_store_id uuid, p_member_id uuid, p_register_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform private.require_permission(p_store_id, 'users.manage');
  if p_register_id is not null and not exists (select 1 from public.cash_registers r where r.id = p_register_id and r.store_id = p_store_id) then
    raise exception 'Caja no válida' using errcode = '23514';
  end if;
  update public.store_members set cash_register_id = p_register_id where id = p_member_id and store_id = p_store_id;
  if not found then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
end;
$$;


-- Pantalla del administrador: autorizaciones pendientes y quién trabaja en qué caja.
create or replace function public.cash_open_permits_overview(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_today date;
begin
  perform private.require_permission(p_store_id, 'cash.manage');
  v_today := private.store_today(p_store_id);
  return jsonb_build_object(
    'today', v_today,
    'permits', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'user_id', p.user_id, 'user_name', private.user_name(p.user_id),
                                 'work_date', p.work_date, 'opening_amount', p.opening_amount, 'used', p.used_session_id is not null)
                               order by p.work_date, private.user_name(p.user_id))
                          from public.cash_open_permits p where p.store_id = p_store_id and p.work_date >= v_today), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object('member_id', m.id, 'user_id', m.user_id, 'name', private.user_name(m.user_id),
                                 'cash_register_id', m.cash_register_id) order by private.user_name(m.user_id))
                          from public.store_members m where m.store_id = p_store_id and m.active
                           and m.user_id <> (select auth.uid())), '[]'::jsonb));
end;
$$;
revoke all on function public.cash_open_permits_overview(uuid) from public, anon;
grant execute on function public.cash_open_permits_overview(uuid) to authenticated;

-- ---------------------------------------------------------------- Abrir / ver mi caja
create or replace function public.open_cash_session(p_store_id uuid, p_register_id uuid, p_opening_amount numeric, p_notes text default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id uuid; v_permit public.cash_open_permits; v_manager boolean;
begin
  if (select auth.uid()) is null then raise exception 'Sesión no válida' using errcode = '42501'; end if;
  if not exists (select 1 from public.cash_registers r where r.id = p_register_id and r.store_id = p_store_id and r.active) then
    raise exception 'Caja no válida o inactiva' using errcode = '23514';
  end if;
  if p_opening_amount is null or p_opening_amount < 0 or p_opening_amount <> round(p_opening_amount, 2) then
    raise exception 'Monto de apertura no válido' using errcode = '23514';
  end if;
  if exists (select 1 from public.cash_sessions s where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open') then
    raise exception 'Usted ya tiene una caja abierta' using errcode = 'P0001', hint = 'CASH_ALREADY_OPEN';
  end if;
  if exists (select 1 from public.cash_sessions s where s.register_id = p_register_id and s.status = 'open') then
    raise exception 'Esta caja ya está abierta' using errcode = 'P0001', hint = 'REGISTER_BUSY';
  end if;
  v_manager := private.has_permission(p_store_id, 'cash.manage');
  if not v_manager then
    if not private.has_permission(p_store_id, 'cash.operate') then
      raise exception 'No tiene permiso para operar caja' using errcode = '42501';
    end if;
    select * into v_permit from public.cash_open_permits
     where store_id = p_store_id and user_id = (select auth.uid()) and work_date = private.store_today(p_store_id) and used_session_id is null
     for update;
    if not found then
      raise exception 'Solo el administrador abre la caja. Pídale que lo autorice para hoy.' using errcode = '42501', hint = 'CASH_OPEN_NOT_ALLOWED';
    end if;
    if v_permit.opening_amount is not null and p_opening_amount is distinct from v_permit.opening_amount then
      raise exception 'El fondo inicial autorizado es %', v_permit.opening_amount using errcode = '23514', hint = 'CASH_OPEN_AMOUNT';
    end if;
  end if;
  insert into public.cash_sessions (store_id, register_id, opened_by, opening_amount, notes)
  values (p_store_id, p_register_id, (select auth.uid()), p_opening_amount, nullif(btrim(coalesce(p_notes, '')), ''))
  returning id into v_id;
  if v_permit.id is not null then update public.cash_open_permits set used_session_id = v_id where id = v_permit.id; end if;
  perform private.log_audit(p_store_id, 'cash.open', 'cash_sessions', v_id::text,
    jsonb_build_object('opening_amount', p_opening_amount, 'authorized', v_permit.id is not null));
  return v_id;
end;
$$;

create or replace function public.get_my_cash_session(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_id uuid; v_s public.cash_sessions;
begin
  if not private.is_member(p_store_id) then raise exception 'No pertenece a este establecimiento' using errcode = '42501'; end if;
  v_id := private.session_for(p_store_id, (select auth.uid()));
  if v_id is null then return null; end if;
  select * into v_s from public.cash_sessions where id = v_id;
  return private.cash_session_summary(v_id) || jsonb_build_object(
    'opened_by_me', v_s.opened_by = (select auth.uid()),
    'opened_by_name', private.user_name(v_s.opened_by),
    'can_close', private.has_permission(p_store_id, 'cash.manage')
                 or (v_s.opened_by = (select auth.uid()) and private.has_permission(p_store_id, 'cash.operate')));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.permit_cash_open(uuid, uuid, date, numeric)',
    'public.revoke_cash_open_permit(uuid, uuid)',
    'public.cash_open_status(uuid)',
    'public.set_member_register(uuid, uuid, uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------- Todo lo que usaba «mi caja» ahora usa la caja en la que trabajo
CREATE OR REPLACE FUNCTION private.my_open_session(p_store uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid;
begin
  select s.id into v from public.cash_sessions s
   where s.store_id = p_store and s.id = (select private.session_for(p_store, (select auth.uid())))
   for update;
  if v is null then
    raise exception 'Abra su caja primero' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION private.sale_register(p_store_id uuid, p_client_op_id uuid, p_items jsonb, p_payments jsonb DEFAULT '[]'::jsonb, p_customer_id uuid DEFAULT NULL::uuid, p_global_discount numeric DEFAULT 0, p_cash_received numeric DEFAULT NULL::numeric, p_due_date date DEFAULT NULL::date, p_notes text DEFAULT NULL::text, p_credit_override boolean DEFAULT false, p_source_sale_id uuid DEFAULT NULL::uuid, p_new_sale_id uuid DEFAULT NULL::uuid, p_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_created_by uuid DEFAULT NULL::uuid, p_offline jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_set public.business_settings;
  v_sale public.sales;
  v_cust public.customers;
  v_item jsonb;
  v_pay jsonb;
  v_row record;
  v_lines jsonb := '[]'::jsonb;
  v_line jsonb;
  v_idx integer := 0;
  v_qty numeric;
  v_disc numeric;
  v_gross numeric;
  v_base numeric;
  v_avg numeric;
  v_subtotal numeric := 0;
  v_line_disc numeric := 0;
  v_gd numeric := coalesce(p_global_discount, 0);
  v_net_total numeric;
  v_alloc numeric;
  v_alloc_sum numeric := 0;
  v_max_idx integer;
  v_discount numeric;
  v_total numeric;
  v_cost_total numeric := 0;
  v_paid numeric := 0;
  v_cash numeric := 0;
  v_credit numeric;
  v_received numeric := 0;
  v_change numeric := 0;
  v_type text;
  v_session uuid;
  v_prev numeric;
  v_new numeric;
  v_due date;
  v_num bigint;
  v_code text;
  v_sale_id uuid;
  v_disc_by uuid;
  v_override_by uuid;
  v_src record;
  v_used uuid[] := '{}';
  v_inherited numeric := 0;
  -- Venta hecha sin internet (llega al sincronizar): se registra tal como ocurrió y
  -- lo que no cuadre (precio, crédito, existencia, permisos) se anota para revisión.
  v_off boolean := p_offline is not null;
  v_actor uuid;
  v_issues jsonb := '[]'::jsonb;
  v_dev_price numeric;
  v_tmp jsonb;
  v_day date;
begin
  v_actor := case when v_off then nullif(p_offline->>'seller_id', '')::uuid else v_uid end;
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;

  -- Idempotencia: un reintento devuelve la venta ya registrada.
  select * into v_sale from public.sales s where s.store_id = p_store_id and s.client_op_id = p_client_op_id;
  if found then
    return jsonb_build_object('sale_id', v_sale.id, 'invoice_code', v_sale.invoice_code, 'total', v_sale.total,
                              'change_amount', v_sale.change_amount, 'existing', true);
  end if;

  select * into v_set from public.business_settings b where b.store_id = p_store_id;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos' using errcode = '23514';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'Demasiadas líneas en una sola venta (máx. 200)' using errcode = '23514';
  end if;

  -- 1) Validar líneas con precios y costos de la base de datos ----------
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_idx := v_idx + 1;
    v_qty := (v_item->>'quantity')::numeric;
    v_disc := coalesce(nullif(v_item->>'discount_amount', '')::numeric, 0);
    if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 4) then
      raise exception 'Línea %: cantidad no válida', v_idx using errcode = '23514';
    end if;
    if v_disc < 0 or v_disc <> round(v_disc, 2) then
      raise exception 'Línea %: descuento no válido', v_idx using errcode = '23514';
    end if;

    select pu.id, pu.product_id, pu.name as unit_name, pu.factor, pu.price, pu.allows_fraction, pu.active as pu_active,
           p.name as product_name, p.sku, p.active as p_active, p.track_inventory,
           coalesce(c.avg_cost, 0) as avg_cost
      into v_row
      from public.product_units pu
      join public.products p on p.id = pu.product_id
      left join public.product_costs c on c.product_id = p.id
     where pu.id = nullif(v_item->>'product_unit_id', '')::uuid and pu.store_id = p_store_id;
    if not found then
      raise exception 'Línea %: producto no disponible', v_idx using errcode = '23514';
    end if;
    -- Edición: una línea que ya estaba en la venta conserva su precio, costo y nombre.
    if nullif(v_item->>'source_item_id', '') is not null then
      if p_source_sale_id is null then
        raise exception 'Línea %: referencia no válida', v_idx using errcode = '22023';
      end if;
      select i.id, i.unit_price, i.unit_cost, i.unit_factor, i.quantity, i.discount_amount, i.product_name, i.product_sku, i.unit_name
        into v_src from public.sale_items i
       where i.id = (v_item->>'source_item_id')::uuid and i.sale_id = p_source_sale_id and i.product_unit_id = v_row.id;
      if not found or v_src.id = any(v_used) then
        raise exception 'Línea %: no corresponde a la venta que se edita', v_idx using errcode = '23514';
      end if;
      v_used := v_used || v_src.id;
      v_row.price := v_src.unit_price;
      v_row.avg_cost := v_src.unit_cost;
      v_row.factor := v_src.unit_factor;
      v_row.product_name := v_src.product_name;
      v_row.sku := v_src.product_sku;
      v_row.unit_name := v_src.unit_name;
      -- El descuento que la línea ya tenía (proporcional a la cantidad) no pide permiso otra vez.
      v_inherited := v_inherited + least(v_disc, round(v_src.discount_amount * least(v_qty, v_src.quantity) / v_src.quantity, 2));
    elsif not (v_row.pu_active and v_row.p_active) then
      if not v_off then
        raise exception '«%» (%) no está disponible para la venta', v_row.product_name, v_row.unit_name using errcode = '23514';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'PRODUCT_INACTIVE', 'line', v_idx, 'product', v_row.product_name);
    end if;
    -- Sin internet se cobró el precio que tenía el equipo: ese es el que vale (el cliente ya pagó).
    if v_off and nullif(v_item->>'unit_price', '') is not null then
      v_dev_price := (v_item->>'unit_price')::numeric;
      if v_dev_price < 0 or v_dev_price <> round(v_dev_price, 2) then
        raise exception 'Línea %: precio no válido', v_idx using errcode = '23514';
      end if;
      if v_dev_price <> v_row.price then
        v_issues := v_issues || jsonb_build_object('code', 'PRICE_CHANGED', 'line', v_idx, 'product', v_row.product_name,
                                                   'device_price', v_dev_price, 'current_price', v_row.price);
        v_row.price := v_dev_price;
      end if;
    end if;
    if not v_row.allows_fraction and v_qty <> trunc(v_qty) then
      raise exception '«%» por % no admite cantidades fraccionadas', v_row.product_name, v_row.unit_name using errcode = '23514';
    end if;

    v_gross := round(v_qty * v_row.price, 2);
    if v_disc > v_gross then
      raise exception 'Línea %: el descuento supera el importe', v_idx using errcode = '23514';
    end if;
    v_base := round(v_qty * v_row.factor, 4);
    if v_base <= 0 then
      raise exception 'Línea %: cantidad demasiado pequeña', v_idx using errcode = '23514';
    end if;

    v_lines := v_lines || jsonb_build_object(
      'line_no', v_idx, 'product_id', v_row.product_id, 'product_unit_id', v_row.id,
      'product_name', v_row.product_name, 'sku', v_row.sku, 'unit_name', v_row.unit_name,
      'quantity', v_qty, 'factor', v_row.factor, 'base_qty', v_base, 'unit_price', v_row.price,
      'gross', v_gross, 'disc', v_disc, 'track', v_row.track_inventory, 'avg_cost', v_row.avg_cost);
    v_subtotal := v_subtotal + v_gross;
    v_line_disc := v_line_disc + v_disc;
  end loop;

  -- 2) Descuentos -------------------------------------------------------
  if v_gd < 0 or v_gd <> round(v_gd, 2) then
    raise exception 'Descuento general no válido' using errcode = '23514';
  end if;
  v_net_total := v_subtotal - v_line_disc;
  if v_gd > v_net_total then
    raise exception 'El descuento general supera el total' using errcode = '23514';
  end if;
  v_discount := v_line_disc + v_gd;
  if v_discount > v_inherited then
    if not private.actor_can(p_store_id, v_actor, 'sales.discount') then
      if not v_off then
        raise exception 'No tiene permiso para aplicar descuentos' using errcode = '42501';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'DISCOUNT_NOT_ALLOWED', 'discount', v_discount);
    end if;
    if v_subtotal > 0 and v_discount * 100 / v_subtotal > coalesce(v_set.max_discount_percent, 0) then
      if not private.actor_can(p_store_id, v_actor, 'sales.discount_override') then
        if not v_off then
          raise exception 'El descuento (% %%) supera el máximo permitido (% %%)',
            round(v_discount * 100 / v_subtotal, 2), v_set.max_discount_percent
            using errcode = '42501', hint = 'DISCOUNT_LIMIT';
        end if;
        v_issues := v_issues || jsonb_build_object('code', 'DISCOUNT_LIMIT', 'percent', round(v_discount * 100 / v_subtotal, 2),
                                                   'max', v_set.max_discount_percent);
      end if;
      v_disc_by := v_actor;
    end if;
  end if;

  -- Prorrateo del descuento general (el redondeo se ajusta en la línea de mayor importe).
  if v_gd > 0 then
    select (l->>'line_no')::int into v_max_idx from jsonb_array_elements(v_lines) l
     order by (l->>'gross')::numeric - (l->>'disc')::numeric desc limit 1;
    for v_idx in 0 .. jsonb_array_length(v_lines) - 1 loop
      v_line := v_lines->v_idx;
      if (v_line->>'line_no')::int <> v_max_idx then
        v_alloc := round(v_gd * ((v_line->>'gross')::numeric - (v_line->>'disc')::numeric) / v_net_total, 2);
        v_alloc_sum := v_alloc_sum + v_alloc;
        v_lines := jsonb_set(v_lines, array[v_idx::text, 'disc'], to_jsonb((v_line->>'disc')::numeric + v_alloc));
      end if;
    end loop;
    for v_idx in 0 .. jsonb_array_length(v_lines) - 1 loop
      v_line := v_lines->v_idx;
      if (v_line->>'line_no')::int = v_max_idx then
        v_lines := jsonb_set(v_lines, array[v_idx::text, 'disc'], to_jsonb((v_line->>'disc')::numeric + (v_gd - v_alloc_sum)));
        if (v_lines->v_idx->>'disc')::numeric > (v_line->>'gross')::numeric then
          raise exception 'No fue posible distribuir el descuento general' using errcode = '23514';
        end if;
      end if;
    end loop;
  end if;
  v_total := v_subtotal - v_discount;

  for v_line in select value from jsonb_array_elements(v_lines) loop
    v_cost_total := v_cost_total + round((v_line->>'base_qty')::numeric * (v_line->>'avg_cost')::numeric, 2);
  end loop;

  -- 3) Pagos ------------------------------------------------------------
  if p_payments is not null and jsonb_typeof(p_payments) <> 'array' then
    raise exception 'Pagos no válidos' using errcode = '22023';
  end if;
  for v_pay in select value from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) loop
    if (v_pay->>'method') not in ('cash','card','transfer') then
      raise exception 'Forma de pago no válida' using errcode = '23514';
    end if;
    if (v_pay->>'amount')::numeric is null or (v_pay->>'amount')::numeric <= 0
       or (v_pay->>'amount')::numeric <> round((v_pay->>'amount')::numeric, 2) then
      raise exception 'Monto de pago no válido' using errcode = '23514';
    end if;
    v_paid := v_paid + (v_pay->>'amount')::numeric;
    if v_pay->>'method' = 'cash' then v_cash := v_cash + (v_pay->>'amount')::numeric; end if;
  end loop;
  if v_paid > v_total then
    raise exception 'Los pagos (%) superan el total (%). El excedente en efectivo se registra como vuelto.', v_paid, v_total
      using errcode = '23514';
  end if;
  v_credit := v_total - v_paid;
  if v_cash > 0 then
    v_received := coalesce(p_cash_received, v_cash);
    if v_received < v_cash or v_received <> round(v_received, 2) then
      raise exception 'El efectivo recibido es menor que el monto en efectivo' using errcode = '23514';
    end if;
    v_change := v_received - v_cash;
  end if;
  v_type := case when v_credit = 0 then 'cash' when v_paid = 0 then 'credit' else 'mixed' end;

  -- 4) Cliente y crédito -------------------------------------------------
  if p_customer_id is not null then
    select * into v_cust from public.customers c where c.id = p_customer_id and c.store_id = p_store_id;
    if not found or (not v_cust.active and not v_off) then
      raise exception 'Cliente no válido o inactivo' using errcode = '23514';
    end if;
    if not v_cust.active then
      v_issues := v_issues || jsonb_build_object('code', 'CUSTOMER_INACTIVE', 'customer', v_cust.full_name);
    end if;
    select a.balance into v_prev from public.customer_accounts a where a.customer_id = p_customer_id for update;
    v_prev := coalesce(v_prev, 0);
    v_new := v_prev;
  end if;
  if v_credit > 0 then
    if p_customer_id is null then
      raise exception 'Para vender al crédito seleccione un cliente' using errcode = '23514', hint = 'CUSTOMER_REQUIRED';
    end if;
    if not private.actor_can(p_store_id, v_actor, 'credit.sell') then
      if not v_off then
        raise exception 'No tiene permiso para realizar esta operación (credit.sell)' using errcode = '42501';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'CREDIT_NOT_ALLOWED');
    end if;
    if v_cust.credit_blocked then
      if not v_off then
        raise exception 'El crédito de % está bloqueado', v_cust.full_name using errcode = 'P0001', hint = 'CREDIT_BLOCKED';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'CREDIT_BLOCKED', 'customer', v_cust.full_name);
    end if;
    if v_prev + v_credit > v_cust.credit_limit then
      if v_off then
        v_issues := v_issues || jsonb_build_object('code', 'CREDIT_LIMIT', 'customer', v_cust.full_name,
                                                   'limit', v_cust.credit_limit, 'previous', v_prev, 'credit', v_credit);
      elsif not (coalesce(p_credit_override, false) and private.has_permission(p_store_id, 'credit.override_limit')) then
        raise exception 'La venta supera el límite de crédito de % (límite %, saldo %, disponible %)',
          v_cust.full_name, v_cust.credit_limit, v_prev, greatest(v_cust.credit_limit - v_prev, 0)
          using errcode = 'P0001', hint = 'CREDIT_LIMIT';
      else
        v_override_by := v_uid;
      end if;
    end if;
    v_new := v_prev + v_credit;
    -- Sin internet, el plazo cuenta desde el día en que se vendió.
    v_day := case when v_off then (coalesce(p_created_at, now()) at time zone
               coalesce((select s.timezone from public.stores s where s.id = p_store_id), 'America/Managua'))::date
             else private.store_today(p_store_id) end;
    v_due := coalesce(p_due_date, v_day + coalesce(v_cust.credit_days, v_set.default_credit_days));
    if not v_off and v_due is not null and v_due < private.store_today(p_store_id) then
      raise exception 'La fecha de vencimiento no puede ser anterior a hoy' using errcode = '23514';
    end if;
  end if;

  -- 5) Caja ---------------------------------------------------------------
  if v_off then
    -- La caja que el vendedor tenía abierta (la indicada por el equipo o la abierta ahora).
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, v_actor))
     order by (s.id = nullif(p_offline->>'cash_session_id', '')::uuid) desc, s.opened_at desc limit 1;
    if v_session is null and v_cash > 0 then
      v_issues := v_issues || jsonb_build_object('code', 'NO_CASH_SESSION', 'cash', v_cash);
    end if;
  else
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, v_uid));
    if v_session is null and (v_cash > 0 or coalesce(v_set.require_open_cash_for_sales, true)) then
      raise exception 'Abra su caja antes de %', case when p_source_sale_id is null then 'vender' else 'editar ventas' end using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  end if;

  -- 6) Registrar ------------------------------------------------------------
  v_num := private.next_number(p_store_id, 'sale');
  if v_off then
    -- Número de la serie del equipo. Si ya existe (equipo reinstalado), el siguiente libre.
    v_code := p_offline->>'invoice_code';
    if exists (select 1 from public.sales s where s.store_id = p_store_id and s.invoice_code = v_code) then
      v_code := (p_offline->>'series') || '-' || lpad((private.series_last_number(p_store_id, p_offline->>'series') + 1)::text, 6, '0');
      v_issues := v_issues || jsonb_build_object('code', 'RENUMBERED', 'device_invoice', p_offline->>'invoice_code', 'invoice', v_code);
    end if;
  else
    v_code := coalesce(nullif(v_set.invoice_prefix, ''), '') || case when coalesce(v_set.invoice_prefix, '') <> '' then '-' else '' end
              || lpad(v_num::text, 6, '0');
  end if;

  insert into public.sales (id, store_id, sale_number, invoice_code, client_op_id, customer_id, cash_session_id, sale_type,
                            subtotal, discount_total, total, cost_total, paid_amount, credit_amount, cash_received,
                            change_amount, customer_prev_balance, customer_new_balance, due_date, notes,
                            discount_authorized_by, credit_override_by, created_by, created_at, replaces_sale_id, edited_by, offline_device_id)
  values (coalesce(p_new_sale_id, gen_random_uuid()), p_store_id, v_num, v_code, p_client_op_id, p_customer_id, v_session, v_type,
          v_subtotal, v_discount, v_total, v_cost_total, v_paid, v_credit, v_received,
          v_change, v_prev, v_new, case when v_credit > 0 then v_due end,
          nullif(btrim(coalesce(p_notes, '')), ''), v_disc_by, v_override_by, coalesce(p_created_by, v_uid),
          coalesce(p_created_at, now()), p_source_sale_id, case when p_source_sale_id is not null then v_uid end,
          case when v_off then nullif(p_offline->>'device_id', '')::uuid end)
  returning id into v_sale_id;

  for v_line in select value from jsonb_array_elements(v_lines) loop
    insert into public.sale_items (store_id, sale_id, line_no, product_id, product_unit_id, product_name, product_sku,
                                   unit_name, quantity, unit_factor, base_quantity, unit_price, discount_amount,
                                   line_total, unit_cost, cost_total)
    values (p_store_id, v_sale_id, (v_line->>'line_no')::int, (v_line->>'product_id')::uuid, (v_line->>'product_unit_id')::uuid,
            v_line->>'product_name', v_line->>'sku', v_line->>'unit_name', (v_line->>'quantity')::numeric,
            (v_line->>'factor')::numeric, (v_line->>'base_qty')::numeric, (v_line->>'unit_price')::numeric,
            (v_line->>'disc')::numeric, (v_line->>'gross')::numeric - (v_line->>'disc')::numeric,
            (v_line->>'avg_cost')::numeric, round((v_line->>'base_qty')::numeric * (v_line->>'avg_cost')::numeric, 2));
  end loop;

  -- Inventario: en orden de producto para evitar bloqueos cruzados entre ventas simultáneas.
  for v_line in select value from jsonb_array_elements(v_lines) l
                 where (l->>'track')::boolean order by l->>'product_id', (l->>'line_no')::int loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, allow_negative)
    values (p_store_id, (v_line->>'product_id')::uuid, 'sale', -(v_line->>'base_qty')::numeric,
            (v_line->>'product_unit_id')::uuid, (v_line->>'quantity')::numeric, (v_line->>'factor')::numeric,
            'sale', v_sale_id, coalesce(v_set.allow_negative_stock, false) or v_off);
  end loop;
  if v_off then
    select coalesce(jsonb_agg(jsonb_build_object('code', 'NEGATIVE_STOCK', 'product', p.name, 'stock', b.quantity)), '[]'::jsonb)
      into v_tmp
      from public.inventory_balances b join public.products p on p.id = b.product_id
     where b.quantity < 0 and b.product_id in (select (l->>'product_id')::uuid from jsonb_array_elements(v_lines) l where (l->>'track')::boolean);
    v_issues := v_issues || v_tmp;
  end if;

  for v_pay in select value from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) loop
    insert into public.sale_payments (store_id, sale_id, method, amount, reference, bank_account_id)
    values (p_store_id, v_sale_id, v_pay->>'method', (v_pay->>'amount')::numeric,
            nullif(btrim(coalesce(v_pay->>'reference', '')), ''), nullif(v_pay->>'bank_account_id', '')::uuid);
  end loop;

  if v_cash > 0 and v_session is not null then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'sale', v_cash, case when p_source_sale_id is null then 'Venta ' else 'Venta editada ' end || v_code, 'sale', v_sale_id);
  end if;

  if v_credit > 0 then
    insert into public.receivables (store_id, customer_id, sale_id, original_amount, due_date)
    values (p_store_id, p_customer_id, v_sale_id, v_credit, v_due);
    insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id, description)
    values (p_store_id, p_customer_id, 'charge', v_credit, v_sale_id, 'Venta al crédito ' || v_code);
  end if;

  if p_source_sale_id is null then
  perform private.log_audit(p_store_id, case when v_off then 'sale.offline' else 'sale.create' end, 'sales', v_sale_id::text,
    jsonb_build_object('invoice', v_code, 'total', v_total, 'type', v_type, 'discount', v_discount,
                       'credit_override', v_override_by is not null, 'discount_override', v_disc_by is not null)
    || case when v_off then jsonb_build_object('seller_id', v_actor, 'device_id', p_offline->>'device_id', 'issues', v_issues) else '{}'::jsonb end);
  end if;

  return jsonb_build_object('sale_id', v_sale_id, 'invoice_code', v_code, 'total', v_total,
                            'change_amount', v_change, 'existing', false, 'type', v_type, 'discount', v_discount)
         || case when v_off then jsonb_build_object('issues', v_issues) else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.sale_void_apply(p_store_id uuid, p_sale_id uuid, p_reason text, p_label text, p_replaced_by uuid)
 RETURNS sales
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sale public.sales;
  v_rec public.receivables;
  v_cash numeric;
  v_session uuid;
  v_item record;
begin
  select * into v_sale from public.sales s where s.id = p_sale_id and s.store_id = p_store_id for update;
  if not found then raise exception 'Venta no encontrada' using errcode = 'P0002'; end if;
  if v_sale.status <> 'completed' then raise exception 'La venta ya está anulada' using errcode = 'P0001'; end if;

  -- Crédito: solo si no tiene abonos aplicados.
  if v_sale.credit_amount > 0 then
    select * into v_rec from public.receivables r where r.sale_id = v_sale.id for update;
    if v_rec.paid_amount > 0 then
      raise exception 'La venta tiene abonos aplicados (%); anúlelos antes de % la venta', v_rec.paid_amount,
        case when p_replaced_by is null then 'anular' else 'editar' end
        using errcode = 'P0001', hint = 'SALE_HAS_PAYMENTS';
    end if;
    perform set_config('app.allow_receivable_update', 'on', true);
    update public.receivables set status = 'voided' where id = v_rec.id;
    perform set_config('app.allow_receivable_update', 'off', true);
    insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id, description)
    values (p_store_id, v_sale.customer_id, 'charge_void', -v_sale.credit_amount, v_sale.id, p_label || ' ' || v_sale.invoice_code);
  end if;

  -- Efectivo: se devuelve desde la caja abierta de quien anula o edita.
  select coalesce(sum(p.amount), 0) into v_cash from public.sale_payments p where p.sale_id = v_sale.id and p.method = 'cash';
  if v_cash > 0 then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, (select auth.uid())));
    if v_session is null then
      raise exception 'Abra su caja para registrar la devolución del efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'sale_void', -v_cash, p_label || ' ' || v_sale.invoice_code, 'sale', v_sale.id);
  end if;

  -- Inventario: se devuelve lo que la venta descontó, a su costo original.
  for v_item in
    select i.product_id, i.product_unit_id, i.quantity, i.unit_factor, i.base_quantity, i.unit_cost
      from public.sale_items i
      join public.products p on p.id = i.product_id
     where i.sale_id = v_sale.id and p.track_inventory
       and exists (select 1 from public.inventory_movements m
                    where m.reference_type = 'sale' and m.reference_id = v_sale.id and m.product_id = i.product_id)
     order by i.product_id, i.line_no
  loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, reason)
    values (p_store_id, v_item.product_id, 'sale_void', v_item.base_quantity, v_item.unit_cost, v_item.product_unit_id,
            v_item.quantity, v_item.unit_factor, 'sale', v_sale.id, p_label || ' ' || v_sale.invoice_code);
  end loop;

  perform set_config('app.allow_document_void', 'on', true);
  update public.sales
     set status = 'voided', voided_by = (select auth.uid()), voided_at = now(), void_reason = btrim(p_reason),
         replaced_by_sale_id = p_replaced_by
   where id = v_sale.id
  returning * into v_sale;
  perform set_config('app.allow_document_void', 'off', true);
  return v_sale;
end;
$function$;

CREATE OR REPLACE FUNCTION private.tg_sale_void_employee()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.employee_charges; v_session uuid;
begin
  if not (old.status = 'completed' and new.status = 'voided') then return new; end if;
  select * into c from public.employee_charges where sale_id = new.id and voided_at is null for update;
  if not found then return new; end if;
  if new.replaced_by_sale_id is not null then
    raise exception 'Es un producto que llevó un empleado: no se edita. Anúlelo y anótelo otra vez en Empleados.' using errcode = 'P0001';
  end if;
  if c.payment_id is not null then
    raise exception 'Ese producto ya se le descontó al empleado en su pago; no se puede anular.' using errcode = 'P0001';
  end if;
  select s.id into v_session from public.cash_sessions s
   where s.store_id = new.store_id and s.id = (select private.session_for(new.store_id, (select auth.uid())));
  if v_session is null then
    raise exception 'Abra su caja primero' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id, created_by, from_profit)
  values (new.store_id, v_session, 'income', c.amount, left('Anulado: producto para empleado (' || new.invoice_code || ')', 300),
          'employee_charge', c.id, (select auth.uid()), false);
  update public.employee_charges set voided_at = now() where id = c.id;
  perform private.log_audit(new.store_id, 'employee.product_void', 'employee_charges', c.id::text,
    jsonb_build_object('sale', new.invoice_code, 'amount', c.amount));
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_purchase(p_store_id uuid, p_client_op_id uuid, p_items jsonb, p_supplier_id uuid DEFAULT NULL::uuid, p_document_number text DEFAULT NULL::text, p_purchase_date date DEFAULT NULL::date, p_notes text DEFAULT NULL::text, p_paid_from_cash boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_p public.purchases;
  v_item jsonb;
  v_row record;
  v_idx integer := 0;
  v_qty numeric;
  v_cost numeric;
  v_line numeric;
  v_total numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_l jsonb;
  v_date date;
  v_today date := private.store_today(p_store_id);
  v_supplier text;
  v_session uuid;
  v_num bigint;
  v_code text;
  v_id uuid;
begin
  perform private.require_permission(p_store_id, 'purchases.manage');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;

  select * into v_p from public.purchases p where p.store_id = p_store_id and p.client_op_id = p_client_op_id;
  if found then
    return jsonb_build_object('purchase_id', v_p.id, 'purchase_number', v_p.purchase_number, 'total', v_p.total, 'existing', true);
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La compra no tiene productos' using errcode = '23514';
  end if;
  if jsonb_array_length(p_items) > 300 then
    raise exception 'Demasiadas líneas en una sola compra (máx. 300)' using errcode = '23514';
  end if;

  v_date := coalesce(p_purchase_date, v_today);
  if v_date > v_today then raise exception 'La fecha de compra no puede ser futura' using errcode = '23514'; end if;
  if v_date < v_today - 366 then raise exception 'La fecha de compra es demasiado antigua' using errcode = '23514'; end if;
  if length(coalesce(p_document_number, '')) > 60 or length(coalesce(p_notes, '')) > 1000 then
    raise exception 'Número de documento o notas demasiado largos' using errcode = '23514';
  end if;

  if p_supplier_id is not null then
    select s.name into v_supplier from public.suppliers s where s.id = p_supplier_id and s.store_id = p_store_id and s.active;
    if not found then raise exception 'Proveedor no válido o inactivo' using errcode = '23514'; end if;
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_idx := v_idx + 1;
    v_qty := (v_item->>'quantity')::numeric;
    v_cost := (v_item->>'unit_cost')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 4) then
      raise exception 'Línea %: cantidad no válida', v_idx using errcode = '23514';
    end if;
    if v_cost is null or v_cost < 0 or v_cost <> round(v_cost, 4) then
      raise exception 'Línea %: costo no válido', v_idx using errcode = '23514';
    end if;
    select pu.id, pu.product_id, pu.name as unit_name, pu.factor, pu.allows_fraction, pu.active as pu_active,
           p.name as product_name, p.active as p_active, p.track_inventory
      into v_row
      from public.product_units pu join public.products p on p.id = pu.product_id
     where pu.id = nullif(v_item->>'product_unit_id', '')::uuid and pu.store_id = p_store_id;
    if not found then raise exception 'Línea %: producto no disponible', v_idx using errcode = '23514'; end if;
    if not (v_row.pu_active and v_row.p_active) then
      raise exception '«%» (%) está inactivo', v_row.product_name, v_row.unit_name using errcode = '23514';
    end if;
    if not v_row.track_inventory then
      raise exception '«%» no controla inventario; no se registra en compras', v_row.product_name using errcode = '23514';
    end if;
    if not v_row.allows_fraction and v_qty <> trunc(v_qty) then
      raise exception '«%» por % no admite cantidades fraccionadas', v_row.product_name, v_row.unit_name using errcode = '23514';
    end if;
    v_line := round(v_qty * v_cost, 2);
    v_total := v_total + v_line;
    v_lines := v_lines || jsonb_build_object('line_no', v_idx, 'product_id', v_row.product_id, 'product_unit_id', v_row.id,
      'product_name', v_row.product_name, 'unit_name', v_row.unit_name, 'quantity', v_qty, 'factor', v_row.factor,
      'base_qty', round(v_qty * v_row.factor, 4), 'unit_cost', v_cost, 'line_total', v_line);
  end loop;

  if coalesce(p_paid_from_cash, false) then
    if not private.has_any_permission(p_store_id, array['cash.operate','cash.manage']) then
      raise exception 'No tiene permiso para pagar con el efectivo de caja' using errcode = '42501';
    end if;
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, v_uid));
    if v_session is null then
      raise exception 'Abra su caja para pagar la compra en efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
    if v_total > private.cash_expected(v_session) then
      raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
        using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
    end if;
  end if;

  v_num := private.next_number(p_store_id, 'purchase');
  v_code := 'C-' || lpad(v_num::text, 6, '0');
  insert into public.purchases (store_id, purchase_number, client_op_id, supplier_id, document_number, purchase_date,
                                total, notes, created_by, paid_from_cash, cash_session_id)
  values (p_store_id, v_num, p_client_op_id, p_supplier_id, nullif(btrim(coalesce(p_document_number, '')), ''), v_date,
          v_total, nullif(btrim(coalesce(p_notes, '')), ''), v_uid, coalesce(p_paid_from_cash, false), v_session)
  returning id into v_id;

  for v_l in select value from jsonb_array_elements(v_lines) loop
    insert into public.purchase_items (store_id, purchase_id, line_no, product_id, product_unit_id, product_name, unit_name,
                                       quantity, unit_factor, base_quantity, unit_cost, line_total)
    values (p_store_id, v_id, (v_l->>'line_no')::int, (v_l->>'product_id')::uuid, (v_l->>'product_unit_id')::uuid,
            v_l->>'product_name', v_l->>'unit_name', (v_l->>'quantity')::numeric, (v_l->>'factor')::numeric,
            (v_l->>'base_qty')::numeric, (v_l->>'unit_cost')::numeric, (v_l->>'line_total')::numeric);
  end loop;

  -- Entradas al kardex (costo por unidad base), en orden de producto.
  for v_l in select value from jsonb_array_elements(v_lines) l order by l->>'product_id', (l->>'line_no')::int loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, reason)
    values (p_store_id, (v_l->>'product_id')::uuid, 'purchase', (v_l->>'base_qty')::numeric,
            round((v_l->>'unit_cost')::numeric / (v_l->>'factor')::numeric, 6), (v_l->>'product_unit_id')::uuid,
            (v_l->>'quantity')::numeric, (v_l->>'factor')::numeric, 'purchase', v_id, 'Compra ' || v_code);
  end loop;

  if coalesce(p_paid_from_cash, false) and v_total > 0 then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'expense', -v_total,
            left('Compra ' || v_code || coalesce(' · ' || v_supplier, ''), 300), 'purchase', v_id);
  end if;

  perform private.log_audit(p_store_id, 'purchase.create', 'purchases', v_id::text,
    jsonb_build_object('number', v_num, 'total', v_total, 'supplier_id', p_supplier_id, 'paid_from_cash', coalesce(p_paid_from_cash, false)));

  return jsonb_build_object('purchase_id', v_id, 'purchase_number', v_num, 'total', v_total, 'existing', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.deposit_cash_to_bank(p_store_id uuid, p_account_id uuid, p_amount numeric, p_description text, p_client_op_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_session uuid; v_id bigint; v_acc public.bank_accounts; v_desc text;
begin
  if not private.has_any_permission(p_store_id, array['banks.manage','cash.manage']) then
    raise exception 'No tiene permiso para depositar al banco' using errcode = '42501';
  end if;
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  select m.id into v_id from public.bank_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
  if v_id is not null then return v_id; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 999999999 then
    raise exception 'Monto no válido' using errcode = '23514';
  end if;
  select * into v_acc from public.bank_accounts a where a.id = p_account_id and a.store_id = p_store_id and a.active;
  if not found then raise exception 'Cuenta bancaria no válida o inactiva' using errcode = '23514'; end if;
  select s.id into v_session from public.cash_sessions s
   where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, (select auth.uid()))) for update;
  if v_session is null then
    raise exception 'Abra su caja para depositar efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  select m.id into v_id from public.bank_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
  if v_id is not null then return v_id; end if;
  if p_amount > private.cash_expected(v_session) then
    raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
      using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
  end if;
  v_desc := left('Depósito a ' || v_acc.name || coalesce(' · ' || nullif(btrim(coalesce(p_description, '')), ''), ''), 300);
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, client_op_id, created_by)
  values (p_store_id, v_session, 'expense', -p_amount, v_desc, p_client_op_id, (select auth.uid()));
  insert into public.bank_movements (store_id, account_id, movement_type, amount, description, reference_type, reference_id, client_op_id, created_by)
  values (p_store_id, p_account_id, 'cash_deposit', p_amount, left('Depósito de efectivo de caja' || coalesce(' · ' || nullif(btrim(coalesce(p_description, '')), ''), ''), 300),
          'cash_session', v_session, p_client_op_id, (select auth.uid()))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'bank.cash_deposit', 'bank_movements', v_id::text,
    jsonb_build_object('amount', p_amount, 'account_id', p_account_id, 'session_id', v_session), nullif(btrim(coalesce(p_description, '')), ''));
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.register_cash_movement(p_store_id uuid, p_type text, p_amount numeric, p_description text, p_client_op_id uuid DEFAULT NULL::uuid, p_from_profit boolean DEFAULT true)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session uuid;
  v_id bigint;
begin
  if not private.has_any_permission(p_store_id, array['cash.operate','cash.manage']) then
    raise exception 'No tiene permiso para operar caja' using errcode = '42501';
  end if;
  -- Reintento / doble clic: devuelve el movimiento ya registrado.
  if p_client_op_id is not null then
    select m.id into v_id from public.cash_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
    if v_id is not null then return v_id; end if;
  end if;
  if p_type is null or p_type not in ('income','expense') then
    raise exception 'Tipo de movimiento no válido' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 999999999 then
    raise exception 'Monto no válido' using errcode = '23514';
  end if;
  if length(btrim(coalesce(p_description, ''))) < 3 or length(p_description) > 300 then
    raise exception 'Describa el motivo del movimiento (3 a 300 caracteres)' using errcode = '23514';
  end if;
  select s.id into v_session from public.cash_sessions s
   where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, (select auth.uid())))
   for update;
  if v_session is null then
    raise exception 'Abra su caja para registrar movimientos' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  -- Con la sesión bloqueada, una petición gemela concurrente ya pudo insertar.
  if p_client_op_id is not null then
    select m.id into v_id from public.cash_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
    if v_id is not null then return v_id; end if;
  end if;
  if p_type = 'expense' and p_amount > private.cash_expected(v_session) then
    raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
      using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
  end if;
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, client_op_id, created_by, from_profit)
  values (p_store_id, v_session, p_type, case when p_type = 'expense' then -p_amount else p_amount end,
          btrim(p_description), p_client_op_id, (select auth.uid()), p_type <> 'expense' or coalesce(p_from_profit, true))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'cash.' || p_type, 'cash_movements', v_id::text,
    jsonb_build_object('amount', p_amount, 'session_id', v_session, 'from_profit', p_type <> 'expense' or coalesce(p_from_profit, true)), btrim(p_description));
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.register_customer_payment(p_store_id uuid, p_client_op_id uuid, p_customer_id uuid, p_amount numeric, p_method text, p_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_allocations jsonb DEFAULT NULL::jsonb, p_bank_account_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_pay public.customer_payments;
  v_cust public.customers;
  v_balance numeric;
  v_open numeric;
  v_session uuid;
  v_num bigint;
  v_id uuid;
  v_rest numeric;
  v_apply numeric;
  v_rec record;
  v_alloc jsonb;
  v_rid uuid;
  v_amt numeric;
  v_sum numeric := 0;
  v_after numeric;
begin
  perform private.require_permission(p_store_id, 'payments.create');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;

  -- Idempotencia
  select * into v_pay from public.customer_payments p where p.store_id = p_store_id and p.client_op_id = p_client_op_id;
  if found then
    return jsonb_build_object('payment_id', v_pay.id, 'payment_number', v_pay.payment_number,
                              'balance_after', v_pay.balance_after, 'existing', true);
  end if;

  if p_method is null or p_method not in ('cash','card','transfer') then
    raise exception 'Forma de pago no válida' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Monto del abono no válido' using errcode = '23514';
  end if;
  if length(coalesce(p_reference, '')) > 100 or length(coalesce(p_notes, '')) > 500 then
    raise exception 'Referencia o notas demasiado largas' using errcode = '23514';
  end if;

  select * into v_cust from public.customers c where c.id = p_customer_id and c.store_id = p_store_id;
  if not found then raise exception 'Cliente no encontrado' using errcode = 'P0002'; end if;

  -- Bloquea la cuenta del cliente para serializar abonos/ventas simultáneos.
  select a.balance into v_balance from public.customer_accounts a where a.customer_id = p_customer_id for update;
  v_balance := coalesce(v_balance, 0);
  select coalesce(sum(r.balance), 0) into v_open from public.receivables r
   where r.customer_id = p_customer_id and r.status = 'open';
  if v_open <= 0 or v_balance <= 0 then
    raise exception 'El cliente no tiene saldo pendiente' using errcode = 'P0001', hint = 'NO_BALANCE';
  end if;
  if p_amount > least(v_open, v_balance) then
    raise exception 'El abono (%) supera el saldo pendiente (%)', p_amount, least(v_open, v_balance)
      using errcode = 'P0001', hint = 'AMOUNT_EXCEEDS_BALANCE';
  end if;

  if p_method = 'cash' then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, v_uid));
    if v_session is null then
      raise exception 'Abra su caja para recibir abonos en efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  else
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, v_uid));
  end if;

  v_num := private.next_number(p_store_id, 'payment');
  v_after := v_balance - p_amount;
  insert into public.customer_payments (store_id, payment_number, client_op_id, customer_id, amount, method, reference,
                                        notes, cash_session_id, balance_before, balance_after, created_by, bank_account_id)
  values (p_store_id, v_num, p_client_op_id, p_customer_id, p_amount, p_method,
          nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''),
          v_session, v_balance, v_after, v_uid, p_bank_account_id)
  returning id into v_id;

  -- Aplicación a facturas ----------------------------------------------
  perform set_config('app.allow_receivable_update', 'on', true);
  if p_allocations is not null and jsonb_typeof(p_allocations) = 'array' and jsonb_array_length(p_allocations) > 0 then
    for v_alloc in select value from jsonb_array_elements(p_allocations) loop
      v_rid := nullif(v_alloc->>'receivable_id', '')::uuid;
      v_amt := (v_alloc->>'amount')::numeric;
      if v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, 2) then
        raise exception 'Monto aplicado no válido' using errcode = '23514';
      end if;
      select r.id, r.balance into v_rec from public.receivables r
       where r.id = v_rid and r.customer_id = p_customer_id and r.store_id = p_store_id and r.status = 'open'
       for update;
      if not found then raise exception 'Factura pendiente no válida para este cliente' using errcode = '23514'; end if;
      if v_amt > v_rec.balance then
        raise exception 'El monto aplicado supera el saldo de la factura' using errcode = '23514';
      end if;
      insert into public.payment_allocations (store_id, payment_id, receivable_id, amount) values (p_store_id, v_id, v_rid, v_amt);
      update public.receivables
         set paid_amount = paid_amount + v_amt,
             status = case when paid_amount + v_amt = original_amount then 'paid' else 'open' end
       where id = v_rid;
      v_sum := v_sum + v_amt;
    end loop;
    if v_sum <> p_amount then
      raise exception 'La suma aplicada (%) no coincide con el abono (%)', v_sum, p_amount using errcode = '23514';
    end if;
  else
    v_rest := p_amount;
    for v_rec in
      select r.id, r.balance from public.receivables r
       where r.customer_id = p_customer_id and r.status = 'open'
       order by r.due_date nulls last, r.created_at, r.id
       for update
    loop
      exit when v_rest <= 0;
      v_apply := least(v_rest, v_rec.balance);
      insert into public.payment_allocations (store_id, payment_id, receivable_id, amount) values (p_store_id, v_id, v_rec.id, v_apply);
      update public.receivables
         set paid_amount = paid_amount + v_apply,
             status = case when paid_amount + v_apply = original_amount then 'paid' else 'open' end
       where id = v_rec.id;
      v_rest := v_rest - v_apply;
    end loop;
  end if;
  perform set_config('app.allow_receivable_update', 'off', true);

  insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, payment_id, description)
  values (p_store_id, p_customer_id, 'payment', -p_amount, v_id, 'Abono R-' || lpad(v_num::text, 6, '0'));

  if p_method = 'cash' then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'customer_payment', p_amount,
            'Abono R-' || lpad(v_num::text, 6, '0') || ' · ' || v_cust.full_name, 'customer_payment', v_id);
  end if;

  perform private.log_audit(p_store_id, 'payment.create', 'customer_payments', v_id::text,
    jsonb_build_object('number', v_num, 'customer_id', p_customer_id, 'amount', p_amount, 'method', p_method));

  return jsonb_build_object('payment_id', v_id, 'payment_number', v_num, 'balance_after', v_after, 'existing', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.void_customer_payment(p_store_id uuid, p_payment_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pay public.customer_payments;
  v_alloc record;
  v_session uuid;
begin
  perform private.require_permission(p_store_id, 'payments.void');
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique el motivo de la anulación' using errcode = '23514';
  end if;
  select * into v_pay from public.customer_payments p where p.id = p_payment_id and p.store_id = p_store_id for update;
  if not found then raise exception 'Abono no encontrado' using errcode = 'P0002'; end if;
  if v_pay.status <> 'applied' then raise exception 'El abono ya está anulado' using errcode = 'P0001'; end if;

  perform 1 from public.customer_accounts a where a.customer_id = v_pay.customer_id for update;

  if v_pay.method = 'cash' then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, (select auth.uid())));
    if v_session is null then
      raise exception 'Abra su caja para registrar la devolución del efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  end if;

  -- Revertir lo aplicado a cada factura (las facturas de ventas anuladas no se reabren).
  perform set_config('app.allow_receivable_update', 'on', true);
  for v_alloc in
    select pa.receivable_id, pa.amount from public.payment_allocations pa
     where pa.payment_id = v_pay.id order by pa.receivable_id
  loop
    update public.receivables
       set paid_amount = paid_amount - v_alloc.amount,
           status = case when status = 'voided' then 'voided' else 'open' end
     where id = v_alloc.receivable_id;
  end loop;
  perform set_config('app.allow_receivable_update', 'off', true);

  insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, payment_id, description)
  values (p_store_id, v_pay.customer_id, 'payment_void', v_pay.amount, v_pay.id,
          'Anulación abono R-' || lpad(v_pay.payment_number::text, 6, '0'));

  if v_pay.method = 'cash' then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'payment_void', -v_pay.amount,
            'Anulación abono R-' || lpad(v_pay.payment_number::text, 6, '0'), 'customer_payment', v_pay.id);
  end if;

  perform set_config('app.allow_document_void', 'on', true);
  update public.customer_payments
     set status = 'voided', voided_by = (select auth.uid()), voided_at = now(), void_reason = btrim(p_reason)
   where id = v_pay.id;
  perform set_config('app.allow_document_void', 'off', true);

  perform private.log_audit(p_store_id, 'payment.void', 'customer_payments', v_pay.id::text,
    jsonb_build_object('number', v_pay.payment_number, 'amount', v_pay.amount), btrim(p_reason));
end;
$function$;

CREATE OR REPLACE FUNCTION public.void_purchase(p_store_id uuid, p_purchase_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_p public.purchases;
  v_it record;
  v_session uuid;
  v_code text;
begin
  perform private.require_permission(p_store_id, 'purchases.manage');
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique el motivo de la anulación' using errcode = '23514';
  end if;
  select * into v_p from public.purchases p where p.id = p_purchase_id and p.store_id = p_store_id for update;
  if not found then raise exception 'Compra no encontrada' using errcode = 'P0002'; end if;
  if v_p.status <> 'confirmed' then raise exception 'La compra ya está anulada' using errcode = 'P0001'; end if;
  v_code := 'C-' || lpad(v_p.purchase_number::text, 6, '0');

  if v_p.paid_from_cash and v_p.total > 0 then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.id = (select private.session_for(p_store_id, (select auth.uid())));
    if v_session is null then
      raise exception 'Abra su caja para registrar el reintegro del efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  end if;

  -- Salida del inventario recibido (falla si ya se vendió y no hay existencia).
  for v_it in
    select i.product_id, i.product_unit_id, i.quantity, i.unit_factor, i.base_quantity, i.unit_cost
      from public.purchase_items i where i.purchase_id = v_p.id order by i.product_id, i.line_no
  loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, reason)
    values (p_store_id, v_it.product_id, 'purchase_void', -v_it.base_quantity, round(v_it.unit_cost / v_it.unit_factor, 6),
            v_it.product_unit_id, v_it.quantity, v_it.unit_factor, 'purchase', v_p.id, 'Anulación ' || v_code);
  end loop;

  if v_session is not null then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'income', v_p.total, 'Reintegro por anulación de ' || v_code, 'purchase', v_p.id);
  end if;

  perform set_config('app.allow_document_void', 'on', true);
  update public.purchases
     set status = 'voided', voided_by = (select auth.uid()), voided_at = now(), void_reason = btrim(p_reason)
   where id = v_p.id;
  perform set_config('app.allow_document_void', 'off', true);

  perform private.log_audit(p_store_id, 'purchase.void', 'purchases', v_p.id::text,
    jsonb_build_object('number', v_p.purchase_number, 'total', v_p.total), btrim(p_reason));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_cash_session(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_s public.cash_sessions;
begin
  select * into v_s from public.cash_sessions s where s.id = p_session_id;
  if not found then raise exception 'Sesión de caja no encontrada' using errcode = 'P0002'; end if;
  if not (private.has_permission(v_s.store_id, 'cash.manage')
          or ((v_s.opened_by = (select auth.uid()) or v_s.id is not distinct from private.session_for(v_s.store_id, (select auth.uid()))) and private.is_member(v_s.store_id))) then
    raise exception 'No tiene permiso para ver esta caja' using errcode = '42501';
  end if;
  return private.cash_session_summary(v_s.id) || jsonb_build_object(
    'store_id', v_s.store_id,
    'opened_by_name', (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = v_s.opened_by),
    'closed_by_name', (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = v_s.closed_by),
    'closed_at', v_s.closed_at,
    'counted_amount', v_s.counted_amount,
    'difference', v_s.difference,
    'closing_expected', v_s.expected_amount,
    'notes', v_s.notes,
    'close_notes', v_s.close_notes,
    'income_total', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = v_s.id and m.amount > 0), 0),
    'outflow_total', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = v_s.id and m.amount < 0), 0));
end;
$function$;

-- ---------------------------------------------------------------- Sin internet
create or replace function private.offline_cash_target(p_store uuid, p_ref uuid, p_seller uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select s.id from public.cash_sessions s
      where s.store_id = p_store and s.status = 'open'
        and (s.id = private.offline_session(p_store, p_ref) or s.opened_by = p_seller)
      order by (s.id = private.offline_session(p_store, p_ref)) desc nulls last, s.opened_at desc
      limit 1),
    private.session_for(p_store, p_seller))
$$;

create or replace function private.offline_cash_open(p_store uuid, p_device uuid, p_seller uuid, p_at timestamptz, p_op jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_sid uuid := (p_op->>'session_id')::uuid;
  v_reg uuid := (p_op->>'register_id')::uuid;
  v_amt numeric := (p_op->>'opening_amount')::numeric;
  v_issues jsonb := '[]'::jsonb;
  v_other uuid;
  v_permit uuid;
begin
  if v_sid is null or v_reg is null then raise exception 'Apertura incompleta' using errcode = '22023'; end if;
  if v_amt is null or v_amt < 0 or v_amt <> round(v_amt, 2) or v_amt > 999999999 then
    raise exception 'Monto de apertura no válido' using errcode = '23514';
  end if;
  if not exists (select 1 from public.cash_registers r where r.id = v_reg and r.store_id = p_store and r.active) then
    raise exception 'Caja no válida o inactiva' using errcode = '23514';
  end if;
  if not (private.actor_can(p_store, p_seller, 'cash.operate') or private.actor_can(p_store, p_seller, 'cash.manage')) then
    v_issues := v_issues || jsonb_build_object('code', 'NOT_ALLOWED', 'permission', 'cash.operate');
  end if;
  -- Solo el administrador abre, o un empleado autorizado ese día. Sin internet la caja
  -- ya se abrió de verdad: se registra igual y queda marcada para revisión.
  if not private.actor_can(p_store, p_seller, 'cash.manage') then
    select p.id into v_permit from public.cash_open_permits p
     where p.store_id = p_store and p.user_id = p_seller and p.used_session_id is null
       and p.work_date = (select (p_at at time zone st.timezone)::date from public.stores st where st.id = p_store)
     for update;
    if v_permit is null then
      v_issues := v_issues || jsonb_build_object('code', 'CASH_OPEN_NOT_ALLOWED');
    end if;
  end if;

  -- La persona ya tenía una caja abierta en la nube: se sigue usando esa.
  select s.id into v_other from public.cash_sessions s where s.store_id = p_store and s.opened_by = p_seller and s.status = 'open';
  if v_other is not null then
    return jsonb_build_object('result_id', v_other, 'issues', v_issues || jsonb_build_object('code', 'CASH_ALREADY_OPEN', 'session_id', v_other));
  end if;
  -- Otra persona tiene abierta esa caja: no se puede abrir dos veces.
  select s.id into v_other from public.cash_sessions s where s.register_id = v_reg and s.status = 'open';
  if v_other is not null then
    return jsonb_build_object('result_id', null, 'issues', v_issues || jsonb_build_object('code', 'REGISTER_BUSY', 'session_id', v_other));
  end if;

  insert into public.cash_sessions (id, store_id, register_id, opened_by, opened_at, opening_amount, notes)
  values (v_sid, p_store, v_reg, p_seller, p_at, v_amt, nullif(btrim(coalesce(p_op->>'notes', '')), ''));
  if v_permit is not null then update public.cash_open_permits set used_session_id = v_sid where id = v_permit; end if;
  perform private.log_audit(p_store, 'cash.open', 'cash_sessions', v_sid::text,
    jsonb_build_object('opening_amount', v_amt, 'offline', true, 'seller_id', p_seller, 'device_id', p_device));
  return jsonb_build_object('result_id', v_sid, 'issues', v_issues);
end;
$$;

