# Diretrizes de Arquitetura, Engenharia de Dados e Governança — ClubPenguinVTT (v2)

Este documento é a **fonte única da verdade (Single Source of Truth)** para a arquitetura de software, modelagem de dados (Schema v2), segurança, regras de negócio, design system e **governança evolutiva** do **ClubPenguinVTT**.

> **Nota para Agentes de IA e Desenvolvedores:** Sempre que este documento for anexado a uma solicitação de correção de bug, alteração ou nova funcionalidade, **a Seção 1 é de cumprimento obrigatório antes de qualquer edição de arquivo**.

---

## 1. Protocolo Obrigatório para Futuras Correções e Novas Funcionalidades

O objetivo desta governança é impedir o retorno de código acoplado, duplicado, frágil ou fora de camada (*God Components*, regras duplicadas e "puxadinhas"), eliminando a necessidade de refatorações globais futuras.

### 1.1. Regra de Correção Estrutural (Zero "Puxadinhas")

Quando um erro, bug ou comportamento indesejado for relatado:

1. **Proibido remendo pontual ("puxadinha"):**
   - **Nunca** mascare sintomas com `if` defensivo isolado na UI, fallback silencioso (`|| "1d6"`, `|| 10`, `characters[0]`), cópia local de regra de negócio, estado duplicado (`ref + state`), `catch` vazio ou `setTimeout` arbitrário para esconder corrida.
2. **Diagnóstico da causa-raiz estrutural:**
   - Trace o fluxo completo atravessando as camadas (`components → hooks/contexts → services → infra/engines/domain` + `firestore.rules` / `database.rules.json` / `firestore.indexes.json`).
   - Identifique **qual camada é dona da invariante quebrada** e corrija o problema nessa autoridade única.
3. **Varredura horizontal do mesmo padrão:**
   - Antes de editar, busque em todo o repositório se o mesmo defeito estrutural existe em outros módulos (por exemplo: outros listeners DOM, outros formulários, outras coleções ou outras queries) e corrija a estrutura de forma consistente.
4. **Prova por teste:**
   - Escreva ou amplie um teste que reproduza o defeito (falharia antes da correção) e valide a correção + casos de borda.

### 1.2. Regra de Evolução Estrutural (Avaliar, Perguntar e Confirmar ANTES de Codificar)

Para **qualquer adição de funcionalidade ou modificação de comportamento atual**, o agente **DEVE parar e alinhar com o usuário ANTES de alterar o código**, seguindo estas etapas:

1. **Análise de Impacto sob 3 Lentes Obrigatórias:**
   - **Arquitetura de Software e Camadas:**
     - Quais camadas serão tocadas (`domain/`, `engines/`, `infra/`, `services/`, `hooks/`, `contexts/`, `components/`)?
     - A separação de responsabilidades é preservada (`npm run lint:layers` com 0 violações)?
     - Algum componente ou serviço passará a acumular duas responsabilidades ("X **e** Y") ou crescer acima de ~300 linhas sem justificativa? Se sim, propor a extração/decomposição já no desenho.
   - **Padrões de Projeto:**
     - Qual padrão oficial da Seção 3.2 acomoda a mudança de forma extensível (ex.: *Strategy/Registry* em vez de `if/else`, *Reducer* para estado de formulário/ferramenta, *Policy Object* para regras de acesso/turno, *Command* + *Saga* para mutações compostas, *Data Mapper* para persistência)?
   - **Arquitetura de Dados, Segurança e Cotas Spark:**
     - Qual entidade/coleção é a **autoridade única** do novo dado? Há projeções derivadas?
     - Que invariantes novas ou existentes são afetadas?
     - Exige mudança em `firestore.rules` ou `database.rules.json` (e novos testes adversariais no emulador)?
     - Exige nova consulta composta em `src/infra/queries.manifest.js` e índice em `firestore.indexes.json`?
     - Qual o impacto em leituras/escritas diárias no plano Spark (50k leituras / 20k escritas)?
     - Exige migração de dados existentes? Se sim, deve nascer em `scripts/migrations/` (idempotente sobre `scripts/migrations/lib/runner.mjs`, com `--dry-run` e auditoria em `scripts/migrations/audit-v2.mjs` reutilizando os validadores canônicos de `src/domain/models/`), **nunca** como código de migração/compatibilidade dentro de `src/`.
2. **Apresentação de Opções e Recomendação:**
   - Quando houver mais de uma forma válida de estruturar a feature, apresentar brevemente as opções (prós, contras e impacto estrutural) e indicar a recomendada.
3. **Perguntas e Confirmação Explícita (Template Obrigatório Pré-Código):**
   - Antes de editar qualquer arquivo em novas funcionalidades ou mudanças de comportamento, o agente deve responder com um resumo objetivo contendo:
     - **Diagnóstico / Objetivo:** qual fluxo muda e qual problema estrutural será resolvido;
     - **Opções de Implementação e Padrão de Projeto:** alternativas avaliadas e recomendação fundamentada na Seção 3.2;
     - **Impacto em Camadas, Dados, Segurança e Spark:** arquivos/camadas tocados, entidade autoritativa, regras (`firestore.rules`/`database.rules.json`), índices (`queries.manifest.js`/`firestore.indexes.json`), migração em `scripts/migrations/` (se houver) e impacto em leituras/escritas;
     - **Perguntas de Confirmação:** dúvidas objetivas de domínio, permissões, formato de dados e UX — aguardando aprovação explícita do usuário antes de iniciar a implementação.

### 1.3. Anti-Padrões Estritamente Proibidos

| Anti-padrão proibido | Caminho estrutural obrigatório |
| :--- | :--- |
| Importar `firebase/*` ou `src/infra/*` em `components/`, `hooks/`, `contexts/`, `domain/` ou `engines/` | Encapsular todo I/O em `src/services/` e adaptadores em `src/infra/`. |
| Colocar lógica de negócio, cálculos de RPG ou regras de permissão dentro de JSX | Implementar em `src/domain/` ou `src/engines/` (100% puro) e consumir via `services/`/`hooks/`. |
| Inferir tipo/ícone/alvo por nome, texto ou regex em runtime | Usar metadados explícitos (`roll.kind`, `icon`, `tokenId`, `characterId`, `type`). |
| Sobrescrever arrays inteiros de coleções concorrentes da ficha/chat | Usar mapas indexados por ID (`attributes`, `skills`, `abilities`, `inventory`, `rollGroups`, `appliedEffects`) e escrita por caminho de campo ou transação. |
| Gravar HP/MP/consumíveis por valor absoluto a partir de snapshot | Usar transação idempotente com delta relativo + `opId` em `recentOps`. |
| Deixar `catch` vazio, `.catch(() => {})`, `onError: () => {}` ou apenas `console.warn` em mutações | Lançar `AppError` nos serviços e exibir retorno via `notificationService` (`Toast`) nos hooks. |
| Usar `onWheel` em JSX chamando `e.preventDefault()` | Registrar listener nativo com `addEventListener("wheel", ..., { passive: false })` via callback ref/effect, filtrar com `shouldHandleWheelZoom` (`src/components/ui/wheelZoom.js`) e marcar áreas roláveis/interativas com `data-wheel-ignore="true"`. |
| Criar overlays/botões/diálogos manuais fora do Design System | Reutilizar `WindowModal`, `CPButton`, `ConfirmDialog`, `DebouncedField`, `SavingThrowFields`, `Toast`. |
| Adicionar textos explicativos em subtítulos ou antes de botões | Tratar regras exclusivamente no código; UI limpa. |
| Criar código de compatibilidade com schema antigo dentro de `src/` | Migrar dados uma única vez por script versionado em `scripts/migrations/`. |

### 1.4. Critério de Conclusão de Toda Alteração

Nenhuma tarefa é considerada concluída até que:
1. `npm run check` (`lint`, `lint:layers`, `check:indexes`, `test`, `test:rules`, `build`) termine com **0 erros e 0 avisos**.
2. Novas regras de negócio, regras de segurança ou fluxos concorrentes tenham testes dedicados (unitários e/ou emulador).
3. Se contratos de dados, camadas, índices ou regras mudarem, este `DIRETRIZES_ARQUITETURA.md` e `src/infra/queries.manifest.js` sejam atualizados na mesma entrega.
4. `git commit`, `git push`, `firebase deploy` e qualquer acesso à produção aguardem **autorização explícita do usuário**.

---

## 2. Princípios Inegociáveis da Arquitetura v2

1. **Plano Firebase Spark (Custo Zero / Client-Driven):**
   - Toda lógica de RPG, fórmulas, combate, compressão WebP e remoção de fundo por *Flood-Fill* roda no navegador, protegida por Security Rules rigorosas. Sem Cloud Functions, sem Firebase Storage pago e sem `media/*/chunks`.
   - Cotas gratuitas de referência: 50.000 leituras, 20.000 escritas e 20.000 exclusões/dia no Firestore.
2. **Arquitetura Híbrida Firestore + RTDB:**
   - **Firestore:** dados persistentes, estruturados e filtráveis por audiência (`campaigns`, `members`, `invites`, `characters`, `folders`, `notes`, `scenes`, `compendium`, `messages`, `media`, `state/turn`, `state/chat`, `pendingCosts`, `platformAdmins`, `appConfig/runtime`).
   - **RTDB:** estado tático de alta frequência e baixa latência sob `vtt_realtime/{campaignId}/`, separado em nós irmãos (`meta`, `presence`, `tokens`, `hiddenTokens`, `tokenSecrets`, `fog`, `drawings`, `pings`), sem `.read` ancestral na campanha.
3. **Escopo Multi-Campanha (`campaignId`) com Regra Distinta por Banco:**
   - **Firestore:** `campaignId` obrigatório no caminho **e** no payload de todo documento (validado nas regras como igual ao caminho), além de URLs (`?campaignId=...&sheetId=...`), canais multi-janela e chaves do `IndexedDB` (`${campaignId}:${mediaId}`).
   - **RTDB:** `campaignId` e `sceneId` vêm **exclusivamente do caminho** `vtt_realtime/{campaignId}/.../{sceneId}/...` e **não** são gravados dentro dos nós.
4. **Política de Exclusão (Soft Delete vs. Hard Delete) e Confirmações (U6 / U6a / D-2 / D-3):**
   - **Firestore** (`characters`, `folders`, `notes`, `scenes`, `compendium`, `messages`): a UI nunca usa `deleteDoc`; grava `isDeleted: true`, `deletedAt: serverTimestamp()`, `deletedBy: uid`. Restauração ocorre direto no banco (sem UI de lixeira). `media` é imutável e preservada (sem exclusão nem soft delete).
   - **Quem exclui (D-3):** cada jogador só faz soft delete do que é seu (`ownerId === auth.uid`); `editableBy` e `scope: "party"` concedem apenas edição. O Mestre exclui tudo e é o único que apaga mensagens do chat.
   - **Pastas (D-2):** excluir pasta pergunta se o usuário deseja **(a) mover itens e subpastas inteiras para a pasta pai** (preservando a hierarquia) ou **(b) ocultar tudo** (apenas o que o executor tem permissão para excluir, em lote atômico).
   - **RTDB** (`tokens`/`hiddenTokens`/`tokenSecrets`, `drawings`, `pings`): exclusão física (`remove()`).
   - **Confirmações (U6 / U6a):** obrigatória em todas as exclusões de entidades e itens internos da ficha, **exceto** excluir token, apagar desenhos selecionados e revelar/esconder áreas individuais de névoa. Os dois botões globais do Mestre (*Apagar Todos os Desenhos* e *Cobrir Tudo*) **pedem confirmação**.
5. **Identidade, Associação e Autoridade Única do Mestre (D-DER-1, D-DER-2, D-DER-7, D-DER-8):**
   - Estar autenticado é diferente de ser membro da campanha. Acesso exige `members/{uid}` no Firestore e `meta/members/{uid}: true` no RTDB.
   - Login exclusivamente por e-mail verificado (`email_verified == true`) ou Google; criação de campanhas restrita a `platformAdmins/{uid}`; revogação de membro/convite corta acesso imediatamente nos dois bancos.
   - O Mestre é exclusivamente `campaign.gmId` (espelhado em `meta/gmId`), sem nenhum e-mail fixo em código ou regras. "Visão Player" é apenas modo de UI, nunca fronteira de segurança.
6. **Autoridade Única de Dados e Projeção Ficha ↔ Token (U3 / D-DER-4 / A22):**
   - Classificação PC vs. NPC depende exclusivamente de `character.type` (`"pc" | "npc"`).
   - **PC:** a ficha no Firestore é a verdade universal para HP, MP, Defesa, nome, cor, imagem, `sizeInCells` e `showName`. Tokens de PC no RTDB são **projeções versionadas por `rev`**; edições feitas pelo token gravam na ficha e convergem nos tokens.
   - **NPC e Token Livre:** instâncias independentes no tabuleiro; Defesa, HP, MP e `showBarsToPlayers` vivem com autoridade em `tokenSecrets/{sceneId}/{tokenId}` (anti-spoiler).
7. **Modelo de Confiança de Rolagens (U2) e Anti-Spoiler (D-DER-3):**
   - Rolagens de dados e enfileiramento de assistências de aliados (`pendingCosts`) operam no modelo de confiança "entre amigos" (sem botão de confirmação manual na UI); valores rolados não são verificados no servidor. Em `firestore.rules`, a criação de `pendingCosts` exige vínculo atômico à mensagem fonte (`sender.uid == auth.uid`, `opId in roll.allyCostOps`), teto de custo (`<= 10000`) e ficha-alvo sendo **PC ativo e visível ao remetente** (`exists`, `isDeleted == false`, `type == 'pc'`, `canSeeResource`).
   - Em contrapartida, Defesa e HP de NPCs nunca chegam pela rede a quem não pode lê-los; avaliação de acerto é híbrida (local quando o atacante pode ler a Defesa; pendente para o cliente do Mestre quando não pode) e `appliedEffects` é exclusivo do Mestre.
8. **Fidelidade Visual e UI Limpa:**
   - Estilos inline consolidados + componentes base de `src/components/ui/` são a fonte da verdade visual. Proibido inserir textos explicativos em subtítulos, perto de botões ou em modais (feedback de erro via `Toast` ou diálogo de erro é permitido).
9. **Ambiente Seguro e Gates Operacionais:**
   - Desenvolvimento local roda **sempre contra os Emuladores Firebase** (`npm run dev` / `npm run dev:emu`). Produção em dev exige `npm run dev:prod` (`VITE_ALLOW_PRODUCTION=true`).
   - Nenhum `git commit`, `git push`, `firebase deploy` ou leitura/escrita em produção ocorre sem autorização explícita do usuário.

---

## 3. Arquitetura de Software, Camadas e Padrões de Projeto

### 3.1. Camadas e Regras de Dependência

```text
app/         →  (composição: pode importar todas as camadas)
components/  →  components/, hooks/, contexts/, domain/, engines/
hooks/       →  hooks/, contexts/, services/, domain/, engines/
contexts/    →  contexts/, hooks/, services/, domain/, engines/
services/    →  services/, infra/, domain/, engines/
engines/     →  engines/, domain/          [100% PURO]
domain/      →  domain/                    [100% PURO]
infra/       →  infra/, domain/, SDKs externos (firebase/*, APIs do navegador)
```

**Garantias automatizadas (`npm run check`):**
- `scripts/check-layers.mjs --strict`: garante 0 violações de dependência entre camadas (bloqueando também `export * as`, imports absolutos `/src/...` e `import(...)` dinâmico não-literal), 0 imports de `firebase/*`, `@firebase/*`, `firebase-admin` ou `infra/` fora de `services/` e `infra/`, 0 violações de pureza em `domain/` e `engines/` (proibidos React, Firebase, `window`, `document`, `localStorage`, `sessionStorage`, `indexedDB`, `Date.now`, `new Date`, `Math.random`, `crypto`, `performance.now`, `globalThis`) e 0 arquivos em diretórios fora da arquitetura-alvo.
- `.oxlintrc.json` + `oxlint --deny-warnings`: `no-empty: "error"`, `react/rules-of-hooks: "error"`, `react/only-export-components: "error"`, 0 avisos tolerados.

### 3.2. Padrões de Projeto Adotados

| Padrão | Onde vive | Finalidade |
| :--- | :--- | :--- |
| **Functional Core, Imperative Shell** | `src/domain/`, `src/engines/` (puro) vs. `src/services/` (I/O) | Regras de negócio 100% determinísticas e testáveis sem Firebase nem DOM. |
| **Ports & Adapters** | `src/infra/` (`firebase`, `mediaCache`, `crossWindowTransport`, `browserStorage`, `clock`, `ids`, `imageCompression`) | Isolar plataforma/SDKs e permitir testes com stubs/emuladores. |
| **Serviço por Agregado** | 25 módulos em `src/services/` (1 dono por escrita/agregado) | Eliminar escritas duplicadas e centralizar validação, `assertClientUpToDate()` e permissões. |
| **Data Mapper (`withConverter`)** | `src/infra/converters/` (`firestoreConverters.js`, `rtdbMappers.js`) | Normalização e aplicação de `domain/defaults.js` uma única vez na fronteira do banco. |
| **Command** | Métodos explícitos nos serviços (`applyResourceDelta`, `moveFolder`, `activateScene`, etc.) | Mutações nomeadas, auditáveis e cobertas por testes. |
| **Saga com Registro + Idempotência** | `operationRunner.js`, `combatService.js`, `allyCostService.js`, `transactions.js` | Mensagem `pending` (`opId`) + transações idempotentes (`recentOps` podado em 200) + recuperação automática. |
| **Projeção + Reconciliação (CQRS-lite)** | `tokenService.js`, `useBoardReconciliation.js`, `memberService.reconcileMirrors` | Uma autoridade por dado; cópias convergentes por `rev` monotônico ou reconciliação do Mestre. |
| **Strategy / Registry** | `src/components/chat/messageRenderers.js`, `engines/rolls/rollClassifier.js`, `src/components/canvas/toolRegistry.js`, `boardConstants.js` | Extensão de tipos de mensagem, rolagem e ferramentas do canvas sem `if/else` monolítico. |
| **State Machine / Reducer** | `useBoardTools.js`, `useNoteDraft.js`, `sheetFormReducers.js`, `compendiumReducer.js`, `sceneEditorReducer.js`, `tokenModalState.js` | Estado coeso de formulários, rascunhos e ferramentas sem dezenas de `useState`. |
| **Policy Object** | `src/domain/permissions.js`, `src/engines/turn/turnPolicy.js` + `TurnPolicyProvider` | Predicados únicos compartilhados entre UI, serviços e espelhados nas Security Rules; Modo de Turno trocável. |
| **Observer via Hooks** | `src/hooks/use*.js` e `src/contexts/*Provider.jsx` | Assinaturas (`onSnapshot`/`onValue`) com ciclo de vida React controlado, dependências estáveis e valores memorizados. |
| **Injeção de Dependências** | `clock`, `random`/`rng`, `firestoreDb`, `realtimeDb`, `TurnPolicyProvider` (`policy` prop) | Determinismo total nos testes unitários e de emulador. |

### 3.3. Árvore de Diretórios Atual (`src/`)

```text
src/
├── main.jsx
├── index.css / App.css
├── app/                              # Composição e roteamento de entrada (com React.lazy)
│   ├── App.jsx                       # Gate de Auth, VerifyEmail, RuntimeReloadGate, CreateCampaign, AccessDenied
│   ├── MainApp.jsx                   # Mesa principal (lazy modals + hooks de sessão)
│   └── StandaloneSheetApp.jsx        # Janela destacada (?campaignId=&sheetId=), assinaturas mínimas
├── infra/                            # Adaptadores de plataforma (ÚNICO lugar com SDK/APIs do navegador)
│   ├── firebase.js                   # Init Firebase + trava de emuladores por padrão em dev
│   ├── firestorePaths.js             # Caminhos canônicos Firestore v2
│   ├── rtdbPaths.js                  # Caminhos canônicos RTDB v2 (zero caminhos legados)
│   ├── queries.manifest.js           # Manifesto de todas as 23 consultas Firestore (validado por check:indexes junto a src/services/)
│   ├── converters/                   # firestoreConverters.js, rtdbMappers.js, index.js
│   ├── transactions.js               # Transações idempotentes Firestore/RTDB + pruneRecentOps (200)
│   ├── mediaCache.js                 # IndexedDB (conexão única, chave `${campaignId}:${mediaId}`) + deduplicação in-flight
│   ├── crossWindowTransport.js       # BroadcastChannel + fallback storage-event (A13)
│   ├── browserStorage.js             # Storage namespaced seguro (rejeita chave "default")
│   ├── pendingAvatarStore.js         # Avatar pendente de cadastro em sessionStorage isolado por UID
│   ├── imageCompression.js           # Compressão WebP adaptativa via Canvas (presets scene/token/avatar)
│   ├── clock.js                      # Relógio injetável + computeServerTime
│   └── ids.js                        # createId(prefix, { now, random }) + createDeterministicSaveId
├── domain/                           # PURO: contratos, constantes, defaults, audiência e permissões
│   ├── constants.js                  # CLIENT_VERSION, METERS_PER_CELL, CHAT_PAGE_SIZE, PING_LIFETIME_MS, enums congeladas, ID_PREFIXES, UNSAFE_KEYS
│   ├── defaults.js                   # Fonte única de valores padrão e factories puras
│   ├── errors.js                     # AppError + ERROR_CODES + validationOk/validationFail
│   ├── audience.js                   # computeAudience + assertAudience
│   ├── permissions.js                # Predicados únicos (canRead/canEdit/canDelete/canControlToken/canDeleteToken/canEditDrawing/canSeeSecret/...)
│   ├── speakerIdentity.js            # resolveSpeakerIdentity + toMessageSender
│   └── models/                       # 21 modelos v2 (normalize, validate, toDoc, fromDoc) + index.js
├── engines/                          # PURO: algoritmos de negócio (11 pacotes)
│   ├── formula/                      # normalize, variables, parser, evaluator (erros sinalizados)
│   ├── dice/                         # Parser NdX/kh/kl + RNG injetado
│   ├── rolls/                        # rollClassifier (estrutural), shortcutResolver (por id), damageComposer
│   ├── combat/                       # effectPipeline, targetResolution (por id), triggersAndAssists, savingThrow
│   ├── geometry/                     # coords, aoe (círculo/cone), hitTest, textBounds (com rotação)
│   ├── fog/                          # isPointRevealed, isTokenVisibleUnderFog, partitionTokensByFog
│   ├── folders/                      # buildFolderTree, collectDescendantFolderIds, validateFolderMove, getFolderDisplayPath
│   ├── journal/                      # sections, aliasMatcher (NFD + ignoredAliases), graph (por leitor)
│   ├── chat/                         # chatCommandParser (/r, /roll), chatPagination (seq + páginas fixas)
│   ├── compendium/                   # compendiumMapper + normalizeSkillKey/resolveUniqueSkillKey
│   └── turn/                         # turnState + turnPolicy (U1 congelado)
├── services/                         # I/O por agregado (25 módulos)
│   ├── authService.js                # Auth Google/E-mail, verificação, erros por code
│   ├── runtimeConfigService.js       # appConfig/runtime, bloqueio de escritas e guardas de reload
│   ├── campaignService.js            # Campanha ativa, nome e activeSceneId
│   ├── memberService.js              # members, invites, createCampaign, revokeMember, assignGM (4 passos), reconcileMirrors
│   ├── profileService.js             # Perfil do membro (ImageRef) e migração de avatar pendente
│   ├── presenceService.js            # presence/{uid}/{connId} (.info/connected, onDisconnect, kind main/sheet)
│   ├── visibilityService.js          # buildPlayerVisibilityQuery + subscribeVisibleCollection
│   ├── mediaService.js               # Upload WebP, leitura com cache IndexedDB, grantMediaAudience monotônico
│   ├── characterService.js           # Comandos atômicos, deltas/consumo transacionais, mapas por ID, rev
│   ├── compendiumService.js          # CRUD exclusivo do Mestre
│   ├── folderService.js              # Pastas unificadas (character/journal), move/transfer/delete em lote atômico
│   ├── journalService.js             # Notas v2, saveNoteDraft em writeBatch, clone e soft delete
│   ├── sceneService.js               # Cenas v2, validação de grid e activateScene (com reconciliação prévia)
│   ├── tokenService.js               # Tokens RTDB v2, tokenSecrets, projeção por rev, partição por névoa
│   ├── drawingService.js             # Desenhos RTDB v2, transformações multi-caminho atômicas
│   ├── pingService.js                # Pings/bolas de neve com ServerValue.TIMESTAMP + limpeza por expiração
│   ├── fogService.js                 # Névoa de guerra RTDB v2
│   ├── chatMessageService.js         # Mensagens v2, transação com state/chat, vista ao vivo e páginas congeladas
│   ├── combatService.js              # Sagas de combate, recuperação de pending, applyCombatEffect
│   ├── refereeService.js             # Árbitro do Mestre para hitEvaluation pending (D-DER-3)
│   ├── allyCostService.js            # Fila transacional pendingCosts (D-DER-3 / INT-13)
│   ├── operationRunner.js            # Primitivas de saga (pending → efeitos → committed/failed)
│   ├── turnService.js                # Persistência de state/turn (U1)
│   ├── crossWindowService.js         # Ponte de serviço para transporte multi-janela
│   └── notificationService.js        # Store reativo de notificações (Toast)
├── hooks/                            # 33 hooks reativos (assinam, selecionam, despacham ações + notifyError; inclui useSheetModalProps e decomposição de combate)
├── contexts/                         # 8 contextos (cada par *Context.js + *Provider.jsx com value memorizado)
│   ├── Auth*, Campaign*, Members*, Presence*, RuntimeConfig*, TargetSelection*, TurnPolicy*, CombatActions*
└── components/                       # UI por feature + base compartilhada
    ├── ui/                           # WindowModal, windowModalState.js, CPButton, ConfirmDialog, ConfirmDeleteModal, DebouncedField,
    │                                 # SavingThrowFields, CpSpeechBubble, Toast, assetUrl.js, wheelZoom.js, zLayers.js
    ├── auth/                         # LoginScreen + AuthErrorBanner, LoginForm, RegisterForm, ForgotPasswordForm, GoogleSignInButton, VerifyEmailScreen
    ├── layout/                       # AppShell, TopBar, TurnTracker, Dock, DockPopupArrow, QuickActionsHotbar, EmotePickerMenu, Sidebar, SidebarJournalList, PlayerProfileModal
    ├── canvas/                       # BoardViewport, toolRegistry (Strategy/Registry), useBoardInteractions, useBoardTokenActions, useBoardCamera (wheel passive:false), useBoardTools, useBoardHotkeys, useTokenDrag, useAoeDemarcation, useSnowballProjectiles, useTokenSpeech, BoardLeftToolbar + toolbar/*, BoardDrawingsLayer, BoardSelectionOverlay (+ BoardGridLayer), BoardMeasurementLayer, BoardAoeTemplateLayer, BoardPingsLayer, BoardTextEditor, BoardHud, BoardModals, FogOfWarCanvas, TokenSprite + TokenStatusRing/TokenHpBar/TokenQuickHpPopup/TokenQuickMenu, TokenModal + tokenModalState, ColorSwatchGrid, boardConstants
    ├── combat/                       # CombatModals, CombatModalShared, DamageRollModal, SavingThrowModal, SavingThrowCoordinator
    ├── chat/                         # ChatSidebarPanel, ChatPaginationBar, ChatComposer, QuickDiceRoller, messageRenderers, MessageHeader, MessageAvatar, TextMessageCard, EmoteMessageCard, SkillPingCard, RollMessageCard + useRollCardModel/TargetBadges/RollLines/SaveRequestButton/EffectApplyMenu
    ├── sheets/                       # CharacterSheetModal, PlayerCardLeftPanel, CharactersSidebarList + useCharacterTree/CharacterTreeView/FolderNode/CharacterRow/CreateEntryModal/MoveCharacterModal/SpawnTokenModal, SheetPermissionsPanel, HotbarSlotModal, RollIconModal, CpFlashIcons, CpIconPicker, CpSheetBadges, sheetConstants, reducers/sheetFormReducers, tabs/*
    ├── journal/                      # JournalWorkspace, JournalSidebarContext, JournalSidebar, ScopeTabs, FolderTree, InlineFolderForm, useJournalDragDrop, journalHelpers, JournalGraphWebView, NoteEditorModal, useNoteDraft, NoteInteractiveView, NoteSectionsEditor, NoteMetaFields, NoteSharePanel, NoteCloneSelect, LinkCardDialog, LinkedCardSpan, noteTypesUi
    ├── compendium/                   # CompendiumModal + compendiumReducer
    ├── scenes/                       # ScenesManagerModal, SceneList, SceneEditor, sceneEditorReducer, CampaignMapViewer
    └── gm/                           # GMPanelModal
```

### 3.4. Convenções Obrigatórias de Implementação

- **Erros:** serviços lançam `AppError(code, message, details)`. Hooks de ação capturam e chamam `notificationService.notifyError`. Nenhum componente engole erros de mutação.
- **IDs:** gerados exclusivamente via `src/infra/ids.js` usando `ID_PREFIXES` de `src/domain/constants.js` (ou determinísticos como `save_${saveId}`).
- **Tempo:** ordenação e expiração dependem exclusivamente do tempo do servidor (`serverTimestamp()` no Firestore; `ServerValue.TIMESTAMP` e `.info/serverTimeOffset` no RTDB).
- **Formulários:** um `useReducer` por formulário com valores iniciais vindos de `src/domain/defaults.js`.
- **Listeners DOM com `preventDefault()`:** usar `addEventListener(..., { passive: false })` via `useEffect` (e callback ref se o elemento montar condicionalmente), nunca prop JSX passiva (`onWheel`).
- **Code-splitting:** modais pesados e a janela destacada usam `React.lazy` + `Suspense` isolado; chunks vendor são divididos em `vite.config.js` (`rolldownOptions.output.codeSplitting.groups`).
- **Nomenclatura:** identificadores e arquivos em inglês; UI, documentação e mensagens de commit em português.

---

## 4. Modelo de Dados Canônico (Schema v2)

### 4.1. Tipo Comum `ImageRef`

Toda referência de imagem no sistema (membros, fichas, tokens, cenas, notas, remetentes de mensagem) usa o objeto canônico:

```json
{ "mediaId": "media_abc123", "url": null }
```

- No máximo **um** entre `mediaId` e `url` preenchido; `{ "mediaId": null, "url": null }` significa "sem imagem".
- `url`, quando presente, deve ser `http(s)://...` com menos de `2048` caracteres.

### 4.2. Cloud Firestore

Campos transversais em coleções de campanha: `campaignId` (igual ao `{campaignId}` do caminho), `createdAt` e `updatedAt` (tempo do servidor). Nas coleções com soft delete (`characters`, `folders`, `notes`, `scenes`, `compendium`, `messages`): `isDeleted` (`false` por padrão), `deletedAt` (`null`) e `deletedBy` (`null`).

| Caminho | Campos principais (Schema v2) | Autoridade / Observações |
| :--- | :--- | :--- |
| `platformAdmins/{uid}` | `uid`, `createdAt` | Escrita exclusiva via Admin SDK (`scripts/ops/set-platform-admin.mjs`), espelhada na raiz do RTDB. |
| `appConfig/runtime` | `minClientVersion`, `schemaVersion`, `updatedAt` | Escrita exclusiva via Admin SDK (`scripts/ops/set-runtime-config.mjs`). Leitura por autenticados; força recarga protegida se cliente < `minClientVersion`. |
| `campaigns/{c}` | `campaignId`, `name`, `gmId`, `activeSceneId`, `schemaVersion`, `createdAt`, `updatedAt` | Sem `players`, `authorizedUsers`, `authorizedEmails` ou `combatState`. |
| `campaigns/{c}/members/{uid}` | `uid`, `campaignId`, `displayName`, `avatar: ImageRef`, `activeCharacterId`, `joinedAt`, `updatedAt` | Sem `role`, `email` ou campos legados de avatar. O Mestre é `campaign.gmId`. |
| `campaigns/{c}/invites/{emailLower}` | `campaignId`, `email`, `defaultDisplayName`, `acceptedBy`, `createdAt`, `updatedAt` | Chave em minúsculas. `acceptedBy` passa de `null` → `uid` no lote atômico de entrada. |
| `campaigns/{c}/characters/{id}` | Ver §4.2.1 | Mapas indexados por ID + `rev` + `recentOps`. |
| `campaigns/{c}/folders/{id}` | `campaignId`, `domain` (`"character" \| "journal"`), `name` (sem `/`), `parentId`, `ownerId`, `scope`* (`"gm" \| "player" \| "party"`), `noteType`*, `visibleTo`, `editableBy`, `order`, soft delete (*apenas `journal`) | Hierarquia única por ID (U4). `domain` e `noteType` imutáveis. |
| `campaigns/{c}/notes/{id}` | Ver §4.2.2 | Campos derivados (`content`, `aliasesNormalized`, `mentionedNoteIds`) nunca persistidos. |
| `campaigns/{c}/scenes/{id}` | `campaignId`, `name`, `visibleTo`, `mapImage: { image: ImageRef, mimeType, widthPx, heightPx }`, `grid: { enabled, snapToGrid, cellSizePx (>=8), offsetX, offsetY, color, opacity }`, `fogDefaults: { enabled, defaultOpaque }`, `ambientAudio?`, soft delete | Sem `visibleToPlayers` nem `fogOfWar`. `mimeType` é `null` quando `mapImage.image.mediaId == null`. `fogDefaults.enabled` inicializa `fog/{sceneId}` no RTDB e atua como fallback quando ausente. |
| `campaigns/{c}/compendium/{id}` | `campaignId`, `type` (`"ability" \| "spell" \| "skill" \| "item"`), `name`, `category`, `icon`, `elementColor`, `visibleTo`, `cost: { resource, amount }`, `hitFormula`, `effectFormula`, `rollKind`, `trigger`, `effectType`, `range`, `aoe`, `savingThrow`, `bonus`, `attributeKey`, `description`, soft delete | Estruturas aninhadas canônicas; sem `visibleToPlayers` nem chaves planas legadas. |
| `campaigns/{c}/messages/{id}` | Ver §4.2.3 | `seq` sequencial ligado atomicamente a `state/chat`. |
| `campaigns/{c}/media/{id}` | `campaignId`, `category` (`"scene" \| "token" \| "avatar"`), `mimeType`, `widthPx`, `heightPx`, `byteLength`, `dataUrl` (`data:...`, `< 800000` bytes), `uploadedBy`, `visibleTo`, `createdAt` | Imutável após criação, exceto ampliação estritamente monotônica de `visibleTo`. Sem soft delete e sem subcoleção `chunks`. |
| `campaigns/{c}/state/turn` | `campaignId`, `active`, `round` (>=1), `activeTurnIndex`, `lockMovementOutsideTurn`, `lockActionsOutsideTurn`, `turnOrder[]`, `updatedAt` | Módulo isolado (U1). |
| `campaigns/{c}/state/chat` | `campaignId`, `lastSeq`, `lastMessageId` | Contador sequencial do chat (U5). Nunca assinado em tempo real; lido uma vez (`getDoc`) na entrada. |
| `campaigns/{c}/pendingCosts/{opId}` | `opId`, `campaignId`, `characterId`, `sourceMessageId`, `costs: { hp?, mp? }`, `itemId`, `createdBy`, `status` (`"pending" \| "applied" \| "failed"`), `appliedBy`, `appliedAt`, `createdAt` | Fila de custos de assistências de aliados (D-DER-3 / INT-13); `failed` encerra itens irrecuperáveis (ficha/item ausente ou `qty <= 0`). |

#### 4.2.1. Ficha (`campaigns/{c}/characters/{id}`)

```text
campaignId, type ("pc" | "npc"), ownerId, folderId|null, visibleTo[], editableBy[]
name, cardColor, level, xp, coins, defense, movementBudgetMeters
avatar: ImageRef
token: { image: ImageRef, sizeInCells, showName }
resources: { hp: { current, max }, mp: { current, max } }
attributes: { [key]: { key, label, value, order } }
skills:     { [key]: { key, name, attributeKey, bonus, order } }
abilities:  { [id]:  { id, name, icon, elementColor, cost: { resource, amount }, hitFormula, effectFormula,
                       trigger, effectType, rollKind, range: { type, distanceMeters },
                       aoe: { type, radiusMeters, coneAngleDeg },
                       savingThrow: { enabled, dcFormula, attributeKey, effectDescription }, description, order } }
inventory:  { [id]:  { id, name, icon, qty, elementColor, rollFormula, trigger, effectType, rollKind,
                       consumeOnUse, savingThrow, description, order } }
rollGroups: { [id]:  { id, name, order, rolls: { [rollId]: { id, order,
                       source: { type: "ability"|"skill"|"item"|"attribute"|"custom", id|null },
                       overrides: { name?, icon?, color? },
                       custom?: { hitFormula, effectFormula, rollKind, effectType, cost, savingThrow } } } } }
hotbar:     { "1".."9": { rollGroupId, rollId } | null }
biography, notes, rev (int), recentOps: { [opId]: timestampMs }
isDeleted, deletedAt, deletedBy, createdAt, updatedAt
```

- Chaves de `attributes` e `skills` são únicas entre si e não podem colidir com `RESERVED_FORMULA_KEYS` (`defesa`, `defense`, `hp`, `vida`, `mp`, `energia`, `nivel`).

#### 4.2.2. Nota do Diário (`campaigns/{c}/notes/{id}`)

```text
campaignId, scope ("gm" | "player" | "party"), ownerId, visibleTo[], editableBy[]
noteType ("character" | "lore" | "location" | "event" | "quest"), folderId|null
title, aliases[], ignoredAliases[], relatedNoteIds[], linkedCharacterId|null
sections: { [id]: { id, title, content, order } }
image: ImageRef, graphPosition: { x, y, pinned }, clonedFromNoteId|null, rev
isDeleted, deletedAt, deletedBy, createdAt, updatedAt
```

#### 4.2.3. Mensagem do Chat (`campaigns/{c}/messages/{id}`)

```text
campaignId, type ("text" | "emote" | "skill_ping" | "roll"), seq (int >= 1)
visibility ("public" | "gm_only"), visibleTo[]
sender: { uid, characterId|null, displayName, image: ImageRef }
status ("committed" | "pending" | "failed"), opId|null
content?, emote?: { icon, label? }, skillPing?: { ... }
roll?: {
  kind (ROLL_KINDS), title, icon, color, rolls[], costs[],
  targets: [{ tokenId, sceneId, characterId|null, label }],          // SEM defense
  hitEvaluation: { status: "pending"|"done"|"none", results: [{ tokenId, hit, crit, fumble }] },
  savingThrowRequest?: { id, targetCharacterId|null, targetTokenId, targetSceneId, dc, attributeKey, effectDescription, sourceName },
  respondsTo?: { messageId, saveId },
  secondary?: { formula, critFormula?, label, effectType, deferred, rolled },
  allyCostOps: [opId...],
  appliedEffects: { [opId]: { effectType, scaleMode, finalValue, targetTokenId, targetLabel, appliedBy, at } }
}
isDeleted, deletedAt, deletedBy, createdAt, updatedAt
```

### 4.3. Firebase Realtime Database (`vtt_realtime/{campaignId}`)

Nenhum nó do RTDB grava `campaignId` ou `sceneId` no payload (ambos vêm do caminho).

| Nó | Payload canônico | Observações |
| :--- | :--- | :--- |
| `platformAdmins/{uid}` *(raiz RTDB)* | `true` | Espelho Admin SDK usado no bootstrap de `meta/gmId`. |
| `meta/gmId` | `uid` | Autoridade do Mestre no RTDB. |
| `meta/pendingGm` | `uid` (ou ausente) | Handshake temporário do protocolo `assignGM`. |
| `meta/members/{uid}` | `true` | Espelho de associação. |
| `meta/invites/{emailKey}` | `true` | `.read: false`; `emailKey` = e-mail minúsculo com `.` → `,`. |
| `presence/{uid}/{connId}` | `{ kind: "main" \| "sheet", sheetId?, connectedAt }` | Uma entrada por aba/janela com `onDisconnect().remove()`. |
| `tokens/{sceneId}/{tokenId}` | `id`, `kind` (`"pc"\|"npc"\|"free"`), `characterId?`, `ownerId`, `controlledBy: { [uid\|"ALL"]: true }`, `layer` (`"map"\|"objects"\|"tokens"`), `hidden: false`, `label?`, `image?: ImageRef`, `x`, `y`, `sizeInCells` (`1..8`), `rotation`, `ringColor`, `showName`, `bars?: { hpCurrent?, hpMax?, mpCurrent?, mpMax? }`, `rev`, `updatedAt`, `updatedBy` | Visível a membros; nunca contém `defense` nem segredos de NPC. |
| `hiddenTokens/{sceneId}/{tokenId}` | Mesmo formato de `tokens/*` (`hidden` booleano) | Leitura e escrita **exclusivas do Mestre** (tokens ocultos manualmente ou NPCs/livres não controlados por jogadores sob a névoa). |
| `tokenSecrets/{sceneId}/{tokenId}` | `defense`, `showBarsToPlayers`, `hp?: { current, max }`, `mp?: { current, max }`, `recentOps?: { [opId]: ts }` | Autoridade de NPC e token livre. Leitura apenas pelo Mestre ou dono/controlador de token público. |
| `fog/{sceneId}` | `enabled`, `areas: { [areaId]: { id, op: "reveal"\|"hide", x, y, w, h, createdAt? } }`, `updatedAt` | Escrita exclusiva do Mestre. |
| `drawings/{sceneId}/{id}` | `id`, `type` (`"stroke"\|"rect"\|"circle"\|"text"`), `layer`, `authorId`, `authorName?`, `createdAt?`, `updatedAt?`, `updatedBy?` + campos do tipo (`stroke`: `color, width, points`; `rect`/`circle`: `strokeColor, strokeWidth, hasFill, fillColor?, x, y, w, h, rotation`; `text`: `text, fontSize, fontFamily, color, x, y, rotation`) | `layer` e `type` imutáveis para não-GM; criação de não-GM restrita a `layer: "tokens"`. |
| `pings/{sceneId}/{id}` | `id`, `authorId`, `kind` (`"ping"\|"snowball"`), `x`, `y`, `from?: { x, y }`, `color`, `createdAt` (`ServerValue.TIMESTAMP` == `now`) | Expira em `createdAt + PING_LIFETIME_MS` (`2200` ms). |

### 4.4. Consultas Compostas e Índices (`firestore.indexes.json`)

O manifesto `src/infra/queries.manifest.js` declara todas as **23 consultas** do aplicativo (15 compostas + 8 simples), cobertas por **13 índices compostos** em `firestore.indexes.json` e verificados automaticamente por `npm run check:indexes` (que também escaneia `src/services/` para acusar consultas compostas ausentes do manifesto):
- `characters`, `folders`, `notes`, `scenes`, `compendium`: `(isDeleted ASC, visibleTo CONTAINS)` (5 índices).
- `messages`:
  - `(visibleTo CONTAINS, isDeleted ASC, seq ASC)` e `(isDeleted ASC, seq ASC)` — chat paginado jogador e Mestre;
  - `(isDeleted ASC, roll.hitEvaluation.status ASC, seq ASC)` — fila do árbitro (`refereeService`);
  - `(visibleTo CONTAINS, sender.uid ASC, status ASC, seq ASC)` — recuperação de sagas `pending`;
  - `(visibleTo CONTAINS, isDeleted ASC, roll.savingThrowRequest.targetCharacterId ASC, seq ASC)` e `(isDeleted ASC, roll.savingThrowRequest.targetCharacterId ASC, seq ASC)` — pedidos de resistência na janela destacada;
  - `(visibleTo CONTAINS, roll.respondsTo.saveId ASC)` — verificação de resposta já existente para não-GM.
- `pendingCosts`: `(characterId ASC, status ASC)` — fila de custos de aliados por editor/dono.

> Toda nova consulta composta adicionada em qualquer serviço **deve** ser registrada em `src/infra/queries.manifest.js` e ter índice correspondente em `firestore.indexes.json` antes do deploy.

---

## 5. Invariantes de Dados e Domínio

1. **Audiência canônica:** `ownerId` sempre presente em `visibleTo` e `editableBy` (exceto `scope == "gm"`, onde `computeAudience` gera `visibleTo: []` e `editableBy: []` e apenas `isGM(campaignId)` concede acesso, preservando sigilo após `assignGM`). `"ALL"` em `visibleTo` indica público entre membros; `scope == "party"` ⇔ `"ALL"` em `visibleTo` e `editableBy`.
2. **Imutabilidade de propriedade e controle de acesso:** `ownerId` é obrigatório e imutável para não-GM (inclusive contra remoção). Alteração de `type`, `ownerId`, `visibleTo`, `editableBy` em fichas é exclusiva do Mestre; em notas/pastas, `visibleTo`/`editableBy`/`scope` pertencem apenas ao dono ou ao Mestre.
3. **Hierarquia de pastas sem ciclos:** pasta e pai compartilham `domain`; em `character`, toda subárvore compartilha `ownerId`; em `journal`, compartilha `(scope, noteType)` (e `ownerId` em `player`); `name` não pode conter `/`; ciclos bloqueados em `engines/folders` e `folderService`.
4. **Posicionamento compatível:** fichas e notas só podem referenciar `folderId` compatível com seu domínio, escopo, tipo e dono.
5. **`ImageRef` exclusivo:** nunca `mediaId != null && url != null`.
6. **Chaves de fórmula únicas:** `attributes.*.key` e `skills.*.key` não colidem entre si nem com `RESERVED_FORMULA_KEYS`.
7. **Audiência prévia de mídia:** antes de referenciar uma `mediaId` em recurso mais amplo (mensagem pública, token público, cena liberada, nota compartilhada), chama-se `mediaService.grantMediaAudience` (expansão monotônica). Mídias de tokens ocultos permanecem privadas até o token ser revelado.
8. **Convergência da projeção PC (`rev`):** projeções no RTDB exigem `newRev > oldRev` para não-GM; o cliente do Mestre reconcilia divergências no início da sessão e na ativação de cena.
9. **Unicidade de resposta de resistência:** ID determinístico `save_${saveId}`, bloqueado contra squatting (`!messageId.matches('^save_.*')` nas demais mensagens) e restrito ao responsável pela ficha-alvo ou Mestre.
10. **Idempotência de operações (`opId`):** toda mutação com `opId` já registrado em `recentOps` (podado em 200 entradas na mesma transação), `appliedEffects[opId]` ou `pendingCosts[opId].status == "applied"` é no-op seguro.
11. **Sequência monotônica do chat (`seq`):** cada mensagem recebe `seq = state/chat.lastSeq + 1` na mesma transação atômica que atualiza `state/chat.lastMessageId = messageId`; `seq` é imutável após a criação.

---

## 6. Contrato de Segurança (Security Rules)

Os arquivos normativos são [firestore.rules](firestore.rules) e [database.rules.json](database.rules.json), verificados continuamente pelos blocos adversariais **B1–B7** em `tests/rules/` (`npm run test:rules`).

### 6.1. Matriz de Permissões do Firestore

| Recurso | Ler | Criar | Atualizar | Excluir (hard) |
| :--- | :--- | :--- | :--- | :--- |
| `platformAdmins/{uid}` | Próprio `uid` | Nunca (Admin SDK) | Nunca | Nunca |
| `appConfig/runtime` | Autenticado | Nunca (Admin SDK) | Nunca | Nunca |
| `campaigns/{c}` | Membro | `platformAdmin` (`gmId == uid`, lote com `members/{uid}`, sem legados) | Mestre (`gmId` só troca para membro existente, sem legados) | Nunca |
| `members/{uid}` | Membro | Próprio: `platformAdmin` no bootstrap OU `email_verified` + convite pendente marcado `acceptedBy = uid` no mesmo lote | Próprio (só `displayName`, `avatar`, `activeCharacterId`, `updatedAt`) ou Mestre | Mestre (não pode apagar o próprio `gmId`) |
| `invites/{emailLower}` | Mestre ou convidado verificado do próprio e-mail | Mestre (`acceptedBy == null`) | Mestre, ou convidado verificado marcando apenas `acceptedBy = uid` no lote com `members/{uid}` | Mestre |
| `characters` | Mestre ou `visibleTo` | Membro (`ownerId == uid`, `type == "pc"`) ou Mestre | Dono/editor (domínio); `folderId` e soft delete só dono/Mestre; acesso/`type`/`ownerId` só Mestre | Mestre |
| `folders`, `notes` | Mestre ou `visibleTo` (`scope == "gm"` só Mestre) | Membro (`ownerId == uid`, escopo permitido) ou Mestre | Editor (conteúdo; A4 renomeia pasta); dono/Mestre (acesso, `parentId`, soft delete); exceção `getAfter` p/ D-2; `ownerId` imutável | Mestre |
| `scenes`, `compendium` | Mestre ou `visibleTo` | Mestre (validação v2 em `scenes`: `cellSizePx >= 8`, `ImageRef`, `fogDefaults`) | Mestre | Mestre |
| `messages` | Mestre ou `visibleTo` | Membro (`sender.uid == uid`, formato v2, `content <= 4000` chars, `appliedEffects` vazio, sem `defense`, vinculado a `state/chat`; `save_*` só responsável) | Remetente: `status` `pending → committed\|failed`; Mestre: `hitEvaluation` `pending → done`, `appliedEffects` monotônico, soft delete | Mestre |
| `media` | `get`: Mestre ou `visibleTo`; `list`: só Mestre | Membro (`uploadedBy == uid`, `dataUrl` `data:...` `< 800000`, `byteLength` > 0) | Ampliação monotônica de `visibleTo` (Mestre, `uploadedBy` ou membro da audiência atual) | Nunca (`chunks`: tudo `false`) |
| `state/chat` | Membro | Mestre/`platformAdmin` no bootstrap (`lastSeq == 0`) | Membro: `+1` em `lastSeq` e `lastMessageId` ligado à mensagem criada no mesmo lote/transação | Nunca |
| `state/turn` | Membro | Mestre ou `platformAdmin` no bootstrap | Mestre | Mestre |
| `pendingCosts/{opId}` | Mestre, criador ou editor/dono de `characterId` | Membro (`createdBy == uid`, `status == "pending"`, PC ativo e visível ao remetente, vinculado atomicamente à mensagem fonte) | Mestre ou editor/dono de `characterId`: `pending → applied` atomicamente com `characters/{characterId}.recentOps[opId]` ou `pending → failed` | Mestre |

### 6.2. Regras do Realtime Database

- **Sem `.read` ancestral:** nenhuma leitura é concedida em `vtt_realtime/$campaignId`; cada nó filho valida `meta/members/$uid === true` (e `meta/gmId === auth.uid` para `hiddenTokens` e leitura de cena de `tokenSecrets`).
- **Escritas granulares por campo em `tokens/$sceneId/$tokenId`:** controladores alteram `x`, `y`, `rotation`, `updatedAt`, `updatedBy`; campos de projeção (`label`, `image`, `bars`, `ringColor`, `showName`, `sizeInCells`, `rev`) exigem `newRev > oldRev`; campos administrativos (`controlledBy`, `kind`, `characterId`, `ownerId`, `layer`, `hidden`) são exclusivos do Mestre.
- **Exceção de transação em `tokenSecrets/$sceneId/$tokenId`:** `.write` no nó do token para suportar `runTransaction`, com `.validate` nos filhos bloqueando alteração de `defense`, `hp.max`, `mp.max`, `showBarsToPlayers` e presença de `hp`/`mp` por não-GM.
- **Validação total:** todo nó possui `.validate` de tipos, obrigatórios, limites simples de texto livre (`tokens.label` e `hiddenTokens.label` `<= 120` chars; `drawings.text` `<= 1000` chars, mantendo `drawings.points` sem teto rígido para traços longos) e `"$other": { ".validate": false }`.

---

## 7. Subsistemas e Contratos Arquiteturais

### 7.1. Identidade, Delegação do Mestre, Presença e Versão Mínima

- **Protocolo `assignGM` em 4 passos (`memberService.js`):** (1) Mestre grava `meta/pendingGm = targetUid` no RTDB; (2) atualiza `campaigns/{c}.gmId = targetUid` no Firestore; (3) grava `meta/gmId = targetUid` e limpa `meta/pendingGm` no RTDB; (4) se o passo 3 falhar, o novo Mestre conclui automaticamente via `completePendingGmTransfer` ao iniciar a sessão.
- **Reconciliação (`reconcileMirrors`):** executada pelo Mestre ao iniciar sessão para remover `meta/members`, `meta/invites` e `presence/{uid}` órfãos.
- **Presença por conexão (`presenceService.js`):** cada aba grava `presence/{uid}/{connId}` (`kind: "main"` ou `"sheet"` com `sheetId`) usando `.info/connected` e `onDisconnect().remove()`. Fechar a janela destacada não desconecta a mesa principal.
- **Controle de versão (`runtimeConfigService.js`):** assina `appConfig/runtime`; quando `CLIENT_VERSION < minClientVersion`, bloqueia novas escritas (`assertClientUpToDate()`) e exibe `RuntimeReloadGate` respeitando guardas de alterações não salvas (`registerUnsavedGuard`).

### 7.2. Pipeline de Mídia, Compressão e Cache

- **Presets WebP (`src/infra/imageCompression.js`):**
  - `scene`: máx. `2560px`, qualidade `0.82 → 0.55`, teto `680 KB` (`680 * 1024`).
  - `token`: máx. `256px`, qualidade `0.85 → 0.65`, teto `120 KB` (`120 * 1024`).
  - `avatar`: máx. `512px`, qualidade `0.80 → 0.60`, teto `200 KB` (`200 * 1024`).
  - A compressão roda uma única vez; prévia e upload reutilizam o mesmo objeto comprimido. Falha explicitamente com `AppError(OUT_OF_RANGE)` se exceder `maxBytes`.
- **Cache local (`src/infra/mediaCache.js`):** conexão única no `IndexedDB` (`cpvtt_media_cache`), chave estrita `${campaignId}:${mediaId}` e deduplicação de leituras concorrentes em voo.
- **Sprites (`TokenSprite.jsx`):** remoção de fundo sólido por *Flood-Fill* a partir das 4 bordas em Canvas offscreen com cache em memória.

### 7.3. Pastas Unificadas (U4 / D-2 / D-3 / D-DER-5)

- Fichas (`domain: "character"`) e Diário (`domain: "journal"`) compartilham a coleção `folders/`, o motor puro `src/engines/folders/` e o serviço atômico `src/services/folderService.js` (`writeBatch` limitado a 450 escritas).
- `CharactersSidebarList` exibe ao jogador `"Suas Fichas"` + seções `"Compartilhado — <Dono>"` (D-DER-5), só expondo pastas alheias que também estejam compartilhadas.

### 7.4. Diário v2 (`sections`, Aliases e Visão de Teia)

- Conteúdo estruturado em `sections` (mapa por ID com `order`); busca e grafo derivam texto e menções em memória por leitor (`src/engines/journal/`), respeitando `ignoredAliases` e anti-spoiler.
- `NoteEditorModal` opera sobre rascunho isolado (`useNoteDraft`); vínculos e negações ficam em staging e só persistem no save via `journalService.saveNoteDraft` em `writeBatch` atômico. Navegar com rascunho sujo exibe confirmação de 3 opções (*Salvar / Descartar / Cancelar* — D-DER-6).
- `JournalGraphWebView` usa listener `wheel` nativo `{ passive: false }` com `shouldHandleWheelZoom` (preservando rolagem no Painel de Inspeção Rápida via `data-wheel-ignore="true"` e ignorando gestos horizontais `deltaY === 0`) e bloqueia arraste de nós sem `canEditNote`.

### 7.5. Tabuleiro, Projeção U3 e Partição pela Névoa

- **Projeção U3:** toda edição de PC na ficha (ou ajuste rápido no token via `onAdjustPcResource`/`onSyncTokenToCharacter`) grava no Firestore incrementando `rev` e projeta imediatamente nos tokens que o autor pode gravar; tokens restantes convergem pelo `useBoardReconciliation` do Mestre (no início da sessão e na ativação de cena via `sceneService.activateScene`).
- **Partição pela Névoa (`reconcileSceneFogPartition`):** tokens com `hidden: true` (inclusive PCs) ou NPCs/livres sem controlador jogador sob área não revelada vivem em `hiddenTokens/` (invisíveis na rede para jogadores). Mover entre `tokens/` e `hiddenTokens/` é sempre atualização multi-caminho atômica.
- **Câmera (`useBoardCamera.js`):** listener nativo `wheel` com `{ passive: false }` anexado via callback ref `bindViewport`, filtrado pelo utilitário único `shouldHandleWheelZoom` (`src/components/ui/wheelZoom.js`) — ignora `deltaY === 0`, nós de texto dentro de áreas ignoradas, `textarea`, `.vtt-tool-flyout` e qualquer elemento sob `[data-wheel-ignore="true"]` (`WindowModal`, `BoardLeftToolbar`, flyouts, `BoardTextEditor` e `TokenQuickMenu`).
- **Desenhos e Pings:** transformações em grupo (`moveDrawings`, `rotateDrawings`) usam uma única atualização multi-caminho; pings expiram por `createdAt + PING_LIFETIME_MS` (`2200` ms) usando `.info/serverTimeOffset` e `onDisconnect().remove()`, sem `setTimeout` na aba emissora e com tick isolado em `BoardPingsLayer`.

### 7.6. Combate, Sagas, Árbitro (D-DER-3) e Custos de Aliados

- **Sagas (`operationRunner.js` + `combatService.js`):** rolagens com custo criam mensagem `pending` (`opId`) atomicamente com `state/chat`, aplicam custos/consumíveis em transação idempotente (`recentOps[opId]`) e marcam `committed`. `usePendingSagaRecovery` conclui sagas `pending` interrompidas ao reconectar sem cobrança dupla.
- **Avaliação Híbrida de Acerto (D-DER-3):** se o atacante pode ler a Defesa autoritativa de todos os alvos (ficha de PC visível ou `tokenSecrets` de NPC/livre que controla), avalia na hora (`status: "done"`). Caso contrário, cria com `status: "pending"`, e o `useRefereeLoop` do Mestre (apenas na janela principal) avalia via `refereeService.evaluatePendingMessage` sem gravar `defense` numérica na mensagem.
- **Custos de Assistências de Aliados (`allyCostService.js` + `useAllyCostsProcessor.js`):** quem rola o dano cria `pendingCosts/{opId}`; tanto o dono/editor da ficha aliada quanto o Mestre aplicam em transação única (`pendingCosts/{opId}` + `characters/{id}` com `recentOps`), vencendo quem executar primeiro sem desconto duplo.
- **Testes de Resistência (`SavingThrowCoordinator.jsx`):** coordenação exclusivamente pelo estado do servidor (`respondsTo.saveId` + presença `kind: "sheet"` para decidir se a janela destacada ou a principal exibe o modal), sem protocolos em `localStorage`.

### 7.7. Chat Paginado por `seq` (U5 / U5a)

- Páginas fixas de `CHAT_PAGE_SIZE = 50` mensagens: página *p* cobre `seq ∈ [(p - 1) * 50 + 1, p * 50]`.
- **Entrada:** `getDoc(state/chat)` calcula a página atual (`ceil(lastSeq / 50)` ou `1`), e um único listener assina `seq >= startSeq` dessa página (avançando automaticamente quando ela enche).
- **Histórico:** navegar para qualquer página antiga *p* executa `getDocs` pontual pelo intervalo de `seq` — gera leituras apenas para quem abriu, sem listener (página congelada).
- `useChatRolls` mantém `liveMessages` separado de `pageMessages` para que navegar no histórico não interrompa balões de fala nem pedidos automáticos de resistência.

### 7.8. Modo de Turno Isolado (U1 — Pontos de Extensão e Defeitos Congelados)

O Modo de Turno vive isolado em:
- Modelo/Estado puro: `src/domain/models/turnState.js`, `src/engines/turn/turnState.js`;
- Política injetável: `src/engines/turn/turnPolicy.js` (`createFrozenTurnPolicy`, `createPermissiveTurnPolicy`) e `src/contexts/TurnPolicyContext.js` / `TurnPolicyProvider.jsx`;
- Persistência e UI: `campaigns/{c}/state/turn`, `src/services/turnService.js`, `src/hooks/useTurnState.js`, `src/components/layout/TurnTracker.jsx`.

**Pontos de extensão para a futura reformulação:**
1. Tabuleiro (`useTokenDrag`) e Combate (`CombatActionsProvider`) consultam **exclusivamente** a interface `TurnPolicyContext` (`canMove`, `canAct`, `shouldConsumeAction`, `consumeMovement`, `consumeAction`) — trocar a mecânica de turnos não exige alterar o tabuleiro nem o fluxo de combate.
2. `TurnPolicyProvider` aceita uma `policy` customizada injetada (já coberto por teste de substituição).

**Defeitos intencionalmente congelados (U1):**
- Consumo de orçamento de movimento e ação ocorre somente no cliente do Mestre real (`isRealGM`).
- Desconto de `actionsRemaining` dispara apenas quando o Mestre real está na Visão Player (`isRealGM && viewAsPlayer`).
- `actionsMax: 0` é normalizado para `1` em `normalizeCombatant`.
- `advanceTurnInState` zera o orçamento do próximo combatente a cada turno e incrementa `round` automaticamente, sem confirmação.

**Insumo preservado para a reformulação futura (Decisão D-4):** manter registro temporário das ações tomadas por cada jogador durante a rodada, zerado apenas na **virada de rodada**, e exigir **confirmação explícita do Mestre** para encerrar/virar a rodada quando todos os combatentes tiverem agido.

### 7.9. Janela Destacada (`StandaloneSheetApp`)

- Acessada via `?campaignId=<id>&sheetId=<charId>`.
- Registra presença `kind: "sheet"` com `sheetId` e assina **apenas** campanha, membros, a ficha alvo (`subscribeCharacterById`), compêndio, tokens da cena ativa e a consulta estreita de pedidos de resistência daquela ficha (`useCharacterSavingThrows`).
- Não carrega Diário, Cenas, Chat paginado nem `DamageRollModal` (monta apenas `SavingThrowCoordinator` sob demanda).

---

## 8. Design System Atual, CSS e Escala de Camadas

### 8.1. Componentes Base Obrigatórios (`src/components/ui/`)

| Módulo | Uso obrigatório |
| :--- | :--- |
| `WindowModal.jsx` | Todos os overlays/modais (`variant`: `"light"`, `"cp"`, `"epf"`, `"bare"`, `portal` opcional, `data-wheel-ignore="true"`). |
| `CPButton.jsx` | Todos os botões `.cp-btn` (`variant`: `"default"`, `"gold"`, `"green"`, `"orange"`, `"epf"`). |
| `ConfirmDialog.jsx` | Confirmações destrutivas (U6/U6a) e diálogos de 2 ou 3 opções (ex.: D-DER-6). |
| `ConfirmDeleteModal.jsx` | Confirmação de exclusão de pasta (D-2: mover para o pai vs. ocultar tudo), construído sobre `ConfirmDialog`. |
| `DebouncedField.jsx` | Inputs/textareas com rascunho local, debounce de 400 ms, flush no `onBlur` e registro em `registerUnsavedGuard`. |
| `SavingThrowFields.jsx` | Configuração de Teste de Resistência (`enabled`, `dcFormula`, `attributeKey`, `effectDescription`). |
| `CpSpeechBubble.jsx` | Apresentação visual de balões de fala/emote (tempo gerenciado por `TokenSpeechBubble`). |
| `Toast.jsx` | Exibição global das notificações de erro/sucesso do `notificationService`. |
| `assetUrl.js` | `getAssetUrl(path)` obrigatório para qualquer asset em `public/` respeitando `BASE_URL`. |
| `wheelZoom.js` | `shouldHandleWheelZoom(event)` / `shouldIgnoreWheelEvent(event)` — filtro único de `wheel` não-passivo (`data-wheel-ignore="true"`, `Text` nodes, `deltaY === 0`). |
| `zLayers.js` | Constantes `Z_LAYERS` mapeadas para as variáveis `--z-*` de `src/index.css`. |

### 8.2. Escala Oficial de Camadas (`src/index.css` & `zLayers.js`)

```css
--z-board-canvas: 1;          /* Mapa, Grid, Desenhos, Tokens e Fog of War */
--z-workspace-journal: 12;    /* Workspace do Diário sobre o canvas */
--z-board-ui: 20;             /* Toolbar lateral do mapa, controles e régua */
--z-hud-bars: 40;             /* Barra superior, Sidebar direita e Dock inferior */
--z-hud-popovers: 120;        /* Menu de Emotes, Hotbar e Flyouts da Toolbar */
--z-modal-base: 1000;         /* Modais principais (Ficha, Cena, Compêndio, Painel GM) */
--z-modal-nested: 1250;       /* Submodais (Ícones, Hotbar, Pastas, Token) */
--z-modal-combat: 3500;       /* Modais prioritários de Combate (Dano, Resistência) */
--z-modal-note-editor: 5000;  /* Editor de Card do Diário e vínculo */
--z-portal-tooltip: 9000;     /* Popovers em Portal e RuntimeReloadGate */
```

Valores numéricos locais permanecem permitidos **apenas** dentro de contextos de empilhamento isolados (ex.: `BOARD_Z_LAYERS` dentro da superfície transformada do tabuleiro).

### 8.3. Identidade Visual Consolidada por Módulo

- **Autenticação (`LoginScreen` + forms):** fundo radial oceano `#004b94 → #001f44`, card azul `#0589de → #005098` (`border-radius: 28px`), bordas `#000c24`, Post-it inclinado (`rotate(-6deg)`, `#fff275 → #f0cd17`); cadastro em 2 colunas com moldura circular `230x230px`.
- **Ficha (`CharacterSheetModal` + `PlayerCardLeftPanel`):** Player Card colorido por `character.cardColor`, notch triplo superior, badge de nível, rodapé de Moedas e XP, gaveta direita clara e dock inferior cápsula (`.cp-inv-bottom-dock`).
- **Sidebar de Fichas (`CharactersSidebarList`):** fundo `#ffffff`, árvore recolhível por dono, indentação `border-left: 2px solid #e2e8f0` e indicador online.
- **Diário e Teia (`JournalWorkspace` + `JournalGraphWebView`):** sidebar escura `290px` (`#0b1d33 → #071322`) + Visor EPF `#07131e` com arestas `#00f0ff` (diretas) e `#ffcc00` tracejado (aliases).
- **Cursor da Bola de Neve:** `--cp-snowball-cursor` resolvido em runtime via `getAssetUrl` no `AppShell` (fallback `crosshair`).
