import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LAYER_NAMES, MIN_FOG_AREA_PX } from "../../domain/constants.js";
import {
  computeRulerStats,
  doesDrawingIntersectRect,
  getDrawingBounds,
  isTokenInsideCircle,
  isTokenInsideCone
} from "../../engines/geometry/index.js";
import { CANVAS_TOOL_IDS, getToolStrategy } from "./toolRegistry.js";

/**
 * Orquestra o estado interativo e o ciclo de ponteiro (mouseDown/Move/Up) do
 * tabuleiro delegando a ativação inicial de cada ferramenta ao `toolRegistry`.
 */
export function useBoardInteractions({
  isGM,
  tools,
  toolRegistry,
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
  canDeleteToken,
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
}) {
  const [selectedDrawingIds, setSelectedDrawingIds] = useState([]);
  const [draftShape, setDraftShape] = useState(null);
  const draftShapeRef = useRef(null);
  const [inlineTextEditor, setInlineTextEditor] = useState(null);
  const [draftStrokePoints, setDraftStrokePoints] = useState([]);
  const isDrawingRef = useRef(false);

  const [selectionBox, setSelectionBox] = useState(null);
  const selectionStartRef = useRef(null);
  const [draggingDrawingsDelta, setDraggingDrawingsDelta] = useState(null);

  const [rotatingAngle, setRotatingAngle] = useState(0);
  const isRotatingRef = useRef(false);
  const rotationStartRef = useRef({ cx: 0, cy: 0, startAngle: 0 });

  const [measureLine, setMeasureLine] = useState(null);
  const [draftFogRect, setDraftFogRect] = useState(null);
  const fogStartRef = useRef(null);

  const pingHoldTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (pingHoldTimerRef.current) clearTimeout(pingHoldTimerRef.current);
    };
  }, []);

  const activeLayerDrawings = useMemo(
    () =>
      drawings.filter(
        (d) => (d.layer || LAYER_NAMES.TOKENS) === tools.effectiveLayer
      ),
    [drawings, tools.effectiveLayer]
  );

  const activeSelectedDrawingIds = useMemo(() => {
    if (selectedDrawingIds.length === 0 || activeLayerDrawings.length === 0) {
      return [];
    }
    const activeIds = new Set(activeLayerDrawings.map((item) => item.id));
    return selectedDrawingIds.filter((id) => activeIds.has(id));
  }, [selectedDrawingIds, activeLayerDrawings]);

  // Bounding box rotacionado dos desenhos selecionados usando `engines/geometry`
  const selectedDrawingsBounds = useMemo(() => {
    if (activeSelectedDrawingIds.length === 0) return null;
    const selectedSet = new Set(activeSelectedDrawingIds);
    const items = activeLayerDrawings.filter((d) => selectedSet.has(d.id));
    if (items.length === 0) return null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const item of items) {
      const b = getDrawingBounds(item);
      if (!b) continue;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x + b.w > maxX) maxX = b.x + b.w;
      if (b.y + b.h > maxY) maxY = b.y + b.h;
    }

    if (!Number.isFinite(minX)) return null;
    const pad = 12;
    return {
      x: minX - pad,
      y: minY - pad,
      w: Math.max(30, maxX - minX + pad * 2),
      h: Math.max(30, maxY - minY + pad * 2)
    };
  }, [activeSelectedDrawingIds, activeLayerDrawings]);

  const activeMeasureLine =
    tools.toolMode === CANVAS_TOOL_IDS.MEASURE ? measureLine : null;

  const measureStats = useMemo(() => {
    if (!activeMeasureLine) return null;
    return computeRulerStats({
      startX: activeMeasureLine.startX,
      startY: activeMeasureLine.startY,
      endX: activeMeasureLine.endX,
      endY: activeMeasureLine.endY,
      shape: tools.measureShape,
      coneAngleDeg: tools.coneAngle,
      cellSizePx
    });
  }, [activeMeasureLine, tools.measureShape, tools.coneAngle, cellSizePx]);

  const tokensInsideMeasure = useMemo(() => {
    if (!activeMeasureLine || !measureStats) return [];
    if (tools.measureShape === "cone") {
      return renderedTokens.filter((tok) =>
        isTokenInsideCone({
          token: tok,
          cellSizePx,
          coneOrigin: {
            x: activeMeasureLine.startX,
            y: activeMeasureLine.startY
          },
          radiusPx: measureStats.distPx,
          centerAngleRad: measureStats.centerAngleRad,
          coneAngleDeg: tools.coneAngle
        })
      );
    }
    if (tools.measureShape === "circle") {
      return renderedTokens.filter((tok) =>
        isTokenInsideCircle({
          token: tok,
          cellSizePx,
          circleCenter: {
            x: activeMeasureLine.startX,
            y: activeMeasureLine.startY
          },
          radiusPx: measureStats.radiusPx
        })
      );
    }
    return [];
  }, [
    activeMeasureLine,
    measureStats,
    tools.measureShape,
    tools.coneAngle,
    renderedTokens,
    cellSizePx
  ]);

  const clearSelection = useCallback(() => {
    setSelectedDrawingIds((prev) => (prev.length === 0 ? prev : []));
    setSelectedTokenIds((prev) => (prev.length === 0 ? prev : []));
  }, [setSelectedTokenIds]);

  const handleDeleteSelected = useCallback(async () => {
    try {
      if (activeSelectedDrawingIds.length > 0) {
        await deleteDrawings(activeSelectedDrawingIds);
        const deletedSet = new Set(activeSelectedDrawingIds);
        setSelectedDrawingIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      }
      if (selectedTokenIds.length > 0) {
        const deletableTokens = selectedTokenIds
          .map((tokId) => tokens.find((t) => t.id === tokId))
          .filter((tok) => tok && canDeleteToken(tok));
        if (deletableTokens.length > 0) {
          const results = await Promise.allSettled(
            deletableTokens.map((tok) => removeToken(tok))
          );
          const removedIds = new Set();
          results.forEach((result, idx) => {
            if (result.status === "fulfilled") {
              removedIds.add(deletableTokens[idx].id);
            }
          });
          if (removedIds.size > 0) {
            setSelectedTokenIds((prev) =>
              prev.filter((id) => !removedIds.has(id))
            );
          }
        }
      }
    } catch {
      // Erros de remoção já notificados pelos hooks de serviço.
    }
  }, [
    activeSelectedDrawingIds,
    selectedTokenIds,
    deleteDrawings,
    tokens,
    canDeleteToken,
    removeToken,
    setSelectedTokenIds
  ]);

  const handleSelectDrawing = useCallback(
    (e, drawingId) => {
      const target = activeLayerDrawings.find((item) => item.id === drawingId);
      if (!target || !canEditDrawing(target)) return;
      if (e?.shiftKey) {
        setSelectedDrawingIds((prev) =>
          prev.includes(drawingId)
            ? prev.filter((id) => id !== drawingId)
            : [...prev, drawingId]
        );
        return;
      }
      setSelectedDrawingIds((prev) =>
        prev.includes(drawingId) ? prev : [drawingId]
      );
      setSelectedTokenIds([]);
      if (
        e &&
        e.button === 0 &&
        typeof e.clientX === "number" &&
        typeof e.clientY === "number"
      ) {
        const pt = camera.clientToBoardCoords(e.clientX, e.clientY);
        setDraggingDrawingsDelta({
          startX: pt.x,
          startY: pt.y,
          dx: 0,
          dy: 0
        });
      }
    },
    [activeLayerDrawings, canEditDrawing, camera, setSelectedTokenIds]
  );

  const handleSelectToken = useCallback(
    (tokenId, e) => {
      const targetTok = tokens.find((t) => t.id === tokenId);
      if (!targetTok || (!isGM && !canControlToken(targetTok))) return;
      if (e?.shiftKey) {
        setSelectedTokenIds((prev) =>
          prev.includes(tokenId)
            ? prev.filter((id) => id !== tokenId)
            : [...prev, tokenId]
        );
      } else {
        setSelectedTokenIds([tokenId]);
        setSelectedDrawingIds([]);
      }
    },
    [tokens, isGM, canControlToken, setSelectedTokenIds]
  );

  // FUN-01: salva usando fontSize e color do próprio `inlineTextEditor`
  const handleSaveInlineText = useCallback(async () => {
    if (!inlineTextEditor) return;
    const { text, x, y, fontSize, color, fontFamily, editingId } =
      inlineTextEditor;
    if (!text.trim()) {
      setInlineTextEditor(null);
      return;
    }
    const saved = editingId
      ? await updateTextItem(editingId, {
          text: text.trim(),
          fontSize,
          color,
          ...(fontFamily ? { fontFamily } : {})
        })
      : await addTextItem(
          text.trim(),
          x,
          y,
          fontSize,
          color,
          tools.effectiveLayer,
          fontFamily
        );
    if (saved === null || saved === false) {
      return;
    }
    setInlineTextEditor(null);
  }, [inlineTextEditor, updateTextItem, addTextItem, tools.effectiveLayer]);

  const handleEditText = useCallback((item) => {
    setInlineTextEditor({
      x: item.x,
      y: item.y,
      text: item.text,
      fontSize: item.fontSize || 24,
      color: item.color || "#ffcc00",
      fontFamily: item.fontFamily,
      editingId: item.id
    });
  }, []);

  const tryBeginSelectionTransform = useCallback(
    (pt) => {
      if (!selectedDrawingsBounds) return false;
      const cx = selectedDrawingsBounds.x + selectedDrawingsBounds.w / 2;
      const cy = selectedDrawingsBounds.y + selectedDrawingsBounds.h / 2;
      const handleX = cx;
      const handleY = selectedDrawingsBounds.y - 28;

      if (Math.hypot(pt.x - handleX, pt.y - handleY) <= 16) {
        isRotatingRef.current = true;
        rotationStartRef.current = {
          cx,
          cy,
          startAngle: Math.atan2(pt.y - cy, pt.x - cx)
        };
        setRotatingAngle(0);
        return true;
      }

      if (
        pt.x >= selectedDrawingsBounds.x &&
        pt.x <= selectedDrawingsBounds.x + selectedDrawingsBounds.w &&
        pt.y >= selectedDrawingsBounds.y &&
        pt.y <= selectedDrawingsBounds.y + selectedDrawingsBounds.h
      ) {
        setDraggingDrawingsDelta({ startX: pt.x, startY: pt.y, dx: 0, dy: 0 });
        return true;
      }
      return false;
    },
    [selectedDrawingsBounds]
  );

  const toolInteractionCtx = useMemo(
    () => ({
      isGM,
      clearSelection,
      tryBeginSelectionTransform,
      beginMeasure(pt) {
        setMeasureLine({
          startX: pt.x,
          startY: pt.y,
          endX: pt.x,
          endY: pt.y,
          locked: false
        });
      },
      beginStroke(pt) {
        isDrawingRef.current = true;
        setDraftStrokePoints([{ x: pt.x, y: pt.y }]);
      },
      beginShape(shapeType, pt) {
        draftShapeRef.current = { type: shapeType, startX: pt.x, startY: pt.y };
        setDraftShape({
          type: shapeType,
          startX: pt.x,
          startY: pt.y,
          x: pt.x,
          y: pt.y,
          w: 0,
          h: 0
        });
      },
      beginSelectionBox(pt, options = {}) {
        selectionStartRef.current = {
          x: pt.x,
          y: pt.y,
          additive: Boolean(options?.additive)
        };
        setSelectionBox({ x: pt.x, y: pt.y, w: 0, h: 0 });
      },
      openNewTextEditor(pt) {
        setInlineTextEditor({
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          text: "",
          fontSize: tools.drawFontSize,
          color: tools.drawColor,
          editingId: null
        });
      },
      beginFogRect(op, pt) {
        fogStartRef.current = { x: pt.x, y: pt.y, op };
        setDraftFogRect({ x: pt.x, y: pt.y, w: 0, h: 0, op });
      },
      startPanWithPingHold(e, pt) {
        camera.startPan(e.clientX, e.clientY, pt);
        if (pingHoldTimerRef.current) clearTimeout(pingHoldTimerRef.current);
        pingHoldTimerRef.current = setTimeout(() => {
          if (
            !camera.panStartRef.current.moved &&
            !camera.panStartRef.current.pingFired
          ) {
            camera.panStartRef.current.pingFired = true;
            snowballs.emitRipplePing({
              x: camera.panStartRef.current.boardX,
              y: camera.panStartRef.current.boardY
            });
          }
        }, 750);
      }
    }),
    [
      isGM,
      clearSelection,
      tryBeginSelectionTransform,
      tools.drawFontSize,
      tools.drawColor,
      camera,
      snowballs
    ]
  );

  const activeStrategy = toolRegistry
    ? getToolStrategy(tools.toolMode, toolRegistry)
    : tools.activeToolStrategy || getToolStrategy(tools.toolMode);

  const handleBoardMouseDown = (e) => {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    tools.setOpenFlyout(null);

    const pt = camera.clientToBoardCoords(e.clientX, e.clientY);

    // FUN-15: mira de bola de neve e demarcação AoE funcionam sobre qualquer área ou token
    if (snowballAimActive && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      snowballs.throwSnowball(pt);
      return;
    }

    if (aoeDemarcateConfig && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      const preview = aoe.aoePreview || aoe.computePreviewAt(pt);
      captureTokensAsTargets(preview?.tokensInside || []);
      onCloseAoeDemarcate?.();
      return;
    }

    if (activeStrategy?.onMouseDown?.(toolInteractionCtx, e, pt)) {
      return;
    }

    camera.startPan(e.clientX, e.clientY, pt);
  };

  const handleBoardMouseMove = (e) => {
    const hasCustomMouseMove = typeof activeStrategy?.onMouseMove === "function";
    const needsBoardCoords = Boolean(
      hasCustomMouseMove ||
        aoeDemarcateConfig ||
        isRotatingRef.current ||
        drag.draggingToken ||
        (measureLine && !measureLine.locked) ||
        isDrawingRef.current ||
        draftShapeRef.current ||
        draggingDrawingsDelta ||
        selectionStartRef.current ||
        fogStartRef.current
    );

    if (!needsBoardCoords) {
      if (camera.panningCamera) {
        camera.movePan(e.clientX, e.clientY, () => {
          if (pingHoldTimerRef.current) {
            clearTimeout(pingHoldTimerRef.current);
            pingHoldTimerRef.current = null;
          }
        });
      }
      return;
    }

    const pt = camera.clientToBoardCoords(e.clientX, e.clientY);

    if (aoeDemarcateConfig) {
      aoe.updateAoeMousePos(pt);
    }

    if (isRotatingRef.current) {
      const { cx, cy, startAngle } = rotationStartRef.current;
      setRotatingAngle(Math.atan2(pt.y - cy, pt.x - cx) - startAngle);
      return;
    }

    if (drag.updateTokenDrag(pt)) {
      return;
    }

    if (measureLine && !measureLine.locked) {
      setMeasureLine((prev) =>
        prev && !prev.locked ? { ...prev, endX: pt.x, endY: pt.y } : prev
      );
      return;
    }

    if (isDrawingRef.current) {
      setDraftStrokePoints((prev) => {
        if (prev.length === 0) return [{ x: pt.x, y: pt.y }];
        const last = prev[prev.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 3) return prev;
        return [...prev, { x: pt.x, y: pt.y }];
      });
      return;
    }

    if (draftShapeRef.current) {
      const start = draftShapeRef.current;
      setDraftShape({
        type: start.type,
        startX: start.startX,
        startY: start.startY,
        x: Math.min(start.startX, pt.x),
        y: Math.min(start.startY, pt.y),
        w: Math.abs(pt.x - start.startX),
        h: Math.abs(pt.y - start.startY)
      });
      return;
    }

    if (draggingDrawingsDelta) {
      setDraggingDrawingsDelta((prev) =>
        prev ? { ...prev, dx: pt.x - prev.startX, dy: pt.y - prev.startY } : null
      );
      return;
    }

    if (selectionStartRef.current) {
      const start = selectionStartRef.current;
      setSelectionBox({
        x: Math.min(start.x, pt.x),
        y: Math.min(start.y, pt.y),
        w: Math.abs(pt.x - start.x),
        h: Math.abs(pt.y - start.y)
      });
      return;
    }

    if (fogStartRef.current) {
      const start = fogStartRef.current;
      setDraftFogRect({
        x: Math.min(start.x, pt.x),
        y: Math.min(start.y, pt.y),
        w: Math.abs(pt.x - start.x),
        h: Math.abs(pt.y - start.y),
        op: start.op
      });
      return;
    }

    if (hasCustomMouseMove && activeStrategy.onMouseMove(toolInteractionCtx, e, pt)) {
      return;
    }

    camera.movePan(e.clientX, e.clientY, () => {
      if (pingHoldTimerRef.current) {
        clearTimeout(pingHoldTimerRef.current);
        pingHoldTimerRef.current = null;
      }
    });
  };

  const handleBoardMouseUp = async (e) => {
    if (pingHoldTimerRef.current) {
      clearTimeout(pingHoldTimerRef.current);
      pingHoldTimerRef.current = null;
    }

    const wasRotating = isRotatingRef.current;
    const rotationCenter = rotationStartRef.current;
    const finalAngleRad = rotatingAngle;
    if (wasRotating) {
      isRotatingRef.current = false;
      setRotatingAngle(0);
    }

    drag.finishTokenDrag(Boolean(e?.altKey));
    camera.endPan();

    // FUN-14: se a régua de cone/círculo contém tokens, fixa a régua para permitir clicar em "Capturar Alvos"
    if (measureLine && !measureLine.locked) {
      if (
        (tools.measureShape === "cone" || tools.measureShape === "circle") &&
        tokensInsideMeasure.length > 0
      ) {
        setMeasureLine((prev) => (prev ? { ...prev, locked: true } : null));
      } else {
        setMeasureLine(null);
      }
    }

    const wasDrawing = isDrawingRef.current;
    const strokePointsToSave = wasDrawing ? draftStrokePoints : [];
    if (wasDrawing) {
      isDrawingRef.current = false;
      setDraftStrokePoints([]);
    }

    const hadDraftShape = Boolean(draftShapeRef.current);
    const shapeToSave = hadDraftShape ? draftShape : null;
    if (hadDraftShape) {
      draftShapeRef.current = null;
      setDraftShape(null);
    }

    const drawingsDragToCommit = draggingDrawingsDelta;
    if (drawingsDragToCommit) {
      setDraggingDrawingsDelta(null);
    }

    const activeSelectionStart = selectionStartRef.current;
    const boxToCommit = activeSelectionStart ? selectionBox : null;
    if (activeSelectionStart) {
      selectionStartRef.current = null;
      setSelectionBox(null);
      if (boxToCommit) {
        const matched = activeLayerDrawings
          .filter((d) => canEditDrawing(d) && doesDrawingIntersectRect(d, boxToCommit))
          .map((d) => d.id);
        if (activeSelectionStart.additive) {
          setSelectedDrawingIds((prev) =>
            Array.from(new Set([...prev, ...matched]))
          );
        } else {
          setSelectedDrawingIds(matched);
        }
      }
    }

    const hadFogDraft = Boolean(fogStartRef.current);
    const rectToCommit = hadFogDraft ? draftFogRect : null;
    if (hadFogDraft) {
      fogStartRef.current = null;
      setDraftFogRect(null);
    }

    activeStrategy?.onMouseUp?.(toolInteractionCtx, e);

    if (wasRotating && Math.abs(finalAngleRad) > 0.02) {
      const selectedSet = new Set(activeSelectedDrawingIds);
      const items = activeLayerDrawings.filter((d) => selectedSet.has(d.id));
      await rotateDrawings(items, (finalAngleRad * 180) / Math.PI, {
        x: rotationCenter.cx,
        y: rotationCenter.cy
      });
    }

    if (wasDrawing && strokePointsToSave.length >= 1) {
      await addStroke(
        strokePointsToSave,
        tools.drawColor,
        tools.drawWidth,
        tools.effectiveLayer
      );
    }

    if (shapeToSave && shapeToSave.w > 4 && shapeToSave.h > 4) {
      await addShape(
        shapeToSave.type,
        shapeToSave.x,
        shapeToSave.y,
        shapeToSave.w,
        shapeToSave.h,
        tools.drawColor,
        tools.drawWidth,
        tools.shapeHasFill,
        tools.shapeFillColor,
        tools.effectiveLayer
      );
    }

    if (
      drawingsDragToCommit &&
      (Math.abs(drawingsDragToCommit.dx) > 1 || Math.abs(drawingsDragToCommit.dy) > 1)
    ) {
      const selectedSet = new Set(activeSelectedDrawingIds);
      const items = activeLayerDrawings.filter((d) => selectedSet.has(d.id));
      await moveDrawings(items, drawingsDragToCommit.dx, drawingsDragToCommit.dy);
    }

    if (
      rectToCommit &&
      rectToCommit.w >= MIN_FOG_AREA_PX &&
      rectToCommit.h >= MIN_FOG_AREA_PX
    ) {
      await addFogArea(rectToCommit, rectToCommit.op);
    }
  };

  return {
    selectedDrawingIds,
    setSelectedDrawingIds,
    activeSelectedDrawingIds,
    selectedDrawingsBounds,
    draftShape,
    draftStrokePoints,
    inlineTextEditor,
    setInlineTextEditor,
    selectionBox,
    draggingDrawingsDelta,
    rotatingAngle,
    activeMeasureLine,
    setMeasureLine,
    measureStats,
    tokensInsideMeasure,
    draftFogRect,
    clearSelection,
    handleDeleteSelected,
    handleSelectDrawing,
    handleSelectToken,
    handleSaveInlineText,
    handleEditText,
    handleBoardMouseDown,
    handleBoardMouseMove,
    handleBoardMouseUp
  };
}
