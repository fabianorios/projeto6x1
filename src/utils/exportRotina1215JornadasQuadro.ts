/**
 * Rotina 1215 — Jornadas (29752) + JornadasItens (29762) a partir das colunas
 * T–W do quadro Folha (Entrada, Saída Almoço, Entrada Almoço, Saida).
 *
 * Sempre cria Cos novos; não reusa cadastro Atual. Coluna X fora deste módulo.
 * Emite 1215 (.txt) + protocolo de conferência (CSV). Sem PII.
 *
 * Regras: docs Project `regras-jornadas-colunas-tx.md`.
 */

import type { PayrollRow } from '../engine/payroll'
import {
  DEFAULT_TIPO_APURACAO_JORNADA,
  JORNADAS_1215_CAMPOS,
  JORNADAS_ITENS_1215_CAMPOS,
  TIPO_JORNADA_TRABALHO,
  TX_INCLUSAO_JORNADAS,
  TX_INCLUSAO_JORNADAS_ITENS,
  buildLinhaInclusao1215,
  clockToHhMmSs,
  horasDiaToHhMmSs,
  type Rotina1215CampoValor,
  type Rotina1215JornadaItemRow,
  type Rotina1215JornadaRow,
} from './exportRotina1215Jornadas'

export const ROTINA_1215_JORNADAS_QUADRO_LAYOUT_VERSION =
  'turnocheck-rotina-1215-jornadas-quadro-tw-v1' as const

/** One Folha/quadro row with optional T–W clocks (HH:MM or Excel fraction). */
export interface QuadroTwSourceRow {
  /** 1-based sheet/CSV line (header = 1). */
  sourceLine: number
  /** Coluna T — Entrada. */
  entrada?: string | number | null
  /** Coluna U — Saída Almoço. */
  saidaAlmoco?: string | number | null
  /** Coluna V — Entrada Almoço. */
  entradaAlmoco?: string | number | null
  /** Coluna W — Saida. */
  saida?: string | number | null
  /** Optional soft-alert inputs (no PII). */
  cargaHorariaMensal?: number | null
  cargaHorariaSemanal?: number | null
  escalaAtual?: string | null
}

export interface QuadroTwNormalizedClocks {
  t: string
  u: string | null
  v: string | null
  w: string
}

export interface QuadroTwProtocolError {
  sourceLine: number
  motivo: string
}

export interface QuadroTwSoftAlert {
  sourceLine: number
  kind: 'carga' | 'escala'
  message: string
}

export interface QuadroTwJornadaBuilt {
  cosIdentificador: string
  descricao: string
  hrdTotalHhMmSs: string
  totalMinutes: number
  oplNoturna: 0 | 1
  intervaloAlmocoMin: number
  itemCount: number
  clocks: QuadroTwNormalizedClocks
  workPeriods: readonly { ordem: number; inicio: string; fim: string }[]
  originLines: number[]
  softAlerts: QuadroTwSoftAlert[]
}

export interface QuadroTwJornadasBuildResult {
  jornadas: QuadroTwJornadaBuilt[]
  errors: QuadroTwProtocolError[]
  softAlerts: QuadroTwSoftAlert[]
  /** 1215 text (29752 then 29762); empty if no valid jornadas. */
  text1215: string
  protocolCsv: string
}

const CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/

function truncate(text: string, max: number): string {
  const cleaned = text.replace(/[\r\n\t]+/g, ' ').trim()
  if (cleaned.length <= max) return cleaned
  return cleaned.slice(0, max)
}

/** Minutes between two HH:MM clocks with midnight wrap. */
export function minutesBetweenClocks(start: string, end: string): number {
  const a = clockToMinutes(start)
  const b = clockToMinutes(end)
  if (b >= a) return b - a
  return 24 * 60 - a + b
}

export function clockToMinutes(hhmm: string): number {
  const m = CLOCK_RE.exec(hhmm.trim())
  if (!m) return 0
  return Number(m[1]) * 60 + Number(m[2])
}

/** True when any work segment (or outer T→W) crosses midnight. */
export function crossesMidnight(
  periods: readonly { inicio: string; fim: string }[],
  outerT: string,
  outerW: string,
): boolean {
  for (const p of periods) {
    if (clockToMinutes(p.fim) < clockToMinutes(p.inicio)) return true
  }
  return clockToMinutes(outerW) < clockToMinutes(outerT)
}

/**
 * Normalize a raw cell to `HH:MM`, or null if empty.
 * Accepts `HH:MM`, `HH:MM:SS`, Excel day-fraction (0–1), or decimal hours.
 */
export function normalizeTwClock(
  raw: string | number | null | undefined,
): string | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null
    // Excel time serial in [0, 1) or small day counts with fraction.
    const dayFrac =
      raw >= 0 && raw < 1
        ? raw
        : raw >= 1 && raw < 2
          ? raw % 1
          : null
    if (dayFrac !== null) {
      const totalMinutes = Math.round(dayFrac * 24 * 60) % (24 * 60)
      const hh = Math.floor(totalMinutes / 60)
      const mm = totalMinutes % 60
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
    }
    // Decimal hours e.g. 8.5 → 08:30
    if (raw >= 0 && raw < 24) {
      const hh = Math.floor(raw)
      const mm = Math.round((raw - hh) * 60) % 60
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
    }
    return null
  }
  const s = String(raw).trim()
  if (!s) return null
  // Numeric string that looks like Excel fraction
  if (/^\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) {
    return normalizeTwClock(Number(s))
  }
  const m = CLOCK_RE.exec(s)
  if (!m) return null
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh > 23 || mm > 59) return null
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export function cosFromOuterClocks(t: string, w: string): string {
  const th = t.replace(':', '')
  const wh = w.replace(':', '')
  return truncate(`JOR-${th}-${wh}`, 30)
}

export function descricaoFromClocks(clocks: QuadroTwNormalizedClocks): string {
  if (clocks.u && clocks.v) {
    return truncate(`${clocks.t} ${clocks.u} ${clocks.v} ${clocks.w}`, 50)
  }
  return truncate(`${clocks.t} ${clocks.w}`, 50)
}

function tupleKey(clocks: QuadroTwNormalizedClocks): string {
  return `${clocks.t}|${clocks.u ?? ''}|${clocks.v ?? ''}|${clocks.w}`
}

/**
 * Parse one source row into normalized clocks or an error reason.
 * Hard fail: empty / unusable T–W (no T+W base). Soft issues elsewhere.
 */
export function parseQuadroTwRow(row: QuadroTwSourceRow):
  | { ok: true; clocks: QuadroTwNormalizedClocks }
  | { ok: false; motivo: string } {
  const t = normalizeTwClock(row.entrada)
  const u = normalizeTwClock(row.saidaAlmoco)
  const v = normalizeTwClock(row.entradaAlmoco)
  const w = normalizeTwClock(row.saida)

  if (!t && !u && !v && !w) {
    return { ok: false, motivo: 'Jornada vazia (T/W ausentes)' }
  }
  if (!t || !w) {
    return {
      ok: false,
      motivo: 'Jornada incompleta (T e W obrigatórios)',
    }
  }

  const hasU = u !== null
  const hasV = v !== null
  if (hasU !== hasV) {
    return {
      ok: false,
      motivo: 'Jornada incompleta (U e V devem vir juntos ou ambos vazios)',
    }
  }

  if (hasU && hasV) {
    // Same-day lunch gap must be U < V on the clock (reflexo 3).
    if (clockToMinutes(v!) <= clockToMinutes(u!)) {
      return {
        ok: false,
        motivo: 'Intervalo inválido (U ≥ V no mesmo dia)',
      }
    }
  }

  return {
    ok: true,
    clocks: { t, u, v, w },
  }
}

function buildWorkPeriods(
  clocks: QuadroTwNormalizedClocks,
): { ordem: number; inicio: string; fim: string }[] {
  if (clocks.u && clocks.v) {
    return [
      { ordem: 1, inicio: clocks.t, fim: clocks.u },
      { ordem: 2, inicio: clocks.v, fim: clocks.w },
    ]
  }
  return [{ ordem: 1, inicio: clocks.t, fim: clocks.w }]
}

function totalWorkMinutes(
  periods: readonly { inicio: string; fim: string }[],
): number {
  return periods.reduce(
    (sum, p) => sum + minutesBetweenClocks(p.inicio, p.fim),
    0,
  )
}

function intervaloMin(clocks: QuadroTwNormalizedClocks): number {
  if (!clocks.u || !clocks.v) return 0
  return minutesBetweenClocks(clocks.u, clocks.v)
}

/** Soft alerts MVP — carga diária vs total previsto; escala presente só como aviso stub. */
export function softAlertsForRow(
  row: QuadroTwSourceRow,
  totalMinutes: number,
): QuadroTwSoftAlert[] {
  const alerts: QuadroTwSoftAlert[] = []
  const dailyHours = totalMinutes / 60
  const semanal = row.cargaHorariaSemanal
  if (
    semanal != null &&
    Number.isFinite(semanal) &&
    semanal > 0 &&
    dailyHours > 0
  ) {
    // Heuristic: weekly / 5 vs daily total (5×2-ish); flag large divergence.
    const impliedDaily = semanal / 5
    if (Math.abs(impliedDaily - dailyHours) > 0.75) {
      alerts.push({
        sourceLine: row.sourceLine,
        kind: 'carga',
        message: `Carga semanal ${semanal}h ≠ ~${dailyHours.toFixed(2)}h/dia × 5 (diferença > 0,75h)`,
      })
    }
  }
  const mensal = row.cargaHorariaMensal
  if (
    mensal != null &&
    Number.isFinite(mensal) &&
    mensal > 0 &&
    dailyHours > 0
  ) {
    const impliedDaily = mensal / 22
    if (Math.abs(impliedDaily - dailyHours) > 1) {
      alerts.push({
        sourceLine: row.sourceLine,
        kind: 'carga',
        message: `Carga mensal ${mensal}h ≠ ~${dailyHours.toFixed(2)}h/dia × 22 (diferença > 1h)`,
      })
    }
  }
  // Escala: stub presence check only (ciclo/X is out of scope).
  if (row.escalaAtual && String(row.escalaAtual).trim()) {
    // No hard rule yet — leave empty unless we want a placeholder.
    // Intentionally no alert: escala/X lives in Horários step.
  }
  return alerts
}

function toRotina1215Rows(
  jornadas: readonly QuadroTwJornadaBuilt[],
): {
  jornadaRows: Rotina1215JornadaRow[]
  itemRows: Rotina1215JornadaItemRow[]
} {
  const jornadaRows: Rotina1215JornadaRow[] = jornadas.map((j) => ({
    cosIdentificador: j.cosIdentificador,
    d1sJornada: j.descricao,
    hrdTotalHhMmSs: j.hrdTotalHhMmSs,
    cdiTipoApuracaoJornada: DEFAULT_TIPO_APURACAO_JORNADA,
    oplDesativado: 0,
    oplNoturna: j.oplNoturna,
    workPeriods: j.workPeriods.map((p) => ({
      ordem: p.ordem,
      startHour: clockToMinutes(p.inicio) / 60,
      endHour: clockToMinutes(p.fim) / 60,
      inicio: p.inicio,
      fim: p.fim,
    })),
  }))
  const itemRows: Rotina1215JornadaItemRow[] = []
  for (const j of jornadaRows) {
    for (const p of j.workPeriods) {
      itemRows.push({
        jornadaCos: j.cosIdentificador,
        cdiTipoJornada: TIPO_JORNADA_TRABALHO,
        hrdInicioHhMmSs: clockToHhMmSs(p.inicio),
        hrdFimHhMmSs: clockToHhMmSs(p.fim),
        nuiOrdem: p.ordem,
        oplDesativado: 0,
      })
    }
  }
  return { jornadaRows, itemRows }
}

function jornadaRowToCampos(row: Rotina1215JornadaRow): Rotina1215CampoValor[] {
  const C = JORNADAS_1215_CAMPOS
  return [
    { id: C.cosIdentificadorTabela.id, valor: row.cosIdentificador },
    { id: C.d1sJornada.id, valor: row.d1sJornada },
    { id: C.hrdTotalHorasPrevistasTrab.id, valor: row.hrdTotalHhMmSs },
    {
      id: C.cdiTipoApuracaoJornada.id,
      valor: String(row.cdiTipoApuracaoJornada),
    },
    { id: C.oplDesativado.id, valor: String(row.oplDesativado) },
    { id: C.oplNoturna.id, valor: String(row.oplNoturna) },
  ]
}

function itemRowToCampos(row: Rotina1215JornadaItemRow): Rotina1215CampoValor[] {
  const C = JORNADAS_ITENS_1215_CAMPOS
  return [
    { id: C.cdiJornada.id, valor: row.jornadaCos },
    { id: C.cdiTipoJornada.id, valor: String(row.cdiTipoJornada) },
    { id: C.hrdHoraMinutoInicio.id, valor: row.hrdInicioHhMmSs },
    { id: C.hrdHoraMinutoFim.id, valor: row.hrdFimHhMmSs },
    { id: C.nuiOrdem.id, valor: String(row.nuiOrdem) },
    { id: C.oplDesativado.id, valor: String(row.oplDesativado) },
  ]
}

export function buildRotina1215TextFromQuadroJornadas(
  jornadas: readonly QuadroTwJornadaBuilt[],
): string {
  if (jornadas.length === 0) return ''
  const { jornadaRows, itemRows } = toRotina1215Rows(jornadas)
  const lines = [
    ...jornadaRows.map((r) =>
      buildLinhaInclusao1215(TX_INCLUSAO_JORNADAS, jornadaRowToCampos(r)),
    ),
    ...itemRows.map((r) =>
      buildLinhaInclusao1215(TX_INCLUSAO_JORNADAS_ITENS, itemRowToCampos(r)),
    ),
  ]
  return lines.join('\n') + '\n'
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

export function buildQuadroTwProtocolCsv(
  jornadas: readonly QuadroTwJornadaBuilt[],
  errors: readonly QuadroTwProtocolError[],
  softAlerts: readonly QuadroTwSoftAlert[],
): string {
  const header = [
    'secao',
    'cos',
    'descricao',
    'total_hhmmss',
    'opl_noturna',
    'intervalo_almoco_min',
    'n_itens',
    'linhas_origem',
    'alerta_kind',
    'motivo_ou_alerta',
  ].join(',')

  const lines: string[] = [header]

  for (const j of jornadas) {
    lines.push(
      [
        'jornada',
        csvEscape(j.cosIdentificador),
        csvEscape(j.descricao),
        j.hrdTotalHhMmSs,
        String(j.oplNoturna),
        String(j.intervaloAlmocoMin),
        String(j.itemCount),
        csvEscape(j.originLines.map((n) => `R${n}`).join(';')),
        '',
        '',
      ].join(','),
    )
  }

  for (const e of errors) {
    lines.push(
      [
        'erro',
        '',
        '',
        '',
        '',
        '',
        '',
        csvEscape(`R${e.sourceLine}`),
        '',
        csvEscape(e.motivo),
      ].join(','),
    )
  }

  for (const a of softAlerts) {
    lines.push(
      [
        'alerta',
        '',
        '',
        '',
        '',
        '',
        '',
        csvEscape(`R${a.sourceLine}`),
        a.kind,
        csvEscape(a.message),
      ].join(','),
    )
  }

  return lines.join('\n') + '\n'
}

/**
 * Build NEW jornadas from quadro T–W rows: dedup by tuple, 1215 + protocol.
 */
export function buildRotina1215JornadasFromQuadro(
  rows: readonly QuadroTwSourceRow[],
): QuadroTwJornadasBuildResult {
  const errors: QuadroTwProtocolError[] = []
  const softAlerts: QuadroTwSoftAlert[] = []
  const byTuple = new Map<
    string,
    {
      clocks: QuadroTwNormalizedClocks
      originLines: number[]
      softAlerts: QuadroTwSoftAlert[]
    }
  >()

  for (const row of rows) {
    const parsed = parseQuadroTwRow(row)
    if (!parsed.ok) {
      errors.push({ sourceLine: row.sourceLine, motivo: parsed.motivo })
      continue
    }
    const periods = buildWorkPeriods(parsed.clocks)
    const totalMin = totalWorkMinutes(periods)
    const rowAlerts = softAlertsForRow(row, totalMin)
    softAlerts.push(...rowAlerts)

    const key = tupleKey(parsed.clocks)
    const existing = byTuple.get(key)
    if (existing) {
      existing.originLines.push(row.sourceLine)
      existing.softAlerts.push(...rowAlerts)
    } else {
      byTuple.set(key, {
        clocks: parsed.clocks,
        originLines: [row.sourceLine],
        softAlerts: [...rowAlerts],
      })
    }
  }

  const jornadas: QuadroTwJornadaBuilt[] = []
  for (const entry of byTuple.values()) {
    const periods = buildWorkPeriods(entry.clocks)
    const totalMin = totalWorkMinutes(periods)
    const oplNoturna: 0 | 1 = crossesMidnight(
      periods,
      entry.clocks.t,
      entry.clocks.w,
    )
      ? 1
      : 0
    jornadas.push({
      cosIdentificador: cosFromOuterClocks(entry.clocks.t, entry.clocks.w),
      descricao: descricaoFromClocks(entry.clocks),
      hrdTotalHhMmSs: horasDiaToHhMmSs(totalMin / 60),
      totalMinutes: totalMin,
      oplNoturna,
      intervaloAlmocoMin: intervaloMin(entry.clocks),
      itemCount: periods.length,
      clocks: entry.clocks,
      workPeriods: periods,
      originLines: [...entry.originLines].sort((a, b) => a - b),
      softAlerts: entry.softAlerts,
    })
  }

  jornadas.sort((a, b) => a.cosIdentificador.localeCompare(b.cosIdentificador))

  return {
    jornadas,
    errors,
    softAlerts,
    text1215: buildRotina1215TextFromQuadroJornadas(jornadas),
    protocolCsv: buildQuadroTwProtocolCsv(jornadas, errors, softAlerts),
  }
}

/** Map Folha PayrollRow → quadro T–W source (when columns present). */
export function payrollRowsToQuadroTwSource(
  rows: readonly PayrollRow[],
): QuadroTwSourceRow[] {
  return rows.map((r) => ({
    sourceLine: r.sourceLine,
    entrada: r.entrada,
    saidaAlmoco: r.saidaAlmoco,
    entradaAlmoco: r.entradaAlmoco,
    saida: r.saida,
    cargaHorariaMensal: r.cargaHorariaMensal,
    cargaHorariaSemanal: r.cargaHorariaSemanal,
    escalaAtual: r.escalaAtual,
  }))
}

export function payrollHasQuadroTw(
  rows: readonly PayrollRow[] | null | undefined,
): boolean {
  if (!rows || rows.length === 0) return false
  return rows.some(
    (r) =>
      (r.entrada != null && String(r.entrada).trim() !== '') ||
      (r.saida != null && String(r.saida).trim() !== '') ||
      (r.saidaAlmoco != null && String(r.saidaAlmoco).trim() !== '') ||
      (r.entradaAlmoco != null && String(r.entradaAlmoco).trim() !== ''),
  )
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Browser download — 1215 .txt + protocolo CSV. Não envia ao ERP. */
export function downloadRotina1215JornadasQuadro(
  rows: readonly QuadroTwSourceRow[],
): QuadroTwJornadasBuildResult {
  const built = buildRotina1215JornadasFromQuadro(rows)
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  if (built.text1215) {
    triggerDownload(
      new Blob([built.text1215], { type: 'text/plain;charset=utf-8' }),
      `turnocheck-rotina-1215-jornadas-quadro-tw-${stamp}.txt`,
    )
  }
  triggerDownload(
    new Blob([built.protocolCsv], { type: 'text/csv;charset=utf-8' }),
    `turnocheck-protocolo-jornadas-quadro-tw-${stamp}.csv`,
  )
  return built
}
