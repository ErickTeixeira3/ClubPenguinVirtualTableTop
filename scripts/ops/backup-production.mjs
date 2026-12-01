// Backup SOMENTE LEITURA (Firestore inteiro, Realtime Database inteiro e usuários do Auth) com
// verificação automática de integridade após a gravação em local-data/backups/<rótulo>/.
//
//   npm run backup:prod -- --target production --confirm-production   (exige autorização do usuário)
//   npm run backup:prod -- --target emulator
//
// Opções: --label <nome> (padrão: data/hora), --out <pasta> (padrão: local-data/backups),
//         --config/--project (só emulador).
// A saída contém dados pessoais: fica em local-data/ (no .gitignore). O terminal mostra só contagens.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  readAllAuthUsers,
  readAllFirestoreDocuments,
  readSnapshot,
  summarizeSnapshot,
  writeSnapshot
} from "../lib/snapshot.mjs";
import {
  TARGET_OPTIONS,
  connectAdmin,
  describeTarget,
  localDataDir,
  resolveTarget
} from "../lib/target.mjs";

function canonicalizeCounts(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  return Object.fromEntries(
    Object.keys(obj)
      .sort()
      .map((k) => [k, obj[k]])
  );
}

export function assertBackupTargetMatch(manifest, target, { allowTargetMismatch = false } = {}) {
  if (allowTargetMismatch || !target) return;

  const source = typeof manifest?.source === "string" ? manifest.source.trim() : "";
  const projectId = typeof manifest?.projectId === "string" ? manifest.projectId.trim() : "";

  if (!source || !projectId) {
    throw new Error(
      `Compatibilidade de alvo recusada: manifest.json não possui "source" e "projectId" válidos para confirmar o alvo "${target.kind}" (${target.projectId}). Use --allow-target-mismatch para forçar.`
    );
  }

  if (source !== target.kind || projectId !== target.projectId) {
    throw new Error(
      `Compatibilidade de alvo recusada: o backup pertence a "${source}" (${projectId}), mas o alvo atual é "${target.kind}" (${target.projectId}). Use --allow-target-mismatch para forçar.`
    );
  }
}

export function verifyBackupDir(dir, { expectedTarget = null, allowTargetMismatch = false } = {}) {
  const loaded = readSnapshot(dir);
  if (!loaded.documents || typeof loaded.documents !== "object" || Array.isArray(loaded.documents)) {
    throw new Error(
      `Integridade do backup falhou em ${dir}: firestore.json sem mapa "documents" válido.`
    );
  }
  if (!Array.isArray(loaded.users)) {
    throw new Error(
      `Integridade do backup falhou em ${dir}: auth.json sem lista "users" válida.`
    );
  }
  if (
    !loaded.manifest ||
    typeof loaded.manifest !== "object" ||
    !loaded.manifest.counts ||
    typeof loaded.manifest.counts !== "object" ||
    Array.isArray(loaded.manifest.counts)
  ) {
    throw new Error(
      `Integridade do backup falhou em ${dir}: manifest.json sem bloco "counts".`
    );
  }

  for (const [docPath, docData] of Object.entries(loaded.documents)) {
    const segments = String(docPath).split("/").filter(Boolean);
    if (segments.length < 2 || segments.length % 2 !== 0) {
      throw new Error(
        `Integridade do backup falhou em ${dir}: caminho de documento inválido "${docPath}".`
      );
    }
    if (!docData || typeof docData !== "object" || Array.isArray(docData)) {
      throw new Error(
        `Integridade do backup falhou em ${dir}: documento "${docPath}" não é um objeto válido.`
      );
    }
  }

  const recomputed = summarizeSnapshot({
    documents: loaded.documents,
    database: loaded.database,
    users: loaded.users
  });

  const expected = loaded.manifest.counts;
  if (
    expected.firestoreDocuments !== recomputed.firestoreDocuments ||
    expected.databaseBytes !== recomputed.databaseBytes ||
    expected.authUsers !== recomputed.authUsers ||
    JSON.stringify(canonicalizeCounts(expected.firestoreByCollection)) !==
      JSON.stringify(canonicalizeCounts(recomputed.firestoreByCollection))
  ) {
    throw new Error(
      `Integridade do backup falhou em ${dir}: contagens do manifesto divergem dos arquivos gravados.`
    );
  }

  if (expectedTarget) {
    assertBackupTargetMatch(loaded.manifest, expectedTarget, { allowTargetMismatch });
  }

  return { snapshot: loaded, counts: recomputed };
}

export async function runBackup({
  target,
  outDir,
  connection = null,
  now = () => new Date(),
  prefetched = null
}) {
  if (fs.existsSync(path.join(outDir, "manifest.json"))) {
    throw new Error(
      `Diretório de backup já existe em ${outDir}. Escolha um --label diferente para não sobrescrever um backup existente.`
    );
  }
  const hasPrefetchedDocs =
    Boolean(prefetched?.documents) &&
    typeof prefetched.documents === "object" &&
    !Array.isArray(prefetched.documents);
  const hasPrefetchedDb = Boolean(prefetched && Object.hasOwn(prefetched, "database"));
  const hasPrefetchedUsers = Array.isArray(prefetched?.users);
  const needsConnection = !(hasPrefetchedDocs && hasPrefetchedDb && hasPrefetchedUsers);

  const owned = !connection && needsConnection;
  const conn = connection || (needsConnection ? connectAdmin(target) : null);
  try {
    const documents = hasPrefetchedDocs
      ? prefetched.documents
      : await readAllFirestoreDocuments(conn.firestore);
    const databaseData = hasPrefetchedDb
      ? (prefetched.database ?? null)
      : (await conn.database.ref("/").once("value")).val();
    const users = hasPrefetchedUsers
      ? prefetched.users
      : await readAllAuthUsers(conn.auth);
    const counts = summarizeSnapshot({
      documents,
      database: databaseData,
      users
    });
    const manifest = {
      kind: "backup",
      createdAt: now().toISOString(),
      source: target.kind,
      projectId: target.projectId,
      counts
    };

    writeSnapshot(outDir, {
      manifest,
      documents,
      database: databaseData,
      users
    });

    const verified = verifyBackupDir(outDir);
    return {
      backupDir: outDir,
      target: describeTarget(target),
      verified: true,
      counts: verified.counts
    };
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
      label: { type: "string" },
      out: { type: "string" }
    }
  });

  const target = resolveTarget(values);
  const label =
    values.label ||
    `${new Date().toISOString().replace(/[:.]/g, "-")}-${target.kind}`;
  const outDir = path.resolve(
    values.out || path.join(localDataDir, "backups"),
    label
  );

  console.log(`Gerando backup de ${describeTarget(target)} (somente leitura)...`);
  const result = await runBackup({ target, outDir });
  console.log(
    JSON.stringify(
      {
        backup: path.relative(process.cwd(), result.backupDir),
        target: result.target,
        verified: result.verified,
        counts: result.counts
      },
      null,
      2
    )
  );
}
