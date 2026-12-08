# Regras — Horários (15932) + dias do ciclo (19762)

**Status:** regras **aprovadas** (decisões do usuário 2026-12-07). **Implementação bloqueada** até fechar IdCampos `HRI_*` / Cos — ver §6.  
**Atualizado:** 2026-12-07 (America/Sao_Paulo)  
**Amostra:** `uploads/Quadro para EC 141.xlsx` (aba Massa).  
**Dependência:** jornadas 29752/29762 **antes**, com **CdiJornada** do usuário.  
**Formato 1215 (inclusão):** `IdTransacao;IdCampo;(conteudo)…` — sem colchetes. Sem PII.

Bloqueio detalhado: [internal/horarios-1215-blocker-f1-hri.md](../internal/horarios-1215-blocker-f1-hri.md).

---

## Ideia em uma frase

**Jornada** = como é o dia (T–W).  
**Horário** = `CdiHorario` (seu) + **em quais dias** essa jornada vale (coluna X = DSR).

Mesma jornada `08:00…18:00` com DSR **Sáb+Dom** ≠ com DSR **Dom+Seg** → **dois** horários.

---

## Decisões fechadas

| # | Decisão | Valor |
|---|---------|--------|
| 1 | Dedup | **`(CdiJornada + conjunto de dias X)`** |
| 2 | Jornada nos dias off | **`0` / “Não há Jornada”** se a FK exigir; **não** repetir a jornada de trabalho |
| 3 | Tipo do dia off | **`TiposDiasPonto = 4` (DSR / D)** — **não** Folga (2) |
| 4 | Ciclo | Sempre **7 linhas**, ordem **Seg→Dom** (`HRI_NuiOrdem` 1…7) |
| 5 | Cos eSocial do horário | **Emitir** (campo Cos, se existir no 15932) — vínculo continua sendo `CdiHorario` |

**Trabalho:** `TiposDiasPonto = 1` (T). Confirmado na TEMP (`docs/apdata-turnocheck-mapping.md`).

---

## 1. Campos

### 1.1 Inclusão **15932** — `Horarios`

| Campo técnico | IdCampo | Papel |
|---------------|---------|--------|
| `HOR_CdiHorario` | **11470** | ID do horário (usuário) |
| `HOR_D1sHorario` | **11480** | Rótulo `08:00–18:00 · Sáb Dom` |
| `HOR_D1sTextoEtiqueta` | **11490** | Opcional |
| `HOR_QtnHorasSemanal` | **11510** | Ex. 44 |
| `HOR_QtnHorasMensais` | **11520** | Opcional |
| `HOR_CdiTipoEscala` | **10578** | Opcional |
| `HOR_CdiRegimeJornadaTrabalho` | **11111** | Opcional |
| `HOR_OplDesativado` | ***(F1 — falta)*** | `0` |
| `HOR_CosIdentificadorTabela` | ***(F1 — falta; confirmar existência)*** | Cos eSocial `HOR-…` ≤30 |

### 1.2 Inclusão **19762** — `HorariosJornadas` (1 linha = 1 dia)

| Campo técnico | IdCampo | Papel |
|---------------|---------|--------|
| `HRI_CdiHorario` | **11545** | = `HOR_CdiHorario` |
| `HRI_CdiJornada` | ***(F1 — falta)*** | Trabalho = CdiJornada; DSR = **0** |
| `HRI_CdiTipoDiaPonto` | ***(F1 — falta)*** | Valor **1** (T) ou **4** (DSR) |
| `HRI_NuiOrdem` | ***(F1 — falta)*** | 1=Seg … 7=Dom |
| `HRI_CdiTipoDiaCalendario` | ***(F1 — falta; se obrigatório)*** | Dia calendário alinhado a Seg→Dom |
| `HRI_OplDesativado` | ***(F1 — falta)*** | `0` |

### 1.3 Coluna X → ciclo Seg→Dom

Dias listados em X = **DSR (4)** + jornada **0**. Demais = **Trabalho (1)** + CdiJornada da tupla T–W.

| X (amostra) | Escala |
|-------------|--------|
| `Sábado, domingo` | 5×2 |
| `Domingo, Segunda` | 5×2 |
| `Domingo` (1 dia) | 6×1 → **alerta** folgas &lt; 2 |

---

## 2. Regras operacionais

- **ID do horário:** coluna + ID inicial sequencial; inteiro positivo; único no lote; soft block se vazio/duplicado.  
- **Rótulo:** `HH:MM–HH:MM · {folgas}` (relógio T→W).  
- **Alertas:** folgas &lt; 2; X vazio; carga × escala; colisão de ID se soubermos.  
- **Erro duro:** sem jornada pai / T–W inválido / X ilegível sem fallback.  
- **Ordem arquivos:** `29752 → 29762 → 15932 → 19762` (um arquivo por tabela ou concatenado nessa ordem).  
- **Protocolo CSV:** `id_horario`, `cos`, `id_jornada`, `folgas`, `escala`, `rotulo`, `linhas_origem`, alertas — sem PII.  
- **Fora:** 15953 / rebind de colaboradores; HMV.

### Amostra EC141 (dedup jornada+X)

4 jornadas → **10** horários (R2≠R3 pela X). R12 fora (T–W vazio).

---

## 3. Exemplo (após IdCampos fechados)

Horário **2001**, jornada **1001**, DSR Sáb+Dom (ordens 6–7):

```text
15932;11470;(2001)11480;(08:00–18:00 · Sáb Dom)11510;(44)[…Cos F1…]
19762;11545;(2001)[HRI_CdiTipoDiaPonto];(1)[HRI_CdiJornada];(1001)[HRI_NuiOrdem];(1)
… (2–5 = Ter–Sex, mesmo padrão T)
19762;11545;(2001)[HRI_CdiTipoDiaPonto];(4)[HRI_CdiJornada];(0)[HRI_NuiOrdem];(6)
19762;11545;(2001)[HRI_CdiTipoDiaPonto];(4)[HRI_CdiJornada];(0)[HRI_NuiOrdem];(7)
```

---

## 4. O que falta para implementar (não chutar)

Precisamos do **IdCampo (`ACP_CdiCampo`)** via F1 / `interface-consultar` objeto **2170** / SELECT em `Campos`:

1. `HRI_CdiJornada`  
2. `HRI_CdiTipoDiaPonto`  
3. `HRI_NuiOrdem`  
4. `HRI_OplDesativado`  
5. `HRI_CdiTipoDiaCalendario` — IdCampo **e** se é obrigatório na inclusão 19762  
6. `HOR_CosIdentificadorTabela` — IdCampo **e** se existe na inclusão 15932  
7. `HOR_OplDesativado` — IdCampo (se for emitir)

**Já ok para seguir sem F1:** DSR=**4**, Trabalho=**1**; capa horário 11470/11480/…; `HRI_CdiHorario`=**11545**.

Quando esses IdCampos chegarem, implementamos gerador + UI + protocolo + merge.
