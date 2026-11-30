import MessageAvatar from "./MessageAvatar";

export default function MessageHeader({
  msg,
  campaignId,
  isSecret = false,
  color = null,
  marginBottom = "4px",
  rightSlot = null,
  secretBadge = null,
  isGM = false,
  onRequestDelete = null
}) {
  const displayName = msg?.sender?.displayName || "Pinguim";

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        fontSize: "11px",
        fontWeight: 800,
        color: color ?? (isSecret ? "var(--epf-cyan-glow)" : "#02529c"),
        marginBottom,
        gap: "4px",
        flexWrap: "wrap"
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <MessageAvatar msg={msg} campaignId={campaignId} />
        <span>{displayName}</span>
      </div>

      <div
        style={{
          display: "flex",
          gap: "4px",
          alignItems: "center",
          flexWrap: "wrap"
        }}
      >
        {rightSlot}
        {isSecret && (secretBadge || <span>SECRETO</span>)}
        {isGM && typeof onRequestDelete === "function" && (
          <button
            type="button"
            aria-label="Excluir mensagem"
            title="Excluir mensagem"
            onClick={(e) => {
              e.stopPropagation();
              onRequestDelete(msg);
            }}
            style={{
              background: "transparent",
              border: "none",
              color: "#ef5350",
              cursor: "pointer",
              fontWeight: 800,
              fontSize: "11px"
            }}
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}
