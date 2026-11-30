export function TargetOutcomeBadges({
  isPendingHitEval,
  hasHitOutcome,
  targetEntries = [],
  saveOutcome = null
}) {
  return (
    <>
      {isPendingHitEval && (
        <span
          style={{
            background: "#78350f",
            color: "#fef08a",
            border: "1px solid #f59e0b",
            borderRadius: "999px",
            padding: "1px 6px",
            fontSize: "10px",
            fontWeight: 900
          }}
        >
          AGUARDANDO AVALIAÇÃO
        </span>
      )}

      {hasHitOutcome &&
        (targetEntries.length > 1 ? (
          targetEntries.map((tgt, idx) => (
            <span
              key={tgt.tokenId || idx}
              style={{
                background: tgt.hit ? "#14532d" : "#7f1d1d",
                color: "#ffffff",
                border: `1px solid ${tgt.hit ? "#22c55e" : "#ef4444"}`,
                borderRadius: "999px",
                padding: "1px 6px",
                fontSize: "10px",
                fontWeight: 900
              }}
            >
              🎯 {tgt.label}: {tgt.hit ? "ACERTOU" : "ERROU"}
            </span>
          ))
        ) : targetEntries[0] ? (
          <span
            style={{
              background: targetEntries[0].hit ? "#15803d" : "#b91c1c",
              color: "#ffffff",
              borderRadius: "999px",
              padding: "1px 6px",
              fontSize: "10px",
              fontWeight: 900
            }}
          >
            {targetEntries[0].hit ? "ACERTOU" : "ERROU"}
          </span>
        ) : null)}

      {saveOutcome && (
        <span
          style={{
            background: saveOutcome.passed ? "#15803d" : "#b91c1c",
            color: "#ffffff",
            borderRadius: "999px",
            padding: "1px 6px",
            fontSize: "10px",
            fontWeight: 900
          }}
        >
          CD {saveOutcome.dc} • {saveOutcome.passed ? "SUCESSO" : "FALHA"}
        </span>
      )}
    </>
  );
}

export function TargetTitleBadge({
  isAttackMessage,
  targetEntries = [],
  isSecret = false
}) {
  if (!isAttackMessage) return null;

  if (targetEntries.length > 0) {
    return (
      <span
        style={{
          fontFamily: "var(--font-body)",
          fontSize: "10px",
          fontWeight: 800,
          background: "rgba(225, 29, 72, 0.14)",
          color: isSecret ? "#fda4af" : "#be123c",
          border: "1px solid rgba(225, 29, 72, 0.35)",
          borderRadius: "999px",
          padding: "1px 7px",
          flexShrink: 0
        }}
      >
        🎯{" "}
        {targetEntries.length > 1
          ? `${targetEntries.length} Alvos (${targetEntries.map((t) => t.label).join(", ")})`
          : targetEntries[0].label}
      </span>
    );
  }

  return (
    <span
      style={{
        fontFamily: "var(--font-body)",
        fontSize: "10px",
        fontWeight: 800,
        background: "rgba(100, 116, 139, 0.14)",
        color: isSecret ? "#cbd5e1" : "#475569",
        border: "1px solid rgba(100, 116, 139, 0.35)",
        borderRadius: "999px",
        padding: "1px 7px",
        flexShrink: 0
      }}
    >
      SEM AVALIAÇÃO
    </span>
  );
}
