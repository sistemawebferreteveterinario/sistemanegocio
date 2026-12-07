-- =====================================================================
-- Imágenes de productos: el navegador las comprime (WebP ~800 px y una
-- miniatura de 200 px) antes de subirlas. El servidor acepta como máximo
-- 500 KB por archivo, para que nunca se guarden fotos sin comprimir.
-- =====================================================================
update storage.buckets
   set file_size_limit = 512000,
       allowed_mime_types = array['image/webp','image/jpeg','image/png']
 where id = 'product-images';

-- La ruta guardada en el producto debe estar en la carpeta de ESE producto
-- de ESA tienda: {store_id}/{product_id}/archivo
alter table public.products
  add constraint products_image_path_scope_chk
  check (image_path is null or image_path like store_id::text || '/' || id::text || '/%');
