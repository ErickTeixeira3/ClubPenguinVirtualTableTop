import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GeoPoint } from "firebase-admin/firestore";
import { afterAll, describe, expect, it } from "vitest";
import { encodeValue, summarizeSnapshot, writeSnapshot } from "../../../scripts/lib/snapshot.mjs";
import {
  assertBackupTargetMatch,
  runBackup,
  verifyBackupDir
} from "../../../scripts/ops/backup-production.mjs";
import { parseDeployGuardArgs } from "../../../scripts/ops/deploy-guard.mjs";
import {
  FIRESTORE_BATCH_LIMIT,
  FIRESTORE_BATCH_MAX_BYTES,
  chunkWriteOperations,
  estimateFirestoreWriteBytes,
  runRestore
} from "../../../scripts/ops/restore-production.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p14-unit-"));

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function createFakeAdminConnection({ docs = {}, database = null, users = [] } = {}) {
  const docMap = new Map(Object.entries(docs));
  let dbValue = database;
  const committedBatches = [];
  const authUpdates = [];

  const makeDocRef = (docPath) => {
    const ref = {
      id: docPath.split("/").pop(),
      path: docPath,
      async get() {
        const exists = docMap.has(docPath);
        return {
          id: ref.id,
          exists,
          ref,
          data: () => (exists ? docMap.get(docPath) : undefined)
        };
      },
      async listCollections() {
        const prefix = `${docPath}/`;
        const subs = new Set();
        for (const k of docMap.keys()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length).split("/");
          if (rest.length >= 2) subs.add(rest[0]);
        }
        return [...subs].sort().map((s) => makeCollectionRef(`${docPath}/${s}`));
      }
    };
    return ref;
  };

  const makeCollectionRef = (colPath) => {
    const prefix = `${colPath}/`;
    return {
      id: colPath.split("/").pop(),
      path: colPath,
      doc: (id) => makeDocRef(`${colPath}/${id}`),
      async listDocuments() {
        const ids = new Set();
        for (const k of docMap.keys()) {
          if (!k.startsWith(prefix)) continue;
          const first = k.slice(prefix.length).split("/")[0];
          if (first) ids.add(first);
        }
        return [...ids].sort().map((id) => makeDocRef(`${colPath}/${id}`));
      }
    };
  };

  const firestore = {
    doc: (docPath) => makeDocRef(docPath),
    collection: (colPath) => makeCollectionRef(colPath),
    batch() {
      const pending = [];
      return {
        set(ref, data) {
          pending.push({
            type: "set",
            docPath: ref.path,
            data,
            bytes: estimateFirestoreWriteBytes(ref.path, encodeValue(data))
          });
        },
        delete(ref) {
          pending.push({
            type: "delete",
            docPath: ref.path,
            bytes: Buffer.byteLength(ref.path, "utf8") + 128
          });
        },
        async commit() {
          for (const op of pending) {
            if (op.type === "set") docMap.set(op.docPath, op.data);
            if (op.type === "delete") docMap.delete(op.docPath);
          }
          committedBatches.push({
            ops: pending.map(({ type, docPath, bytes }) => ({ type, docPath, bytes })),
            totalBytes: pending.reduce((sum, op) => sum + op.bytes, 0)
          });
        }
      };
    },
    async listCollections() {
      const roots = new Set();
      for (const k of docMap.keys()) roots.add(k.split("/")[0]);
      return [...roots].sort().map((r) => makeCollectionRef(r));
    }
  };

  const db = {
    ref: () => ({
      async once() {
        return { val: () => dbValue };
      },
      async set(nextVal) {
        dbValue = nextVal;
      }
    })
  };

  const auth = {
    async listUsers() {
      return { users, pageToken: undefined };
    },
    async updateUser(uid, patch) {
      authUpdates.push({ uid, patch });
    }
  };

  return {
    connection: { firestore, database: db, auth },
    docMap,
    committedBatches,
    authUpdates,
    getDatabase: () => dbValue
  };
}

function makeBackupSnapshot(dir, { target, documents = {}, database = null, users = [] }) {
  const counts = summarizeSnapshot({ documents, database, users });
  writeSnapshot(dir, {
    manifest: {
      kind: "backup",
      createdAt: "2026-12-01T00:00:00.000Z",
      source: target.kind,
      projectId: target.projectId,
      counts
    },
    documents,
    database,
    users
  });
}

const dummyTarget = { kind: "emulator", projectId: "demo-cpvtt-unit" };

describe("backup-production.mjs — verificação de integridade e proteção contra sobrescrita", () => {
  it("rejeita manifest.json sem counts e rejeita caminho de documento inválido", () => {
    const noCountsDir = path.join(tmpRoot, "no-counts");
    writeSnapshot(noCountsDir, {
      manifest: { kind: "backup" },
      documents: {},
      database: null,
      users: []
    });
    expect(() => verifyBackupDir(noCountsDir)).toThrow(/sem bloco "counts"/);

    const oddPathDir = path.join(tmpRoot, "odd-path");
    writeSnapshot(oddPathDir, {
      manifest: {
        kind: "backup",
        counts: {
          firestoreDocuments: 1,
          firestoreByCollection: { campaigns: 1 },
          databaseBytes: 4,
          authUsers: 0
        }
      },
      documents: { campaigns: { bad: true } },
      database: null,
      users: []
    });
    expect(() => verifyBackupDir(oddPathDir)).toThrow(/caminho de documento inválido/);
  });

  it("aceita firestoreByCollection com ordem de chaves diferente e impede sobrescrever backup existente", async () => {
    const validDir = path.join(tmpRoot, "reordered-counts");
    writeSnapshot(validDir, {
      manifest: {
        kind: "backup",
        counts: {
          firestoreDocuments: 2,
          firestoreByCollection: {
            "campaigns/*/notes": 1,
            campaigns: 1
          },
          databaseBytes: 4,
          authUsers: 0
        }
      },
      documents: {
        "campaigns/c1": { name: "A" },
        "campaigns/c1/notes/n1": { title: "N" }
      },
      database: null,
      users: []
    });
    expect(verifyBackupDir(validDir).counts.firestoreDocuments).toBe(2);

    const { connection } = createFakeAdminConnection({
      docs: {
        "campaigns/c1": { name: "A", geo: new GeoPoint(-23.5, -46.6) }
      }
    });
    await expect(
      runBackup({ target: dummyTarget, outDir: validDir, connection })
    ).rejects.toThrow(/já existe/);
  });

  it("OPS-1: rejeita manifesto incompatível com o alvo ou sem source/projectId e permite apenas com override", () => {
    expect(() =>
      assertBackupTargetMatch(
        { source: "production", projectId: "clubpenguintabletop" },
        { kind: "emulator", projectId: "demo-cpvtt-unit" }
      )
    ).toThrow(/Compatibilidade de alvo recusada/);

    expect(() =>
      assertBackupTargetMatch(
        { source: "emulator", projectId: "demo-other" },
        { kind: "emulator", projectId: "demo-cpvtt-unit" }
      )
    ).toThrow(/Compatibilidade de alvo recusada/);

    expect(() =>
      assertBackupTargetMatch({}, { kind: "emulator", projectId: "demo-cpvtt-unit" })
    ).toThrow(/não possui "source" e "projectId"/);

    expect(() =>
      assertBackupTargetMatch(
        { source: "production", projectId: "clubpenguintabletop" },
        { kind: "emulator", projectId: "demo-cpvtt-unit" },
        { allowTargetMismatch: true }
      )
    ).not.toThrow();
  });
});

describe("restore-production.mjs — OPS-1, OPS-2 e OPS-3", () => {
  it("OPS-1 + OPS-2: cria backup prévio automático em --apply e ignora documentos idênticos via diff", async () => {
    const backupDir = path.join(tmpRoot, "ops12-backup");
    const preRestoreRoot = path.join(tmpRoot, "ops12-pre-restore");
    const logDir = path.join(tmpRoot, "ops12-logs");
    makeBackupSnapshot(backupDir, {
      target: dummyTarget,
      documents: {
        // Ordem de chaves invertida propositalmente para testar canonicalize no diff
        "campaigns/c1": { name: "Mesa", activeSceneId: "s1" },
        "campaigns/c1/notes/n1": { title: "Atualizada" },
        "campaigns/c1/notes/n2": { title: "Restaurada" }
      }
    });

    const { connection, docMap, committedBatches } = createFakeAdminConnection({
      docs: {
        "campaigns/c1": { activeSceneId: "s1", name: "Mesa" },
        "campaigns/c1/notes/n1": { title: "Mutada" },
        "campaigns/c1/notes/extra": { title: "Sobra" }
      }
    });

    const dryReport = await runRestore({
      target: dummyTarget,
      backupDir,
      apply: false,
      connection,
      preRestoreBackupRoot: preRestoreRoot,
      logDir,
      now: () => new Date("2026-12-01T12:00:00.000Z")
    });
    expect(dryReport.preRestoreBackup).toBeNull();
    expect(dryReport.firestore).toMatchObject({
      existingDocs: 3,
      backupDocs: 3,
      unchanged: 1,
      toDelete: 1,
      toWrite: 2
    });
    expect(dryReport.totalFirestoreWrites).toBe(3);
    expect(committedBatches).toHaveLength(0);

    const applyReport = await runRestore({
      target: dummyTarget,
      backupDir,
      apply: true,
      connection,
      preRestoreBackupRoot: preRestoreRoot,
      logDir,
      now: () => new Date("2026-12-01T12:00:00.000Z")
    });
    expect(applyReport.applied).toBe(true);
    expect(applyReport.preRestoreBackup).toBeTruthy();

    const preRestoreAbs = path.resolve(process.cwd(), applyReport.preRestoreBackup);
    const verifiedPre = verifyBackupDir(preRestoreAbs, { expectedTarget: dummyTarget });
    expect(verifiedPre.snapshot.documents).toEqual({
      "campaigns/c1": { activeSceneId: "s1", name: "Mesa" },
      "campaigns/c1/notes/n1": { title: "Mutada" },
      "campaigns/c1/notes/extra": { title: "Sobra" }
    });

    expect(docMap.has("campaigns/c1/notes/extra")).toBe(false);
    expect(docMap.get("campaigns/c1/notes/n1")).toEqual({ title: "Atualizada" });
    expect(docMap.get("campaigns/c1/notes/n2")).toEqual({ title: "Restaurada" });
  });

  it("OPS-3: fatia lotes de mídia próximos a 800 KB abaixo do teto de bytes e aborta antes de deletar se um documento exceder o limite", async () => {
    const mediaBackupDir = path.join(tmpRoot, "ops3-media-backup");
    const preRestoreRoot = path.join(tmpRoot, "ops3-pre-restore");
    const logDir = path.join(tmpRoot, "ops3-logs");
    const chunkPayload = "a".repeat(780 * 1024);
    const docs = {};
    for (let i = 1; i <= 15; i += 1) {
      docs[`campaigns/c1/media/m_${String(i).padStart(2, "0")}`] = {
        dataUrl: `data:image/webp;base64,${chunkPayload}`,
        order: i
      };
    }
    makeBackupSnapshot(mediaBackupDir, { target: dummyTarget, documents: docs });

    const { connection, docMap, committedBatches } = createFakeAdminConnection({
      docs: { "campaigns/c1/media/extra": { dataUrl: "x" } }
    });

    const report = await runRestore({
      target: dummyTarget,
      backupDir: mediaBackupDir,
      apply: true,
      connection,
      preRestoreBackupRoot: preRestoreRoot,
      logDir,
      now: () => new Date("2026-12-01T12:05:00.000Z")
    });

    expect(report.firestore.toWrite).toBe(15);
    expect(report.firestore.toDelete).toBe(1);
    expect(report.firestore.writeBatches).toBeGreaterThanOrEqual(2);
    expect(docMap.size).toBe(15);
    expect(docMap.has("campaigns/c1/media/extra")).toBe(false);

    for (const batch of committedBatches) {
      expect(batch.ops.length).toBeLessThanOrEqual(FIRESTORE_BATCH_LIMIT);
      expect(batch.totalBytes).toBeLessThanOrEqual(FIRESTORE_BATCH_MAX_BYTES);
    }

    // Caso de erro pré-exclusão: documento unitário acima de FIRESTORE_BATCH_MAX_BYTES aborta antes de qualquer delete
    expect(() =>
      chunkWriteOperations([{ docPath: "campaigns/c1/media/huge", bytes: FIRESTORE_BATCH_MAX_BYTES + 1 }])
    ).toThrow(/excede o limite de lote/);

    const oversizedDir = path.join(tmpRoot, "ops3-oversized-backup");
    makeBackupSnapshot(oversizedDir, {
      target: dummyTarget,
      documents: {
        "campaigns/c1/media/huge": { blob: "z".repeat(FIRESTORE_BATCH_MAX_BYTES + 1024) }
      }
    });
    const safeConn = createFakeAdminConnection({
      docs: { "campaigns/c1/keep/doc1": { ok: true } }
    });
    await expect(
      runRestore({
        target: dummyTarget,
        backupDir: oversizedDir,
        apply: true,
        connection: safeConn.connection,
        preRestoreBackupRoot: preRestoreRoot,
        logDir
      })
    ).rejects.toThrow(/excede o limite de lote/);
    expect(safeConn.committedBatches).toHaveLength(0);
    expect(safeConn.docMap.has("campaigns/c1/keep/doc1")).toBe(true);
  });
});

describe("deploy-guard.mjs — OPS-4", () => {
  it("exige --account, --only permitido, --confirm-deploy e recusa emuladores", () => {
    const cleanEnv = {};
    expect(() => parseDeployGuardArgs([], cleanEnv)).toThrow(/--account/);
    expect(() => parseDeployGuardArgs(["--account", "gm@example.com"], cleanEnv)).toThrow(/--only/);
    expect(() =>
      parseDeployGuardArgs(["--account", "gm@example.com", "--only", "functions"], cleanEnv)
    ).toThrow(/não permitido/);
    expect(() =>
      parseDeployGuardArgs(["--account", "gm@example.com", "--only", "hosting"], cleanEnv)
    ).toThrow(/--confirm-deploy/);
    expect(() =>
      parseDeployGuardArgs(
        ["--account", "gm@example.com", "--only", "hosting", "--confirm-deploy"],
        { FIRESTORE_EMULATOR_HOST: "127.0.0.1:8085" }
      )
    ).toThrow(/variáveis de emulador/);

    const plan = parseDeployGuardArgs(
      [
        "--account",
        "gm@example.com",
        "--only",
        "firestore:rules,database",
        "--confirm-deploy",
        "--dry-run"
      ],
      cleanEnv
    );
    expect(plan).toEqual({
      account: "gm@example.com",
      only: "firestore:rules,database",
      targets: ["firestore:rules", "database"],
      dryRun: true,
      commands: [
        ["npm", ["run", "check"]],
        ["npx", ["firebase", "deploy", "--only", "firestore:rules,database", "--account", "gm@example.com"]]
      ]
    });
  });

  it("package.json direciona npm run deploy para deploy-guard.mjs e bloqueia execução sem flags", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
    expect(pkg.scripts.deploy).toBe("node scripts/ops/deploy-guard.mjs");

    const sanitizedEnv = { ...process.env };
    delete sanitizedEnv.FIRESTORE_EMULATOR_HOST;
    delete sanitizedEnv.FIREBASE_DATABASE_EMULATOR_HOST;
    delete sanitizedEnv.FIREBASE_AUTH_EMULATOR_HOST;

    const blocked = spawnSync(process.execPath, [path.join(repoRoot, "scripts/ops/deploy-guard.mjs")], {
      cwd: repoRoot,
      encoding: "utf8",
      env: sanitizedEnv
    });
    expect(blocked.status).not.toBe(0);
    expect(blocked.stderr).toContain("--account");

    const dry = spawnSync(
      process.execPath,
      [
        path.join(repoRoot, "scripts/ops/deploy-guard.mjs"),
        "--account",
        "gm@example.com",
        "--only",
        "hosting",
        "--confirm-deploy",
        "--dry-run"
      ],
      {
        cwd: repoRoot,
        encoding: "utf8",
        env: sanitizedEnv
      }
    );
    expect(dry.status).toBe(0);
    expect(JSON.parse(dry.stdout)).toMatchObject({
      account: "gm@example.com",
      only: "hosting",
      dryRun: true
    });
  });
});
