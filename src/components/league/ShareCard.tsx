'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Download, ImageIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CollapsibleBlock, HQCard } from '@/components/team-hq/ui'
import { notify } from '@/lib/notifications'
import {
  CARD_HEIGHT, CARD_SCALE, CARD_WIDTH, cardAlt, cardFileName, cardMons, drawCard, loadSprite, type ShareCardData, type Sprite,
} from '@/lib/share-card'

const toPng = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) =>
  canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('No image'))), 'image/png'))

/** A share card made in the browser: preview, "Download PNG" and "Copy image". `loading` = its data is not final yet, so no export. */
export function ShareCard({ card, title, summary, loading = false }: { card: ShareCardData; title: string; summary: string; loading?: boolean }) {
  return (
    <HQCard data-share-card={card.kind} className="py-1 sm:py-2">
      <CollapsibleBlock title={title} icon={ImageIcon} headingLevel="h3" summary={summary} bodyClassName="space-y-3 pb-2">
        <CardPreview card={card} loading={loading} />
      </CollapsibleBlock>
    </HQCard>
  )
}

function CardPreview({ card: input, loading }: { card: ShareCardData; loading: boolean }) {
  // The page may rebuild the same card on every render: redraw only when it says something new.
  const json = JSON.stringify(input)
  const card = useMemo(() => JSON.parse(json) as ShareCardData, [json])
  const canvas = useRef<HTMLCanvasElement>(null)
  const [readyFor, setReadyFor] = useState('')
  const ready = readyFor === json && !loading

  useEffect(() => {
    let live = true
    const draw = (sprites: Map<string, Sprite | null>) => {
      const ctx = canvas.current?.getContext('2d')
      if (!ctx) return
      ctx.setTransform(CARD_SCALE, 0, 0, CARD_SCALE, 0, 0)
      drawCard(ctx, card, sprites, getComputedStyle(document.body).fontFamily || undefined)
    }
    draw(new Map())
    const mons = cardMons(card)
    void Promise.all([Promise.all(mons.map(async m => [m.id, await loadSprite(m)] as const)), document.fonts?.ready]).then(([sprites]) => {
      if (!live) return
      draw(new Map(sprites))
      setReadyFor(json)
    })
    return () => { live = false }
  }, [card, json])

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
      <canvas ref={canvas} width={CARD_WIDTH * CARD_SCALE} height={CARD_HEIGHT * CARD_SCALE} role="img" aria-label={cardAlt(card)}
        data-card-ready={ready} className="h-auto w-full rounded-lg border" style={{ aspectRatio: `${CARD_WIDTH} / ${CARD_HEIGHT}` }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="h-11 max-sm:flex-1" disabled={!ready} onClick={download}><Download className="mr-1 h-4 w-4" aria-hidden />Download PNG</Button>
        <Button type="button" variant="outline" className="h-11 max-sm:flex-1" disabled={!ready} onClick={copy}><Copy className="mr-1 h-4 w-4" aria-hidden />Copy image</Button>
        <span role="status" className="text-xs text-muted-foreground">{ready ? 'Made on your device. Nothing is uploaded.' : loading ? 'Loading match reports…' : 'Loading sprites…'}</span>
      </div>
    </>
  )
}
