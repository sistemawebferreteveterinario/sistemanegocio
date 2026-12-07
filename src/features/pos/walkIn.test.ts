import { describe, expect, it } from 'vitest'
import { cleanWalkIn } from './walkIn'

describe('cliente ocasional', () => {
  it('limpia espacios y valida el largo', () => {
    expect(cleanWalkIn('  Don   Pedro ')).toBe('Don Pedro')
    expect(cleanWalkIn('J')).toBeNull()
    expect(cleanWalkIn('   ')).toBeNull()
    expect(cleanWalkIn('a'.repeat(81))).toBeNull()
    expect(cleanWalkIn('a'.repeat(80))).toHaveLength(80)
  })
})
