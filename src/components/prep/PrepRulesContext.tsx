'use client'

import { createContext, useContext } from 'react'
import { getPrepRules, type PrepRules } from '@/lib/prep/format-rules'

const PrepRulesContext = createContext<PrepRules>(getPrepRules())

/** The league's or draft's format rules, set once by PrepWorkspace; the default format outside it. */
export const PrepRulesProvider = PrepRulesContext.Provider
export const usePrepRules = () => useContext(PrepRulesContext)
