import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb } from "../../support/fakeFirebase.js";

vi.mock("firebase/firestore", async () => (await import("../../support/fakeFirebase.js")).firestoreModule);
vi.mock("firebase/database", async () => (await import("../../support/fakeFirebase.js")).databaseModule);
vi.mock("../../../src/infra/firebase.js", async () => (await import("../../support/fakeFirebase.js")).appModule);

const {
  createChatMessage,
  executeChatRollMessage,
  sendEmoteChatMessage,
  sendSkillPingChatMessage,
  sendTextChatMessage
} = await import("../../../src/services/chatMessageService.js");
const {
  applyCharacterCostsIdempotently,
  applyCombatEffect,
  consumeCombatCosts,
  recoverActorPendingSagas
} = await import("../../../src/services/combatService.js");
const runtimeConfigService = await import(
  "../../../src/services/runtimeConfigService.js"
);
const { ERROR_CODES } = await import("../../../src/domain/errors.js");
const { evaluatePendingMessage } = await import(
  "../../../src/services/refereeService.js"
);
const { buildPendingAllyCost } = await import(
  "../../../src/services/allyCostService.js"
);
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

  it("recoverActorPendingSagas não commita silenciosamente quando ficha ou token NPC ainda não carregou", async () => {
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
      }
    ]);

    const res = await recoverActorPendingSagas({
      campaignId: "camp_1",
      uid: "p1",
      isGM: false,
      allCharacters: [{ id: "char_npc", type: "npc", ownerId: "gm1" }],
      liveTokens: []
    });
    expect(res.recovered).toEqual([]);
    expect(res.failed).toHaveLength(2);
    expect(
      fakeDb.writes.some((w) => w.op === "update" && w.payload?.status === "committed")
    ).toBe(false);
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
});
