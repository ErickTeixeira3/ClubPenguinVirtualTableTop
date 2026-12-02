import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { useCampaign } from "../../contexts/CampaignContext";
import { useTargetSelection } from "../../contexts/TargetSelectionContext.js";
import {
  DEFAULT_CELL_SIZE_PX,
  DEFAULT_MAP_DIMENSIONS,
  LAYER_NAMES,
  MIN_GRID_CELL_SIZE_PX
} from "../../domain/constants.js";
import { DEFAULT_GRID_CONFIG } from "../../domain/defaults.js";
import { isTokenVisibleUnderFog } from "../../engines/fog/index.js";
import { useDrawings } from "../../hooks/useDrawings.js";
import { useMediaUrl } from "../../hooks/useMediaUrl";
import { usePings } from "../../hooks/usePings.js";
import CPButton from "../ui/CPButton.jsx";
import BoardAoeTemplateLayer from "./BoardAoeTemplateLayer.jsx";
import { BOARD_Z_LAYERS } from "./boardConstants.js";
import BoardDrawingsLayer from "./BoardDrawingsLayer.jsx";
import BoardHud, { BoardMeasureBadge } from "./BoardHud.jsx";
import BoardLeftToolbar from "./BoardLeftToolbar.jsx";
import BoardModals from "./BoardModals.jsx";
import BoardPingsLayer from "./BoardPingsLayer.jsx";
import BoardSelectionOverlay, {
  BoardGridLayer
} from "./BoardSelectionOverlay.jsx";
import BoardTextEditor from "./BoardTextEditor.jsx";
import { BoardToolsContext } from "./BoardToolsContext.js";
import FogOfWarCanvas from "./FogOfWarCanvas.jsx";
import TokenSprite from "./TokenSprite.jsx";
import { getToolStrategy, resolveBoardCursor } from "./toolRegistry.js";
import { useAoeDemarcation } from "./useAoeDemarcation.js";
import { useBoardCamera } from "./useBoardCamera.js";
import { useBoardHotkeys } from "./useBoardHotkeys.js";
import { useBoardInteractions } from "./useBoardInteractions.js";
import { useBoardTokenActions } from "./useBoardTokenActions.js";
import { useBoardTools } from "./useBoardTools.js";
import { useSnowballProjectiles } from "./useSnowballProjectiles.js";
import { useTokenDrag } from "./useTokenDrag.js";
import { useTokenSpeech } from "./useTokenSpeech.js";

const EMPTY_TOKENS_API = Object.freeze({
  tokens: [],
  canControl: () => false,
  createFreeToken: async () => null,
  moveToken: async () => {},
  updateTokenEditable: async () => null,
  updateTokenAdmin: async () => null,
  adjustTokenResource: async () => null,
  setTokenVisibility: async () => null,
  uploadTokenMedia: async () => null,
  removeToken: async () => {}
});

const EMPTY_FOG_API = Object.freeze({
  fog: { enabled: false, areas: {}, updatedAt: null },
  toggleFogEnabled: async () => {},
  addFogArea: async () => null,
  resetFogCoverAll: async () => {},
  isPointRevealed: () => true
});

export default function BoardViewport({
  activeScene,
  campaignId,
  members = [],
  isGM,
  messages = [],
  activeCharacter = null,
  allCharacters = [],
  tokensApi = EMPTY_TOKENS_API,
  secretsByTokenId = {},
  fogApi = EMPTY_FOG_API,
  onUpdateSceneGrid,
  onOpenScenesManager,
  onSelectedTokenChange,
  aoeDemarcateConfig = null,
  onCloseAoeDemarcate,
  snowballAimActive = false,
  onDeactivateSnowballAim,
  onSyncTokenToCharacter,
  onAdjustPcResource
}) {
  const { user } = useAuth();
  const { campaign } = useCampaign();
  const boardSurfaceRef = useRef(null);

  const sceneId = activeScene?.id || null;
  const mediaId = activeScene?.mapImage?.image?.mediaId ?? null;
  const externalUrl = activeScene?.mapImage?.image?.url ?? null;
  const { url: mapUrl, loading: mapLoading } = useMediaUrl(
    mediaId,
    externalUrl,
    campaignId
  );

  const {
    tokens = [],
    canControl: canControlToken,
    createFreeToken,
    moveToken,
    updateTokenEditable,
    updateTokenAdmin,
    adjustTokenResource,
    setTokenVisibility,
    uploadTokenMedia,
    removeToken
  } = tokensApi;

  const { fog, toggleFogEnabled, addFogArea, resetFogCoverAll } = fogApi;
  const fogEnabled = Boolean(fog?.enabled);

  const {
    drawings,
    canEditDrawing,
    addStroke,
    addShape,
    addTextItem,
    updateTextItem,
    deleteDrawings,
    clearAllDrawings,
    moveDrawings,
    rotateDrawings
  } = useDrawings(sceneId);

  const {
    pings,
    snapshotReceivedAtMs,
    serverTimeOffsetMs,
    sendPing,
    cleanupExpiredPings
  } = usePings(sceneId);

  const { targetedTokenIds, toggleTarget, setTargetIds, isTargeted } =
    useTargetSelection();

  const widthPx =
    activeScene?.mapImage?.widthPx || DEFAULT_MAP_DIMENSIONS.widthPx;
  const heightPx =
    activeScene?.mapImage?.heightPx || DEFAULT_MAP_DIMENSIONS.heightPx;
  const grid = useMemo(
    () => ({
      ...DEFAULT_GRID_CONFIG,
      ...(activeScene?.grid || {})
    }),
    [activeScene?.grid]
  );
  const cellSizePx = Math.max(
    MIN_GRID_CELL_SIZE_PX,
    Number(grid.cellSizePx) || DEFAULT_CELL_SIZE_PX
  );

  const tools = useBoardTools({ isGM });
  const cameraResult = useBoardCamera({
    boardSurfaceRef,
    widthPx,
    heightPx
  });
  const { bindViewport, ...camera } = cameraResult;
  const clientToBoardCoords = cameraResult.clientToBoardCoords;

  const [selectedTokenIds, setSelectedTokenIds] = useState([]);
  const [confirmAction, setConfirmAction] = useState(null); // "clearDrawings" | "resetFog" | null

  const hoveredTokenRef = useRef(null);
  const lastClickedTokenRef = useRef(null);

  const isAimingMode = Boolean(aoeDemarcateConfig || snowballAimActive);
  const currentUid = user?.uid || null;

  const drag = useTokenDrag({
    tokens,
    selectedTokenIds,
    effectiveLayer: tools.effectiveLayer,
    toolMode: tools.toolMode,
    isGM,
    canControlToken,
    grid,
    cellSizePx,
    widthPx,
    heightPx,
    moveToken
  });
  const startTokenDrag = drag.startTokenDrag;

  const tokenActions = useBoardTokenActions({
    tokens,
    allCharacters,
    secretsByTokenId,
    isGM,
    currentUid,
    fogEnabled,
    effectiveLayer: tools.effectiveLayer,
    widthPx,
    heightPx,
    cellSizePx,
    grid,
    snapCoordinate: drag.snapCoordinate,
    canControlToken,
    createFreeToken,
    updateTokenEditable,
    updateTokenAdmin,
    adjustTokenResource,
    setTokenVisibility,
    uploadTokenMedia,
    onSyncTokenToCharacter,
    onAdjustPcResource
  });

  // Tokens renderizados (visíveis + posições em arraste). SEG-09: AoE e régua usam só esta lista.
  const renderedTokens = useMemo(() => {
    return tokens
      .map((t) => {
        if (drag.draggingToken?.initialPositions?.[t.id]) {
          const dx = drag.draggingTokensDelta ? drag.draggingTokensDelta.dx : 0;
          const dy = drag.draggingTokensDelta ? drag.draggingTokensDelta.dy : 0;
          const pos = drag.draggingToken.initialPositions[t.id];
          const tokenSizePx = (pos.sizeInCells || 1) * cellSizePx;
          return {
            ...t,
            x: Math.max(0, Math.min(widthPx - tokenSizePx, pos.x + dx)),
            y: Math.max(0, Math.min(heightPx - tokenSizePx, pos.y + dy))
          };
        }
        return t;
      })
      .filter((t) =>
        isTokenVisibleUnderFog(t, {
          fogState: fog,
          cellSizePx,
          gmId: campaign?.gmId || null,
          isGM,
          canControl: canControlToken(t)
        })
      );
  }, [
    tokens,
    drag.draggingToken,
    drag.draggingTokensDelta,
    cellSizePx,
    widthPx,
    heightPx,
    fog,
    campaign?.gmId,
    isGM,
    canControlToken
  ]);

  const aoe = useAoeDemarcation({
    aoeDemarcateConfig,
    renderedTokens,
    selectedTokenIds,
    activeCharacter,
    cellSizePx
  });

  const snowballs = useSnowballProjectiles({
    tokens: renderedTokens,
    selectedTokenIds,
    activeCharacter,
    isGM,
    drawColor: tools.drawColor,
    cellSizePx,
    snowballAimActive,
    sendPing,
    onDeactivateSnowballAim
  });

  const { getTokenSpeech } = useTokenSpeech(messages);

  const captureTokensAsTargets = useCallback(
    (tokensToCapture) => {
      const incomingIds = (tokensToCapture || [])
        .map((t) => t.id)
        .filter(Boolean);
      const merged = Array.from(new Set([...targetedTokenIds, ...incomingIds]));
      setTargetIds(merged);
    },
    [targetedTokenIds, setTargetIds]
  );

  const interactions = useBoardInteractions({
    isGM,
    tools,
    camera,
    drag,
    aoe,
    snowballs,
    aoeDemarcateConfig,
    onCloseAoeDemarcate,
    snowballAimActive,
    tokens,
    renderedTokens,
    drawings,
    canControlToken,
    canDeleteToken: tokenActions.canDeleteToken,
    canEditDrawing,
    addStroke,
    addShape,
    addTextItem,
    updateTextItem,
    deleteDrawings,
    moveDrawings,
    rotateDrawings,
    addFogArea,
    removeToken,
    cellSizePx,
    selectedTokenIds,
    setSelectedTokenIds,
    captureTokensAsTargets
  });

  const { tKeyHeldRef } = useBoardHotkeys({
    toolMode: tools.toolMode,
    aoeDemarcateConfig,
    snowballAimActive,
    hasLockedMeasure: Boolean(interactions.activeMeasureLine?.locked),
    hasInlineTextEditor: Boolean(interactions.inlineTextEditor),
    hasOpenModal: Boolean(tokenActions.tokenModalState.open || confirmAction),
    hasSelection:
      interactions.activeSelectedDrawingIds.length > 0 ||
      selectedTokenIds.length > 0,
    onCancelAoe: onCloseAoeDemarcate,
    onCancelSnowball: onDeactivateSnowballAim,
    onClearMeasure: () => interactions.setMeasureLine(null),
    onCloseInlineText: () => interactions.setInlineTextEditor(null),
    onToggleTargetByHotkey: () => {
      const candidate = hoveredTokenRef.current || lastClickedTokenRef.current;
      if (candidate) {
        toggleTarget(candidate.id, { multiSelect: true });
      }
    },
    onDeleteSelected: interactions.handleDeleteSelected,
    onSelectMeasureLine: () => tools.setMeasureShape("line"),
    onSelectOrCycleCone: tools.selectOrCycleCone,
    onSelectMeasureCircle: () => tools.setMeasureShape("circle")
  });

  // Notifica pai sobre token prioritário selecionado
  useEffect(() => {
    if (!onSelectedTokenChange) return;
    if (selectedTokenIds.length === 0) {
      onSelectedTokenChange(null);
      return;
    }
    const lastId = selectedTokenIds[selectedTokenIds.length - 1];
    const tok = tokens.find((t) => t.id === lastId);
    onSelectedTokenChange(tok || null);
  }, [selectedTokenIds, tokens, onSelectedTokenChange]);

  const handleTokenClickForTarget = useCallback(
    (tok, e) => {
      lastClickedTokenRef.current = tok || null;
      if (tKeyHeldRef.current && e.button === 0) {
        toggleTarget(tok.id, { multiSelect: true });
        return true;
      }
      return false;
    },
    [tKeyHeldRef, toggleTarget]
  );

  const handleStartTokenDrag = useCallback(
    (e, token) => {
      const pt = clientToBoardCoords(e.clientX, e.clientY);
      startTokenDrag(pt, token);
    },
    [clientToBoardCoords, startTokenDrag]
  );

  const handleHoverToken = useCallback((tok) => {
    hoveredTokenRef.current = tok || null;
  }, []);

  const handleToggleGrid = useCallback(() => {
    if (!activeScene || !isGM) return;
    onUpdateSceneGrid?.(activeScene.id, {
      grid: { ...grid, enabled: !grid.enabled }
    });
  }, [activeScene, isGM, onUpdateSceneGrid, grid]);

  const handleToggleSnap = useCallback(() => {
    if (!activeScene || !isGM) return;
    onUpdateSceneGrid?.(activeScene.id, {
      grid: { ...grid, snapToGrid: !grid.snapToGrid }
    });
  }, [activeScene, isGM, onUpdateSceneGrid, grid]);

  const handleChangeCellSize = useCallback(
    (delta) => {
      if (!activeScene || !isGM) return;
      const nextSize = Math.min(
        200,
        Math.max(MIN_GRID_CELL_SIZE_PX, cellSizePx + delta)
      );
      onUpdateSceneGrid?.(activeScene.id, {
        grid: { ...grid, cellSizePx: nextSize }
      });
    },
    [activeScene, isGM, cellSizePx, onUpdateSceneGrid, grid]
  );

  const aoeHighlightedIds = useMemo(
    () => new Set((aoe.aoePreview?.tokensInside || []).map((t) => t.id)),
    [aoe.aoePreview?.tokensInside]
  );

  const layerDrawingsMap = useMemo(
    () => ({
      [LAYER_NAMES.MAP]: drawings.filter(
        (d) => (d.layer || LAYER_NAMES.TOKENS) === LAYER_NAMES.MAP
      ),
      [LAYER_NAMES.OBJECTS]: drawings.filter(
        (d) => (d.layer || LAYER_NAMES.TOKENS) === LAYER_NAMES.OBJECTS
      ),
      [LAYER_NAMES.TOKENS]: drawings.filter(
        (d) => (d.layer || LAYER_NAMES.TOKENS) === LAYER_NAMES.TOKENS
      )
    }),
    [drawings]
  );

  const sharedDrawingsProps = useMemo(
    () => ({
      effectiveLayer: tools.effectiveLayer,
      widthPx,
      heightPx,
      toolMode: tools.toolMode,
      isAimingMode,
      selectedDrawingIds: interactions.selectedDrawingIds,
      selectedBounds: interactions.selectedDrawingsBounds,
      draggingDelta: interactions.draggingDrawingsDelta,
      rotatingAngle: interactions.rotatingAngle,
      draftShape: interactions.draftShape,
      draftStrokePoints: interactions.draftStrokePoints,
      drawColor: tools.drawColor,
      drawWidth: tools.drawWidth,
      shapeHasFill: tools.shapeHasFill,
      shapeFillColor: tools.shapeFillColor,
      canEditDrawing,
      onSelectDrawing: interactions.handleSelectDrawing,
      onEditText: interactions.handleEditText
    }),
    [
      tools.effectiveLayer,
      widthPx,
      heightPx,
      tools.toolMode,
      isAimingMode,
      interactions.selectedDrawingIds,
      interactions.selectedDrawingsBounds,
      interactions.draggingDrawingsDelta,
      interactions.rotatingAngle,
      interactions.draftShape,
      interactions.draftStrokePoints,
      tools.drawColor,
      tools.drawWidth,
      tools.shapeHasFill,
      tools.shapeFillColor,
      canEditDrawing,
      interactions.handleSelectDrawing,
      interactions.handleEditText
    ]
  );

  if (!activeScene) {
    return (
      <div
        className={isGM ? "epf-visor" : "cp-window"}
        style={{ minWidth: "340px", textAlign: "center", zIndex: 10 }}
      >
        <div
          className={isGM ? "epf-screen" : "cp-window-inner"}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "12px"
          }}
        >
          <div style={{ fontWeight: 800, fontSize: "17px" }}>
            NENHUM MAPA ATIVO NO TABULEIRO
          </div>
          {isGM && (
            <CPButton variant="gold" onClick={onOpenScenesManager}>
              Selecionar ou Criar Mapa
            </CPButton>
          )}
        </div>
      </div>
    );
  }

  const activeToolAllowsTokens = Boolean(
    getToolStrategy(tools.toolMode).allowsTokenInteraction
  );

  const renderLayerTokens = (layerKey) => {
    const list = renderedTokens.filter(
      (t) => (t.layer || LAYER_NAMES.TOKENS) === layerKey
    );
    const interactive =
      activeToolAllowsTokens &&
      tools.effectiveLayer === layerKey &&
      (layerKey === LAYER_NAMES.TOKENS || isGM);

    return list.map((token) => (
      <TokenSprite
        key={token.id}
        token={token}
        secret={secretsByTokenId[token.id] || null}
        cellSizePx={cellSizePx}
        campaignId={campaignId}
        isGM={isGM}
        canControl={canControlToken(token)}
        isInteractive={interactive}
        isSelected={selectedTokenIds.includes(token.id)}
        isTargeted={isTargeted(token.id)}
        isAoeHighlighted={aoeHighlightedIds.has(token.id)}
        isAimingMode={isAimingMode}
        speechBubble={getTokenSpeech(token)}
        onStartDrag={handleStartTokenDrag}
        onSelect={interactions.handleSelectToken}
        onHoverToken={handleHoverToken}
        onTokenClickForTarget={handleTokenClickForTarget}
        onQuickToggleVisibility={tokenActions.handleQuickToggleVisibility}
        onQuickToggleName={tokenActions.handleQuickToggleName}
        onQuickAdjustHp={tokenActions.handleQuickAdjustHp}
        onOpenEditModal={tokenActions.handleOpenEditTokenModal}
      />
    ));
  };

  return (
    <BoardToolsContext.Provider value={tools}>
      <div
        ref={bindViewport}
        onMouseDown={interactions.handleBoardMouseDown}
        onMouseMove={interactions.handleBoardMouseMove}
        onMouseUp={interactions.handleBoardMouseUp}
        onMouseLeave={interactions.handleBoardMouseUp}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          overflow: "hidden",
          cursor: resolveBoardCursor({
            toolMode: tools.toolMode,
            isAimingMode,
            panningCamera: camera.panningCamera,
            draggingToken: Boolean(drag.draggingToken)
          }),
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        <BoardLeftToolbar
          isGM={isGM}
          fogEnabled={fogEnabled}
          toggleFogEnabled={toggleFogEnabled}
          onRequestResetFogCoverAll={() => setConfirmAction("resetFog")}
          onRequestClearAllDrawings={() => setConfirmAction("clearDrawings")}
          grid={grid}
          cellSizePx={cellSizePx}
          handleToggleGrid={handleToggleGrid}
          handleToggleSnap={handleToggleSnap}
          handleChangeCellSize={handleChangeCellSize}
          onOpenScenesManager={onOpenScenesManager}
          onOpenNewTokenModal={tokenActions.handleOpenNewTokenModal}
          zoom={camera.zoom}
          onZoomIn={camera.zoomIn}
          onZoomOut={camera.zoomOut}
          onResetCamera={camera.resetCamera}
        />

        <div
          ref={boardSurfaceRef}
          style={{
            width: `${widthPx}px`,
            height: `${heightPx}px`,
            position: "relative",
            transform: `translate(${camera.pan.x}px, ${camera.pan.y}px) scale(${camera.zoom})`,
            transformOrigin: "center center",
            boxShadow: "0 0 0 4px #001b3a, 0 20px 50px rgba(0, 0, 0, 0.75)",
            borderRadius: "6px",
            overflow: "hidden",
            backgroundColor: "#0b192c",
            flexShrink: 0
          }}
        >
          {mapLoading && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <span className="cp-title" style={{ fontSize: "24px" }}>
                CARREGANDO MAPA...
              </span>
            </div>
          )}

          {mapUrl && (
            <img
              src={mapUrl}
              alt={activeScene.name}
              draggable={false}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "fill",
                display: "block",
                pointerEvents: "none"
              }}
            />
          )}

          {/* CAMADA 1: MAPA */}
          {renderLayerTokens(LAYER_NAMES.MAP)}
          <BoardDrawingsLayer
            {...sharedDrawingsProps}
            layerKey={LAYER_NAMES.MAP}
            zIndex={BOARD_Z_LAYERS.mapDrawings}
            drawings={layerDrawingsMap[LAYER_NAMES.MAP]}
          />

          {/* GRID SVG */}
          <BoardGridLayer
            sceneId={activeScene.id}
            widthPx={widthPx}
            heightPx={heightPx}
            cellSizePx={cellSizePx}
            grid={grid}
          />

          {/* CAMADA 2: OBJETOS / OBSTÁCULOS */}
          {renderLayerTokens(LAYER_NAMES.OBJECTS)}
          <BoardDrawingsLayer
            {...sharedDrawingsProps}
            layerKey={LAYER_NAMES.OBJECTS}
            zIndex={BOARD_Z_LAYERS.objectsDrawings}
            drawings={layerDrawingsMap[LAYER_NAMES.OBJECTS]}
          />

          {/* CAMADA 3: TOKENS */}
          <BoardDrawingsLayer
            {...sharedDrawingsProps}
            layerKey={LAYER_NAMES.TOKENS}
            zIndex={BOARD_Z_LAYERS.tokensDrawings}
            drawings={layerDrawingsMap[LAYER_NAMES.TOKENS]}
          />
          {renderLayerTokens(LAYER_NAMES.TOKENS)}

          {/* NÉVOA DE GUERRA */}
          <FogOfWarCanvas
            widthPx={widthPx}
            heightPx={heightPx}
            fog={fog}
            isGM={isGM}
            draftRect={interactions.draftFogRect}
          />

          {/* DEMARCAÇÃO AoE */}
          {aoeDemarcateConfig && aoe.aoePreview && (
            <BoardAoeTemplateLayer
              widthPx={widthPx}
              heightPx={heightPx}
              aoePreview={aoe.aoePreview}
            />
          )}

          {/* PINGS E BOLAS DE NEVE (tick de 250ms isolado neste componente - PERF-06) */}
          <BoardPingsLayer
            pings={pings}
            snapshotReceivedAtMs={snapshotReceivedAtMs}
            serverTimeOffsetMs={serverTimeOffsetMs}
            onCleanupExpired={cleanupExpiredPings}
          />

          {/* OVERLAY SVG: SELEÇÃO, ROTAÇÃO E RÉGUA */}
          <BoardSelectionOverlay
            widthPx={widthPx}
            heightPx={heightPx}
            selectionBox={interactions.selectionBox}
            selectedDrawingsBounds={interactions.selectedDrawingsBounds}
            draggingDrawingsDelta={interactions.draggingDrawingsDelta}
            rotatingAngle={interactions.rotatingAngle}
            measureShape={tools.measureShape}
            measureStats={interactions.measureStats}
            activeMeasureLine={interactions.activeMeasureLine}
          />

          <BoardTextEditor
            editor={interactions.inlineTextEditor}
            onChange={interactions.setInlineTextEditor}
            onSave={interactions.handleSaveInlineText}
            onCancel={() => interactions.setInlineTextEditor(null)}
          />

          <BoardMeasureBadge
            measureLine={interactions.activeMeasureLine}
            measureStats={interactions.measureStats}
            tokensInsideMeasure={interactions.tokensInsideMeasure}
            onCaptureTargets={(captured) => {
              captureTokensAsTargets(captured);
              interactions.setMeasureLine(null);
            }}
            onDismissMeasure={() => interactions.setMeasureLine(null)}
          />
        </div>

        <BoardHud
          turnBlockNotice={drag.turnBlockNotice}
          aoeDemarcateConfig={aoeDemarcateConfig}
          aoePreview={aoe.aoePreview}
          onCloseAoeDemarcate={onCloseAoeDemarcate}
          selectedCount={
            interactions.activeSelectedDrawingIds.length +
            selectedTokenIds.length
          }
          onDeleteSelected={interactions.handleDeleteSelected}
          onClearSelection={interactions.clearSelection}
        />
      </div>

      <BoardModals
        tokenModalState={tokenActions.tokenModalState}
        editingToken={tokenActions.editingToken}
        editingTokenLinkedChar={tokenActions.editingTokenLinkedChar}
        secretsByTokenId={secretsByTokenId}
        defaultLayer={tools.effectiveLayer}
        members={members}
        isGM={isGM}
        canDeleteToken={tokenActions.canDeleteToken}
        onSaveTokenModal={tokenActions.handleSaveTokenModal}
        onDeleteToken={removeToken}
        onCloseTokenModal={tokenActions.handleCloseTokenModal}
        confirmAction={confirmAction}
        onConfirmClearDrawings={async () => {
          setConfirmAction(null);
          await clearAllDrawings();
          interactions.setSelectedDrawingIds([]);
        }}
        onConfirmResetFog={async () => {
          setConfirmAction(null);
          await resetFogCoverAll();
        }}
        onCancelConfirm={() => setConfirmAction(null)}
      />
    </BoardToolsContext.Provider>
  );
}
