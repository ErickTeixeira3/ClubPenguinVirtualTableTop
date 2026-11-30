import CPButton from "../ui/CPButton";

const QUICK_DICE = [4, 6, 8, 10, 12, 20, 100];

export default function QuickDiceRoller({
  rollVisibility = "public",
  onChangeRollVisibility,
  onRollQuickDie
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        background: "#ffffff",
        border: "2px solid var(--cp-blue-border)",
        borderRadius: "10px",
        padding: "6px",
        flexShrink: 0
      }}
    >
      <div style={{ display: "flex", gap: "4px" }}>
        <CPButton
          variant={rollVisibility === "public" ? "gold" : "default"}
          style={{ flex: 1, padding: "4px 6px", fontSize: "11px" }}
          onClick={() => onChangeRollVisibility?.("public")}
        >
          Pública
        </CPButton>
        <CPButton
          variant="epf"
          className={rollVisibility === "gm_only" ? "active" : ""}
          style={{ flex: 1, padding: "4px 6px", fontSize: "11px" }}
          onClick={() => onChangeRollVisibility?.("gm_only")}
        >
          Secreta (GM)
        </CPButton>
      </div>

      <div
        style={{
          display: "flex",
          gap: "4px",
          justifyContent: "space-between"
        }}
      >
        {QUICK_DICE.map((sides) => (
          <CPButton
            key={sides}
            style={{
              flex: 1,
              padding: "4px 2px",
              fontSize: "11px",
              borderRadius: "8px"
            }}
            onClick={() => onRollQuickDie?.(sides)}
          >
            d{sides}
          </CPButton>
        ))}
      </div>
    </div>
  );
}
