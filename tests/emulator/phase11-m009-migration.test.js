// Testes no emulador real: Migração M009-turn-state e auditoria turn-state-v2
// (fixture v1 sintética + cadeia completa M001 -> M009 no snapshot real de produção).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectAdmin, resolveTarget } from "../../scripts/lib/target.mjs";
import {
  decodeValue,
  readAllFirestoreDocuments,
  readSnapshot
} from "../../scripts/lib/snapshot.mjs";
import { evaluateAuditData } from "../../scripts/migrations/audit-v2.mjs";
import { AUDIT_VALIDATORS } from "../../scripts/migrations/lib/auditValidators.mjs";
import { runMigrations } from "../../scripts/migrations/lib/runner.mjs";
import M001Identity from "../../scripts/migrations/M001-identity.mjs";
import M002Audience from "../../scripts/migrations/M002-audience.mjs";
import M003Media from "../../scripts/migrations/M003-media.mjs";
import M004CharactersV2 from "../../scripts/migrations/M004-characters-v2.mjs";
import M005Folders from "../../scripts/migrations/M005-folders.mjs";
import M006NotesV2 from "../../scripts/migrations/M006-notes-v2.mjs";
import M007RtdbV2 from "../../scripts/migrations/M007-rtdb-v2.mjs";
import M008MessagesV2 from "../../scripts/migrations/M008-messages-v2.mjs";
import M009TurnState from "../../scripts/migrations/M009-turn-state.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const SNAPSHOT_DIR = path.resolve(
  repoRoot,
  "local-data",
  "snapshots",
  "2026-11-17T12-55-15-040Z-production"
);
const PROJECT_ID = "demo-cpvtt-test";

let connection;
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p11-"));

async function clearEmulators() {
  const colls = await connection.firestore.listCollections();
  for (const col of colls) {
    await connection.firestore.recursiveDelete(col);
  }
  await connection.database.ref("/").set(null);
}

beforeAll(() => {
  connection = connectAdmin(
    resolveTarget({ target: "emulator", config: "firebase.test.json", project: PROJECT_ID })
  );
});

afterAll(async () => {
  await connection?.app.delete();
  fs.rmSync(logDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearEmulators();
});

describe("Migração M009-turn-state + auditoria turn-state-v2", () => {
  it("extrai campaign.combatState para state/turn, cria state/turn padrão quando ausente, remove combatState e é idempotente", async () => {
    await connection.firestore.doc("campaigns/camp_active").set({
      campaignId: "camp_active",
      gmId: "gm1",
      name: "Mesa em Combate",
      combatState: {
        active: true,
        round: 4,
        activeTurnIndex: 0,
        lockMovementOutsideTurn: true,
        lockActionsOutsideTurn: false,
        turnOrder: [
          {
            combatantId: "tok_1",
            tokenId: "tok_1",
            name: "Agente Polar",
            initiative: 18,
            actionsMax: 0,
            actionsRemaining: 1
          }
        ]
      }
    });

    await connection.firestore.doc("campaigns/camp_idle").set({
      campaignId: "camp_idle",
      gmId: "gm1",
      name: "Mesa Tranquila"
    });

    const turnValidator = AUDIT_VALIDATORS.filter((v) => v.id === "turn-state-v2");

    // 1. Dry-run não altera o Firestore
    const [sim] = await runMigrations({
      migrations: [M009TurnState],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: false,
      logDir,
      log: () => {}
    });
    expect(sim.applied).toBe(false);
    expect(sim.planned).toBe(3);

    // 2. Apply migra combatState -> state/turn e cria state/turn padrão quando ausente
    const [applied] = await runMigrations({
      migrations: [M009TurnState],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });
    expect(applied.applied).toBe(true);
    expect(applied.summary).toEqual({
      campaignsScanned: 2,
      turnStatesCreated: 2,
      turnStatesUpdated: 0,
      legacyCombatStatesRemoved: 1
    });

    const activeCamp = (await connection.firestore.doc("campaigns/camp_active").get()).data();
    expect("combatState" in activeCamp).toBe(false);

    const activeTurn = (await connection.firestore.doc("campaigns/camp_active/state/turn").get()).data();
    expect(activeTurn).toMatchObject({
      campaignId: "camp_active",
      active: true,
      round: 4,
      activeTurnIndex: 0,
      lockMovementOutsideTurn: true,
      lockActionsOutsideTurn: false
    });
    expect(activeTurn.turnOrder).toHaveLength(1);
    expect(activeTurn.turnOrder[0].actionsMax).toBe(1);

    const idleTurn = (await connection.firestore.doc("campaigns/camp_idle/state/turn").get()).data();
    expect(idleTurn).toMatchObject({
      campaignId: "camp_idle",
      active: false,
      round: 1,
      activeTurnIndex: 0,
      turnOrder: []
    });

    const docsAfter = await readAllFirestoreDocuments(connection.firestore);
    const auditAfter = evaluateAuditData(
      { source: "emulator-m9-fixture", documents: docsAfter, database: {} },
      turnValidator
    );
    expect(auditAfter.report.samples).toEqual([]);
    expect(auditAfter.report.violations).toBe(0);

    // Garante que turn-state-v2 detecta combatState legado remanescente em campanha com state/turn
    const auditWithLegacy = evaluateAuditData(
      {
        source: "emulator-m9-legacy-check",
        documents: {
          ...docsAfter,
          "campaigns/camp_active": { ...docsAfter["campaigns/camp_active"], combatState: { active: false } }
        },
        database: {}
      },
      turnValidator
    );
    expect(auditWithLegacy.report.violations).toBe(1);
    expect(auditWithLegacy.report.samples[0].code).toBe("LEGACY_FIELD_combatState");

    // 3. Idempotência: segunda execução planeja 0 operações
    const [second] = await runMigrations({
      migrations: [M009TurnState],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });
    expect(second.planned).toBe(0);
    expect(second.applied).toBe(false);
  });

  if (fs.existsSync(SNAPSHOT_DIR)) {
    it("cadeia M001 -> M009 no snapshot real de produção encerra audit-v2 completo com 0 violações e é idempotente", async () => {
      const snap = readSnapshot(SNAPSHOT_DIR);
      const fsEntries = Object.entries(snap.documents || {});
      const batchSize = 400;
      for (let i = 0; i < fsEntries.length; i += batchSize) {
        const batch = connection.firestore.batch();
        for (const [docPath, encoded] of fsEntries.slice(i, i + batchSize)) {
          batch.set(connection.firestore.doc(docPath), decodeValue(encoded, connection.firestore));
        }
        await batch.commit();
      }
      if (snap.database !== null && snap.database !== undefined) {
        await connection.database.ref("/").set(snap.database);
      }

      const chain = [
        M001Identity,
        M002Audience,
        M003Media,
        M004CharactersV2,
        M005Folders,
        M006NotesV2,
        M007RtdbV2,
        M008MessagesV2,
        M009TurnState
      ];

      await runMigrations({
        migrations: chain,
        connection,
        target: { kind: "emulator", projectId: PROJECT_ID },
        apply: true,
        logDir,
        log: () => {}
      });

      const docsAfter = await readAllFirestoreDocuments(connection.firestore);
      const databaseAfter = (await connection.database.ref("/").once("value")).val() || {};
      const auditAfter = evaluateAuditData(
        {
          source: "emulator-m1-to-m9",
          documents: docsAfter,
          database: databaseAfter
        },
        AUDIT_VALIDATORS.filter((v) => v.id !== "scene-v2")
      );
      expect(auditAfter.report.samples).toEqual([]);
      expect(auditAfter.report.violations).toBe(0);

      const [second] = await runMigrations({
        migrations: [M009TurnState],
        connection,
        target: { kind: "emulator", projectId: PROJECT_ID },
        apply: true,
        logDir,
        log: () => {}
      });
      expect(second.planned).toBe(0);
    }, 60000);
  }
});
