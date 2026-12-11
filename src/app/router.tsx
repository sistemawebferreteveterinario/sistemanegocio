import { createBrowserRouter } from 'react-router-dom'
import { AppLayout } from '@/components/layout/AppLayout'
import { RequireAuth, RequireDeviceSetup, RequirePermission, RequireStore } from '@/features/auth/guards'
import { ProfilePanelPage } from '@/features/auth/ProfilePanelPage'
import { DeviceSetupPage } from '@/features/auth/DeviceSetupPage'
import { LoginPage } from '@/features/auth/LoginPage'
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage'
import { ResetPasswordPage } from '@/features/auth/ResetPasswordPage'
import { StoreSelectPage } from '@/features/auth/StoreSelectPage'
import { NoAccessPage } from '@/features/auth/NoAccessPage'
import { UsersPage } from '@/features/users/UsersPage'
import { ProfilePage } from '@/features/profile/ProfilePage'
import { ProductsPage } from '@/features/catalog/ProductsPage'
import { ProductFormPage } from '@/features/catalog/ProductFormPage'
import { ProductDetailPage } from '@/features/catalog/ProductDetailPage'
import { CategoriesPage } from '@/features/catalog/CategoriesPage'
import { UnitsPage } from '@/features/catalog/UnitsPage'
import { InventoryPage } from '@/features/inventory/InventoryPage'
import { PosPage } from '@/features/pos/PosPage'
import { SalesPage } from '@/features/sales/SalesPage'
import { SaleDetailPage } from '@/features/sales/SaleDetailPage'
import { EditSalePage } from '@/features/sales/EditSalePage'
import { TicketPage } from '@/features/sales/TicketPage'
import { CustomersPage } from '@/features/customers/CustomersPage'
import { CustomerDetailPage } from '@/features/customers/CustomerDetailPage'
import { CreditsPage } from '@/features/customers/CreditsPage'
import { ReceiptPage } from '@/features/customers/ReceiptPage'
import { StatementPrintPage } from '@/features/customers/StatementPrintPage'
import { SuppliersPage } from '@/features/purchases/SuppliersPage'
import { PurchasesPage } from '@/features/purchases/PurchasesPage'
import { PurchaseFormPage } from '@/features/purchases/PurchaseFormPage'
import { PurchaseDetailPage } from '@/features/purchases/PurchaseDetailPage'
import { CashPage } from '@/features/cash/CashPage'
import { CashSessionPage } from '@/features/cash/CashSessionPage'
import { CashReportPage } from '@/features/cash/CashReportPage'
import { BanksPage } from '@/features/banks/BanksPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { AuditPage } from '@/features/audit/AuditPage'
import { OfflineReviewPage } from '@/features/offlineReview/OfflineReviewPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { EmployeesPage } from '@/features/employees/EmployeesPage'
import { OwnerTakesPage } from '@/features/owner/OwnerTakesPage'
import { MyChargesPage } from '@/features/employees/MyChargesPage'
import { OfflineDataPage } from '@/desktop/OfflineDataPage'
import { HomeRoute } from './HomeRedirect'
import { NotFoundPage } from './NotFoundPage'

export const router = createBrowserRouter([
  { path: '/ingresar', element: <LoginPage /> },
  { path: '/perfiles', element: <ProfilePanelPage /> },
  { path: '/recuperar-contrasena', element: <ForgotPasswordPage /> },
  { path: '/restablecer-contrasena', element: <ResetPasswordPage /> },
  {
    element: <RequireAuth />,
    children: [
      { path: '/sin-acceso', element: <NoAccessPage /> },
      { path: '/seleccionar-establecimiento', element: <StoreSelectPage /> },
      {
        element: <RequireStore />,
        children: [
          {
            path: 'ticket/:id',
            element: <RequirePermission need={{ anyOf: ['sales.create', 'sales.view_all'] }}><TicketPage /></RequirePermission>,
          },
          { path: 'recibo/:id', element: <RequirePermission need="customers.view"><ReceiptPage /></RequirePermission> },
          { path: 'estado-cuenta/:id', element: <RequirePermission need="customers.view"><StatementPrintPage /></RequirePermission> },
          { path: 'cierre/:id', element: <RequirePermission need={{ anyOf: ['cash.operate', 'cash.manage'] }}><CashReportPage /></RequirePermission> },
          { path: 'configurar-equipo', element: <DeviceSetupPage /> },
          {
            element: <RequireDeviceSetup />,
            children: [{
            element: <AppLayout />,
            children: [
              { index: true, element: <HomeRoute /> },
              { path: 'perfil', element: <ProfilePage /> },
              { path: 'equipo', element: <OfflineDataPage /> },
              { path: 'pos', element: <RequirePermission need="sales.create"><PosPage /></RequirePermission> },
              {
                path: 'ventas',
                element: <RequirePermission need={{ anyOf: ['sales.create', 'sales.view_all'] }} />,
                children: [
                  { index: true, element: <SalesPage /> },
                  { path: ':id', element: <SaleDetailPage /> },
                  { path: ':id/editar', element: <RequirePermission need="sales.edit"><EditSalePage /></RequirePermission> },
                ],
              },
              {
                path: 'clientes',
                element: <RequirePermission need="customers.view" />,
                children: [
                  { index: true, element: <CustomersPage /> },
                  { path: ':id', element: <CustomerDetailPage /> },
                ],
              },
              { path: 'creditos', element: <RequirePermission need="customers.view"><CreditsPage /></RequirePermission> },
              {
                path: 'compras',
                element: <RequirePermission need="purchases.view" />,
                children: [
                  { index: true, element: <PurchasesPage /> },
                  { path: 'nueva', element: <RequirePermission need="purchases.manage"><PurchaseFormPage /></RequirePermission> },
                  { path: ':id', element: <PurchaseDetailPage /> },
                ],
              },
              { path: 'proveedores', element: <RequirePermission need="suppliers.view"><SuppliersPage /></RequirePermission> },
              {
                path: 'caja',
                element: <RequirePermission need={{ anyOf: ['cash.operate', 'cash.manage'] }} />,
                children: [
                  { index: true, element: <CashPage /> },
                  { path: ':id', element: <CashSessionPage /> },
                ],
              },
              { path: 'bancos', element: <RequirePermission need="banks.view"><BanksPage /></RequirePermission> },
              {
                path: 'productos',
                element: <RequirePermission need="products.view" />,
                children: [
                  { index: true, element: <ProductsPage /> },
                  { path: 'nuevo', element: <RequirePermission need="products.manage"><ProductFormPage /></RequirePermission> },
                  { path: 'categorias', element: <CategoriesPage /> },
                  { path: 'unidades', element: <UnitsPage /> },
                  { path: ':id', element: <ProductDetailPage /> },
                ],
              },
              {
                path: 'inventario',
                element: (
                  <RequirePermission need={{ anyOf: ['products.view', 'inventory.view'] }}>
                    <InventoryPage />
                  </RequirePermission>
                ),
              },
              { path: 'reportes', element: <RequirePermission need="reports.view"><ReportsPage /></RequirePermission> },
              { path: 'auditoria', element: <RequirePermission need="audit.view"><AuditPage /></RequirePermission> },
              { path: 'revision-sin-internet', element: <RequirePermission need={{ anyOf: ['offline.review', 'audit.view'] }}><OfflineReviewPage /></RequirePermission> },
              { path: 'empleados', element: <RequirePermission need="employees.manage"><EmployeesPage /></RequirePermission> },
              { path: 'lo-del-dueno', element: <RequirePermission need="owner.takes"><OwnerTakesPage /></RequirePermission> },
              { path: 'lo-que-llevo', element: <RequirePermission need="employees.self"><MyChargesPage /></RequirePermission> },
              { path: 'configuracion', element: <RequirePermission need="settings.manage"><SettingsPage /></RequirePermission> },
              {
                path: 'usuarios',
                element: (
                  <RequirePermission need="users.manage">
                    <UsersPage />
                  </RequirePermission>
                ),
              },
              { path: '*', element: <NotFoundPage /> },
            ],
            }],
          },
        ],
      },
    ],
  },
],
  // En GitHub Pages la app vive en un subdirectorio (/<repo>/); BASE_URL lo refleja.
  { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' },
)
