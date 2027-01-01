'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { 
  Eye, 
  Users, 
  Clock, 
  Trophy, 
  Gavel, 
  Activity,
  MessageCircle,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { notificationService } from '@/lib/notification-service'

interface SpectatorModeProps {
  currentPhase: 'setup' | 'drafting' | 'auction' | 'paused' | 'completed'
  participantCount: number
  currentAction?: {
    type: 'pick' | 'bid' | 'nominate'
    teamName: string
    pokemonName?: string
    timeRemaining?: number
    /** The clock stands still at timeRemaining. */
    paused?: boolean
  }
  recentActivity: Array<{
    id: string
    type: 'pick' | 'bid' | 'auction_start' | 'auction_end' | 'join' | 'leave'
    teamName: string
    pokemonName?: string
    amount?: number
    timestamp: string
  }>
  onRequestNotifications?: () => void
  className?: string
}

export default function SpectatorMode({
  currentPhase,
  participantCount,
  currentAction,
  recentActivity,
  onRequestNotifications,
  className
}: SpectatorModeProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [notificationsEnabled, setNotificationsEnabled] = useState(false)

  // Check notification permissions on mount
  useEffect(() => {
    const permissionStatus = notificationService.getPermissionStatus()
    setNotificationsEnabled(permissionStatus.granted)
  }, [])

  const handleToggleNotifications = async () => {
    if (!notificationsEnabled && onRequestNotifications) {
      onRequestNotifications()
      const success = await notificationService.requestPermission()
      setNotificationsEnabled(success)
    } else {
      setNotificationsEnabled(!notificationsEnabled)
    }
  }

  const handleToggleSound = () => {
    const newState = !soundEnabled
    setSoundEnabled(newState)
    notificationService.setSoundEnabled(newState)
  }

  const formatTimestamp = (timestamp: string) => {
    const date = new Date(timestamp)
    const now = new Date()
    const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000)

    if (diffInSeconds < 60) {
      return `${diffInSeconds}s ago`
    } else if (diffInSeconds < 3600) {
      return `${Math.floor(diffInSeconds / 60)}m ago`
    } else {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
  }

  const getActivityIcon = (type: string) => {
    switch (type) {
      case 'pick':
        return <Trophy className="h-4 w-4 text-green-600" />
      case 'bid':
        return <Gavel className="h-4 w-4 text-orange-600" />
      case 'auction_start':
        return <Gavel className="h-4 w-4 text-blue-600" />
      case 'auction_end':
        return <Trophy className="h-4 w-4 text-purple-600" />
      case 'join':
        return <Users className="h-4 w-4 text-green-500" />
      case 'leave':
        return <Users className="h-4 w-4 text-red-500" />
      default:
        return <Activity className="h-4 w-4 text-gray-500" />
    }
  }

  const getPhaseDisplay = () => {
    switch (currentPhase) {
      case 'setup':
        return { text: 'Setting Up', color: 'bg-yellow-100 text-yellow-800' }
      case 'drafting':
        return { text: 'Snake Draft', color: 'bg-blue-100 text-blue-800' }
      case 'auction':
        return { text: 'Auction Draft', color: 'bg-orange-100 text-orange-800' }
      case 'paused':
        return { text: 'Paused', color: 'bg-amber-100 text-amber-800' }
      case 'completed':
        return { text: 'Completed', color: 'bg-green-100 text-green-800' }
      default:
        return { text: 'Unknown', color: 'bg-gray-100 text-gray-800' }
    }
  }

  const phase = getPhaseDisplay()

  return (
    <Card className={cn('w-full min-w-0 [overflow-wrap:anywhere]', className)}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
            <Eye className="h-4 w-4 text-blue-600" />
            Spectator Mode
            <Badge variant="outline" className={phase.color}>
              {phase.text}
            </Badge>
          </CardTitle>
          
          <div className="flex items-center gap-1">
            {/* Expand/Collapse */}
            <Button
              variant="ghost"
              size="sm"
              className="h-11 w-11"
              aria-label={isExpanded ? 'Collapse activity' : 'Expand activity'}
              aria-expanded={isExpanded}
              disabled={recentActivity.length === 0}
              onClick={() => setIsExpanded(!isExpanded)}
            >
              {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {/* Quick Stats */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-1">
            <Users className="h-3 w-3" />
            <span>{participantCount} participants</span>
          </div>
          <div className="flex items-center gap-1">
            <Activity className="h-3 w-3" />
            <span>{recentActivity.length} recent events</span>
          </div>
        </div>

        {/* Current Action */}
        {currentAction && (
          <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {currentAction.type === 'pick' && <Trophy className="h-4 w-4 text-green-600" />}
                {currentAction.type === 'bid' && <Gavel className="h-4 w-4 text-orange-600" />}
                {currentAction.type === 'nominate' && <Gavel className="h-4 w-4 text-blue-600" />}
                
                <div>
                  <div className="text-sm font-medium text-blue-800 dark:text-blue-200">
                    {currentAction.teamName} is {currentAction.type === 'pick' ? 'picking' : 
                     currentAction.type === 'bid' ? 'bidding on' : 'nominating'} 
                    {currentAction.pokemonName && ` ${currentAction.pokemonName}`}
                  </div>
                  {(currentAction.paused || !!currentAction.timeRemaining) && (
                    <div className="text-xs text-blue-600 dark:text-blue-400">
                      <Clock className="h-3 w-3 inline mr-1" />
                      {currentAction.paused
                        ? currentAction.timeRemaining === undefined ? 'Paused' : `Paused with ${currentAction.timeRemaining}s left`
                        : `${currentAction.timeRemaining}s remaining`}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-0">
        {/* Controls */}
        <div className="flex flex-wrap gap-2 mb-4">
          {onRequestNotifications && <Button
            variant="outline"
            size="sm"
            onClick={handleToggleNotifications}
            className="min-h-11 text-sm sm:min-h-8 sm:text-xs"
          >
            <MessageCircle className="h-3 w-3 mr-1" />
            {notificationsEnabled ? 'Notifications On' : 'Enable Notifications'}
          </Button>}
          
          <Button
            variant="outline"
            size="sm"
            onClick={handleToggleSound}
            className="min-h-11 text-sm sm:min-h-8 sm:text-xs"
          >
            {soundEnabled ? <Volume2 className="h-3 w-3 mr-1" /> : <VolumeX className="h-3 w-3 mr-1" />}
            Sound {soundEnabled ? 'On' : 'Off'}
          </Button>
        </div>

        {/* Activity Feed */}
        <div className="space-y-2">
          <h2 className="font-sans text-sm font-medium tracking-normal text-gray-700 dark:text-gray-300">
            Recent Activity
          </h2>
          
          {recentActivity.length === 0 ? (
            <div className="text-center py-4 text-muted-foreground text-sm">
              <Activity className="h-8 w-8 mx-auto mb-2 opacity-50" />
              <p>{currentPhase === 'setup' ? 'Waiting for the host to start the draft.' : 'No recent activity'}</p>
            </div>
          ) : (
            <div tabIndex={0} role="region" aria-label="Recent activity" className={cn(
              'overflow-y-auto transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isExpanded ? 'h-64' : 'h-32'
            )}>
              <div className="space-y-1">
                {recentActivity.slice(0, isExpanded ? 50 : 10).map((activity) => (
                  <div
                    key={activity.id}
                    className="flex items-center gap-2 p-2 rounded bg-gray-50 dark:bg-gray-800"
                  >
                    {getActivityIcon(activity.type)}
                    
                    <div className="flex-1 min-w-0">
                      <div className="text-sm">
                        <span className="font-medium">{activity.teamName}</span>
                        <span className="text-gray-600 dark:text-gray-400 ml-1">
                          {activity.type === 'pick' && `picked ${activity.pokemonName}`}
                          {activity.type === 'bid' && `bid ${activity.amount} pts on ${activity.pokemonName}`}
                          {activity.type === 'auction_start' && `started auction for ${activity.pokemonName}`}
                          {activity.type === 'auction_end' && `won ${activity.pokemonName} for ${activity.amount} pts`}
                          {activity.type === 'join' && 'joined the draft'}
                          {activity.type === 'leave' && 'left the draft'}
                        </span>
                      </div>
                    </div>
                    
                    <div className="text-xs text-muted-foreground flex-shrink-0">
                      {formatTimestamp(activity.timestamp)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

      </CardContent>
    </Card>
  )
}
