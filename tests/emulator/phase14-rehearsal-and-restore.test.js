// Fase 14 — Ensaio geral no emulador real:
// 1. Regras da janela de manutenção (Firestore + RTDB) negam leituras e escritas de qualquer cliente;
// 2. Travas de alvo, integridade e segurança de backup-production.mjs e restore-production.mjs;
// 3. Ensaio completo com o snapshot fresco de produção:
//    seed → backup → simulação encadeada M001→M011 (0 escritas reais) → aplicação M001→M011 →
//    idempotência → audit-v2 (0 violações) → set-runtime-config (v2) → ensaio da restauração
//    (backup → migrações → restore-production → estado 100% idêntico ao snapshot).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertFails,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import { get as rtdbGet, ref as rtdbRef, set as rtdbSet } from "firebase/database";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { GeoPoint, Timestamp } from "firebase-admin/firestore";
import { afterAll, describe, expect, it } from "vitest";
import {
  latestSnapshotDir,
  readSnapshot,
  writeSnapshot
} from "../../scripts/lib/snapshot.mjs";
import { connectAdmin, resolveTarget } from "../../scripts/lib/target.mjs";
import { MIGRATIONS } from "../../scripts/migrations/registry.mjs";
import { DAILY_WRITE_LIMIT } from "../../scripts/migrations/lib/runner.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const PROJECT_ID = "demo-cpvtt-test";
const TEST_EMULATOR = ["--config", "firebase.test.json", "--project", PROJECT_ID];
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p14-"));
const latestProdSnapshot = latestSnapshotDir(path.join(repoRoot, "local-data", "snapshots"));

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

describe("Fase 14 — Regras de manutenção (Cutover Passo 3)", () => {
  it("firebase.maintenance.json referencia apenas firestore.maintenance.rules e database.maintenance.rules.json", () => {
    const cfg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "firebase.maintenance.json"), "utf8")
    );
    expect(cfg).toEqual({
      firestore: { rules: "firestore.maintenance.rules" },
      database: { rules: "database.maintenance.rules.json" }
    });
  });

  it("nega leitura e escrita de clientes (anônimo, membro, Mestre e platformAdmin) no Firestore e no RTDB", async () => {
    const maintEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(path.join(repoRoot, "firestore.maintenance.rules"), "utf8")
      },
      database: {
        rules: fs.readFileSync(path.join(repoRoot, "database.maintenance.rules.json"), "utf8")
      }
    });

    try {
      await maintEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), "campaigns/main-table"), {
          name: "Mesa",
          gmId: "gm_1"
        });
        await setDoc(doc(ctx.firestore(), "platformAdmins/gm_1"), { uid: "gm_1" });
        await setDoc(doc(ctx.firestore(), "appConfig/runtime"), {
          minClientVersion: "2.0.0",
          schemaVersion: 2
        });
        await rtdbSet(rtdbRef(ctx.database(), "vtt_realtime/main-table/meta/gmId"), "gm_1");
        await rtdbSet(rtdbRef(ctx.database(), "platformAdmins/gm_1"), true);
      });

      const contexts = [
        maintEnv.unauthenticatedContext(),
        maintEnv.authenticatedContext("player_1", {
          email: "player@example.invalid",
          email_verified: true
        }),
        maintEnv.authenticatedContext("gm_1", {
          email: "gm@example.invalid",
          email_verified: true
        })
      ];

      for (const ctx of contexts) {
        const fsDb = ctx.firestore();
        const rtDb = ctx.database();
        await assertFails(getDoc(doc(fsDb, "campaigns/main-table")));
        await assertFails(setDoc(doc(fsDb, "campaigns/main-table/messages/m_new"), { text: "x" }));
        await assertFails(getDoc(doc(fsDb, "appConfig/runtime")));
        await assertFails(rtdbGet(rtdbRef(rtDb, "vtt_realtime/main-table/meta/gmId")));
        await assertFails(rtdbSet(rtdbRef(rtDb, "vtt_realtime/main-table/presence/gm_1/c1"), {
          kind: "main",
          connectedAt: 1
        }));
        await assertFails(rtdbGet(rtdbRef(rtDb, "platformAdmins/gm_1")));
      }
    } finally {
      await maintEnv.cleanup();
      // Recarrega as regras v2 no emulador para não interferir com outras suítes.
      const restoreEnv = await initializeTestEnvironment({
        projectId: PROJECT_ID,
        firestore: {
          rules: fs.readFileSync(path.join(repoRoot, "firestore.rules"), "utf8")
        },
        database: {
          rules: fs.readFileSync(path.join(repoRoot, "database.rules.json"), "utf8")
        }
      });
      await restoreEnv.cleanup();
    }
  });
});

describe("Fase 14 — Travas de backup-production.mjs e restore-production.mjs", () => {
  it("exige --target, --confirm-production em produção e recusa variáveis de emulador", () => {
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
});

describe("Fase 14 — Ensaio completo com snapshot de produção e restauração", () => {
  if (!latestProdSnapshot) {
    it.skip("nenhum snapshot local encontrado em local-data/snapshots", () => {});
    return;
  }

  it("executa seed → backup → simulação M001→M011 → apply → idempotência → audit-v2 → runtime-config → restore exato", async () => {
    const backupOut = path.join(tmpRoot, "backups");
    const logDir = path.join(tmpRoot, "logs");

    // 1. Semeia o emulador com o snapshot mais recente de produção
    const seeded = runScript("scripts/ops/seed-emulator.mjs", [
      ...TEST_EMULATOR,
      "--snapshot",
      latestProdSnapshot
    ]);
    expect(seeded.err).toBe("");
    expect(seeded.code).toBe(0);

    // 2. Backup com verificação de integridade
    const backupRun = runScript("scripts/ops/backup-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--out",
      backupOut,
      "--label",
      "pre-cutover"
    ]);
    expect(backupRun.err).toBe("");
    expect(backupRun.code).toBe(0);
    const backupReport = parseTrailingJson(backupRun.out);
    const backupDir = path.join(backupOut, "pre-cutover");
    const backupData = readSnapshot(backupDir);
    expect(backupReport.verified).toBe(true);
    expect(backupReport.counts.firestoreDocuments).toBeGreaterThan(0);

    // 3. Simulação (dry-run) encadeada M001 -> M011 sem gravar nada (inclusive aceitando --dry-run e sobrepondo --apply)
    const dryRun = runScript("scripts/migrations/run.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--apply",
      "--dry-run",
      "--log-dir",
      logDir
    ]);
    expect(dryRun.err).toBe("");
    expect(dryRun.code).toBe(0);
    const dryResults = parseTrailingJson(dryRun.out);
    expect(dryResults.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
    expect(dryResults.every((r) => r.applied === false)).toBe(true);
    const m11Dry = dryResults.find((r) => r.id === "M011-cleanup");
    expect(m11Dry.summary.postAuditViolations).toBe(0);

    // Confirma que a simulação não alterou 1 byte no emulador
    const afterDryExport = runScript("scripts/ops/export-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--out",
      tmpRoot,
      "--label",
      "after-dry-run"
    ]);
    expect(afterDryExport.code).toBe(0);
    const afterDryData = readSnapshot(path.join(tmpRoot, "after-dry-run"));
    expect(afterDryData.documents).toEqual(backupData.documents);
    expect(afterDryData.database).toEqual(backupData.database);
    expect(afterDryData.users).toEqual(backupData.users);

    // 4. Aplicação real M001 -> M011
    const applyRun = runScript("scripts/migrations/run.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--apply",
      "--log-dir",
      logDir
    ]);
    expect(applyRun.err).toBe("");
    expect(applyRun.code).toBe(0);
    const applyResults = parseTrailingJson(applyRun.out);
    expect(applyResults.map((r) => ({ id: r.id, planned: r.planned, writes: r.writes }))).toEqual(
      dryResults.map((r) => ({ id: r.id, planned: r.planned, writes: r.writes }))
    );

    const totalWrites = applyResults.reduce((acc, r) => acc + r.writes, 0);
    expect(totalWrites).toBeGreaterThan(0);
    expect(totalWrites).toBeLessThan(DAILY_WRITE_LIMIT);

    // 5. Idempotência: segunda execução não planeja nenhuma escrita
    const secondRun = runScript("scripts/migrations/run.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--apply",
      "--log-dir",
      logDir
    ]);
    expect(secondRun.err).toBe("");
    expect(secondRun.code).toBe(0);
    const secondResults = parseTrailingJson(secondRun.out);
    expect(secondResults.every((r) => r.planned === 0 && r.writes === 0 && !r.applied)).toBe(true);

    // 6. audit-v2 com 0 violações
    const auditRun = runScript("scripts/migrations/audit-v2.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR
    ]);
    expect(auditRun.err).toBe("");
    expect(auditRun.code).toBe(0);
    const auditReport = parseTrailingJson(auditRun.out);
    expect(auditReport.violations).toBe(0);
    expect(auditReport.samples).toEqual([]);
    expect(auditReport.validators).toBeGreaterThanOrEqual(9);

    // 7. set-runtime-config (simulação e aplicação)
    const cfgDry = runScript("scripts/ops/set-runtime-config.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR
    ]);
    expect(cfgDry.code).toBe(0);
    expect(parseTrailingJson(cfgDry.out)).toMatchObject({
      dryRun: true,
      applied: false,
      minClientVersion: "2.0.0",
      schemaVersion: 2
    });

    const cfgApply = runScript("scripts/ops/set-runtime-config.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--apply"
    ]);
    expect(cfgApply.err).toBe("");
    expect(cfgApply.code).toBe(0);
    expect(parseTrailingJson(cfgApply.out)).toMatchObject({
      dryRun: false,
      applied: true,
      minClientVersion: "2.0.0",
      schemaVersion: 2
    });

    const conn = connectAdmin(
      resolveTarget({ target: "emulator", config: "firebase.test.json", project: PROJECT_ID })
    );
    try {
      const runtimeSnap = await conn.firestore.doc("appConfig/runtime").get();
      expect(runtimeSnap.exists).toBe(true);
      expect(runtimeSnap.data()).toMatchObject({
        minClientVersion: "2.0.0",
        schemaVersion: 2
      });
    } finally {
      await conn.app.delete();
    }

    // audit-v2 continua com 0 violações após set-runtime-config
    const auditAfterCfg = runScript("scripts/migrations/audit-v2.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR
    ]);
    expect(auditAfterCfg.code).toBe(0);
    expect(parseTrailingJson(auditAfterCfg.out).violations).toBe(0);

    // 8. Ensaio da restauração (guarda --max-writes, dry-run e --apply)
    const tooSmallLimit = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--max-writes",
      "10",
      "--apply",
      "--log-dir",
      logDir
    ]);
    expect(tooSmallLimit.code).not.toBe(0);
    expect(tooSmallLimit.err).toContain("limite de segurança");

    const restoreDry = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--log-dir",
      logDir
    ]);
    expect(restoreDry.err).toBe("");
    expect(restoreDry.code).toBe(0);
    const restoreDryReport = parseTrailingJson(restoreDry.out);
    expect(restoreDryReport).toMatchObject({
      dryRun: true,
      applied: false
    });
    expect(restoreDryReport.firestore.toDelete).toBeGreaterThan(0);
    expect(restoreDryReport.rtdb.changed).toBe(true);

    // Aplica restauração completa
    const restoreApply = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--apply",
      "--log-dir",
      logDir
    ]);
    expect(restoreApply.err).toBe("");
    expect(restoreApply.code).toBe(0);
    const restoreApplyReport = parseTrailingJson(restoreApply.out);
    expect(restoreApplyReport).toMatchObject({
      dryRun: false,
      applied: true,
      rtdb: { skipped: false, restored: true }
    });

    // Exporta o emulador restaurado e compara 100% com o backup pré-migração
    const afterRestoreExport = runScript("scripts/ops/export-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--out",
      tmpRoot,
      "--label",
      "after-restore"
    ]);
    expect(afterRestoreExport.err).toBe("");
    expect(afterRestoreExport.code).toBe(0);
    const restoredData = readSnapshot(path.join(tmpRoot, "after-restore"));

    expect(restoredData.documents).toEqual(backupData.documents);
    expect(restoredData.database).toEqual(backupData.database);
    expect(
      restoredData.users.map((u) => ({
        uid: u.uid,
        email: u.email,
        emailVerified: u.emailVerified,
        disabled: u.disabled,
        providers: u.providerData.map((p) => p.providerId).sort()
      }))
    ).toEqual(
      backupData.users.map((u) => ({
        uid: u.uid,
        email: u.email,
        emailVerified: u.emailVerified,
        disabled: u.disabled,
        providers: u.providerData.map((p) => p.providerId).sort()
      }))
    );

    // Confirma explicitamente ausência de coleções/nós criados pós-backup
    expect(Object.keys(restoredData.documents).some((p) => p.startsWith("platformAdmins/"))).toBe(false);
    expect(Object.keys(restoredData.documents).some((p) => p.startsWith("appConfig/"))).toBe(false);
    expect(Object.keys(restoredData.documents).some((p) => p.includes("/members/"))).toBe(false);
    expect(Object.keys(restoredData.documents).some((p) => p.includes("/invites/"))).toBe(false);
    expect(Object.keys(restoredData.documents).some((p) => p.includes("/state/"))).toBe(false);
    expect(restoredData.database?.platformAdmins).toBeUndefined();

    // Verifica também o modo --firestore-only (para rollback com `firebase database:set` separado)
    const connExtra = connectAdmin(
      resolveTarget({ target: "emulator", config: "firebase.test.json", project: PROJECT_ID })
    );
    try {
      await connExtra.firestore.doc("appConfig/runtime").set({ minClientVersion: "2.0.0", schemaVersion: 2 });
      await connExtra.database.ref("platformAdmins/sentinel").set(true);
    } finally {
      await connExtra.app.delete();
    }

    const fsOnlyRestore = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--firestore-only",
      "--apply",
      "--log-dir",
      logDir
    ]);
    expect(fsOnlyRestore.err).toBe("");
    expect(fsOnlyRestore.code).toBe(0);
    expect(parseTrailingJson(fsOnlyRestore.out)).toMatchObject({
      applied: true,
      rtdb: { skipped: true, restored: false },
      auth: { skipped: true, usersUpdated: 0 }
    });

    const connVerify = connectAdmin(
      resolveTarget({ target: "emulator", config: "firebase.test.json", project: PROJECT_ID })
    );
    try {
      expect((await connVerify.firestore.doc("appConfig/runtime").get()).exists).toBe(false);
      expect((await connVerify.database.ref("platformAdmins/sentinel").once("value")).val()).toBe(true);
    } finally {
      await connVerify.app.delete();
    }
  }, 120000);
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
    const badRestore = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      badGeoDir,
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

    // 4. --skip-rtdb restaura Firestore + Auth e preserva RTDB
    const skipRtdbRes = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--skip-rtdb",
      "--apply",
      "--log-dir",
      edgeLogs
    ]);
    expect(skipRtdbRes.err).toBe("");
    expect(skipRtdbRes.code).toBe(0);
    expect(parseTrailingJson(skipRtdbRes.out)).toMatchObject({
      applied: true,
      rtdb: { skipped: true, restored: false },
      auth: { skipped: false, usersUpdated: 1 }
    });

    const connAfterSkip = connectAdmin(target);
    try {
      expect((await connAfterSkip.auth.getUser("edge_u1")).emailVerified).toBe(false);
      expect(
        (await connAfterSkip.database.ref("platformAdmins/edge_u1").once("value")).val()
      ).toBe(true);
    } finally {
      await connAfterSkip.app.delete();
    }

    // 5. Restauração completa limpa RTDB de volta para null e preserva todos os tipos especiais
    const fullRes = runScript("scripts/ops/restore-production.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--backup",
      backupDir,
      "--apply",
      "--log-dir",
      edgeLogs
    ]);
    expect(fullRes.err).toBe("");
    expect(fullRes.code).toBe(0);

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
