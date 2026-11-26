// Testes no emulador real: Migração M010-scenes-v2 e cadeia completa M001 -> M010 no snapshot real.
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
import M010ScenesV2 from "../../scripts/migrations/M010-scenes-v2.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const SNAPSHOT_DIR = path.resolve(
  repoRoot,
  "local-data",
  "snapshots",
  "2026-11-17T12-55-15-040Z-production"
);
const PROJECT_ID = "demo-cpvtt-test";

let connection;
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p12-"));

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

describe("Migração M010-scenes-v2 + auditoria scene-v2", () => {
  it("converte mapImage, busca mimeType da mídia, remove sizeBytes/fogOfWar, repara cellSizePx 0 e é idempotente", async () => {
    await connection.firestore.doc("campaigns/camp_s").set({
      campaignId: "camp_s",
      gmId: "gm_1",
      name: "Mesa M10"
    });
    await connection.firestore.doc("campaigns/camp_s/media/med_webp").set({
      campaignId: "camp_s",
      category: "scene",
      mimeType: "image/webp",
      widthPx: 2000,
      heightPx: 1000,
      byteLength: 100,
      dataUrl: "data:image/webp;base64,AA",
      uploadedBy: "gm_1",
      visibleTo: ["ALL"]
    });
    await connection.firestore.doc("campaigns/camp_s/scenes/sc_media").set({
      id: "sc_media",
      campaignId: "camp_s",
      name: "Mapa Mídia",
      visibleToPlayers: true,
      visibleTo: ["ALL"],
      mapImage: {
        mediaId: "med_webp",
        externalUrl: null,
        widthPx: 2000,
        heightPx: 1000,
        sizeBytes: 98765
      },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 0, offsetX: 0, offsetY: 0, color: "#fff", opacity: 0.28 },
      fogOfWar: { enabled: true, defaultOpaque: true },
      isDeleted: false
    });
    await connection.firestore.doc("campaigns/camp_s/scenes/sc_url").set({
      id: "sc_url",
      campaignId: "camp_s",
      name: "Mapa URL",
      visibleTo: ["gm_1"],
      mapImage: {
        mediaId: null,
        externalUrl: "https://cdn.site/ext.png",
        mimeType: "image/png",
        widthPx: 1920,
        heightPx: 1080,
        sizeBytes: 0
      },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 48, offsetX: 0, offsetY: 0, color: "#fff", opacity: 0.28 },
      fogOfWar: { enabled: false, defaultOpaque: false },
      isDeleted: false
    });

    const sceneValidator = AUDIT_VALIDATORS.filter((v) => v.id === "scene-v2");

    // 1. Dry-run não grava
    const [sim] = await runMigrations({
      migrations: [M010ScenesV2],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: false,
      logDir,
      log: () => {}
    });
    expect(sim.applied).toBe(false);
    expect(sim.planned).toBe(2);

    // 2. Apply migra as 2 cenas
    const [applied] = await runMigrations({
      migrations: [M010ScenesV2],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });
    expect(applied.applied).toBe(true);
    expect(applied.summary).toEqual({
      scenesScanned: 2,
      scenesMigrated: 2,
      mapImagesConverted: 2,
      fogDefaultsConverted: 2,
      gridCellsRepaired: 1
    });

    const scMedia = (await connection.firestore.doc("campaigns/camp_s/scenes/sc_media").get()).data();
    expect(scMedia.mapImage).toEqual({
      image: { mediaId: "med_webp", url: null },
      mimeType: "image/webp",
      widthPx: 2000,
      heightPx: 1000
    });
    expect(scMedia.fogDefaults).toEqual({ enabled: true, defaultOpaque: true });
    expect(scMedia.grid.cellSizePx).toBe(64);
    expect("fogOfWar" in scMedia).toBe(false);
    expect("visibleToPlayers" in scMedia).toBe(false);
    expect("id" in scMedia).toBe(false);

    const scUrl = (await connection.firestore.doc("campaigns/camp_s/scenes/sc_url").get()).data();
    expect(scUrl.mapImage).toEqual({
      image: { mediaId: null, url: "https://cdn.site/ext.png" },
      mimeType: null,
      widthPx: 1920,
      heightPx: 1080
    });

    const docsAfter = await readAllFirestoreDocuments(connection.firestore);
    const audit = evaluateAuditData(
      { source: "emulator-m10-fixture", documents: docsAfter, database: {} },
      sceneValidator
    );
    expect(audit.report.samples).toEqual([]);
    expect(audit.report.violations).toBe(0);

    // 3. Idempotência
    const [second] = await runMigrations({
      migrations: [M010ScenesV2],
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
    it("cadeia completa M001 -> M010 no snapshot real de produção encerra TODOS os validadores de audit-v2 com 0 violações", async () => {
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
        M009TurnState,
        M010ScenesV2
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
      const auditAfter = evaluateAuditData({
        source: "emulator-m1-to-m10",
        documents: docsAfter,
        database: databaseAfter
      });
      expect(auditAfter.report.samples).toEqual([]);
      expect(auditAfter.report.violations).toBe(0);

      const [second] = await runMigrations({
        migrations: [M010ScenesV2],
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
