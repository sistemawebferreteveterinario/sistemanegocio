# Sistema POS · Ferretería veterinaria y alimentos para animales

Sistema de gestión comercial y punto de venta desarrollado y mantenido por **TechWorld Studio**.

- **Frontend:** React 19 + TypeScript (estricto) + Vite + Tailwind CSS 4
- **Backend:** Supabase (PostgreSQL 17, Auth, Storage, Edge Functions)
- **Seguridad:** RLS en todas las tablas, permisos validados en PostgreSQL, aislamiento multi-tienda por `store_id`

## Estado

| Fase | Alcance | Estado |
|---|---|---|
| 1 | Arquitectura, esquema completo de BD, RLS, roles/permisos, autenticación, layout, usuarios, perfil, panel | ✅ Implementada, probada y migraciones aplicadas en Supabase |
| 2 | Productos, categorías, unidades, equivalencias, inventario | ✅ Implementada, probada y migración aplicada en Supabase |
| 3 | POS, ventas, caja básica (apertura/cierre), tickets imprimibles, anulación | ✅ Implementada, probada y migración aplicada en Supabase |
| 4 | Clientes, créditos, abonos, estados de cuenta, recibos | ✅ Implementada, probada y migración aplicada en Supabase |
| 5 | Compras, proveedores, caja completa (ingresos/egresos, historial, arqueo) | ✅ Implementada, probada y migración aplicada en Supabase |
| 6 | Reportes, auditoría, configuración y cobro de contado simplificado | ✅ Implementada, probada y migración aplicada en Supabase |
| 7 | Impresión USB/ESC-POS, pruebas E2E, despliegue | Pendiente |

Plan detallado: [`docs/PLAN.md`](docs/PLAN.md) · Arquitectura: [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) · Puesta en marcha: [`docs/CONFIGURACION.md`](docs/CONFIGURACION.md)

## Inicio rápido

```bash
npm install
cp .env.example .env.local   # completar URL y clave publicable
npm run dev
```

## Comandos

| Comando | Descripción |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Verificación de tipos + build de producción |
| `npm run lint` | ESLint |
| `npm test` | Pruebas unitarias (Vitest) |
| `npm run test:db` | Migraciones + pruebas SQL en un PostgreSQL efímero local |
| `npm run gen:types:local` | Regenera `src/types/database.ts` desde las migraciones |

## Estructura

```
src/
  app/            enrutador, proveedores, pantallas globales
  components/     ui/ (botones, campos, tablas, diálogos…) y layout/ (menú, barra superior)
  features/       módulos por dominio: auth, dashboard, users, profile…
  lib/            cliente Supabase, entorno, errores, formatos
  types/          tipos generados de la BD y tipos de dominio
supabase/
  migrations/     migraciones SQL versionadas
  functions/      Edge Functions (admin-users)
  tests/          pruebas SQL de seguridad e integridad
docs/             plan, arquitectura y configuración
```
