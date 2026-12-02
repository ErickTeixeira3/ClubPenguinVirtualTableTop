import { beforeEach, describe, expect, it, vi } from "vitest";
const { databaseModule, fakeDb, resetFakeDb } = await import("../../support/fakeFirebase.js");

vi.mock("firebase/firestore", async () => (await import("../../support/fakeFirebase.js")).firestoreModule);
vi.mock("firebase/database", async () => (await import("../../support/fakeFirebase.js")).databaseModule);
vi.mock("../../../src/infra/firebase.js", async () => (await import("../../support/fakeFirebase.js")).appModule);

const {
  createChatMessage,
  sendEmoteChatMessage,
  sendSkillPingChatMessage,
  sendTextChatMessage
} = await import("../../../src/services/chatMessageService.js");
const {
  applyCharacterCostsIdempotently,
  applyCombatEffect,
  consumeCombatCosts,
  deductActorResources,
  executeChatRollMessage,
  executeCostedRollSaga,
  recoverActorPendingSagas
} = await import("../../../src/services/combatService.js");
const { applyRtdbResourceDelta } = await import(
  "../../../src/infra/transactions.js"
);
const runtimeConfigService = await import(
  "../../../src/services/runtimeConfigService.js"
);
const { ERROR_CODES } = await import("../../../src/domain/errors.js");
const {
  buildPendingHitEvaluationsQuery,
  evaluatePendingMessage
} = await import("../../../src/services/refereeService.js");
const {
  applyPendingAllyCost,
  buildPendingAllyCost
} = await import("../../../src/services/allyCostService.js");
const { resolveSpeakerIdentity, toMessageSender } = await import(
  "../../../src/domain/speakerIdentity.js"
);

beforeEach(() => {
  resetFakeDb();
  fakeDb.collections.set("campaigns/camp_1/state", [
    { id: "chat", campaignId: "camp_1", lastSeq: 0, lastMessageId: null }
  ]);
});

describe("Fase 9 — speakerIdentity, chatMessageService, combatService e refereeService", () => {
  it("resolveSpeakerIdentity e toMessageSender preservam ImageRef sem dataURL", () => {
    const identity = resolveSpeakerIdentity({
      user: { uid: "p1", displayName: "Pinguim" },
      character: {
        id: "char_1",
        name: "Rookie",
        avatar: { mediaId: "med_1", url: null }
      },
      resolvedAvatarUrl: "data:image/webp;base64,AAAA"
    });
    const sender = toMessageSender(identity);
    expect(sender).toEqual({
      uid: "p1",
      characterId: "char_1",
      displayName: "Rookie",
      image: { mediaId: "med_1", url: null }
    });
  });

  it("executeChatRollMessage trata corretamente apenas secondaryFormula (cura imediata vs dano diferido)", async () => {
    // Cura sem primaryFormula rola secondaryFormula diretamente (sem inventar 1d20)
    const healMsg = await executeChatRollMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      title: "Curar Ferimentos",
      primaryFormula: "",
      secondaryFormula: "2d8 + 2",
      effectType: "heal",
      deferSecondaryDamage: true,
      rng: () => 0.5
    });
    expect(healMsg.roll.kind).toBe("heal");
    expect(healMsg.roll.rolls).toHaveLength(1);
    expect(healMsg.roll.rolls[0].formulaOriginal).toBe("2d8 + 2");
    expect(healMsg.roll.secondary).toMatchObject({
      formula: "2d8 + 2",
      deferred: false,
      rolled: true
    });

    // Habilidade de dano puro com deferSecondaryDamage=true cria secondary diferido
    const dmgAbility = await executeChatRollMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      title: "Bola de Fogo",
      primaryFormula: "",
      secondaryFormula: "3d6",
      effectType: "damage",
      deferSecondaryDamage: true,
      rng: () => 0.5
    });
    expect(dmgAbility.roll.rolls).toEqual([]);
    expect(dmgAbility.roll.secondary).toMatchObject({
      formula: "3d6",
      deferred: true,
      rolled: false
    });
  });

  it("executeChatRollMessage omite savingThrowRequest quando o ataque já errou todos os alvos", async () => {
    const pcTarget = {
      id: "char_pc2",
      type: "pc",
      ownerId: "p2",
      visibleTo: ["ALL", "p2"],
      defense: 20
    };
    const missMsg = await executeChatRollMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      isGM: false,
      title: "Golpe Paralisante",
      primaryFormula: "1d20 + 2",
      rollKind: "attack",
      rng: () => 0.0, // d20=1 -> total=3 < 20
      targetedTokens: [
        { id: "tok_pc2", kind: "pc", characterId: "char_pc2", label: "Alvo", sceneId: "sc_1" }
      ],
      allCharacters: [pcTarget],
      savingThrow: { enabled: true, dcFormula: "14", attributeKey: "vigor" }
    });
    expect(missMsg.roll.hitEvaluation).toEqual({
      status: "done",
      results: [{ tokenId: "tok_pc2", hit: false, crit: false, fumble: true }]
    });
    expect(missMsg.roll.savingThrowRequest).toBeNull();
  });

  it("executeChatRollMessage grava pendingCosts e allyCostOps junto da mensagem", async () => {
    const msg = await executeChatRollMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      title: "Dano com Assistência",
      primaryFormula: "2d6",
      rollKind: "damage",
      rng: () => 0.5,
      allyCosts: [
        {
          opId: "op_ally_1",
          characterId: "char_ally",
          costs: { mp: 3 },
          itemId: null
        }
      ]
    });
    expect(msg.roll.allyCostOps).toEqual(["op_ally_1"]);
    const pendingWrite = fakeDb.writes.find(
      (w) => w.op === "txSet" && w.path === "campaigns/camp_1/pendingCosts/op_ally_1"
    );
    expect(pendingWrite?.payload).toMatchObject({
      opId: "op_ally_1",
      characterId: "char_ally",
      sourceMessageId: msg.id,
      costs: { mp: 3 },
      status: "pending"
    });
  });

  it("sendTextChatMessage, sendEmoteChatMessage e sendSkillPingChatMessage respeitam contrato v2 e contador", async () => {
    const t = await sendTextChatMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      content: "Olá mesa!"
    });
    const e = await sendEmoteChatMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      icon: "wave"
    });
    const s = await sendSkillPingChatMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      skill: { name: "Golpe Rápido", trigger: "on_hit", hitFormula: "1d20" }
    });
    expect(t.type).toBe("text");
    expect(t.seq).toBe(1);
    expect(s.skillPing.trigger).toBe("on_hit");
    expect(e.emote).toEqual({ icon: "wave" });
    const counterUpdates = fakeDb.writes.filter(
      (w) => w.op === "txUpdate" && w.path === "campaigns/camp_1/state/chat"
    );
    expect(counterUpdates).toHaveLength(3);
  });

  it("createChatMessage falha explicitamente se state/chat não existir", async () => {
    fakeDb.collections.delete("campaigns/camp_1/state");
    await expect(
      createChatMessage({
        campaignId: "camp_1",
        gmId: "gm1",
        sender: { uid: "p1", displayName: "P1", image: { mediaId: null, url: null } },
        content: "Sem contador"
      })
    ).rejects.toThrow(/contador do chat/i);
  });

  it("refereeService aguarda todos os alvos multi-alvo antes de marcar done e não vaza Defesa", async () => {
    const msg = {
      id: "msg_multi",
      sender: { uid: "p1" },
      roll: {
        kind: "attack",
        rolls: [{ total: 16, isCrit: false, isFumble: false }],
        targets: [
          { tokenId: "tok_1", sceneId: "sc_1", characterId: null, label: "Goblin 1" },
          { tokenId: "tok_2", sceneId: "sc_1", characterId: null, label: "Goblin 2" }
        ],
        hitEvaluation: { status: "pending", results: [] }
      }
    };
    fakeDb.collections.set("campaigns/camp_1/messages", [msg]);

    // Apenas tok_1 carregado -> não conclui parcialmente
    const partial = await evaluatePendingMessage({
      campaignId: "camp_1",
      message: msg,
      tokens: [{ id: "tok_1", kind: "npc", label: "Goblin 1" }],
      tokenSecretsById: { tok_1: { defense: 14 } }
    });
    expect(partial.updated).toBe(false);
    expect(partial.reason).toBe("missing_authoritative_target");

    // Ambos os alvos carregados -> conclui na ordem exata e sem campo defense
    const done = await evaluatePendingMessage({
      campaignId: "camp_1",
      message: msg,
      tokens: [
        { id: "tok_2", kind: "npc", label: "Goblin 2" },
        { id: "tok_1", kind: "npc", label: "Goblin 1" }
      ],
      tokenSecretsById: {
        tok_1: { defense: 14 },
        tok_2: { defense: 18 }
      }
    });
    expect(done.updated).toBe(true);
    expect(done.evaluation).toEqual({
      status: "done",
      results: [
        { tokenId: "tok_1", hit: true, crit: false, fumble: false },
        { tokenId: "tok_2", hit: false, crit: false, fumble: false }
      ]
    });
  });

  it("applyCombatEffect aplica dano em alvo específico da mensagem por caminho appliedEffects.{opId}", async () => {
    fakeDb.collections.set("campaigns/camp_1/characters", [
      {
        id: "char_pc2",
        campaignId: "camp_1",
        type: "pc",
        ownerId: "p2",
        resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
        recentOps: {},
        rev: 0
      }
    ]);
    fakeDb.collections.set("campaigns/camp_1/messages", [
      { id: "msg_dmg", roll: { appliedEffects: {} } }
    ]);

    const res = await applyCombatEffect({
      campaignId: "camp_1",
      user: { uid: "gm1" },
      opId: "op_eff_1",
      message: {
        id: "msg_dmg",
        roll: {
          targets: [
            { tokenId: "tok_pc2", sceneId: "sc_1", characterId: "char_pc2", label: "Defensor" }
          ]
        }
      },
      baseValue: 7,
      scaleMode: "full",
      effectType: "damage",
      targetCharacter: { id: "char_pc2", type: "pc", name: "Defensor" }
    });
    expect(res.opId).toBe("op_eff_1");
    expect(res.computed.finalValue).toBe(7);
    const charWrite = fakeDb.writes.find(
      (w) => w.op === "txUpdate" && w.path === "campaigns/camp_1/characters/char_pc2"
    );
    expect(charWrite?.payload).toMatchObject({
      "resources.hp.current": 13,
      rev: 1
    });
    expect(
      fakeDb.writes.some(
        (w) =>
          w.op === "txUpdate" &&
          w.path === "campaigns/camp_1/messages/msg_dmg" &&
          "roll.appliedEffects.op_eff_1" in (w.payload || {})
      )
    ).toBe(true);
  });

  it("CMB-1 e INT-2: applyCombatEffect é idempotente em retry com mesmo opId e respeita trava de versão", async () => {
    fakeDb.collections.set("campaigns/camp_1/characters", [
      {
        id: "char_pc2",
        campaignId: "camp_1",
        type: "pc",
        ownerId: "p2",
        resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
        recentOps: { op_dup_1: 1000 },
        rev: 1
      }
    ]);
    fakeDb.collections.set("campaigns/camp_1/messages", [
      { id: "msg_dup", roll: { appliedEffects: { op_dup_1: { finalValue: 7 } } } }
    ]);

    const dupRes = await applyCombatEffect({
      campaignId: "camp_1",
      user: { uid: "gm1" },
      opId: "op_dup_1",
      message: {
        id: "msg_dup",
        roll: {
          targets: [
            { tokenId: "tok_pc2", sceneId: "sc_1", characterId: "char_pc2", label: "Defensor" }
          ]
        }
      },
      baseValue: 7,
      scaleMode: "full",
      effectType: "damage",
      targetCharacter: { id: "char_pc2", type: "pc", name: "Defensor" }
    });
    expect(dupRes.duplicate).toBe(true);
    expect(fakeDb.writes.filter((w) => w.op === "txUpdate")).toHaveLength(0);

    runtimeConfigService.setClientVersionBlocked(true);
    try {
      await expect(
        applyCharacterCostsIdempotently({
          campaignId: "camp_1",
          characterId: "char_pc2",
          costs: { mp: 2 },
          opId: "op_blocked"
        })
      ).rejects.toMatchObject({ code: ERROR_CODES.CLIENT_OUTDATED });

      await expect(
        applyCombatEffect({
          campaignId: "camp_1",
          user: { uid: "gm1" },
          message: {
            id: "msg_dup",
            roll: { targets: [{ tokenId: "tok_pc2", sceneId: "sc_1" }] }
          },
          baseValue: 5,
          scaleMode: "full",
          effectType: "damage"
        })
      ).rejects.toMatchObject({ code: ERROR_CODES.CLIENT_OUTDATED });
    } finally {
      runtimeConfigService.setClientVersionBlocked(false);
    }
  });

  it("buildPendingAllyCost valida campos obrigatórios e recoverActorPendingSagas conclui pending sem erro", async () => {
    expect(() => buildPendingAllyCost({ campaignId: "camp_1" })).toThrow();

    fakeDb.collections.set("campaigns/camp_1/characters", [
      {
        id: "char_p1",
        campaignId: "camp_1",
        type: "pc",
        ownerId: "p1",
        resources: { hp: { current: 25, max: 25 }, mp: { current: 10, max: 10 } },
        recentOps: {},
        rev: 0
      }
    ]);
    fakeDb.collections.set("campaigns/camp_1/messages", [
      {
        id: "msg_pend_1",
        campaignId: "camp_1",
        type: "roll",
        seq: 1,
        visibility: "public",
        visibleTo: ["ALL"],
        sender: { uid: "p1", characterId: "char_p1", displayName: "P1", image: { mediaId: null, url: null } },
        status: "pending",
        opId: "op_rec_1",
        roll: {
          kind: "attack",
          title: "Raio",
          costs: [{ kind: "resource", characterId: "char_p1", resource: "mp", amount: 4 }]
        }
      }
    ]);

    const res = await recoverActorPendingSagas({
      campaignId: "camp_1",
      uid: "p1",
      isGM: false,
      allCharacters: fakeDb.collections.get("campaigns/camp_1/characters")
    });
    expect(res.failed).toEqual([]);
    expect(res.recovered).toHaveLength(1);
    const charWrite = fakeDb.writes.find(
      (w) => w.op === "txUpdate" && w.path === "campaigns/camp_1/characters/char_p1"
    );
    expect(charWrite?.payload).toMatchObject({
      "resources.mp.current": 6,
      rev: 1
    });
    expect(
      fakeDb.writes.some(
        (w) =>
          w.op === "update" &&
          w.path === "campaigns/camp_1/messages/msg_pend_1" &&
          w.payload?.status === "committed"
      )
    ).toBe(true);

    // consumeCombatCosts retorna flags falsos sem itens
    expect(await consumeCombatCosts({ character: null, itemsToConsume: [] })).toEqual({
      mpChanged: false,
      hpChanged: false,
      invChanged: false
    });
  });

  it("recoverActorPendingSagas distingue ausência transitória de erro permanente (CMB-3)", async () => {
    // char_p1 existe no banco mas ainda não chegou no array allCharacters -> transitório (fica pending)
    fakeDb.collections.set("campaigns/camp_1/characters", [
      {
        id: "char_p1",
        campaignId: "camp_1",
        type: "pc",
        ownerId: "p1",
        isDeleted: false,
        resources: { hp: { current: 25, max: 25 }, mp: { current: 10, max: 10 } }
      },
      {
        id: "char_deleted",
        campaignId: "camp_1",
        type: "pc",
        ownerId: "p1",
        isDeleted: true,
        resources: { hp: { current: 25, max: 25 }, mp: { current: 10, max: 10 } }
      }
    ]);
    fakeDb.collections.set("campaigns/camp_1/messages", [
      {
        id: "msg_pend_missing_char",
        campaignId: "camp_1",
        type: "roll",
        seq: 1,
        visibility: "public",
        visibleTo: ["ALL"],
        sender: { uid: "p1", characterId: "char_p1", displayName: "P1", image: { mediaId: null, url: null } },
        status: "pending",
        opId: "op_missing_char",
        roll: {
          kind: "attack",
          title: "Raio",
          costs: [{ kind: "resource", characterId: "char_p1", resource: "mp", amount: 4 }]
        }
      },
      {
        id: "msg_pend_missing_npc_tok",
        campaignId: "camp_1",
        type: "roll",
        seq: 2,
        visibility: "public",
        visibleTo: ["ALL"],
        sender: { uid: "p1", characterId: "char_npc", displayName: "Goblin", image: { mediaId: null, url: null } },
        status: "pending",
        opId: "op_missing_tok",
        roll: {
          kind: "attack",
          title: "Cuspe",
          costs: [
            {
              kind: "resource",
              characterId: "char_npc",
              actorTokenId: "tok_npc_other_scene",
              sceneId: "sc_other",
              resource: "mp",
              amount: 2
            }
          ]
        }
      },
      {
        id: "msg_pend_deleted_char",
        campaignId: "camp_1",
        type: "roll",
        seq: 3,
        visibility: "public",
        visibleTo: ["ALL"],
        sender: { uid: "p1", characterId: "char_deleted", displayName: "Fantasma", image: { mediaId: null, url: null } },
        status: "pending",
        opId: "op_deleted_char",
        roll: {
          kind: "attack",
          title: "Gelo",
          costs: [{ kind: "resource", characterId: "char_deleted", resource: "mp", amount: 2 }]
        }
      },
      {
        id: "msg_pend_removed_npc_active",
        campaignId: "camp_1",
        type: "roll",
        seq: 4,
        visibility: "public",
        visibleTo: ["ALL"],
        sender: { uid: "p1", characterId: "char_npc", displayName: "Goblin", image: { mediaId: null, url: null } },
        status: "pending",
        opId: "op_removed_npc_active",
        roll: {
          kind: "attack",
          title: "Mordida",
          costs: [
            {
              kind: "resource",
              characterId: "char_npc",
              actorTokenId: "tok_npc_removed",
              sceneId: "sc_active",
              resource: "mp",
              amount: 2
            }
          ]
        }
      }
    ]);

    const res = await recoverActorPendingSagas({
      campaignId: "camp_1",
      uid: "p1",
      isGM: false,
      activeSceneId: "sc_active",
      allCharacters: [{ id: "char_npc", type: "npc", ownerId: "gm1" }],
      liveTokens: []
    });
    expect(res.recovered).toEqual([]);
    expect(res.failed).toHaveLength(4);
    expect(
      fakeDb.writes.some((w) => w.op === "update" && w.payload?.status === "committed")
    ).toBe(false);

    const statusUpdates = fakeDb.writes
      .filter((w) => w.op === "update" && w.payload?.status === "failed")
      .map((w) => w.path);
    expect(statusUpdates).toEqual([
      "campaigns/camp_1/messages/msg_pend_deleted_char",
      "campaigns/camp_1/messages/msg_pend_removed_npc_active"
    ]);

    // Filtro por ficha (StandaloneSheetApp) isola apenas sagas daquela ficha
    fakeDb.writes.length = 0;
    const filtered = await recoverActorPendingSagas({
      campaignId: "camp_1",
      uid: "p1",
      isGM: false,
      characterIdFilter: "char_p1",
      allCharacters: [
        {
          id: "char_p1",
          campaignId: "camp_1",
          type: "pc",
          ownerId: "p1",
          resources: { hp: { current: 25, max: 25 }, mp: { current: 10, max: 10 } },
          recentOps: {},
          rev: 0
        }
      ]
    });
    expect(filtered.recovered.map((r) => r.messageId)).toEqual(["msg_pend_missing_char"]);
    expect(filtered.failed).toEqual([]);
  });

  it("sendSkillPingChatMessage preserva skillPing.rollKind no contrato v2", async () => {
    const ping = await sendSkillPingChatMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      skill: {
        name: "Curar",
        effectFormula: "2d6",
        effectType: "heal",
        rollKind: "heal",
        trigger: "active"
      }
    });
    expect(ping.skillPing.rollKind).toBe("heal");
  });

  it("FUN-3: executeChatRollMessage preserva secondary.critFormula no payload da mensagem", async () => {
    const res = await executeChatRollMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1" },
      character: { id: "char_1", name: "Rookie", type: "pc", ownerId: "p1", attributes: { forca: { key: "forca", value: 2 } } },
      title: "Martelada",
      primaryFormula: "1d20 + @forca",
      secondaryFormula: "1d8 + @forca",
      secondaryCritFormula: "3d8 + @forca",
      deferSecondaryDamage: true,
      rollKind: "attack"
    });
    expect(res.roll.secondary).toMatchObject({
      formula: "1d8 + @forca",
      critFormula: "3d8 + @forca",
      deferred: true
    });
  });

  it("CMB-2: executeChatRollMessage e executeCostedRollSaga compartilham o contrato no_actor_token para NPC sem token", async () => {
    const npc = { id: "char_npc", type: "npc", ownerId: "gm1", name: "Goblin" };
    const deductRes = await deductActorResources({
      campaignId: "camp_1",
      campaign: { gmId: "gm1" },
      character: npc,
      actorToken: null,
      costs: { mp: 3 },
      opId: "op_npc_notok"
    });
    expect(deductRes).toMatchObject({
      deducted: false,
      applied: false,
      template: true,
      reason: "no_actor_token"
    });

    const sagaRes = await executeCostedRollSaga({
      campaignId: "camp_1",
      campaign: { gmId: "gm1" },
      character: npc,
      actorToken: null,
      costs: { mp: 3 },
      opId: "op_saga_notok",
      messagePayload: {
        sender: { uid: "gm1", characterId: "char_npc", displayName: "Goblin", image: { mediaId: null, url: null } },
        gmId: "gm1",
        roll: {
          kind: "attack",
          title: "Raio",
          costs: [{ kind: "resource", characterId: "char_npc", resource: "mp", amount: 3 }],
          targets: [],
          hitEvaluation: { status: "none", results: [] },
          allyCostOps: [],
          appliedEffects: {}
        }
      }
    });
    expect(sagaRes.status).toBe("committed");
    expect(sagaRes.effectResult).toMatchObject({ reason: "no_actor_token" });

    const chatRes = await executeChatRollMessage({
      campaignId: "camp_1",
      campaign: { gmId: "gm1" },
      gmId: "gm1",
      user: { uid: "gm1" },
      character: npc,
      actorToken: null,
      title: "Raio",
      primaryFormula: "1d20",
      cost: { resource: "mp", amount: 3 }
    });
    expect(chatRes.status).toBe("committed");
  });

  it("CMB-5: applyRtdbResourceDelta sem pool aborta sem gravar recentOps e applyCombatEffect rejeita sem gravar appliedEffects", async () => {
    const secretPath = "vtt_realtime/camp_1/tokenSecrets/sc_1/tok_nopool";
    fakeDb.rtdb[secretPath] = {
      defense: 12,
      showBarsToPlayers: false,
      hp: { current: 10, max: 10 }
      // sem pool de mp!
    };
    const secretRef = databaseModule.ref({}, secretPath);
    const txRes = await applyRtdbResourceDelta(secretRef, {
      resourceKey: "mp",
      delta: -3,
      opId: "op_nopool_1"
    });
    expect(txRes).toMatchObject({
      committed: false,
      applied: false,
      aborted: true,
      reason: "no_pool"
    });
    expect(fakeDb.rtdb[secretPath].recentOps).toBeUndefined();

    fakeDb.collections.set("campaigns/camp_1/messages", [
      { id: "msg_mp_eff", roll: { appliedEffects: {} } }
    ]);
    await expect(
      applyCombatEffect({
        campaignId: "camp_1",
        user: { uid: "gm1" },
        opId: "op_eff_nopool",
        message: {
          id: "msg_mp_eff",
          roll: { targets: [{ tokenId: "tok_nopool", sceneId: "sc_1", label: "Armadilha" }] }
        },
        baseValue: 4,
        scaleMode: "full",
        effectType: "mp_damage",
        targetToken: { id: "tok_nopool", kind: "free", label: "Armadilha", rev: 0 }
      })
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });

    expect(
      fakeDb.writes.some(
        (w) =>
          w.path === "campaigns/camp_1/messages/msg_mp_eff" &&
          "roll.appliedEffects.op_eff_nopool" in (w.payload || {})
      )
    ).toBe(false);
  });

  it("CMB-6 e CMB-7: consumeItem via saga remove última unidade e applyPendingAllyCost unifica desconto de inventário", async () => {
    fakeDb.collections.set("campaigns/camp_1/characters", [
      {
        id: "char_p1",
        campaignId: "camp_1",
        type: "pc",
        ownerId: "p1",
        resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
        inventory: {
          it_last: { id: "it_last", name: "Elixir", qty: 1, consumeOnUse: true },
          it_empty: { id: "it_empty", name: "Frasco Vazio", qty: 0, consumeOnUse: true }
        },
        recentOps: {},
        rev: 0
      }
    ]);
    fakeDb.collections.set("campaigns/camp_1/pendingCosts", [
      {
        id: "op_ally_item",
        opId: "op_ally_item",
        campaignId: "camp_1",
        characterId: "char_p1",
        sourceMessageId: "msg_src",
        costs: { mp: 2 },
        itemId: "it_last",
        createdBy: "p1",
        status: "pending"
      },
      {
        id: "op_ally_empty",
        opId: "op_ally_empty",
        campaignId: "camp_1",
        characterId: "char_p1",
        sourceMessageId: "msg_src",
        costs: {},
        itemId: "it_empty",
        createdBy: "p1",
        status: "pending"
      }
    ]);

    // Item com qty=0 transiciona o pendingCost para estado terminal failed (encerra loop de toasts)
    const emptyRes = await applyPendingAllyCost({
      campaignId: "camp_1",
      opId: "op_ally_empty",
      appliedBy: "p1"
    });
    expect(emptyRes).toMatchObject({
      applied: false,
      duplicate: false,
      failed: true,
      reason: "insufficient_item_qty",
      pendingCost: expect.objectContaining({ status: "failed" })
    });
    expect(
      fakeDb.writes.some(
        (w) =>
          w.op === "txUpdate" &&
          w.path === "campaigns/camp_1/pendingCosts/op_ally_empty" &&
          w.payload?.status === "failed"
      )
    ).toBe(true);

    // Item com qty=1 é removido com deleteField()
    const allyRes = await applyPendingAllyCost({
      campaignId: "camp_1",
      opId: "op_ally_item",
      appliedBy: "p1"
    });
    expect(allyRes.applied).toBe(true);
    const allyCharWrite = fakeDb.writes.find(
      (w) => w.op === "txUpdate" && w.path === "campaigns/camp_1/characters/char_p1"
    );
    expect(allyCharWrite?.payload?.["inventory.it_last"]).toEqual({ __op: "deleteField" });
    expect(allyCharWrite?.payload?.["resources.mp.current"]).toBe(8);

    // Saga com consumableItem em executeChatRollMessage quando qty=0 falha e marca mensagem como failed
    await expect(
      executeChatRollMessage({
        campaignId: "camp_1",
        gmId: "gm1",
        user: { uid: "p1" },
        character: fakeDb.collections.get("campaigns/camp_1/characters")[0],
        title: "Item: Frasco Vazio",
        primaryFormula: "1d4",
        deferSecondaryDamage: false,
        consumableItem: { itemId: "it_empty", consumeOnUse: true },
        opId: "op_use_empty"
      })
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
    expect(
      fakeDb.writes.some(
        (w) => w.op === "update" && w.payload?.status === "failed"
      )
    ).toBe(true);
  });

  it("CMB-8: buildPendingHitEvaluationsQuery filtra isDeleted==false e evaluatePendingMessage encerra alvo removido", async () => {
    const q = buildPendingHitEvaluationsQuery({ campaignId: "camp_1" });
    expect(q.constraints).toEqual([
      { kind: "where", field: "isDeleted", op: "==", value: false },
      { kind: "where", field: "roll.hitEvaluation.status", op: "==", value: "pending" },
      { kind: "orderBy", field: "seq", dir: "asc" }
    ]);

    const msgRemoved = {
      id: "msg_removed_target",
      sender: { uid: "p1" },
      roll: {
        kind: "attack",
        rolls: [{ total: 15, isCrit: false, isFumble: false }],
        targets: [
          { tokenId: "tok_alive", sceneId: "sc_1", characterId: null, label: "Vivo" },
          { tokenId: "tok_deleted", sceneId: "sc_1", characterId: null, label: "Morto" }
        ],
        hitEvaluation: { status: "pending", results: [] }
      }
    };
    fakeDb.collections.set("campaigns/camp_1/messages", [msgRemoved]);

    const res = await evaluatePendingMessage({
      campaignId: "camp_1",
      message: msgRemoved,
      tokens: [{ id: "tok_alive", kind: "npc", label: "Vivo", sceneId: "sc_1" }],
      tokenSecretsById: { tok_alive: { defense: 13 } },
      activeSceneId: "sc_1",
      tokensLoaded: true,
      charactersLoaded: true
    });
    expect(res.updated).toBe(true);
    expect(res.evaluation).toEqual({
      status: "done",
      results: [{ tokenId: "tok_alive", hit: true, crit: false, fumble: false }]
    });
  });

  it("SEG-6: sendTextChatMessage rejeita texto > 4000 chars em PT-BR antes da transação e sendSkillPingChatMessage trunca descrição longa", async () => {
    fakeDb.writes.length = 0;
    await expect(
      sendTextChatMessage({
        campaignId: "camp_1",
        gmId: "gm1",
        user: { uid: "p1", displayName: "Pingu" },
        content: "x".repeat(4001)
      })
    ).rejects.toMatchObject({
      code: ERROR_CODES.OUT_OF_RANGE,
      message: expect.stringContaining("máximo 4000 caracteres")
    });
    expect(fakeDb.writes).toHaveLength(0);

    const longDesc = "d".repeat(4200);
    const ping = await sendSkillPingChatMessage({
      campaignId: "camp_1",
      gmId: "gm1",
      user: { uid: "p1", displayName: "Pingu" },
      skill: {
        name: "Relato Épico",
        description: longDesc,
        trigger: "active"
      }
    });
    expect(ping.content.length).toBe(4000);
  });
});
