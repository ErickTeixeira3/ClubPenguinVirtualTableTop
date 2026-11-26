// Restaura Firestore, Realtime Database e metadados de Auth a partir de um backup local,
// deixando o destino exatamente igual ao estado do backup (inclusive removendo documentos e
// coleções criados depois: members, invites, platformAdmins, appConfig, state/*, pastas novas,
// mídias da D-DER-9, pendingCosts e o espelho platformAdmins na raiz do RTDB).
//
// Simulação (dry-run) por padrão; exige --apply para gravar e --confirm-production para produção.
//
//   npm run restore:prod -- --target emulator --backup local-data/backups/<rótulo>
//   npm run restore:prod -- --target emulator --backup local-data/backups/<rótulo> --apply
//   npm run restore:prod -- --target production --confirm-production --backup <pasta> [--apply]
//
// Opções:
//   --backup <pasta>   (obrigatório)
//   --apply            executa as gravações (sem isso, apenas simula)
//   --dry-run          força modo simulação mesmo com --apply
//   --firestore-only   restaura apenas o Firestore (pula RTDB e Auth)
//   --skip-rtdb        pula a restauração do RTDB (mantém Firestore + Auth; usar com `firebase database:set`)
//   --skip-auth        pula a restauração de metadados do Auth (emailVerified/disabled)
//   --max-writes <n>   limite de segurança de escritas Firestore (padrão: 15000)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { verifyBackupDir } from "./backup-production.mjs";
import {
  decodeValue,
  readAllAuthUsers,
  readAllFirestoreDocuments
} from "../lib/snapshot.mjs";
import {
  TARGET_OPTIONS,
  connectAdmin,
  describeTarget,
  localDataDir,
  resolveTarget
} from "../lib/target.mjs";
import { DAILY_WRITE_LIMIT } from "../migrations/lib/runner.mjs";

const FIRESTORE_BATCH_LIMIT = 450;

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonicalize(value[k])])
    );
  }
  return value;
}

export async function runRestore({
  target,
  backupDir,
  apply = false,
  skipRtdb = false,
  skipAuth = false,
  maxWrites = DAILY_WRITE_LIMIT,
  connection = null,
  logDir = path.join(localDataDir, "migration-logs"),
  now = () => new Date()
}) {
  if (!backupDir) {
    throw new Error("Informe --backup <pasta> apontando para um backup válido.");
  }

  const resolvedBackupDir = path.resolve(backupDir);
  const { snapshot: backup } = verifyBackupDir(resolvedBackupDir);
  const owned = !connection;
  const conn = connection || connectAdmin(target);

  try {
    const currentDocs = await readAllFirestoreDocuments(conn.firestore);
    const backupDocs = backup.documents || {};

    const toDelete = Object.keys(currentDocs)
      .filter((docPath) => !Object.hasOwn(backupDocs, docPath))
      .sort((a, b) => {
        const depthDiff = b.split("/").length - a.split("/").length;
        return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
      });

    const toWrite = Object.entries(backupDocs).sort(([a], [b]) => a.localeCompare(b));
    const totalFirestoreWrites = toDelete.length + toWrite.length;

    if (totalFirestoreWrites > maxWrites) {
      throw new Error(
        `Restauração abortada: ${totalFirestoreWrites} escritas/exclusões no Firestore excedem o limite de segurança de ${maxWrites}.`
      );
    }

    // Valida e decodifica todos os documentos do backup ANTES de qualquer exclusão ou gravação,
    // evitando estado parcialmente apagado caso o arquivo esteja corrompido.
    const decodedWrites = toWrite.map(([docPath, encodedData]) => {
      try {
        return {
          ref: conn.firestore.doc(docPath),
          data: decodeValue(encodedData, conn.firestore)
        };
      } catch (err) {
        throw new Error(
          `Backup inválido em "${docPath}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    });

    let rtdbChanged = false;
    const backupDatabase = backup.database ?? null;
    if (!skipRtdb) {
      const currentDatabase = (await conn.database.ref("/").once("value")).val() ?? null;
      rtdbChanged =
        JSON.stringify(canonicalize(currentDatabase)) !==
        JSON.stringify(canonicalize(backupDatabase));
    }

    const authUpdates = [];
    let authMissingInTarget = 0;
    let authExtraInTarget = 0;
    if (!skipAuth && conn.auth && Array.isArray(backup.users)) {
      const currentUsers = await readAllAuthUsers(conn.auth);
      const currentByUid = new Map(currentUsers.map((u) => [u.uid, u]));
      const backupUids = new Set(backup.users.map((u) => u.uid));
      for (const currentUser of currentUsers) {
        if (!backupUids.has(currentUser.uid)) {
          authExtraInTarget += 1;
        }
      }
      for (const backupUser of backup.users) {
        const current = currentByUid.get(backupUser.uid);
        if (!current) {
          authMissingInTarget += 1;
          continue;
        }
        const patch = {};
        if (Boolean(current.emailVerified) !== Boolean(backupUser.emailVerified)) {
          patch.emailVerified = Boolean(backupUser.emailVerified);
        }
        if (Boolean(current.disabled) !== Boolean(backupUser.disabled)) {
          patch.disabled = Boolean(backupUser.disabled);
        }
        if (Object.keys(patch).length > 0) {
          authUpdates.push({ uid: backupUser.uid, patch });
        }
      }
    }

    if (apply) {
      for (let i = 0; i < toDelete.length; i += FIRESTORE_BATCH_LIMIT) {
        const batch = conn.firestore.batch();
        for (const docPath of toDelete.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
          batch.delete(conn.firestore.doc(docPath));
        }
        await batch.commit();
      }

      for (let i = 0; i < decodedWrites.length; i += FIRESTORE_BATCH_LIMIT) {
        const batch = conn.firestore.batch();
        for (const item of decodedWrites.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
          batch.set(item.ref, item.data);
        }
        await batch.commit();
      }

      if (!skipRtdb) {
        await conn.database.ref("/").set(backupDatabase);
      }

      if (!skipAuth && authUpdates.length > 0) {
        for (const item of authUpdates) {
          await conn.auth.updateUser(item.uid, item.patch);
        }
      }
    }

    const report = {
      target: describeTarget(target),
      backup: path.relative(process.cwd(), resolvedBackupDir),
      dryRun: !apply,
      applied: apply,
      firestore: {
        existingDocs: Object.keys(currentDocs).length,
        backupDocs: toWrite.length,
        toDelete: toDelete.length,
        toWrite: toWrite.length
      },
      rtdb: {
        skipped: skipRtdb,
        changed: rtdbChanged,
        restored: apply && !skipRtdb,
        backupBytes: Buffer.byteLength(JSON.stringify(backupDatabase))
      },
      auth: {
        skipped: skipAuth,
        usersToUpdate: authUpdates.length,
        usersUpdated: apply && !skipAuth ? authUpdates.length : 0,
        missingInTarget: authMissingInTarget,
        extraInTarget: authExtraInTarget
      },
      totalFirestoreWrites
    };

    if (apply && logDir) {
      fs.mkdirSync(logDir, { recursive: true });
      const stamp = now().toISOString().replace(/[:.]/g, "-");
      fs.writeFileSync(
        path.join(logDir, `${stamp}-restore-${target.kind}.json`),
        `${JSON.stringify(report, null, 2)}\n`,
        "utf8"
      );
    }

    return report;
  } finally {
    if (owned) {
      await conn.app.delete();
    }
  }
}

const isCliEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  const { values } = parseArgs({
    options: {
      ...TARGET_OPTIONS,
      backup: { type: "string" },
      apply: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      "firestore-only": { type: "boolean", default: false },
      "skip-rtdb": { type: "boolean", default: false },
      "skip-auth": { type: "boolean", default: false },
      "max-writes": { type: "string", default: String(DAILY_WRITE_LIMIT) },
      "log-dir": { type: "string" }
    }
  });

  const target = resolveTarget(values);
  const shouldApply = Boolean(values.apply) && !values["dry-run"];
  const skipRtdb = Boolean(values["firestore-only"] || values["skip-rtdb"]);
  const skipAuth = Boolean(values["firestore-only"] || values["skip-auth"]);
  const maxWrites = Number(values["max-writes"]);
  if (!Number.isInteger(maxWrites) || maxWrites <= 0) {
    throw new Error(`--max-writes inválido: ${values["max-writes"]}`);
  }

  console.log(
    `${shouldApply ? "Restaurando" : "Simulando restauração de"} ${describeTarget(target)}...`
  );
  const report = await runRestore({
    target,
    backupDir: values.backup,
    apply: shouldApply,
    skipRtdb,
    skipAuth,
    maxWrites,
    ...(values["log-dir"] ? { logDir: path.resolve(values["log-dir"]) } : {})
  });
  console.log(JSON.stringify(report, null, 2));
}
