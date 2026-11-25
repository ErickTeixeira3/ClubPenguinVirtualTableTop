import React from "react";
import { renderCpFlashIcon } from "../sheets/CpFlashIcons";
import WindowModal from "../ui/WindowModal";
import { Z_LAYERS } from "../../constants/zLayers";

function formatCombatEntryCost(entry) {
  if (!entry) return "";
  if (entry.sourceType === "ability") {
    return [
      entry.costMp > 0 ? `${entry.costMp} MP` : "",
      entry.costHp > 0 ? `${entry.costHp} HP` : ""
    ]
      .filter(Boolean)
      .join("/");
  }
  if (entry.consumeOnUse) {
    const qty = entry.qty ?? entry.quantity ?? 1;
    return `1 un. (${qty})`;
  }
  return "";
}

export function CombatResolutionErrorModal({ onClose, message }) {
  return (
    <WindowModal
      variant="cp"
      onClose={onClose}
      zIndex={Z_LAYERS.modalCombat}
      maxWidth="440px"
    >
      <div style={{ color: "#b91c1c", fontWeight: 800 }} role="alert">
        {message}
      </div>
      <button type="button" className="cp-btn" onClick={onClose}>
        Fechar
      </button>
    </WindowModal>
  );
}

export function CombatModalHeader({
  icon = "sword",
  title,
  badge = null,
  subtitle = null,
  subtitleColor = "#e0f2fe",
  onClose
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px"
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
        <div
          style={{
            width: "30px",
            height: "30px",
            borderRadius: "8px",
            background: "rgba(0, 27, 58, 0.35)",
            border: "1.5px solid rgba(255,255,255,0.4)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0
          }}
        >
          {renderCpFlashIcon(icon, 22)}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <h2
              className="cp-title"
              style={{
                fontSize: "18px",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap"
              }}
            >
              {title}
            </h2>
            {badge && (
              <span
                style={{
                  background: "#ffcc00",
                  color: "#001b3a",
                  fontWeight: 900,
                  fontSize: "11px",
                  padding: "1px 8px",
                  borderRadius: "999px",
                  border: "1.5px solid #001b3a",
                  flexShrink: 0
                }}
              >
                {badge}
              </span>
            )}
          </div>
          {subtitle && (
            <div style={{ fontSize: "11px", fontWeight: 800, color: subtitleColor }}>
              {subtitle}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        className="cp-btn cp-btn-orange"
        style={{ padding: "4px 10px", fontSize: "12px" }}
        onClick={onClose}
      >
        ✕
      </button>
    </div>
  );
}

export function CombatEntrySelector({
  label,
  actionLabel = null,
  onAction = null,
  placeholder = "Selecionar habilidade ou item...",
  entries = [],
  selectedEntries = [],
  dropdownValue = "",
  onSelect,
  onRemove,
  chipBorderColor = "#008be3",
  formulaPrefix = "",
  formulaStyle = null,
  renderExtraBadge = null
}) {
  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "4px"
        }}
      >
        <span
          style={{
            fontSize: "11px",
            fontWeight: 800,
            color: "#003264",
            textTransform: "uppercase"
          }}
        >
          {label}
        </span>
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            style={{
              background: "none",
              border: "none",
              color: "#02529c",
              fontSize: "11px",
              fontWeight: 800,
              textDecoration: "underline",
              cursor: "pointer",
              padding: 0
            }}
          >
            {actionLabel}
          </button>
        )}
      </div>

      <select
        className="cp-input"
        value={dropdownValue}
        onChange={(e) => onSelect?.(e.target.value)}
        style={{ fontSize: "12px" }}
      >
        <option value="">{placeholder}</option>
        {entries.map((entry) => {
          const costLabel = formatCombatEntryCost(entry);
          const ownerPrefix = entry.allyCharacterName ? `[${entry.allyCharacterName}] ` : "";
          return (
            <option key={entry.uid} value={entry.uid}>
              {ownerPrefix}
              {entry.name}
              {entry.formula ? ` [${entry.formula}]` : ""}
              {costLabel ? ` (${costLabel})` : ""}
            </option>
          );
        })}
      </select>

      {selectedEntries.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "6px",
            marginTop: "8px"
          }}
        >
          {selectedEntries.map((entry) => (
            <div
              key={entry.uid}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                padding: "6px 10px",
                borderRadius: "10px",
                background: "#ffffff",
                border: `2px solid ${chipBorderColor}`
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  minWidth: 0
                }}
              >
                {renderCpFlashIcon(entry.icon, 18)}
                <strong
                  style={{
                    fontSize: "12px",
                    color: "#001b3a",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap"
                  }}
                >
                  {entry.allyCharacterName ? `${entry.allyCharacterName}: ` : ""}
                  {entry.name}
                </strong>
                {entry.formula && (
                  <span
                    style={{
                      fontFamily: "var(--font-epf)",
                      fontSize: "11px",
                      fontWeight: 800,
                      borderRadius: "6px",
                      padding: "1px 5px",
                      ...(formulaStyle || {
                        color: "#b45309",
                        background: "#fef3c7",
                        border: "1px solid #f59e0b"
                      })
                    }}
                  >
                    {formulaPrefix}
                    {entry.formula}
                  </span>
                )}
                {renderExtraBadge?.(entry)}
              </div>
              <button
                type="button"
                onClick={() => onRemove?.(entry.uid)}
                style={{
                  background: "none",
                  border: "none",
                  color: "#dc2626",
                  fontWeight: 900,
                  fontSize: "13px",
                  cursor: "pointer"
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
