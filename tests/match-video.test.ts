import { describe, expect, it } from 'vitest'
import { embedUrl, formatTimestamp, matchVideo, parseClock, parseTimestamp, parseYouTubeUrl, thumbnailUrl, watchUrl } from '@/lib/match-video'

it('accepts YouTube watch and short URLs only and strips tracking', () => {
  expect(matchVideo('https://www.youtube.com/watch?v=AAb0ya6c7v8&feature=share')).toBe('https://youtu.be/AAb0ya6c7v8')
  expect(matchVideo('https://youtu.be/mfPbV4Ox1bc')).toBe('https://youtu.be/mfPbV4Ox1bc')
  expect(matchVideo('https://youtu.be.example.org/mfPbV4Ox1bc')).toBeNull()
  expect(matchVideo('javascript:alert(1)')).toBeNull()
})

describe('parseYouTubeUrl', () => {
  it.each([
    ['https://www.youtube.com/watch?v=AAb0ya6c7v8', 'AAb0ya6c7v8', undefined],
    ['youtube.com/watch?v=AAb0ya6c7v8&t=90', 'AAb0ya6c7v8', 90],
    ['https://m.youtube.com/watch?v=AAb0ya6c7v8&t=1m30s', 'AAb0ya6c7v8', 90],
    ['https://youtu.be/mfPbV4Ox1bc?t=1122', 'mfPbV4Ox1bc', 1122],
    ['https://youtu.be/mfPbV4Ox1bc?si=abc&t=18m42s', 'mfPbV4Ox1bc', 1122],
    ['https://www.youtube.com/shorts/mfPbV4Ox1bc', 'mfPbV4Ox1bc', undefined],
    ['https://www.youtube.com/live/mfPbV4Ox1bc?start=600', 'mfPbV4Ox1bc', 600],
    ['https://www.youtube.com/embed/mfPbV4Ox1bc?start=45', 'mfPbV4Ox1bc', 45],
    ['https://www.youtube.com/watch?v=mfPbV4Ox1bc#t=2m', 'mfPbV4Ox1bc', 120],
  ])('reads %s', (url, videoId, startSeconds) => {
    const v = parseYouTubeUrl(url)
    expect(v?.videoId).toBe(videoId)
    expect(v?.startSeconds).toBe(startSeconds)
    expect(v?.url).toBe(`https://youtu.be/${videoId}${startSeconds ? `?t=${startSeconds}s` : ''}`)
  })

  it.each([
    'https://evil.com/watch?v=mfPbV4Ox1bc',
    'https://youtube.com.evil.com/watch?v=mfPbV4Ox1bc',
    'https://user@youtube.com/watch?v=mfPbV4Ox1bc',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/channel/UC123',
    'ftp://youtu.be/mfPbV4Ox1bc',
    '',
  ])('rejects %s', (url) => {
    expect(parseYouTubeUrl(url)).toBeNull()
  })

  it('parses timestamps and builds nocookie embeds', () => {
    expect(parseTimestamp('90')).toBe(90)
    expect(parseTimestamp('1m30s')).toBe(90)
    expect(parseTimestamp('1h2m3s')).toBe(3723)
    expect(parseTimestamp('18:42')).toBe(1122)
    expect(parseTimestamp('1:02:03')).toBe(3723)
    expect(parseTimestamp('soon')).toBeNull()
    expect(embedUrl('mfPbV4Ox1bc', 90)).toBe('https://www.youtube-nocookie.com/embed/mfPbV4Ox1bc?start=90')
    expect(embedUrl('mfPbV4Ox1bc')).toBe('https://www.youtube-nocookie.com/embed/mfPbV4Ox1bc')
    expect(thumbnailUrl('mfPbV4Ox1bc')).toBe('https://i.ytimg.com/vi/mfPbV4Ox1bc/hqdefault.jpg')
    expect(formatTimestamp(1122)).toBe('18:42')
    expect(formatTimestamp(3723)).toBe('1:02:03')
  })
})

describe('bookmark times and links', () => {
  it('reads MM:SS and H:MM:SS only, inside a real video length', () => {
    expect(['0:00', '12:34', ' 75:30 ', '1:02:03', '12:00:00'].map(parseClock)).toEqual([0, 754, 4530, 3723, 43200])
    expect(['12', '1m30s', '1:75', '1:60:00', '12:00:01', '99:00:00', '-1:30', '1:2', '1:30x', ''].map(parseClock)).toEqual(Array(10).fill(null))
    expect(parseTimestamp('999999999')).toBeNull()
  })

  it('builds the jump embed and the timed external link', () => {
    expect(embedUrl('mfPbV4Ox1bc', 754, true)).toBe('https://www.youtube-nocookie.com/embed/mfPbV4Ox1bc?start=754&autoplay=1')
    expect(embedUrl('mfPbV4Ox1bc', 0, true)).toBe('https://www.youtube-nocookie.com/embed/mfPbV4Ox1bc?start=0&autoplay=1')
    expect(watchUrl('mfPbV4Ox1bc', 754)).toBe('https://youtu.be/mfPbV4Ox1bc?t=754s')
    expect(parseYouTubeUrl(watchUrl('mfPbV4Ox1bc', 754))?.startSeconds).toBe(754)
  })

  it.each(['short', 'mfPbV4Ox1bcX', 'mfPbV4Ox1b"', '../../../ev', 'javascript:', ''])('refuses the id %s', id => {
    expect(() => embedUrl(id, 1)).toThrow()
    expect(() => watchUrl(id, 1)).toThrow()
  })

  it.each([-5, 1.5, NaN, Infinity, 43201])('drops the unusable start %s', at => {
    expect(embedUrl('mfPbV4Ox1bc', at, true)).toContain('?start=0&autoplay=1')
    expect(watchUrl('mfPbV4Ox1bc', at)).toBe('https://youtu.be/mfPbV4Ox1bc')
  })
})
