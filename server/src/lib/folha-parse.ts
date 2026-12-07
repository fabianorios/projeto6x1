/**
 * Server-side Folha TXT/CSV/Excel decode + tolerant parse (Aptools P2).
 * Mirrors SPA csvEncoding + parsePayrollTolerant — no PII logging.
 */

import { parsePayrollCsv, type PayrollParseResult } from "./shared-engine.js";
import {
  excelBufferToFolhaTsv,
  isExcelFolhaBytes,
} from "./folha-excel.js";

export type FolhaEncoding =
  | "utf-8"
  | "windows-1252"
  | "utf-16le"
  | "utf-16be"
  | "xlsx"
  | "xls"
  | "text";

const REPLACEMENT = "\uFFFD";
export const MAX_FOLHA_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB aggregated Folha

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, "");
}

function countReplacements(text: string): number {
  let n = 0;
  for (const ch of text) {
    if (ch === REPLACEMENT) n++;
  }
  return n;
}

function scoreDecoded(text: string): number {
  const reps = countReplacements(text);
  const accents = (text.match(/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/g) ?? []).length;
  return accents * 2 - reps * 10;
}

function decodeWith(
  label: "utf-8" | "windows-1252" | "utf-16le" | "utf-16be",
  buffer: ArrayBuffer,
): string {
  return new TextDecoder(label, { fatal: false }).decode(buffer);
}

/** Decode Folha text bytes: UTF-16 BOM, else UTF-8, else Windows-1252. */
export function decodeFolhaBuffer(buffer: ArrayBuffer): {
  text: string;
  encoding: Exclude<FolhaEncoding, "xlsx" | "xls" | "text">;
} {
  const bytes = new Uint8Array(buffer);
  // Excel "Unicode Text" / Notepad UTF-16 often used for Aptools paste→file.
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: stripBom(decodeWith("utf-16le", buffer)),
      encoding: "utf-16le",
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: stripBom(decodeWith("utf-16be", buffer)),
      encoding: "utf-16be",
    };
  }

  const utf8 = stripBom(decodeWith("utf-8", buffer));
  const win = stripBom(decodeWith("windows-1252", buffer));

  if (countReplacements(utf8) === 0) {
    return { text: utf8, encoding: "utf-8" };
  }

  const scoreUtf = scoreDecoded(utf8);
  const scoreWin = scoreDecoded(win);
  if (scoreWin > scoreUtf) {
    return { text: win, encoding: "windows-1252" };
  }
  return { text: utf8, encoding: "utf-8" };
}

/** Tolerant parse after encoding normalize (TAB / `;` / `,`). */
export function parseFolhaTolerant(text: string): PayrollParseResult {
  const cleaned = text
    .replace(/\u00a0/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  return parsePayrollCsv(cleaned);
}

function toUint8Array(bytes: ArrayBuffer | Uint8Array): Uint8Array {
  if (bytes instanceof Uint8Array) return bytes;
  return new Uint8Array(bytes);
}

/**
 * Decode upload bytes (TXT/CSV/Excel) and parse Folha.
 * Excel (.xlsx via ExcelJS, legacy .xls via SheetJS) → internal TAB → same parser.
 */
export async function decodeAndParseFolhaBytes(
  bytes: ArrayBuffer | Uint8Array,
): Promise<{
  result: PayrollParseResult;
  encoding: FolhaEncoding;
  charCount: number;
}> {
  const u8 = toUint8Array(bytes);

  if (isExcelFolhaBytes(u8)) {
    const { text, kind } = await excelBufferToFolhaTsv(u8);
    return {
      result: parseFolhaTolerant(text),
      encoding: kind,
      charCount: text.length,
    };
  }

  const buffer =
    u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength
      ? u8.buffer
      : u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  const { text, encoding } = decodeFolhaBuffer(buffer as ArrayBuffer);
  return {
    result: parseFolhaTolerant(text),
    encoding,
    charCount: text.length,
  };
}
