// Testes no emulador real: Migração M008-messages-v2 e auditoria messages-v2
// (fixture v1 sintética completa + cadeia M001 -> M008 no snapshot real de produção).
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

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const SNAPSHOT_DIR = path.resolve(
  repoRoot,
  "local-data",
  "snapshots",
  "2026-11-17T12-55-15-040Z-production"
);
const PROJECT_ID = "demo-cpvtt-test";

let connection;
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p9-"));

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

describe("Migração M008-messages-v2 + auditoria messages-v2", () => {
  it("converte fixture v1 completa (seq, state/chat, Base64 -> media com união de audiência, appliedEffects array -> mapa, sem Defesa) com 0 violações e idempotência", async () => {
    const campId = "camp_m8_fixture";
    const sharedDataUrl = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

    await connection.firestore.doc(`campaigns/${campId}`).set({
      campaignId: campId,
      gmId: "gm_m8",
      name: "Mesa M8"
    });

    // Mensagem 1 (gm_only) com avatar Base64
    await connection.firestore.doc(`campaigns/${campId}/messages/m_01_gm`).set({
      type: "text",
      visibility: "gm_only",
      visibleTo: ["gm_m8"],
      senderId: "gm_m8",
      senderName: "Mestre",
      senderPhotoURL: sharedDataUrl,
      content: "Segredo do mestre",
      timestampMs: 1000
    });

    // Mensagem 2 (pública) reutilizando o MESMO avatar Base64 -> audiência da mídia precisa expandir para ["ALL"]
    await connection.firestore.doc(`campaigns/${campId}/messages/m_02_pub`).set({
      type: "emote",
      visibility: "public",
      visibleTo: ["ALL"],
      senderId: "player1",
      senderName: "Pinguim",
      senderPhotoURL: sharedDataUrl,
      icon: "wave",
      timestampMs: 2000
    });

    // Mensagem 3 (ability_roll legado) com targetInfo.defense, appliedEffects em array e sem roll.kind explícito
    await connection.firestore.doc(`campaigns/${campId}/messages/m_03_roll`).set({
      type: "ability_roll",
      visibility: "public",
      visibleTo: ["ALL"],
      senderId: "player1",
      senderName: "Herói",
      characterId: "char_p1",
      characterMediaId: "med_char_p1",
      icon: "sword",
      timestampMs: 3000,
      rollData: {
        title: "Ataque com Peixe",
        categoryColor: "#02529c",
        rolls: [{ label: "Acerto", total: 17, isCrit: false, isFumble: false }],
        targetInfo: {
          tokenId: "tok_goblin",
          sceneId: "scene_1",
          characterId: "char_npc",
          name: "Goblin",
          defense: 15,
          isAttackRoll: true,
          isHit: true
        },
        appliedEffects: [
          {
            effectType: "damage",
            scaleMode: "full",
            finalValue: 6,
            targetTokenId: "tok_goblin",
            targetName: "Goblin",
            appliedBy: "gm_m8"
          }
        ]
      }
    });

    // Mensagem 4 (skill_ping legado) com desempate determinístico por id (mesmo timestampMs que m_03_roll)
    await connection.firestore.doc(`campaigns/${campId}/messages/m_04_ping`).set({
      type: "skill_ping",
      visibility: "public",
      visibleTo: ["ALL"],
      senderId: "player1",
      senderName: "Herói",
      characterId: "char_p1",
      timestampMs: 3000,
      skillData: {
        name: "Bola de Neve",
        hitFormula: "1d20 + @destreza",
        effectFormula: "1d6"
      }
    });

    // 1. Dry-run não grava nada
    const [sim] = await runMigrations({
      migrations: [M008MessagesV2],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: false,
      logDir,
      log: () => {}
    });
    expect(sim.applied).toBe(false);
    expect(sim.planned).toBeGreaterThan(0);
    expect((await connection.firestore.doc(`campaigns/${campId}/state/chat`).get()).exists).toBe(false);

    // 2. Apply executa migração completa
    const [applied] = await runMigrations({
      migrations: [M008MessagesV2],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });
    expect(applied.applied).toBe(true);
    expect(applied.summary.messagesScanned).toBe(4);
    expect(applied.summary.messagesUpdated).toBe(4);
    expect(applied.summary.chatStatesUpdated).toBe(1);
    expect(applied.summary.base64AvatarsMoved).toBe(2);
    expect(applied.summary.mediaCreated).toBe(1);
    expect(applied.summary.legacyKindsClassified).toBe(1);
    expect(applied.summary.legacyKindBreakdown.attack).toBe(1);

    // Verifica state/chat
    const chatState = (
      await connection.firestore.doc(`campaigns/${campId}/state/chat`).get()
    ).data();
    expect(chatState).toEqual({
      campaignId: campId,
      lastSeq: 4,
      lastMessageId: "m_04_ping"
    });

    // Verifica união de audiência da mídia compartilhada (gm_only + public => ["ALL"])
    const msg1 = (await connection.firestore.doc(`campaigns/${campId}/messages/m_01_gm`).get()).data();
    const msg2 = (await connection.firestore.doc(`campaigns/${campId}/messages/m_02_pub`).get()).data();
    expect(msg1.seq).toBe(1);
    expect(msg2.seq).toBe(2);
    expect(msg1.sender.image.mediaId).toBeTruthy();
    expect(msg1.sender.image.mediaId).toBe(msg2.sender.image.mediaId);
    expect(msg1.sender.image.url).toBeNull();
    const avatarMedia = (
      await connection.firestore
        .doc(`campaigns/${campId}/media/${msg1.sender.image.mediaId}`)
        .get()
    ).data();
    expect(avatarMedia.visibleTo).toEqual(["ALL"]);
    expect(avatarMedia.dataUrl).toBe(sharedDataUrl);

    // Verifica ability_roll -> roll, sem campos legados, sem Defesa, appliedEffects mapa
    const msg3 = (await connection.firestore.doc(`campaigns/${campId}/messages/m_03_roll`).get()).data();
    expect(msg3.type).toBe("roll");
    expect(msg3.seq).toBe(3);
    expect(msg3.status).toBe("committed");
    expect(msg3.roll.kind).toBe("attack");
    expect(msg3.roll.hitEvaluation).toEqual({
      status: "done",
      results: [{ tokenId: "tok_goblin", hit: true, crit: false, fumble: false }]
    });
    expect(msg3.roll.targets[0]).not.toHaveProperty("defense");
    expect(msg3.roll.appliedEffects.legacy_0).toMatchObject({
      effectType: "damage",
      finalValue: 6,
      targetLabel: "Goblin"
    });
    expect(msg3).not.toHaveProperty("rollData");
    expect(msg3).not.toHaveProperty("timestampMs");
    expect(msg3).not.toHaveProperty("senderId");

    // 3. Auditoria audit-v2: 0 violações
    const documents = await readAllFirestoreDocuments(connection.firestore);
    const database = (await connection.database.ref("/").once("value")).val();
    const audit = evaluateAuditData({ source: "emulator-m8-fixture", documents, database });
    expect(audit.report.samples).toEqual([]);
    expect(audit.report.violations).toBe(0);

    // 4. Idempotência: segunda execução planeja 0 operações
    const [second] = await runMigrations({
      migrations: [M008MessagesV2],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });
    expect(second.planned).toBe(0);
  });

  it("executa cadeia completa M001 → M008 no snapshot real de produção com 0 violações em audit-v2 e idempotência", async () => {
    if (!fs.existsSync(SNAPSHOT_DIR)) return;

    const snap = readSnapshot(SNAPSHOT_DIR);
    for (const [docPath, raw] of Object.entries(snap.documents || {})) {
      await connection.firestore.doc(docPath).set(decodeValue(raw, connection.firestore));
    }
    if (snap.database !== undefined && snap.database !== null) {
      await connection.database.ref("/").set(snap.database);
    }

    const firstRun = await runMigrations({
      migrations: [
        M001Identity,
        M002Audience,
        M003Media,
        M004CharactersV2,
        M005Folders,
        M006NotesV2,
        M007RtdbV2,
        M008MessagesV2
      ],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });

    const m008Result = firstRun.find((r) => r.id === "M008-messages-v2");
    expect(m008Result).toBeDefined();
    expect(m008Result.summary.messagesScanned).toBe(114);
    expect(m008Result.summary.base64AvatarsMoved).toBe(13);
    expect(m008Result.summary.mediaCreated).toBeGreaterThanOrEqual(1);
    expect(m008Result.summary.chatStatesUpdated).toBe(1);

    const chatState = (
      await connection.firestore.doc("campaigns/main-table/state/chat").get()
    ).data();
    expect(chatState.lastSeq).toBe(114);
    expect(typeof chatState.lastMessageId).toBe("string");

    const documents = await readAllFirestoreDocuments(connection.firestore);
    const database = (await connection.database.ref("/").once("value")).val();
    const audit = evaluateAuditData(
      {
        source: "emulator-snapshot-m8",
        documents,
        database
      },
      AUDIT_VALIDATORS.filter((v) => v.id !== "scene-v2")
    );
    expect(audit.report.samples).toEqual([]);
    expect(audit.report.violations).toBe(0);

    const [second] = await runMigrations({
      migrations: [M008MessagesV2],
      connection,
      target: { kind: "emulator", projectId: PROJECT_ID },
      apply: true,
      logDir,
      log: () => {}
    });
    expect(second.planned).toBe(0);
  }, 60_000);
});
