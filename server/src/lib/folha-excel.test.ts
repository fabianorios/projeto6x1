import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import {
  excelBufferToFolhaTsv,
  excelCellToFolhaText,
  excelTimeToHhMm,
  isExcelFolhaBytes,
} from "./folha-excel.js";
import { decodeAndParseFolhaBytes, parseFolhaTolerant } from "./folha-parse.js";

describe("folha-excel helpers", () => {
  it("maps day fraction and Date to HH:MM", () => {
    assert.equal(excelTimeToHhMm(8 / 24), "08:00");
    assert.equal(excelTimeToHhMm(12.5 / 24), "12:30");
    assert.equal(excelTimeToHhMm(0), "00:00");
    const d = new Date(1899, 11, 30, 20, 0, 0);
    assert.equal(excelTimeToHhMm(d), "20:00");
  });

  it("detects xlsx zip magic", () => {
    const u8 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
    assert.equal(isExcelFolhaBytes(u8), true);
    assert.equal(isExcelFolhaBytes(new Uint8Array([0x41, 0x42])), false);
  });
});

describe("excelBufferToFolhaTsv + parse", () => {
  it("builds workbook with Cod_cargo/Desc_cargo/T–W and parses Folha", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Massa");
    ws.addRow([
      "Cod_empresa",
      "Cod_filial",
      "Cod_cc",
      "Cod_cargo",
      "Desc_cargo",
      "Cnpj_completo",
      "Entrada",
      "Saída Almoço",
      "Entrada Almoço",
      "Saida",
      "Dias de Folga",
      "Carga_semanal_atual",
      "escala_atual",
      "qtd_colaboradores",
      "massa_salarial_base",
    ]);
    const r = ws.addRow([
      1,
      1,
      "10103",
      3,
      "Operador de Caixa",
      "12345678000190", // keep as string-like via text
      8 / 24,
      12 / 24,
      13.6 / 24,
      18 / 24,
      "Sábado, domingo",
      44,
      "5x2",
      2,
      4400,
    ]);
    // Force CNPJ cell as text to simulate Excel text format
    r.getCell(6).value = "12345678000190";
    r.getCell(6).numFmt = "@";
    r.getCell(7).numFmt = "hh:mm";
    r.getCell(8).numFmt = "hh:mm";
    r.getCell(9).numFmt = "hh:mm";
    r.getCell(10).numFmt = "hh:mm";

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    assert.equal(isExcelFolhaBytes(buf), true);

    const { text, kind } = await excelBufferToFolhaTsv(buf);
    assert.equal(kind, "xlsx");
    assert.match(text, /Cod_cargo/);
    assert.match(text, /Desc_cargo/);
    assert.match(text, /08:00/);
    assert.match(text, /12345678000190/);

    const parsed = parseFolhaTolerant(text);
    assert.equal(parsed.issues.filter((i) => /Cabeçalho/.test(i.message)).length, 0);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]!.cargo, "Operador de Caixa");
    assert.equal(parsed.rows[0]!.codCargo, "3");
    assert.equal(parsed.rows[0]!.entrada, "08:00");
    assert.equal(parsed.rows[0]!.saidaAlmoco, "12:00");
    assert.equal(parsed.rows[0]!.saida, "18:00");
    assert.equal(parsed.rows[0]!.cnpjCompleto, "12345678000190");
  });

  it("skips title sheet noise by scoring Folha headers", async () => {
    const wb = new ExcelJS.Workbook();
    const junk = wb.addWorksheet("Capa");
    junk.addRow(["Relatório"]);
    junk.addRow(["Ignorar"]);
    const ws = wb.addWorksheet("Massa");
    ws.addRow([
      "Cod_cargo",
      "Desc_cargo",
      "Cod_cc",
      "qtd_colaboradores",
      "massa_salarial_base",
      "Entrada",
      "Saida",
    ]);
    ws.addRow([10, "Auxiliar", "CC-1", 1, 2000, 9 / 24, 17 / 24]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { text } = await excelBufferToFolhaTsv(buf);
    const parsed = parseFolhaTolerant(text);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]!.cargo, "Auxiliar");
    assert.equal(parsed.rows[0]!.entrada, "09:00");
  });

  it("decodeAndParseFolhaBytes accepts xlsx buffer", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Massa");
    ws.addRow([
      "Cod_cargo",
      "Desc_cargo",
      "Cod_cc",
      "qtd_colaboradores",
      "massa_salarial_base",
    ]);
    ws.addRow([3, "Op", "101", 1, 1000]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const out = await decodeAndParseFolhaBytes(buf);
    assert.equal(out.encoding, "xlsx");
    assert.equal(out.result.rows.length, 1);
    assert.equal(out.result.rows[0]!.codCargo, "3");
  });
});

describe("uploads Quadro para EC 141.xlsx (optional)", () => {
  const uploadPath =
    "/cursor/stores/bc-5b9286c6-fa69-411a-9920-af39de68d2d1/uploads/Quadro para EC 141.xlsx";

  it("parses Quadro xlsx when fixture is mounted", async () => {
    if (!existsSync(uploadPath)) {
      // CI without Project store — synthetic tests above still cover the path.
      return;
    }
    const buf = readFileSync(uploadPath);
    const out = await decodeAndParseFolhaBytes(buf);
    assert.equal(out.encoding, "xlsx");
    assert.ok(out.result.rows.length >= 1);
    assert.equal(
      out.result.issues.filter((i) => /Cabeçalho/.test(i.message)).length,
      0,
      JSON.stringify(out.result.issues),
    );
    const sample = out.result.rows[0]!;
    assert.ok(sample.codCargo || sample.descCargo || sample.cargo);
    // T–W present on this quadro sample
    assert.ok(sample.entrada);
    assert.ok(sample.saida);
    // Ensure we did not depend on person name for cargo
    assert.notEqual(sample.cargo, "NAO_INFORMADO");
  });
});

describe("excelCellToFolhaText smoke", () => {
  it("exports empty for blank cell via workbook roundtrip", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("S");
    ws.getCell("A1").value = null;
    assert.equal(excelCellToFolhaText(ws.getCell("A1")), "");
  });
});
