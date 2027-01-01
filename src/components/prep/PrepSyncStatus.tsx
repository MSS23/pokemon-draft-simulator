type Sync = {
  status: string
  cached: boolean
  retry: () => void
  resolve: (useDevice: boolean) => void
}

export function PrepSyncStatus({ sync, label }: { sync: Sync; label: string }) {
  const { status, cached, retry, resolve } = sync
  const button = 'min-h-11 px-2 text-sm font-medium underline underline-offset-4'
  const warning = status === 'error' || status === 'conflict'
  return <div className={warning ? 'rounded-lg border border-amber-400 bg-card px-3 py-2 text-sm' : 'text-xs text-muted-foreground'}>
    <span role="status">
      {status === 'guest' ? 'Saved in this browser only.' :
       status === 'memory' ? 'Kept until you leave this page.' :
       status === 'error' ? label + (cached ? ' sync paused. Saved on this device.' : ' could not be saved. Keep this page open.') :
       status === 'conflict' ? label + ' differs between devices. Choose which copy to keep.' :
       status === 'saved' ? label + ' · Private and synced' :
       status === 'saving' ? 'Saving ' + label.toLowerCase() + '…' : 'Checking ' + label.toLowerCase() + '…'}
    </span>
    {status === 'error' && <button type="button" className={button} onClick={retry}>Retry sync</button>}
    {status === 'conflict' && <div className="flex flex-wrap">
      <button type="button" className={button} onClick={() => resolve(false)}>Use account copy</button>
      <button type="button" className={button} onClick={() => resolve(true)}>Replace account copy with this device</button>
    </div>}
  </div>
}

export function WorkspaceSyncStatus({ sections }: { sections: [string, Sync][] }) {
  const failed = sections.flatMap(([, s]) => s.status === 'error' ? [s] : [])
  // One outage stops every section at once: say it once.
  const together = failed.length > 1
  const issues = sections.filter(([, s]) => s.status === 'conflict' || (s.status === 'error' && !together))
  if (together || issues.length) return <>
    {together && <PrepSyncStatus label="Prep" sync={{ ...failed[0], cached: failed.every(s => s.cached), retry: () => failed.forEach(s => s.retry()) }} />}
    {issues.map(([label,sync]) => <PrepSyncStatus key={label} label={label} sync={sync} />)}</>
  const busy = sections.find(([,s]) => s.status === 'saving') ?? sections.find(([,s]) => s.status === 'checking')
  return <PrepSyncStatus label={busy?.[0] ?? 'Teams, builds and damage'} sync={busy?.[1] ?? sections[0][1]} />
}
