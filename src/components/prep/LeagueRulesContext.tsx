'use client'

import { createContext, useContext } from 'react'
import { readLeagueRules, type LeagueRules } from '@/lib/league-rules/schema'

export interface PrepLeagueRules {
  rules: LeagueRules
  /** Pick names of the viewer's declared Tera Captains. */
  captainNames: string[]
}

const LeagueRulesContext = createContext<PrepLeagueRules>({ rules: readLeagueRules({}), captainNames: [] })

/** The league's power-rules for Matchup Prep, set by PrepWorkspace; every rule off outside it. */
export const LeagueRulesProvider = LeagueRulesContext.Provider
export const usePrepLeagueRules = () => useContext(LeagueRulesContext)
