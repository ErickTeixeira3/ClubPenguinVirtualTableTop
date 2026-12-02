import { memo } from "react";
import { BOARD_Z_LAYERS } from "./boardConstants.js";
import BoardMeasurementLayer from "./BoardMeasurementLayer.jsx";

export const BoardGridLayer = memo(function BoardGridLayer({
  sceneId,
  widthPx,
  heightPx,
  cellSizePx,
  grid
}) {
  if (!grid?.enabled) return null;
  const patternId = `vtt-grid-${sceneId}`;

  return (
    <svg
      width={widthPx}
      height={heightPx}
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: BOARD_Z_LAYERS.grid
      }}
    >
      <defs>
        <pattern
          id={patternId}
          width={cellSizePx}
          height={cellSizePx}
          patternUnits="userSpaceOnUse"
          patternTransform={`translate(${grid.offsetX || 0}, ${grid.offsetY || 0})`}
        >
          <path
            d={`M ${cellSizePx} 0 L 0 0 0 ${cellSizePx}`}
            fill="none"
            stroke={grid.color || "#ffffff"}
            strokeWidth="1.2"
            strokeOpacity={grid.opacity ?? 0.28}
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
});

const BoardSelectionOverlay = memo(function BoardSelectionOverlay({
  widthPx,
  heightPx,
  selectionBox,
  selectedDrawingsBounds,
  draggingDrawingsDelta,
  rotatingAngle,
  measureShape,
  measureStats,
  activeMeasureLine
}) {
  return (
    <svg
      width={widthPx}
      height={heightPx}
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: BOARD_Z_LAYERS.interactiveOverlay
      }}
    >
      {selectionBox && (
        <rect
          x={selectionBox.x}
          y={selectionBox.y}
          width={selectionBox.w}
          height={selectionBox.h}
          fill="rgba(0, 240, 255, 0.14)"
          stroke="#00f0ff"
          strokeWidth="2"
          strokeDasharray="6 4"
        />
      )}

      {selectedDrawingsBounds &&
        (() => {
          const cx = selectedDrawingsBounds.x + selectedDrawingsBounds.w / 2;
          const cy = selectedDrawingsBounds.y + selectedDrawingsBounds.h / 2;
          const dx = draggingDrawingsDelta ? draggingDrawingsDelta.dx : 0;
          const dy = draggingDrawingsDelta ? draggingDrawingsDelta.dy : 0;
          const handleX = cx + dx;
          const handleY = selectedDrawingsBounds.y - 28 + dy;

          return (
            <g
              transform={
                rotatingAngle
                  ? `rotate(${(rotatingAngle * 180) / Math.PI} ${cx} ${cy})`
                  : undefined
              }
            >
              <rect
                x={selectedDrawingsBounds.x + dx}
                y={selectedDrawingsBounds.y + dy}
                width={selectedDrawingsBounds.w}
                height={selectedDrawingsBounds.h}
                fill="rgba(255, 204, 0, 0.08)"
                stroke="#ffcc00"
                strokeWidth="2.5"
                strokeDasharray="8 5"
              />
              <line
                x1={cx + dx}
                y1={selectedDrawingsBounds.y + dy}
                x2={handleX}
                y2={handleY}
                stroke="#ffcc00"
                strokeWidth="2"
              />
              <circle
                cx={handleX}
                cy={handleY}
                r="11"
                fill="#ffcc00"
                stroke="#001b3a"
                strokeWidth="2.5"
                style={{ cursor: "crosshair", pointerEvents: "all" }}
              />
              <text
                x={handleX}
                y={handleY + 4}
                textAnchor="middle"
                fontSize="12"
                fontWeight="bold"
                fill="#001b3a"
                style={{ pointerEvents: "none", userSelect: "none" }}
              >
                ↻
              </text>
              {rotatingAngle !== 0 && (
                <text
                  x={handleX}
                  y={handleY - 14}
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight="bold"
                  fill="#00f0ff"
                  stroke="#001b3a"
                  strokeWidth="3"
                  paintOrder="stroke"
                  style={{ pointerEvents: "none" }}
                >
                  {Math.round((rotatingAngle * 180) / Math.PI)}°
                </text>
              )}
            </g>
          );
        })()}

      {activeMeasureLine && measureStats && (
        <BoardMeasurementLayer
          measureShape={measureShape}
          measureStats={measureStats}
          measureLine={activeMeasureLine}
        />
      )}
    </svg>
  );
});

export default BoardSelectionOverlay;
