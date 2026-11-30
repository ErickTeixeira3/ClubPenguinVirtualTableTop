export default function RollLines({
  rollsList = [],
  isSecret = false,
  hasHitOutcome = false,
  borderColor = "#02529c"
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px"
      }}
    >
      {rollsList.map((r, idx) => {
        const hasResolvedDiff =
          r.formulaResolved &&
          String(r.formulaResolved).trim() !==
            String(r.formulaOriginal || "").trim();
        const hasDice =
          Array.isArray(r.diceBreakdown) && r.diceBreakdown.length > 0;

        return (
          <div
            key={idx}
            style={{
              background: isSecret
                ? "rgba(0, 240, 255, 0.08)"
                : hasHitOutcome
                  ? "rgba(255, 255, 255, 0.92)"
                  : "rgba(240, 248, 255, 0.85)",
              border:
                hasHitOutcome && idx === 0
                  ? `2px solid ${borderColor}`
                  : "2px solid var(--cp-blue-border)",
              borderRadius: "10px",
              padding: "6px 8px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between"
            }}
          >
            <div
              style={{
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
                gap: "2px"
              }}
            >
              <div style={{ fontSize: "11px", fontWeight: 800 }}>{r.label}</div>
              {r.formulaOriginal && (
                <div
                  style={{
                    fontFamily: "var(--font-epf)",
                    fontSize: "11px",
                    color: isSecret ? "#cbd5e1" : "#1e293b",
                    opacity: 0.9
                  }}
                >
                  {r.formulaOriginal}
                </div>
              )}
              {hasResolvedDiff && (
                <div
                  style={{
                    fontFamily: "var(--font-epf)",
                    fontSize: "11px",
                    color: isSecret ? "#94a3b8" : "#475569",
                    opacity: 0.85
                  }}
                >
                  {r.formulaResolved}
                </div>
              )}
              {hasDice && (
                <div
                  style={{
                    fontSize: "10px",
                    fontWeight: 700,
                    color: isSecret ? "#38bdf8" : "#02529c",
                    marginTop: "1px"
                  }}
                >
                  Dados:{" "}
                  {r.diceBreakdown
                    .map((d) => `[${(d.rawRolls || []).join(", ")}]`)
                    .join(" ")}
                </div>
              )}
            </div>

            <div
              className="cp-title"
              style={{
                fontSize: "22px",
                color: r.isCrit
                  ? "#38c172"
                  : r.isFumble
                    ? "#ff5252"
                    : "#ffcc00",
                paddingLeft: "8px"
              }}
            >
              {r.total}
            </div>
          </div>
        );
      })}
    </div>
  );
}
