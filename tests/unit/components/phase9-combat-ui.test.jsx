// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refereeMocks = vi.hoisted(() => ({
  subscribePendingHitEvaluations: vi.fn(),
  evaluatePendingMessage: vi.fn()
}));
const allyMocks = vi.hoisted(() => ({
  subscribePendingAllyCosts: vi.fn(),
  applyPendingAllyCost: vi.fn()
}));
const sagaMocks = vi.hoisted(() => ({
  recoverActorPendingSagas: vi.fn(),
  notifyError: vi.fn()
}));

vi.mock("../../../src/hooks/useMediaUrl", () => ({
  useMediaUrl: () => ({ url: null })
}));
vi.mock("../../../src/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { uid: "p1", displayName: "Player 1" } })
}));
vi.mock("../../../src/contexts/MembersContext", () => ({
  useMembers: () => ({
    membersByUid: { p1: { uid: "p1", displayName: "Player 1", avatar: { mediaId: null, url: null } } },
    myMember: { uid: "p1", displayName: "Player 1", avatar: { mediaId: null, url: null } }
  })
}));
vi.mock("../../../src/services/refereeService.js", () => refereeMocks);
vi.mock("../../../src/services/allyCostService.js", () => allyMocks);
vi.mock("../../../src/services/combatService.js", () => ({
  recoverActorPendingSagas: (...args) => sagaMocks.recoverActorPendingSagas(...args)
}));
vi.mock("../../../src/services/notificationService.js", () => ({
  notifyError: (...args) => sagaMocks.notifyError(...args)
}));

import ChatSidebarPanel from "../../../src/components/chat/ChatSidebarPanel.jsx";
import EffectApplyMenu from "../../../src/components/chat/EffectApplyMenu.jsx";
import RollMessageCard from "../../../src/components/chat/RollMessageCard.jsx";
import SkillPingCard from "../../../src/components/chat/SkillPingCard.jsx";
import CombatModals from "../../../src/components/combat/CombatModals.jsx";
import DamageRollModal from "../../../src/components/combat/DamageRollModal.jsx";
import SavingThrowModal from "../../../src/components/combat/SavingThrowModal.jsx";
import { usePendingSagaRecovery } from "../../../src/hooks/usePendingSagaRecovery.js";
import { useRefereeLoop } from "../../../src/hooks/useRefereeLoop.js";
import { useAllyCostsProcessor } from "../../../src/hooks/useAllyCostsProcessor.js";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const baseAttackMsg = {
  id: "msg_atk_1",
  type: "roll",
  seq: 10,
  visibility: "public",
  visibleTo: ["ALL"],
  sender: {
    uid: "p1",
    characterId: "char_p1",
    displayName: "Rookie",
    image: { mediaId: null, url: null }
  },
  status: "committed",
  content: "",
  roll: {
    kind: "attack",
    title: "Bola de Neve",
    icon: "snowball",
    color: "#38bdf8",
    rolls: [{ label: "Acerto", total: 18, isCrit: false, isFumble: false }],
    costs: [{ kind: "resource", characterId: "char_p1", resource: "mp", amount: 2 }],
    targets: [{ tokenId: "tok_npc", sceneId: "sc_1", characterId: "char_npc", label: "Herbert" }],
    hitEvaluation: {
      status: "done",
      results: [{ tokenId: "tok_npc", hit: true, crit: false, fumble: false }]
    },
    savingThrowRequest: null,
    respondsTo: null,
    secondary: {
      formula: "2d6 + 3",
      label: "Dano",
      effectType: "damage",
      deferred: true,
      rolled: false
    },
    allyCostOps: [],
    appliedEffects: {}
  }
};

describe("Fase 9 UI — Chat, RollMessageCard, SkillPingCard e CombatModals", () => {
  it("ChatSidebarPanel renderiza mensagens v2 type='roll' como RollMessageCard com botão Rolar dano e custo", () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    const onOpenDamageModal = vi.fn();
    render(
      <ChatSidebarPanel
        pageMessages={[baseAttackMsg]}
        liveMessages={[baseAttackMsg]}
        campaignId="camp_1"
        activeCharacter={{ id: "char_p1", name: "Rookie", ownerId: "p1" }}
        characters={[{ id: "char_p1", name: "Rookie", ownerId: "p1" }]}
        allCharacters={[{ id: "char_p1", name: "Rookie", ownerId: "p1" }]}
        canEditCharacter={() => true}
        rollVisibility="public"
        onChangeRollVisibility={() => {}}
        onSendText={() => {}}
        onExecuteRoll={() => {}}
        onOpenDamageModal={onOpenDamageModal}
        onOpenSavingThrowModal={() => {}}
        onApplyEffect={() => {}}
        onDeleteMessage={() => {}}
        isGM={false}
      />
    );

    expect(screen.getByText("Bola de Neve")).toBeTruthy();
    expect(screen.getByText("ACERTOU")).toBeTruthy();
    expect(screen.getByText("-2 MP")).toBeTruthy();
    expect(screen.queryByText(/DEF\s+\d+/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Rolar dano" }));
    expect(onOpenDamageModal).toHaveBeenCalledTimes(1);
  });

  it("RollMessageCard exibe SEM AVALIAÇÃO sem alvos (ignora targetedToken) e AGUARDANDO AVALIAÇÃO em pending", () => {
    const noTargetMsg = {
      ...baseAttackMsg,
      id: "msg_no_target",
      roll: {
        ...baseAttackMsg.roll,
        targets: [],
        hitEvaluation: { status: "none", results: [] }
      }
    };
    const { rerender } = render(
      <RollMessageCard
        msg={noTargetMsg}
        targetedToken={{ id: "tok_live", label: "Alvo Atual", defense: 10 }}
        allCharacters={[]}
        characters={[]}
        user={{ uid: "p1" }}
        isGM={false}
        isSecret={false}
        messages={[noTargetMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.getByText("SEM AVALIAÇÃO")).toBeTruthy();
    expect(screen.queryByText(/Alvo Atual/)).toBeNull();

    const pendingMsg = {
      ...baseAttackMsg,
      id: "msg_pending",
      roll: {
        ...baseAttackMsg.roll,
        hitEvaluation: { status: "pending", results: [] }
      }
    };
    rerender(
      <RollMessageCard
        msg={pendingMsg}
        targetedToken={null}
        allCharacters={[]}
        characters={[]}
        user={{ uid: "p1" }}
        isGM={false}
        isSecret={false}
        messages={[pendingMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.getByText("AGUARDANDO AVALIAÇÃO")).toBeTruthy();
  });

  it("RollMessageCard mostra botão manual de resistência só ao responsável ou Mestre e deriva resultado via respondsTo", () => {
    const saveReqMsg = {
      ...baseAttackMsg,
      id: "msg_req_1",
      roll: {
        ...baseAttackMsg.roll,
        savingThrowRequest: {
          id: "save_1",
          targetCharacterId: "char_p2",
          targetTokenId: "tok_p2",
          targetSceneId: "sc_1",
          dc: 14,
          attributeKey: "vigor",
          effectDescription: "Congela",
          sourceName: "Raio"
        }
      }
    };
    const pc2 = { id: "char_p2", name: "Defensor", type: "pc", ownerId: "p2", editableBy: ["p2"] };

    // Terceiro (p3) não vê botão clicável de Resistência
    const { rerender } = render(
      <RollMessageCard
        msg={saveReqMsg}
        targetedToken={null}
        allCharacters={[pc2]}
        characters={[pc2]}
        user={{ uid: "p3" }}
        isGM={false}
        isSecret={false}
        messages={[saveReqMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.queryByRole("button", { name: /Resistência/i })).toBeNull();
    expect(screen.getByText("AGUARDANDO")).toBeTruthy();

    // Dono (p2) vê o botão ROLAR
    rerender(
      <RollMessageCard
        msg={saveReqMsg}
        targetedToken={null}
        allCharacters={[pc2]}
        characters={[pc2]}
        user={{ uid: "p2" }}
        isGM={false}
        isSecret={false}
        messages={[saveReqMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.getByRole("button", { name: /Resistência.*ROLAR/i })).toBeTruthy();

    // Mestre também vê o botão ROLAR
    rerender(
      <RollMessageCard
        msg={saveReqMsg}
        targetedToken={null}
        allCharacters={[pc2]}
        characters={[pc2]}
        user={{ uid: "gm1" }}
        isGM={true}
        isSecret={false}
        messages={[saveReqMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.getByRole("button", { name: /Resistência.*ROLAR/i })).toBeTruthy();

    // Resposta v2 sem savingThrowOutcome legado deriva CD 14 • SUCESSO a partir do pedido
    const responseMsg = {
      id: "save_save_1",
      type: "roll",
      seq: 11,
      visibility: "public",
      visibleTo: ["ALL"],
      sender: { uid: "p2", characterId: "char_p2", displayName: "Defensor", image: { mediaId: null, url: null } },
      status: "committed",
      content: "",
      roll: {
        kind: "saving_throw",
        title: "Resistência (Vigor)",
        icon: "shield",
        color: "#7e22ce",
        rolls: [{ label: "Vigor (CD 14)", total: 16, isCrit: false, isFumble: false }],
        costs: [],
        targets: [],
        hitEvaluation: { status: "none", results: [] },
        savingThrowRequest: null,
        respondsTo: { messageId: "msg_req_1", saveId: "save_1" },
        secondary: null,
        allyCostOps: [],
        appliedEffects: {}
      }
    };
    rerender(
      <RollMessageCard
        msg={responseMsg}
        targetedToken={null}
        allCharacters={[pc2]}
        characters={[pc2]}
        user={{ uid: "p2" }}
        isGM={false}
        isSecret={false}
        messages={[saveReqMsg, responseMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.getByText("CD 14 • SUCESSO")).toBeTruthy();
  });

  it("SkillPingCard repassa trigger e bloqueia rolagem para quem não edita a ficha de origem", () => {
    const onExecuteRoll = vi.fn();
    const pingMsg = {
      id: "msg_ping_1",
      type: "skill_ping",
      visibility: "public",
      sender: { uid: "p1", characterId: "char_p1", displayName: "Rookie", image: { mediaId: null, url: null } },
      skillPing: {
        name: "Contra-Ataque",
        elementColor: "#f59e0b",
        hitFormula: "1d20 + @forca",
        effectFormula: "1d8",
        trigger: "reaction"
      }
    };
    const char1 = { id: "char_p1", name: "Rookie", ownerId: "p1" };

    const { rerender } = render(
      <SkillPingCard
        msg={pingMsg}
        campaignId="camp_1"
        allCharacters={[char1]}
        canEditCharacter={() => false}
        onExecuteRoll={onExecuteRoll}
      />
    );
    const btn = screen.getByRole("button", { name: /Rolar/i });
    expect(btn.disabled).toBe(true);

    rerender(
      <SkillPingCard
        msg={pingMsg}
        campaignId="camp_1"
        allCharacters={[char1]}
        canEditCharacter={() => true}
        onExecuteRoll={onExecuteRoll}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /Rolar/i }));
    expect(onExecuteRoll).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: "reaction",
        primaryFormula: "1d20 + @forca"
      })
    );
  });

  it("CombatModals exibe erro explícito sem fallback para activeCharacter e chama onDismissSavingThrow", async () => {
    const onDismissSavingThrow = vi.fn();
    const setActiveSavingThrowReq = vi.fn();
    render(
      <CombatModals
        damageModalMsg={baseAttackMsg}
        setDamageModalMsg={() => {}}
        activeSavingThrowReq={{ id: "save_missing", targetCharacterId: "char_missing", dc: 12 }}
        setActiveSavingThrowReq={setActiveSavingThrowReq}
        onDismissSavingThrow={onDismissSavingThrow}
        allCharacters={[]}
        handleExecuteDamageRoll={() => {}}
        handleExecuteSavingThrow={() => {}}
      />
    );
    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts[0].textContent).toContain("ficha que originou");
    expect(alerts[1].textContent).toContain("ficha responsável");

    const closeButtons = screen.getAllByRole("button", { name: "Fechar" });
    fireEvent.click(closeButtons[1]);
    expect(onDismissSavingThrow).toHaveBeenCalledWith("save_missing");
    expect(setActiveSavingThrowReq).toHaveBeenCalledWith(null);
  });

  it("DamageRollModal lê secondary.formula v2, compõe fórmula e suporta assistência de aliado", async () => {
    const onExecuteDamageRoll = vi.fn(async () => {});
    const attacker = {
      id: "char_p1",
      name: "Rookie",
      type: "pc",
      abilities: {
        ab_1: { id: "ab_1", name: "Fúria", trigger: "on_hit", effectFormula: "1d4", cost: { resource: "mp", amount: 2 } }
      },
      inventory: {}
    };
    const ally = {
      id: "char_p2",
      name: "Jet Pack Guy",
      type: "pc",
      abilities: {
        ab_ally: { id: "ab_ally", name: "Inspiração", trigger: "on_hit", effectFormula: "1d6", cost: { resource: "mp", amount: 3 } }
      },
      inventory: {}
    };

    render(
      <DamageRollModal
        open={true}
        onClose={() => {}}
        attackMessage={baseAttackMsg}
        character={attacker}
        allCharacters={[attacker, ally]}
        onExecuteDamageRoll={onExecuteDamageRoll}
      />
    );

    expect(screen.getByText("2d6 + 3")).toBeTruthy();
    expect(screen.getByText("4d6 + 3")).toBeTruthy();

    const selects = screen.getAllByRole("combobox");
    fireEvent.change(selects[1], { target: { value: "ally_char_p2_ab_ab_ally" } });
    expect(screen.getByText("2d6 + 3 + 1d6")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Dano Normal/i }));
    await waitFor(() => expect(onExecuteDamageRoll).toHaveBeenCalledTimes(1));
    expect(onExecuteDamageRoll).toHaveBeenCalledWith(
      expect.objectContaining({
        baseFormula: "2d6 + 3",
        selectedAllyAssists: [
          expect.objectContaining({ allyCharacterId: "char_p2", id: "ab_ally" })
        ]
      })
    );
  });

  it("DamageRollModal preserva critFormula explícita em roll.secondary e só dobra baseFormula quando ausente/vazia (FUN-07)", async () => {
    const attacker = { id: "char_p1", name: "Rookie", type: "pc", abilities: {}, inventory: {} };
    const onExecuteDamageRoll = vi.fn(async () => {});

    // 1. secondary.critFormula explícita tem precedência sobre doubleDiceInFormula
    const msgWithExplicitCrit = {
      ...baseAttackMsg,
      roll: {
        ...baseAttackMsg.roll,
        secondary: {
          ...baseAttackMsg.roll.secondary,
          formula: "1d8 + 4",
          critFormula: "3d8 + 4"
        }
      }
    };

    const { rerender } = render(
      <DamageRollModal
        open={true}
        onClose={() => {}}
        attackMessage={msgWithExplicitCrit}
        character={attacker}
        allCharacters={[attacker]}
        onExecuteDamageRoll={onExecuteDamageRoll}
      />
    );

    expect(screen.getByText("1d8 + 4")).toBeTruthy();
    expect(screen.getByText("3d8 + 4")).toBeTruthy();
    expect(screen.queryByText("2d8 + 4")).toBeNull();
    expect(screen.getByRole("button", { name: /Dano Crítico/i }).textContent).not.toContain("(2x)");

    fireEvent.click(screen.getByRole("button", { name: /Dano Crítico/i }));
    await waitFor(() => expect(onExecuteDamageRoll).toHaveBeenCalledTimes(1));
    expect(onExecuteDamageRoll).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isCrit: true,
        baseFormula: "1d8 + 4",
        critFormula: "3d8 + 4"
      })
    );

    // 2. secondary.formulaOriginal é usada quando secondary.formula está vazia/espaços
    const msgWithFormulaOriginal = {
      ...baseAttackMsg,
      roll: {
        ...baseAttackMsg.roll,
        secondary: {
          ...baseAttackMsg.roll.secondary,
          formula: "   ",
          formulaOriginal: "2d6 + 3",
          critFormula: "3d6 + 6"
        }
      }
    };

    rerender(
      <DamageRollModal
        open={true}
        onClose={() => {}}
        attackMessage={msgWithFormulaOriginal}
        character={attacker}
        allCharacters={[attacker]}
        onExecuteDamageRoll={onExecuteDamageRoll}
      />
    );

    expect(screen.getByText("2d6 + 3")).toBeTruthy();
    expect(screen.getByText("3d6 + 6")).toBeTruthy();
    expect(screen.queryByText("4d6 + 3")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Dano Crítico/i }));
    await waitFor(() => expect(onExecuteDamageRoll).toHaveBeenCalledTimes(2));
    expect(onExecuteDamageRoll).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isCrit: true,
        baseFormula: "2d6 + 3",
        critFormula: "3d6 + 6"
      })
    );

    // 3. fallback para doubleDiceInFormula(baseFormula) quando critFormula é só espaços ou ausente
    const msgWithWhitespaceCrit = {
      ...baseAttackMsg,
      roll: {
        ...baseAttackMsg.roll,
        secondary: {
          ...baseAttackMsg.roll.secondary,
          formula: "1d10 + 2",
          critFormula: "   "
        }
      }
    };

    rerender(
      <DamageRollModal
        open={true}
        onClose={() => {}}
        attackMessage={msgWithWhitespaceCrit}
        character={attacker}
        allCharacters={[attacker]}
        onExecuteDamageRoll={onExecuteDamageRoll}
      />
    );

    expect(screen.getByText("2d10 + 2")).toBeTruthy();
    expect(screen.queryByText("false")).toBeNull();
    expect(screen.getByRole("button", { name: /Dano Crítico/i }).textContent).toContain("(2x)");
    fireEvent.click(screen.getByRole("button", { name: /Dano Crítico/i }));
    await waitFor(() => expect(onExecuteDamageRoll).toHaveBeenCalledTimes(3));
    expect(onExecuteDamageRoll).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isCrit: true,
        baseFormula: "1d10 + 2",
        critFormula: "2d10 + 2"
      })
    );

    // 4. mensagem v2 direta preserva secondary.critFormula e compõe dano extra
    const v2WithCrit = {
      ...baseAttackMsg,
      roll: {
        ...baseAttackMsg.roll,
        secondary: {
          ...baseAttackMsg.roll.secondary,
          formula: "1d8 + 2",
          critFormula: "3d8 + 2"
        }
      }
    };

    rerender(
      <DamageRollModal
        open={true}
        onClose={() => {}}
        attackMessage={v2WithCrit}
        character={attacker}
        allCharacters={[attacker]}
        onExecuteDamageRoll={onExecuteDamageRoll}
      />
    );

    fireEvent.change(screen.getByPlaceholderText("Ex: 1d6 + 2"), {
      target: { value: "1d4" }
    });
    expect(screen.getByText("1d8 + 2 + 1d4")).toBeTruthy();
    expect(screen.getByText("3d8 + 2 + 2d4")).toBeTruthy();

    // 5. critFormula não-string (ex.: false) cai para doubleDiceInFormula(baseFormula)
    const nonStringCritMsg = {
      ...baseAttackMsg,
      roll: {
        ...baseAttackMsg.roll,
        secondary: {
          ...baseAttackMsg.roll.secondary,
          formula: "1d12 + 1",
          critFormula: false
        }
      }
    };

    rerender(
      <DamageRollModal
        open={true}
        onClose={() => {}}
        attackMessage={nonStringCritMsg}
        character={attacker}
        allCharacters={[attacker]}
        onExecuteDamageRoll={onExecuteDamageRoll}
      />
    );

    fireEvent.change(screen.getByPlaceholderText("Ex: 1d6 + 2"), {
      target: { value: "" }
    });
    expect(screen.getByText("1d12 + 1")).toBeTruthy();
    expect(screen.getByText("2d12 + 1")).toBeTruthy();
  });

  it("SavingThrowModal usa engine único e preserva assistência com d20 (FUN-07)", async () => {
    const onExecuteSavingThrow = vi.fn(async () => {});
    const defender = {
      id: "char_p2",
      name: "Defensor",
      type: "pc",
      abilities: {
        ab_d20: { id: "ab_d20", name: "Sorte Extrema", effectFormula: "1d20", cost: { resource: "mp", amount: 1 } }
      },
      inventory: {},
      skills: {}
    };

    render(
      <SavingThrowModal
        open={true}
        onClose={() => {}}
        savingThrowRequest={{
          id: "save_d20",
          dc: 0,
          attributeKey: "vigor",
          sourceName: "Raio"
        }}
        defenderCharacter={defender}
        onExecuteSavingThrow={onExecuteSavingThrow}
      />
    );

    // Preserva CD 0 sem cair para 10
    expect(screen.getByText("CD 0")).toBeTruthy();

    const selects = screen.getAllByRole("combobox");
    fireEvent.change(selects[1], { target: { value: "ab_ab_d20" } });

    const rollBtn = screen.getByRole("button", { name: /Rolar Vigor/i });
    expect(rollBtn.textContent).toContain("1d20");
    fireEvent.click(rollBtn);
    await waitFor(() => expect(onExecuteSavingThrow).toHaveBeenCalledTimes(1));
    expect(onExecuteSavingThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        formula: "1d20 + @vigor + (1d20)"
      })
    );
  });

  it("useRefereeLoop mantém assinatura estável ao atualizar tokens e só roda para Mestre na janela principal", () => {
    const unsubscribe = vi.fn();
    refereeMocks.subscribePendingHitEvaluations.mockReturnValue(unsubscribe);

    function Harness({ isRealGM, isMainWindow, tokens }) {
      useRefereeLoop({
        campaignId: "camp_1",
        isRealGM,
        isMainWindow,
        tokens,
        tokenSecretsById: {},
        characters: []
      });
      return null;
    }

    const { rerender, unmount } = render(
      <Harness isRealGM={false} isMainWindow={true} tokens={[]} />
    );
    expect(refereeMocks.subscribePendingHitEvaluations).not.toHaveBeenCalled();

    rerender(<Harness isRealGM={true} isMainWindow={false} tokens={[]} />);
    expect(refereeMocks.subscribePendingHitEvaluations).not.toHaveBeenCalled();

    rerender(<Harness isRealGM={true} isMainWindow={true} tokens={[{ id: "t1" }]} />);
    expect(refereeMocks.subscribePendingHitEvaluations).toHaveBeenCalledTimes(1);

    // Atualizar array de tokens NÃO reassina o listener Firestore
    rerender(<Harness isRealGM={true} isMainWindow={true} tokens={[{ id: "t1" }, { id: "t2" }]} />);
    expect(refereeMocks.subscribePendingHitEvaluations).toHaveBeenCalledTimes(1);

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("useAllyCostsProcessor mantém assinatura estável mesmo com callback inline novo", () => {
    const unsubscribe = vi.fn();
    allyMocks.subscribePendingAllyCosts.mockReturnValue(unsubscribe);

    function Harness({ tick }) {
      useAllyCostsProcessor({
        campaignId: "camp_1",
        uid: "p2",
        isGM: false,
        editableCharacterIds: ["char_p2"],
        enabled: true,
        onApplied: () => tick
      });
      return null;
    }

    const { rerender, unmount } = render(<Harness tick={1} />);
    expect(allyMocks.subscribePendingAllyCosts).toHaveBeenCalledTimes(1);

    rerender(<Harness tick={2} />);
    expect(allyMocks.subscribePendingAllyCosts).toHaveBeenCalledTimes(1);

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("RollMessageCard exibe rótulos no menu Aplicar Efeito e permite aplicar em alvos distintos (multi-alvo)", async () => {
    const onApplyEffect = vi.fn(async () => {});
    const multiTargetDamageMsg = {
      ...baseAttackMsg,
      id: "msg_dmg_multi",
      roll: {
        ...baseAttackMsg.roll,
        kind: "damage",
        title: "Explosão — Dano",
        rolls: [{ label: "Dano", total: 12, isCrit: false, isFumble: false }],
        targets: [
          { tokenId: "tok_1", sceneId: "sc_1", characterId: "char_p2", label: "Defensor 1" },
          { tokenId: "tok_2", sceneId: "sc_1", characterId: "char_npc", label: "Goblin 2" }
        ],
        hitEvaluation: { status: "none", results: [] },
        secondary: null
      }
    };

    render(
      <RollMessageCard
        msg={multiTargetDamageMsg}
        targetedToken={null}
        allCharacters={[]}
        characters={[]}
        user={{ uid: "gm1" }}
        isGM={true}
        messages={[multiTargetDamageMsg]}
        onApplyEffect={onApplyEffect}
        campaignId="camp_1"
      />
    );

    fireEvent.click(screen.getByTitle("Aplicar Efeito"));

    const effectTypeSelect = screen.getByLabelText("Tipo de efeito");
    expect(effectTypeSelect.textContent).toContain("Dano (PV)");
    expect(effectTypeSelect.textContent).toContain("Cura (PV)");

    const targetSelect = screen.getByLabelText("Alvo do efeito");
    fireEvent.change(targetSelect, { target: { value: "tok_2" } });

    fireEvent.click(screen.getByRole("button", { name: /Completo \(12\)/i }));
    await waitFor(() => expect(onApplyEffect).toHaveBeenCalledTimes(1));
    expect(onApplyEffect).toHaveBeenCalledWith(
      expect.objectContaining({
        targetTokenId: "tok_2",
        scaleMode: "full",
        baseValue: 12
      })
    );
  });

  it("CombatModals permite resistência de token livre sem ficha e SavingThrowModal não fecha em falha", async () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    const failingSave = vi.fn(async () => false);

    render(
      <CombatModals
        damageModalMsg={null}
        setDamageModalMsg={() => {}}
        activeSavingThrowReq={{
          id: "save_free_tok",
          targetCharacterId: null,
          targetTokenId: "tok_free_1",
          targetName: "Armadilha",
          dc: 13,
          attributeKey: "reflexos",
          sourceName: "Explosão"
        }}
        setActiveSavingThrowReq={onClose}
        onDismissSavingThrow={onDismiss}
        allCharacters={[]}
        handleExecuteDamageRoll={() => {}}
        handleExecuteSavingThrow={failingSave}
      />
    );

    // Token livre sem targetCharacterId abre SavingThrowModal normalmente (sem alerta de ficha ausente)
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("TESTE DE RESISTÊNCIA")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Rolar Reflexos/i }));
    await waitFor(() => expect(failingSave).toHaveBeenCalledTimes(1));
    // Submissão retornando false NÃO fecha nem descarta a resistência
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("CMB-1: EffectApplyMenu trava duplo clique durante submit e reutiliza o mesmo opId em retry após falha", async () => {
    let releaseFirst;
    const onApplyEffect = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = () => resolve(null);
          })
      )
      .mockResolvedValueOnce({ opId: "op_fixed_1" });
    const onClose = vi.fn();

    render(
      <EffectApplyMenu
        msg={baseAttackMsg}
        baseEffectVal={10}
        targetEntries={[
          { tokenId: "tok_npc", sceneId: "sc_1", characterId: "char_npc", label: "Herbert" }
        ]}
        onApplyEffect={onApplyEffect}
        onClose={onClose}
        createOpId={() => "op_fixed_1"}
      />
    );

    const fullBtn = screen.getByRole("button", { name: /Completo \(10\)/i });
    fireEvent.click(fullBtn);
    expect(fullBtn.disabled).toBe(true);
    fireEvent.click(fullBtn);
    expect(onApplyEffect).toHaveBeenCalledTimes(1);

    await waitFor(async () => {
      releaseFirst();
      await Promise.resolve();
    });
    await waitFor(() => expect(fullBtn.disabled).toBe(false));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(fullBtn);
    await waitFor(() => expect(onApplyEffect).toHaveBeenCalledTimes(2));
    expect(onApplyEffect.mock.calls[0][0].opId).toBe("op_fixed_1");
    expect(onApplyEffect.mock.calls[1][0].opId).toBe("op_fixed_1");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("FUN-3: DamageRollModal lê roll.rolls[0].isCrit para sugerir Crítico", () => {
    const attacker = { id: "char_p1", name: "Rookie", type: "pc", abilities: {}, inventory: {} };
    const critAttackMsg = {
      ...baseAttackMsg,
      roll: {
        ...baseAttackMsg.roll,
        rolls: [{ label: "Acerto", total: 25, isCrit: true, isFumble: false }]
      }
    };
    render(
      <DamageRollModal
        open={true}
        onClose={() => {}}
        attackMessage={critAttackMsg}
        character={attacker}
        allCharacters={[attacker]}
        onExecuteDamageRoll={() => {}}
      />
    );
    expect(screen.getByText("CRÍTICO!")).toBeTruthy();
  });

  it("FUN-4 (Opção A): RollMessageCard restringe ROLAR de NPC/token livre apenas ao Mestre", () => {
    const npcChar = { id: "char_npc", type: "npc", name: "Goblin", ownerId: "gm1", editableBy: ["p2"] };
    const npcSaveMsg = {
      id: "msg_npc_save",
      type: "roll",
      seq: 12,
      visibility: "public",
      visibleTo: ["ALL"],
      sender: { uid: "p1", characterId: "char_p1", displayName: "Rookie", image: { mediaId: null, url: null } },
      status: "committed",
      content: "",
      roll: {
        kind: "attack",
        title: "Feitiço",
        icon: "snowflake",
        color: "#38bdf8",
        rolls: [{ label: "Acerto", total: 15, isCrit: false, isFumble: false }],
        costs: [],
        targets: [],
        hitEvaluation: { status: "none", results: [] },
        savingThrowRequest: {
          id: "save_npc_1",
          targetCharacterId: "char_npc",
          targetTokenId: "tok_npc",
          targetSceneId: "sc_1",
          dc: 14,
          attributeKey: "vigor",
          effectDescription: "",
          sourceName: "Feitiço"
        },
        respondsTo: null,
        secondary: null,
        allyCostOps: [],
        appliedEffects: {}
      }
    };

    const { rerender } = render(
      <RollMessageCard
        msg={npcSaveMsg}
        targetedToken={null}
        allCharacters={[npcChar]}
        characters={[]}
        user={{ uid: "p2" }}
        isGM={false}
        isSecret={false}
        messages={[npcSaveMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.queryByRole("button", { name: /Resistência/i })).toBeNull();
    expect(screen.getByText("AGUARDANDO")).toBeTruthy();

    rerender(
      <RollMessageCard
        msg={npcSaveMsg}
        targetedToken={null}
        allCharacters={[npcChar]}
        characters={[]}
        user={{ uid: "gm1" }}
        isGM={true}
        isSecret={false}
        messages={[npcSaveMsg]}
        campaignId="camp_1"
      />
    );
    expect(screen.getByRole("button", { name: /Resistência.*ROLAR/i })).toBeTruthy();
  });

  it("CMB-3: usePendingSagaRecovery reexecuta no evento online e notifica falhas via notifyError", async () => {
    const permErr = new Error("Ficha removida");
    sagaMocks.recoverActorPendingSagas
      .mockResolvedValueOnce({ recovered: [], failed: [] })
      .mockResolvedValueOnce({
        recovered: [],
        failed: [{ messageId: "m_fail", opId: "op_f", error: permErr, markedFailed: true }]
      });

    function SagaHarness({ ready }) {
      usePendingSagaRecovery({
        campaignId: "camp_1",
        uid: "p1",
        ready,
        activeSceneId: "sc_1",
        allCharacters: [{ id: "char_p1" }],
        liveTokens: [{ id: "tok_1" }]
      });
      return null;
    }

    render(<SagaHarness ready={true} />);
    await waitFor(() =>
      expect(sagaMocks.recoverActorPendingSagas).toHaveBeenCalledTimes(1)
    );

    fireEvent(window, new Event("online"));
    await waitFor(() =>
      expect(sagaMocks.recoverActorPendingSagas).toHaveBeenCalledTimes(2)
    );
    await waitFor(() =>
      expect(sagaMocks.notifyError).toHaveBeenCalledWith(
        permErr,
        "Não foi possível concluir uma rolagem pendente."
      )
    );
  });

  it("CMB-8: useRefereeLoop repassa activeSceneId, tokensLoaded e charactersLoaded ao evaluatePendingMessage", async () => {
    let onDataCb = null;
    refereeMocks.subscribePendingHitEvaluations.mockImplementation(({ onData }) => {
      onDataCb = onData;
      return () => {};
    });
    refereeMocks.evaluatePendingMessage.mockResolvedValue({ updated: true });

    function RefereeHarness() {
      useRefereeLoop({
        campaignId: "camp_1",
        isRealGM: true,
        isMainWindow: true,
        tokens: [{ id: "tok_1", sceneId: "sc_1" }],
        tokenSecretsById: {},
        characters: [],
        activeSceneId: "sc_1",
        tokensLoaded: true,
        charactersLoaded: true
      });
      return null;
    }

    render(<RefereeHarness />);
    await waitFor(() => expect(typeof onDataCb).toBe("function"));

    onDataCb([{ id: "msg_pend_1", roll: { targets: [] } }]);
    await waitFor(() =>
      expect(refereeMocks.evaluatePendingMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          activeSceneId: "sc_1",
          tokensLoaded: true,
          charactersLoaded: true
        })
      )
    );
  });
});
