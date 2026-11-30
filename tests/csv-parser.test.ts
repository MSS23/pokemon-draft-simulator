import { describe, expect, it } from 'vitest'
import {
  decodeCSVBytes,
  findUnrecognisedPokemon,
  generateSampleCSV,
  normalizePokemonName,
  parseCustomPricingCSV,
  processCustomPricingFile,
  validateCSVFile,
} from '@/lib/csv-parser'

const SAMPLE_DATA = {
  pikachu: 10, charizard: 25, mewtwo: 30, dragonite: 28, garchomp: 26,
  tyranitar: 24, salamence: 27, gengar: 22, alakazam: 20, machamp: 18,
}

/** The template as Excel writes it back: UTF-8 BOM, CRLF, trailing newline. */
const excelResaved = (csv: string, delimiter = ',') =>
  '﻿' + csv.split('\n').map(line => line.replace(/,/g, delimiter)).join('\r\n') + '\r\n'

function utf16le(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(2 + text.length * 2)
  bytes[0] = 0xff
  bytes[1] = 0xfe
  for (let i = 0; i < text.length; i++) {
    bytes[2 + i * 2] = text.charCodeAt(i) & 0xff
    bytes[3 + i * 2] = text.charCodeAt(i) >> 8
  }
  return bytes
}

describe('parseCustomPricingCSV', () => {
  it('round-trips the downloadable template exactly', () => {
    const result = parseCustomPricingCSV(generateSampleCSV())
    expect(result.success).toBe(true)
    expect(result.data).toEqual(SAMPLE_DATA)
    expect(result.warnings).toBeUndefined()
  })

  it('accepts the template after an Excel re-save (BOM + CRLF)', () => {
    const result = parseCustomPricingCSV(excelResaved(generateSampleCSV()))
    expect(result.success).toBe(true)
    expect(result.data).toEqual(SAMPLE_DATA)
  })

  it('auto-detects semicolon delimiters (Excel in comma-decimal locales)', () => {
    const result = parseCustomPricingCSV(excelResaved(generateSampleCSV(), ';'))
    expect(result.success).toBe(true)
    expect(result.data).toEqual(SAMPLE_DATA)
  })

  it('auto-detects tab delimiters', () => {
    const result = parseCustomPricingCSV(excelResaved(generateSampleCSV(), '\t'))
    expect(result.success).toBe(true)
    expect(result.data).toEqual(SAMPLE_DATA)
  })

  it('honours an Excel "sep=" first line', () => {
    const result = parseCustomPricingCSV('sep=;\r\npokemon;cost\r\nPikachu;10\r\nMr. Mime;12\r\n')
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ pikachu: 10, mrmime: 12 })
  })

  it('handles quoted fields with delimiters and escaped quotes inside', () => {
    const result = parseCustomPricingCSV('"pokemon","cost"\n"Mr. Mime, Galar",10\n"Farfetch""d",12\n" Pikachu ", "15" ')
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ mrmimegalar: 10, farfetchd: 12, pikachu: 15 })
  })

  it('matches headers case-, accent- and whitespace-insensitively', () => {
    for (const header of ['POKEMON,COST', 'Pokémon,Points', ' Pokemon Name , Price ', 'Name,Value', 'pokemon_name,tier_points']) {
      const result = parseCustomPricingCSV(`${header}\nPikachu,10`)
      expect(result.success, header).toBe(true)
      expect(result.data, header).toEqual({ pikachu: 10 })
    }
  })

  it('ignores trailing empty columns Excel adds', () => {
    const result = parseCustomPricingCSV('pokemon,cost,,\r\nPikachu,10,,\r\n,,,\r\n')
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ pikachu: 10 })
  })

  it('says which header it found and what it expected', () => {
    const result = parseCustomPricingCSV('mon,amount\nPikachu,10')
    expect(result.success).toBe(false)
    expect(result.error).toContain('"mon", "amount"')
    expect(result.error).toMatch(/pokemon/i)
    expect(result.error).toMatch(/cost/i)
  })

  it('reports the file row, column and value for a bad row', () => {
    const result = parseCustomPricingCSV('pokemon,cost\nPikachu,10\n\nCharizard,-5\n,12')
    expect(result.success).toBe(true)
    expect(result.warnings).toEqual([
      'Row 4, column "cost": "-5" is negative (Charizard)',
      'Row 5, column "pokemon": missing Pokémon name',
    ])
  })

  it('fails with row details when no row is valid', () => {
    const result = parseCustomPricingCSV('pokemon,cost\nPikachu,-1')
    expect(result.success).toBe(false)
    expect(result.error).toContain('Row 2, column "cost": "-1"')
  })

  it('does not crash on decimal commas', () => {
    const result = parseCustomPricingCSV('pokemon;cost\nPikachu;10,5')
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ pikachu: 10 })
  })

  it('still parses the tiered column format', () => {
    const result = parseCustomPricingCSV(
      '﻿,S Tier (60),,,,A Tier (50),,,,Banned,\r\n,,Dragonite,,,,Arcanine,,,,Mewtwo\r\n',
    )
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ dragonite: 60, arcanine: 50 })
    expect(result.banned).toEqual(['Mewtwo'])
  })

  it('still parses the tiered column format with semicolons', () => {
    const result = parseCustomPricingCSV(';S Tier (60);;;;A Tier (50);;;;Banned;\n;;Dragonite;;;;Arcanine;;;;Mewtwo')
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ dragonite: 60, arcanine: 50 })
  })
})

describe('normalizePokemonName', () => {
  it('strips accents so Flabébé matches the dex slug', () => {
    expect(normalizePokemonName('Flabébé')).toBe('flabebe')
    expect(normalizePokemonName('flabebe')).toBe('flabebe')
    expect(normalizePokemonName('Nidoran♀')).toBe(normalizePokemonName('nidoran-f'))
    expect(normalizePokemonName('Mr. Mime')).toBe(normalizePokemonName('mr-mime'))
  })

  it('maps keys saved by the old normaliser to the same key', () => {
    // The old normaliser dropped accented letters: "Flabébé" was saved as "flabb".
    expect(normalizePokemonName('flabb')).toBe('flabebe')
    // Old keys of plain names are unchanged.
    expect(normalizePokemonName('mrmime')).toBe('mrmime')
    expect(normalizePokemonName('nidoranf')).toBe('nidoranf')
  })
})

describe('findUnrecognisedPokemon', () => {
  it('lists names missing from the dex with their row numbers', () => {
    const result = parseCustomPricingCSV('pokemon,cost\nFlabébé,5\nPikachu,10\nFakemon,3')
    const known = new Set(['flabebe', 'pikachu'])
    expect(findUnrecognisedPokemon(result, known)).toEqual([{ name: 'Fakemon', line: 4 }])
  })
})

describe('validateCSVFile', () => {
  const file = (name: string, type: string, body = 'pokemon,cost\nPikachu,10') => new File([body], name, { type })

  it('accepts .csv in any case and whatever MIME type the OS reports', () => {
    for (const [name, type] of [
      ['pool.CSV', 'application/vnd.ms-excel'],
      ['pool.csv', ''],
      ['pool.Csv', 'text/plain'],
      ['pool.csv', 'text/csv'],
    ]) {
      expect(validateCSVFile(file(name, type)), `${name} ${type}`).toEqual({ valid: true })
    }
  })

  it('tells the user to save an Excel workbook as CSV', () => {
    const result = validateCSVFile(file('pool.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
    expect(result.valid).toBe(false)
    expect(result.error).toMatch(/save as/i)
    expect(result.error).toMatch(/csv/i)
  })

  it('parses an uppercase .CSV file reported as application/vnd.ms-excel', async () => {
    const result = await processCustomPricingFile(file('POOL.CSV', 'application/vnd.ms-excel', excelResaved(generateSampleCSV(), ';')))
    expect(result.success).toBe(true)
    expect(result.data).toEqual(SAMPLE_DATA)
  })
})

describe('decodeCSVBytes', () => {
  it('decodes UTF-16LE with a BOM (Excel "Unicode Text")', () => {
    const text = decodeCSVBytes(utf16le('pokemon\tcost\r\nFlabébé\t5\r\n'))
    const result = parseCustomPricingCSV(text)
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ flabebe: 5 })
  })

  it('decodes UTF-8 with a BOM', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('pokemon,cost\nFlabébé,5')])
    expect(parseCustomPricingCSV(decodeCSVBytes(bytes)).data).toEqual({ flabebe: 5 })
  })

  it('falls back to Windows-1252 for legacy ANSI files', () => {
    // "Flabébé" in Windows-1252: é = 0xE9
    const bytes = new Uint8Array([...new TextEncoder().encode('pokemon,cost\nFlab'), 0xe9, 0x62, 0xe9, ...new TextEncoder().encode(',5')])
    expect(parseCustomPricingCSV(decodeCSVBytes(bytes)).data).toEqual({ flabebe: 5 })
  })

  it('reads a UTF-16LE upload end to end', async () => {
    const result = await processCustomPricingFile(new File([utf16le('pokemon\tcost\r\nPikachu\t10\r\n')], 'pool.csv', { type: '' }))
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ pikachu: 10 })
  })
})

describe('tiered sheets: name column detection', () => {
  it('reads names under price headers with spacer columns between tiers', () => {
    const result = parseCustomPricingCSV('2000,,1000\nCharizard,,Pikachu\nGarchomp,,Sunkern')
    expect(result.data).toEqual({ charizard: 20, garchomp: 20, pikachu: 10, sunkern: 10 })
  })

  it('ignores trailing empty columns', () => {
    const result = parseCustomPricingCSV('S Tier (60),A Tier (50),,,\nDragonite,Arcanine,,,\nGarchomp,,,,')
    expect(result.data).toEqual({ dragonite: 60, garchomp: 60, arcanine: 50 })
  })

  it('keeps the checkbox layout: marker column under the header, names to its right', () => {
    const csv = [
      ',S Tier (60),,,A Tier (50),,,Banned,',
      ',TRUE,Dragonite,,FALSE,Arcanine,,x,Mewtwo',
      ',✓,Garchomp,,,Alcremie,,,',
    ].join('\n')
    const result = parseCustomPricingCSV(csv)
    expect(result.data).toEqual({ dragonite: 60, garchomp: 60, arcanine: 50, alcremie: 50 })
    expect(result.banned).toEqual(['Mewtwo'])
  })
})
