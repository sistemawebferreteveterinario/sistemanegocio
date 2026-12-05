-- =====================================================================
-- 0600 · Supabase Storage: buckets privados aislados por tienda.
-- Ruta obligatoria de los objetos: {store_id}/{archivo}
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('store-assets',   'store-assets',   false, 2097152, array['image/png','image/jpeg','image/webp']),
  ('product-images', 'product-images', false, 3145728, array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set public = excluded.public,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.storage_store_id(p_name text)
returns uuid
language plpgsql immutable set search_path = ''
as $$
declare v text := split_part(p_name, '/', 1);
begin
  if v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return v::uuid;
  end if;
  return null;
end;
$$;
grant execute on function private.storage_store_id(text) to authenticated;

create policy "store_assets_select" on storage.objects for select to authenticated
  using (bucket_id = 'store-assets' and private.storage_store_id(name) in (select private.member_store_ids()));
create policy "store_assets_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'store-assets' and private.storage_store_id(name) in (select private.stores_with_permission('settings.manage')));
create policy "store_assets_update" on storage.objects for update to authenticated
  using (bucket_id = 'store-assets' and private.storage_store_id(name) in (select private.stores_with_permission('settings.manage')))
  with check (bucket_id = 'store-assets' and private.storage_store_id(name) in (select private.stores_with_permission('settings.manage')));
create policy "store_assets_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'store-assets' and private.storage_store_id(name) in (select private.stores_with_permission('settings.manage')));

create policy "product_images_select" on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and private.storage_store_id(name) in (select private.stores_with_permission('products.view')));
create policy "product_images_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and private.storage_store_id(name) in (select private.stores_with_permission('products.manage')));
create policy "product_images_update" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and private.storage_store_id(name) in (select private.stores_with_permission('products.manage')))
  with check (bucket_id = 'product-images' and private.storage_store_id(name) in (select private.stores_with_permission('products.manage')));
create policy "product_images_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and private.storage_store_id(name) in (select private.stores_with_permission('products.manage')));
