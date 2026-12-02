import { DRAWING_TYPES } from "../../domain/constants.js";

export const CANVAS_TOOL_GROUPS = Object.freeze({
  MOVE: "move",
  MEASURE: "measure",
  DRAW: "draw",
  FOG: "fog"
});

export const CANVAS_TOOL_IDS = Object.freeze({
  MOVE: "move",
  MEASURE: "measure",
  DRAW_PENCIL: "draw_pencil",
  DRAW_CIRCLE: "draw_circle",
  DRAW_RECT: "draw_rect",
  DRAW_SELECT: "draw_select",
  DRAW_TEXT: "draw_text",
  FOG_REVEAL: "fog_reveal",
  FOG_HIDE: "fog_hide"
});

function createShapeToolStrategy({ id, label, icon, shapeType }) {
  return Object.freeze({
    id,
    group: CANVAS_TOOL_GROUPS.DRAW,
    gmOnly: false,
    label,
    icon,
    cursor: "grab",
    shapeType,
    allowsTokenInteraction: false,
    allowsDrawingSelection: false,
    allowsTextDoubleClick: false,
    supportsColorPicker: true,
    supportsStrokeWidth: true,
    supportsShapeFill: true,
    supportsFontSize: false,
    showsMeasureHud: false,
    onMouseDown(ctx, e, pt) {
      if (e.button !== 0) return false;
      ctx.beginShape(shapeType, pt);
      return true;
    }
  });
}

function createFogToolStrategy({ id, label, fogOp }) {
  return Object.freeze({
    id,
    group: CANVAS_TOOL_GROUPS.FOG,
    gmOnly: true,
    label,
    icon: "🌫️",
    cursor: "crosshair",
    fogOp,
    allowsTokenInteraction: false,
    allowsDrawingSelection: false,
    allowsTextDoubleClick: false,
    supportsColorPicker: false,
    supportsStrokeWidth: false,
    supportsShapeFill: false,
    supportsFontSize: false,
    showsMeasureHud: false,
    onMouseDown(ctx, e, pt) {
      if (!ctx.isGM || e.button !== 0) return false;
      ctx.beginFogRect(fogOp, pt);
      return true;
    }
  });
}

const DEFAULT_TOOL_LIST = Object.freeze([
  Object.freeze({
    id: CANVAS_TOOL_IDS.MOVE,
    group: CANVAS_TOOL_GROUPS.MOVE,
    gmOnly: false,
    label: "Mover",
    icon: "✋",
    cursor: "grab",
    allowsTokenInteraction: true,
    allowsDrawingSelection: true,
    allowsTextDoubleClick: true,
    supportsColorPicker: false,
    supportsStrokeWidth: false,
    supportsShapeFill: false,
    supportsFontSize: false,
    showsMeasureHud: false,
    onMouseDown(ctx, e, pt) {
      if (e.button !== 0) return false;
      if (ctx.tryBeginSelectionTransform(pt)) return true;
      if (!e.shiftKey) {
        ctx.clearSelection();
      }
      ctx.startPanWithPingHold(e, pt);
      return true;
    }
  }),
  Object.freeze({
    id: CANVAS_TOOL_IDS.MEASURE,
    group: CANVAS_TOOL_GROUPS.MEASURE,
    gmOnly: false,
    label: "Medir",
    icon: "📏",
    cursor: "crosshair",
    allowsTokenInteraction: false,
    allowsDrawingSelection: false,
    allowsTextDoubleClick: false,
    supportsColorPicker: false,
    supportsStrokeWidth: false,
    supportsShapeFill: false,
    supportsFontSize: false,
    showsMeasureHud: true,
    onMouseDown(ctx, e, pt) {
      if (e.button !== 0) return false;
      ctx.beginMeasure(pt);
      return true;
    },
    onHotkey(key, handlers) {
      if (key === "c" || key === "C" || key === "2") {
        handlers.onSelectOrCycleCone?.();
        return true;
      }
      if (key === "l" || key === "L" || key === "1") {
        handlers.onSelectMeasureLine?.();
        return true;
      }
      if (key === "o" || key === "O" || key === "3") {
        handlers.onSelectMeasureCircle?.();
        return true;
      }
      return false;
    }
  }),
  Object.freeze({
    id: CANVAS_TOOL_IDS.DRAW_PENCIL,
    group: CANVAS_TOOL_GROUPS.DRAW,
    gmOnly: false,
    label: "✏️ Lápis",
    icon: "✏️",
    cursor: "crosshair",
    allowsTokenInteraction: false,
    allowsDrawingSelection: false,
    allowsTextDoubleClick: false,
    supportsColorPicker: true,
    supportsStrokeWidth: true,
    supportsShapeFill: false,
    supportsFontSize: false,
    showsMeasureHud: false,
    onMouseDown(ctx, e, pt) {
      if (e.button !== 0) return false;
      ctx.beginStroke(pt);
      return true;
    }
  }),
  createShapeToolStrategy({
    id: CANVAS_TOOL_IDS.DRAW_CIRCLE,
    label: "⭕ Círculo",
    icon: "⭕",
    shapeType: DRAWING_TYPES.CIRCLE
  }),
  createShapeToolStrategy({
    id: CANVAS_TOOL_IDS.DRAW_RECT,
    label: "⬛ Quadrado",
    icon: "⬛",
    shapeType: DRAWING_TYPES.RECT
  }),
  Object.freeze({
    id: CANVAS_TOOL_IDS.DRAW_SELECT,
    group: CANVAS_TOOL_GROUPS.DRAW,
    gmOnly: false,
    label: "⬚ Selecionar Área",
    icon: "⬚",
    cursor: "crosshair",
    allowsTokenInteraction: false,
    allowsDrawingSelection: true,
    allowsTextDoubleClick: true,
    supportsColorPicker: false,
    supportsStrokeWidth: false,
    supportsShapeFill: false,
    supportsFontSize: false,
    showsMeasureHud: false,
    onMouseDown(ctx, e, pt) {
      if (e.button !== 0) return false;
      if (ctx.tryBeginSelectionTransform(pt)) return true;
      if (!e.shiftKey) {
        ctx.clearSelection();
      }
      ctx.beginSelectionBox(pt, { additive: Boolean(e.shiftKey) });
      return true;
    }
  }),
  Object.freeze({
    id: CANVAS_TOOL_IDS.DRAW_TEXT,
    group: CANVAS_TOOL_GROUPS.DRAW,
    gmOnly: false,
    label: "🔤 Texto",
    icon: "🔤",
    cursor: "grab",
    buttonStyle: Object.freeze({
      fontFamily: '"Comic Sans MS", "Comic Sans", cursive, sans-serif'
    }),
    allowsTokenInteraction: false,
    allowsDrawingSelection: false,
    allowsTextDoubleClick: true,
    supportsColorPicker: true,
    supportsStrokeWidth: false,
    supportsShapeFill: false,
    supportsFontSize: true,
    showsMeasureHud: false,
    onMouseDown(ctx, e, pt) {
      if (e.button !== 0) return false;
      ctx.openNewTextEditor(pt);
      return true;
    }
  }),
  createFogToolStrategy({
    id: CANVAS_TOOL_IDS.FOG_REVEAL,
    label: "Revelar Área",
    fogOp: "reveal"
  }),
  createFogToolStrategy({
    id: CANVAS_TOOL_IDS.FOG_HIDE,
    label: "Ocultar Área",
    fogOp: "hide"
  })
]);

/**
 * Cria um registro extensível de estratégias de ferramentas do canvas.
 * Permite registrar novas ferramentas sem alterar condicionais espalhadas pelos componentes.
 */
export function createCanvasToolRegistry(extraTools = []) {
  const map = new Map();
  for (const tool of DEFAULT_TOOL_LIST) {
    map.set(tool.id, tool);
  }
  for (const custom of extraTools || []) {
    if (!custom?.id) continue;
    map.set(custom.id, Object.freeze({ ...custom }));
  }

  return Object.freeze({
    get(toolId) {
      return map.get(toolId) || map.get(CANVAS_TOOL_IDS.MOVE);
    },
    has(toolId) {
      return map.has(toolId);
    },
    list() {
      return Array.from(map.values());
    },
    listByGroup(group) {
      return Array.from(map.values()).filter((tool) => tool.group === group);
    }
  });
}

export const CANVAS_TOOL_REGISTRY = createCanvasToolRegistry();

export function getToolStrategy(toolMode, registry = CANVAS_TOOL_REGISTRY) {
  return registry.get(toolMode);
}

export function getToolsByGroup(group, registry = CANVAS_TOOL_REGISTRY) {
  return registry.listByGroup(group);
}

export function isToolInGroup(toolMode, group, registry = CANVAS_TOOL_REGISTRY) {
  return registry.get(toolMode)?.group === group;
}

export function getDrawToolIcon(toolMode, registry = CANVAS_TOOL_REGISTRY) {
  const strategy = registry.get(toolMode);
  if (strategy?.group === CANVAS_TOOL_GROUPS.DRAW && strategy.icon) {
    return strategy.icon;
  }
  return "✏️";
}

export function resolveBoardCursor(
  { toolMode, isAimingMode = false, panningCamera = false, draggingToken = false },
  registry = CANVAS_TOOL_REGISTRY
) {
  const strategy = registry.get(toolMode);
  if (isAimingMode || strategy?.cursor === "crosshair") {
    return "crosshair";
  }
  if (panningCamera || draggingToken) {
    return "grabbing";
  }
  return strategy?.cursor || "grab";
}
