'use client'

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Copy, Download, ImageIcon, ZoomIn } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { CollapsibleBlock, HQCard } from '@/components/team-hq/ui'
import { cn } from '@/lib/utils'
import { notify } from '@/lib/notifications'
import {
  CARD_HEIGHT, CARD_SCALE, CARD_WIDTH, cardAlt, cardFileName, cardMons, drawCard, loadSprite, type ShareCardData, type Sprite,
} from '@/lib/share-card'

const toPng = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) =>
  canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('No image'))), 'image/png'))

/** A share card made in the browser: preview, "Download PNG" and "Copy image". `loading` = its data is not final yet, so no export. */
export function ShareCard({ card, title, summary, loading = false, defaultOpenDesktop }: {
  card: ShareCardData; title: string; summary: string; loading?: boolean
  /** Starts open from md up (closed on phones). */
  defaultOpenDesktop?: boolean
}) {
  return (
    <HQCard data-share-card={card.kind} className="py-1 sm:py-2">
      <CollapsibleBlock title={title} icon={ImageIcon} headingLevel="h3" summary={summary} defaultOpenDesktop={defaultOpenDesktop} bodyClassName="space-y-3 pb-2">
        <CardPreview card={card} loading={loading} />
      </CollapsibleBlock>
    </HQCard>
  )
}

/** The card itself, drawn on a canvas. */
export function ShareCardCanvas({ card: input, canvasRef, onDrawn, lazy = false, className }: {
  card: ShareCardData
  canvasRef?: RefObject<HTMLCanvasElement>
  /** Called with the card's JSON once its sprites are drawn. */
  onDrawn?: (json: string) => void
  /** Load sprites only once the card is near the screen. */
  lazy?: boolean
  className?: string
}) {
  // The page may rebuild the same card on every render: redraw only when it says something new.
  const json = JSON.stringify(input)
  const card = useMemo(() => JSON.parse(json) as ShareCardData, [json])
  const own = useRef<HTMLCanvasElement>(null)
  const canvas = canvasRef ?? own
  const [drawnFor, setDrawnFor] = useState('')

  useEffect(() => {
    let live = true
    const draw = (sprites: Map<string, Sprite | null>) => {
      const ctx = canvas.current?.getContext('2d')
      if (!ctx) return
      ctx.setTransform(CARD_SCALE, 0, 0, CARD_SCALE, 0, 0)
      drawCard(ctx, card, sprites, getComputedStyle(document.body).fontFamily || undefined)
    }
    draw(new Map())
    const load = () => void Promise.all([Promise.all(cardMons(card).map(async m => [m.id, await loadSprite(m)] as const)), document.fonts?.ready]).then(([sprites]) => {
      if (!live) return
      draw(new Map(sprites))
      setDrawnFor(json)
      onDrawn?.(json)
    })
    let near: IntersectionObserver | undefined
    if (!lazy || typeof IntersectionObserver === 'undefined' || !canvas.current) load()
    else {
      near = new IntersectionObserver(entries => {
        if (!entries.some(e => e.isIntersecting)) return
        near!.disconnect()
        load()
      }, { rootMargin: '300px' })
      near.observe(canvas.current)
    }
    return () => { live = false; near?.disconnect() }
  }, [card, json, canvas, onDrawn, lazy])

  return (
    <canvas ref={canvas} width={CARD_WIDTH * CARD_SCALE} height={CARD_HEIGHT * CARD_SCALE} role="img" aria-label={cardAlt(card)}
      data-card-ready={drawnFor === json} className={cn('h-auto w-full rounded-lg border', className)} style={{ aspectRatio: `${CARD_WIDTH} / ${CARD_HEIGHT}` }} />
  )
}

function CardPreview({ card, loading }: { card: ShareCardData; loading: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [readyFor, setReadyFor] = useState('')
  const ready = readyFor === JSON.stringify(card) && !loading

  const download = async () => {
    try {
      const url = URL.createObjectURL(await toPng(canvas.current!))
      const a = document.createElement('a')
      a.href = url
      a.download = cardFileName(card)
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      notify.error('Could not make the image', 'Take a screenshot of the preview instead.')
    }
  }
  const copy = async () => {
    try {
      // The promise form keeps the tap's permission in Safari while the PNG is made.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(canvas.current!) })])
      notify.success('Image copied')
    } catch {
      notify.error('Could not copy the image', 'This browser blocked it. Use Download PNG instead.')
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="h-11 max-sm:flex-1" disabled={!ready} onClick={download}><Download className="mr-1 h-4 w-4" aria-hidden />Download PNG</Button>
        <Button type="button" variant="outline" className="h-11 max-sm:flex-1" disabled={!ready} onClick={copy}><Copy className="mr-1 h-4 w-4" aria-hidden />Copy image</Button>
        <span role="status" className="text-xs text-muted-foreground">{ready ? 'Made on your device. Nothing is uploaded.' : loading ? 'Loading match reports…' : 'Loading sprites…'}</span>
      </div>
      {/* From sm up the whole card fits under the buttons; a phone's miniature opens at a readable size. */}
      <div className="relative">
        <ShareCardCanvas card={card} canvasRef={canvas} onDrawn={setReadyFor} className="sm:max-h-[calc(100dvh-15rem)] sm:w-auto sm:max-w-full" />
        <Dialog>
          <DialogTrigger asChild>
            <Button type="button" variant="secondary" size="sm" className="absolute bottom-2 right-2 after:absolute after:-bottom-2 after:-right-2 after:h-[40vw] after:w-screen sm:hidden"><ZoomIn className="mr-1 h-4 w-4" aria-hidden />Zoom</Button>
          </DialogTrigger>
          <DialogContent aria-describedby={undefined} className="p-3">
            <DialogTitle className="pr-10 text-base">Card preview</DialogTitle>
            <div className="overflow-x-auto overscroll-x-contain"><ShareCardCanvas card={card} className="w-[900px] max-w-none" /></div>
          </DialogContent>
        </Dialog>
      </div>
    </>
  )
}
