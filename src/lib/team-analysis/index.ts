/** Team HQ analysis: pure functions over a drafted roster. */
export { STAT_KEYS, sortRoster, averageStats, spendSummary, type StatKey, type SpendSummary } from './roster-stats'
export { defenceMatrix, stabTypeCount, type MatrixCell, type MatrixRow } from './matrix'
export { roleCoverage, roleView, learnsetKey, ROLE_COPY, ROLE_GROUPS, type RoleRow, type RoleView, type RoleCard, type RoleGroupId } from './roles'
export { evaluatePick, type PickEvaluation } from './evaluate-pick'
export { draftNeeds, NEED_ROLES, SHARED_WEAKNESS, type DraftNeeds, type NeedsMon } from './draft-needs'
