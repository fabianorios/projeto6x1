/**
 * Folha Excel (.xlsx / .xls) → TAB text for parseFolhaTolerant.
 * Prefer ExcelJS (OOXML). Legacy BIFF .xls via SheetJS with size already capped
 * by the upload route. No PII logging.
 */

import ExcelJS from "exceljs";
import * as XLSX from "xlsx";

/** ZIP (OOXML xlsx) or OLE Compound (classic xls). */
export function isExcelFolhaBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  // PK\x03\x04 — zip / xlsx / xlsm
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return true;
  // D0 CF 11 E0 — OLE compound document (.xls)
  if (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return true;
  }
  return false;
}

export function excelKindFromBytes(
  bytes: Uint8Array,
): "xlsx" | "xls" | null {
  if (bytes.length < 4) return null;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return "xlsx";
  if (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return "xls";
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Excel day fraction (0–1) or Date → HH:MM (seconds dropped). */
export function excelTimeToHhMm(value: number | Date): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // ExcelJS time-only cells use a date near the 1899 epoch; local clock.
    return `${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
  }
  if (!Number.isFinite(value)) return null;
  // Pure integers (CNPJ-like / codes) are not times.
  if (Number.isInteger(value) && value >= 1) return null;
  const dayFrac =
    value >= 0 && value < 1
      ? value
      : value >= 1 && value < 100000
        ? value % 1
        : null;
  if (dayFrac === null) return null;
  const totalMinutes = Math.round(dayFrac * 24 * 60) % (24 * 60);
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${pad2(hh)}:${pad2(mm)}`;
}

function looksLikeTimeFormat(numFmt: string | undefined): boolean {
  if (!numFmt) return false;
  const f = numFmt.toLowerCase();
  // Time-ish formats; exclude pure date-only when possible.
  if (/h+/.test(f) || /am\/pm/.test(f) || /a\/p/.test(f)) return true;
  return false;
}

function looksLikeDateOnlyFormat(numFmt: string | undefined): boolean {
  if (!numFmt) return false;
  const f = numFmt.toLowerCase();
  if (/h+/.test(f)) return false;
  return /y|d|m/.test(f);
}

/**
 * Cell → Folha TSV token. Prefer text / time HH:MM; keep long digit strings
 * (CNPJ/matrícula) without scientific notation.
 */
export function excelCellToFolhaText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return "";

  // Rich / formula results
  if (typeof v === "object" && v !== null && "result" in v) {
    const result = (v as ExcelJS.CellFormulaValue).result;
    if (result === null || result === undefined) return "";
    if (result instanceof Date) {
      if (looksLikeTimeFormat(cell.numFmt) || !looksLikeDateOnlyFormat(cell.numFmt)) {
        const t = excelTimeToHhMm(result);
        if (t) return t;
      }
      return formatDateYmd(result);
    }
    if (typeof result === "number") {
      return numberCellToText(result, cell.numFmt);
    }
    if (typeof result === "boolean") return result ? "TRUE" : "FALSE";
    return String(result).trim();
  }

  if (typeof v === "object" && v !== null && "richText" in v) {
    const parts = (v as ExcelJS.CellRichTextValue).richText ?? [];
    return parts.map((p) => p.text).join("").trim();
  }

  if (typeof v === "object" && v !== null && "text" in v) {
    return String((v as ExcelJS.CellHyperlinkValue).text ?? "").trim();
  }

  if (typeof v === "object" && v !== null && "error" in v) {
    return "";
  }

  if (v instanceof Date) {
    if (looksLikeTimeFormat(cell.numFmt) || isExcelTimeDate(v)) {
      const t = excelTimeToHhMm(v);
      if (t) return t;
    }
    return formatDateYmd(v);
  }

  if (typeof v === "number") {
    return numberCellToText(v, cell.numFmt);
  }

  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";

  // Shared string / plain text — keep as-is (CNPJ stored as text stays intact).
  return String(v).trim();
}

function isExcelTimeDate(d: Date): boolean {
  // ExcelJS often maps time-only to 1899-12-30 UTC.
  const y = d.getUTCFullYear();
  return y <= 1900;
}

function formatDateYmd(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function numberCellToText(n: number, numFmt: string | undefined): string {
  if (looksLikeTimeFormat(numFmt) || (n >= 0 && n < 1)) {
    const t = excelTimeToHhMm(n);
    if (t) return t;
  }
  // Serial date (Excel) with optional time — if format is date-like
  if (looksLikeDateOnlyFormat(numFmt) && n > 1) {
    const frac = n % 1;
    if (frac > 1e-10 && looksLikeTimeFormat(numFmt)) {
      const t = excelTimeToHhMm(frac);
      if (t) return t;
    }
  }
  // Large integers (CNPJ without formatting) — avoid 1.23e+13
  if (Number.isInteger(n) && Math.abs(n) >= 1e10) {
    return String(Math.trunc(n));
  }
  if (Number.isInteger(n)) return String(n);
  // Keep modest precision for BR money already in sheet as number
  return String(n);
}

/** Score a sheet by how many known Folha header tokens appear in early rows. */
function scoreSheetHeaders(rows: string[][]): number {
  const hints = new Set([
    "cargo",
    "cod_cargo",
    "desc_cargo",
    "cod_cc",
    "centro_custo",
    "entrada",
    "saida",
    "saída",
    "massa_salarial_base",
    "qtd_colaboradores",
    "dias_de_folga",
    "dias de folga",
  ]);
  let best = 0;
  const scan = Math.min(rows.length, 40);
  for (let i = 0; i < scan; i++) {
    let score = 0;
    for (const raw of rows[i] ?? []) {
      const h = raw
        .replace(/^\ufeff/, "")
        .normalize("NFKC")
        .replace(/\u00a0/g, " ")
        .trim()
        .toLowerCase()
        .replace(/[\s.\-]+/g, "_");
      if (hints.has(h) || hints.has(h.replace(/_/g, " "))) score++;
      if (h.includes("cargo") || h.includes("entrada") || h === "cod_cc") {
        score++;
      }
    }
    if (score > best) best = score;
  }
  return best;
}

function worksheetToRows(ws: ExcelJS.Worksheet): string[][] {
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const line: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      while (line.length < colNumber - 1) line.push("");
      line.push(excelCellToFolhaText(cell));
    });
    // Skip fully empty lines
    if (line.some((c) => c.trim() !== "")) rows.push(line);
  });
  return rows;
}

function rowsToTsv(rows: string[][]): string {
  return rows.map((r) => r.join("\t")).join("\n");
}

async function xlsxBufferToTsv(buffer: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  // @ts-expect-error exceljs Buffer typing varies by bundler
  await wb.xlsx.load(buffer);

  let bestScore = -1;
  let bestTsv = "";
  let firstTsv = "";

  wb.eachSheet((ws, sheetId) => {
    const rows = worksheetToRows(ws);
    if (rows.length === 0) return;
    const tsv = rowsToTsv(rows);
    if (sheetId === 1 || !firstTsv) firstTsv = tsv;
    const score = scoreSheetHeaders(rows);
    if (score > bestScore) {
      bestScore = score;
      bestTsv = tsv;
    }
  });

  if (bestScore >= 2 && bestTsv) return bestTsv;
  if (firstTsv) return firstTsv;
  throw new Error("Planilha Excel sem linhas utilizáveis");
}

function sheetJsCellToText(cell: XLSX.CellObject | undefined): string {
  if (!cell) return "";
  if (typeof cell.w === "string" && cell.w.trim() !== "") {
    const w = cell.w.trim();
    // Normalize "8:00:00 AM" / "08:00:00" → prefer HH:MM when clock-like
    const ampm = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i.exec(w);
    if (ampm) {
      let hh = Number(ampm[1]);
      const mm = Number(ampm[2]);
      const ap = (ampm[3] || "").toUpperCase();
      if (ap === "PM" && hh < 12) hh += 12;
      if (ap === "AM" && hh === 12) hh = 0;
      return `${pad2(hh)}:${pad2(mm)}`;
    }
    return w;
  }
  if (cell.t === "d" && cell.v instanceof Date) {
    const t = excelTimeToHhMm(cell.v);
    return t ?? formatDateYmd(cell.v);
  }
  if (cell.t === "n" && typeof cell.v === "number") {
    return numberCellToText(cell.v, typeof cell.z === "string" ? cell.z : undefined);
  }
  if (cell.v === null || cell.v === undefined) return "";
  return String(cell.v).trim();
}

function xlsBufferToTsv(buffer: Buffer): string {
  const wb = XLSX.read(buffer, {
    type: "buffer",
    cellDates: true,
    cellText: true,
    raw: false,
  });
  let bestScore = -1;
  let bestTsv = "";
  let firstTsv = "";

  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    if (!sheet) continue;
    const ref = sheet["!ref"];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    const rows: string[][] = [];
    for (let R = range.s.r; R <= range.e.r; R++) {
      const line: string[] = [];
      for (let C = range.s.c; C <= range.e.c; C++) {
        const addr = XLSX.utils.encode_cell({ r: R, c: C });
        line.push(sheetJsCellToText(sheet[addr]));
      }
      if (line.some((c) => c.trim() !== "")) rows.push(line);
    }
    if (rows.length === 0) continue;
    const tsv = rowsToTsv(rows);
    if (!firstTsv) firstTsv = tsv;
    const score = scoreSheetHeaders(rows);
    if (score > bestScore) {
      bestScore = score;
      bestTsv = tsv;
    }
  }

  if (bestScore >= 2 && bestTsv) return bestTsv;
  if (firstTsv) return firstTsv;
  throw new Error("Planilha Excel (.xls) sem linhas utilizáveis");
}

/**
 * Convert Excel workbook bytes to TAB-separated Folha text (header + rows).
 * Picks the sheet with the strongest Folha headers (else first non-empty).
 */
export async function excelBufferToFolhaTsv(
  bytes: Uint8Array | ArrayBuffer,
): Promise<{ text: string; kind: "xlsx" | "xls" }> {
  const u8 =
    bytes instanceof Uint8Array
      ? bytes
      : new Uint8Array(bytes);
  const kind = excelKindFromBytes(u8);
  if (!kind) {
    throw new Error("Arquivo não parece Excel (.xlsx / .xls)");
  }
  const buffer = Buffer.from(
    u8.buffer,
    u8.byteOffset,
    u8.byteLength,
  );
  if (kind === "xlsx") {
    const text = await xlsxBufferToTsv(buffer);
    return { text, kind };
  }
  const text = xlsBufferToTsv(buffer);
  return { text, kind };
}
