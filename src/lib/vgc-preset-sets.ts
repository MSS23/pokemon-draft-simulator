/**
 * Playable sets for the /vgc-draft export (pure, runs in the browser).
 *
 * Three sources, in order: a curated preset for the format's stat system, else a set built from the
 * species' own movepool, base stats and abilities. The same species always gives the same set; only
 * the held item can change, because VGC allows each item once per team.
 *
 * Champions presets follow Regulation M-D tournament lists (Limitless, December 2026). A species is
 * drafted once for all its forms, so Mega Evolution is a held stone on the base species.
 */
import { isMegaStone } from '@/lib/mock-draft/bot-strategy'
import type { MockPokemon } from '@/lib/mock-draft/engine'
import type { StatKey } from '@/lib/matchup-calc'
import { teamToPokePaste, type PokemonSet } from '@/lib/pokepaste-parser'
import { getPrepRules, type PrepRules } from '@/lib/prep/format-rules'
import { toId } from '@/lib/prep/ids'
import { abilityName } from '@/lib/prep/stats'
import type { PrepData, PrepMove } from '@/lib/prep/types'
import { ATTACK_TYPES } from '@/lib/prep/type-matchups'
import { formatPokemonName } from '@/utils/pokemon'
import { getTypeEffectiveness, type PokemonTypeName } from '@/utils/type-effectiveness'

export interface Preset {
  /**
   * First choice first; the rest are used when a teammate already holds it. Each must suit `moves`:
   * no Assault Vest or Choice item beside a status move.
   */
  items: string[]
  ability: string
  nature: string
  /** HP / Atk / Def / SpA / SpD / Spe, in the format's unit (Stat Points or EVs). */
  spread: readonly [number, number, number, number, number, number]
  moves: [string, string, string, string]
  /** Formats with Tera only. */
  tera?: string
  /** Showdown species when the legal form is not the one the pool is named after. */
  species?: string
}

type Moves = Preset['moves']
const p = (items: string, ability: string, nature: string, spread: Preset['spread'], moves: string, tera?: string): Preset =>
  ({ items: items.split(', '), ability, nature, spread, moves: moves.split(', ') as Moves, ...(tera && { tera }) })

// Common Stat Point spreads: 66 in total, 32 at most per stat.
const FAST_ATK = [2, 32, 0, 0, 0, 32] as const
const FAST_SPA = [2, 0, 0, 32, 0, 32] as const
const BULKY_ATK = [32, 32, 0, 0, 2, 0] as const
const BULKY_SPA = [32, 0, 0, 32, 2, 0] as const
const BULK = [32, 0, 17, 0, 17, 0] as const

/** Keyed by the catalogue name. Every ability, item and move is checked against the app's data in tests/vgc-preset-sets.test.ts. */
export const CHAMPIONS_PRESETS: Record<string, Preset> = {
  rillaboom: p('Assault Vest, Miracle Seed, Sitrus Berry', 'Grassy Surge', 'Adamant', BULKY_ATK, 'Fake Out, Wood Hammer, Grassy Glide, High Horsepower'),
  sneasler: p('White Herb, Focus Sash, Grassy Seed', 'Unburden', 'Adamant', FAST_ATK, 'Close Combat, Dire Claw, Fake Out, Protect'),
  'basculegion-male': p('Choice Scarf, Mystic Water, Focus Sash', 'Adaptability', 'Jolly', FAST_ATK, 'Last Respects, Wave Crash, Aqua Jet, Flip Turn'),
  incineroar: p('Sitrus Berry, Chople Berry, Charcoal', 'Intimidate', 'Careful', [32, 0, 14, 0, 20, 0], 'Fake Out, Flare Blitz, Parting Shot, Throat Chop'),
  kingambit: p('Life Orb, Black Glasses, Chople Berry', 'Defiant', 'Adamant', BULKY_ATK, 'Kowtow Cleave, Sucker Punch, Iron Head, Protect'),
  primarina: p('Leftovers, Sitrus Berry, Mystic Water', 'Liquid Voice', 'Modest', BULKY_SPA, 'Hyper Voice, Moonblast, Haze, Protect'),
  raichu: p('Raichunite Y, Focus Sash, Light Ball', 'Lightning Rod', 'Timid', FAST_SPA, 'Fake Out, Zap Cannon, Focus Blast, Protect'),
  heatran: p('Leftovers, Shuca Berry, Charcoal', 'Flash Fire', 'Modest', BULKY_SPA, 'Heat Wave, Earth Power, Flash Cannon, Protect'),
  whimsicott: p('Focus Sash, Mental Herb, Fairy Feather', 'Prankster', 'Timid', FAST_SPA, 'Moonblast, Tailwind, Encore, Protect'),
  charizard: p('Charizardite Y, Charcoal, Focus Sash', 'Blaze', 'Modest', FAST_SPA, 'Heat Wave, Solar Beam, Weather Ball, Protect'),
  salamence: p('Salamencite, Sharp Beak, Yache Berry', 'Intimidate', 'Timid', FAST_SPA, 'Hyper Voice, Draco Meteor, Tailwind, Protect'),
  floette: { ...p('Floettite, Fairy Feather, Focus Sash', 'Flower Veil', 'Modest', FAST_SPA, 'Light of Ruin, Moonblast, Dazzling Gleam, Protect'), species: 'Floette-Eternal' },
  regidrago: p('Life Orb, Dragon Fang, Focus Sash', "Dragon's Maw", 'Modest', FAST_SPA, 'Dragon Energy, Draco Meteor, Earth Power, Protect'),
  farigiraf: p('Sitrus Berry, Colbur Berry, Mental Herb', 'Armor Tail', 'Bold', BULK, 'Trick Room, Psychic, Helping Hand, Protect'),
  'indeedee-male': p('Focus Sash, Twisted Spoon, Colbur Berry', 'Psychic Surge', 'Timid', FAST_SPA, 'Expanding Force, Dazzling Gleam, Trick Room, Protect'),
  staraptor: p('Staraptite, Focus Sash, Sharp Beak', 'Intimidate', 'Jolly', FAST_ATK, 'Brave Bird, Close Combat, Tailwind, Protect'),
  froslass: p('Froslassite, Focus Sash, Never-Melt Ice', 'Cursed Body', 'Timid', FAST_SPA, 'Blizzard, Shadow Ball, Icy Wind, Protect'),
  gholdengo: p('Metal Coat, Leftovers, Colbur Berry', 'Good as Gold', 'Timid', FAST_SPA, 'Make It Rain, Shadow Ball, Nasty Plot, Protect'),
  regieleki: p('Focus Sash, Magnet, Shuca Berry', 'Transistor', 'Timid', FAST_SPA, 'Thunderbolt, Electroweb, Volt Switch, Protect'),
  garchomp: p('Life Orb, Soft Sand, Yache Berry', 'Rough Skin', 'Jolly', FAST_ATK, 'Dragon Claw, Stomping Tantrum, Rock Slide, Protect'),
  sinistcha: p('Sitrus Berry, Leftovers, Colbur Berry', 'Hospitality', 'Bold', BULK, 'Matcha Gotcha, Rage Powder, Trick Room, Protect'),
  tyranitar: p('Tyranitarite, Black Glasses, Chople Berry', 'Sand Stream', 'Adamant', BULKY_ATK, 'Rock Slide, Knock Off, Low Kick, Protect'),
  excadrill: p('Soft Sand, Focus Sash, Metal Coat', 'Sand Rush', 'Adamant', FAST_ATK, 'High Horsepower, Iron Head, Rock Slide, Protect'),
  archaludon: p('Leftovers, Magnet, Chople Berry', 'Stamina', 'Modest', BULKY_SPA, 'Electro Shot, Flash Cannon, Dragon Pulse, Protect'),
  pelipper: p('Sitrus Berry, Wacan Berry, Mystic Water', 'Drizzle', 'Modest', BULKY_SPA, 'Weather Ball, Hurricane, Tailwind, Wide Guard'),
  dragapult: p('Focus Sash, Spell Tag, Colbur Berry', 'Clear Body', 'Jolly', FAST_ATK, 'Dragon Darts, Phantom Force, Will-O-Wisp, Protect'),
  metagross: p('Metagrossite, Metal Coat, Colbur Berry', 'Clear Body', 'Jolly', FAST_ATK, 'Iron Head, Psychic Fangs, Stomping Tantrum, Protect'),
  volcarona: p('Leftovers, Charcoal, Focus Sash', 'Flame Body', 'Timid', FAST_SPA, 'Heat Wave, Giga Drain, Quiver Dance, Protect'),
  gengar: p('Gengarite, Focus Sash, Spell Tag', 'Cursed Body', 'Timid', FAST_SPA, 'Shadow Ball, Sludge Bomb, Icy Wind, Protect'),
  milotic: p('Leftovers, Sitrus Berry, Mystic Water', 'Competitive', 'Calm', BULK, 'Muddy Water, Icy Wind, Recover, Protect'),
  golisopod: p('Golisopite, Mystic Water, Sitrus Berry', 'Emergency Exit', 'Adamant', BULKY_ATK, 'Liquidation, First Impression, Aqua Jet, Protect'),
  grimmsnarl: p('Light Clay, Sitrus Berry, Roseli Berry', 'Prankster', 'Impish', BULK, 'Spirit Break, Parting Shot, Reflect, Light Screen'),
  gardevoir: p('Gardevoirite, Fairy Feather, Colbur Berry', 'Trace', 'Modest', BULKY_SPA, 'Hyper Voice, Psychic, Trick Room, Protect'),
  camerupt: p('Cameruptite, Charcoal, Passho Berry', 'Solid Rock', 'Quiet', BULKY_SPA, 'Heat Wave, Earth Power, Eruption, Protect'),
  'tatsugiri-curly': p('Tatsugirinite, Dragon Fang, Focus Sash', 'Commander', 'Modest', FAST_SPA, 'Draco Meteor, Muddy Water, Icy Wind, Protect'),
  sylveon: p('Fairy Feather, Leftovers, Sitrus Berry', 'Pixilate', 'Modest', BULKY_SPA, 'Hyper Voice, Quick Attack, Calm Mind, Protect'),
  glimmora: p('Focus Sash, Glimmoranite, Black Sludge', 'Toxic Debris', 'Timid', FAST_SPA, 'Power Gem, Sludge Bomb, Earth Power, Spiky Shield'),
  dondozo: p('Leftovers, Sitrus Berry, Mystic Water', 'Unaware', 'Adamant', BULKY_ATK, 'Wave Crash, Order Up, Body Press, Protect'),
  venusaur: p('Focus Sash, Venusaurite, Black Sludge', 'Chlorophyll', 'Modest', FAST_SPA, 'Sleep Powder, Sludge Bomb, Leaf Storm, Protect'),
  delphox: p('Delphoxite, Focus Sash, Charcoal', 'Blaze', 'Timid', FAST_SPA, 'Heat Wave, Psychic, Encore, Protect'),
  scovillain: p('Scovillainite, Focus Sash, Charcoal', 'Chlorophyll', 'Timid', FAST_SPA, 'Overheat, Energy Ball, Rage Powder, Protect'),
  armarouge: p('Charcoal, Colbur Berry, Focus Sash', 'Flash Fire', 'Quiet', BULKY_SPA, 'Armor Cannon, Expanding Force, Trick Room, Protect'),
  talonflame: p('Sharp Beak, Focus Sash, Charcoal', 'Gale Wings', 'Jolly', FAST_ATK, 'Brave Bird, Flare Blitz, Tailwind, Protect'),
  annihilape: p('Leftovers, Sitrus Berry, Spell Tag', 'Defiant', 'Adamant', BULKY_ATK, 'Rage Fist, Drain Punch, Bulk Up, Protect'),
  latias: p('Latiasite, Dragon Fang, Colbur Berry', 'Levitate', 'Timid', FAST_SPA, 'Draco Meteor, Psychic, Tailwind, Protect'),
  latios: p('Latiosite, Dragon Fang, Colbur Berry', 'Levitate', 'Timid', FAST_SPA, 'Draco Meteor, Psychic, Aura Sphere, Protect'),
  dragonite: p('Dragoninite, Lum Berry, Yache Berry', 'Multiscale', 'Adamant', BULKY_ATK, 'Extreme Speed, Dragon Claw, Stomping Tantrum, Protect'),
  swampert: p('Swampertite, Mystic Water, Rindo Berry', 'Torrent', 'Adamant', FAST_ATK, 'Wave Crash, High Horsepower, Ice Punch, Protect'),
  torkoal: p('Charcoal, Sitrus Berry, Passho Berry', 'Drought', 'Quiet', BULKY_SPA, 'Eruption, Heat Wave, Earth Power, Protect'),
  hatterene: p('Fairy Feather, Colbur Berry, Sitrus Berry', 'Magic Bounce', 'Quiet', BULKY_SPA, 'Dazzling Gleam, Psychic, Trick Room, Protect'),
  'maushold-family-of-four': p('Focus Sash, Sitrus Berry, Chople Berry', 'Friend Guard', 'Jolly', FAST_ATK, 'Super Fang, Follow Me, Feint, Protect'),
  politoed: p('Sitrus Berry, Mystic Water, Leftovers', 'Drizzle', 'Calm', BULK, 'Weather Ball, Icy Wind, Helping Hand, Protect'),
  ninetales: p('Charcoal, Focus Sash, Heat Rock', 'Drought', 'Timid', FAST_SPA, 'Heat Wave, Solar Beam, Encore, Protect'),
  hydreigon: p('Dragon Fang, Roseli Berry, Focus Sash', 'Levitate', 'Timid', FAST_SPA, 'Draco Meteor, Dark Pulse, Tailwind, Protect'),
  meowscarada: p('Focus Sash, Miracle Seed, Black Glasses', 'Protean', 'Jolly', FAST_ATK, 'Flower Trick, Knock Off, Triple Axel, Protect'),
  ceruledge: p('Focus Sash, Charcoal, Spell Tag', 'Flash Fire', 'Adamant', FAST_ATK, 'Bitter Blade, Shadow Sneak, Swords Dance, Protect'),
  tinkaton: p('Sitrus Berry, Leftovers, Metal Coat', 'Mold Breaker', 'Jolly', FAST_ATK, 'Gigaton Hammer, Fake Out, Play Rough, Protect'),
  gyarados: p('Gyaradosite, Mystic Water, Wacan Berry', 'Intimidate', 'Adamant', FAST_ATK, 'Waterfall, Crunch, Dragon Dance, Protect'),
  scizor: p('Scizorite, Metal Coat, Occa Berry', 'Technician', 'Adamant', BULKY_ATK, 'Bullet Punch, Bug Bite, Swords Dance, Protect'),
  mamoswine: p('Focus Sash, Soft Sand, Never-Melt Ice', 'Oblivious', 'Adamant', FAST_ATK, 'Icicle Crash, High Horsepower, Ice Shard, Protect'),
  'aegislash-shield': p('Spell Tag, Leftovers, Colbur Berry', 'Stance Change', 'Quiet', BULKY_SPA, "Shadow Ball, Flash Cannon, Wide Guard, King's Shield"),
}

/** Regulations A to I (Generation 9 VGC): EVs, 508 used, Tera allowed. */
const EV_FAST_ATK = [4, 252, 0, 0, 0, 252] as const
const EV_FAST_SPA = [4, 0, 0, 252, 0, 252] as const
const EV_BULKY_ATK = [252, 252, 0, 0, 4, 0] as const
const EV_BULKY_SPA = [252, 0, 0, 252, 4, 0] as const
const EV_BULK = [252, 0, 156, 0, 100, 0] as const

export const GEN9_PRESETS: Record<string, Preset> = {
  incineroar: p('Safety Goggles, Sitrus Berry, Rocky Helmet', 'Intimidate', 'Careful', [252, 4, 100, 0, 148, 4], 'Fake Out, Flare Blitz, Knock Off, Parting Shot', 'Ghost'),
  rillaboom: p('Assault Vest, Miracle Seed, Sitrus Berry', 'Grassy Surge', 'Adamant', [252, 116, 4, 0, 60, 76], 'Fake Out, Wood Hammer, Grassy Glide, High Horsepower', 'Fire'),
  'flutter-mane': p('Booster Energy, Focus Sash, Fairy Feather', 'Protosynthesis', 'Timid', EV_FAST_SPA, 'Moonblast, Shadow Ball, Icy Wind, Protect', 'Fairy'),
  'iron-hands': p('Assault Vest, Sitrus Berry, Booster Energy', 'Quark Drive', 'Adamant', [4, 252, 12, 0, 236, 4], 'Fake Out, Drain Punch, Wild Charge, Heavy Slam', 'Water'),
  'raging-bolt': p('Booster Energy, Leftovers, Magnet', 'Protosynthesis', 'Modest', EV_BULKY_SPA, 'Thunderclap, Draco Meteor, Thunderbolt, Protect', 'Fairy'),
  'iron-bundle': p('Focus Sash, Booster Energy, Never-Melt Ice', 'Quark Drive', 'Timid', EV_FAST_SPA, 'Freeze-Dry, Hydro Pump, Icy Wind, Protect', 'Ghost'),
  'iron-valiant': p('Focus Sash, Booster Energy, Fairy Feather', 'Quark Drive', 'Timid', EV_FAST_SPA, 'Moonblast, Close Combat, Encore, Protect', 'Ghost'),
  'iron-crown': p('Assault Vest, Booster Energy, Metal Coat', 'Quark Drive', 'Modest', EV_BULKY_SPA, 'Tachyon Cutter, Expanding Force, Focus Blast, Volt Switch', 'Water'),
  'iron-boulder': p('Booster Energy, Focus Sash, Hard Stone', 'Quark Drive', 'Jolly', EV_FAST_ATK, 'Mighty Cleave, Zen Headbutt, Close Combat, Protect', 'Rock'),
  'gouging-fire': p('Booster Energy, Sitrus Berry, Charcoal', 'Protosynthesis', 'Jolly', EV_FAST_ATK, 'Heat Crash, Breaking Swipe, Burning Bulwark, Howl', 'Fairy'),
  'walking-wake': p('Choice Specs, Assault Vest, Mystic Water', 'Protosynthesis', 'Timid', EV_FAST_SPA, 'Hydro Steam, Draco Meteor, Flamethrower, Dragon Pulse', 'Water'),
  'roaring-moon': p('Booster Energy, Focus Sash, Black Glasses', 'Protosynthesis', 'Jolly', EV_FAST_ATK, 'Knock Off, Acrobatics, Tailwind, Protect', 'Flying'),
  'landorus-incarnate': p('Life Orb, Focus Sash, Soft Sand', 'Sheer Force', 'Timid', EV_FAST_SPA, 'Earth Power, Sludge Bomb, Substitute, Protect', 'Poison'),
  'tornadus-incarnate': p('Covert Cloak, Focus Sash, Mental Herb', 'Prankster', 'Timid', EV_FAST_SPA, 'Bleakwind Storm, Tailwind, Taunt, Protect', 'Ghost'),
  'urshifu-single-strike': p('Focus Sash, Black Glasses, Life Orb', 'Unseen Fist', 'Jolly', EV_FAST_ATK, 'Wicked Blow, Close Combat, Sucker Punch, Detect', 'Dark'),
  ogerpon: p('Miracle Seed, Focus Sash, Sitrus Berry', 'Defiant', 'Jolly', EV_FAST_ATK, 'Ivy Cudgel, Horn Leech, Follow Me, Spiky Shield', 'Grass'),
  'chien-pao': p('Focus Sash, Life Orb, Never-Melt Ice', 'Sword of Ruin', 'Jolly', EV_FAST_ATK, 'Icicle Crash, Sucker Punch, Sacred Sword, Protect', 'Ghost'),
  'chi-yu': p('Choice Specs, Safety Goggles, Charcoal', 'Beads of Ruin', 'Modest', EV_FAST_SPA, 'Heat Wave, Dark Pulse, Overheat, Snarl', 'Ghost'),
  'ting-lu': p('Assault Vest, Sitrus Berry, Leftovers', 'Vessel of Ruin', 'Adamant', EV_BULKY_ATK, 'Stomping Tantrum, Throat Chop, Rock Slide, Heavy Slam', 'Poison'),
  gholdengo: p('Life Orb, Leftovers, Metal Coat', 'Good as Gold', 'Modest', EV_BULKY_SPA, 'Make It Rain, Shadow Ball, Nasty Plot, Protect', 'Water'),
  farigiraf: p('Electric Seed, Sitrus Berry, Safety Goggles', 'Armor Tail', 'Bold', EV_BULK, 'Trick Room, Psychic, Helping Hand, Protect', 'Water'),
  amoonguss: p('Rocky Helmet, Sitrus Berry, Mental Herb', 'Regenerator', 'Relaxed', EV_BULK, 'Spore, Rage Powder, Pollen Puff, Protect', 'Water'),
  dragonite: p('Choice Band, Loaded Dice, Sharp Beak', 'Inner Focus', 'Adamant', EV_BULKY_ATK, 'Extreme Speed, Stomping Tantrum, Ice Spinner, Iron Head', 'Normal'),
  kingambit: p('Black Glasses, Life Orb, Leftovers', 'Defiant', 'Adamant', EV_BULKY_ATK, 'Kowtow Cleave, Sucker Punch, Iron Head, Protect', 'Dark'),
  whimsicott: p('Covert Cloak, Focus Sash, Mental Herb', 'Prankster', 'Timid', EV_FAST_SPA, 'Moonblast, Tailwind, Encore, Protect', 'Ghost'),
  dondozo: p('Leftovers, Sitrus Berry, Rocky Helmet', 'Unaware', 'Adamant', EV_BULKY_ATK, 'Wave Crash, Order Up, Earthquake, Protect', 'Grass'),
  'tatsugiri-curly': p('Focus Sash, Dragon Fang, Life Orb', 'Commander', 'Modest', EV_FAST_SPA, 'Draco Meteor, Muddy Water, Icy Wind, Protect', 'Steel'),
  garchomp: p('Life Orb, Clear Amulet, Soft Sand', 'Rough Skin', 'Jolly', EV_FAST_ATK, 'Dragon Claw, Stomping Tantrum, Rock Slide, Protect', 'Steel'),
  tyranitar: p('Assault Vest, Black Glasses, Leftovers', 'Sand Stream', 'Adamant', EV_BULKY_ATK, 'Rock Slide, Knock Off, Low Kick, Ice Punch', 'Flying'),
  excadrill: p('Clear Amulet, Focus Sash, Soft Sand', 'Sand Rush', 'Adamant', EV_FAST_ATK, 'High Horsepower, Iron Head, Rock Slide, Protect', 'Ghost'),
  pelipper: p('Focus Sash, Sitrus Berry, Covert Cloak', 'Drizzle', 'Modest', EV_BULKY_SPA, 'Weather Ball, Hurricane, Tailwind, Protect', 'Ghost'),
  archaludon: p('Assault Vest, Leftovers, Power Herb', 'Stamina', 'Modest', EV_BULKY_SPA, 'Electro Shot, Flash Cannon, Draco Meteor, Body Press', 'Grass'),
  primarina: p('Throat Spray, Leftovers, Mystic Water', 'Liquid Voice', 'Modest', EV_BULKY_SPA, 'Hyper Voice, Moonblast, Haze, Protect', 'Poison'),
  annihilape: p('Leftovers, Safety Goggles, Sitrus Berry', 'Defiant', 'Adamant', EV_BULKY_ATK, 'Rage Fist, Drain Punch, Bulk Up, Protect', 'Fire'),
  sneasler: p('Psychic Seed, Focus Sash, Grassy Seed', 'Unburden', 'Adamant', EV_FAST_ATK, 'Close Combat, Dire Claw, Fake Out, Protect', 'Stellar'),
  'basculegion-male': p('Choice Scarf, Choice Band, Mystic Water', 'Adaptability', 'Jolly', EV_FAST_ATK, 'Last Respects, Wave Crash, Aqua Jet, Flip Turn', 'Ghost'),
  'maushold-family-of-four': p('Safety Goggles, Focus Sash, Rocky Helmet', 'Friend Guard', 'Jolly', EV_FAST_ATK, 'Super Fang, Follow Me, Taunt, Protect', 'Ghost'),
  'indeedee-male': p('Focus Sash, Psychic Seed, Twisted Spoon', 'Psychic Surge', 'Timid', EV_FAST_SPA, 'Expanding Force, Dazzling Gleam, Trick Room, Protect', 'Psychic'),
  porygon2: p('Eviolite, Sitrus Berry, Leftovers', 'Download', 'Quiet', EV_BULKY_SPA, 'Tri Attack, Ice Beam, Trick Room, Recover', 'Ghost'),
  cresselia: p('Mental Herb, Sitrus Berry, Leftovers', 'Levitate', 'Bold', EV_BULK, 'Lunar Blessing, Trick Room, Icy Wind, Helping Hand', 'Grass'),
  regidrago: p('Dragon Fang, Life Orb, Focus Sash', "Dragon's Maw", 'Modest', EV_FAST_SPA, 'Dragon Energy, Draco Meteor, Earth Power, Protect', 'Dragon'),
  regieleki: p('Magnet, Focus Sash, Light Clay', 'Transistor', 'Timid', EV_FAST_SPA, 'Thunderbolt, Electroweb, Volt Switch, Protect', 'Ghost'),
  entei: p('Choice Band, Assault Vest, Charcoal', 'Inner Focus', 'Adamant', EV_BULKY_ATK, 'Sacred Fire, Extreme Speed, Stomping Tantrum, Stone Edge', 'Normal'),
  ursaluna: p('Flame Orb, Soft Sand, Leftovers', 'Guts', 'Brave', EV_BULKY_ATK, 'Facade, Headlong Rush, Earthquake, Protect', 'Ghost'),
  murkrow: p('Eviolite, Focus Sash, Mental Herb', 'Prankster', 'Bold', EV_BULK, 'Foul Play, Tailwind, Haze, Taunt', 'Ghost'),
  talonflame: p('Covert Cloak, Sharp Beak, Focus Sash', 'Gale Wings', 'Jolly', EV_FAST_ATK, 'Brave Bird, Flare Blitz, Tailwind, Protect', 'Ghost'),
  torkoal: p('Charcoal, Sitrus Berry, Eject Pack', 'Drought', 'Quiet', EV_BULKY_SPA, 'Eruption, Heat Wave, Earth Power, Protect', 'Fire'),
  hatterene: p('Life Orb, Fairy Feather, Colbur Berry', 'Magic Bounce', 'Quiet', EV_BULKY_SPA, 'Dazzling Gleam, Expanding Force, Trick Room, Protect', 'Fire'),
  volcarona: p('Leftovers, Safety Goggles, Charcoal', 'Flame Body', 'Timid', EV_BULKY_SPA, 'Heat Wave, Giga Drain, Quiver Dance, Protect', 'Dragon'),
  grimmsnarl: p('Light Clay, Sitrus Berry, Covert Cloak', 'Prankster', 'Careful', EV_BULK, 'Spirit Break, Light Screen, Reflect, Fake Out', 'Ghost'),
  arcanine: p('Safety Goggles, Sitrus Berry, Rocky Helmet', 'Intimidate', 'Jolly', EV_FAST_ATK, 'Flare Blitz, Extreme Speed, Will-O-Wisp, Protect', 'Normal'),
  miraidon: p('Choice Specs, Life Orb, Magnet', 'Hadron Engine', 'Timid', EV_FAST_SPA, 'Electro Drift, Draco Meteor, Volt Switch, Dazzling Gleam', 'Electric'),
  koraidon: p('Clear Amulet, Life Orb, Charcoal', 'Orichalcum Pulse', 'Adamant', EV_FAST_ATK, 'Collision Course, Flare Blitz, Swords Dance, Protect', 'Fire'),
  zamazenta: p('Leftovers, Sitrus Berry, Rocky Helmet', 'Dauntless Shield', 'Impish', EV_BULK, 'Body Press, Heavy Slam, Wide Guard, Protect', 'Dragon'),
  kyogre: p('Choice Scarf, Assault Vest, Mystic Water', 'Drizzle', 'Modest', EV_FAST_SPA, 'Water Spout, Origin Pulse, Ice Beam, Thunder', 'Water'),
  groudon: p('Assault Vest, Clear Amulet, Soft Sand', 'Drought', 'Adamant', EV_BULKY_ATK, 'Precipice Blades, Heat Crash, Stomping Tantrum, Rock Slide', 'Fire'),
  lunala: p('Power Herb, Spell Tag, Leftovers', 'Shadow Shield', 'Modest', EV_BULKY_SPA, 'Moongeist Beam, Meteor Beam, Trick Room, Wide Guard', 'Fairy'),
  terapagos: p('Leftovers, Sitrus Berry, Life Orb', 'Tera Shift', 'Modest', EV_BULKY_SPA, 'Tera Starstorm, Earth Power, Calm Mind, Protect', 'Stellar'),
}

const presetsFor = (rules: PrepRules) => (rules.statSystem === 'sp' ? CHAMPIONS_PRESETS : GEN9_PRESETS)

/** The curated preset, or null when the species has none in this format. */
export const presetFor = (name: string, rules: PrepRules): Preset | null => presetsFor(rules)[name.toLowerCase()] ?? null

/**
 * Items that only later Champions regulations show in their usage data (M-C Smogon stats of November
 * 2026, M-D tournament lists). The app has no item list per regulation, so earlier ones skip these.
 */
const CHAMPIONS_ITEM_SINCE: Record<string, string> = { 'Assault Vest': 'd', 'Life Orb': 'c' }
const itemAllowed = (item: string, rules: PrepRules): boolean => {
  const regulation = /^vgc-reg-m([a-z])$/.exec(rules.formatId)?.[1]
  return !regulation || regulation >= (CHAMPIONS_ITEM_SINCE[item] ?? 'a')
}

/** Items any Pokemon can use; at least one is always free on a team of six. */
const COMMON_ITEMS = ['Sitrus Berry', 'Leftovers', 'Focus Sash', 'Lum Berry', 'Scope Lens', 'Quick Claw', 'Mental Herb']
const TYPE_ITEMS: Record<string, string> = {
  normal: 'Silk Scarf', fire: 'Charcoal', water: 'Mystic Water', electric: 'Magnet', grass: 'Miracle Seed', ice: 'Never-Melt Ice',
  fighting: 'Black Belt', poison: 'Poison Barb', ground: 'Soft Sand', flying: 'Sharp Beak', psychic: 'Twisted Spoon', bug: 'Silver Powder',
  rock: 'Hard Stone', ghost: 'Spell Tag', dragon: 'Dragon Fang', dark: 'Black Glasses', steel: 'Metal Coat', fairy: 'Fairy Feather',
}

/** Moves a generated set never uses: they recharge, charge, faint the user or need a condition. */
const SKIPPED_MOVES = new Set([
  'hyperbeam', 'gigaimpact', 'frenzyplant', 'blastburn', 'hydrocannon', 'rockwrecker', 'roaroftime', 'prismaticlaser', 'eternabeam', 'meteorassault',
  'solarbeam', 'solarblade', 'skyattack', 'meteorbeam', 'electroshot', 'razorwind', 'skullbash', 'freezeshock', 'iceburn', 'geomancy',
  'dig', 'dive', 'fly', 'bounce', 'phantomforce', 'shadowforce', 'skydrop',
  'explosion', 'selfdestruct', 'mistyexplosion', 'finalgambit', 'memento', 'steelbeam', 'mindblown', 'chloroblast',
  'focuspunch', 'beakblast', 'shelltrap', 'dreameater', 'snore', 'lastresort', 'belch', 'synchronoise', 'burnup', 'doubleshock', 'fling', 'naturalgift',
  'futuresight', 'doomdesire', 'spitup', 'steelroller', 'poltergeist', 'hyperspacefury', 'aurawheel', 'outrage', 'thrash', 'petaldance', 'ragingfury', 'uproar',
  'iceball', 'rollout', 'dragonenergy', 'firstimpression', 'suckerpunch', 'thunderclap', 'upperhand', 'zapcannon', 'dynamicpunch', 'inferno',
])
/** They hit the partner too: a last resort for a STAB type with nothing safer. */
const HITS_PARTNER = ['earthquake', 'magnitude', 'bulldoze', 'surf', 'discharge', 'lavaplume', 'sludgewave', 'boomburst', 'paraboliccharge', 'petalblizzard', 'searingshot']
/** They count for less than their power: a stat drop, heavy recoil, or Foul Play's use of the target's Attack. */
const DRAWBACKS = ['dracometeor', 'overheat', 'leafstorm', 'fleurcannon', 'psychoboost', 'superpower', 'closecombat', 'headsmash', 'makeitrain', 'armorcannon', 'foulplay']
const MOVE_WEIGHT = new Map([...HITS_PARTNER.map(id => [id, 0.6] as const), ...DRAWBACKS.map(id => [id, 0.75] as const)])
/** Support moves for the third slot and for filling a set, best first. */
const SUPPORT_MOVES = [
  'fakeout', 'tailwind', 'trickroom', 'ragepowder', 'followme', 'spore', 'sleeppowder', 'willowisp', 'thunderwave', 'icywind', 'helpinghand', 'taunt',
  'encore', 'recover', 'roost', 'slackoff', 'partingshot', 'lightscreen', 'reflect', 'swordsdance', 'nastyplot', 'calmmind', 'bulkup', 'substitute', 'rest',
]
const PROTECT_MOVES = ['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark']
/** Abilities that hold the Pokemon back, used only when there is no other. */
const BAD_ABILITIES = new Set(['truant', 'slowstart', 'defeatist', 'klutz', 'stall', 'normalize', 'runaway', 'honeygather', 'illuminate', 'anticipation'])
const GOOD_ABILITIES = ['intimidate', 'prankster', 'drizzle', 'drought', 'sandstream', 'snowwarning', 'grassysurge', 'electricsurge', 'psychicsurge', 'mistysurge',
  'hugepower', 'purepower', 'adaptability', 'purifyingsalt', 'regenerator', 'multiscale', 'levitate', 'magicbounce', 'technician', 'toughclaws', 'sheerforce', 'defiant', 'competitive', 'clearbody']

const rank = (list: readonly string[], id: string) => { const i = list.indexOf(id); return i < 0 ? list.length : i }

function power(move: PrepMove, id: string, types: string[]): number {
  const hits = move.multihit ? (move.multihit[0] + move.multihit[1]) / 2 : 1
  const stab = types.includes(move.type.toLowerCase()) ? 1.5 : 1
  return move.basePower * hits * ((move.accuracy ?? 100) / 100) * stab * (MOVE_WEIGHT.get(id) ?? 1)
}

/** Attacking types a set cannot yet hit super effectively, that this type can. */
const newCoverage = (type: string, have: string[]): number => ATTACK_TYPES.filter(d =>
  getTypeEffectiveness(type as PokemonTypeName, [d]) > 1 && !have.some(h => getTypeEffectiveness(h as PokemonTypeName, [d]) > 1)).length

/** Best STAB per type, coverage or support, and Protect; spread, nature and item follow from the base stats. */
function generatePreset(mon: MockPokemon, data: PrepData, rules: PrepRules): Omit<Preset, 'moves'> & { moves: string[] } {
  const types = mon.types.map(t => t.toLowerCase())
  const known = (data.learnsets[mon.name.toLowerCase()]?.moves ?? []).filter(id => data.moves[id]).sort()
  const ability = [...mon.abilities ?? []].sort((a, b) =>
    Number(BAD_ABILITIES.has(toId(a))) - Number(BAD_ABILITIES.has(toId(b))) || rank(GOOD_ABILITIES, toId(a)) - rank(GOOD_ABILITIES, toId(b)))[0] ?? ''
  const attack = (mon.attack ?? 0) * (/^(?:huge|pure)power$/.test(toId(ability)) ? 2 : 1)
  const special = mon.specialAttack ?? 0
  const hits = (category: PrepMove['category']) => known
    .filter(id => data.moves[id].category === category && data.moves[id].basePower > 0 && !SKIPPED_MOVES.has(id))
    .map(id => ({ id, type: data.moves[id].type.toLowerCase(), score: power(data.moves[id], id, types) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  const physical = hits('Physical')
  const specials = hits('Special')
  // One attacking stat only: the nature lowers the other one.
  const usesAttack = attack * (physical[0]?.score ?? 0) >= special * (specials[0]?.score ?? 0)
  const attacks = usesAttack ? physical : specials
  const offence = usesAttack ? attack : special

  const chosen: string[] = []
  const chosenTypes: string[] = []
  const take = (move: { id: string; type: string } | undefined) => { if (move && !chosen.includes(move.id)) { chosen.push(move.id); chosenTypes.push(move.type) } }
  for (const best of types.map(t => attacks.find(m => m.type === t)).sort((a, b) => (b?.score ?? 0) - (a?.score ?? 0))) take(best)
  const support = SUPPORT_MOVES.filter(id => known.includes(id))
  const shield = PROTECT_MOVES.find(id => known.includes(id))
  const room = shield ? 3 : 4
  // Weak attackers help their partner instead.
  if (offence < 85 && chosen.length && support[0]) chosen.push(support[0])
  while (chosen.length < room) {
    const next = attacks.filter(m => !chosen.includes(m.id) && !chosenTypes.includes(m.type))
      .map(m => ({ ...m, value: m.score * (1 + newCoverage(m.type, chosenTypes) * 0.25) }))
      .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id))[0]
    if (!next) break
    take(next)
  }
  const moves = [...new Set([...chosen.slice(0, room), ...(shield ? [shield] : []), ...support, ...attacks.map(m => m.id), ...known])].slice(0, 4)

  const fast = (mon.speed ?? 0) >= 80
  const { physical: fastAtk, special: fastSpa } = rules.spreads
  const invest = offence < 60 ? rules.spreads.bulk
    : fast ? (usesAttack ? fastAtk : fastSpa)
      : { hp: rules.perStat, [usesAttack ? 'atk' : 'spa']: rules.perStat, spd: rules.spreads.physicalBulk.spd }
  const stat = (k: StatKey) => invest[k] ?? 0
  const booster = TYPE_ITEMS[chosenTypes[0] ?? types[0]]
  const frail = fast && (mon.bulk ?? 999) < 230
  return {
    items: [...(frail ? ['Focus Sash'] : []), ...(offence < 60 ? ['Sitrus Berry', 'Leftovers'] : []), ...(booster ? [booster] : [])],
    ability,
    nature: offence < 60 ? (usesAttack ? 'Careful' : 'Calm') : fast ? (usesAttack ? 'Jolly' : 'Timid') : usesAttack ? 'Adamant' : 'Modest',
    spread: [stat('hp'), stat('atk'), stat('def'), stat('spa'), stat('spd'), stat('spe')],
    moves: moves.map(id => data.moves[id].name),
    tera: titleType(chosenTypes[0] ?? types[0]),
  }
}

const titleType = (type: string | undefined) => (type ? type.charAt(0).toUpperCase() + type.slice(1) : undefined)

/** Most teams carry one or two Mega Stones; only one can be used per battle. */
export const MAX_MEGA_STONES = 2

/**
 * One set per Pokemon, in pick order, with every item held once. Null while a Pokemon without a
 * preset waits for the movepool data.
 */
export function playableSets(team: MockPokemon[], data: PrepData | null, formatId: string): PokemonSet[] | null {
  const rules = getPrepRules(formatId)
  const used = new Set<string>()
  const sets: PokemonSet[] = []
  for (const mon of team) {
    const preset = presetFor(mon.name, rules) ?? (data && generatePreset(mon, data, rules))
    if (!preset) return null
    const stones = [...used].filter(isMegaStone).length
    const item = [...preset.items, ...COMMON_ITEMS].find(i =>
      !used.has(i) && itemAllowed(i, rules) && !(isMegaStone(i) && stones >= MAX_MEGA_STONES))
    if (item) used.add(item)
    const [hp, atk, def, spa, spd, spe] = preset.spread
    sets.push({
      name: preset.species ?? formatPokemonName(mon.name),
      item,
      ability: abilityName(preset.ability),
      level: rules.level,
      ...(rules.tera && preset.tera && { teraType: preset.tera }),
      // Champions Stat Points go on the "EVs:" line: that is how Champions teams are written for Showdown.
      evs: Object.fromEntries(Object.entries({ hp, atk, def, spa, spd, spe }).filter(([, v]) => v > 0)),
      ivs: {},
      nature: preset.nature,
      moves: [...preset.moves],
    })
  }
  return sets
}

/** The full Showdown team; toPokePaste keeps every field on one line. */
export const playablePaste = (sets: PokemonSet[]): string => teamToPokePaste(sets) + '\n'
