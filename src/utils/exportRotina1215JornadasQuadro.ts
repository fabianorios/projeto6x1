/**
 * Rotina 1215 — Jornadas (29752) + JornadasItens (29762) a partir das colunas
 * T–W do quadro Folha (Entrada, Saída Almoço, Entrada Almoço, Saida).
 *
 * Sempre cria Cos novos; não reusa cadastro Atual. Coluna X (Dias de Folga)
 * entra no quadro de conferência / alertas (esperado ≥ 2/semana), não no Cos.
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
  'turnocheck-rotina-1215-jornadas-quadro-tw-v3' as const

/** Esperado: ≥ 2 folgas/semana na coluna X. */
export const FOLGAS_ESPERADAS_MIN = 2

/**
 * ID da jornada = inteiro positivo (JOR_CdiJornada / JOI_CdiJornada).
 * Cos eSocial (JOR-HHMM-HHMM) continua em JOR_CosIdentificadorTabela.
 */
const POSITIVE_JORNADA_ID_RE = /^[1-9]\d{0,9}$/
const MAX_CDI_JORNADA = 2_147_483_647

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
  /** Coluna X — Dias de Folga (texto; não entra no Cos). */
  diasDeFolga?: string | null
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

export type QuadroTwSoftAlertKind = 'carga' | 'escala' | 'folgas'

export interface QuadroTwSoftAlert {
  sourceLine: number
  kind: QuadroTwSoftAlertKind
  message: string
}

export type QuadroTwRowStatus = 'ok' | 'alerta' | 'erro'

/** Uma linha do quadro de conferência (antes do download). */
export interface QuadroTwConferenceRow {
  linha: string
  sourceLine: number
  /** Cos eSocial `JOR-HHMM-HHMM` (JOR_CosIdentificadorTabela). */
  cos: string
  /** JOR_CdiJornada informado pelo usuário (mesmo Cos-grupo). */
  idJornada: string
  descricao: string
  carga: string
  noturna: string
  folgas: string
  nFolgas: number
  status: QuadroTwRowStatus
  divergencia: string
  softAlerts: QuadroTwSoftAlert[]
  idJornadaErro?: string
}

export interface QuadroTwJornadaBuilt {
  /** JOR_CosIdentificadorTabela — eSocial (`JOR-HHMM-HHMM`, ≤30). */
  cosIdentificador: string
  /** JOR_CdiJornada / JOI_CdiJornada (inteiro positivo do usuário). */
  idJornada: string
  cdiJornada: number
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
  idJornadaErro?: string
}

export interface QuadroTwProtocolOptions {
  /** sourceLines com alerta que o usuário marcou. */
  acceptedAlertLines?: readonly number[]
  /** Aceitar todos os avisados de uma vez. */
  acceptAllAlerts?: boolean
  /**
   * CdiJornada por Cos eSocial `JOR-HHMM-HHMM`.
   * Inteiro positivo → 29752 campo 45020 e 29762 campo 45055.
   */
  jornadaIdBySuggestedCos?: Readonly<Record<string, string>>
  /** CdiJornada já existentes no ERP (quando souber) — soft alerta de colisão. */
  reservedJornadaIds?: readonly string[]
}

export interface QuadroTwJornadasBuildResult {
  jornadas: QuadroTwJornadaBuilt[]
  errors: QuadroTwProtocolError[]
  softAlerts: QuadroTwSoftAlert[]
  conferenceRows: QuadroTwConferenceRow[]
  /** 1215 text (29752 then 29762); empty if no valid jornadas. */
  text1215: string
  protocolCsv: string
}

export interface QuadroTwDownloadOptions extends QuadroTwProtocolOptions {
  /** Só CSV de conferência — sem .txt 1215. */
  protocolOnly?: boolean
}

const CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/

const WEEKDAY_TOKEN_RE =
  /\b(domingo|segunda(?:-feira)?|ter[cç]a(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|s[aá]bado)\b/gi

function truncate(text: string, max: number): string {
  const cleaned = text.replace(/[\r\n\t]+/g, ' ').trim()
  if (cleaned.length <= max) return cleaned
  return cleaned.slice(0, max)
}

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '')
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

/**
 * Valida CdiJornada — inteiro positivo (1…2^31−1).
 */
export function parsePositiveJornadaId(
  raw: string | null | undefined,
): { ok: true; id: string; cdi: number } | { ok: false; motivo: string } {
  const s = String(raw ?? '').trim()
  if (!s) {
    return {
      ok: false,
      motivo: 'ID da jornada vazio — informe um inteiro positivo (CdiJornada)',
    }
  }
  if (!POSITIVE_JORNADA_ID_RE.test(s)) {
    return {
      ok: false,
      motivo:
        'ID da jornada inválido — use inteiro positivo (sem zero à esquerda)',
    }
  }
  const cdi = Number(s)
  if (!Number.isSafeInteger(cdi) || cdi < 1 || cdi > MAX_CDI_JORNADA) {
    return {
      ok: false,
      motivo: `ID da jornada fora do intervalo 1…${MAX_CDI_JORNADA}`,
    }
  }
  return { ok: true, id: s, cdi }
}

/**
 * Numeração sequencial a partir de `startId` para Cos eSocial únicos (ordem estável).
 */
export function assignSequentialJornadaIds(
  suggestedCosOrdered: readonly string[],
  startId: number,
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!Number.isInteger(startId) || startId < 1) return out
  let next = startId
  const seen = new Set<string>()
  for (const cos of suggestedCosOrdered) {
    if (!cos || seen.has(cos)) continue
    seen.add(cos)
    out[cos] = String(next)
    next += 1
  }
  return out
}

/** Resolve CdiJornada a partir do mapa de IDs do usuário (chave = Cos eSocial). */
export function resolveJornadaEmitId(
  cosESocial: string,
  opts?: QuadroTwProtocolOptions,
): { id: string; cdi: number; erro?: string; reserved?: boolean } {
  const raw = opts?.jornadaIdBySuggestedCos?.[cosESocial]
  const parsed = parsePositiveJornadaId(raw)
  if (!parsed.ok) {
    return { id: '', cdi: 0, erro: parsed.motivo }
  }
  const reserved = (opts?.reservedJornadaIds ?? []).some(
    (r) => String(r).trim() === parsed.id,
  )
  return {
    id: parsed.id,
    cdi: parsed.cdi,
    reserved: reserved || undefined,
  }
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
 * Conta dias de folga na coluna X (texto livre).
 * Aceita nomes de dias separados por vírgula / `;` / ` e `; ou um número explícito.
 */
export function parseFolgasColunaX(raw: string | null | undefined): {
  n: number
  label: string
  empty: boolean
} {
  if (raw === null || raw === undefined) {
    return { n: 0, label: '(vazio)', empty: true }
  }
  const label = String(raw).replace(/[\r\n\t]+/g, ' ').trim()
  if (!label) return { n: 0, label: '(vazio)', empty: true }

  const folded = stripAccents(label).toLowerCase()
  const days = new Set<string>()
  for (const m of folded.matchAll(WEEKDAY_TOKEN_RE)) {
    const token = m[1]!.replace(/-feira$/, '')
    if (token.startsWith('domingo')) days.add('domingo')
    else if (token.startsWith('segunda')) days.add('segunda')
    else if (token.startsWith('terc')) days.add('terca')
    else if (token.startsWith('quarta')) days.add('quarta')
    else if (token.startsWith('quinta')) days.add('quinta')
    else if (token.startsWith('sexta')) days.add('sexta')
    else if (token.startsWith('sabado')) days.add('sabado')
  }
  if (days.size > 0) {
    return { n: days.size, label, empty: false }
  }

  const num = folded.match(/\b(\d+)\s*dias?\b/)
  if (num) {
    return { n: Number(num[1]), label, empty: false }
  }

  // Tokens separated but unrecognized — count comma/semicolon parts as fallback.
  const parts = label
    .split(/[,;/]|(\se\s)/i)
    .map((p) => p.trim())
    .filter((p) => p && !/^e$/i.test(p))
  if (parts.length > 0) {
    return { n: parts.length, label, empty: false }
  }
  return { n: 0, label, empty: false }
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

/** Soft alerts — folgas X < 2; carga diária vs total previsto; escala stub. */
export function softAlertsForRow(
  row: QuadroTwSourceRow,
  totalMinutes: number,
): QuadroTwSoftAlert[] {
  const alerts: QuadroTwSoftAlert[] = []

  const folgas = parseFolgasColunaX(row.diasDeFolga)
  if (folgas.empty) {
    alerts.push({
      sourceLine: row.sourceLine,
      kind: 'folgas',
      message: 'Folgas não informadas (coluna X vazia; esperado ≥ 2/semana)',
    })
  } else if (folgas.n < FOLGAS_ESPERADAS_MIN) {
    alerts.push({
      sourceLine: row.sourceLine,
      kind: 'folgas',
      message: `Folgas ${folgas.n} < ${FOLGAS_ESPERADAS_MIN}`,
    })
  }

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
  // Escala: stub — ciclo/X binding lives in Horários step; no hard rule yet.
  if (row.escalaAtual && String(row.escalaAtual).trim()) {
    // Intentionally no alert yet.
  }
  return alerts
}

function toRotina1215Rows(
  jornadas: readonly QuadroTwJornadaBuilt[],
): {
  jornadaRows: Rotina1215JornadaRow[]
  itemRows: Rotina1215JornadaItemRow[]
} {
  const emitible = jornadas.filter(
    (j) => j.cdiJornada > 0 && !j.idJornadaErro,
  )
  const jornadaRows: Rotina1215JornadaRow[] = emitible.map((j) => ({
    cdiJornada: j.cdiJornada,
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
        cdiJornada: j.cdiJornada,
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
    { id: C.cdiJornada.id, valor: String(row.cdiJornada) },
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
    { id: C.cdiJornada.id, valor: String(row.cdiJornada) },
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
  // Soft gate: qualquer ID inválido/duplicado no lote → não emitir 1215 parcial.
  if (!quadroTwJornadaIdsReady(jornadas)) return ''
  const { jornadaRows, itemRows } = toRotina1215Rows(jornadas)
  if (jornadaRows.length === 0) return ''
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

function formatAlertWithLine(a: QuadroTwSoftAlert): string {
  return `${a.message} (R${a.sourceLine})`
}

function validationMark(
  sourceLines: readonly number[],
  softAlerts: readonly QuadroTwSoftAlert[],
  opts?: QuadroTwProtocolOptions,
): string {
  if (softAlerts.length === 0) return ''
  if (opts?.acceptAllAlerts) return 'aceito'
  const accepted = new Set(opts?.acceptedAlertLines ?? [])
  const alertLines = [
    ...new Set(softAlerts.map((a) => a.sourceLine)),
  ].filter((n) => sourceLines.includes(n))
  if (alertLines.length === 0) return ''
  if (alertLines.every((n) => accepted.has(n))) return 'aceito'
  if (alertLines.some((n) => accepted.has(n))) return 'parcial'
  return ''
}

export function buildQuadroTwProtocolCsv(
  jornadas: readonly QuadroTwJornadaBuilt[],
  errors: readonly QuadroTwProtocolError[],
  softAlerts: readonly QuadroTwSoftAlert[],
  opts?: QuadroTwProtocolOptions,
): string {
  const header = [
    'secao',
    'id_jornada',
    'cos',
    'descricao',
    'total_hhmmss',
    'opl_noturna',
    'intervalo_almoco_min',
    'n_itens',
    'linhas_origem',
    'alerta_kind',
    'motivo_ou_alerta',
    'validacao_usuario',
  ].join(',')

  const lines: string[] = [header]
  const alertsByLine = new Map<number, QuadroTwSoftAlert[]>()
  for (const a of softAlerts) {
    const list = alertsByLine.get(a.sourceLine) ?? []
    list.push(a)
    alertsByLine.set(a.sourceLine, list)
  }

  for (const j of jornadas) {
    const rowAlerts = j.originLines.flatMap(
      (n) => alertsByLine.get(n) ?? [],
    )
    const idErr = j.idJornadaErro
    const kinds = [
      ...new Set([
        ...rowAlerts.map((a) => a.kind),
        ...(idErr ? (['id_jornada'] as const) : []),
      ]),
    ].join('|')
    const motivoParts = [
      ...rowAlerts.map(formatAlertWithLine),
      ...(idErr ? [idErr] : []),
    ]
    lines.push(
      [
        'jornada',
        csvEscape(j.idJornada),
        csvEscape(j.cosIdentificador),
        csvEscape(j.descricao),
        j.hrdTotalHhMmSs,
        String(j.oplNoturna),
        String(j.intervaloAlmocoMin),
        String(j.itemCount),
        csvEscape(j.originLines.map((n) => `R${n}`).join(';')),
        kinds,
        csvEscape(motivoParts.join('; ')),
        csvEscape(validationMark(j.originLines, rowAlerts, opts)),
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
        '',
      ].join(','),
    )
  }

  // Per-line alerta rows (audit).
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
        csvEscape(validationMark([a.sourceLine], [a], opts)),
      ].join(','),
    )
  }

  return lines.join('\n') + '\n'
}

function cargaDisplay(totalMinutes: number): string {
  const hh = Math.floor(totalMinutes / 60)
  const mm = totalMinutes % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

function conferenceDivergencia(
  status: QuadroTwRowStatus,
  hardMotivo: string | null,
  alerts: readonly QuadroTwSoftAlert[],
  folgasEmpty: boolean,
): string {
  const parts: string[] = []
  if (hardMotivo) parts.push(hardMotivo)
  for (const a of alerts) {
    if (!parts.includes(a.message)) parts.push(a.message)
  }
  if (status === 'erro' && folgasEmpty && !parts.some((p) => /folga/i.test(p))) {
    parts.push('folgas não informadas')
  }
  return parts.length > 0 ? parts.join(' · ') : '—'
}

/**
 * Build NEW jornadas from quadro T–W rows: dedup by tuple, 1215 + protocol.
 * CdiJornada vem de `opts.jornadaIdBySuggestedCos` (por Cos eSocial).
 */
export function buildRotina1215JornadasFromQuadro(
  rows: readonly QuadroTwSourceRow[],
  opts?: QuadroTwProtocolOptions,
): QuadroTwJornadasBuildResult {
  const errors: QuadroTwProtocolError[] = []
  const softAlerts: QuadroTwSoftAlert[] = []
  const conferenceRows: QuadroTwConferenceRow[] = []
  const byTuple = new Map<
    string,
    {
      clocks: QuadroTwNormalizedClocks
      cos: string
      originLines: number[]
      softAlerts: QuadroTwSoftAlert[]
    }
  >()

  for (const row of rows) {
    const folgas = parseFolgasColunaX(row.diasDeFolga)
    const parsed = parseQuadroTwRow(row)
    if (!parsed.ok) {
      const motivoErro =
        folgas.empty && !/folga/i.test(parsed.motivo)
          ? `${parsed.motivo}; folgas não informadas`
          : parsed.motivo
      errors.push({ sourceLine: row.sourceLine, motivo: motivoErro })
      conferenceRows.push({
        linha: `R${row.sourceLine}`,
        sourceLine: row.sourceLine,
        cos: '—',
        idJornada: '',
        descricao: '—',
        carga: '—',
        noturna: '—',
        folgas: folgas.label,
        nFolgas: folgas.n,
        status: 'erro',
        divergencia: conferenceDivergencia(
          'erro',
          parsed.motivo,
          [],
          folgas.empty,
        ),
        softAlerts: [],
      })
      continue
    }
    const periods = buildWorkPeriods(parsed.clocks)
    const totalMin = totalWorkMinutes(periods)
    const rowAlerts = softAlertsForRow(row, totalMin)
    softAlerts.push(...rowAlerts)
    const oplNoturna: 0 | 1 = crossesMidnight(
      periods,
      parsed.clocks.t,
      parsed.clocks.w,
    )
      ? 1
      : 0
    const cos = cosFromOuterClocks(parsed.clocks.t, parsed.clocks.w)
    const idResolved = resolveJornadaEmitId(cos, opts)
    const status: QuadroTwRowStatus =
      idResolved.erro || rowAlerts.length > 0
        ? idResolved.erro
          ? 'alerta'
          : 'alerta'
        : 'ok'
    // Missing ID is soft (alerta) — blocks 1215 until filled; not hard T–W error.
    const divergenciaParts = conferenceDivergencia(
      status,
      null,
      rowAlerts,
      folgas.empty,
    )
    const divergencia = idResolved.erro
      ? divergenciaParts === '—'
        ? idResolved.erro
        : `${divergenciaParts} · ${idResolved.erro}`
      : idResolved.reserved
        ? divergenciaParts === '—'
          ? `CdiJornada ${idResolved.id} pode colidir com cadastro existente`
          : `${divergenciaParts} · CdiJornada ${idResolved.id} pode colidir com cadastro existente`
        : divergenciaParts

    conferenceRows.push({
      linha: `R${row.sourceLine}`,
      sourceLine: row.sourceLine,
      cos,
      idJornada: idResolved.id,
      descricao: descricaoFromClocks(parsed.clocks),
      carga: cargaDisplay(totalMin),
      noturna: oplNoturna ? 'Sim' : 'Não',
      folgas: folgas.label,
      nFolgas: folgas.n,
      status:
        idResolved.erro || idResolved.reserved || rowAlerts.length > 0
          ? 'alerta'
          : 'ok',
      divergencia,
      softAlerts: rowAlerts,
      idJornadaErro: idResolved.erro,
    })

    const key = tupleKey(parsed.clocks)
    const existing = byTuple.get(key)
    if (existing) {
      existing.originLines.push(row.sourceLine)
      existing.softAlerts.push(...rowAlerts)
    } else {
      byTuple.set(key, {
        clocks: parsed.clocks,
        cos,
        originLines: [row.sourceLine],
        softAlerts: [...rowAlerts],
      })
    }
  }

  // Detect duplicate CdiJornada across unique Cos groups.
  const idOwners = new Map<string, string>()
  const duplicateIds = new Set<string>()
  for (const entry of byTuple.values()) {
    const resolved = resolveJornadaEmitId(entry.cos, opts)
    if (!resolved.id) continue
    const prev = idOwners.get(resolved.id)
    if (prev && prev !== entry.cos) duplicateIds.add(resolved.id)
    else idOwners.set(resolved.id, entry.cos)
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
    const resolved = resolveJornadaEmitId(entry.cos, opts)
    let idErro = resolved.erro
    if (!idErro && resolved.id && duplicateIds.has(resolved.id)) {
      idErro = `ID da jornada ${resolved.id} duplicado no lote`
    }
    if (!idErro && resolved.reserved) {
      idErro = `CdiJornada ${resolved.id} pode colidir com cadastro existente`
    }
    jornadas.push({
      cosIdentificador: entry.cos,
      idJornada: resolved.id,
      cdiJornada: idErro ? 0 : resolved.cdi,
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
      idJornadaErro: idErro,
    })
  }

  // Propagate id errors / dupes onto conference rows of the same Cos.
  const erroByCos = new Map(
    jornadas.map((j) => [j.cosIdentificador, j.idJornadaErro] as const),
  )
  for (const row of conferenceRows) {
    if (row.cos === '—') continue
    const idErro = erroByCos.get(row.cos)
    if (idErro && idErro !== row.idJornadaErro) {
      row.idJornadaErro = idErro
      row.status = 'alerta'
      row.divergencia =
        row.divergencia === '—' ? idErro : `${row.divergencia} · ${idErro}`
    }
  }

  jornadas.sort((a, b) => a.cosIdentificador.localeCompare(b.cosIdentificador))
  conferenceRows.sort((a, b) => a.sourceLine - b.sourceLine)

  return {
    jornadas,
    errors,
    softAlerts,
    conferenceRows,
    text1215: buildRotina1215TextFromQuadroJornadas(jornadas),
    protocolCsv: buildQuadroTwProtocolCsv(
      jornadas,
      errors,
      softAlerts,
      opts,
    ),
  }
}

/** True when every alerta row is accepted (or there are none). */
export function quadroTwAlertsAccepted(
  conferenceRows: readonly QuadroTwConferenceRow[],
  opts?: QuadroTwProtocolOptions,
): boolean {
  const alertRows = conferenceRows.filter(
    (r) => r.status === 'alerta' && !r.idJornadaErro,
  )
  if (alertRows.length === 0) return true
  if (opts?.acceptAllAlerts) return true
  const accepted = new Set(opts?.acceptedAlertLines ?? [])
  return alertRows.every((r) => accepted.has(r.sourceLine))
}

/** True when every unique jornada has a valid unique CdiJornada. */
export function quadroTwJornadaIdsReady(
  jornadas: readonly QuadroTwJornadaBuilt[],
): boolean {
  if (jornadas.length === 0) return false
  return jornadas.every((j) => j.cdiJornada > 0 && !j.idJornadaErro)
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
    diasDeFolga: r.diasDeFolga,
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

/** Browser download — 1215 .txt + protocolo CSV (ou só protocolo). Não envia ao ERP. */
export function downloadRotina1215JornadasQuadro(
  rows: readonly QuadroTwSourceRow[],
  opts?: QuadroTwDownloadOptions,
): QuadroTwJornadasBuildResult {
  const built = buildRotina1215JornadasFromQuadro(rows, opts)
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  if (!opts?.protocolOnly && built.text1215) {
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
