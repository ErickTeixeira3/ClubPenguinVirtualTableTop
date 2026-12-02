// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { useEffect } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOARD_ZOOM_LIMITS, PING_LIFETIME_MS, SPEECH_BUBBLE_DISPLAY_MS, SPEECH_BUBBLE_FADE_MS } from "../../../src/domain/constants.js";
import { useTargetSelection } from "../../../src/contexts/TargetSelectionContext.js";
import TargetSelectionProvider from "../../../src/contexts/TargetSelectionProvider.jsx";
import TurnPolicyProvider from "../../../src/contexts/TurnPolicyProvider.jsx";
import BoardDrawingsLayer from "../../../src/components/canvas/BoardDrawingsLayer.jsx";
import BoardLeftToolbar from "../../../src/components/canvas/BoardLeftToolbar.jsx";
import BoardPingsLayer from "../../../src/components/canvas/BoardPingsLayer.jsx";
import BoardTextEditor from "../../../src/components/canvas/BoardTextEditor.jsx";
import { BoardToolsContext } from "../../../src/components/canvas/BoardToolsContext.js";
import { BoardMeasureBadge } from "../../../src/components/canvas/BoardHud.jsx";
import TokenModal from "../../../src/components/canvas/TokenModal.jsx";
import WindowModal from "../../../src/components/ui/WindowModal.jsx";
import TokenSpeechBubble from "../../../src/components/canvas/TokenSpeechBubble.jsx";
import TokenSprite from "../../../src/components/canvas/TokenSprite.jsx";
import { useAoeDemarcation } from "../../../src/components/canvas/useAoeDemarcation.js";
import { useBoardCamera } from "../../../src/components/canvas/useBoardCamera.js";
import { useBoardHotkeys } from "../../../src/components/canvas/useBoardHotkeys.js";
import {
  INITIAL_BOARD_TOOLS_STATE,
  boardToolsReducer,
  useBoardTools
} from "../../../src/components/canvas/useBoardTools.js";
import { useSnowballProjectiles } from "../../../src/components/canvas/useSnowballProjectiles.js";
import { getSpeechSource, useTokenSpeech } from "../../../src/components/canvas/useTokenSpeech.js";

let mockAuthState = { user: { uid: "player1", displayName: "P1" } };
let mockCampaignState = {
  campaignId: "camp1",
  campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
  isGM: false,
  isRealGM: false
};
let mockRuntimeConfigState = { updateRequired: false, clientVersionBlocked: false };
let mockDrawingsFeed = [];
const reconcilePcMock = vi.fn(async () => ({ updatedCount: 0 }));
const reconcileFogMock = vi.fn(async () => ({ movedCount: 0 }));
const deleteDrawingsServiceMock = vi.fn(async ({ drawingIds }) => drawingIds.length);
const moveDrawingsServiceMock = vi.fn(async ({ drawings }) => drawings.length);
const rotateDrawingsServiceMock = vi.fn(async ({ drawings }) => drawings.length);

vi.mock("../../../src/contexts/AuthContext", () => ({
  useAuth: () => mockAuthState
}));
vi.mock("../../../src/contexts/CampaignContext", () => ({
  useCampaign: () => mockCampaignState
}));
vi.mock("../../../src/contexts/RuntimeConfigContext", () => ({
  useOptionalRuntimeConfig: () => mockRuntimeConfigState
}));
vi.mock("../../../src/services/notificationService.js", () => ({
  notifyError: vi.fn()
}));
vi.mock("../../../src/services/tokenService.js", () => ({
  reconcileScenePcProjections: reconcilePcMock,
  reconcileSceneFogPartition: reconcileFogMock
}));
vi.mock("../../../src/services/drawingService.js", () => ({
  addShape: vi.fn(),
  addStroke: vi.fn(),
  addTextItem: vi.fn(),
  clearAllSceneDrawings: vi.fn(),
  deleteDrawings: deleteDrawingsServiceMock,
  moveDrawings: moveDrawingsServiceMock,
  rotateDrawings: rotateDrawingsServiceMock,
  subscribeDrawings: ({ onData }) => {
    onData?.(mockDrawingsFeed);
    return () => {};
  },
  updateTextItem: vi.fn()
}));

const { useBoardReconciliation } = await import("../../../src/hooks/useBoardReconciliation.js");
const { useDrawings } = await import("../../../src/hooks/useDrawings.js");

const useMediaUrlMock = vi.fn(() => ({ url: null, loading: false }));
vi.mock("../../../src/hooks/useMediaUrl", () => ({
  useMediaUrl: (...args) => useMediaUrlMock(...args)
}));
vi.mock("../../../src/hooks/useTokenImageCompression.js", () => ({
  useTokenImageCompression: () => ({
    compressing: false,
    compressFile: vi.fn(async () => null)
  })
}));
vi.mock("../../../src/hooks/usePings.js", () => ({
  usePings: () => ({
    pings: [],
    snapshotReceivedAtMs: 0,
    serverTimeOffsetMs: 0,
    sendPing: vi.fn(async () => {}),
    cleanupExpiredPings: vi.fn(async () => {})
  })
}));

const BoardViewport = (await import("../../../src/components/canvas/BoardViewport.jsx")).default;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mockAuthState = { user: { uid: "player1", displayName: "P1" } };
  mockCampaignState = {
    campaignId: "camp1",
    campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
    isGM: false,
    isRealGM: false
  };
  mockRuntimeConfigState = { updateRequired: false, clientVersionBlocked: false };
  mockDrawingsFeed = [];
  reconcilePcMock.mockReset().mockResolvedValue({ updatedCount: 0 });
  reconcileFogMock.mockReset().mockResolvedValue({ movedCount: 0 });
  deleteDrawingsServiceMock.mockClear();
  moveDrawingsServiceMock.mockClear();
  rotateDrawingsServiceMock.mockClear();
});

describe("Fase 8 UI — Bugs do Tabuleiro (FUN-01, FUN-02, FUN-03, FUN-04, FUN-14, FUN-15, FUN-22, FUN-23)", () => {
  it("FUN-01: BoardTextEditor preserva e edita fontSize e color do próprio texto", () => {
    const onChange = vi.fn();
    const onSave = vi.fn();
    const editor = {
      x: 100,
      y: 200,
      text: "Olá",
      fontSize: 32,
      color: "#ff2a55",
      editingId: "txt_1"
    };
    render(
      <BoardTextEditor
        editor={editor}
        onChange={onChange}
        onSave={onSave}
        onCancel={vi.fn()}
      />
    );

    const textarea = screen.getByDisplayValue("Olá");
    expect(textarea.style.fontSize).toBe("32px");
    expect(screen.getByText("32px")).toBeTruthy();

    fireEvent.click(screen.getByText("+"));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ fontSize: 36, color: "#ff2a55" }));
  });

  it("FUN-02: desenhos de outra camada não capturam cliques nem ficam interativos", () => {
    const onSelectDrawing = vi.fn();
    const { container } = render(
      <BoardDrawingsLayer
        layerKey="map"
        effectiveLayer="tokens"
        zIndex={3}
        widthPx={500}
        heightPx={500}
        drawings={[
          { id: "shp_map", type: "rect", layer: "map", x: 10, y: 10, w: 50, h: 50, strokeColor: "#ffcc00", strokeWidth: 4, hasFill: false }
        ]}
        toolMode="move"
        canEditDrawing={() => true}
        onSelectDrawing={onSelectDrawing}
      />
    );

    const group = container.querySelector('[data-drawing-id="shp_map"]');
    const rect = group.querySelector("rect");
    expect(rect.style.pointerEvents).toBe("none");
    fireEvent.mouseDown(group, { button: 0 });
    expect(onSelectDrawing).not.toHaveBeenCalled();
  });

  it("FUN-03: SELECT_OR_CYCLE_CONE alterna cone e ângulo 45°/60° no reducer sem updater impuro", () => {
    const s1 = boardToolsReducer(INITIAL_BOARD_TOOLS_STATE, { type: "SELECT_OR_CYCLE_CONE" });
    expect(s1.measureShape).toBe("cone");
    expect(s1.coneAngle).toBe(45);

    const s2 = boardToolsReducer(s1, { type: "SELECT_OR_CYCLE_CONE" });
    expect(s2.measureShape).toBe("cone");
    expect(s2.coneAngle).toBe(60);

    const s3 = boardToolsReducer(s2, { type: "SELECT_OR_CYCLE_CONE" });
    expect(s3.coneAngle).toBe(45);
  });

  it("FUN-04: AoE, bola de neve e balões não fazem fallback por nome nem primeiro token", () => {
    const tokens = [
      { id: "tok_other", kind: "npc", characterId: "npc_1", label: "Pinguim", x: 0, y: 0, sizeInCells: 1 }
    ];
    const { result: aoeRes } = renderHook(() =>
      useAoeDemarcation({
        aoeDemarcateConfig: { aoeType: "circle", sourceCharacterId: "pc_missing" },
        renderedTokens: tokens,
        selectedTokenIds: [],
        activeCharacter: { id: "pc_missing", name: "Pinguim" },
        cellSizePx: 64
      })
    );
    expect(aoeRes.current.aoeCasterToken).toBeNull();

    const sendPing = vi.fn();
    const { result: snowRes } = renderHook(() =>
      useSnowballProjectiles({
        tokens,
        selectedTokenIds: [],
        activeCharacter: { id: "pc_missing", name: "Pinguim" },
        sendPing
      })
    );
    expect(snowRes.current.getOriginCenter()).toBeNull();

    const msgByNameOnly = {
      id: "m1",
      type: "text",
      content: "Oi!",
      senderName: "Pinguim",
      timestampMs: Date.now()
    };
    expect(getSpeechSource(msgByNameOnly)).toMatchObject({ tokenId: null, characterId: null });

    const { result: speechRes } = renderHook(() => useTokenSpeech([msgByNameOnly]));
    expect(speechRes.current.getTokenSpeech(tokens[0])).toBeNull();
  });

  it("FUN-14: régua fixada exibe botão 'Capturar N Alvos' clicável e captura alvos", () => {
    const onCapture = vi.fn();
    const onDismiss = vi.fn();
    render(
      <BoardMeasureBadge
        measureLine={{ startX: 0, startY: 0, endX: 128, endY: 0, locked: true }}
        measureStats={{ midX: 64, midY: 0, label: "⭕ Raio: 3,0 m" }}
        tokensInsideMeasure={[{ id: "t1" }, { id: "t2" }]}
        onCaptureTargets={onCapture}
        onDismissMeasure={onDismiss}
      />
    );

    const btn = screen.getByText(/Capturar 2 Alvos/);
    fireEvent.click(btn);
    expect(onCapture).toHaveBeenCalledWith([{ id: "t1" }, { id: "t2" }]);

    fireEvent.click(screen.getByTitle("Fechar régua"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("FUN-15: TokenSprite em modo mira (AoE/Bola de Neve) deixa clique propagar sobre token inimigo", () => {
    const boardMouseDown = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <div onMouseDown={boardMouseDown}>
        <TokenSprite
          token={{
            id: "enemy_1",
            kind: "npc",
            label: "Inimigo",
            x: 0,
            y: 0,
            sizeInCells: 1,
            hidden: false,
            ringColor: "#e53935",
            showName: true
          }}
          cellSizePx={64}
          campaignId="camp1"
          isGM={false}
          canControl={false}
          isInteractive={true}
          isSelected={false}
          isAimingMode={true}
          onSelect={onSelect}
        />
      </div>
    );

    const tokenEl = container.querySelector('[data-token-id="enemy_1"]');
    fireEvent.mouseDown(tokenEl, { button: 0 });
    expect(boardMouseDown).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("FUN-22: TokenSpeechBubble não renderiza mensagem histórica expirada nem por 1 frame", () => {
    const expiredTs = Date.now() - SPEECH_BUBBLE_DISPLAY_MS - SPEECH_BUBBLE_FADE_MS - 500;
    const { container } = render(
      <TokenSpeechBubble
        speechBubble={{ id: "old_msg", text: "Fala velha", timestampMs: expiredTs }}
      />
    );
    expect(container.innerHTML).toBe("");

    const { getByText } = render(
      <TokenSpeechBubble
        speechBubble={{ id: "new_msg", text: "Fala nova!", timestampMs: Date.now() }}
      />
    );
    expect(getByText("Fala nova!")).toBeTruthy();
  });

  it("FUN-23: useBoardHotkeys bloqueia atalhos com foco em INPUT/TEXTAREA/SELECT/contentEditable", () => {
    const onDeleteSelected = vi.fn();
    const onToggleTarget = vi.fn();
    renderHook(() =>
      useBoardHotkeys({
        toolMode: "move",
        hasSelection: true,
        onDeleteSelected,
        onToggleTargetByHotkey: onToggleTarget
      })
    );

    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "Delete" });
    fireEvent.keyDown(input, { key: "t" });
    expect(onDeleteSelected).not.toHaveBeenCalled();
    expect(onToggleTarget).not.toHaveBeenCalled();
    document.body.removeChild(input);

    fireEvent.keyDown(window, { key: "Delete" });
    fireEvent.keyDown(window, { key: "t" });
    expect(onDeleteSelected).toHaveBeenCalledTimes(1);
    expect(onToggleTarget).toHaveBeenCalledTimes(1);
  });
});

describe("Fase 8 UI — TargetSelectionContext (INT-17), PERF-06, Toolbar & U6/U6a", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("INT-17: TargetSelectionProvider remove automaticamente IDs de tokens excluídos", () => {
    const onState = vi.fn();
    function Probe({ onCapture }) {
      const api = useTargetSelection();
      useEffect(() => {
        onCapture(api);
      }, [api, onCapture]);
      return <div data-testid="count">{api.targetedTokenIds.length}</div>;
    }

    const { rerender } = render(
      <TargetSelectionProvider
        sceneId="sc1"
        tokensLoaded={true}
        sceneTokens={[
          { id: "t1", label: "Goblin 1" },
          { id: "t2", label: "Goblin 2" }
        ]}
      >
        <Probe onCapture={onState} />
      </TargetSelectionProvider>
    );

    const getLatestApi = () => onState.mock.calls.at(-1)[0];

    act(() => {
      getLatestApi().setTargetIds(["t1", "t2"]);
    });
    expect(getLatestApi().targetedTokenIds).toEqual(["t1", "t2"]);

    // Token t1 foi deletado do RTDB
    rerender(
      <TargetSelectionProvider
        sceneId="sc1"
        tokensLoaded={true}
        sceneTokens={[{ id: "t2", label: "Goblin 2" }]}
      >
        <Probe onCapture={onState} />
      </TargetSelectionProvider>
    );
    expect(getLatestApi().targetedTokenIds).toEqual(["t2"]);
    expect(getLatestApi().targetedTokens.map((t) => t.id)).toEqual(["t2"]);
  });

  it("PERF-06: tick de 250ms de BoardPingsLayer não re-renderiza componente pai e limpa expirados", () => {
    const onParentRender = vi.fn();
    const onCleanupExpired = vi.fn();
    const now = Date.now();
    const pings = [{ id: "p1", kind: "ping", x: 10, y: 20, color: "#00f0ff", createdAt: now }];

    function ParentShell({ onRender }) {
      useEffect(() => {
        onRender();
      });
      return (
        <BoardPingsLayer
          pings={pings}
          serverTimeOffsetMs={0}
          onCleanupExpired={onCleanupExpired}
        />
      );
    }

    render(<ParentShell onRender={onParentRender} />);
    expect(onParentRender).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(PING_LIFETIME_MS + 500);
    });

    expect(onParentRender).toHaveBeenCalledTimes(1);
    expect(onCleanupExpired).toHaveBeenCalled();
  });

  it("U6/U6a e BoardLeftToolbar: 'Apagar Todos os Desenhos' e 'Cobrir Tudo' acionam callbacks de confirmação; excluir token no TokenModal não pede confirmação", async () => {
    const onRequestClearAll = vi.fn();
    const onRequestResetFog = vi.fn();

    function ToolbarHarness() {
      const tools = useBoardTools({ isGM: true });
      return (
        <BoardToolsContext.Provider value={tools}>
          <BoardLeftToolbar
            isGM={true}
            fogEnabled={true}
            toggleFogEnabled={vi.fn()}
            onRequestResetFogCoverAll={onRequestResetFog}
            onRequestClearAllDrawings={onRequestClearAll}
            grid={{ enabled: true, snapToGrid: true }}
            cellSizePx={64}
            handleToggleGrid={vi.fn()}
            handleToggleSnap={vi.fn()}
            handleChangeCellSize={vi.fn()}
            onOpenScenesManager={vi.fn()}
            onOpenNewTokenModal={vi.fn()}
            zoom={0.75}
            onZoomIn={vi.fn()}
            onZoomOut={vi.fn()}
            onResetCamera={vi.fn()}
          />
        </BoardToolsContext.Provider>
      );
    }

    render(<ToolbarHarness />);
    fireEvent.click(screen.getByText("Desenhar"));
    fireEvent.click(screen.getByText("Apagar Todos os Desenhos"));
    expect(onRequestClearAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Névoa"));
    fireEvent.click(screen.getByText("Cobrir Tudo"));
    expect(onRequestResetFog).toHaveBeenCalledTimes(1);

    cleanup();
    const onDelete = vi.fn(async () => {});
    const onClose = vi.fn();
    render(
      <TokenModal
        initialToken={{
          id: "tok1",
          kind: "free",
          label: "Caixa",
          layer: "tokens",
          hidden: false,
          sizeInCells: 1,
          ringColor: "#3090f0",
          showName: true,
          controlledBy: {}
        }}
        isGM={true}
        canDelete={true}
        onSave={vi.fn()}
        onDelete={onDelete}
        onClose={onClose}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByText("Remover"));
    });
    // U6: exclusão de token único não pede confirmação
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("useBoardReconciliation respeita clientVersionBlocked e reexecuta pendente após finally", async () => {
    mockRuntimeConfigState = { updateRequired: true, clientVersionBlocked: true };
    const baseProps = {
      sceneId: "sc1",
      characters: [{ id: "pc1", type: "pc", rev: 2 }],
      publicTokens: [{ id: "t1", kind: "pc", characterId: "pc1", rev: 1 }],
      hiddenTokens: [],
      tokensLoaded: true
    };

    const { rerender } = renderHook((props) => useBoardReconciliation(props), {
      initialProps: baseProps
    });
    expect(reconcilePcMock).not.toHaveBeenCalled();

    let releaseFirstRun;
    reconcilePcMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirstRun = () => resolve({ updatedCount: 1 });
        })
    );
    mockRuntimeConfigState = { updateRequired: false, clientVersionBlocked: false };

    rerender({ ...baseProps, publicTokens: [{ id: "t1", kind: "pc", characterId: "pc1", rev: 1 }] });
    expect(reconcilePcMock).toHaveBeenCalledTimes(1);

    // Nova mudança enquanto a primeira reconciliação está em voo enfileira reexecução pendente
    rerender({
      ...baseProps,
      characters: [{ id: "pc1", type: "pc", rev: 3 }]
    });
    expect(reconcilePcMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      releaseFirstRun();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(reconcilePcMock).toHaveBeenCalledTimes(2);
    expect(reconcilePcMock.mock.calls[1][0].characters[0].rev).toBe(3);
  });

  it("useDrawings filtra desenhos não autorizados em deleteDrawings, moveDrawings e rotateDrawings", async () => {
    const ownDrawing = { id: "d_own", authorId: "player1", type: "rect" };
    const foreignDrawing = { id: "d_other", authorId: "player2", type: "rect" };
    mockDrawingsFeed = [ownDrawing, foreignDrawing];

    const { result } = renderHook(() => useDrawings("sc1"));

    await act(async () => {
      const deletedCount = await result.current.deleteDrawings(["d_own", "d_other", "d_missing"]);
      expect(deletedCount).toBe(1);
    });
    expect(deleteDrawingsServiceMock).toHaveBeenCalledTimes(1);
    expect(deleteDrawingsServiceMock.mock.calls[0][0].drawingIds).toEqual(["d_own"]);

    await act(async () => {
      const blockedDel = await result.current.deleteDrawings(["d_other"]);
      expect(blockedDel).toBe(0);
    });
    expect(deleteDrawingsServiceMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.moveDrawings([ownDrawing, foreignDrawing], 10, 20);
      await result.current.rotateDrawings([ownDrawing, foreignDrawing], 45, { x: 0, y: 0 });
    });
    expect(moveDrawingsServiceMock).toHaveBeenCalledTimes(1);
    expect(moveDrawingsServiceMock.mock.calls[0][0].drawings).toEqual([ownDrawing]);
    expect(rotateDrawingsServiceMock).toHaveBeenCalledTimes(1);
    expect(rotateDrawingsServiceMock.mock.calls[0][0].drawings).toEqual([ownDrawing]);
  });

  it("TokenModal exibe 'Remover Imagem', despacha CLEAR_IMAGE e envia imageCleared: true", async () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    render(
      <TokenModal
        initialToken={{
          id: "tok_img",
          kind: "free",
          label: "Com URL",
          layer: "tokens",
          hidden: false,
          sizeInCells: 1,
          ringColor: "#3090f0",
          showName: true,
          image: { mediaId: null, url: "https://example.com/tok.png" },
          controlledBy: {}
        }}
        isGM={true}
        canDelete={true}
        onSave={onSave}
        onDelete={null}
        onClose={onClose}
      />
    );

    const urlInput = screen.getByPlaceholderText("Ou URL direta da imagem (opcional)");
    expect(urlInput.value).toBe("https://example.com/tok.png");

    fireEvent.click(screen.getByText("Remover Imagem"));
    expect(urlInput.value).toBe("");
    expect(screen.queryByText("Remover Imagem")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByText("Salvar Token"));
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        externalUrl: null,
        imageCleared: true
      }),
      null
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("BoardPingsLayer usa snapshotReceivedAtMs imediatamente e TokenSpeechBubble fecha quando elapsed >= TOTAL_BUBBLE_MS", () => {
    vi.useFakeTimers();
    const t0 = 1_000_000;
    vi.setSystemTime(t0);

    const { container, rerender } = render(
      <BoardPingsLayer pings={[]} snapshotReceivedAtMs={0} serverTimeOffsetMs={0} />
    );
    expect(container.querySelectorAll(".cp-ping-container")).toHaveLength(0);

    const expiredTs = t0;
    const snapTime = t0 + PING_LIFETIME_MS + 500;
    vi.setSystemTime(snapTime);

    // Sem esperar o tick de 250ms, snapshotReceivedAtMs descarta o ping velho e renderiza o novo imediatamente
    rerender(
      <BoardPingsLayer
        pings={[
          { id: "p_old", kind: "ping", x: 10, y: 10, color: "#ff0000", createdAt: expiredTs },
          { id: "p_new", kind: "ping", x: 120, y: 140, color: "#00f0ff", createdAt: snapTime }
        ]}
        snapshotReceivedAtMs={snapTime}
        serverTimeOffsetMs={0}
      />
    );
    const renderedPings = container.querySelectorAll(".cp-ping-container");
    expect(renderedPings).toHaveLength(1);
    expect(renderedPings[0].style.left).toBe("120px");

    cleanup();
    const mountAt = 2_000_000;
    vi.setSystemTime(mountAt);
    const { rerender: rerenderBubble } = render(
      <TokenSpeechBubble
        speechBubble={{ id: "msg_live", text: "Inicial", timestampMs: mountAt }}
      />
    );
    expect(screen.getByText("Inicial")).toBeTruthy();

    // Avança o relógio além da vida útil total e troca para mensagem cuja timestamp era válida em mountNow
    vi.setSystemTime(mountAt + SPEECH_BUBBLE_DISPLAY_MS + SPEECH_BUBBLE_FADE_MS + 100);
    rerenderBubble(
      <TokenSpeechBubble
        speechBubble={{ id: "msg_stale_after_mount", text: "Expirado Depois", timestampMs: mountAt + 50 }}
      />
    );
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.queryByText("Expirado Depois")).toBeNull();
  });

  it("useBoardCamera registra listener nativo wheel com { passive: false }, ignora overlays/Text nodes/deltaY=0 e limpa no unmount", () => {
    const addSpy = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const removeSpy = vi.spyOn(HTMLElement.prototype, "removeEventListener");

    function CameraHarness({ mounted = true }) {
      const camera = useBoardCamera({ initialZoom: 1 });
      const { bindViewport, zoom } = camera;
      const keysAttr = Object.keys(camera).join(",");
      if (!mounted) {
        return (
          <div data-testid="empty-scene" data-keys={keysAttr}>
            empty
          </div>
        );
      }
      return (
        <div ref={bindViewport} data-testid="board-viewport" data-keys={keysAttr}>
          <span data-testid="zoom-val">{zoom}</span>
          <div className="vtt-tool-flyout" data-wheel-ignore="true" data-testid="flyout">
            flyout
          </div>
          <div className="cp-modal-overlay" data-wheel-ignore="true" data-testid="modal">
            <span>texto do modal</span>
          </div>
          <textarea data-testid="text-editor" defaultValue="texto" />
        </div>
      );
    }

    try {
      const { rerender, unmount } = render(<CameraHarness mounted={false} />);
      expect(screen.getByTestId("empty-scene").dataset.keys.split(",")).not.toContain(
        "handleWheel"
      );
      expect(
        addSpy.mock.calls.filter(([evt, , opts]) => evt === "wheel" && opts?.passive === false)
      ).toHaveLength(0);

      // Montagem tardia (ex.: activeScene passa de null para uma cena ativa)
      rerender(<CameraHarness mounted={true} />);
      const viewport = screen.getByTestId("board-viewport");
      const viewportWheelRegs = addSpy.mock.calls.filter(
        ([evt], idx) => evt === "wheel" && addSpy.mock.instances[idx] === viewport
      );
      expect(viewportWheelRegs).toHaveLength(1);
      expect(viewportWheelRegs[0][2]).toEqual({ passive: false });

      const zoomInEvent = new WheelEvent("wheel", {
        deltaY: -100,
        bubbles: true,
        cancelable: true
      });
      act(() => {
        viewport.dispatchEvent(zoomInEvent);
      });
      expect(zoomInEvent.defaultPrevented).toBe(true);
      expect(Number(screen.getByTestId("zoom-val").textContent)).toBe(
        Number((1 * BOARD_ZOOM_LIMITS.WHEEL_FACTOR).toFixed(2))
      );

      // Rolagem horizontal pura (deltaY === 0) não dispara zoom-out nem preventDefault
      const beforeHorizontal = screen.getByTestId("zoom-val").textContent;
      const horizontalEvent = new WheelEvent("wheel", {
        deltaX: 48,
        deltaY: 0,
        bubbles: true,
        cancelable: true
      });
      act(() => {
        viewport.dispatchEvent(horizontalEvent);
      });
      expect(horizontalEvent.defaultPrevented).toBe(false);
      expect(screen.getByTestId("zoom-val").textContent).toBe(beforeHorizontal);

      // Wheel dentro de flyout, modal (inclusive em Text node) ou textarea não altera zoom nem chama preventDefault
      const modalTextNode = screen.getByText("texto do modal").firstChild;
      const ignoredTargets = [
        screen.getByTestId("flyout"),
        screen.getByTestId("modal"),
        modalTextNode,
        screen.getByTestId("text-editor")
      ];
      for (const target of ignoredTargets) {
        const before = screen.getByTestId("zoom-val").textContent;
        const ignoredEvent = new WheelEvent("wheel", {
          deltaY: -100,
          bubbles: true,
          cancelable: true
        });
        act(() => {
          target.dispatchEvent(ignoredEvent);
        });
        expect(ignoredEvent.defaultPrevented).toBe(false);
        expect(screen.getByTestId("zoom-val").textContent).toBe(before);
      }

      unmount();
      const viewportWheelRemovals = removeSpy.mock.calls.filter(
        ([evt], idx) => evt === "wheel" && removeSpy.mock.instances[idx] === viewport
      );
      expect(viewportWheelRemovals).toHaveLength(1);

      // Guarda global contra regressão: nenhum arquivo de src/ pode usar onWheel passivo em JSX
      const walkSrc = (dir) =>
        readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) return walkSrc(full);
          return /\.(jsx?|mjs)$/.test(entry.name) ? [full] : [];
        });
      const onWheelHits = walkSrc(path.resolve("src")).filter((file) =>
        /\bonWheel\s*=/.test(readFileSync(file, "utf8"))
      );
      expect(onWheelHits).toEqual([]);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  }, 15000);

  it("FUN-1 e FUN-8: WindowModal barra propagação de mouse/pointer e useBoardHotkeys bloqueia T/Delete/Backspace com modal aberto", () => {
    const parentMouseDown = vi.fn();
    const parentMouseMove = vi.fn();
    const parentMouseUp = vi.fn();
    const parentPointerDown = vi.fn();

    const modalView = render(
      <div
        onMouseDown={parentMouseDown}
        onMouseMove={parentMouseMove}
        onMouseUp={parentMouseUp}
        onPointerDown={parentPointerDown}
      >
        <WindowModal onClose={vi.fn()}>
          <button type="button">Botão interno</button>
        </WindowModal>
      </div>
    );

    const innerBtn = screen.getByText("Botão interno");
    fireEvent.mouseDown(innerBtn);
    fireEvent.mouseMove(innerBtn);
    fireEvent.mouseUp(innerBtn);
    fireEvent.pointerDown(innerBtn);

    expect(parentMouseDown).not.toHaveBeenCalled();
    expect(parentMouseMove).not.toHaveBeenCalled();
    expect(parentMouseUp).not.toHaveBeenCalled();
    expect(parentPointerDown).not.toHaveBeenCalled();

    const onDeleteSelected = vi.fn();
    const onToggleTargetByHotkey = vi.fn();
    const { rerender } = renderHook(
      ({ hasOpenModal }) =>
        useBoardHotkeys({
          toolMode: "select",
          hasSelection: true,
          hasOpenModal,
          onDeleteSelected,
          onToggleTargetByHotkey
        }),
      { initialProps: { hasOpenModal: true } }
    );

    fireEvent.keyDown(window, { key: "Delete" });
    fireEvent.keyDown(window, { key: "Backspace" });
    fireEvent.keyDown(window, { key: "t" });
    expect(onDeleteSelected).not.toHaveBeenCalled();
    expect(onToggleTargetByHotkey).not.toHaveBeenCalled();

    // Mesmo com hasOpenModal=false, qualquer WindowModal montado bloqueia Delete/Backspace/T globalmente.
    rerender({ hasOpenModal: false });
    fireEvent.keyDown(window, { key: "Delete" });
    fireEvent.keyDown(window, { key: "Backspace" });
    fireEvent.keyDown(window, { key: "t" });
    expect(onDeleteSelected).not.toHaveBeenCalled();
    expect(onToggleTargetByHotkey).not.toHaveBeenCalled();

    modalView.unmount();
    fireEvent.keyDown(window, { key: "Delete" });
    fireEvent.keyDown(window, { key: "t" });
    expect(onDeleteSelected).toHaveBeenCalledTimes(1);
    expect(onToggleTargetByHotkey).toHaveBeenCalledTimes(1);
  });

  it("INT-1: TokenModal envia dirtyFields e resourceDeltas e permanece aberto quando onSave falha", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("Falha ao sincronizar"))
      .mockResolvedValueOnce(undefined);
    const onClose = vi.fn();

    render(
      <TokenModal
        initialToken={{
          id: "tok_pc_1",
          kind: "pc",
          characterId: "pc1",
          label: "Pinguim",
          layer: "tokens",
          hidden: false,
          sizeInCells: 1,
          ringColor: "#3090f0",
          showName: true,
          controlledBy: { p1: true }
        }}
        linkedCharacter={{
          id: "pc1",
          type: "pc",
          defense: 12,
          resources: { hp: { current: 20, max: 25 }, mp: { current: 10, max: 15 } }
        }}
        isGM={false}
        canDelete={false}
        onSave={onSave}
        onDelete={null}
        onClose={onClose}
      />
    );

    const hpInput = screen.getByPlaceholderText("HP Atual");
    fireEvent.change(hpInput, { target: { value: "14" } });

    await act(async () => {
      fireEvent.click(screen.getByText("Salvar Token"));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Falha ao sincronizar")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByText("Salvar Token"));
    });
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        dirtyFields: { hpCurrent: true },
        resourceDeltas: { hp: -6, mp: null }
      }),
      null
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("SEG-2 e INT-11: useBoardReconciliation bloqueia reconcileSceneFogPartition sem fogLoaded ou com fogSceneKey divergente", () => {
    mockCampaignState = {
      campaignId: "camp1",
      campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc2" },
      isGM: true,
      isRealGM: true
    };
    mockAuthState = { user: { uid: "gm1", displayName: "GM" } };
    mockRuntimeConfigState = { updateRequired: false, clientVersionBlocked: false };

    const baseProps = {
      sceneId: "sc2",
      characters: [],
      publicTokens: [{ id: "npc1", kind: "npc", hidden: false }],
      hiddenTokens: [],
      tokensLoaded: true,
      fog: { enabled: true, areas: {} },
      fogLoaded: false,
      fogSceneKey: "camp1:sc1"
    };

    const { rerender } = renderHook((props) => useBoardReconciliation(props), {
      initialProps: baseProps
    });
    expect(reconcileFogMock).not.toHaveBeenCalled();

    rerender({ ...baseProps, fogLoaded: true, fogSceneKey: "camp1:sc1" });
    expect(reconcileFogMock).not.toHaveBeenCalled();

    rerender({ ...baseProps, fogLoaded: true, fogSceneKey: "camp1:sc2" });
    expect(reconcileFogMock).toHaveBeenCalledTimes(1);
  });

  it("CUS-3 e FUN-9: BoardViewport ignora clientToBoardCoords no mousemove ocioso e permite reduzir grid até 8px", () => {
    mockAuthState = { user: { uid: "gm1", displayName: "GM" } };
    mockCampaignState = {
      campaignId: "camp1",
      campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
      isGM: true,
      isRealGM: true
    };
    const onUpdateSceneGrid = vi.fn();
    const scene = {
      id: "sc1",
      name: "Mapa Teste",
      mapImage: { image: { mediaId: null, url: null }, widthPx: 1920, heightPx: 1080 },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 12 }
    };

    const { container, rerender } = render(
      <TurnPolicyProvider isRealGM isGM turnState={{ active: false }}>
        <TargetSelectionProvider sceneId="sc1" sceneTokens={[]} tokensLoaded>
          <BoardViewport
            activeScene={scene}
            campaignId="camp1"
            isGM
            onUpdateSceneGrid={onUpdateSceneGrid}
          />
        </TargetSelectionProvider>
      </TurnPolicyProvider>
    );

    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    rectSpy.mockClear();

    const viewportEl = container.firstElementChild;
    fireEvent.mouseMove(viewportEl, { clientX: 250, clientY: 180 });
    expect(rectSpy).not.toHaveBeenCalled();
    rectSpy.mockRestore();

    // FUN-9: G- reduz de 12px até o piso MIN_GRID_CELL_SIZE_PX (8px)
    fireEvent.click(screen.getByText("Névoa").closest("button"));
    fireEvent.click(screen.getByRole("button", { name: "G-" }));
    expect(onUpdateSceneGrid).toHaveBeenLastCalledWith("sc1", {
      grid: expect.objectContaining({ cellSizePx: 8 })
    });

    rerender(
      <TurnPolicyProvider isRealGM isGM turnState={{ active: false }}>
        <TargetSelectionProvider sceneId="sc1" sceneTokens={[]} tokensLoaded>
          <BoardViewport
            activeScene={{
              ...scene,
              grid: { ...scene.grid, cellSizePx: 8 }
            }}
            campaignId="camp1"
            isGM
            onUpdateSceneGrid={onUpdateSceneGrid}
          />
        </TargetSelectionProvider>
      </TurnPolicyProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "G-" }));
    expect(onUpdateSceneGrid).toHaveBeenLastCalledWith("sc1", {
      grid: expect.objectContaining({ cellSizePx: 8 })
    });
  });

  it("Fase 9 (BoardViewport): pan da câmera não re-renderiza React.memo(TokenSprite)", () => {
    mockAuthState = { user: { uid: "gm1", displayName: "GM" } };
    mockCampaignState = {
      campaignId: "camp1",
      campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
      isGM: true,
      isRealGM: true
    };
    const scene = {
      id: "sc1",
      name: "Mapa Pan",
      mapImage: { image: { mediaId: null, url: null }, widthPx: 1920, heightPx: 1080 },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 64 }
    };
    const token = {
      id: "tok_pan_1",
      kind: "npc",
      ownerId: "gm1",
      controlledBy: {},
      layer: "tokens",
      hidden: false,
      label: "Pinguim",
      image: { mediaId: "med_tok_pan", url: null },
      x: 128,
      y: 128,
      sizeInCells: 1,
      rotation: 0,
      ringColor: "#3090f0",
      showName: true,
      bars: { hpCurrent: 10, hpMax: 10 },
      rev: 1
    };
    const tokensApi = {
      tokens: [token],
      publicTokens: [token],
      hiddenTokens: [],
      loaded: true,
      canControl: () => true,
      createFreeToken: vi.fn(),
      moveToken: vi.fn(),
      updateTokenEditable: vi.fn(),
      updateTokenAdmin: vi.fn(),
      adjustTokenResource: vi.fn(),
      setTokenVisibility: vi.fn(),
      removeToken: vi.fn(),
      uploadTokenMedia: vi.fn()
    };

    useMediaUrlMock.mockClear();

    const { container } = render(
      <TurnPolicyProvider isRealGM isGM turnState={{ active: false }}>
        <TargetSelectionProvider sceneId="sc1" sceneTokens={[token]} tokensLoaded>
          <BoardViewport
            activeScene={scene}
            campaignId="camp1"
            isGM
            tokensApi={tokensApi}
            secretsByTokenId={{}}
            fogApi={{ fog: { enabled: false, areas: {} }, loaded: true }}
          />
        </TargetSelectionProvider>
      </TurnPolicyProvider>
    );

    const countTokenRenders = () =>
      useMediaUrlMock.mock.calls.filter((call) => call[0] === "med_tok_pan").length;
    const initialRenders = countTokenRenders();
    expect(initialRenders).toBeGreaterThanOrEqual(1);

    // Inicia pan (botão esquerdo no fundo da cena) e move várias vezes
    const viewportEl = container.firstElementChild;
    const boardSurfaceEl = viewportEl.querySelector('[style*="translate("]');
    expect(boardSurfaceEl).toBeTruthy();
    expect(boardSurfaceEl.style.transform).toContain("translate(0px, 0px)");

    fireEvent.mouseDown(viewportEl, { button: 0, clientX: 400, clientY: 300 });
    fireEvent.mouseMove(viewportEl, { clientX: 450, clientY: 320 });
    fireEvent.mouseMove(viewportEl, { clientX: 520, clientY: 360 });
    fireEvent.mouseMove(viewportEl, { clientX: 600, clientY: 410 });
    fireEvent.mouseUp(viewportEl, { clientX: 600, clientY: 410 });

    expect(boardSurfaceEl.style.transform).toContain("translate(200px, 110px)");
    expect(countTokenRenders()).toBe(initialRenders);
  });
});
