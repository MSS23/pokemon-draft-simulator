import { memo } from 'react'
import { TEAM_COLORS, readableTextColor } from '@/utils/team-colors'

interface TeamIconProps {
  teamName: string
  teamIndex: number
  size?: 'sm' | 'md' | 'lg'
}

const SIZES = {
  sm: 'w-6 h-6 text-[10px]',
  md: 'w-8 h-8 text-xs',
  lg: 'w-10 h-10 text-sm',
} as const

/** "Lagoon Lancers" -> "LL", "Moss" -> "MO". */
export function teamInitials(name: string): string {
  const words = name.trim().split(/\s+/)
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase()
  }
  return name.slice(0, 2).toUpperCase()
}

export const TeamIcon = memo(function TeamIcon({ teamName, teamIndex, size = 'md' }: TeamIconProps) {
  const color = TEAM_COLORS[teamIndex % TEAM_COLORS.length]
  const initials = teamInitials(teamName)

  return (
    <div
      className={`${SIZES[size]} rounded-full flex items-center justify-center font-bold shrink-0`}
      style={{ backgroundColor: color.hex, color: readableTextColor(color.hex) }}
    >
      {initials}
    </div>
  )
}, (prev, next) => prev.teamName === next.teamName && prev.teamIndex === next.teamIndex && prev.size === next.size)
