import type { ComputedRef, InjectionKey } from 'vue'
import type { ValaxyConfig } from '../types'

export const valaxyConfigSymbol: InjectionKey<ComputedRef<ValaxyConfig>> = Symbol('valaxy:config')
