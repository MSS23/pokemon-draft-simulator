'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Trash2, Search, RefreshCw } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { notify } from '@/lib/notifications'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DRAFT_PAGE_SIZE, loadDraftPage, type AdminDraft } from './draft-list'

export default function DraftManagementPanel() {
  const [drafts, setDrafts] = useState<AdminDraft[]>([])
  const [counts, setCounts] = useState<{ total: number | null; matching: number | null }>({ total: null, matching: null })
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [search, setSearch] = useState('')
  const latestLoad = useRef(0)
  const [deleting, setDeleting] = useState<string | null>(null)

  // Dialog state
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; roomCode: string } | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchTerm.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchTerm])

  /** The first page, or with `after` the page that follows that draft. Only the newest request may change the list. */
  const loadDrafts = useCallback(async (after?: AdminDraft) => {
    const load = ++latestLoad.current
    setFailed(false)
    setLoading(!after)
    setLoadingMore(!!after)
    try {
      const page = await loadDraftPage(search, after)
      if (load !== latestLoad.current) return
      setDrafts(prev => (after ? [...prev, ...page.drafts] : page.drafts))
      setHasMore(page.drafts.length === DRAFT_PAGE_SIZE)
      if (!after) setCounts({ total: page.total, matching: page.matching })
    } catch {
      if (load !== latestLoad.current) return
      setFailed(true)
      if (!after) {
        setDrafts([])
        setHasMore(false)
        setCounts({ total: null, matching: null })
      }
    } finally {
      if (load === latestLoad.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [search])

  useEffect(() => { void loadDrafts() }, [loadDrafts])

  async function executeDeleteDraft(draftId: string, roomCode: string) {
    if (!supabase) return

    setDeleting(draftId)

    try {
      await supabase.from('picks').delete().eq('draft_id', draftId)
      await supabase.from('teams').delete().eq('draft_id', draftId)
      await supabase.from('participants').delete().eq('draft_id', draftId)
      await supabase.from('pokemon_tiers').delete().eq('draft_id', draftId)
      await supabase.from('wishlist_items').delete().eq('draft_id', draftId)
      await supabase.from('auctions').delete().eq('draft_id', draftId)
      await supabase.from('bid_history').delete().eq('draft_id', draftId)

      const { error } = await supabase
        .from('drafts')
        .delete()
        .eq('id', draftId)

      if (error) throw error

      notify.success('Draft Deleted', `Draft ${roomCode} has been removed`)
      setDrafts(prev => prev.filter(d => d.id !== draftId))
      setCounts(prev => ({ total: prev.total && prev.total - 1, matching: prev.matching && prev.matching - 1 }))
    } catch (_err) {
      notify.error('Delete Failed', 'Failed to delete draft')
    } finally {
      setDeleting(null)
    }
  }

  return (
    <div className="space-y-4">
      <Card className="border-red-200 dark:border-red-900">
        <CardHeader>
          <CardTitle className="text-red-700 dark:text-red-400">Draft Management</CardTitle>
          <CardDescription>
            View and delete draft rooms. <strong>Use with caution.</strong>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search by room code or name..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10"
              />
            </div>
            <Button
              variant="outline"
              onClick={() => void loadDrafts()}
              disabled={loading}
              className="gap-2"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>

          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>Total Drafts: {counts.total ?? '–'}</span>
            <span>{search ? `Matching: ${counts.matching ?? '–'} · ` : ''}Showing: {drafts.length}</span>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <Card>
          <CardContent className="py-12 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
            <p className="text-muted-foreground">Loading drafts...</p>
          </CardContent>
        </Card>
      ) : drafts.length === 0 && !failed && !hasMore ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground">
              {search ? 'No drafts match your search' : 'No drafts in the system'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {drafts.map((draft) => (
            <Card key={draft.id}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-semibold text-lg">{draft.room_code}</h3>
                      <Badge variant={
                        draft.status === 'active' || draft.status === 'drafting' ? 'default' :
                        draft.status === 'completed' ? 'secondary' :
                        'outline'
                      }>
                        {draft.status}
                      </Badge>
                      {draft.is_public && <Badge variant="outline">Public</Badge>}
                      <Badge variant="outline">{draft.format}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground mb-1">
                      {draft.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Created: {draft.created_at ? new Date(draft.created_at).toLocaleString() : 'unknown'} &bull; {draft.max_teams} teams
                    </p>
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setDeleteTarget({ id: draft.id, roomCode: draft.room_code ?? draft.name })}
                    disabled={deleting === draft.id}
                    className="gap-2"
                  >
                    <Trash2 className="h-4 w-4" />
                    {deleting === draft.id ? 'Deleting...' : 'Delete'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
          {hasMore && !failed && (
            <Button variant="outline" className="w-full" disabled={loadingMore} onClick={() => void loadDrafts(drafts[drafts.length - 1])}>
              {loadingMore ? 'Loading...' : 'Load more drafts'}
            </Button>
          )}
        </div>
      )}

      {failed && (
        <Card role="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm">{drafts.length ? 'Could not load more drafts. The list above is not complete.' : 'Could not load the drafts.'}</p>
            <Button variant="outline" onClick={() => void loadDrafts(drafts[drafts.length - 1])}>Try again</Button>
          </CardContent>
        </Card>
      )}

      {/* Single draft delete confirmation */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}
        title="Delete Draft"
        description={`Are you sure you want to delete draft ${deleteTarget?.roomCode}? This action cannot be undone.`}
        confirmLabel="Delete Draft"
        variant="destructive"
        onConfirm={() => {
          if (deleteTarget) {
            executeDeleteDraft(deleteTarget.id, deleteTarget.roomCode)
            setDeleteTarget(null)
          }
        }}
      />
    </div>
  )
}
