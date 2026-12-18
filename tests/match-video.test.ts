import { expect, it } from 'vitest'
import { matchVideo } from '@/lib/match-video'
it('accepts YouTube watch and short URLs only and strips tracking', () => {
  expect(matchVideo('https://www.youtube.com/watch?v=AAb0ya6c7v8&feature=share')).toBe('https://youtu.be/AAb0ya6c7v8')
  expect(matchVideo('https://youtu.be/mfPbV4Ox1bc')).toBe('https://youtu.be/mfPbV4Ox1bc')
  expect(matchVideo('https://youtu.be.example.org/mfPbV4Ox1bc')).toBeNull()
  expect(matchVideo('javascript:alert(1)')).toBeNull()
})
