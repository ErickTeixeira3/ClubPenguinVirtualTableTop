// Testes no emulador real: regras de Firestore e concorrência/idempotência de characterService.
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
  setDoc,
  updateDoc
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeCharacter, toCharacterDoc } from "../../src/domain/models/character.js";

vi.mock("../../src/infra/firebase.js", () => ({
  db: {},
  rtdb: {},
  DEFAULT_CAMPAIGN_ID: "camp_p5"
}));

const characterService = await import("../../src/services/characterService.js");
const runtimeConfigService = await import("../../src/services/runtimeConfigService.js");

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const PROJECT_ID = "demo-cpvtt-test";
const CAMPAIGN = "camp_p5";

let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx));
const fsAs = (uid) => env.authenticatedContext(uid, { email_verified: true }).firestore();

beforeAll(async () => {
  runtimeConfigService.setClientVersionBlocked(false);
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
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

async function seedCampaignAndChar() {
  const baseChar = normalizeCharacter(
    {
      id: "pc_1",
      campaignId: CAMPAIGN,
      type: "pc",
      ownerId: "player1",
      visibleTo: ["gm_a", "player1", "player2"],
      editableBy: ["gm_a", "player1", "player2"],
      name: "Pinguim Concorrente",
      resources: { hp: { current: 10, max: 20 }, mp: { current: 15, max: 15 } },
      rollGroups: {
        rg1: {
          id: "rg1",
          name: "Geral",
          order: 0,
          rolls: {
            r_cut: { id: "r_cut", order: 0, source: { type: "custom", id: null }, overrides: { name: "Corte", icon: "sword" }, custom: { hitFormula: "1d20", effectFormula: "", rollKind: "attack", effectType: "damage", cost: { resource: "mp", amount: 0 }, savingThrow: { enabled: false, dcFormula: "12", attributeKey: "resistencia", effectDescription: "" } } }
          }
        }
      },
      hotbar: { "1": { rollGroupId: "rg1", rollId: "r_cut" } }
    },
    { campaignId: CAMPAIGN, gmId: "gm_a" }
  );

  await seed(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `campaigns/${CAMPAIGN}`), {
      campaignId: CAMPAIGN,
      gmId: "gm_a",
      name: "Mesa Concorrência"
    });
    for (const uid of ["gm_a", "player1", "player2"]) {
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/members/${uid}`), {
        uid,
        campaignId: CAMPAIGN,
        displayName: uid,
        avatar: { mediaId: null, url: null }
      });
    }
    await setDoc(doc(db, `campaigns/${CAMPAIGN}/characters/pc_1`), toCharacterDoc(baseChar));
  });

  return baseChar;
}

describe("Regras de Segurança Firestore — characters e compendium (Fase 5)", () => {
  it("quem só edita (editableBy) pode alterar notas, mas não ownerId, visibleTo, editableBy nem type", async () => {
    await seedCampaignAndChar();
    const editorDb = fsAs("player2");
    const ref = doc(editorDb, `campaigns/${CAMPAIGN}/characters/pc_1`);

    await assertSucceeds(updateDoc(ref, { notes: "Atualizado por editor" }));
    await assertFails(updateDoc(ref, { ownerId: "player2" }));
    await assertFails(updateDoc(ref, { visibleTo: ["ALL"] }));
    await assertFails(updateDoc(ref, { editableBy: ["player1"] }));
    await assertFails(updateDoc(ref, { type: "npc" }));

    const compendiumRef = doc(editorDb, `campaigns/${CAMPAIGN}/compendium/ce_bad`);
    await assertFails(setDoc(compendiumRef, { name: "Cheat", visibleTo: ["ALL"] }));
  });
});

describe("Concorrência e Idempotência em Emulator real — characterService", () => {
  it("dois clientes adicionando habilidades distintas preservam ambas e delta simultâneo soma exato", async () => {
    const baseChar = await seedCampaignAndChar();
    const dbClientA = fsAs("player1");
    const dbClientB = fsAs("player2");

    await Promise.all([
      characterService.addEntry({
        firestoreDb: dbClientA,
        campaignId: CAMPAIGN,
        charId: "pc_1",
        collectionName: "abilities",
        entry: { id: "ab_a", name: "Golpe A", hitFormula: "1d20" },
        currentChar: baseChar
      }),
      characterService.addEntry({
        firestoreDb: dbClientB,
        campaignId: CAMPAIGN,
        charId: "pc_1",
        collectionName: "abilities",
        entry: { id: "ab_b", name: "Golpe B", hitFormula: "1d20" },
        currentChar: baseChar
      })
    ]);

    await Promise.all([
      characterService.applyResourceDelta({
        firestoreDb: dbClientA,
        campaignId: CAMPAIGN,
        charId: "pc_1",
        resourceKey: "hp",
        delta: -2,
        opId: "op_dmg_a"
      }),
      characterService.applyResourceDelta({
        firestoreDb: dbClientB,
        campaignId: CAMPAIGN,
        charId: "pc_1",
        resourceKey: "hp",
        delta: -3,
        opId: "op_dmg_b"
      })
    ]);

    // Repetir o mesmo opId não aplica de novo nem altera rev
    const dup = await characterService.applyResourceDelta({
      firestoreDb: dbClientA,
      campaignId: CAMPAIGN,
      charId: "pc_1",
      resourceKey: "hp",
      delta: -2,
      opId: "op_dmg_a"
    });
    expect(dup.duplicate).toBe(true);

    const finalSnap = await getDoc(doc(dbClientA, `campaigns/${CAMPAIGN}/characters/pc_1`));
    const finalData = finalSnap.data();
    expect(Object.keys(finalData.abilities).sort()).toEqual(["ab_a", "ab_b"]);
    expect(finalData.resources.hp.current).toBe(5);
    expect(finalData.rev).toBe(4);
  });

  it("removeEntry de rolagem limpa o slot correspondente na hotbar", async () => {
    await seedCampaignAndChar();
    const dbClient = fsAs("player1");

    await characterService.removeEntry({
      firestoreDb: dbClient,
      campaignId: CAMPAIGN,
      charId: "pc_1",
      collectionName: "rolls",
      entryKey: "r_cut",
      rollGroupId: "rg1"
    });

    const snap = await getDoc(doc(dbClient, `campaigns/${CAMPAIGN}/characters/pc_1`));
    expect(snap.data().hotbar["1"]).toBeNull();
  });
});
