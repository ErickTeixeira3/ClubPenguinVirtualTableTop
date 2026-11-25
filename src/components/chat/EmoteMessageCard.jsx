import { renderCpFlashIcon } from "../sheets/CpFlashIcons";
import MessageHeader from "./MessageHeader";

export default function EmoteMessageCard({
  msg,
  campaignId,
  isGM = false,
  onRequestDelete = null
}) {
  const icon = msg?.emote?.icon || null;
  if (!icon) return null;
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
      <div style={{ display: "flex", alignItems: "center", padding: "4px 0" }}>
        <div
          style={{
            width: "36px",
            height: "36px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center"
          }}
        >
          {renderCpFlashIcon(icon, 34)}
        </div>
      </div>
    </div>
  );
}
