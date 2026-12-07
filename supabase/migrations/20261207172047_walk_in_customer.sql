-- =====================================================================
-- Cliente ocasional: nombre en el ticket sin registrar un cliente.
--  * sales.customer_label: solo en ventas sin cliente (consumidor final).
--    No crea ni modifica clientes, no da crédito y no aparece en Clientes.
--  * Se guarda en el mismo momento en que se registra la venta (en línea con
--    create_sale, sin internet con sync_offline_op) y al editar la venta se
--    conserva.
-- =====================================================================

alter table public.sales add column customer_label text
  check (customer_label is null or (length(customer_label) between 2 and 80 and customer_label = btrim(customer_label))),
  add constraint sales_label_only_walk_in check (customer_label is null or customer_id is null);
grant select (customer_label) on public.sales to authenticated;

-- Limpia el nombre escrito: espacios de más, caracteres de control.
-- p_strict: en línea se avisa si no es válido; desde un equipo se recorta (la venta ya ocurrió).
create or replace function private.customer_label(p_text text, p_strict boolean)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := btrim(regexp_replace(coalesce(p_text, ''), '[[:space:][:cntrl:]]+', ' ', 'g'));
begin
  if v = '' then return null; end if;
  if length(v) < 2 then
    if p_strict then raise exception 'El nombre del cliente debe tener al menos 2 letras' using errcode = '23514'; end if;
    return null;
  end if;
  if length(v) > 80 then
    if p_strict then raise exception 'El nombre del cliente admite hasta 80 caracteres' using errcode = '23514'; end if;
    v := btrim(left(v, 80));
  end if;
  return v;
end;
$$;
revoke all on function private.customer_label(text, boolean) from public, anon, authenticated;

create or replace function private.tg_sale_customer_label()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.customer_id is not null then
    new.customer_label := null;
  elsif new.customer_label is null then
    new.customer_label := nullif(current_setting('app.sale_customer_label', true), '');
    -- Al editar una venta de consumidor final se conserva el nombre de la original.
    if new.customer_label is null and new.replaces_sale_id is not null then
      select s.customer_label into new.customer_label from public.sales s where s.id = new.replaces_sale_id;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.tg_sale_customer_label() from public, anon, authenticated;
create trigger sales_customer_label before insert on public.sales
  for each row execute function private.tg_sale_customer_label();

-- create_sale con el nombre opcional del cliente ocasional.
drop function public.create_sale(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean);
create or replace function public.create_sale(
  p_store_id uuid,
  p_client_op_id uuid,
  p_items jsonb,
  p_payments jsonb default '[]'::jsonb,
  p_customer_id uuid default null,
  p_global_discount numeric default 0,
  p_cash_received numeric default null,
  p_due_date date default null,
  p_notes text default null,
  p_credit_override boolean default false,
  p_customer_label text default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_res jsonb;
  v_label text;
begin
  perform private.require_permission(p_store_id, 'sales.create');
  -- Las líneas de una venta nueva no pueden reclamar precios de otra venta.
  if jsonb_typeof(p_items) = 'array' and exists (
       select 1 from jsonb_array_elements(p_items) e where nullif(e.value->>'source_item_id', '') is not null) then
    raise exception 'Línea no válida' using errcode = '22023';
  end if;
  v_label := private.customer_label(p_customer_label, true);
  if v_label is not null and p_customer_id is not null then
    raise exception 'Use el cliente registrado o un nombre ocasional, no ambos' using errcode = '22023';
  end if;
  perform set_config('app.sale_customer_label', coalesce(v_label, ''), true);
  v_res := private.sale_register(p_store_id, p_client_op_id, p_items, p_payments, p_customer_id, p_global_discount,
                                 p_cash_received, p_due_date, p_notes, p_credit_override);
  perform set_config('app.sale_customer_label', '', true);
  return v_res - 'type' - 'discount';
end;
$$;
revoke all on function public.create_sale(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean, text) from public, anon;
grant execute on function public.create_sale(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean, text) to authenticated;

-- Sin internet: el nombre viaja en la operación de venta.
create or replace function public.sync_offline_op(p_store_id uuid, p_device_token text, p_op jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  d public.pos_devices;
  v_op public.offline_ops;
  v_kind text;
  v_id uuid;
  v_seller uuid;
  v_at timestamptz;
  v_code text;
  v_res jsonb;
  v_issues jsonb := '[]'::jsonb;
  v_status text;
  v_error text;
begin
  if jsonb_typeof(p_op) is distinct from 'object' then raise exception 'Operación no válida' using errcode = '22023'; end if;
  v_kind := p_op->>'kind';
  if v_kind = 'sale' then
    -- Nombre del cliente ocasional escrito en el equipo (solo para el ticket; no crea cliente).
    perform set_config('app.sale_customer_label', coalesce(private.customer_label(p_op->>'customer_label', false), ''), true);
    v_res := public.sync_offline_sale(p_store_id, p_device_token, p_op);
    perform set_config('app.sale_customer_label', '', true);
    return v_res;
  end if;
  if v_kind is null or v_kind not in ('cash_open', 'cash_close', 'payment', 'cash_movement') then
    raise exception 'Tipo de operación no válido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_uid and m.active) then
    raise exception 'Sin acceso a este establecimiento' using errcode = '42501';
  end if;
  d := private.device_by_token(p_store_id, p_device_token);
  perform 1 from public.pos_devices where id = d.id for update;
  if d.invoice_series is null then
    raise exception 'Este equipo no tiene serie de factura' using errcode = 'P0001', hint = 'NO_SERIES';
  end if;
  begin
    v_id := (p_op->>'op_id')::uuid;
    v_seller := (p_op->>'seller_id')::uuid;
    v_at := (p_op->>'occurred_at')::timestamptz;
  exception when others then
    raise exception 'Operación no válida' using errcode = '22023';
  end;
  if v_id is null or v_seller is null or v_at is null then raise exception 'Operación incompleta' using errcode = '22023'; end if;

  select * into v_op from public.offline_ops o where o.id = v_id;
  if found then
    if v_op.store_id <> p_store_id or v_op.device_id <> d.id or v_op.kind <> v_kind then
      raise exception 'Operación no válida' using errcode = '42501';
    end if;
    return jsonb_build_object('status', v_op.status, 'result_id', v_op.result_id, 'invoice_code', v_op.invoice_code,
                              'issues', v_op.issues, 'error', v_op.error, 'existing', true);
  end if;

  if v_kind = 'payment' then
    v_code := p_op->>'receipt_code';
    if v_code is null or v_code !~ ('^' || d.invoice_series || '-R[0-9]{6,9}$') then
      raise exception 'Número de recibo no válido para este equipo' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_seller) then
    raise exception 'La persona no pertenece a este establecimiento' using errcode = '42501';
  end if;
  if v_at > now() + interval '5 minutes' then
    v_issues := v_issues || jsonb_build_object('code', 'CLOCK_AHEAD', 'device_time', v_at);
    v_at := now();
  elsif v_at < now() - interval '60 days' then
    v_issues := v_issues || jsonb_build_object('code', 'OLD_OPERATION', 'device_time', v_at);
  end if;

  begin
    v_res := case v_kind
      when 'cash_open' then private.offline_cash_open(p_store_id, d.id, v_seller, v_at, p_op)
      when 'cash_close' then private.offline_cash_close(p_store_id, d.id, v_seller, v_at, p_op)
      when 'cash_movement' then private.offline_cash_movement(p_store_id, d.id, v_seller, v_at, p_op)
      else private.offline_payment(p_store_id, d.id, v_seller, v_at, p_op, v_code)
    end;
    v_issues := v_issues || coalesce(v_res->'issues', '[]'::jsonb);
    v_status := case when jsonb_array_length(v_issues) > 0 then 'review' else 'applied' end;
  exception when sqlstate '23514' or sqlstate 'P0001' or sqlstate '22023' or sqlstate '22P02' or sqlstate '42501'
                 or sqlstate '23503' or sqlstate 'P0002' or sqlstate '23505' then
    v_status := 'rejected';
    v_error := sqlerrm;
    v_res := null;
  end;

  insert into public.offline_ops (id, store_id, device_id, kind, seller_id, synced_by, occurred_at, status, issues, error,
                                  result_id, invoice_code, payload)
  values (v_id, p_store_id, d.id, v_kind, v_seller, v_uid, v_at, v_status, v_issues, v_error,
          nullif(v_res->>'result_id', '')::uuid, v_code, p_op);
  update public.pos_devices set last_used_at = now() where id = d.id;
  if v_status = 'rejected' then
    perform private.log_audit(p_store_id, 'offline.rejected', 'offline_ops', v_id::text,
      jsonb_build_object('kind', v_kind, 'seller_id', v_seller, 'device_id', d.id, 'error', v_error));
  end if;

  return jsonb_build_object('status', v_status, 'result_id', v_res->>'result_id', 'invoice_code', v_code,
                            'issues', v_issues, 'error', v_error, 'extra', coalesce(v_res->'extra', '{}'::jsonb), 'existing', false);
end;
$$;
