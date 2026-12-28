/** Private VOD bookmarks: add, jump, one account only, and shown under the opponent's past games. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { VodPanel } from '@/components/league/report/VodPanel'
import { ScoutHistory } from '@/components/prep/doc/ScoutHistory'
import { useVodBook } from '@/components/prep/useVodBook'
import { parseYouTubeUrl } from '@/lib/match-video'
import { addMark, EMPTY_VODS, readVodBook, removeMark, vodFull, vodKey } from '@/lib/prep/vod-bookmarks'
import type { ScoutGame, ScoutWeek } from '@/lib/scouting'

const ID = 'mfPbV4Ox1bc'
const video = parseYouTubeUrl(`https://youtu.be/${ID}`)!

function Panel({ user, league = 'L1' }: { user: string | null; league?: string }) {
  const key = vodKey(user, league, 'm1')
  const vods = useVodBook(key)
  return <VodPanel key={key} video={video} vods={key ? vods : null} playerOpen />
}
const add = (time: string, note: string) => {
  fireEvent.change(screen.getByLabelText('Time, MM:SS'), { target: { value: time } })
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: note } })
  fireEvent.click(screen.getByRole('button', { name: 'Add bookmark' }))
}
const player = () => screen.getByTitle<HTMLIFrameElement>('Match video')

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('VodPanel', () => {
  it('saves a bookmark and jumps the player to it, again on a second tap', () => {
    render(<Panel user="user_a" />)
    add('12:34', 'Tailwind goes up')
    expect(screen.getByText('Tailwind goes up')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Play from 12:34' }))
    const first = player()
    expect(first.src).toBe(`https://www.youtube-nocookie.com/embed/${ID}?start=754&autoplay=1`)
    fireEvent.click(screen.getByRole('button', { name: 'Play from 12:34' }))
    expect(player()).not.toBe(first)
    expect(screen.getByRole('link', { name: 'Open on YouTube at 12:34' })).toHaveAttribute('href', `https://youtu.be/${ID}?t=754s`)
    fireEvent.click(screen.getByRole('button', { name: 'Remove the bookmark at 12:34' }))
    expect(screen.queryByText('Tailwind goes up')).toBeNull()
  })

  it('refuses a time it cannot read and keeps the note', () => {
    render(<Panel user="user_a" />)
    add('soon', 'Tera Steel')
    expect(screen.getByRole('alert')).toHaveTextContent('MM:SS')
    expect(screen.getByLabelText('Note')).toHaveValue('Tera Steel')
    expect(document.querySelector('[data-vod-mark]')).toBeNull()
  })

  it('renders a hostile note as text', () => {
    render(<Panel user="user_a" />)
    add('0:05', '<img src=x onerror=alert(1)>')
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeVisible()
    expect(document.querySelector('img')).toBeNull()
  })

  it('resets on an account switch in place, and gives each account its own back', () => {
    const { rerender } = render(<Panel user="user_a" />)
    add('1:00', 'Scarf Garchomp')
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'half typed' } })
    rerender(<Panel user="user_b" />)
    expect(screen.queryByText('Scarf Garchomp')).toBeNull()
    expect(screen.getByLabelText('Note')).toHaveValue('')
    rerender(<Panel user={null} />)
    expect(screen.queryByText('My bookmarks')).toBeNull()
    rerender(<Panel user="user_a" />)
    expect(screen.getByText('Scarf Garchomp')).toBeVisible()
    expect(localStorage.getItem('prep:L1:user_b:vod:m1') ?? '').not.toContain('Scarf')
  })
})

describe('past games', () => {
  const game = { matchId: 'm1', weekNumber: 1, gameNumber: 1, won: true, source: 'brought', mons: [], leads: [], tera: {}, stats: {}, vodUrls: [video.url] } as unknown as ScoutGame
  const week = { matchId: 'm1', weekNumber: 1, opponentTeamId: 'x', result: 'won', score: null, games: [game], otherVods: [] } as unknown as ScoutWeek
  const history = (storeKey: string | null, vodUrls: string | string[] = video.url, playedIn = 'L1') =>
    <ScoutHistory weeks={[{ ...week, leagueId: playedIn, games: [{ ...game, vodUrls: [vodUrls].flat() }] }]} storeKey={storeKey} leagueId="L1" teamName={() => 'Kanto'} monOf={k => ({ name: k, pokemonId: null })} notes={{}} />

  it('shows a bookmark saved on the match report, and plays it there', () => {
    const report = render(<Panel user="user_a" />)
    add('2:05', 'Trick Room')
    report.unmount()
    render(history('prep:L1:user_a'))
    const games = within(document.querySelector<HTMLElement>('[data-scout-week="1"]')!)
    expect(games.getByText('Trick Room')).toBeVisible()
    expect(document.querySelector('iframe')).toBeNull()
    fireEvent.click(games.getByRole('button', { name: 'Play from 2:05' }))
    expect(player().src).toContain('?start=125&autoplay=1')
  })

  it('shows one account the same bookmark from both leagues, both ways, and nobody else', () => {
    const report = render(<Panel user="user_a" league="L2" />)
    add('2:05', 'Trick Room')
    report.unmount()
    // Prepping in L1, reading the match they played in L2.
    const past = render(history('prep:L1:user_a', video.url, 'L2'))
    expect(screen.getByText('Trick Room')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Week 1 match' })).toHaveAttribute('href', '/league/L2/matchup/m1')
    add('3:00', 'Added while prepping')
    past.unmount()
    const again = render(<Panel user="user_a" league="L2" />)
    expect(screen.getByText('Added while prepping')).toBeVisible()
    again.unmount()
    const other = render(history('prep:L1:user_b', video.url, 'L2'))
    expect(screen.queryByText('Trick Room')).toBeNull()
    other.unmount()
    render(history('prep:L1:guest', video.url, 'L2'))
    expect(screen.queryByText('My bookmarks')).toBeNull()
  })

  it('shows a player per recording of one game, each with its own bookmarks', () => {
    const report = render(<Panel user="user_a" />)
    add('2:05', 'Trick Room')
    report.unmount()
    const both = ['https://youtu.be/aaaaaaaaaaa', video.url]
    const mine = render(history('prep:L1:user_a', both))
    const players = [...document.querySelectorAll<HTMLElement>('[data-vod]')]
    expect(players.map(p => p.dataset.vod)).toEqual(['aaaaaaaaaaa', ID])
    expect(within(players[0]).queryByText('Trick Room')).toBeNull()
    expect(within(players[1]).getByText('Trick Room')).toBeVisible()
    expect(screen.getByText('Recording 2 of 2')).toBeVisible()
    mine.unmount()
    render(history('prep:L1:user_b', both))
    expect(document.querySelectorAll('[data-vod]')).toHaveLength(2)
    expect(screen.queryByText('Trick Room')).toBeNull()
  })

  it('never embeds a link that is not a YouTube video', () => {
    render(history('prep:L1:user_a', 'https://evil.example/embed/mfPbV4Ox1bc'))
    expect(document.querySelector('[data-vod]')).toBeNull()
    expect(screen.getByRole('link', { name: /^Video/ })).toHaveAttribute('href', 'https://evil.example/embed/mfPbV4Ox1bc')
  })
})

describe('readVodBook', () => {
  it('drops bad ids and times, flattens notes, sorts and bounds', () => {
    const book = readVodBook({ videos: {
      [ID]: [{ at: 90, note: ' a\n\u202Eb ' }, { at: 5, note: 'x'.repeat(200) }, { at: 5.5, note: '' }, { at: -1, note: '' }, { at: '9', note: '' }, null, { at: 90, note: 'a b' }],
      '<script>': [{ at: 1, note: '' }], '../../evil!': [{ at: 1, note: '' }],
    } })
    expect(Object.keys(book.videos)).toEqual([ID])
    expect(book.videos[ID]).toEqual([{ at: 5, note: 'x'.repeat(140) }, { at: 90, note: 'a b' }])
    for (const junk of [null, 'x', [], { videos: [] }]) expect(readVodBook(junk).videos).toEqual({})
  })
  it('removes one mark and says when a video is full', () => {
    let book = EMPTY_VODS
    for (let at = 0; at < 50; at++) book = addMark(book, ID, { at, note: '' })
    expect(vodFull(book, ID)).toContain('50 bookmarks')
    expect(vodFull(removeMark(book, ID, { at: 3, note: '' }), ID)).toBeNull()
  })
})
