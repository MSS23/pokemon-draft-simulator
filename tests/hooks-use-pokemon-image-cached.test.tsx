import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { usePokemonImage } from '@/hooks/usePokemonImage'

afterEach(cleanup)

/** A cached sprite: the browser reports it loaded as soon as the img is on the page, before effects run. */
const loadAtOnce = (img: HTMLImageElement | null) => { img?.dispatchEvent(new Event('load')) }

function Sprite({ id, name }: { id: string; name: string }) {
  const { imageUrl, isLoading, handleImageLoad } = usePokemonImage({ pokemonId: id, pokemonName: name })
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={id} ref={loadAtOnce} src={imageUrl} alt={name} data-hidden={isLoading} onLoad={handleImageLoad} />
}

it('shows a sprite that was already cached when its card appeared', () => {
  render(<Sprite id="6" name="Charizard" />)
  expect(screen.getByAltText('Charizard')).toHaveAttribute('data-hidden', 'false')
})

it('shows a cached sprite when a card is reused for another Pokemon', () => {
  const { rerender } = render(<Sprite id="6" name="Charizard" />)
  rerender(<Sprite id="445" name="Garchomp" />)
  expect(screen.getByAltText('Garchomp')).toHaveAttribute('data-hidden', 'false')
})
