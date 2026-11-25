import { describe, expect, it } from "vitest";
import {
  adaptMessageForLegacyChat,
  compareMessagesBySeq,
  getMessageCreatedAtMs,
  selectMessageView
} from "../../../../src/engines/chat/messageSelector.js";

describe("Fase 9 — seletor transitório T5 de mensagens", () => {
  const v2 = {
    id: "msg_2",
    type: "roll",
    seq: 12,
    visibility: "public",
    sender: {
      uid: "p1",
      characterId: "char_1",
      displayName: "Rookie",
      image: { mediaId: "med_1", url: null }
    },
    roll: {
      kind: "attack",
      title: "Bola de Neve",
      icon: "snowball",
      color: "#38bdf8",
      rolls: [{ total: 18 }],
      targets: [
        { tokenId: "tok_1", sceneId: "sc_1", characterId: "char_2", label: "Herbert" }
      ],
      hitEvaluation: {
        status: "done",
        results: [{ tokenId: "tok_1", hit: true, crit: false, fumble: false }]
      },
      savingThrowRequest: null,
      respondsTo: null,
      secondary: null,
      allyCostOps: [],
      appliedEffects: {
        op_1: {
          effectType: "damage",
          scaleMode: "full",
          finalValue: 4,
          targetTokenId: "tok_1",
          targetLabel: "Herbert",
          appliedBy: "gm1",
          at: 123
        }
      }
    },
    createdAt: { toMillis: () => 1234 }
  };

  it("lê identidade, payload, ordem e horário exclusivamente do contrato v2", () => {
    const view = selectMessageView(v2);

    expect(view.sender).toEqual(v2.sender);
    expect(view.roll).toBe(v2.roll);
    expect(view.skillPing).toBeNull();
    expect(view.createdAtMs).toBe(1234);
    expect(view.seq).toBe(12);
  });

  it("adapta o contrato v2 para o chat v1 sem expor Defesa e sem usar alvo corrente", () => {
    const adapted = adaptMessageForLegacyChat(v2);

    expect(adapted.senderName).toBe("Rookie");
    expect(adapted.characterId).toBe("char_1");
    expect(adapted.rollData.rollKind).toBe("attack");
    expect(adapted.rollData.targetInfo).toMatchObject({
      tokenId: "tok_1",
      characterId: "char_2",
      name: "Herbert",
      isHit: true
    });
    expect(adapted.rollData.targetInfo).not.toHaveProperty("defense");
    expect(adapted.rollData.appliedEffects).toEqual([
      expect.objectContaining({ opId: "op_1", targetName: "Herbert" })
    ]);
  });

  it("ordena por seq e mantém fallback determinístico apenas para documentos pré-M008", () => {
    expect(compareMessagesBySeq({ id: "b", seq: 2 }, { id: "a", seq: 1 })).toBeGreaterThan(0);
    expect(compareMessagesBySeq({ id: "a", seq: 1 }, { id: "b" })).toBe(1);
    expect(compareMessagesBySeq({ id: "a" }, { id: "b", seq: 1 })).toBe(-1);
    expect(compareMessagesBySeq({ id: "a", createdAt: 10 }, { id: "b", createdAt: 20 })).toBeLessThan(0);
    expect(compareMessagesBySeq({ id: "a" }, { id: "b" })).toBeLessThan(0);
    expect(getMessageCreatedAtMs({ createdAt: new Date(500) })).toBe(500);
    expect(getMessageCreatedAtMs({ createdAt: 99 })).toBe(99);
    expect(getMessageCreatedAtMs({ timestampMs: 77 })).toBe(77);
    expect(getMessageCreatedAtMs({})).toBe(0);
  });

  it("adapta multi-alvo, dano diferido, custo pago, falha de saga, savingThrowRequest e mensagens legadas", () => {
    const multiTarget = adaptMessageForLegacyChat({
      id: "msg_multi",
      type: "roll",
      seq: 20,
      status: "committed",
      sender: {
        uid: "p1",
        characterId: null,
        displayName: "Jogador",
        image: { mediaId: "med_avatar", url: null }
      },
      roll: {
        kind: "attack",
        title: "Rajada",
        rolls: [{ total: 20, isCrit: true }],
        costs: [{ kind: "resource", resource: "mp", amount: 3 }],
        targets: [
          { tokenId: "t1", sceneId: "s1", characterId: "c1", label: "Goblin A" },
          { tokenId: "t2", sceneId: "s1", characterId: "c2", label: "Goblin B" }
        ],
        hitEvaluation: {
          status: "done",
          results: [
            { tokenId: "t1", hit: true, crit: true, fumble: false },
            { tokenId: "t2", hit: false, crit: false, fumble: false }
          ]
        },
        secondary: {
          formula: "2d6 + 2",
          label: "Dano de Gelo",
          effectType: "damage",
          deferred: true,
          rolled: false
        },
        savingThrowRequest: {
          id: "sv_1",
          dc: 14,
          attributeKey: "destreza",
          sourceName: "Rajada"
        },
        respondsTo: { messageId: "msg_parent", saveId: "sv_0" },
        appliedEffects: {}
      }
    });

    expect(multiTarget.senderAvatarMediaId).toBe("med_avatar");
    expect(multiTarget.characterMediaId).toBeNull();
    expect(multiTarget.rollData.targetInfo.name).toBe("2 alvos");
    expect(multiTarget.rollData.targetInfo.targets[0]).toMatchObject({ isHit: true, isCrit: true });
    expect(multiTarget.rollData.targetInfo.targets[1]).toMatchObject({ isHit: false });
    expect(multiTarget.rollData.damageConfig).toEqual({
      formula: "2d6 + 2",
      label: "Dano de Gelo",
      effectType: "damage",
      isCritSuggested: true
    });
    expect(multiTarget.rollData.costPaid).toEqual({ resource: "MP", amount: 3 });
    expect(multiTarget.rollData.savingThrowRequest).toMatchObject({
      attribute: "destreza",
      sourceRollName: "Rajada"
    });
    expect(multiTarget.rollData.respondedToSaveId).toBe("sv_0");
    expect(multiTarget.rollData.parentMessageId).toBe("msg_parent");

    // Saga failed não exibe costPaid; secondary sem fórmula ou já rolado retorna null
    const failedMsg = adaptMessageForLegacyChat({
      id: "msg_fail",
      type: "roll",
      status: "failed",
      sender: { uid: "p1", displayName: "P1", image: { mediaId: null, url: null } },
      roll: {
        kind: "attack",
        title: "Falhou",
        costs: [{ resource: "mp", amount: 2 }],
        secondary: { formula: "   ", deferred: true, rolled: false },
        targets: [],
        hitEvaluation: { status: "none", results: [] }
      }
    });
    expect(failedMsg.rollData.costPaid).toBeNull();
    expect(failedMsg.rollData.damageConfig).toBeNull();

    // secondary.critFormula explícita é preservada em damageConfig (FUN-07)
    const withExplicitCrit = adaptMessageForLegacyChat({
      id: "msg_crit",
      type: "roll",
      status: "committed",
      sender: { uid: "p1", displayName: "P1", image: { mediaId: null, url: null } },
      roll: {
        kind: "attack",
        title: "Machado",
        secondary: {
          formula: "1d12 + 3",
          critFormula: " 3d12 + 3 ",
          label: "Corte",
          effectType: "damage",
          deferred: true,
          rolled: false
        },
        targets: [],
        hitEvaluation: { status: "none", results: [] }
      }
    });
    expect(withExplicitCrit.rollData.damageConfig).toEqual({
      formula: "1d12 + 3",
      critFormula: "3d12 + 3",
      label: "Corte",
      effectType: "damage",
      isCritSuggested: false
    });

    // Legado pré-M008 (ability_roll, emote com icon plano, targetInfo/damageConfig/costPaid/appliedEffects legados)
    const legacyRoll = adaptMessageForLegacyChat({
      id: "msg_old",
      type: "ability_roll",
      senderId: "u1",
      senderName: "Antigo",
      senderAvatarMediaId: "med_old",
      senderPhotoURL: "https://example.com/a.png",
      rollData: {
        rollKind: "damage",
        targetInfo: { name: "Alvo Antigo" },
        damageConfig: { formula: "1d8" },
        costPaid: { resource: "HP", amount: 1 },
        appliedEffects: [{ opId: "old_1", finalValue: 5 }]
      }
    });
    expect(legacyRoll.type).toBe("roll");
    expect(legacyRoll.senderId).toBe("u1");
    expect(legacyRoll.senderPhotoURL).toBe("https://example.com/a.png");
    expect(legacyRoll.rollData.targetInfo.name).toBe("Alvo Antigo");
    expect(legacyRoll.rollData.damageConfig.formula).toBe("1d8");
    expect(legacyRoll.rollData.costPaid).toEqual({ resource: "HP", amount: 1 });
    expect(legacyRoll.rollData.appliedEffects).toHaveLength(1);

    const legacyEmote = adaptMessageForLegacyChat({
      id: "msg_emote",
      type: "emote",
      icon: "happy",
      senderId: "u1",
      senderName: "Pinguim"
    });
    expect(legacyEmote.emote).toEqual({ icon: "happy" });
    expect(legacyEmote.rollData).toBeNull();

    // Fallbacks para campos opcionais / nulos / ausentes
    expect(selectMessageView(null).sender.displayName).toBe("Pinguim");
    const sparseRoll = adaptMessageForLegacyChat({
      type: "roll",
      sender: { uid: "u1", displayName: "P1", image: null },
      roll: {
        targets: [{}],
        hitEvaluation: {},
        savingThrowRequest: { id: "s1", dc: 10, attribute: "forca", sourceRollName: "Soco" },
        appliedEffects: { op_x: null }
      }
    });
    expect(sparseRoll.rollData.targetInfo).toMatchObject({ name: "Alvo", isHit: null });
    expect(sparseRoll.rollData.savingThrowRequest).toMatchObject({
      attribute: "forca",
      sourceRollName: "Soco"
    });
    expect(sparseRoll.rollData.appliedEffects[0]).toMatchObject({
      opId: "op_x",
      label: "efeito",
      targetName: "Alvo"
    });
    expect(compareMessagesBySeq({}, {})).toBe(0);
  });
});
