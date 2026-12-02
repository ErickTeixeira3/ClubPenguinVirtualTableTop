// Rules Tests — Fase 12: validação v2 de campaigns/{c}/scenes/{sceneId}.
import fs from "node:fs";
import path from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import { sceneDocPath } from "../../src/infra/firestorePaths.js";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const CAMPAIGN = "camp_p12";
let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx));
const fsAs = (uid) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();

function buildValidScenePayload(overrides = {}) {
  return {
    campaignId: CAMPAIGN,
    name: "Praça Central",
    visibleTo: ["ALL"],
    mapImage: {
      image: { mediaId: null, url: null },
      mimeType: null,
      widthPx: 1920,
      heightPx: 1080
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
    fogDefaults: {
      enabled: false,
      defaultOpaque: false
    },
    isDeleted: false,
    deletedAt: null,
    deletedBy: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides
  };
}

async function seedCampaignWithMembers() {
  await seed(async (ctx) => {
    const adminFs = ctx.firestore();
    await setDoc(doc(adminFs, `campaigns/${CAMPAIGN}`), {
      campaignId: CAMPAIGN,
      name: "Mesa Cenas",
      gmId: "gm_a",
      activeSceneId: null,
      schemaVersion: 2
    });
    await setDoc(doc(adminFs, `campaigns/${CAMPAIGN}/members/gm_a`), {
      uid: "gm_a",
      campaignId: CAMPAIGN,
      displayName: "Mestre",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null
    });
    await setDoc(doc(adminFs, `campaigns/${CAMPAIGN}/members/player_a`), {
      uid: "player_a",
      campaignId: CAMPAIGN,
      displayName: "Jogador",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null
    });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-cpvtt-test",
    firestore: {
      rules: fs.readFileSync(path.join(repoRoot, "firestore.rules"), "utf8")
    }
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

describe("Fase 12 Rules — campaigns/{c}/scenes v2", () => {
  it("GM cria/atualiza cena v2 válida, jogador lê apenas liberada, não-membro é negado", async () => {
    await seedCampaignWithMembers();
    const gmFs = fsAs("gm_a");
    const playerFs = fsAs("player_a");
    const outsiderFs = fsAs("stranger");

    const pubRef = doc(gmFs, sceneDocPath(CAMPAIGN, "sc_pub"));
    const privRef = doc(gmFs, sceneDocPath(CAMPAIGN, "sc_priv"));

    await assertSucceeds(setDoc(pubRef, buildValidScenePayload()));
    await assertSucceeds(
      setDoc(
        privRef,
        buildValidScenePayload({
          name: "Covil Privado",
          visibleTo: ["gm_a"],
          mapImage: {
            image: { mediaId: "med_1", url: null },
            mimeType: "image/webp",
            widthPx: 2000,
            heightPx: 1200
          }
        })
      )
    );

    await assertSucceeds(getDoc(doc(playerFs, sceneDocPath(CAMPAIGN, "sc_pub"))));
    await assertFails(getDoc(doc(playerFs, sceneDocPath(CAMPAIGN, "sc_priv"))));
    await assertFails(getDoc(doc(outsiderFs, sceneDocPath(CAMPAIGN, "sc_pub"))));

    // Jogador não cria nem atualiza cena
    await assertFails(
      setDoc(doc(playerFs, sceneDocPath(CAMPAIGN, "sc_p")), buildValidScenePayload())
    );
    await assertFails(
      updateDoc(doc(playerFs, sceneDocPath(CAMPAIGN, "sc_pub")), { name: "Hack" })
    );

    // GM atualiza grid válido (>= 8)
    await assertSucceeds(
      updateDoc(pubRef, {
        grid: {
          enabled: true,
          snapToGrid: true,
          cellSizePx: 8,
          offsetX: 0,
          offsetY: 0,
          color: "#ffffff",
          opacity: 0.28
        },
        updatedAt: serverTimestamp()
      })
    );
  });

  it("rejeita cellSizePx 0 ou < 8 e rejeita campos legados em scenes", async () => {
    await seedCampaignWithMembers();
    const gmFs = fsAs("gm_a");

    await assertFails(
      setDoc(
        doc(gmFs, sceneDocPath(CAMPAIGN, "sc_zero")),
        buildValidScenePayload({
          grid: {
            enabled: true,
            snapToGrid: true,
            cellSizePx: 0,
            offsetX: 0,
            offsetY: 0,
            color: "#ffffff",
            opacity: 0.28
          }
        })
      )
    );

    await assertFails(
      setDoc(
        doc(gmFs, sceneDocPath(CAMPAIGN, "sc_small")),
        buildValidScenePayload({
          grid: {
            enabled: true,
            snapToGrid: true,
            cellSizePx: 7,
            offsetX: 0,
            offsetY: 0,
            color: "#ffffff",
            opacity: 0.28
          }
        })
      )
    );

    await assertFails(
      setDoc(doc(gmFs, sceneDocPath(CAMPAIGN, "sc_fog_legacy")), {
        ...buildValidScenePayload(),
        fogOfWar: { enabled: false, defaultOpaque: false }
      })
    );

    await assertFails(
      setDoc(doc(gmFs, sceneDocPath(CAMPAIGN, "sc_map_legacy")), {
        ...buildValidScenePayload({
          mapImage: {
            image: { mediaId: null, url: null },
            mimeType: null,
            widthPx: 1920,
            heightPx: 1080,
            sizeBytes: 1234
          }
        })
      })
    );

    await assertFails(
      setDoc(
        doc(gmFs, sceneDocPath(CAMPAIGN, "sc_bad_mime")),
        buildValidScenePayload({
          mapImage: {
            image: { mediaId: null, url: "https://cdn.site/map.png" },
            mimeType: "image/png",
            widthPx: 1920,
            heightPx: 1080
          }
        })
      )
    );
  });
});
