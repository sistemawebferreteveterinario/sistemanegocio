-- =====================================================================
-- Lector de código de barras: un código identifica UNA sola cosa.
-- Antes cada tabla tenía su índice único, pero el mismo código podía estar
-- en un producto y en la presentación de otro producto. Al escanear, el
-- sistema no sabría cuál agregar. Este disparador lo impide y devuelve un
-- mensaje claro que dice a qué producto pertenece el código.
-- =====================================================================

create or replace function private.tg_barcode_unique()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner text;
begin
  if new.barcode is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.barcode is not distinct from old.barcode then
    return new;
  end if;
  -- Serializa altas simultáneas del mismo código en la misma tienda.
  perform pg_advisory_xact_lock(hashtextextended(new.store_id::text || ':barcode:' || new.barcode, 0));

  select format('el producto «%s»%s', p.name, case when p.active then '' else ' (inactivo)' end)
    into v_owner
    from public.products p
   where p.store_id = new.store_id and p.barcode = new.barcode
     and (tg_table_name <> 'products' or p.id <> new.id)
   limit 1;

  if v_owner is null then
    select format('la presentación «%s» de «%s»%s', u.name, p.name, case when p.active and u.active then '' else ' (inactiva)' end)
      into v_owner
      from public.product_units u
      join public.products p on p.id = u.product_id
     where u.store_id = new.store_id and u.barcode = new.barcode
       and (tg_table_name <> 'product_units' or u.id <> new.id)
     limit 1;
  end if;

  if v_owner is not null then
    raise exception 'El código de barras % ya está asignado a %. Cada código debe ser único.', new.barcode, v_owner
      using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function private.tg_barcode_unique() from public;

create trigger products_barcode_unique
  before insert or update of barcode on public.products
  for each row execute function private.tg_barcode_unique();
create trigger product_units_barcode_unique
  before insert or update of barcode on public.product_units
  for each row execute function private.tg_barcode_unique();
