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
//   --backup <pasta>               (obrigatório)
//   --apply                        executa as gravações (gera backup automático antes de mutar)
//   --dry-run                      força modo simulação mesmo com --apply
//   --allow-target-mismatch        permite restaurar backup de outro source/projectId
//   --pre-restore-backup-dir <dir> pasta raiz para o backup automático pré-restauração
//   --firestore-only               restaura apenas o Firestore (pula RTDB e Auth)
//   --skip-rtdb                    pula a restauração do RTDB (mantém Firestore + Auth; usar com `firebase database:set`)
//   --skip-auth                    pula a restauração de metadados do Auth (emailVerified/disabled)
//   --max-writes <n>               limite de segurança de escritas Firestore (padrão: 15000)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runBackup, verifyBackupDir } from "./backup-production.mjs";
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

export const DAILY_WRITE_LIMIT = 15000;
export const FIRESTORE_BATCH_LIMIT = 450;
export const FIRESTORE_BATCH_MAX_BYTES = 8 * 1024 * 1024;

export function canonicalize(value) {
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

export function estimateFirestoreWriteBytes(docPath, encodedData) {
  return (
    Buffer.byteLength(String(docPath), "utf8") +
    Buffer.byteLength(JSON.stringify(encodedData), "utf8") +
    256
  );
}

export function estimateFirestoreDeleteBytes(docPath) {
  return Buffer.byteLength(String(docPath), "utf8") + 128;
}

export function chunkWriteOperations(
  operations,
  { maxOps = FIRESTORE_BATCH_LIMIT, maxBytes = FIRESTORE_BATCH_MAX_BYTES } = {}
) {
  if (!Number.isInteger(maxOps) || maxOps <= 0) {
    throw new Error(`maxOps inválido para WriteBatch: ${maxOps}`);
  }
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error(`maxBytes inválido para WriteBatch: ${maxBytes}`);
  }

  const batches = [];
  let current = { ops: [], bytes: 0 };

  for (const op of operations) {
    const opBytes = Number(op?.bytes);
    if (!Number.isFinite(opBytes) || opBytes <= 0) {
      throw new Error(
        `Tamanho inválido (${op?.bytes}) na operação "${op?.docPath ?? "desconhecido"}".`
      );
    }
    if (opBytes > maxBytes) {
      throw new Error(
        `Operação em "${op.docPath}" (${opBytes} bytes) excede o limite de lote de ${maxBytes} bytes.`
      );
    }

    if (
      current.ops.length > 0 &&
      (current.ops.length >= maxOps || current.bytes + opBytes > maxBytes)
    ) {
      batches.push(current);
      current = { ops: [], bytes: 0 };
    }

    current.ops.push(op);
    current.bytes += opBytes;
  }

  if (current.ops.length > 0) {
    batches.push(current);
  }

  return batches;
}

function resolveUniquePreRestoreDir(rootDir, stamp, targetKind) {
  const baseName = `pre-restore-${stamp}-${targetKind}`;
  let candidate = path.join(rootDir, baseName);
  let suffix = 1;
  while (fs.existsSync(path.join(candidate, "manifest.json"))) {
    candidate = path.join(rootDir, `${baseName}-${suffix}`);
    suffix += 1;
  }
  return candidate;
}

export async function runRestore({
  target,
  backupDir,
  apply = false,
  skipRtdb = false,
  skipAuth = false,
  allowTargetMismatch = false,
  maxWrites = DAILY_WRITE_LIMIT,
  connection = null,
  preRestoreBackupRoot = path.join(localDataDir, "backups"),
  logDir = path.join(localDataDir, "migration-logs"),
  now = () => new Date()
}) {
  if (!backupDir) {
    throw new Error("Informe --backup <pasta> apontando para um backup válido.");
  }

  const resolvedBackupDir = path.resolve(backupDir);
  const { snapshot: backup } = verifyBackupDir(resolvedBackupDir, {
    expectedTarget: target,
    allowTargetMismatch
  });
  const owned = !connection;
  const conn = connection || connectAdmin(target);

  try {
    const currentDocs = await readAllFirestoreDocuments(conn.firestore);
    const backupDocs = backup.documents || {};

    // Valida e decodifica todos os documentos do backup ANTES de planejar lotes ou excluir qualquer dado,
    // evitando estado parcialmente apagado caso o arquivo esteja corrompido.
    const backupEntries = Object.entries(backupDocs).sort(([a], [b]) => a.localeCompare(b));
    const decodedEntries = backupEntries.map(([docPath, encodedData]) => {
      try {
        const data = decodeValue(encodedData, conn.firestore);
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          throw new Error("o documento decodificado não é um objeto válido.");
        }
        return {
          docPath,
          encodedData,
          ref: conn.firestore.doc(docPath),
          data
        };
      } catch (err) {
        throw new Error(
          `Backup inválido em "${docPath}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    });

    let unchangedCount = 0;
    const writeOps = [];
    for (const entry of decodedEntries) {
      if (
        Object.hasOwn(currentDocs, entry.docPath) &&
        JSON.stringify(canonicalize(currentDocs[entry.docPath])) ===
          JSON.stringify(canonicalize(entry.encodedData))
      ) {
        unchangedCount += 1;
        continue;
      }
      writeOps.push({
        docPath: entry.docPath,
        ref: entry.ref,
        data: entry.data,
        bytes: estimateFirestoreWriteBytes(entry.docPath, entry.encodedData)
      });
    }

    const toDelete = Object.keys(currentDocs)
      .filter((docPath) => !Object.hasOwn(backupDocs, docPath))
      .sort((a, b) => {
        const depthDiff = b.split("/").length - a.split("/").length;
        return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
      });
    const deleteOps = toDelete.map((docPath) => ({
      docPath,
      ref: conn.firestore.doc(docPath),
      bytes: estimateFirestoreDeleteBytes(docPath)
    }));

    const totalFirestoreWrites = deleteOps.length + writeOps.length;
    if (totalFirestoreWrites > maxWrites) {
      throw new Error(
        `Restauração abortada: ${totalFirestoreWrites} escritas/exclusões no Firestore excedem o limite de segurança de ${maxWrites}.`
      );
    }

    // Valida e fatia todos os lotes (docs + bytes) antes de iniciar exclusões ou mutações.
    const deleteBatches = chunkWriteOperations(deleteOps, {
      maxOps: FIRESTORE_BATCH_LIMIT,
      maxBytes: FIRESTORE_BATCH_MAX_BYTES
    });
    const writeBatches = chunkWriteOperations(writeOps, {
      maxOps: FIRESTORE_BATCH_LIMIT,
      maxBytes: FIRESTORE_BATCH_MAX_BYTES
    });

    let currentDatabase = null;
    let rtdbChanged = false;
    const backupDatabase = backup.database ?? null;
    if ((!skipRtdb || apply) && conn.database) {
      currentDatabase = (await conn.database.ref("/").once("value")).val() ?? null;
      if (!skipRtdb) {
        rtdbChanged =
          JSON.stringify(canonicalize(currentDatabase)) !==
          JSON.stringify(canonicalize(backupDatabase));
      }
    }

    let currentUsers = null;
    const authUpdates = [];
    let authMissingInTarget = 0;
    let authExtraInTarget = 0;
    if ((!skipAuth || apply) && conn.auth) {
      currentUsers = await readAllAuthUsers(conn.auth);
      if (!skipAuth && Array.isArray(backup.users)) {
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
    }

    const stamp = apply ? now().toISOString().replace(/[:.]/g, "-") : null;
    let preRestoreBackupPath = null;

    if (apply) {
      const preRestoreDir = resolveUniquePreRestoreDir(
        preRestoreBackupRoot,
        stamp,
        target.kind
      );
      await runBackup({
        target,
        outDir: preRestoreDir,
        connection: conn,
        now,
        prefetched: {
          documents: currentDocs,
          database: currentDatabase,
          users: Array.isArray(currentUsers) ? currentUsers : []
        }
      });
      preRestoreBackupPath = preRestoreDir;

      for (const chunk of deleteBatches) {
        const batch = conn.firestore.batch();
        for (const op of chunk.ops) {
          batch.delete(op.ref);
        }
        await batch.commit();
      }

      for (const chunk of writeBatches) {
        const batch = conn.firestore.batch();
        for (const op of chunk.ops) {
          batch.set(op.ref, op.data);
        }
        await batch.commit();
      }

      if (!skipRtdb && rtdbChanged) {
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
      preRestoreBackup: preRestoreBackupPath
        ? path.relative(process.cwd(), preRestoreBackupPath)
        : null,
      dryRun: !apply,
      applied: apply,
      firestore: {
        existingDocs: Object.keys(currentDocs).length,
        backupDocs: decodedEntries.length,
        unchanged: unchangedCount,
        toDelete: deleteOps.length,
        toWrite: writeOps.length,
        deleteBatches: deleteBatches.length,
        writeBatches: writeBatches.length
      },
      rtdb: {
        skipped: skipRtdb,
        changed: rtdbChanged,
        restored: apply && !skipRtdb && rtdbChanged,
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
      "allow-target-mismatch": { type: "boolean", default: false },
      "pre-restore-backup-dir": { type: "string" },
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
    allowTargetMismatch: Boolean(values["allow-target-mismatch"]),
    maxWrites,
    ...(values["pre-restore-backup-dir"]
      ? { preRestoreBackupRoot: path.resolve(values["pre-restore-backup-dir"]) }
      : {}),
    ...(values["log-dir"] ? { logDir: path.resolve(values["log-dir"]) } : {})
  });
  console.log(JSON.stringify(report, null, 2));
}
