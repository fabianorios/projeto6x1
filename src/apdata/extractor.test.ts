import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  DEFAULT_APTOOLS_GRAIN,
  DEFAULT_INCLUDE_BENEFITS,
  getAptoolsExtractorScript,
  getExtractorSelectBody,
} from './extractorSql'
import { mapExtractorAggregatesToPayroll } from './mapExtractorRows'

describe('extractor SQL (SPA)', () => {
  it('Aptools default grain is nominal (not LGPD aggregate omit)', () => {
    assert.equal(DEFAULT_APTOOLS_GRAIN, 'nominal')
    const mssql = getAptoolsExtractorScript('mssql')
    const oracle = getAptoolsExtractorScript('oracle')
    for (const sql of [mssql, oracle]) {
      assert.match(sql, /CON_DssNome/i)
      assert.match(sql, /AS nome\b/i)
      assert.match(sql, /CAST\(1 AS/i)
      assert.ok(
        !/COUNT\s*\(\s*c\.CON_CdiContratado\s*\)/i.test(sql),
        'nominal must not COUNT-aggregate colaboradores',
      )
    }
    const agg = getAptoolsExtractorScript('mssql', { grain: 'aggregate' })
    assert.ok(!/CON_DssNome/i.test(agg))
    assert.match(agg, /COUNT\s*\(\s*c\.CON_CdiContratado\s*\)/i)
  })

  it('includeBenefits default ON; false omits VT/beneficios', () => {
    assert.equal(DEFAULT_INCLUDE_BENEFITS, true)
    const on = getAptoolsExtractorScript('mssql')
    assert.match(on, /beneficios_agg/)
    assert.match(on, /CTE_VT_DIARIO/)
    assert.match(on, /ConBeneficios/)
    assert.match(on, /vt_dia_medio/)

    for (const dialect of ['mssql', 'oracle'] as const) {
      for (const grain of ['nominal', 'aggregate'] as const) {
        const off = getAptoolsExtractorScript(dialect, {
          grain,
          includeBenefits: false,
        })
        assert.ok(!/CTE_VT_DIARIO/.test(off), `${dialect}/${grain}`)
        assert.ok(!/ConBeneficios/.test(off), `${dialect}/${grain}`)
        assert.ok(!/beneficios_agg/.test(off), `${dialect}/${grain}`)
        assert.ok(!/vt_dia_medio/.test(off), `${dialect}/${grain}`)
        assert.ok(!/ConATransportes/.test(off), `${dialect}/${grain}`)
        assert.match(off, /massa_salarial_base/)
        assert.match(off, /escala_atual/)
        assert.match(off, /CTE_CICLO_HORARIO/)
      }
    }

    const bodyOff = getExtractorSelectBody('mssql', { includeBenefits: false })
    assert.ok(!/beneficios_agg/.test(bodyOff))
    assert.match(bodyOff, /massa_salarial_base/)
  })

  it('emits EMP_DssEmpresa / LOC_D1sLocal as razao_social / nome_filial (both grains)', () => {
    for (const grain of ['nominal', 'aggregate'] as const) {
      for (const dialect of ['mssql', 'oracle'] as const) {
        const sql = getAptoolsExtractorScript(dialect, { grain })
        assert.match(sql, /EMP_DssEmpresa/, `${dialect}/${grain}`)
        assert.match(sql, /LOC_D1sLocal/, `${dialect}/${grain}`)
        assert.match(sql, /AS razao_social/, `${dialect}/${grain}`)
        assert.match(sql, /AS nome_filial/, `${dialect}/${grain}`)
        assert.ok(!/LOC_DssLocal/.test(sql), `${dialect}/${grain} must use LOC_D1sLocal`)
        if (grain === 'aggregate') {
          // GROUP BY must include sanitized labels with COUNT aggregates.
          assert.match(sql, /GROUP BY[\s\S]*EMP_DssEmpresa[\s\S]*LOC_D1sLocal/i)
        }
      }
    }
    // Still present when includeBenefits=false (Folha labels independent of VT).
    const off = getAptoolsExtractorScript('mssql', {
      grain: 'aggregate',
      includeBenefits: false,
    })
    assert.match(off, /AS razao_social/)
    assert.match(off, /AS nome_filial/)
    assert.match(off, /LOC_D1sLocal/)
  })

  it('exposes MSSQL and Oracle Aptools scripts', () => {
    const mssql = getAptoolsExtractorScript('mssql')
    const oracle = getAptoolsExtractorScript('oracle')
    assert.match(mssql, /FROM\s+Contratados\b/i)
    assert.match(mssql, /LOC_CdiLocal/)
    assert.match(mssql, /Vinculos\b/)
    assert.match(mssql, /VIN_CdiTipoRegimeTrabalhista IN \(1\)/)
    assert.match(mssql, /CategsTrabseSoc/)
    assert.ok(!/\bLPC_/i.test(mssql))
    assert.match(oracle, /FROM\s+Contratados\b/i)
    assert.ok(!/SET\s+TRANSACTION/i.test(mssql))
    assert.ok(!/SET\s+TRANSACTION/i.test(oracle))
    assert.match(getExtractorSelectBody('mssql'), /^WITH\b/i)
    assert.ok(!getExtractorSelectBody('mssql').includes(';'))
    // Strip TAB/newlines from text cols so Aptools .txt export stays aligned.
    assert.match(mssql, /CHAR\(9\)/)
    assert.match(mssql, /CHAR\(10\)/)
    assert.match(mssql, /CHAR\(13\)/)
    assert.match(oracle, /CHR\(9\)/)
    assert.match(oracle, /CHR\(10\)/)
    assert.match(oracle, /CHR\(13\)/)
    // CC code + description (CCU_CosEstrutura / CCU_D1sCentroCusto).
    assert.match(mssql, /CCU_CosEstrutura/)
    assert.match(mssql, /CCU_D1sCentroCusto/)
    assert.match(mssql, /AS desc_cc/)
    assert.match(oracle, /CCU_D1sCentroCusto/)
    assert.match(oracle, /AS desc_cc/)
    // Per-period work blocks via JornadasItens (JOI_*) × TiposJornadas.
    assert.match(mssql, /CTE_HORARIO_TRABALHO/)
    assert.match(mssql, /CTE_HT_ITENS/)
    assert.match(mssql, /CTE_HT_PARTS/)
    assert.match(mssql, /JornadasItens/)
    assert.match(mssql, /JOI_HrdHoraMinutoInicio/)
    assert.match(mssql, /JOI_HrdHoraMinutoFim/)
    assert.match(mssql, /TJO_OplTrabalhada/)
    assert.match(mssql, /AS horario_trabalho_atual/)
    assert.match(mssql, /intervalo /)
    // SS2017 Aptools: STUFF/FOR XML PATH — not STRING_AGG…WITHIN GROUP (SS2022+)
    assert.match(mssql, /STUFF\s*\(/)
    assert.match(mssql, /FOR\s+XML\s+PATH\s*\(\s*''\s*\)/)
    assert.ok(
      !/STRING_AGG\s*\(\s*part\s*,/i.test(mssql),
      'MSSQL horário must not use STRING_AGG(part)',
    )
    assert.match(oracle, /CTE_HORARIO_TRABALHO/)
    assert.match(oracle, /CTE_HT_ITENS/)
    assert.match(oracle, /JOI_HrdHoraMinutoInicio/)
    assert.match(oracle, /AS horario_trabalho_atual/)
    assert.match(oracle, /LISTAGG\(part, ' \/ '\)/)
    assert.match(oracle, /intervalo /)
    assert.ok(!mssql.includes('JIT_'))
    assert.ok(!mssql.includes('OplConsiderarTrabalho'))
    assert.ok(!/TO_CHAR\(MIN\(ji\.JOI_HrdHoraMinutoInicio\)/.test(oracle))
    assert.ok(!/CONVERT\(varchar\(5\), MIN\(ji\.JOI_HrdHoraMinutoInicio\)/.test(mssql))
  })

  it('uses TIP_* escalas with work_days x off_days concat', () => {
    const mssql = getAptoolsExtractorScript('mssql')
    const oracle = getAptoolsExtractorScript('oracle')
    assert.match(mssql, /TIP_OplTrabalho/)
    assert.match(mssql, /TIP_CdiTipoDiaPonto/)
    assert.ok(!mssql.includes('TDP_OplTrabalho'))
    assert.ok(!mssql.includes('TDP_CdiTipoDiaPonto'))
    assert.match(mssql, /HOR_OplDesativado/)
    assert.match(
      mssql,
      /CAST\(cic\.work_days AS VARCHAR\(10\)\) \+ 'x' \+ CAST\(cic\.off_days AS VARCHAR\(10\)\)/,
    )
    assert.ok(!/WHEN cic\.cycle_len = 7 AND cic\.work_days = 6 THEN '6x1'/.test(mssql))
    assert.match(oracle, /TIP_OplTrabalho/)
    assert.match(oracle, /TO_CHAR\(cic\.work_days\) \|\| 'x' \|\| TO_CHAR\(cic\.off_days\)/)
  })

  it('joins ConBeneficios → PLB → PBV max inicio → EBT → TBE', () => {
    const mssql = getAptoolsExtractorScript('mssql')
    const oracle = getAptoolsExtractorScript('oracle')
    assert.match(mssql, /ConBeneficios/)
    assert.match(mssql, /PlanosBeneficios/)
    assert.match(mssql, /TiposBeneficiosEntsBens/)
    assert.match(mssql, /TBE_CdiTipoBeneficio/)
    assert.match(mssql, /TBE_D1sTipoBeneficio/)
    assert.match(mssql, /MAX\(PBV_DtdInicio\)/)
    assert.match(mssql, /CBN_DtdFim IS NULL/)
    assert.ok(!mssql.includes('PBV_DtdFim IS NULL'))
    assert.ok(!mssql.includes('CBN_OplDesativado'))
    assert.ok(!mssql.includes('TPB_CdiTipoBeneficio'))
    assert.ok(!mssql.includes('TPB_D1sTipoBeneficio'))
    assert.match(mssql, /beneficios_agg/)
    assert.ok(!/TBE_CdiTipoBeneficio\s*=\s*53/.test(mssql))
    assert.match(oracle, /LISTAGG/)
    assert.match(oracle, /ConBeneficios/)
    assert.match(oracle, /TBE_CdiTipoBeneficio/)
    assert.match(oracle, /beneficios_agg/)
  })

  it('Oracle Folha dialect has LISTAGG/NVL and no MSSQL-only constructs', () => {
    const oracle = getAptoolsExtractorScript('oracle')
    const mssql = getAptoolsExtractorScript('mssql')
    assert.match(oracle, /LISTAGG\s*\(/)
    assert.match(oracle, /WITHIN GROUP\s*\(\s*ORDER BY/)
    assert.match(oracle, /\bNVL\s*\(/)
    assert.match(oracle, /\bCHR\s*\(\s*59\s*\)/)
    assert.match(oracle, /\|\|/)
    assert.match(oracle, /AS NUMBER/)
    assert.match(oracle, /beneficios_agg/)
    assert.match(oracle, /cnpj_completo/)
    assert.match(oracle, /NOT IN \(0, 2, 3, 99\)/)
    assert.ok(!/\bISNULL\s*\(/i.test(oracle), 'Oracle must not use ISNULL')
    assert.ok(!/\bSTRING_AGG\s*\(/i.test(oracle), 'Oracle must not use STRING_AGG')
    assert.ok(!/\bCHAR\s*\(/i.test(oracle), 'Oracle must use CHR not CHAR')
    assert.ok(!/\bVARCHAR\s*\(/i.test(oracle), 'Oracle must not use VARCHAR(n)')
    assert.ok(!/\bDECIMAL\s*\(/i.test(oracle), 'Oracle must use NUMBER not DECIMAL')
    // MSSQL variant must keep its own dialect (do not break it).
    assert.match(mssql, /STRING_AGG/)
    assert.match(mssql, /\bISNULL\s*\(/)
    assert.ok(!/\bLISTAGG\s*\(/i.test(mssql))
  })

  it('MSSQL Aptools rejects STRING_AGG WITHIN GROUP (ApA-004890 / SS2017)', () => {
    for (const includeBenefits of [true, false] as const) {
      for (const grain of ['nominal', 'aggregate'] as const) {
        const sql = getAptoolsExtractorScript('mssql', {
          grain,
          includeBenefits,
        })
        assert.ok(
          !/STRING_AGG\s*\([\s\S]*?\)\s*WITHIN\s+GROUP\s*\(/i.test(sql),
          `${grain}/benefits=${includeBenefits}: STRING_AGG WITHIN GROUP is SS2022+ (ApA-004890)`,
        )
        assert.match(sql, /STUFF\s*\(/)
        assert.match(sql, /FOR\s+XML\s+PATH\s*\(\s*''\s*\)/)
        assert.match(sql, /\.value\s*\(\s*'\.'\s*,\s*'NVARCHAR\(MAX\)'\s*\)/)
        if (includeBenefits) {
          assert.match(sql, /STRING_AGG\s*\(/)
          assert.ok(
            !/STRING_AGG\s*\([\s\S]*?\)\s*WITHIN\s+GROUP/i.test(sql),
            'beneficios_agg must use STRING_AGG without WITHIN GROUP',
          )
        }
      }
    }
  })

  it('Oracle Aptools Folha must not end with ; (ORA-00933) and LISTAGG parses', () => {
    const oracle = getAptoolsExtractorScript('oracle')
    const mssql = getAptoolsExtractorScript('mssql')
    assert.ok(
      !/;\s*$/.test(oracle),
      'Oracle Aptools SQL must not end with semicolon (ORA-00933)',
    )
    assert.ok(
      !oracle.trimEnd().endsWith(';'),
      'Oracle Aptools SQL trimEnd must not end with ;',
    )
    // LISTAGG(expr, sep) WITHIN GROUP (ORDER BY …) — not mis-parenthesized
    assert.match(
      oracle,
      /LISTAGG\s*\(\s*[\s\S]*?,\s*CHR\s*\(\s*59\s*\)\s*\)\s*WITHIN\s+GROUP\s*\(\s*ORDER\s+BY\s+cod_tipo\s*\)/i,
    )
    assert.ok(!/\bISNULL\s*\(/i.test(oracle))
    assert.ok(!/\bSTRING_AGG\s*\(/i.test(oracle))
    assert.ok(!/\bCHAR\s*\(/i.test(oracle))
    // MSSQL Aptools keeps historical trailing semicolon
    assert.ok(/;\s*$/.test(mssql), 'MSSQL Aptools may keep trailing ;')
  })
})

describe('mapExtractorAggregatesToPayroll', () => {
  it('maps aggregates without PII and derives salario', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        cod_empresa: '1',
        cod_filial: '1',
        razao_social: 'Empresa Demo Ltda',
        nome_filial: 'Filial Centro',
        cnpj_completo: '12345678000190',
        cod_cc: 'CC-01',
        desc_cc: 'Operacoes Loja',
        desc_cargo: 'Operador',
        qtd_colaboradores: 2,
        massa_salarial_base: 4400,
        vr_dia_medio: 32,
        vt_dia_medio: 15,
        dias_trabalho_mes_atual: 26,
        carga_semanal_atual: 44,
        escala_atual: '6x1',
      },
    ])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].cargo, 'Operador')
    assert.equal(rows[0].salario, 2200)
    assert.equal(rows[0].quantidade, 2)
    assert.equal(rows[0].nome, null)
    assert.equal(rows[0].cnpjCompleto, '12345678000190')
    assert.equal(rows[0].razaoSocial, 'Empresa Demo Ltda')
    assert.equal(rows[0].nomeFilial, 'Filial Centro')
    assert.equal(rows[0].codEmpresa, '1')
    assert.equal(rows[0].codFilial, '1')
    assert.equal(rows[0].vrValorDia, 32)
    assert.equal(rows[0].codCc, 'CC-01')
    assert.equal(rows[0].descCc, 'Operacoes Loja')
    assert.equal(rows[0].centroCusto, 'CC-01')
  })

  it('maps sindicato + HMV horas base into PayrollRow', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        qtd_colaboradores: 1,
        massa_salarial_base: 2200,
        carga_semanal_atual: 40,
        carga_horaria_mensal: 220,
        cod_sindicato: '12',
        nome_sindicato: 'Sindicato Demo',
        cnpj_sindicato: '11222333000144',
        escala_atual: '6x1',
      },
    ])
    assert.equal(rows[0]!.cargaHorariaMensal, 220)
    assert.equal(rows[0]!.cargaHorariaSemanal, 40)
    assert.equal(rows[0]!.codSindicato, '12')
    assert.equal(rows[0]!.nomeSindicato, 'Sindicato Demo')
    assert.equal(rows[0]!.cnpjSindicato, '11222333000144')
    assert.equal(rows[0]!.nome, null)
  })

  it('prefers HMV carga_horaria_mensal over semanal×5 when both present', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        qtd_colaboradores: 1,
        massa_salarial_base: 2200,
        carga_semanal_atual: 44,
        // HMV_QtnQuantidadeHoraMes alias — not 44×5=220
        carga_horaria_mensal: 180,
        cod_sindicato: '3',
        nome_sindicato: 'Sindicato HMV',
        cnpj_sindicato: '',
        escala_atual: '6x1',
      },
    ])
    assert.equal(rows[0]!.cargaHorariaMensal, 180)
    assert.equal(rows[0]!.cargaHorariaSemanal, 44)
    assert.equal(rows[0]!.codSindicato, '3')
    assert.equal(rows[0]!.nomeSindicato, 'Sindicato HMV')
  })


  it('falls back carga mensal from semanal when HMV absent', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        qtd_colaboradores: 1,
        massa_salarial_base: 2200,
        carga_semanal_atual: 44,
      },
    ])
    assert.equal(rows[0]!.cargaHorariaMensal, 220)
  })

  it('Folha SQL joins Sindicatos + QuantidadesHorasMes', () => {
    const mssql = getAptoolsExtractorScript('mssql')
    const oracle = getAptoolsExtractorScript('oracle')
    for (const sql of [mssql, oracle]) {
      assert.match(sql, /QuantidadesHorasMes/)
      assert.match(sql, /HMV_QtnQuantidadeHoraMes/)
      assert.match(sql, /CON_CdiQuantidadeHoraMes/)
      assert.match(sql, /Sindicatos/)
      assert.match(sql, /SIN_CdiSindicato/)
      assert.match(sql, /SIN_D1sSindicato/)
      assert.match(sql, /SIN_NusCNPJ/)
      assert.match(sql, /CON_CdiSindicato/)
      assert.match(sql, /AS carga_horaria_mensal/)
      assert.match(sql, /AS nome_sindicato/)
      assert.match(sql, /AS cnpj_sindicato/)
      assert.match(sql, /AS cod_sindicato/)
      assert.match(sql, /CON_DssNome/i)
    }
    const agg = getAptoolsExtractorScript('mssql', { grain: 'aggregate' })
    assert.ok(!/CON_DssNome/i.test(agg))
  })

  it('maps nominal nome through to PayrollRow', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        nome: 'Ana Costa',
        qtd_colaboradores: 1,
        massa_salarial_base: 2200,
        carga_semanal_atual: 44,
      },
    ])
    assert.equal(rows[0]!.nome, 'Ana Costa')
    assert.equal(rows[0]!.quantidade, 1)
    const omitted = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        qtd_colaboradores: 3,
        massa_salarial_base: 6600,
      },
    ])
    assert.equal(omitted[0]!.nome, null)
  })

  it('maps optional horario_trabalho_atual and keeps it optional', () => {
    const withWin = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        qtd_colaboradores: 1,
        massa_salarial_base: 2200,
        carga_semanal_atual: 44,
        cod_horario_atual: '42',
        horario_trabalho_atual: '08:00-17:48',
      },
    ])
    assert.equal(withWin[0].codHorarioAtual, '42')
    assert.equal(withWin[0].horarioTrabalhoAtual, '08:00-17:48')
    const multi = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        qtd_colaboradores: 1,
        massa_salarial_base: 2200,
        carga_semanal_atual: 44,
        cod_horario_atual: '4',
        horario_trabalho_atual: '08:00-12:00 / intervalo 60min / 13:00-17:48',
      },
    ])
    assert.equal(
      multi[0].horarioTrabalhoAtual,
      '08:00-12:00 / intervalo 60min / 13:00-17:48',
    )
    const without = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-01',
        desc_cargo: 'Operador',
        qtd_colaboradores: 1,
        massa_salarial_base: 2200,
        carga_semanal_atual: 44,
        cod_horario_atual: '42',
      },
    ])
    assert.equal(without[0].horarioTrabalhoAtual, null)
  })

  it('keeps desc_cc optional for backward-compatible CSV', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        cod_cc: 'CC-99',
        desc_cargo: 'Auxiliar',
        qtd_colaboradores: 1,
        massa_salarial_base: 1800,
        carga_semanal_atual: 44,
      },
    ])
    assert.equal(rows[0].codCc, 'CC-99')
    assert.equal(rows[0].descCc, null)
  })

  it('maps rows without benefit fields to null/empty (includeBenefits=false)', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        desc_cargo: 'Operador',
        cod_cc: 'CC-01',
        qtd_colaboradores: 2,
        massa_salarial_base: 4000,
        carga_semanal_atual: 44,
        escala_atual: '6x1',
        dias_trabalho_mes_atual: 26,
      },
    ])
    assert.equal(rows[0].vrValorDia, null)
    assert.equal(rows[0].vtValorDia, null)
    assert.equal(rows[0].vaValorMes, null)
    assert.equal(rows[0].assistMedicaMes, null)
    assert.equal(rows[0].benefits.length, 0)
    assert.equal(rows[0].quantidade, 2)
    assert.equal(rows[0].salario, 2000)
  })

  it('auto-classifies beneficios_agg into VR/VA/médica', () => {
    const rows = mapExtractorAggregatesToPayroll([
      {
        desc_cargo: 'Operador',
        cod_cc: 'CC-01',
        qtd_colaboradores: 1,
        massa_salarial_base: 2000,
        carga_semanal_atual: 44,
        beneficios_agg:
          '53|VALE REFEICAO|30.50;52|VALE ALIMENTACAO|300;10|UNIMED TITULAR|400',
      },
    ])
    assert.equal(rows[0].vrValorDia, 30.5)
    assert.equal(rows[0].vaValorMes, 300)
    assert.equal(rows[0].assistMedicaMes, 400)
    assert.equal(rows[0].benefits.length, 3)
  })

  it('maps vale-combustível into VR and respects session overrides', () => {
    const base = mapExtractorAggregatesToPayroll([
      {
        desc_cargo: 'Motorista',
        cod_cc: 'CC-02',
        qtd_colaboradores: 2,
        massa_salarial_base: 5000,
        carga_semanal_atual: 44,
        beneficios_agg: '80|VALE COMBUSTIVEL|15;53|VALE REFEICAO|30',
      },
    ])
    assert.equal(base[0].vrValorDia, 45)
    assert.equal(base[0].benefits[0].classificacao, 'VARIAVEL_DIA')

    const overridden = mapExtractorAggregatesToPayroll(
      [
        {
          desc_cargo: 'Motorista',
          cod_cc: 'CC-02',
          qtd_colaboradores: 2,
          massa_salarial_base: 5000,
          carga_semanal_atual: 44,
          beneficios_agg: '80|VALE COMBUSTIVEL|15;53|VALE REFEICAO|30',
        },
      ],
      {
        '80::VALE COMBUSTIVEL': {
          classificacao: 'FIXO_MENSAL',
          valorMedio: 250,
        },
      },
    )
    assert.equal(overridden[0].vrValorDia, 30)
    assert.equal(overridden[0].assistMedicaMes, 250)
  })
})
