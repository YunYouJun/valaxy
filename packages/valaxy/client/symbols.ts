import type { ComputedRef, InjectionKey } from 'vue'
import type { ValaxyConfig } from '../types'
import type { ValaxyData } from './app/data'

export const valaxyConfigSymbol: InjectionKey<ComputedRef<ValaxyConfig>> = Symbol('valaxy:config')
export const dataSymbol: InjectionKey<ValaxyData> = Symbol('ValaxyData')
