# Club Penguin VTT

Mesa virtual (VTT) em **React 19 + Vite 8** sobre **Firebase (plano Spark)**: Cloud Firestore para dados persistentes (Schema v2), Realtime Database para estado tático de alta frequência do tabuleiro e Firebase Auth.

> **Documentação normativa:** consulte [DIRETRIZES_ARQUITETURA.md](DIRETRIZES_ARQUITETURA.md) antes de qualquer correção ou nova funcionalidade (arquitetura em camadas, schema v2, Security Rules, Design System e protocolo obrigatório de evolução estrutural).

---

## Requisitos

- **Node.js >= 24.12** (`@firebase/rules-unit-testing` declara `>=24.12`).
- **Java >= 21** (emuladores do Firestore e do Realtime Database).
- `npm install` instala todas as dependências, incluindo `firebase-tools`, `vitest` e `oxlint`.

---

## Desenvolvimento Local (Emuladores)

Por padrão, o ambiente de desenvolvimento conecta **exclusivamente aos Emuladores do Firebase** usando `.env.emulator` (versionado, sem segredos, projeto `demo-cpvtt`).

Em dois terminais:

```bash
npm run emulators   # Auth :9099, Firestore :8085, RTDB :9000, UI em http://127.0.0.1:4000
npm run dev         # alias para `npm run dev:emu` — app em http://localhost:5173
```

Para semear os emuladores com um snapshot local (em `local-data/snapshots/`, ignorado pelo git):

```bash
npm run seed:emu                          # carrega o snapshot mais recente
npm run seed:emu -- --snapshot <pasta>    # ou um snapshot específico
```

- O seed substitui o estado dos emuladores preservando os mesmos UIDs.
- Contas de e-mail/senha recebem a senha local `pinguim123` (personalizável com `--password`).
- Contas Google são autenticadas pelo fluxo simulado do Auth Emulator.

### Execução excepcional contra produção

```bash
npm run dev:prod
```

Apenas `dev:prod` define `VITE_ALLOW_PRODUCTION=true` e lê `.env` (não versionado). Fora dele, o app em modo dev recusa iniciar apontado para a produção. O `npm run build` não é afetado.

---

## Testes e Verificação de Qualidade

| Comando | O que executa |
| :--- | :--- |
| `npm run lint` | `oxlint --deny-warnings` (0 erros e 0 avisos; inclui `no-empty`, `rules-of-hooks`, `only-export-components`). |
| `npm run lint:layers` | `scripts/check-layers.mjs --strict` (valida dependências entre camadas, SDK restrito a `services/`/`infra/` e pureza de `domain/`/`engines/`). |
| `npm run check:indexes` | `scripts/check-indexes.mjs` (valida todas as consultas de `src/infra/queries.manifest.js` contra `firestore.indexes.json` e `firebase.json`, além de escanear `src/services/`). |
| `npm run test` | Testes unitários, de caracterização, regressão e componentes (Vitest + jsdom, sem emulador). |
| `npm run test:coverage` | Suíte unitária com relatório de cobertura (`coverage/`). |
| `npm run test:rules` | Security Rules (Firestore + RTDB, blocos B1–B7 e payloads reais dos serviços) e testes de concorrência/scripts em emuladores isolados (`firebase.test.json`, projeto `demo-cpvtt-test`, portas 19099/18085/19000). |
| `npm run build` | Build de produção Vite com code-splitting (`dist/`). |
| `npm run check` | Pipeline completo: `lint` → `lint:layers` → `check:indexes` → `test` → `test:rules` → `build`. |

### Organização de `tests/`

- `tests/unit/` — testes unitários de `domain/`, `engines/`, `infra/`, `services/`, `components/` e `scripts/`.
- `tests/characterization/` — testes de caracterização de comportamentos preservados (incluindo Modo de Turno U1).
- `tests/regression/` — regressões críticas de UI, visibilidade, combate e cenas.
- `tests/rules/` — testes adversariais de `firestore.rules` e `database.rules.json` organizados por domínio (`*.rules.test.js`, incluindo `services-payloads.rules.test.js`).
- `tests/emulator/` — testes de transações concorrentes, scripts operacionais, backup/restauração e auditoria/migração pontual (`M012` / `audit-v2`).
- `tests/tooling/` — ambiente de desenvolvimento, camadas (`check-layers.test.js`) e contratos estáticos.
- `tests/support/` — auxiliares de teste (`fakeFirebase`, `sourcePin`).

---

## Scripts Operacionais

Todos os scripts que acessam o banco exigem `--target emulator` ou `--target production` (sem alvo padrão) e operam em `--dry-run` por padrão (`--apply` explícito para gravar).

- **Produção** exige sempre: autorização explícita do usuário, flag `--confirm-production` e credencial Admin SDK via `GOOGLE_APPLICATION_CREDENTIALS` apontando para uma chave **fora do repositório** (ou ADC). Os scripts abortam se detectarem variáveis de emulador junto de `--target production`.
- Trava por execução (`--max-writes 15000` em `restore-production.mjs` e `scripts/migrations/lib/runner.mjs`): aborta uma execução individual antes de exceder `15.000` escritas (proteção das cotas Spark; não é um contador diário global).
- Logs e snapshots locais ficam em `local-data/` (no `.gitignore`, pois contêm dados pessoais).

| Comando | Finalidade |
| :--- | :--- |
| `npm run export:prod -- --target production --confirm-production` | Snapshot somente leitura (Firestore, RTDB e Auth) em `local-data/snapshots/`. |
| `npm run backup:prod -- --target production --confirm-production --label <rotulo>` | Backup completo com verificação automática de integridade (`manifest.counts`) em `local-data/backups/<rotulo>/`. |
| `npm run restore:prod -- --target <alvo> --backup <pasta> [--apply]` | Restaura Firestore (via diff canônico e lotes fatiados abaixo de 8 MiB, com backup automático prévio em `--apply`), RTDB e flags Auth exatamente ao estado do backup (suporta `--skip-rtdb` e `--firestore-only`). |
| `node scripts/migrations/audit-v2.mjs --target <alvo>` | Auditoria somente leitura do Schema v2 usando os validadores canônicos de `src/domain/models/`. |
| `node scripts/migrations/M012-gm-audience-cleanup.mjs --target <alvo> [--apply]` | Migração pontual idempotente de saneamento de audiências de GM e `folderId`. |
| `node scripts/ops/set-runtime-config.mjs --target <alvo> --min-client-version <semver> --schema-version 2 [--apply]` | Atualiza `appConfig/runtime` para controle de versão mínima de cliente. |
| `node scripts/ops/set-platform-admin.mjs --target <alvo> --uid <uid> [--remove] [--apply]` | Concede (ou revoga com `--remove`) papel de administrador da plataforma (`platformAdmins/{uid}` no Firestore + espelho no RTDB). |

---

## Roteiro de Deploy, Backup e Rollback

> **Atenção:** todo comando da Firebase CLI contra produção exige `--account <conta>` e autorização explícita do usuário. Nunca registre e-mails de conta nem caminhos de chaves em arquivos versionados. O script `npm run deploy` executa a trava `scripts/ops/deploy-guard.mjs` exigindo `--account`, `--only`, `--confirm-deploy` e `npm run check`.

### Deploy rotineiro

1. Garantir `npm run check` verde (`0` erros e `0` avisos).
2. Se houver novos índices em `firestore.indexes.json`, publicar os índices primeiro e aguardar estado `READY`:
   ```bash
   npx firebase deploy --only firestore:indexes --account <conta>
   ```
3. Se houver alterações em regras, publicar regras:
   ```bash
   npx firebase deploy --only firestore:rules,database --account <conta>
   ```
4. Gerar build e publicar Hosting:
   ```bash
   npm run build
   npx firebase deploy --only hosting --account <conta>
   ```
5. Se a mudança exigir atualização obrigatória dos clientes abertos, elevar `CLIENT_VERSION` em `src/domain/constants.js` e atualizar `appConfig/runtime` com `node scripts/ops/set-runtime-config.mjs --target production --confirm-production --min-client-version <semver> --apply`.

### Backup e Rollback

1. Gerar backup verificado antes de mudanças críticas:
   ```bash
   npm run backup:prod -- --target production --confirm-production --label pre-deploy-YYYY-MM-DD
   ```
2. Para restaurar Firestore + Auth + RTDB a partir de um backup (somente sem usuários ativos):
   ```bash
   npm run restore:prod -- --target production --confirm-production --backup <pasta> --apply
   ```
   *(Para restaurar apenas Firestore + Auth mantendo o RTDB intacto, adicione `--skip-rtdb`.)*
3. Republicar regras e build do commit anterior, se necessário.
4. **Com usuários ativos em produção:** evitar rollback destrutivo de dados — corrigir para a frente (*roll-forward*).
