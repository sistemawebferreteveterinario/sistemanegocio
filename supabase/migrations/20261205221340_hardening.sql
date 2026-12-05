-- =====================================================================
-- Auditoría de seguridad: endurecimiento
--  1. Funciones internas no ejecutables por anon/public.
--  2. Movimientos manuales de caja idempotentes (client_op_id).
-- =====================================================================

-- 1. Privilegios de funciones internas ----------------------------------
revoke all on function private.active_admin_count(uuid) from public, anon, authenticated;
revoke all on function private.tg_validate_store() from public, anon, authenticated;
revoke all on function private.storage_store_id(text) from public, anon;
grant execute on function private.storage_store_id(text) to authenticated;  -- la usan las políticas de Storage

-- Cualquier función futura en private nace sin EXECUTE para public.
alter default privileges in schema private revoke execute on functions from public;

-- 2. Idempotencia de ingresos/egresos de caja ----------------------------
alter table public.cash_movements add column if not exists client_op_id uuid;
create unique index if not exists cash_movements_client_op_uq
  on public.cash_movements (store_id, client_op_id) where client_op_id is not null;

drop function if exists public.register_cash_movement(uuid, text, numeric, text);

create or replace function public.register_cash_movement(
  p_store_id uuid, p_type text, p_amount numeric, p_description text, p_client_op_id uuid default null)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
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
   where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open'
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
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, client_op_id, created_by)
  values (p_store_id, v_session, p_type, case when p_type = 'expense' then -p_amount else p_amount end,
          btrim(p_description), p_client_op_id, (select auth.uid()))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'cash.' || p_type, 'cash_movements', v_id::text,
    jsonb_build_object('amount', p_amount, 'session_id', v_session), btrim(p_description));
  return v_id;
end;
$$;

revoke all on function public.register_cash_movement(uuid, text, numeric, text, uuid) from public, anon;
grant execute on function public.register_cash_movement(uuid, text, numeric, text, uuid) to authenticated;
