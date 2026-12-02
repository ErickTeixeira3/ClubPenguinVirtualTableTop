// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANVAS_TOOL_GROUPS,
  CANVAS_TOOL_IDS,
  createCanvasToolRegistry,
  getDrawToolIcon,
  getToolStrategy,
  getToolsByGroup,
  isToolInGroup,
  resolveBoardCursor
} from "../../../src/components/canvas/toolRegistry.js";
import { useBoardInteractions } from "../../../src/components/canvas/useBoardInteractions.js";
import JournalSidebar from "../../../src/components/journal/JournalSidebar.jsx";
import {
  JournalSidebarContext,
  useJournalSidebar
} from "../../../src/components/journal/JournalSidebarContext.js";
import { useCombatActorResolution } from "../../../src/hooks/useCombatActorResolution.js";
import { useSheetModalProps } from "../../../src/hooks/useSheetModalProps.js";

vi.mock("../../../src/hooks/useMediaUrl", () => ({
  useMediaUrl: () => ({ url: null, loading: false, metadata: null })
}));

afterEach(() => {
  cleanup();
});

describe("ARQ-4 — Canvas Tool Strategy/Registry (toolRegistry.js)", () => {
  it("resolve estratégias padrão, grupos, ícones, cursores e fallback seguro para 'move'", () => {
    expect(getToolStrategy(CANVAS_TOOL_IDS.MOVE).allowsTokenInteraction).toBe(true);
    expect(getToolStrategy("ferramenta_desconhecida").id).toBe(CANVAS_TOOL_IDS.MOVE);

    expect(getToolsByGroup(CANVAS_TOOL_GROUPS.DRAW).map((t) => t.id)).toEqual([
      CANVAS_TOOL_IDS.DRAW_PENCIL,
      CANVAS_TOOL_IDS.DRAW_CIRCLE,
      CANVAS_TOOL_IDS.DRAW_RECT,
      CANVAS_TOOL_IDS.DRAW_SELECT,
      CANVAS_TOOL_IDS.DRAW_TEXT
    ]);
    expect(getToolsByGroup(CANVAS_TOOL_GROUPS.FOG).map((t) => t.id)).toEqual([
      CANVAS_TOOL_IDS.FOG_REVEAL,
      CANVAS_TOOL_IDS.FOG_HIDE
    ]);

    expect(isToolInGroup(CANVAS_TOOL_IDS.DRAW_RECT, CANVAS_TOOL_GROUPS.DRAW)).toBe(true);
    expect(isToolInGroup(CANVAS_TOOL_IDS.FOG_HIDE, CANVAS_TOOL_GROUPS.FOG)).toBe(true);
    expect(isToolInGroup(CANVAS_TOOL_IDS.MOVE, CANVAS_TOOL_GROUPS.DRAW)).toBe(false);

    expect(getDrawToolIcon(CANVAS_TOOL_IDS.DRAW_SELECT)).toBe("⬚");
    expect(getDrawToolIcon(CANVAS_TOOL_IDS.DRAW_TEXT)).toBe("🔤");
    expect(getDrawToolIcon(CANVAS_TOOL_IDS.MOVE)).toBe("✏️");

    expect(resolveBoardCursor({ toolMode: CANVAS_TOOL_IDS.MEASURE })).toBe("crosshair");
    expect(resolveBoardCursor({ toolMode: CANVAS_TOOL_IDS.MOVE, isAimingMode: true })).toBe(
      "crosshair"
    );
    expect(resolveBoardCursor({ toolMode: CANVAS_TOOL_IDS.MOVE, panningCamera: true })).toBe(
      "grabbing"
    );
    expect(resolveBoardCursor({ toolMode: CANVAS_TOOL_IDS.MOVE })).toBe("grab");
  });

  it("executa onMouseDown/onHotkey por estratégia e permite registrar ferramentas customizadas", () => {
    const beginFogRect = vi.fn();
    const fogStrategy = getToolStrategy(CANVAS_TOOL_IDS.FOG_REVEAL);
    expect(fogStrategy.onMouseDown({ isGM: false, beginFogRect }, { button: 0 }, { x: 1, y: 2 })).toBe(false);
    expect(beginFogRect).not.toHaveBeenCalled();
    expect(fogStrategy.onMouseDown({ isGM: true, beginFogRect }, { button: 0 }, { x: 1, y: 2 })).toBe(true);
    expect(beginFogRect).toHaveBeenCalledWith("reveal", { x: 1, y: 2 });

    const onSelectOrCycleCone = vi.fn();
    const onSelectMeasureLine = vi.fn();
    const onSelectMeasureCircle = vi.fn();
    const measureStrategy = getToolStrategy(CANVAS_TOOL_IDS.MEASURE);
    expect(measureStrategy.onHotkey("c", { onSelectOrCycleCone })).toBe(true);
    expect(measureStrategy.onHotkey("1", { onSelectMeasureLine })).toBe(true);
    expect(measureStrategy.onHotkey("o", { onSelectMeasureCircle })).toBe(true);
    expect(measureStrategy.onHotkey("z", {})).toBe(false);
    expect(onSelectOrCycleCone).toHaveBeenCalledTimes(1);
    expect(onSelectMeasureLine).toHaveBeenCalledTimes(1);
    expect(onSelectMeasureCircle).toHaveBeenCalledTimes(1);

    const onCustomDown = vi.fn(() => true);
    const customRegistry = createCanvasToolRegistry([
      {
        id: "draw_arrow",
        group: CANVAS_TOOL_GROUPS.DRAW,
        label: "Seta",
        icon: "➡️",
        cursor: "crosshair",
        supportsColorPicker: true,
        supportsStrokeWidth: true,
        onMouseDown: onCustomDown
      }
    ]);
    expect(customRegistry.has("draw_arrow")).toBe(true);
    expect(getDrawToolIcon("draw_arrow", customRegistry)).toBe("➡️");
    expect(resolveBoardCursor({ toolMode: "draw_arrow" }, customRegistry)).toBe("crosshair");
    expect(getToolStrategy("draw_arrow", customRegistry).onMouseDown({}, { button: 0 }, { x: 5, y: 6 })).toBe(true);
    expect(onCustomDown).toHaveBeenCalledTimes(1);
  });
});

describe("ARQ-3 — useSheetModalProps compartilhado entre MainApp e StandaloneSheetApp", () => {
  it("retorna null sem personagem e monta contrato consistente com estabilidade referencial", () => {
    const actions = {
      updateCharacter: vi.fn(),
      renameCharacter: vi.fn(),
      updateCharacterResource: vi.fn(),
      addCharacterEntry: vi.fn(),
      updateCharacterEntry: vi.fn(),
      removeCharacterEntry: vi.fn(),
      reorderCharacterEntries: vi.fn(),
      setCharacterHotbarSlot: vi.fn(),
      shareCharacter: vi.fn(),
      transferCharacter: vi.fn(),
      consumeCharacterItem: vi.fn(),
      pullCompendiumEntry: vi.fn(),
      uploadCharacterImage: vi.fn()
    };
    const onClose = vi.fn();
    const onExecuteRoll = vi.fn();
    const onPingSkill = vi.fn();
    const onStartAoeDemarcate = vi.fn();
    const onChangeRollVisibility = vi.fn();
    const character = { id: "char_1", name: "Pingu" };

    const { result, rerender } = renderHook((props) => useSheetModalProps(props), {
      initialProps: {
        character: null,
        campaignId: "camp_1",
        characterActions: actions
      }
    });
    expect(result.current).toBeNull();

    const mainInput = {
      character,
      campaignId: "camp_1",
      members: [],
      compendiumEntries: [],
      canEdit: true,
      isGM: false,
      rollVisibility: "public",
      onChangeRollVisibility,
      characterActions: actions,
      onExecuteRoll,
      onPingSkill,
      onSpawnTokenOnMap: null,
      onStartAoeDemarcate,
      onClose
    };
    rerender(mainInput);
    const firstResult = result.current;
    expect(firstResult.character).toBe(character);
    expect(firstResult.onSetHotbarSlot).toBe(actions.setCharacterHotbarSlot);
    expect(firstResult.onClose).toBe(onClose);
    expect(firstResult.isStandaloneWindow).toBeUndefined();

    rerender({ ...mainInput });
    expect(result.current).toBe(firstResult);

    rerender({ ...mainInput, onClose: undefined, isStandaloneWindow: true });
    expect(result.current.isStandaloneWindow).toBe(true);
    expect(result.current.onClose).toBeUndefined();
  });
});

describe("ARQ-3 — JournalSidebarContext", () => {
  it("lança erro fora do provider e renderiza JournalSidebar + FolderTree sem repasse de props", () => {
    expect(() => renderHook(() => useJournalSidebar())).toThrow(/JournalSidebarContext/);

    const onSelectNote = vi.fn();
    const onStartNewCard = vi.fn();
    const contextValue = {
      leftPanelCollapsed: false,
      searchQuery: "",
      onChangeSearchQuery: vi.fn(),
      onStartNewCard,
      onCollapsePanel: vi.fn(),
      isGM: true,
      activeScopeTab: "gm",
      totalNotesCount: 1,
      selectedPlayerUid: "gm1",
      playersList: [{ uid: "gm1", displayName: "Mestre" }],
      onChangeScopeTab: vi.fn(),
      onChangeSelectedPlayerUid: vi.fn(),
      scopedNotes: [
        {
          id: "note_1",
          title: "Ilha Gelada",
          noteType: "location",
          scope: "gm",
          folderId: "folder_1"
        }
      ],
      accessibleFolders: [
        {
          id: "folder_1",
          name: "Locais Secretos",
          noteType: "location",
          scope: "gm",
          parentId: null,
          ownerId: "gm1"
        }
      ],
      scopeFilterContext: {
        activeScopeTab: "gm",
        isGM: true,
        selectedPlayerUid: "gm1",
        currentUserId: "gm1"
      },
      campaignId: "camp_1",
      collapsedCategories: {},
      onToggleCategory: vi.fn(),
      collapsedFolders: {},
      onToggleFolder: vi.fn(),
      editingNoteId: null,
      onSelectNote,
      newFolderTarget: null,
      newFolderNameInput: "",
      onChangeNewFolderName: vi.fn(),
      onSubmitNewFolder: vi.fn(),
      onCancelNewFolder: vi.fn(),
      onStartNewSubfolder: vi.fn(),
      renamingFolderId: null,
      renameFolderInput: "",
      onStartRenameFolder: vi.fn(),
      onChangeRenameFolder: vi.fn(),
      onSubmitRenameFolder: vi.fn(),
      onCancelRenameFolder: vi.fn(),
      onStartNewCardInFolder: vi.fn(),
      onDeleteFolder: vi.fn(),
      canEditFolderNode: () => true,
      canDeleteFolderNode: () => true,
      canMoveFolderNode: () => true,
      draggedNoteId: null,
      draggedFolderId: null,
      dragOverTargetKey: null,
      onDragEnterFolder: vi.fn(),
      onDragOverTarget: vi.fn(),
      onDragLeaveTarget: vi.fn(),
      onDropOnFolder: vi.fn(),
      onDragStartNote: vi.fn(),
      onDragStartFolder: vi.fn(),
      onDragEndAll: vi.fn()
    };

    render(
      <JournalSidebarContext.Provider value={contextValue}>
        <JournalSidebar />
      </JournalSidebarContext.Provider>
    );

    expect(screen.getByText("Locais Secretos")).toBeTruthy();
    fireEvent.click(screen.getByText("Ilha Gelada"));
    expect(onSelectNote).toHaveBeenCalledWith(contextValue.scopedNotes[0]);

    fireEvent.click(screen.getByTitle("Criar Novo Card"));
    expect(onStartNewCard).toHaveBeenCalledTimes(1);
  });
});

describe("ARQ-3 — useCombatActorResolution (decomposição de CombatActionsProvider)", () => {
  it("respeita a precedência de resolução de personagem ativo e resolve token corretamente", () => {
    const charOwn = { id: "char_own", ownerId: "p1", name: "Próprio" };
    const charToken = { id: "char_tok", ownerId: "p1", name: "Do Token" };
    const charStandalone = { id: "char_sa", ownerId: "p1", name: "Destacada" };
    const characters = [charOwn, charToken, charStandalone];
    const tokenA = {
      id: "tok_a",
      kind: "pc",
      characterId: "char_tok",
      ownerId: "p1",
      controlledBy: { p1: true }
    };
    const tokenDup1 = { id: "tok_d1", kind: "npc", characterId: "char_own", ownerId: "gm1" };
    const tokenDup2 = { id: "tok_d2", kind: "npc", characterId: "char_own", ownerId: "gm1" };

    const { result, rerender } = renderHook(
      (props) => useCombatActorResolution(props),
      {
        initialProps: {
          characters,
          liveTokens: [tokenA, tokenDup1, tokenDup2],
          selectedTokenOnBoard: tokenA,
          openCharacterId: "char_own",
          standaloneSheetId: "char_sa",
          myActiveCharacterId: "char_own",
          canEditCharacter: () => true,
          user: { uid: "p1" },
          isGM: false
        }
      }
    );

    expect(result.current.activeCharacter).toBe(charStandalone);
    expect(result.current.resolveActorToken(charToken)).toBe(tokenA);
    // Múltiplos tokens da mesma ficha sem seleção/preferência retornam null (ambiguidade)
    expect(result.current.resolveActorToken(charOwn)).toBeNull();
    expect(result.current.resolveActorToken(charOwn, "tok_d2")).toBe(tokenDup2);

    rerender({
      characters,
      liveTokens: [tokenA],
      selectedTokenOnBoard: tokenA,
      openCharacterId: "char_own",
      standaloneSheetId: null,
      myActiveCharacterId: "char_own",
      canEditCharacter: () => true,
      user: { uid: "p1" },
      isGM: false
    });
    expect(result.current.activeCharacter).toBe(charToken);
  });
});

function createBoardInteractionHarness(overrides = {}) {
  const panStartRef = { current: { moved: false, pingFired: false, boardX: 0, boardY: 0 } };
  const camera = {
    panningCamera: false,
    panStartRef,
    clientToBoardCoords: vi.fn((x, y) => ({ x, y })),
    startPan: vi.fn((_cx, _cy, pt) => {
      panStartRef.current = { moved: false, pingFired: false, boardX: pt.x, boardY: pt.y };
    }),
    movePan: vi.fn(),
    endPan: vi.fn()
  };
  const drag = {
    draggingToken: null,
    updateTokenDrag: vi.fn(() => false),
    finishTokenDrag: vi.fn()
  };
  const snowballs = {
    throwSnowball: vi.fn(),
    emitRipplePing: vi.fn()
  };
  const tools = {
    toolMode: CANVAS_TOOL_IDS.MOVE,
    effectiveLayer: "tokens",
    measureShape: "line",
    coneAngle: 60,
    drawColor: "#ffcc00",
    drawWidth: 4,
    drawFontSize: 24,
    shapeHasFill: false,
    shapeFillColor: "#ffffff",
    setOpenFlyout: vi.fn(),
    ...(overrides.tools || {})
  };
  return {
    isGM: true,
    tools,
    camera,
    drag,
    aoe: { aoePreview: null, computePreviewAt: vi.fn(), updateAoeMousePos: vi.fn() },
    snowballs,
    aoeDemarcateConfig: null,
    onCloseAoeDemarcate: vi.fn(),
    snowballAimActive: false,
    tokens: [],
    renderedTokens: [],
    drawings: [],
    canControlToken: () => true,
    canDeleteToken: () => true,
    canEditDrawing: () => true,
    addStroke: vi.fn(async () => ({ id: "st_1" })),
    addShape: vi.fn(async () => ({ id: "sh_1" })),
    addTextItem: vi.fn(async () => ({ id: "tx_1" })),
    updateTextItem: vi.fn(async () => ({ text: "ok" })),
    deleteDrawings: vi.fn(async () => 1),
    moveDrawings: vi.fn(async () => {}),
    rotateDrawings: vi.fn(async () => {}),
    addFogArea: vi.fn(async () => ({ id: "fg_1" })),
    removeToken: vi.fn(async () => {}),
    cellSizePx: 64,
    selectedTokenIds: [],
    setSelectedTokenIds: vi.fn(),
    captureTokensAsTargets: vi.fn(),
    ...overrides,
    ...(overrides.tools ? { tools } : {})
  };
}

describe("ARQ-3 / ARQ-4 — useBoardInteractions (ciclo de ponteiro, Shift-seleção, texto inline e estratégias)", () => {
  it("limpa draftShapeRef/selectionStartRef/fogStartRef em clique rápido sem travar mousemove posterior", async () => {
    const props = createBoardInteractionHarness({
      tools: { toolMode: CANVAS_TOOL_IDS.DRAW_RECT }
    });
    const { result, rerender } = renderHook((p) => useBoardInteractions(p), {
      initialProps: props
    });

    // mousedown + mouseup no mesmo tick (antes do estado draftShape refletir no closure)
    await act(async () => {
      result.current.handleBoardMouseDown({ button: 0, clientX: 20, clientY: 30 });
      await result.current.handleBoardMouseUp({ button: 0 });
    });

    act(() => {
      result.current.handleBoardMouseMove({ clientX: 200, clientY: 220 });
    });
    expect(result.current.draftShape).toBeNull();
    expect(props.addShape).not.toHaveBeenCalled();

    // Mesmo cenário para fog_reveal
    const fogProps = { ...props, tools: { ...props.tools, toolMode: CANVAS_TOOL_IDS.FOG_REVEAL } };
    rerender(fogProps);
    await act(async () => {
      result.current.handleBoardMouseDown({ button: 0, clientX: 10, clientY: 10 });
      await result.current.handleBoardMouseUp({ button: 0 });
    });
    act(() => {
      result.current.handleBoardMouseMove({ clientX: 150, clientY: 150 });
    });
    expect(result.current.draftFogRect).toBeNull();
    expect(props.addFogArea).not.toHaveBeenCalled();
  });

  it("preserva seleção anterior ao arrastar caixa com Shift em draw_select", async () => {
    const drawingA = { id: "d_a", type: "rect", layer: "tokens", x: 10, y: 10, w: 30, h: 30 };
    const drawingB = { id: "d_b", type: "rect", layer: "tokens", x: 100, y: 100, w: 30, h: 30 };
    const props = createBoardInteractionHarness({
      tools: { toolMode: CANVAS_TOOL_IDS.DRAW_SELECT },
      drawings: [drawingA, drawingB]
    });
    const { result } = renderHook(() => useBoardInteractions(props));

    act(() => {
      result.current.setSelectedDrawingIds(["d_a"]);
    });

    act(() => {
      result.current.handleBoardMouseDown({ button: 0, shiftKey: true, clientX: 90, clientY: 90 });
    });
    act(() => {
      result.current.handleBoardMouseMove({ clientX: 140, clientY: 140 });
    });
    await act(async () => {
      await result.current.handleBoardMouseUp({ button: 0 });
    });

    expect(result.current.selectedDrawingIds).toEqual(["d_a", "d_b"]);
  });

  it("mantém o editor de texto inline aberto quando addTextItem/updateTextItem retorna null (falha de validação SEG-6)", async () => {
    const addTextItem = vi.fn(async () => null);
    const props = createBoardInteractionHarness({
      tools: { toolMode: CANVAS_TOOL_IDS.DRAW_TEXT },
      addTextItem
    });
    const { result } = renderHook(() => useBoardInteractions(props));

    act(() => {
      result.current.handleBoardMouseDown({ button: 0, clientX: 50, clientY: 60 });
    });
    act(() => {
      result.current.setInlineTextEditor((prev) => ({
        ...prev,
        text: "Texto longo rejeitado"
      }));
    });

    await act(async () => {
      await result.current.handleSaveInlineText();
    });
    expect(addTextItem).toHaveBeenCalledTimes(1);
    expect(result.current.inlineTextEditor?.text).toBe("Texto longo rejeitado");

    addTextItem.mockResolvedValueOnce({ id: "tx_ok" });
    await act(async () => {
      await result.current.handleSaveInlineText();
    });
    expect(result.current.inlineTextEditor).toBeNull();
  });

  it("executa ping por clique longo (750ms), fixa régua de círculo com token e delega onMouseMove/onMouseUp de estratégia customizada", async () => {
    vi.useFakeTimers();
    try {
      const props = createBoardInteractionHarness({
        tools: { toolMode: CANVAS_TOOL_IDS.MOVE }
      });
      const { result, rerender } = renderHook((p) => useBoardInteractions(p), {
        initialProps: props
      });

      act(() => {
        result.current.handleBoardMouseDown({ button: 0, clientX: 80, clientY: 90 });
      });
      act(() => {
        vi.advanceTimersByTime(750);
      });
      expect(props.snowballs.emitRipplePing).toHaveBeenCalledWith({ x: 80, y: 90 });

      await act(async () => {
        await result.current.handleBoardMouseUp({ button: 0 });
      });
      expect(props.camera.endPan).toHaveBeenCalled();

      // Régua de círculo contendo token fica travada (locked: true) no mouseup
      const measureProps = createBoardInteractionHarness({
        tools: { toolMode: CANVAS_TOOL_IDS.MEASURE, measureShape: "circle" },
        renderedTokens: [{ id: "tok_in", x: 100, y: 100, sizeInCells: 1 }]
      });
      rerender(measureProps);
      act(() => {
        result.current.handleBoardMouseDown({ button: 0, clientX: 100, clientY: 100 });
      });
      act(() => {
        result.current.handleBoardMouseMove({ clientX: 200, clientY: 100 });
      });
      await act(async () => {
        await result.current.handleBoardMouseUp({ button: 0 });
      });
      expect(result.current.activeMeasureLine?.locked).toBe(true);

      // Estratégia customizada com onMouseDown + onMouseMove + onMouseUp
      const onCustomDown = vi.fn(() => true);
      const onCustomMove = vi.fn(() => true);
      const onCustomUp = vi.fn();
      const customRegistry = createCanvasToolRegistry([
        {
          id: "draw_arrow",
          group: CANVAS_TOOL_GROUPS.DRAW,
          label: "Seta",
          icon: "➡️",
          cursor: "crosshair",
          onMouseDown: onCustomDown,
          onMouseMove: onCustomMove,
          onMouseUp: onCustomUp
        }
      ]);
      const customProps = createBoardInteractionHarness({
        tools: { toolMode: "draw_arrow" },
        toolRegistry: customRegistry
      });
      rerender(customProps);
      act(() => {
        result.current.handleBoardMouseDown({ button: 0, clientX: 10, clientY: 20 });
        result.current.handleBoardMouseMove({ clientX: 40, clientY: 50 });
      });
      await act(async () => {
        await result.current.handleBoardMouseUp({ button: 0 });
      });
      expect(onCustomDown).toHaveBeenCalledTimes(1);
      expect(onCustomMove).toHaveBeenCalledTimes(1);
      expect(onCustomUp).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
