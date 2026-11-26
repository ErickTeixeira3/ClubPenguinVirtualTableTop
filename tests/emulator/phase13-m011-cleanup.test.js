// Testes no emulador real: Migração M011-cleanup, auditoria completa (incluindo campaign-identity-media-v2)
// e cadeia integral M001 -> M011 sobre o snapshot real de produção.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Timestamp } from "firebase-admin/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  decodeValue,
  readAllFirestoreDocuments,
  readSnapshot
} from "../../scripts/lib/snapshot.mjs";
import { connectAdmin, resolveTarget } from "../../scripts/lib/target.mjs";
import { evaluateAuditData } from "../../scripts/migrations/audit-v2.mjs";
import M011Cleanup from "../../scripts/migrations/M011-cleanup.mjs";
import { MIGRATIONS } from "../../scripts/migrations/registry.mjs";
import { runMigrations } from "../../scripts/migrations/lib/runner.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const SNAPSHOT_DIR = path.resolve(
  repoRoot,
  "local-data",
  "snapshots",
  "2026-11-17T12-55-15-040Z-production"
);
const PROJECT_ID = "demo-cpvtt-test";

let connection;
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p13-"));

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

describe("Migração M011-cleanup + auditoria global v2", () => {
  it("aborta sem apagar dados quando pré-requisitos de M001/M008/M009 (members, state/chat, state/turn) não existem", async () => {
    const now = Timestamp.now();
    await connection.firestore.doc("campaigns/camp_unmigrated").set({
      campaignId: "camp_unmigrated",
      name: "Campanha V1",
      gmId: "gm_1",
      activeSceneId: null,
      schemaVersion: 2,
      players: { gm_1: { role: "gm" } },
      combatState: { active: true, round: 2 },
      createdAt: now,
      updatedAt: now
    });

    await expect(
      runMigrations({
        migrations: [M011Cleanup],
        connection,
        target: { kind: "emulator", projectId: PROJECT_ID },
        apply: true,
        logDir,
        log: () => {}
      })
    ).rejects.toThrow(/pré-requisitos das migrações M001–M010 ausentes/);

    // Confirma que nenhum dado legado foi destruído
    const snap = await connection.firestore.doc("campaigns/camp_unmigrated").get();
    expect(snap.data().combatState).toEqual({ active: true, round: 2 });
    expect(snap.data().players).toEqual({ gm_1: { role: "gm" } });
  });

  it("recusa limpar quando há violação estrutural não-legada no audit-v2", async () => {
    const now = Timestamp.now();
    await connection.firestore.doc("campaigns/camp_bad").set({
      campaignId: "camp_bad",
      name: "Campanha Incompleta",
      gmId: "gm_1",
      activeSceneId: null,
      schemaVersion: 2,
      players: { gm_1: {} },
      createdAt: now,
      updatedAt: now
    });
    await connection.firestore.doc("campaigns/camp_bad/members/gm_1").set({
      campaignId: "camp_bad",
      uid: "gm_1",
      displayName: "Mestre",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null,
      joinedAt: now,
      createdAt: now,
      updatedAt: now
    });
    await connection.firestore.doc("campaigns/camp_bad/state/chat").set({
      campaignId: "camp_bad",
      lastSeq: 0,
      lastMessageId: null,
      updatedAt: now
    });
    await connection.firestore.doc("campaigns/camp_bad/state/turn").set({
      campaignId: "camp_bad",
      active: false,
      round: 1,
      activeTurnIndex: 0,
      lockMovementOutsideTurn: false,
      lockActionsOutsideTurn: false,
      turnOrder: [],
      updatedAt: now
    });
    // Cena inválida (cellSizePx = 0) bloqueia a limpeza cega
    await connection.firestore.doc("campaigns/camp_bad/scenes/sc_bad").set({
      campaignId: "camp_bad",
      name: "Cena Quebrada",
      visibleTo: ["ALL"],
      mapImage: { image: { mediaId: null, url: null }, mimeType: null, widthPx: 1000, heightPx: 800 },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 0, offsetX: 0, offsetY: 0, color: "#fff", opacity: 0.28 },
      fogDefaults: { enabled: false, defaultOpaque: false },
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now
    });

    await expect(
      runMigrations({
        migrations: [M011Cleanup],
        connection,
        target: { kind: "emulator", projectId: PROJECT_ID },
        apply: false,
        logDir,
        log: () => {}
      })
    ).rejects.toThrow(/audit-v2 ainda reporta/);
  });

  it("remove campos e nós legados remanescentes no Firestore e RTDB, zera audit-v2 e é idempotente", async () => {
    const now = Timestamp.now();

    await connection.firestore.doc("campaigns/camp_clean").set({
      campaignId: "camp_clean",
      name: "Mesa M11",
      gmId: "gm_1",
      activeSceneId: "sc_1",
      schemaVersion: 2,
      players: { gm_1: { role: "gm" } },
      authorizedUsers: [],
      combatState: { active: false },
      createdAt: now,
      updatedAt: now
    });
    await connection.firestore.doc("campaigns/camp_clean/members/gm_1").set({
      campaignId: "camp_clean",
      uid: "gm_1",
      displayName: "Mestre",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null,
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
      role: "gm",
      avatarRemoved: false,
      photoURL: "https://legacy.example/a.png"
    });
    await connection.firestore.doc("campaigns/camp_clean/invites/p1@example.com").set({
      campaignId: "camp_clean",
      email: "p1@example.com",
      defaultDisplayName: "Pinguim",
      acceptedBy: null,
      role: "player",
      createdAt: now
    });
    await connection.firestore.doc("campaigns/camp_clean/characters/ch_v2").set({
      campaignId: "camp_clean",
      type: "pc",
      ownerId: "gm_1",
      folderId: null,
      visibleTo: ["ALL", "gm_1"],
      editableBy: ["gm_1"],
      name: "Rookie",
      cardColor: "#007bc7",
      level: 1,
      xp: 0,
      coins: 0,
      defense: 10,
      movementBudgetMeters: 9,
      avatar: { mediaId: null, url: null },
      token: { image: { mediaId: null, url: null }, sizeInCells: 1, showName: true },
      resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
      attributes: { forca: { key: "forca", label: "Força", value: 2, order: 0 } },
      skills: {
        acrobacia: {
          key: "acrobacia",
          name: "Acrobacia",
          attributeKey: "forca",
          attr: "forca",
          bonus: 1,
          order: 0
        }
      },
      abilities: {
        ab_1: {
          id: "ab_1",
          name: "Bola de Neve",
          icon: "snowball",
          elementColor: "#38bdf8",
          cost: { resource: "mp", amount: 1 },
          costResource: "mp",
          costAmount: 1,
          hitFormula: "1d20",
          effectFormula: "1d6",
          trigger: "active",
          effectType: "damage",
          rollKind: "attack",
          range: { type: "ranged", distanceMeters: 9 },
          rangeType: "ranged",
          rangeMeters: 9,
          aoe: { type: "circle", radiusMeters: 3, coneAngleDeg: 60 },
          aoeType: "circle",
          aoeRadiusMeters: 3,
          savingThrow: {
            enabled: false,
            dcFormula: "12",
            attributeKey: "forca",
            attribute: "forca",
            effectDescription: ""
          },
          description: "",
          order: 0
        }
      },
      inventory: {
        it_1: {
          id: "it_1",
          name: "Poção",
          icon: "potion_red",
          qty: 2,
          quantity: 2,
          elementColor: "#ef4444",
          rollFormula: "",
          trigger: "active",
          effectType: "heal",
          rollKind: null,
          consumeOnUse: true,
          savingThrow: {
            enabled: false,
            dcFormula: "",
            attributeKey: "forca",
            effectDescription: ""
          },
          description: "",
          order: 0
        }
      },
      rollGroups: {},
      hotbar: { "1": null, "2": null, "3": null, "4": null, "5": null, "6": null, "7": null, "8": null, "9": null },
      biography: "",
      notes: "",
      rev: 1,
      recentOps: {},
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now
    });
    await connection.firestore.doc("campaigns/camp_clean/media/med_1").set({
      campaignId: "camp_clean",
      category: "avatar",
      mimeType: "image/webp",
      widthPx: 128,
      heightPx: 128,
      byteLength: 42,
      dataUrl: "data:image/webp;base64,AA==",
      uploadedBy: "gm_1",
      visibleTo: ["ALL"],
      createdAt: now,
      sizeBytes: 42,
      isDeleted: false
    });
    await connection.firestore.doc("campaigns/camp_clean/media/med_1/chunks/0").set({
      data: "legacy-chunk"
    });
    await connection.firestore.doc("campaigns/camp_clean/characters/legacy_fld_doc").set({
      isFolder: true,
      name: "Pasta Órfã"
    });
    await connection.firestore.doc("campaigns/camp_clean/scenes/sc_1").set({
      campaignId: "camp_clean",
      name: "Cena V2 com Resto",
      visibleTo: ["ALL"],
      visibleToPlayers: true,
      fogOfWar: { enabled: false },
      mapImage: {
        image: { mediaId: null, url: null },
        mimeType: null,
        widthPx: 1920,
        heightPx: 1080,
        sizeBytes: 0
      },
      grid: {
        enabled: true,
        snapToGrid: true,
        cellSizePx: 64,
        offsetX: 0,
        offsetY: 0,
        color: "#ffffff",
        opacity: 0.28
      },
      fogDefaults: { enabled: false, defaultOpaque: false },
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now
    });
    await connection.firestore.doc("campaigns/camp_clean/state/turn").set({
      campaignId: "camp_clean",
      active: false,
      round: 1,
      activeTurnIndex: 0,
      lockMovementOutsideTurn: false,
      lockActionsOutsideTurn: false,
      turnOrder: [],
      updatedAt: now
    });
    await connection.firestore.doc("campaigns/camp_clean/state/chat").set({
      campaignId: "camp_clean",
      lastSeq: 0,
      lastMessageId: null,
      updatedAt: now
    });

    await connection.database.ref("vtt_realtime/camp_clean").set({
      fog: {
        sc_1: {
          enabled: false,
          campaignId: "camp_clean",
          sceneId: "sc_1",
          drawings: { d_old: { type: "stroke" } },
          pings: { p_old: { x: 1, y: 2 } },
          areas: {
            a_1: {
              id: "a_1",
              op: "reveal",
              x: 0,
              y: 0,
              w: 64,
              h: 64,
              campaignId: "camp_clean",
              sceneId: "sc_1"
            }
          }
        }
      },
      presence: {
        gm_1: {
          online: true,
          conn_1: {
            kind: "main",
            connectedAt: 1700000000000,
            campaignId: "camp_clean"
          }
        }
      }
    });

    const docsBefore = await readAllFirestoreDocuments(connection.firestore);
    const dbBefore = (await connection.database.ref("/").once("value")).val() || {};
    const auditBefore = evaluateAuditData({
      source: "m11-before",
      documents: docsBefore,
      database: dbBefore
    });
    expect(auditBefore.report.violations).toBeGreaterThan(0);

    // 1. Dry-run não grava
    const [sim] = await runMigrations({
      migrations: [M011Cleanup],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: false,
      logDir,
      log: () => {}
    });
    expect(sim.applied).toBe(false);
    expect(sim.planned).toBeGreaterThan(0);

    // 2. Apply limpa tudo
    const [applied] = await runMigrations({
      migrations: [M011Cleanup],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });
    expect(applied.applied).toBe(true);
    expect(applied.summary.firestoreDocsDeleted).toBe(2);
    expect(applied.summary.rtdbNodesRemoved).toBeGreaterThan(0);

    const docsAfter = await readAllFirestoreDocuments(connection.firestore);
    const dbAfter = (await connection.database.ref("/").once("value")).val() || {};
    const auditAfter = evaluateAuditData({
      source: "m11-after",
      documents: docsAfter,
      database: dbAfter
    });
    expect(auditAfter.report.samples).toEqual([]);
    expect(auditAfter.report.violations).toBe(0);

    // 3. Idempotência
    const [second] = await runMigrations({
      migrations: [M011Cleanup],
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
    it("cadeia integral M001 -> M011 (registry.mjs) no snapshot real de produção zera todos os validadores e é idempotente", async () => {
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

      expect(MIGRATIONS.map((m) => m.id)).toContain("M011-cleanup");

      await runMigrations({
        migrations: MIGRATIONS,
        connection,
        target: { kind: "emulator", projectId: PROJECT_ID },
        apply: true,
        logDir,
        log: () => {}
      });

      const docsAfter = await readAllFirestoreDocuments(connection.firestore);
      const databaseAfter = (await connection.database.ref("/").once("value")).val() || {};
      const auditAfter = evaluateAuditData({
        source: "emulator-m1-to-m11",
        documents: docsAfter,
        database: databaseAfter
      });
      expect(auditAfter.report.samples).toEqual([]);
      expect(auditAfter.report.violations).toBe(0);

      const [second] = await runMigrations({
        migrations: [M011Cleanup],
        connection,
        target: { kind: "emulator", projectId: PROJECT_ID },
        apply: true,
        logDir,
        log: () => {}
      });
      expect(second.planned).toBe(0);
      expect(second.applied).toBe(false);
    }, 60000);
  }
});
