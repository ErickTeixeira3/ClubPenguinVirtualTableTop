import { getActiveCombatant } from "../../engines/turn/index.js";
import CPButton from "../ui/CPButton.jsx";
import { Z_LAYERS } from "../ui/zLayers.js";

export default function TurnTracker({
  turnState,
  isGM = false,
  onRegressTurn,
  onAdvanceTurn,
  onStopTurnCombat
}) {
  if (!turnState?.active) return null;

  const activeCombatant = getActiveCombatant(turnState);

  return (
    <div
      style={{
        position: "absolute",
        top: "14px",
        left: "14px",
        zIndex: Z_LAYERS.hudBars,
        display: "flex",
        alignItems: "center",
        gap: "8px",
        background: "rgba(11, 25, 44, 0.92)",
        border: "2px solid #f59e0b",
        borderRadius: "999px",
        padding: "4px 12px",
        color: "#ffffff",
        fontSize: "12px",
        fontWeight: 900,
        boxShadow: "0 4px 14px rgba(0,0,0,0.55)"
      }}
    >
      <span style={{ color: "#fbbf24" }}>R{turnState.round}</span>
      <span>{activeCombatant?.name || "Turno"}</span>
      {activeCombatant && (
        <span style={{ color: "#38bdf8", fontSize: "11px" }}>
          {Math.max(
            0,
            activeCombatant.movementBudgetMeters -
              activeCombatant.movementUsedMeters
          )
            .toFixed(1)
            .replace(".", ",")}
          m
        </span>
      )}
      {isGM && (
        <>
          <CPButton
            type="button"
            style={{ padding: "2px 6px", fontSize: "10px", height: "22px" }}
            onClick={onRegressTurn}
            title="Turno Anterior"
          >
            ◀
          </CPButton>
          <CPButton
            type="button"
            variant="gold"
            style={{ padding: "2px 6px", fontSize: "10px", height: "22px" }}
            onClick={onAdvanceTurn}
            title="Próximo Turno"
          >
            ▶
          </CPButton>
          <CPButton
            type="button"
            variant="orange"
            style={{ padding: "2px 6px", fontSize: "10px", height: "22px" }}
            onClick={onStopTurnCombat}
            title="Encerrar Turnos"
          >
            ■
          </CPButton>
        </>
      )}
    </div>
  );
}
