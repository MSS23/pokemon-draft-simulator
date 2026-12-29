/**
 * PNG share cards, drawn on a canvas in the browser (no server, no upload).
 * All text goes through `cardText` and is only ever drawn with fillText, never parsed as markup.
 * A sprite that cannot load is drawn as the Pokemon's initials.
 */
import { oneLine } from '@/lib/one-line'
import { formatPokemonName, getPokemonImageChain } from '@/utils/pokemon'

export const CARD_WIDTH = 1200
export const CARD_HEIGHT = 675
/** Drawn at twice the size so it stays sharp when shared. */
export const CARD_SCALE = 2
export const WATERMARK = 'draftpokemon.com'

export interface CardMon { id: string; name: string; captain?: boolean }
export interface CardTeam { name: string; /** "3-1"; empty when it could not be loaded, and then left off. */ record: string; color: string; mons: CardMon[] }
export interface MatchupCard { kind: 'matchup'; league: string; week: number; home: CardTeam; away: CardTeam }
export interface StandingsCard {
  kind: 'standings'
  league: string
  week: number
  /** Best first; the card shows the first eight. */
  teams: { name: string; record: string; diff: number; color: string }[]
  /** Best first; the card shows the first three. */
  leaders: (CardMon & { team: string; kos: number; diff: number })[]
}
export interface PlayoffSide { name: string; seed?: number; score?: number; won: boolean }
export interface PlayoffCard {
  kind: 'playoff'
  league: string
  /** null until the final is played: the card is then the bracket so far. */
  champion: { name: string; color: string } | null
  mvp: (CardMon & { team: string; kos: number }) | null
  /** First shown round to the final, at most three; null = not known yet. */
  rounds: { name: string; matches: (readonly [PlayoffSide | null, PlayoffSide | null])[] }[]
}
export interface RecapCard {
  kind: 'recap'
  /** Draft or league name. */
  draft: string
  team: { name: string; color: string }
  grade: 'A' | 'B' | 'C' | 'D'
  /** "195 of 200 points"; empty in a draft without points. */
  spent: string
  /** Best first; the card shows the first three. */
  reasons: { text: string; good: boolean }[]
  /** The card shows the first three. `note` is e.g. "35 points"; empty = left off. */
  keyPicks: (CardMon & { note: string })[]
}
export type ShareCardData = MatchupCard | StandingsCard | PlayoffCard | RecapCard

/** The canvas calls a card uses, so tests can record them. */
export type CardContext = Pick<CanvasRenderingContext2D,
  'fillStyle' | 'strokeStyle' | 'lineWidth' | 'font' | 'textAlign' | 'textBaseline' | 'globalAlpha'
  | 'fillRect' | 'fillText' | 'measureText' | 'beginPath' | 'moveTo' | 'lineTo' | 'arc' | 'closePath' | 'fill' | 'stroke' | 'drawImage'>
export type Sprite = Pick<HTMLImageElement, 'naturalWidth' | 'naturalHeight'>
/** Pokemon id -> loaded sprite, or null when every address failed. */
export type Sprites = ReadonlyMap<string, Sprite | null>

/** User text as one clean line for a card. */
export const cardText = (value: string, max = 60): string => oneLine(value, max).replace(/\s+/g, ' ').trim()

/** "Mega Charizard Y" -> "MC", "Garchomp" -> "GA". */
export function initials(name: string): string {
  const words = cardText(formatPokemonName(name)).split(/[\s-]+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase()
}

const teamLabel = (t: CardTeam) => cardText(t.name) + (t.record && ` (${t.record})`)
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

export const cardMons = (card: ShareCardData): CardMon[] =>
  card.kind === 'matchup' ? [...card.home.mons, ...card.away.mons]
    : card.kind === 'playoff' ? (card.champion && card.mvp ? [card.mvp] : [])
    : card.kind === 'recap' ? card.keyPicks.slice(0, 3)
    : card.leaders.slice(0, 3)

/** The card in words, for screen readers. */
export function cardAlt(card: ShareCardData): string {
  if (card.kind === 'matchup') return cardTitle(card)
  if (card.kind === 'playoff') {
    const side = (s: PlayoffSide | null) => (s ? `${cardText(s.name)}${s.score === undefined ? '' : ` ${s.score}`}` : 'TBD')
    return `${cardTitle(card)}. ${card.rounds.map(r => `${r.name}: ${r.matches.map(([a, b]) => `${side(a)} vs ${side(b)}`).join(', ')}`).join('. ')}.${
      card.champion && card.mvp ? ` Playoffs MVP: ${formatPokemonName(card.mvp.name)}, ${card.mvp.kos} KOs.` : ''}`
  }
  if (card.kind === 'recap') {
    return `${cardTitle(card)}. ${[card.spent, ...card.reasons.slice(0, 3).map(r => r.text)].filter(Boolean).map(t => cardText(t, 120)).join('. ')}. Key picks: ${
      card.keyPicks.slice(0, 3).map(p => formatPokemonName(p.name)).join(', ')}.`
  }
  return `${cardTitle(card)}. ${card.teams.slice(0, 8).map((t, i) => `${i + 1}. ${cardText(t.name)} ${t.record}`).join(', ')}. Top performers: ${
    card.leaders.slice(0, 3).map(l => `${formatPokemonName(l.name)} ${l.kos} KOs`).join(', ') || 'none yet'}.`
}

export const cardTitle = (card: ShareCardData): string => card.kind === 'matchup'
  ? `Week ${card.week} · ${teamLabel(card.home)} vs ${teamLabel(card.away)}`
  : card.kind === 'playoff' ? `${cardText(card.league)} · ${card.champion ? `Season Champion: ${cardText(card.champion.name)}` : 'Playoff bracket'}`
  : card.kind === 'recap' ? `${cardText(card.team.name)} · Draft grade ${card.grade}`
  : `${cardText(card.league)} · Standings after week ${card.week}`

/** Safe file name: letters, digits and dashes only. */
export const cardFileName = (card: ShareCardData): string => {
  const parts = card.kind === 'matchup' ? [`week-${card.week}`, card.home.name, 'vs', card.away.name]
    : card.kind === 'playoff' ? [card.league, card.champion ? 'season champion' : 'playoff bracket']
    : card.kind === 'recap' ? [card.team.name, 'draft recap']
    : [card.league, 'standings', `week-${card.week}`]
  return `${parts.join('-').normalize('NFKD').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 80) || 'card'}.png`
}

const INK = '#f8fafc'
const MUTED = '#a9b8cc'
const PANEL = '#18304f'

interface Pen { ctx: CardContext; sprites: Sprites; font: string }

/** Largest size at which the text fits, then an ellipsis when even the smallest does not. */
function fitText({ ctx, font }: Pen, text: string, x: number, y: number, width: number, size: number, min: number, weight = 700) {
  let s = size
  const set = () => { ctx.font = `${weight} ${s}px ${font}` }
  set()
  while (s > min && ctx.measureText(text).width > width) { s -= 1; set() }
  let out = text
  if (ctx.measureText(out).width > width) {
    const chars = [...text]
    while (chars.length && ctx.measureText(`${chars.join('').trimEnd()}…`).width > width) chars.pop()
    out = `${chars.join('').trimEnd()}…`
  }
  ctx.fillText(out, x, y)
}

function crown({ ctx }: Pen, x: number, y: number, r: number) {
  ctx.fillStyle = '#7c3aed'
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#fde047'
  const [w, h] = [r * 0.62, r * 0.5]
  ctx.beginPath()
  ctx.moveTo(x - w, y + h); ctx.lineTo(x - w, y - h * 0.6); ctx.lineTo(x - w / 2, y); ctx.lineTo(x, y - h)
  ctx.lineTo(x + w / 2, y); ctx.lineTo(x + w, y - h * 0.6); ctx.lineTo(x + w, y + h)
  ctx.closePath(); ctx.fill()
}

function sprite(pen: Pen, mon: CardMon, cx: number, cy: number, size: number) {
  const { ctx, sprites, font } = pen
  const img = sprites.get(mon.id)
  let drawn = false
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const k = size / Math.max(img.naturalWidth, img.naturalHeight)
    const [w, h] = [img.naturalWidth * k, img.naturalHeight * k]
    try {
      ctx.drawImage(img as CanvasImageSource, cx - w / 2, cy - h / 2, w, h)
      drawn = true
    } catch { /* a decoded-then-broken image: initials below */ }
  }
  if (!drawn) {
    ctx.fillStyle = '#334e75'
    ctx.beginPath(); ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = INK
    ctx.textAlign = 'center'
    ctx.font = `700 ${Math.round(size * 0.32)}px ${font}`
    ctx.fillText(initials(mon.name), cx, cy)
  }
  if (mon.captain) crown(pen, cx + size * 0.4, cy - size * 0.36, Math.max(13, size * 0.15))
}

function roster(pen: Pen, team: CardTeam, x: number, width: number, top: number, height: number) {
  const { ctx } = pen
  ctx.fillStyle = PANEL
  ctx.fillRect(x, top, width, height)
  ctx.fillStyle = team.color
  ctx.fillRect(x, top, width, 8)
  const n = team.mons.length
  if (!n) {
    ctx.fillStyle = MUTED
    ctx.textAlign = 'center'
    fitText(pen, 'No Pokémon drafted', x + width / 2, top + height / 2, width - 40, 24, 16, 500)
    return
  }
  const cols = n <= 6 ? 3 : n <= 8 ? 4 : 5
  const rows = Math.ceil(n / cols)
  const [cw, ch] = [(width - 24) / cols, (height - 32) / rows]
  const size = Math.min(cw - 14, ch - 44, 150)
  team.mons.forEach((mon, i) => {
    const row = Math.floor(i / cols)
    const inRow = Math.min(cols, n - row * cols)
    // A short last row sits in the middle.
    const cx = x + width / 2 + (i % cols - (inRow - 1) / 2) * cw
    const cy = top + 20 + row * ch + ch / 2
    sprite(pen, mon, cx, cy - 12, size)
    ctx.fillStyle = INK
    ctx.textAlign = 'center'
    fitText(pen, cardText(formatPokemonName(mon.name)), cx, cy + size / 2 + 6, cw - 8, 19, 13, 600)
  })
}

function drawMatchup(pen: Pen, card: MatchupCard) {
  const { ctx } = pen
  ctx.textAlign = 'center'
  ctx.fillStyle = MUTED
  fitText(pen, `${cardText(card.league)} · Week ${card.week}`, 600, 44, 1100, 24, 16, 600)
  ctx.fillStyle = MUTED
  fitText(pen, 'vs', 600, 104, 60, 30, 20, 700)
  const sides = [{ team: card.home, x: 40 }, { team: card.away, x: 640 }]
  for (const { team, x } of sides) {
    ctx.fillStyle = INK
    ctx.textAlign = 'center'
    fitText(pen, teamLabel(team), x + 260, 104, 500, 40, 22)
    roster(pen, team, x, 520, 144, 462)
  }
  if ([...card.home.mons, ...card.away.mons].some(m => m.captain)) {
    crown(pen, 56, 640, 14)
    ctx.fillStyle = MUTED
    ctx.textAlign = 'left'
    fitText(pen, 'Tera Captain', 80, 641, 300, 19, 14, 500)
  }
}

function drawStandings(pen: Pen, card: StandingsCard) {
  const { ctx } = pen
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  fitText(pen, cardText(card.league), 40, 52, 1120, 40, 24)
  ctx.fillStyle = MUTED
  fitText(pen, `Standings after week ${card.week}`, 40, 94, 700, 22, 16, 500)

  // Table: rank, team, W-L, Diff.
  ctx.fillStyle = PANEL
  ctx.fillRect(40, 126, 660, 480)
  ctx.fillStyle = MUTED
  fitText(pen, 'Team', 100, 152, 200, 18, 14, 600)
  ctx.textAlign = 'right'
  fitText(pen, 'W-L', 560, 152, 100, 18, 14, 600)
  fitText(pen, 'Diff', 676, 152, 100, 18, 14, 600)
  if (!card.teams.length) {
    ctx.textAlign = 'center'
    fitText(pen, 'No standings yet', 370, 360, 500, 26, 18, 500)
  }
  card.teams.slice(0, 8).forEach((t, i) => {
    const y = 200 + i * 53
    ctx.fillStyle = t.color
    ctx.fillRect(40, y - 22, 8, 44)
    ctx.fillStyle = MUTED
    ctx.textAlign = 'center'
    fitText(pen, `${i + 1}`, 74, y, 40, 24, 16)
    ctx.fillStyle = INK
    ctx.textAlign = 'left'
    fitText(pen, cardText(t.name), 100, y, 360, 26, 18, 600)
    ctx.textAlign = 'right'
    fitText(pen, t.record, 560, y, 90, 26, 16, 600)
    ctx.fillStyle = t.diff > 0 ? '#86efac' : t.diff < 0 ? '#fca5a5' : MUTED
    fitText(pen, signed(t.diff), 676, y, 90, 26, 16, 600)
  })

  ctx.textAlign = 'left'
  ctx.fillStyle = MUTED
  fitText(pen, 'Top performers', 730, 94, 430, 22, 16, 500)
  const leaders = card.leaders.slice(0, 3)
  if (!leaders.length) {
    ctx.fillStyle = PANEL
    ctx.fillRect(730, 126, 430, 480)
    ctx.fillStyle = MUTED
    ctx.textAlign = 'center'
    fitText(pen, 'No match reports yet', 945, 366, 380, 24, 16, 500)
  }
  leaders.forEach((l, i) => {
    const y = 126 + i * 164
    ctx.fillStyle = PANEL
    ctx.fillRect(730, y, 430, 152)
    sprite(pen, l, 806, y + 76, 116)
    ctx.textAlign = 'left'
    ctx.fillStyle = INK
    fitText(pen, cardText(formatPokemonName(l.name)), 884, y + 42, 264, 28, 18)
    ctx.fillStyle = MUTED
    fitText(pen, cardText(l.team), 884, y + 76, 264, 20, 14, 500)
    ctx.fillStyle = '#fde047'
    fitText(pen, `${l.kos} KOs · ${signed(l.diff)} diff`, 884, y + 112, 264, 24, 16)
  })
}

function trophy({ ctx }: Pen, x: number, y: number, r: number) {
  ctx.fillStyle = '#fde047'
  ctx.strokeStyle = '#fde047'
  ctx.lineWidth = r * 0.16
  for (const side of [-1, 1]) { ctx.beginPath(); ctx.arc(x + side * r * 0.62, y - r * 0.42, r * 0.3, 0, Math.PI * 2); ctx.stroke() }
  ctx.beginPath()
  ctx.moveTo(x - r * 0.62, y - r * 0.85); ctx.lineTo(x + r * 0.62, y - r * 0.85)
  ctx.lineTo(x + r * 0.4, y); ctx.lineTo(x + r * 0.12, y + r * 0.25); ctx.lineTo(x + r * 0.12, y + r * 0.6)
  ctx.lineTo(x - r * 0.12, y + r * 0.6); ctx.lineTo(x - r * 0.12, y + r * 0.25); ctx.lineTo(x - r * 0.4, y)
  ctx.closePath(); ctx.fill()
  ctx.fillRect(x - r * 0.45, y + r * 0.6, r * 0.9, r * 0.22)
}

function drawPlayoff(pen: Pen, card: PlayoffCard) {
  const { ctx } = pen
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  fitText(pen, cardText(card.league), 40, 50, 1120, 36, 22)
  let top = 88
  if (card.champion) {
    const mvp = card.mvp
    const width = mvp ? 680 : 1120
    ctx.fillStyle = PANEL
    ctx.fillRect(40, top, width, 150)
    ctx.fillStyle = card.champion.color
    ctx.fillRect(40, top, 8, 150)
    trophy(pen, 122, top + 78, 54)
    ctx.textAlign = 'left'
    ctx.fillStyle = '#fde047'
    fitText(pen, 'Season Champion', 204, top + 44, width - 190, 24, 16, 600)
    ctx.fillStyle = INK
    fitText(pen, cardText(card.champion.name), 204, top + 96, width - 190, 50, 22)
    if (mvp) {
      ctx.fillStyle = PANEL
      ctx.fillRect(740, top, 420, 150)
      sprite(pen, mvp, 816, top + 75, 118)
      ctx.textAlign = 'left'
      ctx.fillStyle = '#fde047'
      fitText(pen, 'Playoffs MVP', 892, top + 34, 256, 20, 14, 600)
      ctx.fillStyle = INK
      fitText(pen, cardText(formatPokemonName(mvp.name)), 892, top + 70, 256, 28, 18)
      ctx.fillStyle = MUTED
      fitText(pen, cardText(mvp.team), 892, top + 100, 256, 18, 13, 500)
      fitText(pen, `${mvp.kos} KO${mvp.kos === 1 ? '' : 's'}`, 892, top + 126, 256, 18, 13, 600)
    }
    top += 170
  }

  const gap = 40
  const rounds = card.rounds.slice(-3)
  const width = Math.min(460, (1120 - gap * (rounds.length - 1)) / Math.max(1, rounds.length))
  const left = 600 - (width * rounds.length + gap * (rounds.length - 1)) / 2
  const first = top + 34
  const height = 612 - first
  rounds.forEach((round, r) => {
    const x = left + r * (width + gap)
    ctx.textAlign = 'center'
    ctx.fillStyle = MUTED
    fitText(pen, round.name, x + width / 2, top + 14, width, 20, 14, 600)
    const cell = height / round.matches.length
    round.matches.forEach((match, m) => {
      const mid = first + cell * (m + 0.5)
      const row = Math.min(46, (cell - 12) / 2)
      if (r > 0) {
        // From each of the two pairings that feed this one.
        ctx.strokeStyle = '#4b6890'
        ctx.lineWidth = 2
        for (const feeder of [mid - cell / 4, mid + cell / 4]) {
          ctx.beginPath()
          ctx.moveTo(x - gap, feeder); ctx.lineTo(x - gap / 2, feeder); ctx.lineTo(x - gap / 2, mid); ctx.lineTo(x, mid)
          ctx.stroke()
        }
      }
      match.forEach((side, i) => {
        const y = mid - row + i * row
        ctx.fillStyle = side?.won ? '#1f4a3a' : PANEL
        ctx.fillRect(x, y, width, row - 2)
        const size = Math.min(22, row * 0.6)
        ctx.fillStyle = MUTED
        ctx.textAlign = 'center'
        if (side?.seed) fitText(pen, `${side.seed}`, x + 22, y + row / 2, 32, size * 0.8, 10, 600)
        ctx.textAlign = 'left'
        ctx.fillStyle = side?.won ? INK : MUTED
        fitText(pen, side ? cardText(side.name) : 'TBD', x + 44, y + row / 2, width - 92, size, 13, side?.won ? 700 : 500)
        ctx.textAlign = 'right'
        if (side?.score !== undefined) fitText(pen, `${side.score}`, x + width - 16, y + row / 2, 32, size, 12)
      })
    })
  })
}

const GRADE_COLOR = { A: '#4ade80', B: '#7dd3fc', C: '#fde047', D: '#fca5a5' } as const

/** Up to `max` lines that fit the width; the last one is shortened when the text is longer. */
function wrapText(pen: Pen, text: string, x: number, y: number, width: number, size: number, max: number): number {
  const { ctx, font } = pen
  ctx.font = `500 ${size}px ${font}`
  const lines = ['']
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`.trim()
    if (lines.length < max && lines.at(-1) && ctx.measureText(longer).width > width) lines.push(word)
    else lines[lines.length - 1] = longer
  }
  lines.forEach((line, i) => fitText(pen, line, x, y + i * size * 1.3, width, size, size, 500))
  return lines.length
}

function drawRecap(pen: Pen, card: RecapCard) {
  const { ctx } = pen
  ctx.textAlign = 'left'
  ctx.fillStyle = MUTED
  fitText(pen, `${cardText(card.draft)} · Draft recap`, 40, 46, 1120, 22, 16, 600)
  ctx.fillStyle = INK
  fitText(pen, cardText(card.team.name), 40, 100, 1120, 52, 26)

  // Grade, what was spent and why.
  ctx.fillStyle = PANEL
  ctx.fillRect(40, 148, 560, 458)
  ctx.fillStyle = card.team.color
  ctx.fillRect(40, 148, 8, 458)
  ctx.fillStyle = GRADE_COLOR[card.grade]
  ctx.fillRect(76, 180, 132, 132)
  ctx.fillStyle = '#0d1b2e'
  ctx.textAlign = 'center'
  fitText(pen, card.grade, 142, 251, 120, 104, 60, 800)
  ctx.textAlign = 'left'
  ctx.fillStyle = MUTED
  fitText(pen, 'Draft grade', 236, card.spent ? 224 : 246, 340, 22, 16, 600)
  ctx.fillStyle = INK
  if (card.spent) fitText(pen, cardText(card.spent), 236, 264, 340, 32, 20)
  let y = 356
  for (const reason of card.reasons.slice(0, 3)) {
    ctx.fillStyle = reason.good ? '#86efac' : '#fca5a5'
    ctx.beginPath(); ctx.arc(84, y, 6, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = INK
    ctx.textAlign = 'left'
    y += wrapText(pen, cardText(reason.text, 120), 106, y, 470, 23, 2) * 30 + 22
  }

  ctx.fillStyle = MUTED
  fitText(pen, 'Key picks', 632, 164, 528, 22, 16, 600)
  card.keyPicks.slice(0, 3).forEach((pick, i) => {
    const top = 192 + i * 142
    ctx.fillStyle = PANEL
    ctx.fillRect(632, top, 528, 130)
    sprite(pen, pick, 714, top + 65, 112)
    ctx.textAlign = 'left'
    ctx.fillStyle = INK
    fitText(pen, cardText(formatPokemonName(pick.name)), 800, top + (pick.note ? 48 : 65), 344, 32, 20)
    ctx.fillStyle = MUTED
    if (pick.note) fitText(pen, cardText(pick.note), 800, top + 88, 344, 22, 16, 500)
  })
}

/** Draws the whole card on a CARD_WIDTH x CARD_HEIGHT surface. Never throws for a missing sprite. */
export function drawCard(ctx: CardContext, card: ShareCardData, sprites: Sprites, font = 'system-ui, sans-serif'): void {
  const pen: Pen = { ctx, sprites, font }
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#0d1b2e'
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  if (card.kind === 'matchup') drawMatchup(pen, card)
  else if (card.kind === 'playoff') drawPlayoff(pen, card)
  else if (card.kind === 'recap') drawRecap(pen, card)
  else drawStandings(pen, card)
  ctx.globalAlpha = 0.6
  ctx.fillStyle = INK
  ctx.textAlign = 'right'
  fitText(pen, WATERMARK, CARD_WIDTH - 40, 641, 300, 19, 14, 600)
  ctx.globalAlpha = 1
}

const SPRITE_TIMEOUT_MS = 6000

/**
 * The first sprite address that loads with CORS (a canvas may only export such images), else null.
 * The query keeps these apart from the page's own <img> copies: the service worker may hold those as
 * opaque responses, which a CORS image cannot use.
 */
export async function loadSprite(mon: Pick<CardMon, 'id' | 'name'>, make: () => HTMLImageElement = () => new Image()): Promise<HTMLImageElement | null> {
  const until = Date.now() + SPRITE_TIMEOUT_MS
  for (const url of getPokemonImageChain(mon.id, mon.name).filter(u => u.endsWith('.png'))) {
    const left = until - Date.now()
    if (left <= 0) return null
    const img = make()
    const ok = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), left)
      const done = (result: boolean) => { clearTimeout(timer); resolve(result) }
      img.onload = () => done(true)
      img.onerror = () => done(false)
      img.crossOrigin = 'anonymous'
      img.src = `${url}?card=1`
    })
    if (ok) return img
  }
  return null
}
