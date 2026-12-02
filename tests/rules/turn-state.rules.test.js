// Rules Tests — Fase 11: state/turn isolado, bloqueio de campaign.combatState e query estreita standalone.
import fs from "node:fs";
import path from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { normalizeTurnState } from "../../src/domain/models/turnState.js";
import { chatStateDocPath, turnStateDocPath } from "../../src/infra/firestorePaths.js";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const CAMPAIGN = "camp_p11";
let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx));
const fsAs = (uid, tokenOptions = { email: `${uid}@example.com`, email_verified: true }) =>
  env.authenticatedContext(uid, tokenOptions).firestore();

async function seedCampaignWithMembers() {
  await seed(async (ctx) => {
    const adminFs = ctx.firestore();
    await setDoc(doc(adminFs, "platformAdmins/gm_a"), {
      uid: "gm_a",
      createdAt: serverTimestamp()
    });
    await setDoc(doc(adminFs, `campaigns/${CAMPAIGN}`), {
      campaignId: CAMPAIGN,
      name: "Mesa Turno Isolado",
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
      activeCharacterId: "char_42"
    });
    await setDoc(doc(adminFs, turnStateDocPath(CAMPAIGN)), {
      campaignId: CAMPAIGN,
      ...normalizeTurnState({
        active: true,
        round: 1,
        activeTurnIndex: 0,
        turnOrder: [{ combatantId: "tok_1", name: "Agente" }]
      }),
      updatedAt: serverTimestamp()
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

describe("Fase 11 Rules — campaigns/{c}/state/turn & bloqueio de combatState", () => {
  it("membro lê state/turn, não-membro é negado, somente GM altera/exclui e payload inválido é rejeitado", async () => {
    await seedCampaignWithMembers();
    const gmFs = fsAs("gm_a");
    const playerFs = fsAs("player_a");
    const strangerFs = fsAs("outsider");

    // Leitura
    await assertSucceeds(getDoc(doc(playerFs, turnStateDocPath(CAMPAIGN))));
    await assertSucceeds(getDoc(doc(gmFs, turnStateDocPath(CAMPAIGN))));
    await assertFails(getDoc(doc(strangerFs, turnStateDocPath(CAMPAIGN))));

    // Jogador não escreve nem exclui state/turn
    const validUpdate = {
      campaignId: CAMPAIGN,
      active: true,
      round: 2,
      activeTurnIndex: 0,
      lockMovementOutsideTurn: true,
      lockActionsOutsideTurn: true,
      turnOrder: [{ combatantId: "tok_1", name: "Agente" }],
      updatedAt: serverTimestamp()
    };
    await assertFails(setDoc(doc(playerFs, turnStateDocPath(CAMPAIGN)), validUpdate));
    await assertFails(deleteDoc(doc(playerFs, turnStateDocPath(CAMPAIGN))));

    // GM atualiza com sucesso quando válido
    await assertSucceeds(setDoc(doc(gmFs, turnStateDocPath(CAMPAIGN)), validUpdate));

    // Validação do schema rejeita campaignId incorreto, round < 1 e índice fora do limite
    await assertFails(
      setDoc(doc(gmFs, turnStateDocPath(CAMPAIGN)), {
        ...validUpdate,
        campaignId: "outro"
      })
    );
    await assertFails(
      setDoc(doc(gmFs, turnStateDocPath(CAMPAIGN)), {
        ...validUpdate,
        round: 0
      })
    );
    await assertFails(
      setDoc(doc(gmFs, turnStateDocPath(CAMPAIGN)), {
        ...validUpdate,
        activeTurnIndex: 5
      })
    );
    await assertFails(
      setDoc(doc(gmFs, turnStateDocPath(CAMPAIGN)), {
        ...validUpdate,
        extraField: true
      })
    );

    // GM pode excluir state/turn
    await assertSucceeds(deleteDoc(doc(gmFs, turnStateDocPath(CAMPAIGN))));
  });

  it("campaigns/{c} rejeita campo legado combatState na criação e na atualização", async () => {
    await seedCampaignWithMembers();
    const gmFs = fsAs("gm_a");

    await assertFails(
      updateDoc(doc(gmFs, `campaigns/${CAMPAIGN}`), {
        combatState: { active: true }
      })
    );

    await assertFails(
      setDoc(doc(gmFs, "campaigns/new_legacy_blocked"), {
        campaignId: "new_legacy_blocked",
        name: "Legada",
        gmId: "gm_a",
        schemaVersion: 2,
        combatState: { active: false }
      })
    );
  });

  it("platformAdmin cria campanha com state/chat e state/turn no mesmo batch", async () => {
    await seed(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "platformAdmins/gm_boot"), {
        uid: "gm_boot",
        createdAt: serverTimestamp()
      });
    });

    const gmBootFs = fsAs("gm_boot");
    const newCamp = "camp_batch_11";
    const batch = writeBatch(gmBootFs);
    batch.set(doc(gmBootFs, `campaigns/${newCamp}`), {
      campaignId: newCamp,
      name: "Mesa Batch",
      gmId: "gm_boot",
      activeSceneId: null,
      schemaVersion: 2
    });
    batch.set(doc(gmBootFs, `campaigns/${newCamp}/members/gm_boot`), {
      uid: "gm_boot",
      campaignId: newCamp,
      displayName: "Mestre Boot",
      avatar: { mediaId: null, url: null },
      activeCharacterId: null
    });
    batch.set(doc(gmBootFs, chatStateDocPath(newCamp)), {
      campaignId: newCamp,
      lastSeq: 0,
      lastMessageId: null
    });
    batch.set(doc(gmBootFs, turnStateDocPath(newCamp)), {
      campaignId: newCamp,
      ...normalizeTurnState(null),
      updatedAt: serverTimestamp()
    });

    await assertSucceeds(batch.commit());
    const turnSnap = await assertSucceeds(getDoc(doc(gmBootFs, turnStateDocPath(newCamp))));
    expect(turnSnap.data()).toMatchObject({
      campaignId: newCamp,
      active: false,
      round: 1,
      activeTurnIndex: 0
    });
  });

  it("query estreita de saving throws (PERF-03): jogador exige visibleTo; GM consulta sem visibleTo", async () => {
    await seedCampaignWithMembers();
    await seed(async (ctx) => {
      const f = ctx.firestore();
      await setDoc(doc(f, `campaigns/${CAMPAIGN}/messages/m_pub`), {
        id: "m_pub",
        seq: 1,
        type: "roll",
        visibility: "public",
        visibleTo: ["ALL"],
        isDeleted: false,
        sender: { uid: "gm_a", characterId: null, displayName: "Mestre", image: { mediaId: null, url: null } },
        roll: {
          kind: "attack",
          title: "Sopro Gelado",
          savingThrowRequest: {
            id: "save_pub",
            targetCharacterId: "char_42"
          }
        }
      });
      await setDoc(doc(f, `campaigns/${CAMPAIGN}/messages/m_secret`), {
        id: "m_secret",
        seq: 2,
        type: "roll",
        visibility: "gm_only",
        visibleTo: ["gm_a"],
        isDeleted: false,
        sender: { uid: "gm_a", characterId: null, displayName: "Mestre", image: { mediaId: null, url: null } },
        roll: {
          kind: "attack",
          title: "Armadilha Oculta",
          savingThrowRequest: {
            id: "save_secret",
            targetCharacterId: "char_42"
          }
        }
      });
    });

    const playerFs = fsAs("player_a");
    const gmFs = fsAs("gm_a");
    const col = (fs) => collection(fs, `campaigns/${CAMPAIGN}/messages`);

    // Jogador com filtro de audiência vê apenas a mensagem pública endereçada a char_42
    const playerSnap = await assertSucceeds(
      getDocs(
        query(
          col(playerFs),
          where("visibleTo", "array-contains-any", ["ALL", "player_a"]),
          where("isDeleted", "==", false),
          where("roll.savingThrowRequest.targetCharacterId", "==", "char_42"),
          orderBy("seq", "asc")
        )
      )
    );
    expect(playerSnap.docs.map((d) => d.id)).toEqual(["m_pub"]);

    // Jogador sem filtro de audiência falha nas rules
    await assertFails(
      getDocs(
        query(
          col(playerFs),
          where("isDeleted", "==", false),
          where("roll.savingThrowRequest.targetCharacterId", "==", "char_42"),
          orderBy("seq", "asc")
        )
      )
    );

    // GM consulta sem filtro de visibleTo e lê ambas
    const gmSnap = await assertSucceeds(
      getDocs(
        query(
          col(gmFs),
          where("isDeleted", "==", false),
          where("roll.savingThrowRequest.targetCharacterId", "==", "char_42"),
          orderBy("seq", "asc")
        )
      )
    );
    expect(gmSnap.docs.map((d) => d.id)).toEqual(["m_pub", "m_secret"]);
  });
});
