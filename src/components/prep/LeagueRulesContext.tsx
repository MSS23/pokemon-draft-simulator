'use client'

import { createContext, useContext } from 'react'
import { LEAGUE_RULES_OFF } from '@/lib/league-rules/off'
import type { LeagueRules } from '@/lib/league-rules/schema'

export interface PrepLeagueRules {
  rules: LeagueRules
  /** Pick names of the viewer's declared Tera Captains. */
  captainNames: string[]
}

const LeagueRulesContext = createContext<PrepLeagueRules>({ rules: LEAGUE_RULES_OFF, captainNames: [] })

/** The league's power-rules for Matchup Prep, set by PrepWorkspace; every rule off outside it. */
export const LeagueRulesProvider = LeagueRulesContext.Provider
export const usePrepLeagueRules = () => useContext(LeagueRulesContext)
