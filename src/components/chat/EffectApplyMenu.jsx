import { useRef, useState } from "react";
import {
  EFFECT_TYPE_META,
  EFFECT_TYPES,
  ID_PREFIXES
} from "../../domain/constants.js";
import { computeModifiedEffectValue } from "../../engines/combat/index.js";
import { EFFECT_TYPE_LABELS } from "./useRollCardModel.js";

const APPLY_EFFECT_OPTIONS = Object.entries(EFFECT_TYPE_META).map(
  ([id, meta]) => ({
    id,
    label: EFFECT_TYPE_LABELS[id] || id,
    resourceKey: meta?.resourceKey || null
  })
);

export default function EffectApplyMenu({
  msg,
  baseEffectVal = 0,
  defaultEffectType = EFFECT_TYPES.DAMAGE,
  targetEntries = [],
  allCharacters = [],
  sourceChar = null,
  targetedToken = null,
  onApplyEffect,
  onClose,
  createOpId = null
}) {
  const [effectType, setEffectType] = useState(
    EFFECT_TYPE_LABELS[defaultEffectType]
      ? defaultEffectType
      : EFFECT_TYPES.DAMAGE
  );
  const [customVal, setCustomVal] = useState(String(baseEffectVal));
  const [flatMod, setFlatMod] = useState("");
  const [selectedTargetId, setSelectedTargetId] = useState(
    targetEntries[0]?.tokenId || ""
  );
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const attemptOpRef = useRef({ key: null, opId: null });
  const opSeqRef = useRef(0);

  const activeTarget =
    targetEntries.find((entry) => entry.tokenId === selectedTargetId) ||
    targetEntries[0] ||
    null;

  const activeTargetChar = activeTarget?.characterId
    ? allCharacters.find((c) => c.id === activeTarget.characterId) || null
    : null;

  const activeTargetToken = activeTarget
    ? targetedToken?.id === activeTarget.tokenId
      ? targetedToken
      : {
          id: activeTarget.tokenId,
          characterId: activeTarget.characterId || null,
          label: activeTarget.label || "Alvo"
        }
    : null;

  const manualMods =
    flatMod !== "" && Number(flatMod) !== 0
      ? [
          {
            id: "gm_manual",
            label: "Ajuste",
            phase: "incoming",
            flatDelta: Number(flatMod) || 0,
            multiplier: 1
          }
        ]
      : [];

  const fullPreview = computeModifiedEffectValue({
    baseValue: baseEffectVal,
    scaleMode: "full",
    effectType,
    sourceCharacter: sourceChar,
    targetCharacter: activeTargetChar,
    targetToken: activeTargetToken,
    manualModifiers: manualMods
  });

  const halfPreview = computeModifiedEffectValue({
    baseValue: baseEffectVal,
    scaleMode: "half",
    effectType,
    sourceCharacter: sourceChar,
    targetCharacter: activeTargetChar,
    targetToken: activeTargetToken,
    manualModifiers: manualMods
  });

  const handleApply = async (scaleMode, extra = {}) => {
    if (submittingRef.current) return;

    const resolvedModifiers = extra.manualModifiers ?? manualMods;
    const signature = JSON.stringify({
      messageId: msg?.id || null,
      targetTokenId: activeTarget?.tokenId || null,
      scaleMode,
      effectType,
      customValue: extra.customValue ?? null,
      manualModifiers: resolvedModifiers
    });

    if (attemptOpRef.current.key !== signature || !attemptOpRef.current.opId) {
      opSeqRef.current += 1;
      let nextOpId = null;
      if (typeof createOpId === "function") {
        nextOpId = createOpId();
      } else {
        const suffix =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
            : `${Date.now().toString(36)}_${opSeqRef.current}`;
        nextOpId = `${ID_PREFIXES.OPERATION}_${suffix}`;
      }
      attemptOpRef.current = { key: signature, opId: nextOpId };
    }

    const opId = attemptOpRef.current.opId;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await onApplyEffect?.({
        msg,
        opId,
        targetTokenId: activeTarget?.tokenId || null,
        baseValue: baseEffectVal,
        scaleMode,
        effectType,
        manualModifiers: resolvedModifiers,
        ...(extra.customValue !== undefined
          ? { customValue: extra.customValue }
          : {})
      });
      if (result) {
        attemptOpRef.current = { key: null, opId: null };
        onClose?.();
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        marginTop: "8px",
        padding: "8px",
        borderRadius: "10px",
        background: "#0f172a",
        border: "2px solid #38bdf8",
        color: "#f8fafc",
        display: "flex",
        flexDirection: "column",
        gap: "6px"
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: "10px",
          fontWeight: 900,
          color: "#38bdf8"
        }}
      >
        {targetEntries.length > 1 ? (
          <select
            aria-label="Alvo do efeito"
            value={activeTarget?.tokenId || ""}
            onChange={(e) => setSelectedTargetId(e.target.value)}
            style={{
              background: "#1e293b",
              color: "#38bdf8",
              border: "1px solid #475569",
              borderRadius: "6px",
              fontSize: "10px",
              fontWeight: 800,
              padding: "1px 4px",
              maxWidth: "140px"
            }}
          >
            {targetEntries.map((tgt) => (
              <option key={tgt.tokenId} value={tgt.tokenId}>
                🎯 {tgt.label || "Alvo"}
              </option>
            ))}
          </select>
        ) : (
          <span>🎯 {activeTarget?.label || "Sem alvo da mensagem"}</span>
        )}
        <select
          aria-label="Tipo de efeito"
          value={effectType}
          onChange={(e) => setEffectType(e.target.value)}
          style={{
            background: "#1e293b",
            color: "#ffffff",
            border: "1px solid #475569",
            borderRadius: "6px",
            fontSize: "10px",
            fontWeight: 800,
            padding: "1px 4px"
          }}
        >
          {APPLY_EFFECT_OPTIONS.map((et) => (
            <option key={et.id} value={et.id}>
              {et.label}
            </option>
          ))}
        </select>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "5px" }}>
        <button
          type="button"
          disabled={submitting}
          onClick={() => handleApply("full")}
          style={{
            padding: "5px 6px",
            borderRadius: "8px",
            border: "1.5px solid #22c55e",
            background: "#14532d",
            color: "#ffffff",
            fontSize: "10px",
            fontWeight: 900,
            cursor: submitting ? "not-allowed" : "pointer",
            opacity: submitting ? 0.6 : 1
          }}
        >
          Completo ({fullPreview?.finalValue ?? baseEffectVal})
        </button>

        <button
          type="button"
          disabled={submitting}
          onClick={() => handleApply("half")}
          style={{
            padding: "5px 6px",
            borderRadius: "8px",
            border: "1.5px solid #eab308",
            background: "#713f12",
            color: "#ffffff",
            fontSize: "10px",
            fontWeight: 900,
            cursor: submitting ? "not-allowed" : "pointer",
            opacity: submitting ? 0.6 : 1
          }}
        >
          Metade ({halfPreview?.finalValue ?? Math.floor(baseEffectVal / 2)})
        </button>
      </div>

      <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
        <input
          type="number"
          value={customVal}
          onChange={(e) => setCustomVal(e.target.value)}
          placeholder="Valor"
          style={{
            width: "64px",
            background: "#020617",
            border: "1px solid #475569",
            borderRadius: "6px",
            color: "#ffffff",
            fontSize: "11px",
            fontWeight: 800,
            padding: "3px 6px"
          }}
        />
        <button
          type="button"
          disabled={submitting}
          onClick={() =>
            handleApply("custom", {
              customValue: Number(customVal) || 0,
              manualModifiers: []
            })
          }
          style={{
            flex: 1,
            padding: "4px 6px",
            borderRadius: "6px",
            border: "1.5px solid #38bdf8",
            background: "#0369a1",
            color: "#ffffff",
            fontSize: "10px",
            fontWeight: 900,
            cursor: submitting ? "not-allowed" : "pointer",
            opacity: submitting ? 0.6 : 1
          }}
        >
          Personalizado
        </button>
        <input
          type="number"
          value={flatMod}
          onChange={(e) => setFlatMod(e.target.value)}
          placeholder="Mod ±"
          title="Modificador de Redução/Aumento (ex: -2 ou +4)"
          style={{
            width: "54px",
            background: "#020617",
            border: "1px solid #475569",
            borderRadius: "6px",
            color: "#fbbf24",
            fontSize: "10px",
            fontWeight: 800,
            padding: "3px 5px"
          }}
        />
      </div>
    </div>
  );
}
