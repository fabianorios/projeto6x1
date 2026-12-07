# Geração Apdata — Jornadas + Steps (Passo 5)

**Escopo deste plano:** camada **Jornadas** (29752) + **JornadasItens / Steps** (29762). Horários (15932/19762) e Ciclos ficam para depois.  
**Política:** gerar **arquivo-texto da rotina 1215** a partir da estrutura do Passo 5 — **não** `INSERT` SQL e **não** inserção direta no ERP.  
**LGPD:** exemplos com placeholders; sem nomes de cliente/pessoa.  
**Definição canônica do formato:** `docs/rotina-1215.md` (repo) / Ajuda Apdata `Rotina_1215.docx`.  
**Atualizado:** 2026-12-06 — dois caminhos de origem: **Quadro Proposto (OH)** e **Folha / quadro T–W** (`46e4620` / `#98`) com conferência UI.

---

## 0. Dois caminhos de origem (side-by-side)

| Caminho | Fonte | Descrição 29752 | Módulo | Download UI |
|---------|-------|-----------------|--------|-------------|
| **Proposto (OH)** | Tiles do Quadro Proposto / hierarquia Apdata | Compostos `HH:MM–HH:MM / HH:MM–HH:MM` | `exportRotina1215Jornadas.ts` | **Baixar Jornadas + Steps (rotina 1215)** |
| **Folha T–W** | Colunas do quadro Folha: Entrada / Saída Almoço / Entrada Almoço / Saida (**T–W**); **X** na conferência | Estilo Apdata `T U V W` (espaços) | `exportRotina1215JornadasQuadro.ts` | Quadro conferência + **Baixar só protocolo** / **Baixar 1215 + protocolo** |

Ambos: **CdiJornada** numérico (usuário / sequencial) + Cos eSocial **novo** `JOR-{HHMM}-{HHMM}`; inclusão 1215 só (sem reuso Atual); ordem arquivo **29752** depois **29762**; sem PII. Regras T–W: [regras-jornadas-colunas-tx.md](./regras-jornadas-colunas-tx.md). Amostras: [amostra-jornadas-1215.txt](./amostra-jornadas-1215.txt), [amostra-jornadas-protocolo.csv](./amostra-jornadas-protocolo.csv).

---

## 1. Modelo correto (PX-180) — caminho Proposto

| Camada | Regra |
|--------|--------|
| **Jornada (29752)** | **Um** registro por composição de períodos, ligado depois ao horário. **Chave** = `JOR_CdiJornada` (inteiro do usuário). Cos = eSocial. Descrição = períodos unidos. Existe **uma vez** (nunca por local / CC / cargo). |
| **JornadasItens (29762)** | Steps ligados por **`JOI_CdiJornada` = mesmo CdiJornada** (não Cos). **Um** período contínuo **ou** **dois** períodos de trabalho. Também únicos. |
| **Almoço** | Gap entre períodos — **não** vira jornada top-level (`JOR-ALM-*` / MANHA/TARDE separados). |

**Modelo Folha T–W (`#98`):** ver §2b e [regras-jornadas-colunas-tx.md](./regras-jornadas-colunas-tx.md) — descrição `T U V W`, itens T→U e V→W (ou integral T→W), `OplNoturna=1` se cruza meia-noite, protocolo CSV com erros/avisos.

---

## 2. O que o usuário faz hoje

No Passo 5 (resultados da simulação):

1. Clica **Ir para Estrutura Apdata** → abre o dossiê cadastral e rola até `#hierarquia-apdata`.
2. No wizard **Estrutura Apdata — Jornadas → Horários → Ciclos → Grades**:
   - **Passo 1** — prévia das jornadas compostas + toggle “Separar intervalo de almoço (2 períodos)” **e**, se a Folha trouxer T–W, painel **Quadro Folha T–W → 1215 + protocolo**.
   - **Passo 2** — escolha de quais **horários** materializar.
   - **Gerar estrutura** → monta a árvore em memória.
3. Exportos:
   - **Baixar Jornadas + Steps (rotina 1215)** → `.txt` 29752/29762 a partir do **Proposto** (hierarquia).
   - **Quadro de conferência T–W** → tabela por linha/Cos (verde nas divergências); **Baixar só protocolo** / **Baixar 1215 + protocolo**. Soft alerts (folgas X &lt; 2, carga) → check por linha ou **Aceitar todos os avisados**.
   - **Baixar JSON (avançado)** → `turnocheck-ahr-handoff-*.json`.
   - **Exportar Excel** → aba `Apdata Hierarquia`.

---

## 2b. Caminho Folha T–W (código)

Tudo **client-side** (SPA). Folha mapeia headers `entrada` / `saida_almoco` / `entrada_almoco` / `saida` (+ aliases PT) em `PayrollRow`.

| Etapa | Onde | O que faz |
|-------|------|-----------|
| Source rows | `payrollRowsToQuadroTwSource` / `payrollHasQuadroTw` | Lê T–W da Folha; linha 1-based. |
| Parse + build | `buildRotina1215JornadasFromQuadro` | Normaliza HH:MM; dedup por tupla; Cos novo; wrap meia-noite; erros duros vs soft alerts. |
| 1215 + protocolo | `buildRotina1215TextFromQuadroJornadas` / `buildQuadroTwProtocolCsv` | 29752→29762; CSV `id_jornada`+`cos`/desc/total/noturna/itens/linhas origem + erros. |
| UI / download | `ApdataHierarchyView` · `downloadRotina1215JornadasQuadro` | Botão **Baixar 1215 + protocolo (quadro T–W)**; “Aceitar avisados” MVP. |

```
Folha quadro T–W → dedup por (T,U,V,W) → Cos novos
  → 1215 (29752+29762) + protocolo CSV (erros só no protocolo)
```

---

## 3. Como as jornadas são geradas (código) — caminho Proposto

Tudo é **client-side** (SPA).

| Etapa | Onde | O que faz |
|-------|------|-----------|
| Janelas (tiles) | `resolveApdataShiftWindows` | Do funcionamento × turnos/dia. |
| Períodos | `buildJornadaCandidates` | ≥6h + toggle → 1 jornada **COMPOSTA** (2 work periods); senão **INTEGRAL** (1 period). |
| Código / rótulo | `jornadaCodigoFor` / `formatJornadaCompositionLabel` | Cos eSocial `JOR-{HHMM}-{HHMM}`; CdiJornada = ID usuário; desc. `HH:MM–HH:MM / …`. |
| Catálogo + seleção | `deriveApdataCandidates` → `buildApdataHierarchy` | Dedup por `codigo`; horário liga **1** jornada. |
| UI | `ApdataHierarchyView.tsx` | Wizard + download 1215. |
| Download | `exportRotina1215Jornadas.ts` | Linhas `29752;…` depois `29762;…`. |

```
Quadro Proposto → 1 jornada/tile (períodos) → Map por codigo
  → rotina 1215: 29752 (jornada) + 29762 (1–2 steps)
```

---

## 4. Layout rotina 1215

Fonte: Ajuda Apdata (`docs/rotina-1215.md`). Inclusão **não** usa colchetes:

```
IdTransacao;IdCampo;(conteudo)IdCampo;(conteudo)…
```

Datas: **AAAAMMDD**. Sem espaços entre tokens (exceto dentro de literais).

### 29752 — Jornadas (Campos / tabela 6510)

| IdCampo | Técnico | Origem Turnocheck |
|---------|---------|-------------------|
| 45020 | `JOR_CdiJornada` | ID inteiro positivo do usuário (quadro) / sequencial (Proposto) |
| 120531 | `JOR_CosIdentificadorTabela` | Cos eSocial `JOR-{HHMM}-{HHMM}` (≤30) — **não** é FK |
| 45025 | `JOR_D1sJornada` | composição de períodos (≤50) |
| 116457 | `JOR_HrdTotalHorasPrevistasTrab` | soma dos períodos de **trabalho** → `HH:MM:SS` |
| 10808 | `JOR_CdiTipoApuracaoJornada` | `1` (Pela Entrada) |
| 126242 | `JOR_OplDesativado` | `0` |
| 10847 | `JOR_OplNoturna` | inferido dos períodos |

Dicionário Campos (TEMP): **45020** e **120531** obrigatórios. `JOR_CdiJornada` é `int NOT NULL` informável na inclusão (padrão Cdi* Apdata — não IDENTITY SQL).

### 29762 — JornadasItens (Campos / tabela 6515)

| IdCampo | Técnico | Origem Turnocheck |
|---------|---------|-------------------|
| 45055 | `JOI_CdiJornada` | **mesmo** `JOR_CdiJornada` numérico do pai |
| 45060 | `JOI_CdiTipoJornada` | `1` (Trabalho) |
| 45065 | `JOI_HrdHoraMinutoInicio` | início do período `HH:MM:SS` |
| 45070 | `JOI_HrdHoraMinutoFim` | fim do período `HH:MM:SS` |
| 132634 | `JOI_NuiOrdem` | 1…n |
| 126248 | `JOI_OplDesativado` | `0` |

**Não emitido:** `JOI_CdiJornadaItem` (45050) — PK na efetiva.

### Amostra (placeholders — sem dados de cliente)

```
29752;45020;(1001)120531;(JOR-0900-1800)45025;(09:00–13:00 / 14:00–18:00)116457;(08:00:00)10808;(1)126242;(0)10847;(0)
29762;45055;(1001)45060;(1)45065;(09:00:00)45070;(13:00:00)132634;(1)126248;(0)
29762;45055;(1001)45060;(1)45065;(14:00:00)45070;(18:00:00)132634;(2)126248;(0)
```

Arquivo: `turnocheck-rotina-1215-jornadas-29752-29762-YYYYMMDD.txt` (UTF-8).

### Fora deste entregável

| IdTransacao | Papel | Objeto |
|-------------|-------|--------|
| 15932 | Horarios | 2170 |
| 19762 | HorariosJornadas | 2170 |

---

## 5. “Uma jornada, uma vez”

Dedup por Cos eSocial = `JOR-{HHMM}-{HHMM}` do **relógio externo** do tile (ou tupla T–W no quadro). **CdiJornada** é atribuído pelo usuário (único no lote). Filial / CC / turma **não** criam nova jornada. Steps deduplicam junto (mesma composição + mesmo Cdi).

---

## 6. Fora de escopo (ainda)

- Horários / HorariosJornadas (15932 / 19762)
- Insert/update direto no ERP
- SQL `INSERT INTO …`

Referência de geradores no Gestão: `interface-objeto` / `interface-consultar` / `interface-gerar`.
