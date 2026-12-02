// Rules Tests: payloads reais dos serviços (scene, media, campaign, compendium, profile, fog, turn)
// exercitados diretamente contra firestore.rules e database.rules.json nos emuladores.
import fs from "node:fs";
import path from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import { ref as rtdbRef, get as rtdbGet, set as rtdbSet } from "firebase/database";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPENDIUM_TYPES,
  EFFECT_TYPES,
  ROLL_KINDS
} from "../../src/domain/constants.js";
import {
  campaignDocPath,
  compendiumEntryDocPath,
  mediaDocPath,
  memberDocPath,
  sceneDocPath,
  turnStateDocPath
} from "../../src/infra/firestorePaths.js";
import {
  metaRootPath,
  sceneFogPath
} from "../../src/infra/rtdbPaths.js";

vi.mock("../../src/infra/firebase.js", () => ({
  db: {},
  rtdb: {},
  auth: {},
  DEFAULT_CAMPAIGN_ID: "main-table"
}));

const { setActiveScene, updateCampaignName } = await import(
  "../../src/services/campaignService.js"
);
const {
  createCompendiumEntry,
  softDeleteCompendiumEntry,
  updateCompendiumEntry
} = await import("../../src/services/compendiumService.js");
const {
  addFogArea,
  initializeSceneFog,
  resetFogCoverAll,
  setFogEnabled
} = await import("../../src/services/fogService.js");
const {
  clearMediaAudienceCache,
  clearMediaMetadataCache,
  grantMediaAudience,
  uploadCompressedMedia
} = await import("../../src/services/mediaService.js");
const { updateMemberProfile } = await import(
  "../../src/services/profileService.js"
);
const { createScene, softDeleteScene, updateScene } = await import(
  "../../src/services/sceneService.js"
);
const {
  advanceCampaignTurn,
  consumeCampaignTurnAction,
  consumeCampaignTurnMovement,
  persistTurnState,
  regressCampaignTurn,
  startTurnCombat,
  stopTurnCombat
} = await import("../../src/services/turnService.js");

const repoRoot = path.resolve(import.meta.dirname, "../..");
const CAMPAIGN = "camp_srv_rules";
const TINY_WEBP_DATA_URL =
  "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx));
const fsAs = (uid) =>
  env
    .authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true })
    .firestore();
const rtdbAs = (uid) =>
  env
    .authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true })
    .database();

async function seedBaseCampaign() {
  await seed(async (ctx) => {
    const adminFs = ctx.firestore();
    const adminRtdb = ctx.database();

    await setDoc(doc(adminFs, campaignDocPath(CAMPAIGN)), {
      campaignId: CAMPAIGN,
      name: "Mesa Serviços",
      gmId: "gm_a",
      activeSceneId: null,
      schemaVersion: 2,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(adminFs, memberDocPath(CAMPAIGN, "gm_a")), {
      uid: "gm_a",
      campaignId: CAMPAIGN,
      displayName: "Mestre",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(adminFs, memberDocPath(CAMPAIGN, "player_a")), {
      uid: "player_a",
      campaignId: CAMPAIGN,
      displayName: "Jogador A",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(adminFs, memberDocPath(CAMPAIGN, "player_b")), {
      uid: "player_b",
      campaignId: CAMPAIGN,
      displayName: "Jogador B",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    await rtdbSet(rtdbRef(adminRtdb, metaRootPath(CAMPAIGN)), {
      gmId: "gm_a",
      members: {
        gm_a: true,
        player_a: true,
        player_b: true
      }
    });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-cpvtt-test",
    firestore: {
      rules: fs.readFileSync(path.join(repoRoot, "firestore.rules"), "utf8")
    },
    database: {
      rules: fs.readFileSync(path.join(repoRoot, "database.rules.json"), "utf8")
    }
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearDatabase();
  clearMediaMetadataCache();
  clearMediaAudienceCache();
  await seedBaseCampaign();
});

describe("Payloads reais de serviços contra Security Rules (TST-1)", () => {
  it("sceneService: Mestre cria (com fogDefaults), atualiza e exclui; não-GM é bloqueado nas regras", async () => {
    const gmFs = fsAs("gm_a");
    const gmRtdb = rtdbAs("gm_a");
    const playerFs = fsAs("player_a");

    const sceneId = await assertSucceeds(
      createScene({
        campaignId: CAMPAIGN,
        gmId: "gm_a",
        user: { uid: "gm_a" },
        isGM: true,
        name: "Iceberg",
        externalUrl: "https://example.invalid/iceberg.webp",
        widthPx: 1600,
        heightPx: 900,
        isPublic: true,
        grid: { enabled: true, snapToGrid: true, cellSizePx: 64, color: "#ffffff", opacity: 0.3 },
        fogDefaults: { enabled: true, defaultOpaque: true },
        firestoreDb: gmFs,
        realtimeDb: gmRtdb
      })
    );

    const createdSnap = await assertSucceeds(getDoc(doc(playerFs, sceneDocPath(CAMPAIGN, sceneId))));
    expect(createdSnap.exists()).toBe(true);
    expect(createdSnap.data().name).toBe("Iceberg");

    const fogSnap = await assertSucceeds(rtdbGet(rtdbRef(gmRtdb, sceneFogPath(CAMPAIGN, sceneId))));
    expect(fogSnap.val()?.enabled).toBe(true);

    await assertSucceeds(
      updateScene({
        campaignId: CAMPAIGN,
        gmId: "gm_a",
        user: { uid: "gm_a" },
        isGM: true,
        sceneId,
        updates: { name: "Iceberg Noturno", isPublic: false },
        firestoreDb: gmFs
      })
    );
    await assertFails(getDoc(doc(playerFs, sceneDocPath(CAMPAIGN, sceneId))));

    await assertSucceeds(
      softDeleteScene({
        campaignId: CAMPAIGN,
        sceneId,
        user: { uid: "gm_a" },
        isGM: true,
        firestoreDb: gmFs
      })
    );

    await assertFails(
      createScene({
        campaignId: CAMPAIGN,
        gmId: "gm_a",
        user: { uid: "player_a" },
        isGM: true,
        name: "Cena Invasora",
        externalUrl: "https://example.invalid/bad.webp",
        firestoreDb: playerFs,
        realtimeDb: rtdbAs("player_a")
      })
    );
  });

  it("mediaService: uploadCompressedMedia + grantMediaAudience respeitam regras de leitura e expansão monotônica", async () => {
    const playerAFs = fsAs("player_a");
    const playerBFs = fsAs("player_b");
    const strangerFs = fsAs("outsider");

    const uploaded = await assertSucceeds(
      uploadCompressedMedia({
        compressed: {
          dataUrl: TINY_WEBP_DATA_URL,
          widthPx: 64,
          heightPx: 64,
          sizeBytes: 58,
          mimeType: "image/webp"
        },
        category: "avatar",
        campaignId: CAMPAIGN,
        uploadedBy: "player_a",
        visibleTo: ["player_a"],
        firestoreDb: playerAFs
      })
    );
    expect(uploaded.mediaId).toMatch(/^media_/);

    await assertSucceeds(getDoc(doc(playerAFs, mediaDocPath(CAMPAIGN, uploaded.mediaId))));
    await assertFails(getDoc(doc(playerBFs, mediaDocPath(CAMPAIGN, uploaded.mediaId))));

    await assertSucceeds(
      grantMediaAudience({
        campaignId: CAMPAIGN,
        mediaId: uploaded.mediaId,
        visibleTo: ["ALL"],
        firestoreDb: playerAFs
      })
    );

    await assertSucceeds(getDoc(doc(playerBFs, mediaDocPath(CAMPAIGN, uploaded.mediaId))));
    await assertFails(getDoc(doc(strangerFs, mediaDocPath(CAMPAIGN, uploaded.mediaId))));
  });

  it("campaignService: apenas Mestre altera nome e activeSceneId", async () => {
    const gmFs = fsAs("gm_a");
    const playerFs = fsAs("player_a");

    await assertSucceeds(
      updateCampaignName({
        campaignId: CAMPAIGN,
        name: "Campanha Polar",
        firestoreDb: gmFs
      })
    );
    await assertSucceeds(
      setActiveScene({
        campaignId: CAMPAIGN,
        sceneId: "scene_1",
        firestoreDb: gmFs
      })
    );

    const snap = await assertSucceeds(getDoc(doc(playerFs, campaignDocPath(CAMPAIGN))));
    expect(snap.data().name).toBe("Campanha Polar");
    expect(snap.data().activeSceneId).toBe("scene_1");

    await assertFails(
      updateCampaignName({
        campaignId: CAMPAIGN,
        name: "Hack",
        firestoreDb: playerFs
      })
    );
    await assertFails(
      setActiveScene({
        campaignId: CAMPAIGN,
        sceneId: "scene_hack",
        firestoreDb: playerFs
      })
    );
  });

  it("compendiumService: Mestre cria/atualiza/exclui e jogador lê apenas visíveis sem poder escrever", async () => {
    const gmFs = fsAs("gm_a");
    const playerFs = fsAs("player_a");

    const created = await assertSucceeds(
      createCompendiumEntry({
        firestoreDb: gmFs,
        campaignId: CAMPAIGN,
        user: { uid: "gm_a" },
        gmId: "gm_a",
        isRealGM: true,
        entry: {
          type: COMPENDIUM_TYPES.ABILITY,
          name: "Jato de Neve",
          rollKind: ROLL_KINDS.ATTACK,
          effectType: EFFECT_TYPES.DAMAGE,
          hitFormula: "1d20 + @forca",
          effectFormula: "1d8",
          cost: { resource: "mp", amount: 2 },
          isPublic: true
        }
      })
    );

    await assertSucceeds(getDoc(doc(playerFs, compendiumEntryDocPath(CAMPAIGN, created.id))));

    await assertSucceeds(
      updateCompendiumEntry({
        firestoreDb: gmFs,
        campaignId: CAMPAIGN,
        entryId: created.id,
        user: { uid: "gm_a" },
        gmId: "gm_a",
        isRealGM: true,
        updates: { name: "Jato Ártico", isPublic: false },
        currentEntry: created
      })
    );
    await assertFails(getDoc(doc(playerFs, compendiumEntryDocPath(CAMPAIGN, created.id))));

    await assertSucceeds(
      softDeleteCompendiumEntry({
        firestoreDb: gmFs,
        campaignId: CAMPAIGN,
        entryId: created.id,
        user: { uid: "gm_a" },
        isRealGM: true
      })
    );

    await assertFails(
      createCompendiumEntry({
        firestoreDb: playerFs,
        campaignId: CAMPAIGN,
        user: { uid: "player_a" },
        gmId: "gm_a",
        isRealGM: true,
        entry: { name: "Golpe Ilegal", isPublic: true }
      })
    );
  });

  it("profileService: membro atualiza próprio displayName e avatar; alteração em outro membro falha", async () => {
    const playerAFs = fsAs("player_a");
    const playerBFs = fsAs("player_b");

    await assertSucceeds(
      updateMemberProfile({
        campaignId: CAMPAIGN,
        uid: "player_a",
        currentMember: { uid: "player_a", campaignId: CAMPAIGN, displayName: "Jogador A" },
        displayName: "Pinguim Explorador",
        photoURL: "https://example.invalid/avatar.webp",
        firestoreDb: playerAFs,
        authInstance: null
      })
    );

    await assertSucceeds(
      updateMemberProfile({
        campaignId: CAMPAIGN,
        uid: "player_a",
        currentMember: { uid: "player_a", campaignId: CAMPAIGN, displayName: "Pinguim Explorador" },
        displayName: "Pinguim Explorador",
        avatarAction: "remove",
        firestoreDb: playerAFs,
        authInstance: null
      })
    );

    const updatedSnap = await assertSucceeds(getDoc(doc(playerAFs, memberDocPath(CAMPAIGN, "player_a"))));
    expect(updatedSnap.data()).toMatchObject({
      displayName: "Pinguim Explorador",
      avatar: { mediaId: null, url: null }
    });

    await assertFails(
      updateMemberProfile({
        campaignId: CAMPAIGN,
        uid: "player_a",
        currentMember: { uid: "player_a", campaignId: CAMPAIGN, displayName: "Pinguim Explorador" },
        displayName: "Sequestrado",
        firestoreDb: playerBFs,
        authInstance: null
      })
    );
  });

  it("fogService: Mestre inicializa, alterna, adiciona áreas e recobre tudo no RTDB; jogador falha nas regras", async () => {
    const gmRtdb = rtdbAs("gm_a");
    const playerRtdb = rtdbAs("player_a");
    const sceneId = "sc_fog";

    await assertSucceeds(
      initializeSceneFog({
        campaignId: CAMPAIGN,
        sceneId,
        enabled: true,
        isGM: true,
        realtimeDb: gmRtdb
      })
    );
    await assertSucceeds(
      addFogArea({
        campaignId: CAMPAIGN,
        sceneId,
        rect: { x: 0, y: 0, w: 128, h: 128 },
        op: "reveal",
        isGM: true,
        realtimeDb: gmRtdb
      })
    );
    await assertSucceeds(
      setFogEnabled({
        campaignId: CAMPAIGN,
        sceneId,
        enabled: false,
        isGM: true,
        realtimeDb: gmRtdb
      })
    );
    await assertSucceeds(
      resetFogCoverAll({
        campaignId: CAMPAIGN,
        sceneId,
        isGM: true,
        realtimeDb: gmRtdb
      })
    );

    const fogSnap = await assertSucceeds(rtdbGet(rtdbRef(playerRtdb, sceneFogPath(CAMPAIGN, sceneId))));
    expect(fogSnap.val()?.enabled).toBe(true);
    expect(fogSnap.val()?.areas).toBeUndefined();

    await assertFails(
      setFogEnabled({
        campaignId: CAMPAIGN,
        sceneId,
        enabled: false,
        isGM: true,
        realtimeDb: playerRtdb
      })
    );
  });

  it("turnService: Mestre inicia, avança, regride, consome movimento/ação e encerra em state/turn; jogador falha", async () => {
    const gmFs = fsAs("gm_a");
    const playerFs = fsAs("player_a");

    const started = await assertSucceeds(
      startTurnCombat({
        campaignId: CAMPAIGN,
        tokens: [
          { id: "tok_1", characterId: "char_1", ownerId: "player_a", name: "Herói", layer: "tokens" },
          { id: "tok_2", characterId: "char_2", ownerId: "gm_a", name: "Guarda", layer: "tokens" }
        ],
        allCharacters: [{ id: "char_1", movementBudgetMeters: 9 }],
        firestoreDb: gmFs
      })
    );
    expect(started.active).toBe(true);
    expect(started.turnOrder).toHaveLength(2);

    const moved = await assertSucceeds(
      consumeCampaignTurnMovement(CAMPAIGN, started, "tok_1", 3, { firestoreDb: gmFs })
    );
    expect(moved.turnOrder.find((c) => c.tokenId === "tok_1").movementUsedMeters).toBe(3);

    const acted = await assertSucceeds(
      consumeCampaignTurnAction(CAMPAIGN, moved, "tok_1", "active", { firestoreDb: gmFs })
    );
    expect(acted.turnOrder.find((c) => c.tokenId === "tok_1").actionsRemaining).toBe(0);

    const advanced = await assertSucceeds(
      advanceCampaignTurn(CAMPAIGN, acted, { firestoreDb: gmFs })
    );
    expect(advanced.activeTurnIndex).toBe(1);

    const regressed = await assertSucceeds(
      regressCampaignTurn(CAMPAIGN, advanced, { firestoreDb: gmFs })
    );
    expect(regressed.activeTurnIndex).toBe(0);

    await assertSucceeds(
      stopTurnCombat(CAMPAIGN, regressed, { firestoreDb: gmFs })
    );

    const turnSnap = await assertSucceeds(getDoc(doc(playerFs, turnStateDocPath(CAMPAIGN))));
    expect(turnSnap.data().active).toBe(false);

    await assertFails(
      persistTurnState(CAMPAIGN, started, { firestoreDb: playerFs })
    );
  });
});
