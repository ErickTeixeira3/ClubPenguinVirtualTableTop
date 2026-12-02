// Fase 14 — Travas e edge cases de backup e restore no emulador real.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GeoPoint, Timestamp } from "firebase-admin/firestore";
import { afterAll, describe, expect, it } from "vitest";
import { verifyBackupDir } from "../../scripts/ops/backup-production.mjs";
import { writeSnapshot } from "../../scripts/lib/snapshot.mjs";
import { connectAdmin, resolveTarget } from "../../scripts/lib/target.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const PROJECT_ID = "demo-cpvtt-test";
const TEST_EMULATOR = ["--config", "firebase.test.json", "--project", PROJECT_ID];
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p14-"));

function runScript(script, args) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, script), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: process.env
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

function parseTrailingJson(stdout) {
  const trimmed = String(stdout || "").trim();
  const arrayIdx = trimmed.indexOf("\n[");
  const objIdx = trimmed.indexOf("\n{");
  let start = -1;
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    start = 0;
  } else if (arrayIdx !== -1 && (objIdx === -1 || arrayIdx < objIdx)) {
    start = arrayIdx + 1;
  } else if (objIdx !== -1) {
    start = objIdx + 1;
  }
  if (start === -1) {
    throw new Error(`Saída sem JSON reconhecível:\n${trimmed}`);
  }
  return JSON.parse(trimmed.slice(start));
}

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Fase 14 — Travas de backup-production.mjs e restore-production.mjs", () => {
  it("exige --target, --confirm-production em produção e recusa variáveis de emulador", () => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBeTruthy();
    expect(process.env.FIREBASE_DATABASE_EMULATOR_HOST).toBeTruthy();
    expect(process.env.FIREBASE_AUTH_EMULATOR_HOST).toBeTruthy();

    expect(runScript("scripts/ops/backup-production.mjs", []).code).not.toBe(0);
    expect(
      runScript("scripts/ops/backup-production.mjs", ["--target", "production"]).err
    ).toContain("--confirm-production");
    expect(
      runScript("scripts/ops/backup-production.mjs", [
        "--target",
        "production",
        "--confirm-production"
      ]).err
    ).toContain("variáveis de emulador");

    expect(runScript("scripts/ops/restore-production.mjs", []).code).not.toBe(0);
    expect(
      runScript("scripts/ops/restore-production.mjs", ["--target", "emulator", ...TEST_EMULATOR]).err
    ).toContain("--backup");
    expect(
      runScript("scripts/ops/restore-production.mjs", [
        "--target",
        "production",
        "--backup",
        tmpRoot
      ]).err
    ).toContain("--confirm-production");
    expect(
      runScript("scripts/ops/restore-production.mjs", [
        "--target",
        "production",
        "--confirm-production",
        "--backup",
        tmpRoot
      ]).err
    ).toContain("variáveis de emulador");
  });

  it("recusa restaurar backup corrompido ou incompleto", () => {
    const brokenDir = path.join(tmpRoot, "broken-backup");
    fs.mkdirSync(brokenDir, { recursive: true });
    fs.writeFileSync(
      path.join(brokenDir, "manifest.json"),
      JSON.stringify({
        counts: { firestoreDocuments: 99, firestoreByCollection: {}, databaseBytes: 4, authUsers: 0 }
      })
    );
    fs.writeFileSync(path.join(brokenDir, "firestore.json"), JSON.stringify({ documents: {} }));
    fs.writeFileSync(path.join(brokenDir, "database.json"), "null");
    fs.writeFileSync(path.join(brokenDir, "auth.json"), JSON.stringify({ users: [] }));

    const res = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      brokenDir
    ]);
    expect(res.code).not.toBe(0);
    expect(res.err).toContain("Integridade do backup falhou");
  });

  it("recusa restaurar backup de outro source/projectId sem --allow-target-mismatch e aceita com override", () => {
    const prodManifestDir = path.join(tmpRoot, "prod-manifest-backup");
    writeSnapshot(prodManifestDir, {
      manifest: {
        kind: "backup",
        source: "production",
        projectId: "clubpenguintabletop",
        counts: {
          firestoreDocuments: 0,
          firestoreByCollection: {},
          databaseBytes: 4,
          authUsers: 0
        }
      },
      documents: {},
      database: null,
      users: []
    });

    const mismatch = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      prodManifestDir
    ]);
    expect(mismatch.code).not.toBe(0);
    expect(mismatch.err).toContain("Compatibilidade de alvo recusada");

    const allowed = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      prodManifestDir,
      "--allow-target-mismatch"
    ]);
    expect(allowed.err).toBe("");
    expect(allowed.code).toBe(0);
    expect(parseTrailingJson(allowed.out)).toMatchObject({ dryRun: true, applied: false });
  });
});

describe("Fase 14 — Edge cases de backup e restore no emulador", () => {
  it("preserva GeoPoint/DocumentReference/Buffer/Timestamp, subcoleção órfã, RTDB null, --skip-rtdb e aborta antes de apagar em payload corrompido", async () => {
    const edgeOut = path.join(tmpRoot, "edge-backups");
    const edgeLogs = path.join(tmpRoot, "edge-logs");
    const target = resolveTarget({
      target: "emulator",
      config: "firebase.test.json",
      project: PROJECT_ID
    });

    // Limpa e semeia um estado mínimo com RTDB null + tipos especiais + subcoleção órfã + 1 usuário Auth
    const seedSnapDir = path.join(tmpRoot, "edge-seed");
    writeSnapshot(seedSnapDir, {
      manifest: {
        createdAt: "2026-11-26T00:00:00.000Z",
        source: "fixture",
        projectId: PROJECT_ID,
        counts: {
          firestoreDocuments: 0,
          firestoreByCollection: {},
          databaseBytes: 4,
          authUsers: 1
        }
      },
      documents: {},
      database: null,
      users: [
        {
          uid: "edge_u1",
          email: "edge@example.invalid",
          emailVerified: false,
          displayName: "Edge",
          photoURL: null,
          disabled: false,
          providerData: [
            {
              providerId: "password",
              uid: "edge@example.invalid",
              email: "edge@example.invalid",
              displayName: "Edge",
              photoURL: null
            }
          ]
        }
      ]
    });
    const seedRes = runScript("scripts/ops/seed-emulator.mjs", [
      ...TEST_EMULATOR,
      "--snapshot",
      seedSnapDir
    ]);
    expect(seedRes.err).toBe("");
    expect(seedRes.code).toBe(0);

    const conn = connectAdmin(target);
    try {
      await conn.firestore.doc("campaigns/edge-table").set({
        name: "Edge",
        ts: new Timestamp(1763000000, 123000000),
        geo: new GeoPoint(-23.5505, -46.6333),
        ref: conn.firestore.doc("orphanParent/x/children/y"),
        raw: Buffer.from("club-penguin-vtt", "utf8")
      });
      await conn.firestore.doc("orphanParent/x/children/y").set({ nested: true });
      await conn.database.ref("/").set(null);
    } finally {
      await conn.app.delete();
    }

    // 1. Backup com RTDB null + tipos especiais; segunda gravação no mesmo rótulo deve ser recusada
    const b1 = runScript("scripts/ops/backup-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--out",
      edgeOut,
      "--label",
      "edge-null-rtdb"
    ]);
    expect(b1.err).toBe("");
    expect(b1.code).toBe(0);

    const bDup = runScript("scripts/ops/backup-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--out",
      edgeOut,
      "--label",
      "edge-null-rtdb"
    ]);
    expect(bDup.code).not.toBe(0);
    expect(bDup.err).toContain("já existe");

    const backupDir = path.join(edgeOut, "edge-null-rtdb");

    // 2. Muta Firestore, RTDB (sai de null) e Auth (emailVerified: true)
    const connMut = connectAdmin(target);
    try {
      await connMut.firestore.doc("campaigns/edge-table").set({ corrupted: true });
      await connMut.firestore.doc("campaigns/edge-table/members/edge_u1").set({ role: "player" });
      await connMut.firestore.doc("orphanParent/x/children/extra").set({ extra: true });
      await connMut.database.ref("platformAdmins/edge_u1").set(true);
      await connMut.auth.updateUser("edge_u1", { emailVerified: true });
    } finally {
      await connMut.app.delete();
    }

    // 3. Backup com payload corrompido (geopoint inválido mas counts válidos) deve abortar SEM apagar nada
    const badGeoDir = path.join(tmpRoot, "bad-geo-backup");
    writeSnapshot(badGeoDir, {
      manifest: {
        kind: "backup",
        source: "emulator",
        projectId: PROJECT_ID,
        counts: {
          firestoreDocuments: 1,
          firestoreByCollection: { campaigns: 1 },
          databaseBytes: 4,
          authUsers: 0
        }
      },
      documents: {
        "campaigns/edge-table": {
          geo: { __type: "geopoint", latitude: 999, longitude: 0 }
        }
      },
      database: null,
      users: []
    });
    const preRestoreDir = path.join(tmpRoot, "pre-restore-backups");
    const badRestore = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      badGeoDir,
      "--pre-restore-backup-dir",
      preRestoreDir,
      "--apply",
      "--log-dir",
      edgeLogs
    ]);
    expect(badRestore.code).not.toBe(0);
    expect(badRestore.err).toContain("Backup inválido");

    const connAfterBad = connectAdmin(target);
    try {
      // Nenhum documento existente foi apagado
      expect(
        (await connAfterBad.firestore.doc("campaigns/edge-table/members/edge_u1").get()).exists
      ).toBe(true);
    } finally {
      await connAfterBad.app.delete();
    }

    // 4. --skip-rtdb restaura Firestore + Auth, gera backup prévio automático e preserva RTDB
    const skipRtdbRes = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--pre-restore-backup-dir",
      preRestoreDir,
      "--skip-rtdb",
      "--apply",
      "--log-dir",
      edgeLogs
    ]);
    expect(skipRtdbRes.err).toBe("");
    expect(skipRtdbRes.code).toBe(0);
    const skipReport = parseTrailingJson(skipRtdbRes.out);
    expect(skipReport).toMatchObject({
      applied: true,
      firestore: { unchanged: 1, toWrite: 1, toDelete: 2 },
      rtdb: { skipped: true, restored: false },
      auth: { skipped: false, usersUpdated: 1 }
    });
    expect(skipReport.preRestoreBackup).toBeTruthy();
    const verifiedPreRestore = verifyBackupDir(path.resolve(repoRoot, skipReport.preRestoreBackup), {
      expectedTarget: target
    });
    expect(verifiedPreRestore.counts.firestoreDocuments).toBe(4);

    const connAfterSkip = connectAdmin(target);
    try {
      expect((await connAfterSkip.auth.getUser("edge_u1")).emailVerified).toBe(false);
      expect(
        (await connAfterSkip.database.ref("platformAdmins/edge_u1").once("value")).val()
      ).toBe(true);
    } finally {
      await connAfterSkip.app.delete();
    }

    // 5. Restauração completa limpa RTDB de volta para null, pula docs Firestore idênticos e preserva tipos especiais
    const fullRes = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--pre-restore-backup-dir",
      preRestoreDir,
      "--apply",
      "--log-dir",
      edgeLogs
    ]);
    expect(fullRes.err).toBe("");
    expect(fullRes.code).toBe(0);
    expect(parseTrailingJson(fullRes.out)).toMatchObject({
      applied: true,
      firestore: { unchanged: 2, toWrite: 0, toDelete: 0 },
      rtdb: { skipped: false, changed: true, restored: true }
    });

    const connCheck = connectAdmin(target);
    try {
      const snap = await connCheck.firestore.doc("campaigns/edge-table").get();
      const data = snap.data();
      expect(data.ts).toBeInstanceOf(Timestamp);
      expect(data.ts.seconds).toBe(1763000000);
      expect(data.geo).toBeInstanceOf(GeoPoint);
      expect(data.geo.latitude).toBeCloseTo(-23.5505);
      expect(data.ref.path).toBe("orphanParent/x/children/y");
      expect(Buffer.from(data.raw).toString("utf8")).toBe("club-penguin-vtt");
      expect((await connCheck.firestore.doc("orphanParent/x/children/y").get()).exists).toBe(true);
      expect((await connCheck.firestore.doc("orphanParent/x/children/extra").get()).exists).toBe(false);
      expect((await connCheck.firestore.doc("campaigns/edge-table/members/edge_u1").get()).exists).toBe(false);
      expect((await connCheck.database.ref("/").once("value")).val()).toBeNull();
    } finally {
      await connCheck.app.delete();
    }
  }, 60000);
});
