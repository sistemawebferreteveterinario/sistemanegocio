import { createBrowserRouter } from 'react-router-dom'
import { AppLayout } from '@/components/layout/AppLayout'
import { RequireAuth, RequirePermission, RequireStore } from '@/features/auth/guards'
import { LoginPage } from '@/features/auth/LoginPage'
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage'
import { ResetPasswordPage } from '@/features/auth/ResetPasswordPage'
import { StoreSelectPage } from '@/features/auth/StoreSelectPage'
import { NoAccessPage } from '@/features/auth/NoAccessPage'
import { UsersPage } from '@/features/users/UsersPage'
import { ProfilePage } from '@/features/profile/ProfilePage'
import { HomeRoute } from './HomeRedirect'
import { NotFoundPage } from './NotFoundPage'

export const router = createBrowserRouter([
  { path: '/ingresar', element: <LoginPage /> },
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
            element: <AppLayout />,
            children: [
              { index: true, element: <HomeRoute /> },
              { path: 'perfil', element: <ProfilePage /> },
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
          },
        ],
      },
    ],
  },
],
  // En GitHub Pages la app vive en un subdirectorio (/<repo>/); BASE_URL lo refleja.
  { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' },
)
