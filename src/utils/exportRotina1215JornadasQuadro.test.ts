import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  TX_INCLUSAO_JORNADAS,
  TX_INCLUSAO_JORNADAS_ITENS,
} from './exportRotina1215Jornadas'
import {
  assignSequentialJornadaIds,
  buildRotina1215JornadasFromQuadro,
  crossesMidnight,
  minutesBetweenClocks,
  normalizeTwClock,
  parseFolgasColunaX,
  parseQuadroTwRow,
  parsePositiveJornadaId,
  quadroTwAlertsAccepted,
  quadroTwJornadaIdsReady,
  type QuadroTwSourceRow,
} from './exportRotina1215JornadasQuadro'

const SAMPLE_IDS = {
  'JOR-0800-1800': '1001',
  'JOR-1000-1900': '1002',
  'JOR-2000-0300': '1003',
  'JOR-2200-0600': '1004',
} as const

/** Sample tuples from uploads/Quadro para EC 141.xlsx (aba Massa) — no PII. */
const SAMPLE_QUADRO_ROWS: QuadroTwSourceRow[] = [
  // R2–R3 → JOR-0800-1800
  {
    sourceLine: 2,
    entrada: 0.33333333333333331,
    saidaAlmoco: 0.5,
    entradaAlmoco: 0.56666666666666665,
    saida: 0.75,
    diasDeFolga: 'Sábado, domingo',
  },
  {
    sourceLine: 3,
    entrada: '08:00',
    saidaAlmoco: '12:00',
    entradaAlmoco: '13:36',
    saida: '18:00',
    diasDeFolga: 'Domingo, Segunda',
  },
  // R4–R7 → JOR-1000-1900
  {
    sourceLine: 4,
    entrada: '10:00',
    saidaAlmoco: '14:00',
    entradaAlmoco: '15:00',
    saida: '19:00',
    diasDeFolga: 'Domingo, quarta',
  },
  {
    sourceLine: 5,
    entrada: '10:00',
    saidaAlmoco: '14:00',
    entradaAlmoco: '15:00',
    saida: '19:00',
    diasDeFolga: 'Sábado, domingo',
  },
  {
    sourceLine: 6,
    entrada: '10:00',
    saidaAlmoco: '14:00',
    entradaAlmoco: '15:00',
    saida: '19:00',
    diasDeFolga: 'Terça, Sexta',
  },
  {
    sourceLine: 7,
    entrada: '10:00',
    saidaAlmoco: '14:00',
    entradaAlmoco: '15:00',
    saida: '19:00',
    diasDeFolga: 'Quinta, Sábado',
  },
  // R8–R9 night → JOR-2000-0300
  {
    sourceLine: 8,
    entrada: '20:00',
    saidaAlmoco: '00:00',
    entradaAlmoco: '01:00',
    saida: '03:00',
    diasDeFolga: 'Sábado, domingo',
  },
  {
    sourceLine: 9,
    entrada: 0.83333333333333337,
    saidaAlmoco: 0,
    entradaAlmoco: 4.1666666666666664e-2,
    saida: 0.125,
    diasDeFolga: 'Domingo, terça',
  },
  // R10–R11 night → JOR-2200-0600
  {
    sourceLine: 10,
    entrada: '22:00',
    saidaAlmoco: '02:00',
    entradaAlmoco: '03:00',
    saida: '06:00',
    diasDeFolga: 'Domingo, terça',
  },
  {
    sourceLine: 11,
    entrada: '22:00',
    saidaAlmoco: '02:00',
    entradaAlmoco: '03:00',
    saida: '06:00',
    diasDeFolga: 'Domingo',
  },
  // R12 empty → error
  { sourceLine: 12 },
]

describe('exportRotina1215JornadasQuadro', () => {
  it('normalizes Excel fractions and HH:MM', () => {
    assert.equal(normalizeTwClock(0.33333333333333331), '08:00')
    assert.equal(normalizeTwClock(0.5), '12:00')
    assert.equal(normalizeTwClock(0.56666666666666665), '13:36')
    assert.equal(normalizeTwClock(0), '00:00')
    assert.equal(normalizeTwClock('22:00'), '22:00')
    assert.equal(normalizeTwClock(''), null)
    assert.equal(normalizeTwClock(null), null)
  })

  it('wraps night segment durations', () => {
    assert.equal(minutesBetweenClocks('20:00', '00:00'), 240)
    assert.equal(minutesBetweenClocks('22:00', '02:00'), 240)
    assert.equal(minutesBetweenClocks('08:00', '12:00'), 240)
    assert.ok(
      crossesMidnight(
        [
          { inicio: '20:00', fim: '00:00' },
          { inicio: '01:00', fim: '03:00' },
        ],
        '20:00',
        '03:00',
      ),
    )
    assert.equal(
      crossesMidnight(
        [
          { inicio: '08:00', fim: '12:00' },
          { inicio: '13:00', fim: '17:00' },
        ],
        '08:00',
        '17:00',
      ),
      false,
    )
  })

  it('parses coluna X folgas (weekday names)', () => {
    assert.equal(parseFolgasColunaX('Sábado, domingo').n, 2)
    assert.equal(parseFolgasColunaX('Domingo').n, 1)
    assert.equal(parseFolgasColunaX('').empty, true)
    assert.equal(parseFolgasColunaX(null).empty, true)
    assert.equal(parseFolgasColunaX('2 dias').n, 2)
  })

  it('errors on empty T–W', () => {
    const r = parseQuadroTwRow({ sourceLine: 12 })
    assert.equal(r.ok, false)
    if (!r.ok) assert.match(r.motivo, /vazia/i)
  })

  it('dedups sample sheet to 4 Cos / 8 itens + R12 erro; R11 folgas alerta', () => {
    const built = buildRotina1215JornadasFromQuadro(SAMPLE_QUADRO_ROWS, {
      jornadaIdBySuggestedCos: SAMPLE_IDS,
    })
    assert.equal(built.jornadas.length, 4)
    assert.equal(built.errors.length, 1)
    assert.equal(built.errors[0]!.sourceLine, 12)
    assert.match(built.errors[0]!.motivo, /vazia/i)
    assert.equal(quadroTwJornadaIdsReady(built.jornadas), true)

    const itemCount = built.jornadas.reduce((s, j) => s + j.itemCount, 0)
    assert.equal(itemCount, 8)

    const byCos = Object.fromEntries(
      built.jornadas.map((j) => [j.cosIdentificador, j]),
    )
    assert.deepEqual(Object.keys(byCos).sort(), [
      'JOR-0800-1800',
      'JOR-1000-1900',
      'JOR-2000-0300',
      'JOR-2200-0600',
    ])

    assert.equal(byCos['JOR-0800-1800']!.descricao, '08:00 12:00 13:36 18:00')
    assert.equal(byCos['JOR-0800-1800']!.hrdTotalHhMmSs, '08:24:00')
    assert.equal(byCos['JOR-0800-1800']!.oplNoturna, 0)
    assert.equal(byCos['JOR-0800-1800']!.intervaloAlmocoMin, 96)
    assert.equal(byCos['JOR-0800-1800']!.cdiJornada, 1001)
    assert.deepEqual(byCos['JOR-0800-1800']!.originLines, [2, 3])

    assert.equal(byCos['JOR-1000-1900']!.hrdTotalHhMmSs, '08:00:00')
    assert.equal(byCos['JOR-1000-1900']!.intervaloAlmocoMin, 60)
    assert.deepEqual(byCos['JOR-1000-1900']!.originLines, [4, 5, 6, 7])

    assert.equal(byCos['JOR-2000-0300']!.oplNoturna, 1)
    assert.equal(byCos['JOR-2000-0300']!.hrdTotalHhMmSs, '06:00:00')
    assert.equal(byCos['JOR-2000-0300']!.descricao, '20:00 00:00 01:00 03:00')

    assert.equal(byCos['JOR-2200-0600']!.oplNoturna, 1)
    assert.equal(byCos['JOR-2200-0600']!.hrdTotalHhMmSs, '07:00:00')

    // Conference board: 11 rows (10 T–W + R12); R11 alerta; R12 erro
    assert.equal(built.conferenceRows.length, 11)
    const r11 = built.conferenceRows.find((r) => r.sourceLine === 11)!
    assert.equal(r11.status, 'alerta')
    assert.equal(r11.nFolgas, 1)
    assert.match(r11.divergencia, /Folgas 1 < 2/)
    const r12 = built.conferenceRows.find((r) => r.sourceLine === 12)!
    assert.equal(r12.status, 'erro')
    assert.match(r12.divergencia, /vazia/i)

    const alertas = built.softAlerts.filter((a) => a.kind === 'folgas')
    assert.equal(alertas.length, 1)
    assert.equal(alertas[0]!.sourceLine, 11)

    assert.equal(quadroTwAlertsAccepted(built.conferenceRows), false)
    assert.equal(
      quadroTwAlertsAccepted(built.conferenceRows, {
        acceptedAlertLines: [11],
      }),
      true,
    )
    assert.equal(
      quadroTwAlertsAccepted(built.conferenceRows, { acceptAllAlerts: true }),
      true,
    )
  })

  it('without CdiJornada: soft alerta, empty 1215', () => {
    const built = buildRotina1215JornadasFromQuadro(SAMPLE_QUADRO_ROWS)
    assert.equal(built.jornadas.length, 4)
    assert.equal(quadroTwJornadaIdsReady(built.jornadas), false)
    assert.equal(built.text1215, '')
    assert.ok(built.conferenceRows.some((r) => r.idJornadaErro))
  })

  it('sequential IDs + emits 45020/45055 numeric link; Cos stays eSocial', () => {
    const ids = assignSequentialJornadaIds(
      [
        'JOR-0800-1800',
        'JOR-1000-1900',
        'JOR-2000-0300',
        'JOR-2200-0600',
      ],
      500,
    )
    assert.deepEqual(ids, {
      'JOR-0800-1800': '500',
      'JOR-1000-1900': '501',
      'JOR-2000-0300': '502',
      'JOR-2200-0600': '503',
    })
    const built = buildRotina1215JornadasFromQuadro(SAMPLE_QUADRO_ROWS, {
      acceptedAlertLines: [11],
      jornadaIdBySuggestedCos: ids,
    })
    const lines = built.text1215.trim().split('\n').filter(Boolean)
    const jLines = lines.filter((l) => l.startsWith(`${TX_INCLUSAO_JORNADAS};`))
    const iLines = lines.filter((l) =>
      l.startsWith(`${TX_INCLUSAO_JORNADAS_ITENS};`),
    )
    assert.equal(jLines.length, 4)
    assert.equal(iLines.length, 8)
    assert.ok(lines.findIndex((l) => l.startsWith('29762;')) === 4)
    assert.ok(jLines.every((l) => l.includes('45020;(')))
    assert.ok(jLines.every((l) => /120531;\(JOR-/.test(l)))
    assert.ok(
      jLines.some((l) => l.includes('JOR-2000-0300') && l.includes('10847;(1)')),
    )
    assert.ok(iLines.every((l) => /^29762;45055;\(\d+\)/.test(l)))
    assert.ok(!iLines.some((l) => /JOR-/.test(l)))
    assert.match(built.protocolCsv, /id_jornada/)
    assert.match(built.protocolCsv, /,500,JOR-0800-1800,/)
  })

  it('emits 29752 then 29762; protocol has Folgas alerta + validacao; no PII', () => {
    const built = buildRotina1215JornadasFromQuadro(SAMPLE_QUADRO_ROWS, {
      acceptedAlertLines: [11],
      jornadaIdBySuggestedCos: SAMPLE_IDS,
    })
    const lines = built.text1215.trim().split('\n').filter(Boolean)
    const jLines = lines.filter((l) => l.startsWith(`${TX_INCLUSAO_JORNADAS};`))
    const iLines = lines.filter((l) =>
      l.startsWith(`${TX_INCLUSAO_JORNADAS_ITENS};`),
    )
    assert.equal(jLines.length, 4)
    assert.equal(iLines.length, 8) // 4 jornadas × 2 items
    assert.ok(lines.findIndex((l) => l.startsWith('29762;')) === 4)
    assert.ok(
      jLines.some((l) => l.includes('JOR-2000-0300') && l.includes('10847;(1)')),
    )
    assert.ok(jLines.some((l) => l.includes('45020;(1001)')))
    assert.ok(iLines.some((l) => l.includes('45055;(1001)')))
    assert.ok(!/INSERT/i.test(built.text1215))
    assert.doesNotMatch(built.text1215, /Claudia|Nayara|Nome/i)
    assert.doesNotMatch(built.protocolCsv, /Claudia|Nayara/i)
    assert.match(built.protocolCsv, /erro/)
    assert.match(built.protocolCsv, /R12/)
    assert.match(built.protocolCsv, /JOR-0800-1800/)
    assert.match(built.protocolCsv, /id_jornada/)
    assert.match(built.protocolCsv, /Folgas 1 < 2 \(R11\)/)
    assert.match(built.protocolCsv, /validacao_usuario/)
    assert.match(built.protocolCsv, /aceito/)
    // R12 stays out of 1215
    assert.doesNotMatch(built.text1215, /R12/)
  })

  it('rejects empty / non-positive / duplicate CdiJornada', () => {
    assert.equal(parsePositiveJornadaId('').ok, false)
    assert.equal(parsePositiveJornadaId('0').ok, false)
    assert.equal(parsePositiveJornadaId('12.5').ok, false)
    assert.equal(parsePositiveJornadaId('1001').ok, true)

    const dup = buildRotina1215JornadasFromQuadro(SAMPLE_QUADRO_ROWS, {
      jornadaIdBySuggestedCos: {
        'JOR-0800-1800': '1001',
        'JOR-1000-1900': '1001',
        'JOR-2000-0300': '1003',
        'JOR-2200-0600': '1004',
      },
    })
    assert.equal(quadroTwJornadaIdsReady(dup.jornadas), false)
    assert.ok(
      dup.jornadas.some((j) => /duplicado/i.test(j.idJornadaErro ?? '')),
    )
    assert.equal(dup.text1215, '')
  })

  it('integral T+W only (no lunch) → one item', () => {
    const built = buildRotina1215JornadasFromQuadro(
      [
        {
          sourceLine: 1,
          entrada: '09:00',
          saida: '14:00',
          diasDeFolga: 'Sábado, domingo',
        },
      ],
      { jornadaIdBySuggestedCos: { 'JOR-0900-1400': '42' } },
    )
    assert.equal(built.jornadas.length, 1)
    assert.equal(built.jornadas[0]!.descricao, '09:00 14:00')
    assert.equal(built.jornadas[0]!.itemCount, 1)
    assert.equal(built.jornadas[0]!.intervaloAlmocoMin, 0)
    assert.equal(built.jornadas[0]!.hrdTotalHhMmSs, '05:00:00')
    assert.equal(built.jornadas[0]!.cdiJornada, 42)
    const lines = built.text1215.trim().split('\n')
    assert.equal(lines.length, 2)
    assert.match(lines[0]!, /^29752;45020;\(42\)120531;\(JOR-0900-1400\)/)
    assert.match(lines[1]!, /^29762;45055;\(42\)/)
    assert.equal(built.conferenceRows[0]!.status, 'ok')
  })
})
