import MessageHeader from "./MessageHeader";

export default function TextMessageCard({
  msg,
  campaignId,
  isGM = false,
  onRequestDelete = null
}) {
  const isSecret = Boolean(msg?.visibility && msg.visibility !== "public");

  return (
    <div
      style={{
        background: isSecret ? "#0b192c" : "#ffffff",
        color: isSecret ? "#e2f1ff" : "var(--cp-text-dark)",
        border: "2.5px solid var(--cp-blue-border)",
        borderRadius: "14px",
        padding: "8px 10px",
        boxShadow: "0 2px 0 rgba(0,27,58,0.2)"
      }}
    >
      <MessageHeader
        msg={msg}
        campaignId={campaignId}
        isSecret={isSecret}
        isGM={isGM}
        onRequestDelete={onRequestDelete}
      />
      <div style={{ fontSize: "13px", fontWeight: 700 }}>{msg?.content || ""}</div>
    </div>
  );
}
