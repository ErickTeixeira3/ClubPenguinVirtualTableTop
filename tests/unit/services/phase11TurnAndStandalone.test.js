import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFrozenTurnPolicy } from "../../../src/engines/turn/turnPolicy.js";

const fsState = vi.hoisted(() => ({
  writes: [],
  queries: [],
  docCallbacks: new Map(),
  queryCallbacks: new Map()
}));

vi.mock("../../../src/infra/firebase.js", () => ({
  db: { __fakeDb: true },
  rtdb: { __fakeRtdb: true },
  auth: { currentUser: null }
}));

vi.mock("../../../src/infra/mediaStorage.js", () => ({
  uploadMediaFile: vi.fn(),
  deleteMediaFile: vi.fn(),
  getMediaDownloadUrl: vi.fn()
}));

vi.mock("firebase/firestore", () => ({
  collection: (_db, ...parts) => {
    const refObj = {
      type: "collection",
      path: parts.join("/"),
      withConverter: () => refObj
    };
    return refObj;
  },
  deleteField: () => "__DELETE_FIELD__",
  doc: (_db, ...parts) => {
    const refObj = {
      type: "doc",
      path: parts.join("/"),
      withConverter: () => refObj
    };
    return refObj;
  },
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => null })),
  getDocs: vi.fn(async () => ({ docs: [], empty: true })),
  increment: (n) => ({ __inc: n }),
  onSnapshot: (target, onNext, onErr) => {
    const key = target.path || `query:${fsState.queries.length}`;
    if (target.type === "doc") {
      fsState.docCallbacks.set(key, { onNext, onErr });
    } else {
      fsState.queryCallbacks.set(key, { target, onNext, onErr });
    }
    return () => {
      fsState.docCallbacks.delete(key);
      fsState.queryCallbacks.delete(key);
    };
  },
  orderBy: (field, direction = "asc") => ({ type: "orderBy", field, direction }),
  query: (colRef, ...constraints) => {
    const q = {
      type: "query",
      path: colRef.path,
      constraints
    };
    fsState.queries.push(q);
    return q;
  },
  runTransaction: vi.fn(),
  serverTimestamp: () => "__SERVER_TIMESTAMP__",
  setDoc: async (ref, payload) => {
    fsState.writes.push({ op: "setDoc", path: ref.path, payload });
  },
  updateDoc: async (ref, payload) => {
    fsState.writes.push({ op: "updateDoc", path: ref.path, payload });
  },
  where: (field, op, value) => ({ type: "where", field, op, value })
}));

const turnService = await import("../../../src/services/turnService.js");
const characterService = await import("../../../src/services/characterService.js");
const chatMessageService = await import("../../../src/services/chatMessageService.js");

beforeEach(() => {
  fsState.writes.length = 0;
  fsState.queries.length = 0;
  fsState.docCallbacks.clear();
  fsState.queryCallbacks.clear();
});

describe("Fase 11 — turnService (state/turn isolado)", () => {
  it("subscribeTurnState emite estado inativo quando state/turn não existe, normaliza existente e repassa erros", () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const unsub = turnService.subscribeTurnState({
      campaignId: "camp1",
      onData,
      onError
    });

    const entry = fsState.docCallbacks.get("campaigns/camp1/state/turn");
    expect(entry).toBeTruthy();

    entry.onNext({ exists: () => false });
    expect(onData).toHaveBeenLastCalledWith(
      expect.objectContaining({ active: false, round: 1, turnOrder: [] })
    );

    entry.onNext({
      exists: () => true,
      data: () => ({
        active: true,
        round: 2,
        activeTurnIndex: 0,
        turnOrder: [{ combatantId: "t1", name: "Pinguim", actionsMax: 0 }]
      })
    });
    expect(onData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        active: true,
        round: 2,
        turnOrder: [expect.objectContaining({ combatantId: "t1", actionsMax: 1 })]
      })
    );

    const boom = new Error("perm denied");
    entry.onErr(boom);
    expect(onError).toHaveBeenCalledWith(boom);
    unsub();
    expect(fsState.docCallbacks.size).toBe(0);
  });

  it("persistTurnState, startTurnCombat, advance, regress, consumeMovement, consumeAction e stop gravam em state/turn", async () => {
    await turnService.persistTurnState("camp1", { active: true, round: 3, turnOrder: [] });
    expect(fsState.writes[0]).toMatchObject({
      op: "setDoc",
      path: "campaigns/camp1/state/turn",
      payload: {
        campaignId: "camp1",
        active: true,
        round: 3,
        updatedAt: "__SERVER_TIMESTAMP__"
      }
    });

    fsState.writes.length = 0;
    const started = await turnService.startTurnCombat({
      campaignId: "camp1",
      tokens: [
        { id: "tok_b", name: "Beta", initiative: 12, layer: "tokens" },
        { id: "tok_a", name: "Alfa", initiative: 20, layer: "tokens" },
        { id: "tok_map", name: "Chão", layer: "map" }
      ],
      allCharacters: []
    });
    expect(started.turnOrder.map((c) => c.combatantId)).toEqual(["tok_a", "tok_b"]);
    expect(fsState.writes[0].path).toBe("campaigns/camp1/state/turn");

    const advanced = await turnService.advanceCampaignTurn("camp1", started);
    expect(advanced.activeTurnIndex).toBe(1);

    const regressed = await turnService.regressCampaignTurn("camp1", advanced);
    expect(regressed.activeTurnIndex).toBe(0);

    const moved = await turnService.consumeCampaignTurnMovement("camp1", regressed, "tok_a", 4.5);
    expect(moved.turnOrder[0].movementUsedMeters).toBe(4.5);

    const acted = await turnService.consumeCampaignTurnAction("camp1", moved, "tok_a", "active");
    expect(acted.turnOrder[0].actionsRemaining).toBe(0);

    const stopped = await turnService.stopTurnCombat("camp1", acted);
    expect(stopped).toMatchObject({ active: false, round: 1, turnOrder: [] });
    expect(fsState.writes.every((w) => w.path === "campaigns/camp1/state/turn")).toBe(true);
  });
});

describe("Fase 11 — createFrozenTurnPolicy (comportamento congelado U1)", () => {
  const turnState = {
    active: true,
    round: 1,
    activeTurnIndex: 0,
    lockMovementOutsideTurn: true,
    lockActionsOutsideTurn: true,
    turnOrder: [
      { combatantId: "a", tokenId: "a", name: "A", actionsMax: 0, actionsRemaining: 1, movementBudgetMeters: 9, movementUsedMeters: 0 },
      { combatantId: "b", tokenId: "b", name: "B", actionsMax: 1, actionsRemaining: 1, movementBudgetMeters: 9, movementUsedMeters: 0 }
    ]
  };

  it("preserva actionsMax 0 -> 1 e desconta ação/movimento apenas no cliente do Mestre real (U1)", () => {
    expect(turnState.turnOrder[0].actionsMax).toBe(0);
    const onMove = vi.fn();
    const onAct = vi.fn();

    // 1. GM na Visão Player: travas de Player aplicam, e desconto ocorre no cliente do GM real
    const gmAsPlayer = createFrozenTurnPolicy({
      turnState,
      isRealGM: true,
      viewAsPlayer: true,
      onConsumeMovement: onMove,
      onConsumeAction: onAct
    });
    expect(gmAsPlayer.turnState.turnOrder[0].actionsMax).toBe(1);
    const checkA = gmAsPlayer.canActorAct("a", "active");
    expect(checkA).toMatchObject({ allowed: true, budgetField: "actionsRemaining" });
    expect(gmAsPlayer.canActorAct("b", "active").allowed).toBe(false);
    gmAsPlayer.consumeAction("a", "active", { actCheck: checkA, isFollowUp: false });
    gmAsPlayer.consumeAction("a", "active", { actCheck: checkA, isFollowUp: true });
    expect(onAct).toHaveBeenCalledTimes(1);

    // 2. GM fora da Visão Player: actCheck.budgetField é null, ação não é descontada, mas movimento ao arrastar É descontado
    onAct.mockClear();
    onMove.mockClear();
    const gmNormal = createFrozenTurnPolicy({
      turnState,
      isRealGM: true,
      viewAsPlayer: false,
      onConsumeMovement: onMove,
      onConsumeAction: onAct
    });
    const gmCheck = gmNormal.canActorAct("a", "active");
    expect(gmCheck.budgetField).toBeNull();
    gmNormal.consumeAction("a", "active", { actCheck: gmCheck });
    expect(onAct).not.toHaveBeenCalled();
    gmNormal.consumeMovement("a", 3);
    expect(onMove).toHaveBeenCalledWith("a", 3);

    // 3. Jogador comum: não desconta ação nem movimento pelo cliente dele
    onAct.mockClear();
    onMove.mockClear();
    const player = createFrozenTurnPolicy({
      turnState,
      isRealGM: false,
      viewAsPlayer: false,
      onConsumeMovement: onMove,
      onConsumeAction: onAct
    });
    const playerCheck = player.canActorAct("a", "active");
    expect(playerCheck.budgetField).toBe("actionsRemaining");
    player.consumeAction("a", "active", { actCheck: playerCheck });
    player.consumeMovement("a", 3);
    expect(onAct).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
  });
});

describe("Fase 11 — consultas estreitas standalone (PERF-03)", () => {
  it("characterService.subscribeCharacterById assina apenas o documento alvo e trata ausentes/deletados", () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const unsub = characterService.subscribeCharacterById({
      campaignId: "camp1",
      characterId: "char_42",
      gmId: "gm1",
      onData,
      onError
    });

    const entry = fsState.docCallbacks.get("campaigns/camp1/characters/char_42");
    expect(entry).toBeTruthy();

    entry.onNext({ exists: () => false });
    expect(onData).toHaveBeenLastCalledWith(null);

    entry.onNext({ exists: () => true, id: "char_42", data: () => ({ isDeleted: true }) });
    expect(onData).toHaveBeenLastCalledWith(null);

    entry.onNext({
      exists: () => true,
      id: "char_42",
      data: () => ({
        name: "Agente 42",
        ownerId: "p1",
        visibleTo: ["ALL"],
        editableBy: ["p1"],
        type: "pc"
      })
    });
    expect(onData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "char_42",
        name: "Agente 42"
      })
    );

    const err = new Error("denied");
    entry.onErr(err);
    expect(onError).toHaveBeenCalledWith(err);
    unsub();
  });

  it("buildCharacterSavingThrowRequestsQuery & subscribeCharacterSavingThrowRequests aplicam restrições para player e GM", () => {
    const playerQuery = chatMessageService.buildCharacterSavingThrowRequestsQuery({
      campaignId: "camp1",
      characterId: "char_42",
      isRealGM: false,
      uid: "p1"
    });
    expect(playerQuery.path).toBe("campaigns/camp1/messages");
    expect(playerQuery.constraints).toEqual([
      { type: "where", field: "visibleTo", op: "array-contains-any", value: ["ALL", "p1"] },
      { type: "where", field: "isDeleted", op: "==", value: false },
      { type: "where", field: "roll.savingThrowRequest.targetCharacterId", op: "==", value: "char_42" },
      { type: "orderBy", field: "seq", direction: "asc" }
    ]);

    const gmQuery = chatMessageService.buildCharacterSavingThrowRequestsQuery({
      campaignId: "camp1",
      characterId: "char_42",
      isRealGM: true,
      uid: "gm1"
    });
    expect(gmQuery.constraints).toEqual([
      { type: "where", field: "isDeleted", op: "==", value: false },
      { type: "where", field: "roll.savingThrowRequest.targetCharacterId", op: "==", value: "char_42" },
      { type: "orderBy", field: "seq", direction: "asc" }
    ]);

    const onData = vi.fn();
    const unsub = chatMessageService.subscribeCharacterSavingThrowRequests({
      campaignId: "camp1",
      characterId: "char_42",
      isRealGM: false,
      uid: "p1",
      onData
    });
    const listener = Array.from(fsState.queryCallbacks.values())[0];
    listener.onNext({
      docs: [
        { data: () => ({ id: "m2", seq: 20, isDeleted: false }) },
        { data: () => ({ id: "m1", seq: 10, isDeleted: false }) }
      ]
    });
    expect(onData).toHaveBeenCalledWith([
      expect.objectContaining({ id: "m1", seq: 10 }),
      expect.objectContaining({ id: "m2", seq: 20 })
    ]);
    unsub();
  });
});
