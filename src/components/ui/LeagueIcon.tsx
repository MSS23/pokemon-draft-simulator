'use client'

import { useState, type ComponentProps } from 'react'
import { PokemonSprite } from './pokemon-sprite'
import icons from './league-icons.json'

// Season 5 Image Links, columns A/B and the column G URL template.
export function LeagueIcon(props: ComponentProps<typeof PokemonSprite>) {
  const [failed, setFailed] = useState('')
  const key = props.pokemonName.replace(/^Mega (.+?)( [XYZ])?$/i, '$1-Mega$2').toLowerCase().replace(/[^a-z0-9]/g, '')
    .replace(/female$/, 'f').replace(/male$/, 'm')
  const id = Object.hasOwn(icons, key) ? icons[key as keyof typeof icons] : undefined
  if (!id || failed === id) return <PokemonSprite {...props} />
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={props.className} alt={props.pokemonName} loading="lazy"
    src={'https://www.serebii.net/pokedex-sv/icon/' + id + '.png'}
    referrerPolicy="no-referrer" onError={() => setFailed(id)} />
}
