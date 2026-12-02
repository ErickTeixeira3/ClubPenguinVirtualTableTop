// @vitest-environment jsdom
// Caracterização: Modo de Turno com comportamento congelado (Decisão U1).
// Cobre o estado puro (src/engines/turn), a persistência em state/turn (turnService)
// e a integração real entre TurnPolicyProvider/createFrozenTurnPolicy, CombatActionsProvider e useTokenDrag.
// Defeitos congelados de propósito: consumo só pelo cliente do Mestre real e `actionsMax: 0` virando 1.
import { act, cleanup, renderHook } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MOVEMENT_BUDGET_METERS, ROLL_KINDS } from "../../src/domain/constants.js";
import { DEFAULT_COMBAT_STATE } from "../../src/domain/defaults.js";
import {
  advanceTurnInState,
  consumeActionInState,
  consumeMovementInState,
  createCombatantEntry,
  createFrozenTurnPolicy,
  evaluateActorAct,
  evaluateActorMove,
  findCombatantByActor,
  getActiveCombatant,
  isActorTurn,
  normalizeCombatState,
  normalizeCombatant,
  regressTurnInState,
  sortTurnOrder
} from "../../src/engines/turn/index.js";

const firestoreWrites = vi.hoisted(() => []);
const authState = vi.hoisted(() => ({ uid: "gm1" }));
const campaignState = vi.hoisted(() => ({ isRealGM: true, viewAsPlayer: false }));

vi.mock("../../src/infra/firebase.js", () => ({ db: {}, rtdb: {} }));
vi.mock("firebase/firestore", () => ({
  doc: (_db, ...parts) => ({ path: parts.join("/") }),
  onSnapshot: () => () => {},
  serverTimestamp: () => "__SERVER_TIMESTAMP__",
  setDoc: async (ref, payload) => {
    firestoreWrites.push({ path: ref.path, payload });
  },
  updateDoc: async (ref, payload) => {
    firestoreWrites.push({ path: ref.path, payload });
  }
}));
vi.mock("firebase/database", () => ({ ref: () => ({}), set: async () => {}, update: async () => {} }));
vi.mock("../../src/contexts/AuthContext.js", () => ({
  useAuth: () => ({ user: { uid: authState.uid, displayName: "Tester" } })
}));
vi.mock("../../src/contexts/CampaignContext.js", () => ({
  useCampaign: () => ({
    campaignId: "camp1",
    campaign: { id: "camp1", gmId: "gm1" },
    isRealGM: campaignState.isRealGM,
    isGM: campaignState.isRealGM && !campaignState.viewAsPlayer
  })
}));
vi.mock("../../src/contexts/MembersContext.js", () => ({
  useMembers: () => ({ myMember: null, membersByUid: {} })
}));
vi.mock("../../src/contexts/TargetSelectionContext.js", () => ({
  useTargetSelection: () => ({ targetedTokens: [] })
}));

const turnService = await import("../../src/services/turnService.js");
const TurnPolicyProvider = (await import("../../src/contexts/TurnPolicyProvider.jsx")).default;
const CombatActionsProvider = (await import("../../src/contexts/CombatActionsProvider.jsx")).default;
const { useCombatActions } = await import("../../src/contexts/CombatActionsContext.js");
const { useTokenDrag } = await import("../../src/components/canvas/useTokenDrag.js");

const combatant = (id, extra = {}) => ({ combatantId: id, tokenId: id, characterId: `c_${id}`, name: id, ...extra });
const activeState = (extra = {}) =>
  normalizeCombatState({
    active: true,
    round: 1,
    activeTurnIndex: 0,
    turnOrder: [combatant("a"), combatant("b"), combatant("c")],
    ...extra
  });

beforeEach(() => {
  firestoreWrites.length = 0;
  authState.uid = "gm1";
  campaignState.isRealGM = true;
  campaignState.viewAsPlayer = false;
});

afterEach(() => {
  cleanup();
});

describe("estado: normalização e padrões", () => {
  it("estado vazio é inativo, rodada 1, travas ligadas", () => {
    expect(normalizeCombatState(null)).toEqual(DEFAULT_COMBAT_STATE);
    expect(normalizeCombatState({ lockMovementOutsideTurn: false, round: 0 })).toMatchObject({
      round: 1,
      lockMovementOutsideTurn: false,
      lockActionsOutsideTurn: true
    });
  });

  it("combatente recebe orçamentos padrão; actionsMax 0 vira 1 (defeito congelado)", () => {
    expect(normalizeCombatant({ tokenId: "t1" }, 0)).toEqual({
      combatantId: "t1",
      tokenId: "t1",
      characterId: null,
      ownerId: null,
      name: "Combatente",
      initiative: 0,
      movementBudgetMeters: DEFAULT_MOVEMENT_BUDGET_METERS,
      movementUsedMeters: 0,
      actionsMax: 1,
      actionsRemaining: 1,
      reactionsMax: 1,
      reactionsRemaining: 1
    });
    expect(normalizeCombatant({ actionsMax: 0 }).actionsMax).toBe(1);
    expect(normalizeCombatant({}, 4).combatantId).toBe("comb_4");
  });

  it("limita o índice ativo à ordem existente", () => {
    expect(normalizeCombatState({ turnOrder: [combatant("a")], activeTurnIndex: 9 }).activeTurnIndex).toBe(0);
  });

  it("ordena por iniciativa decrescente e desempata pelo nome", () => {
    const order = sortTurnOrder([
      combatant("Bruno", { initiative: 10 }),
      combatant("Ana", { initiative: 10 }),
      combatant("Caio", { initiative: 15 })
    ]);
    expect(order.map((c) => c.name)).toEqual(["Caio", "Ana", "Bruno"]);
  });

  it("createCombatantEntry usa o token e a ficha vinculada", () => {
    const entry = createCombatantEntry({
      token: { id: "tok1", characterId: "char1", ownerId: "u1", name: "Pinguim" },
      character: { id: "char1", movementBudgetMeters: 12 },
      initiative: "7"
    });
    expect(entry).toMatchObject({
      combatantId: "tok1",
      tokenId: "tok1",
      characterId: "char1",
      ownerId: "u1",
      name: "Pinguim",
      initiative: 7,
      movementBudgetMeters: 12,
      actionsRemaining: 1,
      reactionsRemaining: 1
    });
  });
});

describe("estado: identificação do ator e da vez", () => {
  it("encontra o combatente por id do combatente, do token ou da ficha, e por objetos de token/ficha", () => {
    const state = activeState();
    expect(findCombatantByActor(state, "b").name).toBe("b");
    expect(findCombatantByActor(state, "c_b").name).toBe("b");
    expect(findCombatantByActor(state, { id: "b", sceneId: "s1" }).name).toBe("b");
    expect(findCombatantByActor(state, { id: "c_c", attributes: [] }).name).toBe("c");
    expect(findCombatantByActor(state, "zzz")).toBeNull();
  });

  it("só é a vez do combatente ativo; com o turno inativo, é a vez de todos", () => {
    const state = activeState({ activeTurnIndex: 1 });
    expect(getActiveCombatant(state).name).toBe("b");
    expect(isActorTurn(state, "b")).toBe(true);
    expect(isActorTurn(state, "a")).toBe(false);
    expect(isActorTurn({ ...state, active: false }, "a")).toBe(true);
    expect(getActiveCombatant({ ...state, active: false })).toBeNull();
  });
});

describe("estado: iniciar, avançar, regredir, encerrar", () => {
  it("startTurnCombat ordena os tokens da camada de tokens e persiste em state/turn", async () => {
    await turnService.startTurnCombat({
      campaignId: "camp1",
      tokens: [
        { id: "t1", name: "Zed", layer: "tokens" },
        { id: "t2", name: "Ana" },
        { id: "t3", name: "Mapa", layer: "map" }
      ],
      allCharacters: []
    });
    expect(firestoreWrites).toHaveLength(1);
    const { path, payload } = firestoreWrites[0];
    expect(path).toBe("campaigns/camp1/state/turn");
    expect(payload.campaignId).toBe("camp1");
    expect(payload.updatedAt).toBe("__SERVER_TIMESTAMP__");
    expect(payload).toMatchObject({
      active: true,
      round: 1,
      activeTurnIndex: 0,
      lockMovementOutsideTurn: true,
      lockActionsOutsideTurn: true
    });
    expect(payload.turnOrder.map((c) => c.name)).toEqual(["Ana", "Zed"]);
  });

  it("avançar passa a vez, renova o orçamento de quem entra e vira a rodada no fim da ordem", () => {
    const spent = activeState({
      turnOrder: [combatant("a"), combatant("b", { actionsRemaining: 0, movementUsedMeters: 6, reactionsRemaining: 0 })]
    });
    const next = advanceTurnInState(spent);
    expect(next).toMatchObject({ round: 1, activeTurnIndex: 1 });
    expect(next.turnOrder[1]).toMatchObject({ actionsRemaining: 1, movementUsedMeters: 0, reactionsRemaining: 1 });

    const wrapped = advanceTurnInState(next);
    expect(wrapped).toMatchObject({ round: 2, activeTurnIndex: 0, active: true });
    expect(advanceTurnInState(normalizeCombatState({ active: true })).turnOrder).toEqual([]);
  });

  it("regredir volta a vez sem renovar orçamentos; no início da rodada 1 não faz nada", () => {
    const start = activeState();
    expect(regressTurnInState(start)).toEqual(start);
    const second = activeState({ activeTurnIndex: 1, turnOrder: [combatant("a", { actionsRemaining: 0 }), combatant("b")] });
    expect(regressTurnInState(second)).toMatchObject({ activeTurnIndex: 0, round: 1 });
    expect(regressTurnInState(second).turnOrder[0].actionsRemaining).toBe(0);
    const round2 = activeState({ round: 2, activeTurnIndex: 0 });
    expect(regressTurnInState(round2)).toMatchObject({ activeTurnIndex: 2, round: 1 });
  });

  it("encerrar desativa, zera a rodada e esvazia a ordem, mantendo as travas", async () => {
    await turnService.stopTurnCombat("camp1", activeState({ round: 3, lockActionsOutsideTurn: false }));
    expect(firestoreWrites[0].path).toBe("campaigns/camp1/state/turn");
    expect(firestoreWrites[0].payload).toMatchObject({
      campaignId: "camp1",
      active: false,
      round: 1,
      activeTurnIndex: 0,
      lockMovementOutsideTurn: true,
      lockActionsOutsideTurn: false,
      turnOrder: []
    });
  });

  it("avançar e regredir persistem o próximo estado", async () => {
    await turnService.advanceCampaignTurn("camp1", activeState());
    await turnService.regressCampaignTurn("camp1", activeState({ activeTurnIndex: 2 }));
    expect(firestoreWrites.map((w) => w.payload.activeTurnIndex)).toEqual([1, 1]);
  });
});

describe("travas: movimento", () => {
  it("fora do turno com trava: bloqueia; sem trava: permite", () => {
    const state = activeState();
    expect(evaluateActorMove(state, "b", 3)).toMatchObject({ allowed: false, reason: "Aguarde seu turno para mover este token." });
    expect(evaluateActorMove({ ...state, lockMovementOutsideTurn: false }, "b", 3).allowed).toBe(true);
  });

  it("na vez: limita ao deslocamento restante (com tolerância de 0,05 m)", () => {
    const state = activeState({ turnOrder: [combatant("a", { movementUsedMeters: 6 })] });
    expect(evaluateActorMove(state, "a", 3.04)).toMatchObject({ allowed: true, remainingMeters: 0, nextMovementUsedMeters: 9.04 });
    expect(evaluateActorMove(state, "a", 3.1)).toMatchObject({
      allowed: false,
      reason: "Deslocamento insuficiente (3,0m restantes).",
      remainingMeters: 3
    });
  });

  it("Mestre efetivo (isGM) e turno inativo não sofrem trava", () => {
    const state = activeState();
    expect(evaluateActorMove(state, "b", 50, { isGM: true }).allowed).toBe(true);
    expect(evaluateActorMove({ ...state, active: false }, "b", 50).allowed).toBe(true);
  });

  it("token fora da ordem de iniciativa: bloqueado com trava", () => {
    const state = activeState({ turnOrder: [] });
    expect(evaluateActorMove({ ...state, active: true }, "x", 1)).toMatchObject({ allowed: false });
  });

  it("consumir movimento soma ao usado, até o orçamento; inativo ou 0 m não muda", () => {
    const state = activeState();
    expect(consumeMovementInState(state, "a", 4.5).turnOrder[0].movementUsedMeters).toBe(4.5);
    expect(consumeMovementInState(state, "a", 50).turnOrder[0].movementUsedMeters).toBe(9);
    expect(consumeMovementInState(state, "a", 0)).toEqual(state);
    const inactive = { ...state, active: false };
    expect(consumeMovementInState(inactive, "a", 3)).toEqual(normalizeCombatState(inactive));
  });
});

describe("travas: ações", () => {
  it("ação ativa fora do turno com trava: bloqueia, indicando o orçamento de ações", () => {
    expect(evaluateActorAct(activeState(), "b", "active")).toMatchObject({
      allowed: false,
      reason: "Aguarde seu turno para realizar ações ativas.",
      budgetField: "actionsRemaining"
    });
  });

  it("ação ativa na vez: permitida enquanto houver ação; sem ação, bloqueia", () => {
    expect(evaluateActorAct(activeState(), "a", "active")).toMatchObject({ allowed: true, budgetField: "actionsRemaining", remaining: 1 });
    const spent = activeState({ turnOrder: [combatant("a", { actionsRemaining: 0 })] });
    expect(evaluateActorAct(spent, "a", "active")).toMatchObject({
      allowed: false,
      reason: "Você já utilizou sua ação neste turno."
    });
  });

  it.each(["reaction", "on_save", "on_being_hit", "saving_throw"])("%s usa o orçamento de reações em qualquer vez", (kind) => {
    expect(evaluateActorAct(activeState(), "b", kind)).toMatchObject({ allowed: true, budgetField: "reactionsRemaining" });
    const spent = activeState({ turnOrder: [combatant("a"), combatant("b", { reactionsRemaining: 0 })] });
    expect(evaluateActorAct(spent, "b", kind)).toMatchObject({ allowed: false, reason: "Sem reações disponíveis nesta rodada." });
  });

  it("teste, passiva, continuação e Mestre efetivo não usam orçamento", () => {
    const state = activeState();
    expect(evaluateActorAct(state, "b", "check")).toMatchObject({ allowed: true, budgetField: null });
    expect(evaluateActorAct(state, "b", "passive")).toMatchObject({ allowed: true, budgetField: null });
    expect(evaluateActorAct(state, "b", "active", { isFollowUp: true })).toMatchObject({ allowed: true, budgetField: null });
    expect(evaluateActorAct(state, "b", "active", { isGM: true })).toMatchObject({ allowed: true, budgetField: null });
  });

  it("consumir ação desconta a ação ou a reação; teste e passiva não descontam", () => {
    const state = activeState();
    expect(consumeActionInState(state, "a", "active").turnOrder[0].actionsRemaining).toBe(0);
    expect(consumeActionInState(state, "a", "on_being_hit").turnOrder[0].reactionsRemaining).toBe(0);
    expect(consumeActionInState(state, "a", "check")).toEqual(state);
    expect(consumeActionInState(state, "a", "passive")).toEqual(state);
  });
});

describe("desconto integrado pelo cliente do Mestre real (createFrozenTurnPolicy + CombatActionsProvider + useTokenDrag)", () => {
  function mountCombatActions({
    turnState,
    isRealGM,
    viewAsPlayer,
    executeRoll = vi.fn(async () => ({ id: "msg_1" })),
    onActionBlocked = vi.fn()
  }) {
    campaignState.isRealGM = isRealGM;
    campaignState.viewAsPlayer = viewAsPlayer;
    authState.uid = isRealGM ? "gm1" : "player1";

    const policy = createFrozenTurnPolicy({
      turnState,
      isRealGM,
      viewAsPlayer,
      onConsumeAction: (actorRef, actionKind) =>
        turnService.consumeCampaignTurnAction("camp1", turnState, actorRef, actionKind),
      onConsumeMovement: (actorRef, distanceMeters) =>
        turnService.consumeCampaignTurnMovement("camp1", turnState, actorRef, distanceMeters)
    });

    const wrapper = ({ children }) =>
      React.createElement(
        TurnPolicyProvider,
        { policy },
        React.createElement(
          CombatActionsProvider,
          {
            characters: [{ id: "c_a", name: "Ator A" }, { id: "c_b", name: "Ator B" }],
            allCharacters: [{ id: "c_a", name: "Ator A" }, { id: "c_b", name: "Ator B" }],
            canEditCharacter: () => true,
            executeRoll,
            onActionBlocked
          },
          children
        )
      );

    return {
      executeRoll,
      onActionBlocked,
      ...renderHook(() => useCombatActions(), { wrapper })
    };
  }

  function mountTokenDrag({
    turnState,
    tokens,
    isRealGM,
    viewAsPlayer,
    moveToken = vi.fn(async () => {})
  }) {
    const isGM = isRealGM && !viewAsPlayer;
    const policy = createFrozenTurnPolicy({
      turnState,
      isRealGM,
      viewAsPlayer,
      onConsumeMovement: (actorRef, distanceMeters) =>
        turnService.consumeCampaignTurnMovement("camp1", turnState, actorRef, distanceMeters)
    });

    const wrapper = ({ children }) =>
      React.createElement(TurnPolicyProvider, { policy }, children);

    const hook = renderHook(
      () =>
        useTokenDrag({
          tokens,
          selectedTokenIds: tokens.map((t) => t.id),
          effectiveLayer: "tokens",
          toolMode: "move",
          isGM,
          canControlToken: () => true,
          grid: { snapToGrid: false },
          cellSizePx: 64,
          widthPx: 1920,
          heightPx: 1080,
          moveToken
        }),
      { wrapper }
    );
    return { moveToken, ...hook };
  }

  it("Mestre na Visão Player rola ação ativa no turno do ator e actionsRemaining é descontado via CombatActionsProvider", async () => {
    const { result, executeRoll } = mountCombatActions({
      turnState: activeState(),
      isRealGM: true,
      viewAsPlayer: true
    });

    let ok;
    await act(async () => {
      ok = await result.current.handleExecuteSheetRoll({
        character: { id: "c_a", name: "Ator A" },
        title: "Ataque",
        primaryFormula: "1d20",
        rollKind: ROLL_KINDS.ATTACK
      });
    });

    expect(ok).toBe(true);
    expect(executeRoll).toHaveBeenCalledTimes(1);
    expect(firestoreWrites).toHaveLength(1);
    expect(firestoreWrites[0].payload.turnOrder[0].actionsRemaining).toBe(0);
  });

  it("Mestre fora da Visão Player rola e nada é descontado", async () => {
    const { result, executeRoll } = mountCombatActions({
      turnState: activeState(),
      isRealGM: true,
      viewAsPlayer: false
    });

    let ok;
    await act(async () => {
      ok = await result.current.handleExecuteSheetRoll({
        character: { id: "c_a", name: "Ator A" },
        title: "Ataque",
        primaryFormula: "1d20",
        rollKind: ROLL_KINDS.ATTACK
      });
    });

    expect(ok).toBe(true);
    expect(executeRoll).toHaveBeenCalledTimes(1);
    expect(firestoreWrites).toHaveLength(0);
  });

  it("jogador rola na própria vez: permitido, mas o cliente dele não desconta; fora da vez bloqueia antes de rolar", async () => {
    const onTurn = mountCombatActions({
      turnState: activeState(),
      isRealGM: false,
      viewAsPlayer: false
    });
    let ok;
    await act(async () => {
      ok = await onTurn.result.current.handleExecuteSheetRoll({
        character: { id: "c_a", name: "Ator A" },
        title: "Ataque",
        primaryFormula: "1d20",
        rollKind: ROLL_KINDS.ATTACK
      });
    });
    expect(ok).toBe(true);
    expect(onTurn.executeRoll).toHaveBeenCalledTimes(1);
    expect(firestoreWrites).toHaveLength(0);

    cleanup();
    const offTurn = mountCombatActions({
      turnState: activeState(),
      isRealGM: false,
      viewAsPlayer: false
    });
    let blocked;
    await act(async () => {
      blocked = await offTurn.result.current.handleExecuteSheetRoll({
        character: { id: "c_b", name: "Ator B" },
        title: "Ataque",
        primaryFormula: "1d20",
        rollKind: ROLL_KINDS.ATTACK
      });
    });
    expect(blocked).toBe(false);
    expect(offTurn.executeRoll).not.toHaveBeenCalled();
    expect(offTurn.onActionBlocked).toHaveBeenCalledWith(
      "Aguarde seu turno para realizar ações ativas."
    );
  });

  it("continuação de rolagem não é bloqueada nem descontada", async () => {
    const { result, executeRoll } = mountCombatActions({
      turnState: activeState(),
      isRealGM: true,
      viewAsPlayer: true
    });

    let ok;
    await act(async () => {
      ok = await result.current.handleExecuteSheetRoll({
        character: { id: "c_b", name: "Ator B" },
        title: "Dano",
        primaryFormula: "1d6",
        rollKind: ROLL_KINDS.DAMAGE,
        isFollowUp: true
      });
    });

    expect(ok).toBe(true);
    expect(executeRoll).toHaveBeenCalledTimes(1);
    expect(firestoreWrites).toHaveLength(0);
  });

  it("movimento via useTokenDrag é descontado só quando o Mestre real arrasta e bloqueia fora do turno na Visão Player", async () => {
    const tokenA = { id: "a", sceneId: "s1", x: 0, y: 0, sizeInCells: 1, layer: "tokens" };
    const tokenB = { id: "b", sceneId: "s1", x: 0, y: 0, sizeInCells: 1, layer: "tokens" };

    // Jogador na própria vez: move sem gravar consumo de movimento
    const playerDrag = mountTokenDrag({
      turnState: activeState(),
      tokens: [tokenA],
      isRealGM: false,
      viewAsPlayer: false
    });
    act(() => playerDrag.result.current.startTokenDrag({ x: 0, y: 0 }, tokenA));
    act(() => playerDrag.result.current.updateTokenDrag({ x: 128, y: 0 }));
    act(() => playerDrag.result.current.finishTokenDrag(true));
    expect(playerDrag.moveToken).toHaveBeenCalledWith("a", 128, 0);
    expect(firestoreWrites).toHaveLength(0);

    cleanup();

    // Mestre real fora da Visão Player: move e desconta 3m (128px / 64px * 1.5m)
    const gmDrag = mountTokenDrag({
      turnState: activeState(),
      tokens: [tokenA],
      isRealGM: true,
      viewAsPlayer: false
    });
    act(() => gmDrag.result.current.startTokenDrag({ x: 0, y: 0 }, tokenA));
    act(() => gmDrag.result.current.updateTokenDrag({ x: 128, y: 0 }));
    act(() => gmDrag.result.current.finishTokenDrag(true));
    expect(gmDrag.moveToken).toHaveBeenCalledWith("a", 128, 0);
    expect(firestoreWrites).toHaveLength(1);
    expect(firestoreWrites[0].payload.turnOrder[0].movementUsedMeters).toBe(3);

    cleanup();
    firestoreWrites.length = 0;

    // Mestre em Visão Player tentando arrastar token fora do turno: bloqueia no início do arraste
    const blockedDrag = mountTokenDrag({
      turnState: activeState(),
      tokens: [tokenB],
      isRealGM: true,
      viewAsPlayer: true
    });
    act(() => blockedDrag.result.current.startTokenDrag({ x: 0, y: 0 }, tokenB));
    act(() => blockedDrag.result.current.updateTokenDrag({ x: 128, y: 0 }));
    act(() => blockedDrag.result.current.finishTokenDrag(true));
    expect(blockedDrag.moveToken).not.toHaveBeenCalled();
    expect(blockedDrag.result.current.turnBlockNotice).toBe(
      "Aguarde seu turno para mover este token."
    );
    expect(firestoreWrites).toHaveLength(0);
  });
});
