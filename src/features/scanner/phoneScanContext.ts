import { createContext, useContext } from 'react'
import type { Peer } from './link'

export interface HostState { code: string; status: 'starting' | 'ready' | 'error'; error?: string; peers: Peer[] }

export interface PhoneScanApi {
  open: () => void
  host: HostState | null
  guestName: string | null
}
export const PhoneScanContext = createContext<PhoneScanApi | null>(null)
export const usePhoneScan = () => useContext(PhoneScanContext)
