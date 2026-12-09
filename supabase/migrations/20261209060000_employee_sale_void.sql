-- =====================================================================
-- Anular la venta de un producto que llevó un empleado:
--  * Se deshace también lo anotado al empleado y vuelve a caja el monto
--    que salió como «Producto para empleado» (si no, la caja quedaba
--    descuadrada por ese monto).
--  * No se puede si ya se le descontó en un pago, ni se puede «Editar».
-- =====================================================================
create or replace function private.tg_sale_void_employee()
returns trigger
language plpgsql security definer set search_path = ''
as $$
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
   where s.store_id = new.store_id and s.opened_by = (select auth.uid()) and s.status = 'open';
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
$$;
revoke all on function private.tg_sale_void_employee() from public;

drop trigger if exists sales_void_employee on public.sales;
create trigger sales_void_employee after update of status on public.sales
  for each row execute function private.tg_sale_void_employee();
