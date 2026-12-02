// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const { fakeDb, resetFakeDb } = await import("../../support/fakeFirebase.js");

vi.mock("firebase/firestore", async () => (await import("../../support/fakeFirebase.js")).firestoreModule);
vi.mock("firebase/database", async () => (await import("../../support/fakeFirebase.js")).databaseModule);
vi.mock("../../../src/infra/firebase.js", async () => (await import("../../support/fakeFirebase.js")).appModule);

let mockAuthUser = { uid: "gm1" };
let mockCampaignCtx = {
  campaignId: "camp1",
  campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
  isRealGM: true,
  isGM: true,
  setActiveScene: vi.fn()
};

vi.mock("../../../src/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mockAuthUser })
}));
vi.mock("../../../src/contexts/CampaignContext", () => ({
  useCampaign: () => mockCampaignCtx
}));

const {
  CHARACTER_TYPES,
  MAX_MESSAGE_CONTENT_LENGTH,
  TOKEN_KINDS
} = await import("../../../src/domain/constants.js");
const {
  collectCombatTriggers,
  collectSavingThrowAssists
} = await import("../../../src/engines/combat/triggersAndAssists.js");
const { isPermanentSagaError } = await import("../../../src/services/operationRunner.js");
const { buildChatRollMessageOptions } = await import(
  "../../../src/services/chatMessageService.js"
);
const { applyPendingAllyCost } = await import("../../../src/services/allyCostService.js");
const { evaluatePendingMessage } = await import("../../../src/services/refereeService.js");
const {
  createCharacter,
  transferCharacter
} = await import("../../../src/services/characterService.js");
const {
  reconcileScenePcProjections,
  subscribeSceneTokenSecrets,
  updateTokenAdmin
} = await import("../../../src/services/tokenService.js");
const {
  deleteFolder,
  moveItemToFolder
} = await import("../../../src/services/folderService.js");
const { useTokenSecrets } = await import("../../../src/hooks/useTokenSecrets.js");
const { useScenes } = await import("../../../src/hooks/useScenes.js");
const { auditSnapshotData } = await import("../../../scripts/migrations/audit-v2.mjs");
const runtimeConfig = await import("../../../src/services/runtimeConfigService.js");

describe("Fase 9 — Ajustes finais de integridade, árbitro, pendingCosts, hooks e audit-v2", () => {
  beforeEach(() => {
    resetFakeDb();
    runtimeConfig.setClientVersionBlocked(false);
    mockAuthUser = { uid: "gm1" };
    mockCampaignCtx = {
      campaignId: "camp1",
      campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
      isRealGM: true,
      isGM: true,
      setActiveScene: vi.fn()
    };
  });

  it("tokenService.updateTokenAdmin grava apenas hp/max no RTDB sem sobrescrever hp/current concorrente", async () => {
    const npcToken = {
      id: "tok_npc",
      kind: TOKEN_KINDS.NPC,
      characterId: "char_npc",
      ownerId: "gm1",
      controlledBy: {},
      layer: "tokens",
      hidden: false,
      label: "Chefe",
      image: { mediaId: null, url: null },
      x: 64,
      y: 64,
      sizeInCells: 1,
      rotation: 0,
      ringColor: "#e53935",
      showName: true,
      bars: { hpCurrent: 8, hpMax: 20 },
      rev: 2
    };
    const currentSecret = {
      defense: 14,
      showBarsToPlayers: true,
      hp: { current: 8, max: 20 },
      mp: { current: 4, max: 10 },
      recentOps: { op_prev: 100 }
    };

    await updateTokenAdmin({
      campaignId: "camp1",
      sceneId: "sc1",
      token: npcToken,
      currentSecret,
      inHiddenBucket: false,
      patch: {},
      secretPatch: { hp: { max: 35 } },
      gmId: "gm1",
      user: { uid: "gm1" },
      isGM: true
    });

    const rtdbWrite = fakeDb.writes.find((w) => w.store === "rtdb" && w.op === "update");
    expect(rtdbWrite).toBeTruthy();
    expect(rtdbWrite.payload["tokenSecrets/sc1/tok_npc/hp/max"]).toBe(35);
    expect(rtdbWrite.payload["tokenSecrets/sc1/tok_npc/hp"]).toBeUndefined();
    expect(rtdbWrite.payload["tokenSecrets/sc1/tok_npc/hp/current"]).toBeUndefined();
    expect(rtdbWrite.payload["tokens/sc1/tok_npc/bars/hpMax"]).toBe(35);
    expect(rtdbWrite.payload["tokens/sc1/tok_npc/bars"]).toBeUndefined();
  });

  it("allyCostService transiciona pendingCost para failed em ficha soft-deleted, ausente ou item ausente", async () => {
    fakeDb.collections.set("campaigns/camp1/characters", [
      {
        id: "char_del",
        campaignId: "camp1",
        type: "pc",
        ownerId: "p1",
        visibleTo: ["ALL", "p1"],
        editableBy: ["p1"],
        isDeleted: true,
        resources: { hp: { current: 10, max: 10 }, mp: { current: 5, max: 5 } },
        inventory: {},
        recentOps: {},
        rev: 1
      },
      {
        id: "char_no_item",
        campaignId: "camp1",
        type: "pc",
        ownerId: "p1",
        visibleTo: ["ALL", "p1"],
        editableBy: ["p1"],
        isDeleted: false,
        resources: { hp: { current: 10, max: 10 }, mp: { current: 5, max: 5 } },
        inventory: {},
        recentOps: {},
        rev: 1
      }
    ]);
    fakeDb.collections.set("campaigns/camp1/pendingCosts", [
      {
        id: "op_del",
        opId: "op_del",
        campaignId: "camp1",
        characterId: "char_del",
        sourceMessageId: "msg1",
        costs: { mp: 2 },
        itemId: null,
        createdBy: "p2",
        status: "pending"
      },
      {
        id: "op_missing_char",
        opId: "op_missing_char",
        campaignId: "camp1",
        characterId: "char_ghost",
        sourceMessageId: "msg1",
        costs: { mp: 2 },
        itemId: null,
        createdBy: "p2",
        status: "pending"
      },
      {
        id: "op_missing_item",
        opId: "op_missing_item",
        campaignId: "camp1",
        characterId: "char_no_item",
        sourceMessageId: "msg1",
        costs: { mp: 2 },
        itemId: "it_gone",
        createdBy: "p2",
        status: "pending"
      }
    ]);

    const delRes = await applyPendingAllyCost({
      campaignId: "camp1",
      opId: "op_del",
      appliedBy: "gm1"
    });
    expect(delRes).toMatchObject({ applied: false, failed: true, reason: "deleted_character" });

    const ghostRes = await applyPendingAllyCost({
      campaignId: "camp1",
      opId: "op_missing_char",
      appliedBy: "gm1"
    });
    expect(ghostRes).toMatchObject({ applied: false, failed: true, reason: "missing_character" });

    const itemRes = await applyPendingAllyCost({
      campaignId: "camp1",
      opId: "op_missing_item",
      appliedBy: "p1"
    });
    expect(itemRes).toMatchObject({ applied: false, failed: true, reason: "missing_item" });

    // Não aplicou desconto parcial de MP em char_no_item
    expect(
      fakeDb.writes.some(
        (w) => w.op === "txUpdate" && w.path === "campaigns/camp1/characters/char_no_item"
      )
    ).toBe(false);
  });

  it("triggersAndAssists filtra itens com consumeOnUse=true e qty<=0 mantendo ativos e não-consumíveis", () => {
    const character = {
      abilities: {},
      inventory: {
        it_empty_cons: {
          id: "it_empty_cons",
          name: "Bomba Vazia",
          qty: 0,
          consumeOnUse: true,
          trigger: "on_hit",
          rollFormula: "1d6"
        },
        it_ok_cons: {
          id: "it_ok_cons",
          name: "Bomba Cheia",
          qty: 2,
          consumeOnUse: true,
          trigger: "on_hit",
          rollFormula: "1d6"
        },
        it_reusable: {
          id: "it_reusable",
          name: "Amuleto",
          qty: 0,
          consumeOnUse: false,
          trigger: "on_hit",
          rollFormula: "1d4"
        }
      }
    };

    const triggers = collectCombatTriggers(character);
    expect(triggers.map((e) => e.id)).toEqual(["it_ok_cons", "it_reusable"]);

    const assists = collectSavingThrowAssists(character);
    expect(assists.map((e) => e.id)).toEqual(["it_ok_cons", "it_reusable"]);
  });

  it("refereeService exige tokenSecretsLoaded antes de encerrar ataque como done sem resultados", async () => {
    const npcToken = {
      id: "tok_npc",
      kind: TOKEN_KINDS.NPC,
      characterId: "char_npc",
      label: "Goblin"
    };
    const msg = {
      id: "msg_atk",
      sender: { uid: "p1" },
      roll: {
        rolls: [{ total: 17, isCrit: false, isFumble: false }],
        targets: [{ tokenId: "tok_npc", sceneId: "sc1", characterId: "char_npc", label: "Goblin" }],
        hitEvaluation: { status: "pending", results: [] }
      }
    };
    fakeDb.collections.set("campaigns/camp1/messages", [msg]);

    // Ainda carregando segredos: NÃO fecha como done vazio
    const waiting = await evaluatePendingMessage({
      campaignId: "camp1",
      message: msg,
      tokens: [npcToken],
      tokenSecretsById: {},
      characters: [],
      activeSceneId: "sc1",
      tokensLoaded: true,
      tokenSecretsLoaded: false,
      charactersLoaded: true
    });
    expect(waiting.updated).toBe(false);
    expect(waiting.evaluation.status).toBe("pending");

    // Após tokenSecretsLoaded=true sem segredo existente, fecha como done vazio
    const done = await evaluatePendingMessage({
      campaignId: "camp1",
      message: msg,
      tokens: [npcToken],
      tokenSecretsById: {},
      characters: [],
      activeSceneId: "sc1",
      tokensLoaded: true,
      tokenSecretsLoaded: true,
      charactersLoaded: true
    });
    expect(done.updated).toBe(true);
    expect(done.evaluation).toEqual({ status: "done", results: [] });
  });

  it("useTokenSecrets limpa segredos ao trocar de cena e expõe loaded; useScenes expõe loaded e allScenes na Visão Player", async () => {
    fakeDb.rtdb["vtt_realtime/camp1/tokenSecrets/sc1"] = {
      tok_a: {
        defense: 15,
        showBarsToPlayers: true
      }
    };
    const { result: secretsHook, rerender: rerenderSecrets } = renderHook(
      ({ sceneId }) => useTokenSecrets(sceneId, []),
      { initialProps: { sceneId: "sc1" } }
    );
    expect(secretsHook.current.loaded).toBe(true);
    expect(secretsHook.current.secretsByTokenId.tok_a?.defense).toBe(15);

    // Ao trocar para cena sem snapshot entregue ainda (null), limpa segredos imediatamente
    rerenderSecrets({ sceneId: null });
    expect(secretsHook.current.loaded).toBe(false);
    expect(secretsHook.current.secretsByTokenId).toEqual({});

    // useScenes na Visão Player (isRealGM=true, isGM=false) mantém cenas privadas em allScenes
    mockCampaignCtx = {
      ...mockCampaignCtx,
      isRealGM: true,
      isGM: false
    };
    fakeDb.collections.set("campaigns/camp1/scenes", [
      { id: "sc_pub", campaignId: "camp1", name: "Pública", visibleTo: ["ALL"], isDeleted: false },
      { id: "sc_priv", campaignId: "camp1", name: "Privada GM", visibleTo: [], isDeleted: false }
    ]);

    const { result: scenesHook } = renderHook(() => useScenes());
    expect(scenesHook.current.loaded).toBe(true);
    expect(scenesHook.current.scenes.map((s) => s.id)).toEqual(["sc_pub"]);
    expect(scenesHook.current.allScenes.map((s) => s.id).sort()).toEqual(["sc_priv", "sc_pub"]);
  });

  it("buildChatRollMessageOptions trunca description acima de 4000 caracteres e isPermanentSagaError reconhece permission_denied do RTDB", () => {
    const built = buildChatRollMessageOptions({
      campaignId: "camp1",
      gmId: "gm1",
      user: { uid: "p1" },
      title: "Poder Longo",
      primaryFormula: "1d20",
      description: "x".repeat(MAX_MESSAGE_CONTENT_LENGTH + 500)
    });
    expect(built.messageOptions.content).toHaveLength(MAX_MESSAGE_CONTENT_LENGTH);

    expect(isPermanentSagaError({ code: "permission_denied" })).toBe(true);
    expect(isPermanentSagaError({ code: "database/permission_denied" })).toBe(true);
    expect(isPermanentSagaError({ code: "PERMISSION_DENIED" })).toBe(true);
    expect(isPermanentSagaError({ code: "database/failed_precondition" })).toBe(false);
  });

  it("characterService inclui ownerId de NPC não-GM em visibleTo/editableBy, nunca grava gmId na transferência e tokenService preserva editor em controlledBy", async () => {
    const npcForPlayer = await createCharacter({
      campaignId: "camp1",
      user: { uid: "gm1" },
      isGM: true,
      gmId: "gm1",
      name: "Mascote",
      type: CHARACTER_TYPES.NPC,
      ownerId: "p1"
    });
    expect(npcForPlayer.visibleTo).toEqual(["p1"]);
    expect(npcForPlayer.editableBy).toEqual(["p1"]);

    // Transferência de GM para p1 não insere gm1 em visibleTo
    const fromGmPc = {
      id: "pc_gm",
      campaignId: "camp1",
      type: CHARACTER_TYPES.PC,
      ownerId: "gm1",
      visibleTo: ["gm1"],
      editableBy: ["gm1"],
      folderId: null
    };
    fakeDb.collections.set("campaigns/camp1/characters", [fromGmPc]);
    const txFromGm = await transferCharacter({
      campaignId: "camp1",
      charId: "pc_gm",
      newOwnerId: "p1",
      gmId: "gm1",
      isGM: true,
      currentChar: fromGmPc
    });
    expect(txFromGm.visibleTo).toEqual(["p1"]);
    expect(txFromGm.editableBy).toEqual(["p1"]);

    // Reconciliação de PC preserva previousOwnerId em controlledBy se continuar em editableBy
    const staleTok = {
      id: "tok_pc",
      kind: TOKEN_KINDS.PC,
      characterId: "pc_gm",
      ownerId: "p1",
      controlledBy: { p1: true },
      layer: "tokens",
      hidden: false,
      label: "Herói",
      image: { mediaId: null, url: null },
      x: 0,
      y: 0,
      sizeInCells: 1,
      rotation: 0,
      ringColor: "#3090f0",
      showName: true,
      rev: 5
    };
    const res = await reconcileScenePcProjections({
      campaignId: "camp1",
      sceneId: "sc1",
      characters: [
        {
          id: "pc_gm",
          type: CHARACTER_TYPES.PC,
          ownerId: "p2",
          editableBy: ["p2", "p1"],
          rev: 5
        }
      ],
      publicTokens: [staleTok],
      hiddenTokens: [],
      user: { uid: "gm1" },
      isGM: true
    });
    expect(res.updatedCount).toBe(1);
    const rtdbWrite = fakeDb.writes.find((w) => w.store === "rtdb" && w.op === "update");
    expect(rtdbWrite.payload["tokens/sc1/tok_pc/ownerId"]).toBe("p2");
    expect(rtdbWrite.payload["tokens/sc1/tok_pc/controlledBy"]).toEqual({
      p1: true,
      p2: true
    });
  });

  it("folderService incrementa rev nas 3 atualizações de nota ao mover/excluir pasta", async () => {
    const noteParty = {
      id: "n1",
      campaignId: "camp1",
      scope: "party",
      noteType: "lore",
      ownerId: "p2",
      visibleTo: ["ALL", "p2"],
      editableBy: ["ALL", "p2"],
      folderId: "f1",
      isDeleted: false
    };
    const folderParty = {
      id: "f1",
      campaignId: "camp1",
      domain: "journal",
      scope: "party",
      noteType: "lore",
      name: "Pasta",
      parentId: null,
      ownerId: "p1",
      visibleTo: ["ALL", "p1"],
      editableBy: ["ALL", "p1"],
      isDeleted: false
    };
    const folderTarget = {
      ...folderParty,
      id: "f2",
      name: "Destino"
    };

    // 1. moveItemToFolder (journal)
    await moveItemToFolder({
      campaignId: "camp1",
      user: { uid: "p1" },
      isGM: false,
      domain: "journal",
      itemId: "n1",
      item: noteParty,
      targetFolderId: "f2",
      folders: [folderParty, folderTarget]
    });
    const moveWrite = fakeDb.writes.find(
      (w) => w.op === "update" && w.path === "campaigns/camp1/notes/n1"
    );
    expect(moveWrite?.payload?.rev).toEqual({ __op: "increment", value: 1 });

    fakeDb.writes.length = 0;

    // 2. deleteFolder moveToParent (journal)
    await deleteFolder({
      campaignId: "camp1",
      user: { uid: "p1" },
      isGM: false,
      folderId: "f1",
      mode: "moveToParent",
      folders: [folderParty],
      items: [noteParty]
    });
    const moveToParentNoteWrite = fakeDb.writes.find(
      (w) => w.op === "batchUpdate" && w.path === "campaigns/camp1/notes/n1"
    );
    expect(moveToParentNoteWrite?.payload?.rev).toEqual({ __op: "increment", value: 1 });

    fakeDb.writes.length = 0;

    // 3. deleteFolder deleteAll com nota não-excluível pelo executor (pertence a p2) mas editável (party)
    await deleteFolder({
      campaignId: "camp1",
      user: { uid: "p1" },
      isGM: false,
      folderId: "f1",
      mode: "deleteAll",
      folders: [folderParty],
      items: [noteParty]
    });
    const survivingNoteWrite = fakeDb.writes.find(
      (w) => w.op === "batchUpdate" && w.path === "campaigns/camp1/notes/n1"
    );
    expect(survivingNoteWrite?.payload?.rev).toEqual({ __op: "increment", value: 1 });
  });

  it("auditSnapshotData detecta chaves legadas cruas nos 8 modelos e arrays legados em characters", () => {
    const report = auditSnapshotData({
      documents: {
        "campaigns/camp1": {
          campaignId: "camp1",
          name: "Mesa",
          gmId: "gm1",
          schemaVersion: 2,
          players: { gm1: true }
        },
        "campaigns/camp1/members/p1": {
          uid: "p1",
          campaignId: "camp1",
          displayName: "P1",
          avatar: { mediaId: null, url: null },
          role: "player"
        },
        "campaigns/camp1/characters/c1": {
          campaignId: "camp1",
          type: "pc",
          ownerId: "p1",
          visibleTo: ["p1"],
          editableBy: ["p1"],
          name: "Herói",
          avatarMediaId: "med_old",
          attributes: [{ key: "forca", label: "Força", value: 2 }],
          rollGroups: { g1: { id: "g1", name: "G", order: 0, rolls: [] } },
          isDeleted: false
        },
        "campaigns/camp1/compendium/comp1": {
          campaignId: "camp1",
          type: "ability",
          name: "Golpe",
          visibleTo: ["ALL"],
          costResource: "mp",
          isDeleted: false
        },
        "campaigns/camp1/scenes/sc1": {
          campaignId: "camp1",
          name: "Mapa",
          visibleTo: ["ALL"],
          mapImage: {
            image: { mediaId: null, url: null },
            mimeType: null,
            widthPx: 1920,
            heightPx: 1080,
            externalUrl: "https://legacy.example/map.png"
          },
          isDeleted: false
        },
        "campaigns/camp1/messages/m1": {
          campaignId: "camp1",
          type: "text",
          seq: 1,
          visibility: "public",
          visibleTo: ["ALL"],
          sender: { uid: "p1", characterId: null, displayName: "P1", image: { mediaId: null, url: null } },
          status: "committed",
          content: "Oi",
          timestampMs: 123,
          isDeleted: false
        },
        "campaigns/camp1/media/med1": {
          campaignId: "camp1",
          category: "token",
          mimeType: "image/webp",
          widthPx: 64,
          heightPx: 64,
          byteLength: 100,
          dataUrl: "data:image/webp;base64,AA==",
          uploadedBy: "p1",
          visibleTo: ["ALL"],
          sizeBytes: 100
        }
      },
      database: {
        vtt_realtime: {
          camp1: {
            meta: { gmId: "gm1" },
            presence: {
              p1: {
                conn1: {
                  kind: "main",
                  connectedAt: 100,
                  online: true
                }
              }
            }
          }
        }
      }
    });

    expect(report.ok).toBe(false);
    const codes = new Set(report.violations.map((v) => v.code));
    expect(codes.has("LEGACY_FIELD_players")).toBe(true);
    expect(codes.has("LEGACY_FIELD_role")).toBe(true);
    expect(codes.has("LEGACY_FIELD_avatarMediaId")).toBe(true);
    expect(codes.has("LEGACY_ARRAY_attributes")).toBe(true);
    expect(codes.has("LEGACY_ARRAY_rollGroups_rolls")).toBe(true);
    expect(codes.has("LEGACY_FIELD_costResource")).toBe(true);
    expect(codes.has("LEGACY_FIELD_mapImage.externalUrl")).toBe(true);
    expect(codes.has("LEGACY_FIELD_timestampMs")).toBe(true);
    expect(codes.has("LEGACY_FIELD_sizeBytes")).toBe(true);
    expect(codes.has("LEGACY_FIELD_online")).toBe(true);
  });

  it("tokenService.updateTokenAdmin mantém bars/hpCurrent intacto ao editar hp/max junto com adição de mp", async () => {
    const npcToken = {
      id: "tok_npc_mix",
      kind: TOKEN_KINDS.NPC,
      characterId: "char_npc",
      ownerId: "gm1",
      controlledBy: {},
      layer: "tokens",
      hidden: false,
      label: "Mago Chefe",
      image: { mediaId: null, url: null },
      x: 64,
      y: 64,
      sizeInCells: 1,
      rotation: 0,
      ringColor: "#e53935",
      showName: true,
      bars: { hpCurrent: 8, hpMax: 20 },
      rev: 2
    };
    const currentSecret = {
      defense: 14,
      showBarsToPlayers: true,
      hp: { current: 8, max: 20 },
      mp: null
    };

    await updateTokenAdmin({
      campaignId: "camp1",
      sceneId: "sc1",
      token: npcToken,
      currentSecret,
      patch: {},
      secretPatch: { hp: { max: 35 }, mp: { current: 10, max: 10 } },
      user: { uid: "gm1" },
      isGM: true
    });

    const rtdbWrite = fakeDb.writes.find((w) => w.store === "rtdb" && w.op === "update");
    expect(rtdbWrite).toBeTruthy();
    expect(rtdbWrite.payload["tokenSecrets/sc1/tok_npc_mix/hp/max"]).toBe(35);
    expect(rtdbWrite.payload["tokenSecrets/sc1/tok_npc_mix/hp/current"]).toBeUndefined();
    expect(rtdbWrite.payload["tokenSecrets/sc1/tok_npc_mix/mp"]).toEqual({
      current: 10,
      max: 10
    });
    expect(rtdbWrite.payload["tokens/sc1/tok_npc_mix/bars"]).toBeUndefined();
    expect(rtdbWrite.payload["tokens/sc1/tok_npc_mix/bars/hpMax"]).toBe(35);
    expect(rtdbWrite.payload["tokens/sc1/tok_npc_mix/bars/hpCurrent"]).toBeUndefined();
    expect(rtdbWrite.payload["tokens/sc1/tok_npc_mix/bars/mpCurrent"]).toBe(10);
    expect(rtdbWrite.payload["tokens/sc1/tok_npc_mix/bars/mpMax"]).toBe(10);
  });

  it("applyPendingAllyCost marca pendingCost como failed quando item.qty está corrompido (NaN)", async () => {
    fakeDb.collections.set("campaigns/camp1/characters", [
      {
        id: "char_nan",
        campaignId: "camp1",
        type: CHARACTER_TYPES.PC,
        ownerId: "p1",
        name: "Pinguim",
        visibleTo: ["p1"],
        editableBy: ["p1"],
        resources: { hp: { current: 20, max: 20 }, mp: { current: 10, max: 10 } },
        inventory: {
          it_corrupt: { id: "it_corrupt", name: "Poção", qty: "abc", consumeOnUse: true }
        },
        recentOps: {},
        rev: 1,
        isDeleted: false
      }
    ]);
    fakeDb.collections.set("campaigns/camp1/pendingCosts", [
      {
        id: "op_nan",
        opId: "op_nan",
        campaignId: "camp1",
        characterId: "char_nan",
        sourceMessageId: "msg_nan",
        costs: {},
        itemId: "it_corrupt",
        createdBy: "p2",
        status: "pending",
        appliedBy: null,
        appliedAt: null,
        createdAt: 100
      }
    ]);

    const res = await applyPendingAllyCost({
      campaignId: "camp1",
      opId: "op_nan",
      appliedBy: "p1"
    });
    expect(res).toMatchObject({
      applied: false,
      failed: true,
      reason: "insufficient_item_qty",
      pendingCost: expect.objectContaining({ status: "failed" })
    });
  });

  it("subscribeSceneTokenSecrets (não-GM) só marca loaded=true quando todos os tokens respondem ou recebem permission-denied", () => {
    const events = [];
    const unsub = subscribeSceneTokenSecrets({
      campaignId: "camp1",
      sceneId: "sc1",
      isRealGM: false,
      controllableTokenIds: ["tok_a", "tok_b"],
      onData: (data, meta) => events.push({ data, meta }),
      onError: vi.fn()
    });

    // fakeDb dispara listeners imediatamente no onValue (2 listeners → 1º com loaded=false, 2º com loaded=true)
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(events[0].meta.loaded).toBe(false);
    expect(events[events.length - 1].meta.loaded).toBe(true);
    unsub();
  });

  it("audit-v2 detecta campos legados aninhados removidos por normalizers (savingThrow.attribute e fog.areas.*.campaignId/sceneId)", () => {
    const report = auditSnapshotData({
      documents: {
        "campaigns/camp1": {
          name: "Mesa",
          gmId: "gm1",
          activeSceneId: null,
          isDeleted: false
        },
        "campaigns/camp1/characters/char_nested": {
          campaignId: "camp1",
          type: CHARACTER_TYPES.PC,
          ownerId: "p1",
          name: "Herói",
          visibleTo: ["p1"],
          editableBy: ["p1"],
          abilities: {
            ab1: {
              id: "ab1",
              name: "Fogo",
              savingThrow: { enabled: true, attribute: "agilidade", attributeKey: "agilidade", dcFormula: "12" }
            }
          },
          inventory: {
            it1: {
              id: "it1",
              name: "Bomba",
              qty: 1,
              savingThrow: { enabled: true, attribute: "vigor", attributeKey: "vigor", dcFormula: "12" }
            }
          },
          rollGroups: {
            rg1: {
              id: "rg1",
              name: "Combate",
              rolls: {
                r1: {
                  id: "r1",
                  name: "Especial",
                  custom: {
                    savingThrow: { enabled: true, attribute: "espirito", attributeKey: "espirito", dcFormula: "12" }
                  }
                }
              }
            }
          },
          isDeleted: false
        }
      },
      database: {
        vtt_realtime: {
          camp1: {
            meta: { gmId: "gm1" },
            fog: {
              sc1: {
                enabled: true,
                areas: {
                  area1: {
                    id: "area1",
                    op: "reveal",
                    x: 0,
                    y: 0,
                    w: 100,
                    h: 100,
                    campaignId: "camp1",
                    sceneId: "sc1"
                  }
                }
              }
            }
          }
        }
      }
    });

    expect(report.ok).toBe(false);
    const fields = new Set(report.violations.map((v) => v.field));
    expect(fields.has("abilities.ab1.savingThrow.attribute")).toBe(true);
    expect(fields.has("inventory.it1.savingThrow.attribute")).toBe(true);
    expect(fields.has("rollGroups.rg1.rolls.r1.custom.savingThrow.attribute")).toBe(true);
    expect(fields.has("areas.area1.campaignId")).toBe(true);
    expect(fields.has("areas.area1.sceneId")).toBe(true);
  });
});
