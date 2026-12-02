import fs from "node:fs";
import path from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from "firebase/firestore";
import {
  get as rtdbGet,
  ref as rtdbRef,
  set as rtdbSet
} from "firebase/database";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenPath, tokenSecretPath } from "../../src/infra/rtdbPaths.js";

vi.mock("../../src/infra/firebase.js", () => ({ db: {}, rtdb: {} }));

const { applyPendingAllyCost } = await import(
  "../../src/services/allyCostService.js"
);
const {
  createChatMessage,
  sendSavingThrowResponse
} = await import("../../src/services/chatMessageService.js");
const {
  applyCombatEffect,
  executeChatRollMessage,
  executeCostedRollSaga,
  recoverActorPendingSagas
} = await import("../../src/services/combatService.js");
const { applyRtdbResourceDelta } = await import("../../src/infra/transactions.js");
const { buildPendingOperationsQuery } = await import(
  "../../src/services/operationRunner.js"
);
const {
  evaluatePendingMessage,
  processPendingHitEvaluations
} = await import("../../src/services/refereeService.js");
const runtimeConfig = await import("../../src/services/runtimeConfigService.js");

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const CAMPAIGN = "camp_phase9";
let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore(), ctx.database()));
const fsAs = (uid) => env.authenticatedContext(uid, { email_verified: true }).firestore();
const rtdbAs = (uid) => env.authenticatedContext(uid, { email_verified: true }).database();

function roll(overrides = {}) {
  return {
    kind: "attack",
    title: "Ataque",
    icon: "sword",
    color: "#02529c",
    rolls: [{ label: "Acerto", total: 15, isCrit: false, isFumble: false }],
    costs: [],
    targets: [
      { tokenId: "tok_target", sceneId: "scene_1", characterId: "char_p2", label: "Alvo" }
    ],
    hitEvaluation: { status: "pending", results: [] },
    savingThrowRequest: null,
    respondsTo: null,
    secondary: null,
    allyCostOps: [],
    appliedEffects: {},
    ...overrides
  };
}

function message(uid, seq, overrides = {}) {
  return {
    campaignId: CAMPAIGN,
    type: "roll",
    seq,
    visibility: "public",
    visibleTo: ["ALL"],
    sender: {
      uid,
      characterId: null,
      displayName: uid,
      image: { mediaId: null, url: null }
    },
    status: "committed",
    opId: null,
    content: "",
    roll: roll(),
    isDeleted: false,
    deletedAt: null,
    deletedBy: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides
  };
}

async function createAtomic(db, id, seq, payload) {
  const batch = writeBatch(db);
  batch.set(doc(db, `campaigns/${CAMPAIGN}/messages/${id}`), payload);
  batch.update(doc(db, `campaigns/${CAMPAIGN}/state/chat`), {
    lastSeq: seq,
    lastMessageId: id
  });
  return batch.commit();
}

async function seedBase() {
  await seed(async (db) => {
    await setDoc(doc(db, `campaigns/${CAMPAIGN}`), {
      campaignId: CAMPAIGN,
      gmId: "gm1",
      name: "Mesa Fase 9"
    });
    for (const uid of ["gm1", "p1", "p2", "p3"]) {
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/members/${uid}`), {
        uid,
        campaignId: CAMPAIGN,
        displayName: uid,
        avatar: { mediaId: null, url: null }
      });
    }
    await setDoc(doc(db, `campaigns/${CAMPAIGN}/state/chat`), {
      campaignId: CAMPAIGN,
      lastSeq: 0,
      lastMessageId: null
    });
    await setDoc(doc(db, `campaigns/${CAMPAIGN}/characters/char_p1`), {
      campaignId: CAMPAIGN,
      name: "Atacante",
      type: "pc",
      ownerId: "p1",
      visibleTo: ["ALL", "p1"],
      editableBy: ["p1"],
      defense: 13,
      resources: {
        hp: { current: 25, max: 25 },
        mp: { current: 10, max: 10 }
      },
      inventory: {},
      recentOps: {},
      rev: 0,
      isDeleted: false
    });
    await setDoc(doc(db, `campaigns/${CAMPAIGN}/characters/char_p2`), {
      campaignId: CAMPAIGN,
      name: "Defensor",
      type: "pc",
      ownerId: "p2",
      visibleTo: ["ALL", "p2"],
      editableBy: ["p2"],
      defense: 14,
      resources: {
        hp: { current: 20, max: 20 },
        mp: { current: 10, max: 10 }
      },
      inventory: {},
      recentOps: {},
      rev: 0,
      isDeleted: false
    });
    await setDoc(doc(db, `campaigns/${CAMPAIGN}/characters/char_npc`), {
      campaignId: CAMPAIGN,
      name: "Goblin",
      type: "npc",
      ownerId: "gm1",
      visibleTo: ["gm1"],
      editableBy: ["gm1"],
      defense: 16,
      resources: {
        hp: { current: 18, max: 18 },
        mp: { current: 4, max: 4 }
      },
      inventory: {},
      recentOps: {},
      rev: 0,
      isDeleted: false
    });
  });
}

beforeAll(async () => {
  runtimeConfig.setClientVersionBlocked(false);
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
  await seedBase();
});

describe("B6 — mensagens e combate", () => {
  it("B6.1: nega appliedEffects na criação, defense em hitEvaluation e alteração por jogador; Mestre conclui pending uma vez", async () => {
    const p1 = fsAs("p1");
    const gm = fsAs("gm1");

    await assertFails(
      createAtomic(
        p1,
        "msg_bad_effect",
        1,
        message("p1", 1, {
          roll: roll({ appliedEffects: { op_bad: { finalValue: 99 } } })
        })
      )
    );

    // SEG-06: Defesa numérica nunca entra em results ou targets
    await assertFails(
      createAtomic(
        p1,
        "msg_bad_defense",
        1,
        message("p1", 1, {
          roll: roll({
            hitEvaluation: {
              status: "done",
              results: [{ tokenId: "tok_target", hit: true, crit: false, fumble: false, defense: 14 }]
            }
          })
        })
      )
    );

    await assertSucceeds(
      createAtomic(p1, "msg_pending_hit", 1, message("p1", 1))
    );
    await assertFails(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/messages/msg_pending_hit`), {
        "roll.hitEvaluation": {
          status: "done",
          results: [{ tokenId: "tok_target", hit: true, crit: false, fumble: false }]
        },
        updatedAt: serverTimestamp()
      })
    );
    await assertSucceeds(
      updateDoc(doc(gm, `campaigns/${CAMPAIGN}/messages/msg_pending_hit`), {
        "roll.hitEvaluation": {
          status: "done",
          results: [{ tokenId: "tok_target", hit: true, crit: false, fumble: false }]
        },
        updatedAt: serverTimestamp()
      })
    );
    // Uma vez `done`, nem o Mestre reverte para `pending`
    await assertFails(
      updateDoc(doc(gm, `campaigns/${CAMPAIGN}/messages/msg_pending_hit`), {
        "roll.hitEvaluation": { status: "pending", results: [] },
        updatedAt: serverTimestamp()
      })
    );
  });

  it("B6.2: resposta determinística de resistência (responsável, Mestre, squatting negado e corrida intercalada)", async () => {
    const p1 = fsAs("p1");
    const saveId = "save_request_1";

    // Jogador não pode reservar/ocupar ID `save_*` sem ser resposta autorizada
    await assertFails(
      createAtomic(
        p1,
        `save_${saveId}`,
        1,
        message("p1", 1, { type: "text", content: "squat", roll: null })
      )
    );

    await assertSucceeds(
      createAtomic(
        p1,
        "msg_save_request",
        1,
        message("p1", 1, {
          roll: roll({
            savingThrowRequest: {
              id: saveId,
              targetCharacterId: "char_p2",
              targetTokenId: "tok_target",
              targetSceneId: "scene_1",
              dc: 14,
              attributeKey: "vigor",
              effectDescription: "Evita o efeito",
              sourceName: "Rajada"
            }
          })
        })
      )
    );

    const makeResponseOpts = (uid, firestoreDb) => ({
      firestoreDb,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      sender: { uid, characterId: "char_p2", displayName: uid, image: { mediaId: null, url: null } },
      requestMessageId: "msg_save_request",
      saveId,
      roll: roll({
        kind: "saving_throw",
        title: "Resistência",
        targets: [],
        hitEvaluation: { status: "none", results: [] }
      })
    });

    // Terceiro não responsável é negado pelas Rules e pelo serviço
    const saveDocId = `save_${saveId}`;
    await assertFails(
      createAtomic(
        fsAs("p3"),
        saveDocId,
        2,
        message("p3", 2, {
          type: "roll",
          roll: roll({
            kind: "saving_throw",
            title: "Resistência",
            targets: [],
            hitEvaluation: { status: "none", results: [] },
            respondsTo: { messageId: "msg_save_request", saveId }
          })
        })
      )
    );
    await expect(sendSavingThrowResponse(makeResponseOpts("p3", fsAs("p3")))).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });

    // Reprodução do Codex: duas submissões intercaladas (p2 e gm1 disputando o mesmo saveId) → só 1 vence
    const results = await Promise.allSettled([
      sendSavingThrowResponse(makeResponseOpts("p2", fsAs("p2"))),
      sendSavingThrowResponse(makeResponseOpts("gm1", fsAs("gm1")))
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Terceira tentativa posterior também é negada pelas Rules e pelo serviço
    await assertFails(
      createAtomic(
        fsAs("p2"),
        saveDocId,
        3,
        message("p2", 3, {
          type: "roll",
          roll: roll({
            kind: "saving_throw",
            title: "Resistência",
            targets: [],
            hitEvaluation: { status: "none", results: [] },
            respondsTo: { messageId: "msg_save_request", saveId }
          })
        })
      )
    );
    await expect(sendSavingThrowResponse(makeResponseOpts("p2", fsAs("p2")))).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
  });

  it("B6.2b: resistência de NPC e token livre é restrita ao Mestre (nega jogadores mesmo editores e nega ficha inexistente)", async () => {
    const p1 = fsAs("p1");
    const p2 = fsAs("p2");
    const gm = fsAs("gm1");

    // Mesmo se um jogador constar em editableBy de um NPC, as Security Rules restringem type == 'npc' ao Mestre
    await seed(async (db) => {
      await updateDoc(doc(db, `campaigns/${CAMPAIGN}/characters/char_npc`), {
        editableBy: ["gm1", "p2"]
      });
    });

    const buildSaveReply = (uid, seq, requestMessageId, saveId) =>
      message(uid, seq, {
        type: "roll",
        roll: roll({
          kind: "saving_throw",
          title: "Resistência",
          targets: [],
          hitEvaluation: { status: "none", results: [] },
          respondsTo: { messageId: requestMessageId, saveId }
        })
      });

    // 1. Alvo NPC (char_npc)
    await assertSucceeds(
      createAtomic(
        p1,
        "msg_req_npc",
        1,
        message("p1", 1, {
          roll: roll({
            savingThrowRequest: {
              id: "save_npc_1",
              targetCharacterId: "char_npc",
              targetTokenId: "tok_npc",
              targetSceneId: "scene_1",
              dc: 15,
              attributeKey: "vigor",
              effectDescription: "Resiste",
              sourceName: "Raio"
            }
          })
        })
      )
    );
    await assertFails(
      createAtomic(p2, "save_save_npc_1", 2, buildSaveReply("p2", 2, "msg_req_npc", "save_npc_1"))
    );
    await assertFails(
      createAtomic(p1, "save_save_npc_1", 2, buildSaveReply("p1", 2, "msg_req_npc", "save_npc_1"))
    );
    await assertSucceeds(
      createAtomic(gm, "save_save_npc_1", 2, buildSaveReply("gm1", 2, "msg_req_npc", "save_npc_1"))
    );
    await assertFails(
      createAtomic(gm, "save_save_npc_1", 3, buildSaveReply("gm1", 3, "msg_req_npc", "save_npc_1"))
    );

    // 2. Token livre com targetCharacterId: null
    await assertSucceeds(
      createAtomic(
        p1,
        "msg_req_free_null",
        3,
        message("p1", 3, {
          roll: roll({
            savingThrowRequest: {
              id: "save_free_null",
              targetCharacterId: null,
              targetTokenId: "tok_free_1",
              targetSceneId: "scene_1",
              dc: 12,
              attributeKey: "agilidade",
              effectDescription: "Esquiva",
              sourceName: "Bola"
            }
          })
        })
      )
    );
    await assertFails(
      createAtomic(p1, "save_save_free_null", 4, buildSaveReply("p1", 4, "msg_req_free_null", "save_free_null"))
    );
    await assertFails(
      createAtomic(p2, "save_save_free_null", 4, buildSaveReply("p2", 4, "msg_req_free_null", "save_free_null"))
    );
    await assertSucceeds(
      createAtomic(gm, "save_save_free_null", 4, buildSaveReply("gm1", 4, "msg_req_free_null", "save_free_null"))
    );
    await assertFails(
      createAtomic(gm, "save_save_free_null", 5, buildSaveReply("gm1", 5, "msg_req_free_null", "save_free_null"))
    );

    // 3. Token livre com targetCharacterId: ""
    await assertSucceeds(
      createAtomic(
        p1,
        "msg_req_free_empty",
        5,
        message("p1", 5, {
          roll: roll({
            savingThrowRequest: {
              id: "save_free_empty",
              targetCharacterId: "",
              targetTokenId: "tok_free_2",
              targetSceneId: "scene_1",
              dc: 13,
              attributeKey: "forca",
              effectDescription: "Empurrão",
              sourceName: "Onda"
            }
          })
        })
      )
    );
    await assertFails(
      createAtomic(p1, "save_save_free_empty", 6, buildSaveReply("p1", 6, "msg_req_free_empty", "save_free_empty"))
    );
    await assertSucceeds(
      createAtomic(gm, "save_save_free_empty", 6, buildSaveReply("gm1", 6, "msg_req_free_empty", "save_free_empty"))
    );

    // 4. Ficha inexistente bloqueada até para o Mestre
    await assertSucceeds(
      createAtomic(
        p1,
        "msg_req_missing",
        7,
        message("p1", 7, {
          roll: roll({
            savingThrowRequest: {
              id: "save_missing",
              targetCharacterId: "char_missing",
              targetTokenId: "tok_missing",
              targetSceneId: "scene_1",
              dc: 14,
              attributeKey: "vigor",
              effectDescription: "Falha",
              sourceName: "Teste"
            }
          })
        })
      )
    );
    await assertFails(
      createAtomic(gm, "save_save_missing", 8, buildSaveReply("gm1", 8, "msg_req_missing", "save_missing"))
    );
  });

  it("B6.3 & B6.4: status pending -> terminal só pelo remetente; campos imutáveis; soft delete só pelo Mestre", async () => {
    const p1 = fsAs("p1");
    await assertSucceeds(
      createAtomic(
        p1,
        "msg_status",
        1,
        message("p1", 1, { status: "pending", opId: "op_status" })
      )
    );
    // Alterar outro campo junto de status é negado
    await assertFails(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/messages/msg_status`), {
        status: "committed",
        content: "adulterado",
        updatedAt: serverTimestamp()
      })
    );
    await assertSucceeds(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/messages/msg_status`), {
        status: "committed",
        updatedAt: serverTimestamp()
      })
    );
    // Voltar de committed -> pending é negado
    await assertFails(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/messages/msg_status`), {
        status: "pending",
        updatedAt: serverTimestamp()
      })
    );
    // Jogador não faz soft delete (D-3)
    await assertFails(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/messages/msg_status`), {
        isDeleted: true,
        deletedBy: "p1",
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      })
    );
    // Mestre faz soft delete
    await assertSucceeds(
      updateDoc(doc(fsAs("gm1"), `campaigns/${CAMPAIGN}/messages/msg_status`), {
        isDeleted: true,
        deletedBy: "gm1",
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      })
    );
  });

  it("B6.5: exige contador atômico, seq +1, lastMessageId exato, impede duplicação em lote e mantém seq imutável", async () => {
    const p1 = fsAs("p1");
    await assertFails(
      setDoc(
        doc(p1, `campaigns/${CAMPAIGN}/messages/msg_without_counter`),
        message("p1", 1)
      )
    );
    await assertFails(createAtomic(p1, "msg_skip", 2, message("p1", 2)));

    // Dois documentos com o mesmo seq num único lote com 1 incremento: negado
    const dupBatch = writeBatch(p1);
    dupBatch.set(doc(p1, `campaigns/${CAMPAIGN}/messages/msg_dup_a`), message("p1", 1));
    dupBatch.set(doc(p1, `campaigns/${CAMPAIGN}/messages/msg_dup_b`), message("p1", 1));
    dupBatch.update(doc(p1, `campaigns/${CAMPAIGN}/state/chat`), {
      lastSeq: 1,
      lastMessageId: "msg_dup_a"
    });
    await assertFails(dupBatch.commit());

    const wrongIdBatch = writeBatch(p1);
    wrongIdBatch.set(
      doc(p1, `campaigns/${CAMPAIGN}/messages/msg_wrong_id`),
      message("p1", 1)
    );
    wrongIdBatch.update(doc(p1, `campaigns/${CAMPAIGN}/state/chat`), {
      lastSeq: 1,
      lastMessageId: "another_id"
    });
    await assertFails(wrongIdBatch.commit());

    await assertSucceeds(
      createAtomic(p1, "msg_valid_counter", 1, message("p1", 1))
    );
    // Salto > 1 ou voltar atrás no contador: negado
    await assertFails(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/state/chat`), {
        lastSeq: 3,
        lastMessageId: "msg_valid_counter"
      })
    );
    await assertFails(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/state/chat`), {
        lastSeq: 0,
        lastMessageId: "msg_valid_counter"
      })
    );
    // Alterar seq de mensagem existente (nem o Mestre pode): negado
    await assertFails(
      updateDoc(doc(fsAs("gm1"), `campaigns/${CAMPAIGN}/messages/msg_valid_counter`), {
        seq: 99,
        updatedAt: serverTimestamp()
      })
    );
  });

  it("B6.6 & B7.9: aplica pendingCost uma única vez sob corrida dono + Mestre e nega reabertura ou editor não autorizado", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/pendingCosts/op_ally`), {
        opId: "op_ally",
        campaignId: CAMPAIGN,
        characterId: "char_p2",
        sourceMessageId: "msg_source",
        costs: { mp: 2 },
        itemId: null,
        createdBy: "p1",
        status: "pending",
        appliedBy: null,
        appliedAt: null,
        createdAt: serverTimestamp()
      });
    });

    await assertFails(
      updateDoc(doc(fsAs("p3"), `campaigns/${CAMPAIGN}/pendingCosts/op_ally`), {
        status: "applied",
        appliedBy: "p3",
        appliedAt: serverTimestamp()
      })
    );

    const [ownerResult, gmResult] = await Promise.all([
      applyPendingAllyCost({
        firestoreDb: fsAs("p2"),
        campaignId: CAMPAIGN,
        opId: "op_ally",
        appliedBy: "p2"
      }),
      applyPendingAllyCost({
        firestoreDb: fsAs("gm1"),
        campaignId: CAMPAIGN,
        opId: "op_ally",
        appliedBy: "gm1"
      })
    ]);
    expect([ownerResult.applied, gmResult.applied].filter(Boolean)).toHaveLength(1);
    expect([ownerResult.duplicate, gmResult.duplicate].filter(Boolean)).toHaveLength(1);

    const character = (
      await getDoc(doc(fsAs("p2"), `campaigns/${CAMPAIGN}/characters/char_p2`))
    ).data();
    expect(character.resources.mp.current).toBe(8);
    expect(character.rev).toBe(1);
    expect(character.recentOps.op_ally).toBeDefined();

    // Reverter de applied -> pending é negado mesmo para o Mestre
    await assertFails(
      updateDoc(doc(fsAs("gm1"), `campaigns/${CAMPAIGN}/pendingCosts/op_ally`), {
        status: "pending",
        appliedBy: null,
        appliedAt: null
      })
    );
  });

  it("B6.7: consultas de jogador (recuperação de sagas e pedidos de resistência da ficha) exigem filtro visibleTo", async () => {
    const p1 = fsAs("p1");
    const p2 = fsAs("p2");

    await assertSucceeds(
      createAtomic(
        p1,
        "msg_p1_pending",
        1,
        message("p1", 1, {
          status: "pending",
          opId: "op_p1",
          roll: roll({
            savingThrowRequest: {
              id: "save_q1",
              targetCharacterId: "char_p2",
              targetTokenId: "tok_target",
              targetSceneId: "scene_1",
              dc: 12,
              attributeKey: "vigor",
              effectDescription: "",
              sourceName: "Teste"
            }
          })
        })
      )
    );

    // 1. Recuperação de sagas com filtro visibleTo (jogador e Mestre) -> aceita; sem filtro -> negada ao jogador
    const recoveryOk = await assertSucceeds(
      getDocs(
        buildPendingOperationsQuery({
          firestoreDb: p1,
          campaignId: CAMPAIGN,
          uid: "p1",
          isGM: false
        })
      )
    );
    expect(recoveryOk.docs.map((d) => d.id)).toEqual(["msg_p1_pending"]);

    const unfilteredRecoveryQuery = query(
      collection(p1, `campaigns/${CAMPAIGN}/messages`),
      where("status", "==", "pending"),
      where("sender.uid", "==", "p1")
    );
    await assertFails(getDocs(unfilteredRecoveryQuery));

    // 2. Pedidos de resistência da janela destacada com visibleTo -> aceita; sem visibleTo -> negada
    const savesWithFilter = query(
      collection(p2, `campaigns/${CAMPAIGN}/messages`),
      where("visibleTo", "array-contains-any", ["ALL", "p2"]),
      where("isDeleted", "==", false),
      where("roll.savingThrowRequest.targetCharacterId", "==", "char_p2")
    );
    const savesSnap = await assertSucceeds(getDocs(savesWithFilter));
    expect(savesSnap.docs.map((d) => d.id)).toEqual(["msg_p1_pending"]);

    const savesWithoutFilter = query(
      collection(p2, `campaigns/${CAMPAIGN}/messages`),
      where("isDeleted", "==", false),
      where("roll.savingThrowRequest.targetCharacterId", "==", "char_p2")
    );
    await assertFails(getDocs(savesWithoutFilter));
  });
});

describe("B7 & D-DER-3 — contenção, sagas e avaliação híbrida", () => {
  it("B7.8: vários clientes enviando mensagens ao mesmo tempo recebem seq únicos sem perda", async () => {
    const senders = [
      { uid: "p1", db: fsAs("p1") },
      { uid: "p2", db: fsAs("p2") },
      { uid: "p3", db: fsAs("p3") }
    ];
    const created = await Promise.all(
      senders.map(({ uid, db }, idx) =>
        createChatMessage({
          firestoreDb: db,
          campaignId: CAMPAIGN,
          gmId: "gm1",
          type: "text",
          content: `Mensagem concorrente ${idx}`,
          sender: { uid, characterId: null, displayName: uid, image: { mediaId: null, url: null } }
        })
      )
    );
    expect(created).toHaveLength(3);
    const snapshot = await getDocs(
      collection(fsAs("gm1"), `campaigns/${CAMPAIGN}/messages`)
    );
    const seqs = snapshot.docs.map((item) => item.data().seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3]);
    expect(new Set(seqs).size).toBe(3);

    const chatState = (
      await getDoc(doc(fsAs("gm1"), `campaigns/${CAMPAIGN}/state/chat`))
    ).data();
    expect(chatState.lastSeq).toBe(3);
  });

  it("B7.4: saga com falha injetada antes e depois do desconto recupera sem cobrança dupla", async () => {
    const p1 = fsAs("p1");
    const charP1 = {
      id: "char_p1",
      campaignId: CAMPAIGN,
      type: "pc",
      ownerId: "p1",
      resources: { hp: { current: 25, max: 25 }, mp: { current: 10, max: 10 } }
    };

    // Falha antes do efeito (pending criado, MP ainda 10)
    await expect(
      executeCostedRollSaga({
        firestoreDb: p1,
        campaignId: CAMPAIGN,
        character: charP1,
        costs: { mp: 2 },
        opId: "op_fail_before",
        messagePayload: {
          sender: { uid: "p1", characterId: "char_p1", displayName: "Atacante", image: { mediaId: null, url: null } },
          gmId: "gm1",
          roll: roll({
            costs: [{ kind: "resource", characterId: "char_p1", resource: "mp", amount: 2 }]
          })
        },
        onBeforeEffects: async () => {
          throw new Error("queda antes do desconto");
        }
      })
    ).rejects.toThrow("queda antes do desconto");

    // Falha depois do efeito antes de commitar (MP já descontou 3 -> 7, msg continua pending)
    await expect(
      executeCostedRollSaga({
        firestoreDb: p1,
        campaignId: CAMPAIGN,
        character: charP1,
        costs: { mp: 3 },
        opId: "op_fail_after",
        messagePayload: {
          sender: { uid: "p1", characterId: "char_p1", displayName: "Atacante", image: { mediaId: null, url: null } },
          gmId: "gm1",
          roll: roll({
            costs: [{ kind: "resource", characterId: "char_p1", resource: "mp", amount: 3 }]
          })
        },
        onAfterEffects: async () => {
          throw new Error("queda apos desconto");
        }
      })
    ).rejects.toThrow("queda apos desconto");

    expect(
      (await getDoc(doc(p1, `campaigns/${CAMPAIGN}/characters/char_p1`))).data().resources.mp.current
    ).toBe(7);

    // Recuperação ao reconectar: aplica op_fail_before (-2), ignora duplicata op_fail_after (-0), commita ambas
    const recovery = await recoverActorPendingSagas({
      firestoreDb: p1,
      campaignId: CAMPAIGN,
      uid: "p1",
      isGM: false,
      allCharacters: [charP1]
    });
    expect(recovery.failed).toEqual([]);
    expect(recovery.recovered).toHaveLength(2);

    const finalChar = (await getDoc(doc(p1, `campaigns/${CAMPAIGN}/characters/char_p1`))).data();
    expect(finalChar.resources.mp.current).toBe(5);
    expect(finalChar.rev).toBe(2);
  });

  it("D-DER-3 & SEG-08: ataque a NPC controlado avalia na hora; monstro do Mestre fica pending e o referee conclui ao conectar", async () => {
    const p1 = fsAs("p1");
    const gm = fsAs("gm1");

    // 1. NPC controlado pelo próprio p1: avaliado na hora mesmo com Mestre offline
    const controlledNpcToken = {
      id: "tok_ally_npc",
      kind: "npc",
      characterId: "char_npc",
      ownerId: "p1",
      controlledBy: { p1: true },
      label: "Goblin Aliado",
      sceneId: "scene_1",
      secrets: { defense: 12 }
    };
    const instantMsg = await executeChatRollMessage({
      firestoreDb: p1,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      user: { uid: "p1" },
      isGM: false,
      title: "Golpe no NPC Controlado",
      primaryFormula: "1d20 + 5",
      rollKind: "attack",
      rng: () => 0.5, // d20 = 11 -> total 16 >= 12
      targetedTokens: [controlledNpcToken],
      allCharacters: []
    });
    expect(instantMsg.roll.hitEvaluation).toEqual({
      status: "done",
      results: [{ tokenId: "tok_ally_npc", hit: true, crit: false, fumble: false }]
    });

    // 2. Monstro do Mestre (p1 não controla e não tem secret): fica pending mesmo com homônimo "Goblin" acessível
    const gmMonsterToken = {
      id: "tok_boss_goblin",
      kind: "npc",
      characterId: "char_npc",
      ownerId: "gm1",
      controlledBy: { gm1: true },
      label: "Goblin",
      sceneId: "scene_1"
    };
    const homonymChar = { id: "char_fake_goblin", name: "Goblin", type: "pc", ownerId: "p1", defense: 5, visibleTo: ["ALL"] };
    const pendingMsg = await executeChatRollMessage({
      firestoreDb: p1,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      user: { uid: "p1" },
      isGM: false,
      title: "Golpe no Chefe Goblin",
      primaryFormula: "1d20 + 2",
      rollKind: "attack",
      rng: () => 0.75, // d20 = 16 -> total 18 >= 16
      targetedTokens: [gmMonsterToken],
      allCharacters: [homonymChar]
    });
    expect(pendingMsg.roll.hitEvaluation).toEqual({
      status: "pending",
      results: []
    });

    // 3. Mestre conecta e o refereeService avalia todas as pendências transacionalmente sem expor Defesa
    const refereeResults = await processPendingHitEvaluations({
      firestoreDb: gm,
      campaignId: CAMPAIGN,
      resolveContext: () => ({
        tokens: [gmMonsterToken],
        tokenSecretsById: { tok_boss_goblin: { defense: 16 } },
        characters: []
      })
    });
    expect(refereeResults).toHaveLength(1);
    expect(refereeResults[0].updated).toBe(true);

    const updatedDoc = (
      await getDoc(doc(p1, `campaigns/${CAMPAIGN}/messages/${pendingMsg.id}`))
    ).data();
    expect(updatedDoc.roll.hitEvaluation).toEqual({
      status: "done",
      results: [{ tokenId: "tok_boss_goblin", hit: true, crit: false, fumble: false }]
    });
    expect(updatedDoc.roll.hitEvaluation.results[0]).not.toHaveProperty("defense");

    // 4. Reexecução do referee é no-op idempotente
    const repeat = await evaluatePendingMessage({
      firestoreDb: gm,
      campaignId: CAMPAIGN,
      message: { ...pendingMsg, id: pendingMsg.id },
      tokens: [gmMonsterToken],
      tokenSecretsById: { tok_boss_goblin: { defense: 16 } },
      characters: []
    });
    expect(repeat.updated).toBe(false);
    expect(repeat.reason).toBe("already_evaluated");
  });

  it("B6.1 (pior caso 8 alvos): ataque multi-alvo válido com 8 alvos, 8 hitEvaluation.results e savingThrowRequest passa; defense no 8º alvo é negado", async () => {
    const p1 = fsAs("p1");
    const eightTargets = Array.from({ length: 8 }, (_, idx) => ({
      tokenId: `tok_${idx + 1}`,
      sceneId: "scene_1",
      characterId: "char_p2",
      label: `Alvo ${idx + 1}`
    }));
    const eightResults = Array.from({ length: 8 }, (_, idx) => ({
      tokenId: `tok_${idx + 1}`,
      hit: idx % 2 === 0,
      crit: idx === 0,
      fumble: false
    }));

    await assertSucceeds(
      createAtomic(
        p1,
        "msg_8_targets_ok",
        1,
        message("p1", 1, {
          roll: roll({
            targets: eightTargets,
            hitEvaluation: { status: "done", results: eightResults },
            savingThrowRequest: {
              id: "save_8t",
              targetCharacterId: "char_p2",
              targetTokenId: "tok_1",
              targetSceneId: "scene_1",
              dc: 15,
              attributeKey: "reflexos",
              effectDescription: "Metade do dano",
              sourceName: "Explosão"
            }
          })
        })
      )
    );

    const resultsWithDefenseAt8 = eightResults.map((entry, idx) =>
      idx === 7 ? { ...entry, defense: 14 } : entry
    );
    await assertFails(
      createAtomic(
        p1,
        "msg_8_targets_bad_def",
        2,
        message("p1", 2, {
          roll: roll({
            targets: eightTargets,
            hitEvaluation: { status: "done", results: resultsWithDefenseAt8 }
          })
        })
      )
    );
  });

  it("B7.4 (NPC RTDB + combat_items) e applyCombatEffect multi-alvo no emulador Firestore + RTDB", async () => {
    const gmFs = fsAs("gm1");
    const gmRtdb = rtdbAs("gm1");
    const p1Fs = fsAs("p1");

    await seed(async (fsDb, rtDb) => {
      await rtdbSet(rtdbRef(rtDb, `vtt_realtime/${CAMPAIGN}/meta`), {
        gmId: "gm1",
        members: { gm1: true, p1: true, p2: true, p3: true }
      });
      await rtdbSet(rtdbRef(rtDb, tokenPath(CAMPAIGN, "scene_1", "tok_npc_1")), {
        id: "tok_npc_1",
        kind: "npc",
        characterId: "char_npc",
        ownerId: "gm1",
        controlledBy: { gm1: true },
        layer: "tokens",
        hidden: false,
        label: "Goblin",
        x: 64,
        y: 64,
        sizeInCells: 1,
        rotation: 0,
        ringColor: "#ef4444",
        showName: true,
        bars: { hpCurrent: 18, hpMax: 18, mpCurrent: 6, mpMax: 6 },
        rev: 1
      });
      await rtdbSet(rtdbRef(rtDb, tokenSecretPath(CAMPAIGN, "scene_1", "tok_npc_1")), {
        defense: 16,
        showBarsToPlayers: true,
        hp: { current: 18, max: 18 },
        mp: { current: 6, max: 6 }
      });
      await setDoc(doc(fsDb, `campaigns/${CAMPAIGN}/characters/char_p1`), {
        campaignId: CAMPAIGN,
        name: "Atacante",
        type: "pc",
        ownerId: "p1",
        visibleTo: ["ALL", "p1"],
        editableBy: ["p1"],
        defense: 13,
        resources: { hp: { current: 25, max: 25 }, mp: { current: 10, max: 10 } },
        inventory: {
          item_bomb: { id: "item_bomb", name: "Bomba", qty: 2, consumeOnUse: true }
        },
        recentOps: {},
        rev: 0,
        isDeleted: false
      });
    });

    const npcToken = {
      id: "tok_npc_1",
      kind: "npc",
      characterId: "char_npc",
      sceneId: "scene_1",
      label: "Goblin",
      hidden: false,
      rev: 1
    };

    // 1. Saga pendente de PC com combat_items (MP + item consumível) recupera idempotentemente
    await assertSucceeds(
      createAtomic(
        p1Fs,
        "msg_p1_items_pending",
        1,
        message("p1", 1, {
          status: "pending",
          opId: "op_p1_items",
          roll: roll({
            costs: [
              {
                kind: "combat_items",
                characterId: "char_p1",
                items: [
                  { sourceType: "ability", costMp: 2 },
                  { sourceType: "item", id: "item_bomb", consumeOnUse: true }
                ]
              }
            ]
          })
        })
      )
    );
    const pcRecovery = await recoverActorPendingSagas({
      firestoreDb: p1Fs,
      realtimeDb: rtdbAs("p1"),
      campaignId: CAMPAIGN,
      uid: "p1",
      isGM: false,
      allCharacters: [{ id: "char_p1", campaignId: CAMPAIGN, type: "pc", ownerId: "p1" }]
    });
    expect(pcRecovery.failed).toEqual([]);
    expect(pcRecovery.recovered).toHaveLength(1);
    const updatedP1 = (await getDoc(doc(p1Fs, `campaigns/${CAMPAIGN}/characters/char_p1`))).data();
    expect(updatedP1.resources.mp.current).toBe(8);
    expect(updatedP1.inventory.item_bomb.qty).toBe(1);

    // 2. Saga pendente de NPC no RTDB (falha após desconto de MP -> recuperação idempotente)
    await expect(
      executeCostedRollSaga({
        firestoreDb: gmFs,
        realtimeDb: gmRtdb,
        campaignId: CAMPAIGN,
        character: { id: "char_npc", type: "npc", ownerId: "gm1" },
        actorToken: npcToken,
        sceneId: "scene_1",
        user: { uid: "gm1" },
        costs: { mp: 2 },
        opId: "op_npc_saga",
        messagePayload: {
          sender: { uid: "gm1", characterId: "char_npc", displayName: "Goblin", image: { mediaId: null, url: null } },
          gmId: "gm1",
          roll: roll({
            costs: [
              {
                kind: "resource",
                characterId: "char_npc",
                actorTokenId: "tok_npc_1",
                sceneId: "scene_1",
                resource: "mp",
                amount: 2
              }
            ]
          })
        },
        onAfterEffects: async () => {
          throw new Error("queda apos desconto NPC");
        }
      })
    ).rejects.toThrow("queda apos desconto NPC");

    const npcRecovery = await recoverActorPendingSagas({
      firestoreDb: gmFs,
      realtimeDb: gmRtdb,
      campaignId: CAMPAIGN,
      uid: "gm1",
      isGM: true,
      user: { uid: "gm1" },
      allCharacters: [{ id: "char_npc", type: "npc", ownerId: "gm1" }],
      liveTokens: [npcToken]
    });
    expect(npcRecovery.failed).toEqual([]);
    expect(npcRecovery.recovered).toHaveLength(1);

    const npcSecretAfterSaga = (
      await rtdbGet(rtdbRef(gmRtdb, tokenSecretPath(CAMPAIGN, "scene_1", "tok_npc_1")))
    ).val();
    expect(npcSecretAfterSaga.mp.current).toBe(4); // descontou 2 uma única vez (6 -> 4)

    // 3. applyCombatEffect multi-alvo: aplica dano no PC (tok_pc2) e no NPC (tok_npc_1) na mesma mensagem
    const multiMsg = await createChatMessage({
      firestoreDb: gmFs,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      type: "roll",
      sender: { uid: "gm1", characterId: null, displayName: "Mestre", image: { mediaId: null, url: null } },
      roll: roll({
        kind: "damage",
        title: "Explosão — Dano",
        targets: [
          { tokenId: "tok_pc2", sceneId: "scene_1", characterId: "char_p2", label: "Defensor" },
          { tokenId: "tok_npc_1", sceneId: "scene_1", characterId: "char_npc", label: "Goblin" }
        ],
        hitEvaluation: { status: "none", results: [] }
      })
    });

    await applyCombatEffect({
      firestoreDb: gmFs,
      realtimeDb: gmRtdb,
      campaignId: CAMPAIGN,
      user: { uid: "gm1" },
      message: multiMsg,
      opId: "op_apply_pc2",
      targetTokenId: "tok_pc2",
      baseValue: 5,
      scaleMode: "full",
      effectType: "damage",
      targetCharacter: { id: "char_p2", type: "pc", name: "Defensor" }
    });
    await applyCombatEffect({
      firestoreDb: gmFs,
      realtimeDb: gmRtdb,
      campaignId: CAMPAIGN,
      user: { uid: "gm1" },
      message: multiMsg,
      opId: "op_apply_npc1",
      targetTokenId: "tok_npc_1",
      baseValue: 6,
      scaleMode: "full",
      effectType: "damage",
      targetCharacter: { id: "char_npc", type: "npc", name: "Goblin" },
      targetToken: npcToken
    });

    const msgAfterEffects = (
      await getDoc(doc(gmFs, `campaigns/${CAMPAIGN}/messages/${multiMsg.id}`))
    ).data();
    expect(Object.keys(msgAfterEffects.roll.appliedEffects).sort()).toEqual([
      "op_apply_npc1",
      "op_apply_pc2"
    ]);
    expect(msgAfterEffects.roll.appliedEffects.op_apply_pc2.targetTokenId).toBe("tok_pc2");
    expect(msgAfterEffects.roll.appliedEffects.op_apply_npc1.targetTokenId).toBe("tok_npc_1");

    const pc2After = (await getDoc(doc(gmFs, `campaigns/${CAMPAIGN}/characters/char_p2`))).data();
    expect(pc2After.resources.hp.current).toBe(15); // 20 - 5
    const npcSecretAfterEffect = (
      await rtdbGet(rtdbRef(gmRtdb, tokenSecretPath(CAMPAIGN, "scene_1", "tok_npc_1")))
    ).val();
    expect(npcSecretAfterEffect.hp.current).toBe(12); // 18 - 6
  });

  it("Fase 4 (TST-2, CMB-2, CMB-5, CMB-7, CMB-8): saga de produção executeChatRollMessage, no_pool no RTDB, item ally deleteField e árbitro finito no emulador", async () => {
    const p1Fs = fsAs("p1");
    const gmFs = fsAs("gm1");
    const gmRtdb = rtdbAs("gm1");

    const charP1 = {
      id: "char_p1",
      campaignId: CAMPAIGN,
      type: "pc",
      ownerId: "p1",
      resources: { hp: { current: 25, max: 25 }, mp: { current: 10, max: 10 } }
    };

    // 1. TST-2 / CMB-2: saga de produção executeChatRollMessage falha antes e depois do desconto e recupera sem cobrança dupla
    await expect(
      executeChatRollMessage({
        firestoreDb: p1Fs,
        campaignId: CAMPAIGN,
        gmId: "gm1",
        user: { uid: "p1" },
        character: charP1,
        title: "Raio Congelante",
        primaryFormula: "1d20 + 4",
        rollKind: "attack",
        cost: { resource: "mp", amount: 2 },
        opId: "op_prod_before",
        onBeforeEffects: async () => {
          throw new Error("queda antes dos efeitos");
        }
      })
    ).rejects.toThrow("queda antes dos efeitos");

    await expect(
      executeChatRollMessage({
        firestoreDb: p1Fs,
        campaignId: CAMPAIGN,
        gmId: "gm1",
        user: { uid: "p1" },
        character: charP1,
        title: "Nevasca",
        primaryFormula: "1d20 + 4",
        rollKind: "attack",
        cost: { resource: "mp", amount: 3 },
        opId: "op_prod_after",
        onAfterEffects: async () => {
          throw new Error("queda apos efeitos");
        }
      })
    ).rejects.toThrow("queda apos efeitos");

    const recovery = await recoverActorPendingSagas({
      firestoreDb: p1Fs,
      campaignId: CAMPAIGN,
      uid: "p1",
      isGM: false,
      allCharacters: [charP1]
    });
    expect(recovery.failed).toEqual([]);
    expect(recovery.recovered).toHaveLength(2);
    const p1After = (await getDoc(doc(p1Fs, `campaigns/${CAMPAIGN}/characters/char_p1`))).data();
    expect(p1After.resources.mp.current).toBe(5);

    // 2. CMB-7: applyPendingAllyCost remove última unidade do inventário (deleteField) e bloqueia qty <= 0
    await seed(async (fsDb, rtDb) => {
      await setDoc(doc(fsDb, `campaigns/${CAMPAIGN}/characters/char_p2`), {
        campaignId: CAMPAIGN,
        name: "Defensor",
        type: "pc",
        ownerId: "p2",
        visibleTo: ["ALL", "p2"],
        editableBy: ["p2"],
        defense: 14,
        resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
        inventory: {
          item_one: { id: "item_one", name: "Cristal", qty: 1, consumeOnUse: true }
        },
        recentOps: {},
        rev: 0,
        isDeleted: false
      });
      await setDoc(doc(fsDb, `campaigns/${CAMPAIGN}/pendingCosts/op_ally_del`), {
        opId: "op_ally_del",
        campaignId: CAMPAIGN,
        characterId: "char_p2",
        sourceMessageId: "msg_src",
        costs: { mp: 1 },
        itemId: "item_one",
        createdBy: "p1",
        status: "pending",
        appliedBy: null,
        appliedAt: null,
        createdAt: serverTimestamp()
      });
      await rtdbSet(rtdbRef(rtDb, `vtt_realtime/${CAMPAIGN}/meta`), {
        gmId: "gm1",
        members: { gm1: true, p1: true, p2: true, p3: true }
      });
      await rtdbSet(rtdbRef(rtDb, tokenPath(CAMPAIGN, "scene_1", "tok_free_nopool")), {
        id: "tok_free_nopool",
        kind: "free",
        ownerId: "gm1",
        controlledBy: { gm1: true },
        layer: "tokens",
        hidden: false,
        label: "Totem",
        x: 0,
        y: 0,
        sizeInCells: 1,
        rotation: 0,
        ringColor: "#3090f0",
        showName: true,
        rev: 1
      });
      await rtdbSet(rtdbRef(rtDb, tokenSecretPath(CAMPAIGN, "scene_1", "tok_free_nopool")), {
        defense: 12,
        showBarsToPlayers: false,
        hp: { current: 10, max: 10 }
      });
    });

    const allyDone = await applyPendingAllyCost({
      firestoreDb: fsAs("p2"),
      campaignId: CAMPAIGN,
      opId: "op_ally_del",
      appliedBy: "p2"
    });
    expect(allyDone.applied).toBe(true);
    const p2After = (await getDoc(doc(fsAs("p2"), `campaigns/${CAMPAIGN}/characters/char_p2`))).data();
    expect(p2After.inventory.item_one).toBeUndefined();
    expect(p2After.resources.mp.current).toBe(9);

    // 3. CMB-5: token RTDB sem pool de MP aborta sem sujar recentOps nem appliedEffects
    const noPoolTx = await applyRtdbResourceDelta(
      rtdbRef(gmRtdb, tokenSecretPath(CAMPAIGN, "scene_1", "tok_free_nopool")),
      { resourceKey: "mp", delta: -2, opId: "op_rtdb_nopool" }
    );
    expect(noPoolTx).toMatchObject({ applied: false, aborted: true, reason: "no_pool" });
    const secretAfterNoPool = (
      await rtdbGet(rtdbRef(gmRtdb, tokenSecretPath(CAMPAIGN, "scene_1", "tok_free_nopool")))
    ).val();
    expect(secretAfterNoPool.recentOps).toBeUndefined();

    const freeMsg = await createChatMessage({
      firestoreDb: gmFs,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      type: "roll",
      sender: { uid: "gm1", characterId: null, displayName: "Mestre", image: { mediaId: null, url: null } },
      roll: roll({
        kind: "mp_damage",
        targets: [{ tokenId: "tok_free_nopool", sceneId: "scene_1", characterId: null, label: "Totem" }],
        hitEvaluation: { status: "none", results: [] }
      })
    });
    await expect(
      applyCombatEffect({
        firestoreDb: gmFs,
        realtimeDb: gmRtdb,
        campaignId: CAMPAIGN,
        user: { uid: "gm1" },
        message: freeMsg,
        opId: "op_eff_free_nopool",
        targetTokenId: "tok_free_nopool",
        baseValue: 4,
        effectType: "mp_damage",
        targetToken: { id: "tok_free_nopool", kind: "free", label: "Totem", rev: 1 }
      })
    ).rejects.toThrow();
    const freeMsgAfter = (
      await getDoc(doc(gmFs, `campaigns/${CAMPAIGN}/messages/${freeMsg.id}`))
    ).data();
    expect(freeMsgAfter.roll.appliedEffects).toEqual({});

    // 4. CMB-8: árbitro ignora mensagem soft-deleted e fecha alvo removido como done
    const deletedPendingMsg = await createChatMessage({
      firestoreDb: p1Fs,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      type: "roll",
      sender: { uid: "p1", characterId: "char_p1", displayName: "P1", image: { mediaId: null, url: null } },
      roll: roll({
        targets: [{ tokenId: "tok_gone", sceneId: "scene_1", characterId: null, label: "Fantasma" }],
        hitEvaluation: { status: "pending", results: [] }
      })
    });
    await updateDoc(doc(gmFs, `campaigns/${CAMPAIGN}/messages/${deletedPendingMsg.id}`), {
      isDeleted: true,
      deletedAt: serverTimestamp(),
      deletedBy: "gm1",
      updatedAt: serverTimestamp()
    });

    const activeRemovedMsg = await createChatMessage({
      firestoreDb: p1Fs,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      type: "roll",
      sender: { uid: "p1", characterId: "char_p1", displayName: "P1", image: { mediaId: null, url: null } },
      roll: roll({
        targets: [{ tokenId: "tok_gone", sceneId: "scene_1", characterId: null, label: "Removido" }],
        hitEvaluation: { status: "pending", results: [] }
      })
    });

    const refereeOutcomes = await processPendingHitEvaluations({
      firestoreDb: gmFs,
      campaignId: CAMPAIGN,
      resolveContext: () => ({
        tokens: [],
        tokenSecretsById: {},
        characters: [],
        activeSceneId: "scene_1",
        tokensLoaded: true,
        charactersLoaded: true
      })
    });
    expect(refereeOutcomes).toHaveLength(1);
    expect(refereeOutcomes[0]).toMatchObject({
      updated: true,
      evaluation: { status: "done", results: [] }
    });
    const closedMsg = (
      await getDoc(doc(gmFs, `campaigns/${CAMPAIGN}/messages/${activeRemovedMsg.id}`))
    ).data();
    expect(closedMsg.roll.hitEvaluation).toEqual({ status: "done", results: [] });
  });

  it("SEG-3: pendingCosts exige mensagem fonte atômica com sender.uid == auth.uid e opId em roll.allyCostOps", async () => {
    const p1Fs = fsAs("p1");
    const p2Fs = fsAs("p2");

    const buildCostDoc = (opId, overrides = {}) => ({
      opId,
      campaignId: CAMPAIGN,
      characterId: "char_p2",
      sourceMessageId: "msg_missing",
      costs: { mp: 2 },
      itemId: null,
      createdBy: "p1",
      status: "pending",
      appliedBy: null,
      appliedAt: null,
      createdAt: serverTimestamp(),
      ...overrides
    });

    // 1. Criação órfã sem mensagem fonte no mesmo lote falha
    await assertFails(
      setDoc(doc(p1Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_orphan`), buildCostDoc("op_orphan"))
    );

    // 2. Mensagem existente de p1, mas sem opId listado em allyCostOps -> falha
    await assertSucceeds(
      createAtomic(
        p1Fs,
        "msg_no_op",
        1,
        message("p1", 1, {
          roll: roll({ allyCostOps: [] })
        })
      )
    );
    await assertFails(
      setDoc(
        doc(p1Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_not_listed`),
        buildCostDoc("op_not_listed", { sourceMessageId: "msg_no_op" })
      )
    );

    // 3. p2 tentando forjar pendingCost apontando para mensagem de p1 -> falha
    await assertSucceeds(
      createAtomic(
        p1Fs,
        "msg_p1_ally",
        2,
        message("p1", 2, {
          roll: roll({ allyCostOps: ["op_hijack", "op_zero", "op_huge"] })
        })
      )
    );
    await assertFails(
      setDoc(
        doc(p2Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_hijack`),
        buildCostDoc("op_hijack", { sourceMessageId: "msg_p1_ally", createdBy: "p2" })
      )
    );

    // 4. Sem custo positivo e acima do teto (> 10000) falham
    await assertFails(
      setDoc(
        doc(p1Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_zero`),
        buildCostDoc("op_zero", { sourceMessageId: "msg_p1_ally", costs: { mp: 0 }, itemId: null })
      )
    );
    await assertFails(
      setDoc(
        doc(p1Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_huge`),
        buildCostDoc("op_huge", { sourceMessageId: "msg_p1_ally", costs: { mp: 10001 } })
      )
    );

    // 5. Criação atômica legítima em lote com mensagem e state/chat é aceita
    const validBatch = writeBatch(p1Fs);
    validBatch.set(
      doc(p1Fs, `campaigns/${CAMPAIGN}/messages/msg_valid_ally`),
      message("p1", 3, {
        roll: roll({ allyCostOps: ["op_valid_ally"] })
      })
    );
    validBatch.update(doc(p1Fs, `campaigns/${CAMPAIGN}/state/chat`), {
      lastSeq: 3,
      lastMessageId: "msg_valid_ally"
    });
    validBatch.set(
      doc(p1Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_valid_ally`),
      buildCostDoc("op_valid_ally", { sourceMessageId: "msg_valid_ally", costs: { mp: 3 } })
    );
    await assertSucceeds(validBatch.commit());
  });

  it("SEG-6: aplica teto de 4000 caracteres em messages.content para texto e outras mensagens", async () => {
    const p1Fs = fsAs("p1");

    await assertSucceeds(
      createAtomic(
        p1Fs,
        "msg_text_4000_ok",
        1,
        message("p1", 1, {
          type: "text",
          content: "a".repeat(4000),
          roll: null
        })
      )
    );

    await assertFails(
      createAtomic(
        p1Fs,
        "msg_text_4001_fail",
        2,
        message("p1", 2, {
          type: "text",
          content: "a".repeat(4001),
          roll: null
        })
      )
    );

    await assertFails(
      createAtomic(
        p1Fs,
        "msg_roll_4001_fail",
        2,
        message("p1", 2, {
          type: "roll",
          content: "b".repeat(4001),
          roll: roll()
        })
      )
    );
  });

  it("Fase 9: pendingCosts exige PC ativo e visível na criação e permite transição pending -> failed", async () => {
    const p1Fs = fsAs("p1");
    const p2Fs = fsAs("p2");
    const p3Fs = fsAs("p3");
    const gmFs = fsAs("gm1");

    await seed(async (db) => {
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/characters/char_p2_hidden`), {
        campaignId: CAMPAIGN,
        name: "PC Oculto",
        type: "pc",
        ownerId: "p2",
        visibleTo: ["p2"],
        editableBy: ["p2"],
        defense: 12,
        resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
        inventory: {},
        recentOps: {},
        rev: 0,
        isDeleted: false
      });
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/characters/char_p2_deleted`), {
        campaignId: CAMPAIGN,
        name: "PC Excluído",
        type: "pc",
        ownerId: "p2",
        visibleTo: ["ALL", "p2"],
        editableBy: ["p2"],
        defense: 12,
        resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
        inventory: {},
        recentOps: {},
        rev: 0,
        isDeleted: true
      });
    });

    const tryCreatePendingCost = (fsDb, seq, msgId, opId, characterId) => {
      const batch = writeBatch(fsDb);
      batch.set(
        doc(fsDb, `campaigns/${CAMPAIGN}/messages/${msgId}`),
        message("p1", seq, { roll: roll({ allyCostOps: [opId] }) })
      );
      batch.update(doc(fsDb, `campaigns/${CAMPAIGN}/state/chat`), {
        lastSeq: seq,
        lastMessageId: msgId
      });
      batch.set(doc(fsDb, `campaigns/${CAMPAIGN}/pendingCosts/${opId}`), {
        opId,
        campaignId: CAMPAIGN,
        characterId,
        sourceMessageId: msgId,
        costs: { mp: 2 },
        itemId: null,
        createdBy: "p1",
        status: "pending",
        appliedBy: null,
        appliedAt: null,
        createdAt: serverTimestamp()
      });
      return batch.commit();
    };

    // Rejeita NPC, PC invisível, PC soft-deleted e ficha inexistente
    await assertFails(tryCreatePendingCost(p1Fs, 1, "msg_npc_cost", "op_npc_cost", "char_npc"));
    await assertFails(tryCreatePendingCost(p1Fs, 1, "msg_hid_cost", "op_hid_cost", "char_p2_hidden"));
    await assertFails(tryCreatePendingCost(p1Fs, 1, "msg_del_cost", "op_del_cost", "char_p2_deleted"));
    await assertFails(tryCreatePendingCost(p1Fs, 1, "msg_miss_cost", "op_miss_cost", "char_nonexistent"));

    // Aceita PC ativo e visível (char_p2)
    await assertSucceeds(tryCreatePendingCost(p1Fs, 1, "msg_ok_cost", "op_ok_cost", "char_p2"));

    // Transição pending -> failed negada a terceiro não autorizado (p3)
    await assertFails(
      updateDoc(doc(p3Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_ok_cost`), {
        status: "failed",
        appliedBy: "p3",
        appliedAt: serverTimestamp()
      })
    );

    // Dono/editor (p2) consegue marcar pending -> failed (ex.: item ausente ou ficha excluída depois)
    await assertSucceeds(
      updateDoc(doc(p2Fs, `campaigns/${CAMPAIGN}/pendingCosts/op_ok_cost`), {
        status: "failed",
        appliedBy: "p2",
        appliedAt: serverTimestamp()
      })
    );

    // Estado failed é terminal (não pode voltar para pending)
    await assertFails(
      updateDoc(doc(gmFs, `campaigns/${CAMPAIGN}/pendingCosts/op_ok_cost`), {
        status: "pending",
        appliedBy: null,
        appliedAt: null
      })
    );

    // applyPendingAllyCost em emulador transiciona automaticamente para failed quando ficha foi soft-deleted
    await seed(async (db) => {
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/pendingCosts/op_soft_del_exec`), {
        opId: "op_soft_del_exec",
        campaignId: CAMPAIGN,
        characterId: "char_p2_deleted",
        sourceMessageId: "msg_ok_cost",
        costs: { mp: 2 },
        itemId: null,
        createdBy: "p1",
        status: "pending",
        appliedBy: null,
        appliedAt: null,
        createdAt: serverTimestamp()
      });
    });

    const execRes = await applyPendingAllyCost({
      firestoreDb: gmFs,
      campaignId: CAMPAIGN,
      opId: "op_soft_del_exec",
      appliedBy: "gm1"
    });
    expect(execRes).toMatchObject({ applied: false, failed: true, reason: "deleted_character" });
    const failedSnap = await getDoc(
      doc(gmFs, `campaigns/${CAMPAIGN}/pendingCosts/op_soft_del_exec`)
    );
    expect(failedSnap.data()?.status).toBe("failed");
  });
});
