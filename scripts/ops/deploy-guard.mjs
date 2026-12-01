// Guarda de deploy em produção (OPS-4):
// Impede `firebase deploy` acidental/irrestrito, exige `--account`, `--only` permitido,
// `--confirm-deploy` e ausência de variáveis de emulador, e executa `npm run check` (inclui `build`)
// antes de chamar `npx firebase deploy --only <alvos> --account <conta>`.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const ALLOWED_DEPLOY_TARGETS = new Set([
  "hosting",
  "firestore:rules",
  "firestore:indexes",
  "database",
  "firestore"
]);

const EMULATOR_ENV_VARS = [
  "FIRESTORE_EMULATOR_HOST",
  "FIREBASE_DATABASE_EMULATOR_HOST",
  "FIREBASE_AUTH_EMULATOR_HOST"
];

export const SAFE_DEPLOY_GUIDE = [
  "Roteiro seguro de deploy:",
  "  1. Índices: npm run deploy -- --only firestore:indexes --account <conta> --confirm-deploy",
  "  2. Regras:  npm run deploy -- --only firestore:rules,database --account <conta> --confirm-deploy",
  "  3. Hosting: npm run deploy -- --only hosting --account <conta> --confirm-deploy",
  "  (Opcional: adicione --dry-run para validar argumentos e listar comandos sem publicar.)"
].join("\n");

export function parseDeployGuardArgs(argv, env = process.env) {
  const leaked = EMULATOR_ENV_VARS.filter((name) => Boolean(env?.[name]));
  if (leaked.length > 0) {
    throw new Error(
      `Deploy recusado: variáveis de emulador ativas no ambiente (${leaked.join(", ")}).`
    );
  }

  const { values } = parseArgs({
    args: argv,
    options: {
      account: { type: "string" },
      only: { type: "string" },
      "confirm-deploy": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false }
    }
  });

  const account = typeof values.account === "string" ? values.account.trim() : "";
  if (!account) {
    throw new Error(
      `Deploy recusado: informe --account <conta>.\n\n${SAFE_DEPLOY_GUIDE}`
    );
  }

  const rawOnly = typeof values.only === "string" ? values.only.trim() : "";
  const targets = rawOnly
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  if (targets.length === 0) {
    throw new Error(
      `Deploy recusado: informe --only <alvos> (permitidos: ${[...ALLOWED_DEPLOY_TARGETS].join(", ")}).\n\n${SAFE_DEPLOY_GUIDE}`
    );
  }

  const invalidTargets = targets.filter((target) => !ALLOWED_DEPLOY_TARGETS.has(target));
  if (invalidTargets.length > 0) {
    throw new Error(
      `Deploy recusado: alvo(s) não permitido(s) em --only (${invalidTargets.join(", ")}). Permitidos: ${[...ALLOWED_DEPLOY_TARGETS].join(", ")}.\n\n${SAFE_DEPLOY_GUIDE}`
    );
  }

  if (!values["confirm-deploy"]) {
    throw new Error(
      `Deploy recusado: exige autorização explícita via --confirm-deploy.\n\n${SAFE_DEPLOY_GUIDE}`
    );
  }

  const normalizedOnly = [...new Set(targets)].join(",");
  const dryRun = Boolean(values["dry-run"]);

  return {
    account,
    only: normalizedOnly,
    targets: [...new Set(targets)],
    dryRun,
    commands: [
      ["npm", ["run", "check"]],
      ["npx", ["firebase", "deploy", "--only", normalizedOnly, "--account", account]]
    ]
  };
}

function runCommand(bin, args) {
  const result = spawnSync(bin, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: process.env
  });
  return result.status ?? 1;
}

const isCliEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  try {
    const plan = parseDeployGuardArgs(process.argv.slice(2), process.env);
    if (plan.dryRun) {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      for (const [bin, args] of plan.commands) {
        const status = runCommand(bin, args);
        if (status !== 0) {
          process.exitCode = status;
          break;
        }
      }
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
