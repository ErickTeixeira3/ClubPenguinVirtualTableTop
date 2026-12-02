// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TOKEN_KINDS } from "../../../src/domain/constants.js";

vi.mock("../../../src/hooks/useTokenImageCompression.js", () => ({
  useTokenImageCompression: () => ({
    compressing: false,
    compressFile: vi.fn(async () => null)
  })
}));

const { default: TokenModal } = await import("../../../src/components/canvas/TokenModal.jsx");
const { useBoardTokenActions } = await import(
  "../../../src/components/canvas/useBoardTokenActions.js"
);

function createPcHarness({ hp = { current: 10, max: 10 }, mp = { current: 5, max: 5 } } = {}) {
  const charState = {
    id: "char_pc1",
    type: "pc",
    name: "Pinguim",
    resources: {
      hp: { ...hp },
      mp: { ...mp }
    },
    recentOps: new Set()
  };

  const token = {
    id: "tok_pc1",
    kind: TOKEN_KINDS.PC,
    characterId: charState.id,
    label: "Pinguim",
    layer: "tokens",
    hidden: false,
    sizeInCells: 1,
    ringColor: "#3090f0",
    showName: true,
    image: { mediaId: null, url: null },
    controlledBy: { p1: true },
    bars: {
      hpCurrent: hp.current,
      hpMax: hp.max,
      mpCurrent: mp.current,
      mpMax: mp.max
    }
  };

  const callOrder = [];

  const onSyncTokenToCharacter = vi.fn(async (_tok, updates) => {
    callOrder.push({ fn: "sync", updates });
    if (updates?.bars?.hpMax != null) {
      charState.resources.hp.max = updates.bars.hpMax;
    }
    if (updates?.bars?.mpMax != null) {
      charState.resources.mp.max = updates.bars.mpMax;
    }
  });

  const onAdjustPcResource = vi.fn(async (_charId, resourceKey, delta, opts = {}) => {
    callOrder.push({ fn: "delta", resourceKey, delta, opId: opts?.opId || null });
    if (opts?.opId && charState.recentOps.has(opts.opId)) {
      return { applied: false, duplicate: true };
    }
    const pool = charState.resources[resourceKey];
    pool.current = Math.max(0, Math.min(pool.max, pool.current + delta));
    if (opts?.opId) {
      charState.recentOps.add(opts.opId);
    }
    return { applied: true, duplicate: false };
  });

  return {
    charState,
    token,
    callOrder,
    onSyncTokenToCharacter,
    onAdjustPcResource
  };
}

describe("useBoardTokenActions — Fase 9 (PC max+current, opId por recurso, NPC max isolado)", () => {
  it("PC level-up 10/10 -> 20/20 grava hpMax antes do delta de hpCurrent para evitar clamp no max antigo", async () => {
    const harness = createPcHarness({ hp: { current: 10, max: 10 } });
    let opCounter = 0;

    const { result } = renderHook(() =>
      useBoardTokenActions({
        tokens: [harness.token],
        allCharacters: [harness.charState],
        isGM: false,
        currentUid: "p1",
        grid: { offsetX: 0, offsetY: 0 },
        snapCoordinate: (v) => v,
        canControlToken: () => true,
        updateTokenAdmin: vi.fn(),
        updateTokenEditable: vi.fn(),
        onSyncTokenToCharacter: harness.onSyncTokenToCharacter,
        onAdjustPcResource: harness.onAdjustPcResource,
        createOpId: () => `op_test_${++opCounter}`
      })
    );

    act(() => {
      result.current.handleOpenEditTokenModal(harness.token);
    });

    await act(async () => {
      await result.current.handleSaveTokenModal(
        {
          label: "Pinguim",
          hp: { current: 20, max: 20 },
          mp: { current: 5, max: 5 },
          dirtyFields: { hpCurrent: true, hpMax: true },
          resourceDeltas: { hp: 10, mp: null }
        },
        null
      );
    });

    expect(harness.callOrder.map((c) => c.fn)).toEqual(["sync", "delta"]);
    expect(harness.charState.resources.hp).toEqual({ current: 20, max: 20 });
    expect(harness.onAdjustPcResource).toHaveBeenCalledWith(
      "char_pc1",
      "hp",
      10,
      { opId: "op_test_1_hp" }
    );
  });

  it("PC redução 20/20 -> 15/15 grava max antes do delta negativo e resulta em 15/15", async () => {
    const harness = createPcHarness({ hp: { current: 20, max: 20 } });
    let opCounter = 0;

    const { result } = renderHook(() =>
      useBoardTokenActions({
        tokens: [harness.token],
        allCharacters: [harness.charState],
        isGM: false,
        currentUid: "p1",
        grid: { offsetX: 0, offsetY: 0 },
        snapCoordinate: (v) => v,
        canControlToken: () => true,
        updateTokenAdmin: vi.fn(),
        updateTokenEditable: vi.fn(),
        onSyncTokenToCharacter: harness.onSyncTokenToCharacter,
        onAdjustPcResource: harness.onAdjustPcResource,
        createOpId: () => `op_red_${++opCounter}`
      })
    );

    act(() => {
      result.current.handleOpenEditTokenModal(harness.token);
    });

    await act(async () => {
      await result.current.handleSaveTokenModal(
        {
          label: "Pinguim",
          hp: { current: 15, max: 15 },
          mp: { current: 5, max: 5 },
          dirtyFields: { hpCurrent: true, hpMax: true },
          resourceDeltas: { hp: -5, mp: null }
        },
        null
      );
    });

    expect(harness.callOrder.map((c) => c.fn)).toEqual(["sync", "delta"]);
    expect(harness.charState.resources.hp).toEqual({ current: 15, max: 15 });
  });

  it("edição isolada de max em PC sincroniza apenas hpMax sem chamar onAdjustPcResource", async () => {
    const harness = createPcHarness({ hp: { current: 12, max: 20 } });

    const { result } = renderHook(() =>
      useBoardTokenActions({
        tokens: [harness.token],
        allCharacters: [harness.charState],
        isGM: false,
        currentUid: "p1",
        grid: { offsetX: 0, offsetY: 0 },
        snapCoordinate: (v) => v,
        canControlToken: () => true,
        updateTokenAdmin: vi.fn(),
        updateTokenEditable: vi.fn(),
        onSyncTokenToCharacter: harness.onSyncTokenToCharacter,
        onAdjustPcResource: harness.onAdjustPcResource
      })
    );

    act(() => {
      result.current.handleOpenEditTokenModal(harness.token);
    });

    await act(async () => {
      await result.current.handleSaveTokenModal(
        {
          label: "Pinguim",
          hp: { current: 12, max: 25 },
          mp: { current: 5, max: 5 },
          dirtyFields: { hpMax: true },
          resourceDeltas: { hp: null, mp: null }
        },
        null
      );
    });

    expect(harness.onSyncTokenToCharacter).toHaveBeenCalledWith(harness.token, {
      bars: { hpMax: 25 }
    });
    expect(harness.onAdjustPcResource).not.toHaveBeenCalled();
    expect(harness.charState.resources.hp).toEqual({ current: 12, max: 25 });
  });

  it("edição isolada de max em NPC envia apenas { max } no secretPatch sem sobrescrever current stale", async () => {
    const npcToken = {
      id: "tok_npc1",
      kind: TOKEN_KINDS.NPC,
      characterId: "char_npc1",
      label: "Chefe",
      layer: "tokens",
      hidden: false,
      sizeInCells: 1,
      ringColor: "#e53935",
      showName: true,
      image: { mediaId: null, url: null },
      controlledBy: {}
    };
    const liveSecret = {
      defense: 15,
      showBarsToPlayers: true,
      hp: { current: 8, max: 20 },
      mp: { current: 4, max: 10 }
    };
    const updateTokenAdmin = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useBoardTokenActions({
        tokens: [npcToken],
        secretsByTokenId: { tok_npc1: liveSecret },
        isGM: true,
        currentUid: "gm1",
        grid: { offsetX: 0, offsetY: 0 },
        snapCoordinate: (v) => v,
        canControlToken: () => true,
        updateTokenAdmin,
        updateTokenEditable: vi.fn()
      })
    );

    act(() => {
      result.current.handleOpenEditTokenModal(npcToken);
    });

    await act(async () => {
      await result.current.handleSaveTokenModal(
        {
          label: "Chefe",
          // Valor de current no formulário está stale (20), mas apenas hpMax está dirty
          hp: { current: 20, max: 35 },
          mp: { current: 4, max: 10 },
          dirtyFields: { hpMax: true },
          resourceDeltas: { hp: null, mp: null }
        },
        null
      );
    });

    expect(updateTokenAdmin).toHaveBeenCalledWith(
      npcToken,
      {},
      {
        currentSecret: liveSecret,
        secretPatch: { hp: { max: 35 } }
      }
    );
  });

  it("retry idempotente após falha parcial em HP+MP reutiliza opId por recurso e não duplica HP; novo campo ou reabertura renova opId", async () => {
    const harness = createPcHarness({
      hp: { current: 10, max: 10 },
      mp: { current: 5, max: 5 }
    });
    let failMpOnce = true;
    let opCounter = 0;

    const flakyAdjust = vi.fn(async (charId, resourceKey, delta, opts = {}) => {
      if (resourceKey === "mp" && failMpOnce) {
        failMpOnce = false;
        throw new Error("Rede instável");
      }
      return harness.onAdjustPcResource(charId, resourceKey, delta, opts);
    });

    const { result } = renderHook(() =>
      useBoardTokenActions({
        tokens: [harness.token],
        allCharacters: [harness.charState],
        isGM: false,
        currentUid: "p1",
        grid: { offsetX: 0, offsetY: 0 },
        snapCoordinate: (v) => v,
        canControlToken: () => true,
        updateTokenAdmin: vi.fn(),
        updateTokenEditable: vi.fn(),
        onSyncTokenToCharacter: harness.onSyncTokenToCharacter,
        onAdjustPcResource: flakyAdjust,
        createOpId: () => `op_retry_${++opCounter}`
      })
    );

    act(() => {
      result.current.handleOpenEditTokenModal(harness.token);
    });

    const formData = {
      label: "Pinguim",
      hp: { current: 20, max: 20 },
      mp: { current: 12, max: 12 },
      dirtyFields: { hpCurrent: true, hpMax: true, mpCurrent: true, mpMax: true },
      resourceDeltas: { hp: 10, mp: 7 }
    };

    // 1ª tentativa: max sincroniza, HP (+10) aplica com op_retry_1_hp, MP falha
    await expect(
      act(async () => {
        await result.current.handleSaveTokenModal(formData, null);
      })
    ).rejects.toThrow("Rede instável");

    expect(harness.charState.resources.hp).toEqual({ current: 20, max: 20 });
    expect(harness.charState.resources.mp).toEqual({ current: 5, max: 12 });

    // 2ª tentativa (retry idêntico): reutiliza op_retry_1_hp (no-op em recentOps) e aplica op_retry_1_mp
    await act(async () => {
      await result.current.handleSaveTokenModal(formData, null);
    });

    expect(opCounter).toBe(1);
    expect(harness.charState.resources.hp).toEqual({ current: 20, max: 20 });
    expect(harness.charState.resources.mp).toEqual({ current: 12, max: 12 });
    expect(flakyAdjust).toHaveBeenNthCalledWith(1, "char_pc1", "hp", 10, {
      opId: "op_retry_1_hp"
    });
    expect(flakyAdjust).toHaveBeenNthCalledWith(2, "char_pc1", "mp", 7, {
      opId: "op_retry_1_mp"
    });
    expect(flakyAdjust).toHaveBeenNthCalledWith(3, "char_pc1", "hp", 10, {
      opId: "op_retry_1_hp"
    });
    expect(flakyAdjust).toHaveBeenNthCalledWith(4, "char_pc1", "mp", 7, {
      opId: "op_retry_1_mp"
    });

    // Reabrir modal gera novo opId
    act(() => {
      result.current.handleOpenEditTokenModal(harness.token);
    });
    await act(async () => {
      await result.current.handleSaveTokenModal(
        {
          label: "Pinguim",
          hp: { current: 18, max: 20 },
          mp: { current: 12, max: 12 },
          dirtyFields: { hpCurrent: true },
          resourceDeltas: { hp: -2, mp: null }
        },
        null
      );
    });
    expect(opCounter).toBe(2);
    expect(flakyAdjust).toHaveBeenLastCalledWith("char_pc1", "hp", -2, {
      opId: "op_retry_2_hp"
    });
  });

  it("TokenModal preserva submitOpId quando onSave retorna false e reseta após edição ou sucesso", async () => {
    const harness = createPcHarness({ hp: { current: 10, max: 10 } });
    const capturedOpIds = [];
    let attempt = 0;
    const onSave = vi.fn(async (payload) => {
      capturedOpIds.push(payload.submitOpId);
      attempt += 1;
      return attempt === 1 ? false : true;
    });
    const onClose = vi.fn();

    const { getByPlaceholderText, getByText } = render(
      <TokenModal
        initialToken={harness.token}
        linkedCharacter={harness.charState}
        isGM={false}
        onSave={onSave}
        onClose={onClose}
      />
    );

    fireEvent.change(getByPlaceholderText("HP Atual"), { target: { value: "8" } });
    fireEvent.click(getByText("Salvar Token"));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getByText("Salvar Token")).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();

    // Retry imediato sem editar campos deve reutilizar exatamente o mesmo submitOpId
    fireEvent.click(getByText("Salvar Token"));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(capturedOpIds[0]).toBeTruthy();
    expect(capturedOpIds[1]).toBe(capturedOpIds[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
