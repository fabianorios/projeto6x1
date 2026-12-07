/**
 * Tolerant CSV text decoding: UTF-8 (with BOM), UTF-16, or Windows-1252.
 */

export type CsvEncoding = 'utf-8' | 'windows-1252' | 'utf-16le' | 'utf-16be'

const REPLACEMENT = '\uFFFD'

function decodeWith(label: CsvEncoding, buffer: ArrayBuffer): string {
  return new TextDecoder(label, { fatal: false }).decode(buffer)
}

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '')
}

/** Count Unicode replacement characters (mojibake / decode failures). */
export function countReplacements(text: string): number {
  let n = 0
  for (const ch of text) {
    if (ch === REPLACEMENT) n++
  }
  return n
}

/**
 * Score decoded text for Portuguese payroll CSVs.
 * Prefer fewer replacements and presence of common accented letters.
 */
function scoreDecoded(text: string): number {
  const reps = countReplacements(text)
  const accents = (text.match(/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/g) ?? []).length
  // Penalize replacements heavily; reward accents lightly.
  return accents * 2 - reps * 10
}

/**
 * Decode CSV bytes trying UTF-16 BOM, then UTF-8, falling back to
 * Windows-1252 when UTF-8 produces more mojibake (Aptools / Excel).
 */
export function decodeCsvBuffer(buffer: ArrayBuffer): {
  text: string
  encoding: CsvEncoding
} {
  const bytes = new Uint8Array(buffer)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: stripBom(decodeWith('utf-16le', buffer)),
      encoding: 'utf-16le',
    }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: stripBom(decodeWith('utf-16be', buffer)),
      encoding: 'utf-16be',
    }
  }

  const utf8 = stripBom(decodeWith('utf-8', buffer))
  const win = stripBom(decodeWith('windows-1252', buffer))

  if (countReplacements(utf8) === 0) {
    return { text: utf8, encoding: 'utf-8' }
  }

  const scoreUtf = scoreDecoded(utf8)
  const scoreWin = scoreDecoded(win)
  if (scoreWin > scoreUtf) {
    return { text: win, encoding: 'windows-1252' }
  }
  return { text: utf8, encoding: 'utf-8' }
}

/** Decode a browser File (ArrayBuffer) with encoding detection. */
export async function readCsvFileText(file: File): Promise<{
  text: string
  encoding: CsvEncoding
}> {
  const buffer = await file.arrayBuffer()
  return decodeCsvBuffer(buffer)
}
