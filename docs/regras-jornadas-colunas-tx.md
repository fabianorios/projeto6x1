# Regras — Jornadas e JornadasItens a partir de T–W

**Escopo:** só as duas primeiras camadas (29752 / 29762). Coluna **X** (Dias de Folga) fica para Horários/ciclo.  
**Política:** **sempre criar registros novos** — não reaproveitar / enquadrar em `JOR_CdiJornada` / Cos já existentes do Atual.  
**Fonte:** colunas T–W do quadro (`Entrada`, `Saída Almoço`, `Entrada Almoço`, `Saida`).  
**Atualizado:** 2026-12-07 (America/Sao_Paulo).  
**Status:** **aprovado / implementado** para **Jornadas + JornadasItens + quadro de conferência** (`exportRotina1215JornadasQuadro.ts`). Coluna **X** na conferência/alertas (não no Cos); **ID da jornada (CdiJornada)** editável na UI; Horários / ciclo ainda fora.

---

## Passo 1 — Jornada (29752)

| Regra | Detalhe |
|-------|---------|
| **1.1 Origem** | Uma jornada candidata por tupla distinta `(T, U, V, W)` preenchida (após normalizar `HH:MM`). |
| **1.2 Novidade** | Inclusão 1215 com **CdiJornada** e Cos **novos**. **Não** alterar jornadas já cadastradas; **não** mapear para códigos Atuais. |
| **1.3 Descrição** | `JOR_D1sJornada` = união das 4 colunas no estilo Apdata: `T U V W` (ex. `08:00 12:00 13:00 17:48`), ≤50 chars. **Fechado** — espaços, não `T–U / V–W`. Integral: `T W`. |
| **1.3a CdiJornada** | `JOR_CdiJornada` (45020) = **inteiro positivo informado pelo usuário** (coluna “ID da jornada” / “ID inicial” sequencial). Obrigatório no dicionário Campos; vínculo com itens. Unicidade no lote; vazio/inválido/duplicado → soft alerta e **não** emite 1215 até corrigir. |
| **1.3b Cos (eSocial)** | `JOR_CosIdentificadorTabela` (120531) = `JOR-{HHMM}-{HHMM}` do relógio externo (T…W), truncate **30** (varchar). **Não** é a chave de vínculo com JornadasItens — só identificador/eSocial. Continua emitido. |
| **1.4 Dedup** | Mesma tupla T–W → **uma** jornada (global; não por filial/CC/cargo/pessoa). |
| **1.5 Total previsto** | `JOR_HrdTotalHorasPrevistasTrab` = duração de trabalho `(U−T) + (W−V)` (não `W−T`). Formato `HH:MM:SS`. |
| **1.6 Sem almoço** | Se U e V vazios **mas** T e W preenchidos: descrição `T W` (ou `T–W`); total = `W−T` (com wrap se noturna); um único item no passo 2. |
| **1.7 Noturna** | `JOR_OplNoturna = 1` se a jornada **cruza a meia-noite** (qualquer segmento com fim &lt; início no relógio, ou W “antes” de T no dia civil) — ex. `20:00…03:00` e `22:00…06:00`. Caso contrário `0`. (Critério T=22:00 **substituído**.) |
| **1.8 Jornada vazia** | Sem base mínima (ex. T e W ausentes / tupla sem horários utilizáveis): **não gerar** 29752/29762; registrar **erro** em arquivo de log com localização (linha do quadro / colunas). |
| **1.9 Coluna X (folgas)** | Não entra no Cos da jornada, mas entra no **quadro de conferência/decisão**: contar dias de folga em `Dias de Folga`. Princípio: **2 folgas/semana**. Se `n_folgas < 2` → **alerta** (check do usuário). Se X vazio → alerta “folgas não informadas”. |

---

## Passo 2 — JornadasItens (29762)

| Regra | Detalhe |
|-------|---------|
| **2.1 Item 1** | Trabalho: início **T**, fim **U**, `JOI_NuiOrdem=1`, `JOI_CdiTipoJornada=1` (Trabalho). |
| **2.2 Item 2** | Trabalho: início **V**, fim **W**, ordem `2`, tipo Trabalho. |
| **2.3 Pai** | `JOI_CdiJornada` (45055) = **mesmo** `JOR_CdiJornada` numérico do passo 1 (não Cos). |
| **2.4 Intervalo (min)** | `intervalo_almoco_min = minutos(V − U)`. Ex.: U=12:00, V=13:00 → **60**. |
| **2.5 Onde grava o intervalo** | Nos **itens**, o almoço **não** é um 3º step de trabalho: é o **gap** entre fim do item 1 e início do item 2. Campo dedicado de “minutos de intervalo” **não** está no mapa 1215 atual do Turnocheck (só tipos/variações na capa `JOR_*`, ex. `JOR_CdiTipoIntervaloeSocial`). **Reflexo:** ou (a) o valor fica só como **consistência** (validar gap = minutos) + opcionalmente tipo eSocial na capa; ou (b) mapear IdCampo F1 se a tela do objeto 3061 tiver campo explícito de minutos — **confirmar no cliente**. |
| **2.6 Integral** | Só T e W → **um** item `T→W`; intervalo = 0 / não emitir. |
| **2.7 Ordem de arquivo** | Todas as **29752**, depois todas as **29762**. |

---

## Entrega do lote (fechado)

Dois artefatos por geração de jornadas/itens:

| Artefato | Papel |
|----------|--------|
| **1215** (`.txt`) | Importação Apdata: linhas **29752** depois **29762** (`45020` + Cos eSocial; steps com `45055` = mesmo Cdi). |
| **Protocolo / conferência** (CSV ou Excel) | Auditoria: **`id_jornada`** (CdiJornada), **`cos`** (eSocial), descrição `T U V W`, total, `OplNoturna`, intervalo, nº itens, linhas origem; seção de **erros**. Sem PII. |

Regra: o 1215 só contém jornadas válidas **com CdiJornada único**; rejeitadas / ID inválido aparecem **só** no protocolo/log (lote sem 1215 parcial se ID falhar).

**UI (fechado):** Passo 5 → Estrutura Apdata → passo Jornadas — botão **“Baixar 1215 + protocolo (quadro T–W)”** ao lado do download 1215 atual. Coluna **ID da jornada** + **ID inicial** (numeração sequencial).

**Conferência na UI (fechado):** divergências de escala / carga / folgas → **alerta** + check. ID vazio/inválido/duplicado → alerta que **bloqueia** 1215 até preencher. Só bloqueio duro de linha: jornada vazia/T–W inválido.

---

## Reflexos (consistência e riscos)

1. **Novos só:** próximo passo (Horários) liga ao Cos novo; ativos Atuais continuam no horário antigo até rebind explícito.  
2. **Total × itens:** se `(U−T)+(W−V)` ≠ `JOR_HrdTotalHorasPrevistasTrab`, a efetiva 3871/consistência de ponto tende a rejeitar ou apurar errado.  
3. **Intervalo × itens:** `V−U` tem de bater com o buraco entre item 1 e 2; se U≥V (mesmo dia), linha inválida.  
4. **Noturna:** critério = **cruza meia-noite** → `JOR_OplNoturna=1`; aritmética de segmentos com wrap.  
5. **Descrição vs itens:** os quatro horários da descrição têm de ser **os mesmos** T,U,V,W dos itens (amostra real Apdata: `08:00 12:15 13:15 17:48`).  
6. **X fora:** “Dias de Folga” não cria jornada; entra em `HorariosJornadas` depois.  
7. **Vazia / incompleta:** erro em **log** (linha + motivo); não emitir registro 1215 daquela jornada.  
8. **Volume:** dedup por T–W reduz centenas de linhas do quadro a dezenas de jornadas únicas.

---

## Exemplo (placeholder)

| T | U | V | W |
|---|---|---|---|
| 08:00 | 12:00 | 13:00 | 17:48 |

- **29752** `JOR_CdiJornada=1001` · Cos eSocial `JOR-0800-1748` · D1s `08:00 12:00 13:00 17:48` · total `08:48` · intervalo ref. **60** min.  
- **29762** `JOI_CdiJornada=1001` · (1) `08:00–12:00` · (2) `13:00–17:48`.
