import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { AuthContext, type AuthState } from './authContext'
import { Can, RequirePermission } from './guards'
import { satisfies } from './permissions'

function withPerms(perms: string[], ui: ReactNode) {
  const granted = new Set(perms)
  const value = { can: (r) => satisfies(granted, r) } as Partial<AuthState> as AuthState
  return render(<AuthContext.Provider value={value}>{ui}</AuthContext.Provider>)
}

describe('guardas de permisos (UX)', () => {
  it('muestra el contenido cuando hay permiso', () => {
    withPerms(['users.manage'], <RequirePermission need="users.manage"><p>Gestión</p></RequirePermission>)
    expect(screen.getByText('Gestión')).toBeInTheDocument()
  })
  it('bloquea el contenido sin permiso', () => {
    withPerms(['sales.create'], <RequirePermission need="users.manage"><p>Gestión</p></RequirePermission>)
    expect(screen.queryByText('Gestión')).not.toBeInTheDocument()
    expect(screen.getByText('Acceso restringido')).toBeInTheDocument()
  })
  it('Can muestra fallback', () => {
    withPerms([], <Can need="reports.view" fallback={<span>sin acceso</span>}><span>reporte</span></Can>)
    expect(screen.getByText('sin acceso')).toBeInTheDocument()
  })
})
