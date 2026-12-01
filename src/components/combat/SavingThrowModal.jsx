import React, { useMemo, useState } from "react";
import { SAVE_ATTRIBUTES } from "../../domain/constants.js";
import {
  collectSavingThrowAssists,
  composeSavingThrowFormula
} from "../../engines/combat/index.js";
import { normalizeFormulaKey } from "../../engines/formula/index.js";
import WindowModal from "../ui/WindowModal";
import { Z_LAYERS } from "../ui/zLayers.js";
import {
  CombatEntrySelector,
  CombatModalHeader,
  CombatResolutionErrorModal
} from "./CombatModalShared.jsx";
import CPButton from "../ui/CPButton.jsx";

function resolveInitialAttrKey(savingThrowRequest) {
  const rawAttr = savingThrowRequest?.attributeKey;
  if (!rawAttr) return "vigor";
  return normalizeFormulaKey(rawAttr) || "vigor";
}

export default function SavingThrowModal({
  open,
  onClose,
  savingThrowRequest,
  defenderCharacter,
  characterResolutionError = null,
  onExecuteSavingThrow,
}) {
  const [selectedAttrKey, setSelectedAttrKey] = useState(() =>
    resolveInitialAttrKey(savingThrowRequest)
  );
  const [rollMode, setRollMode] = useState("normal"); // "normal" | "advantage" | "disadvantage"
  const [extraBonus, setExtraBonus] = useState("");
  const [selectedAssistIds, setSelectedAssistIds] = useState([]);
  const [assistDropdownId, setAssistDropdownId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Opções de Atributos + Perícias da ficha do defensor (extensível a partir de atributos/perícias dinâmicos)
  const attributeOptions = useMemo(() => {
    const map = new Map();
    if (defenderCharacter?.attributes && typeof defenderCharacter.attributes === "object") {
      Object.values(defenderCharacter.attributes).forEach((attr) => {
        const key = attr?.key || normalizeFormulaKey(attr?.label || "");
        if (!key || map.has(key)) return;
        map.set(key, {
          id: key,
          label: attr.label || key,
          formula: `@${key}`
        });
      });
    }

    SAVE_ATTRIBUTES.forEach((sa) => {
      if (!map.has(sa.id)) {
        map.set(sa.id, { id: sa.id, label: sa.label, formula: sa.formula });
      }
    });

    if (defenderCharacter) {
      const skills = Object.values(defenderCharacter.skills || {});
      skills.forEach((sk) => {
        if (!sk?.name) return;
        const key = sk.key || normalizeFormulaKey(sk.name);
        const attrKey = sk.attributeKey || "";
        if (!map.has(key)) {
          map.set(key, {
            id: key,
            label: sk.name,
            formula: attrKey ? `@${attrKey} + ${Number(sk.bonus) || 0}` : `${Number(sk.bonus) || 0}`,
          });
        }
      });
    }

    return Array.from(map.values());
  }, [defenderCharacter]);

  const currentAttrOption = useMemo(() => {
    return (
      attributeOptions.find((o) => o.id === selectedAttrKey) || {
        id: selectedAttrKey,
        label: savingThrowRequest?.attributeKey || "Resistência",
        formula: `@${selectedAttrKey}`,
      }
    );
  }, [attributeOptions, selectedAttrKey, savingThrowRequest?.attributeKey]);

  // Normalização única do engine (sem descartar assistências com d20 por regex — FUN-07)
  const availableAssists = useMemo(() => {
    return collectSavingThrowAssists(defenderCharacter);
  }, [defenderCharacter]);

  const selectedAssists = useMemo(() => {
    return selectedAssistIds
      .map((uid) => availableAssists.find((a) => a.uid === uid))
      .filter(Boolean);
  }, [selectedAssistIds, availableAssists]);

  const previewFormula = useMemo(() => {
    return composeSavingThrowFormula({
      baseAttributeFormula: currentAttrOption.formula,
      rollMode,
      extraBonus,
      selectedAssists
    });
  }, [currentAttrOption.formula, rollMode, extraBonus, selectedAssists]);

  if (!open || !savingThrowRequest) return null;

  if (characterResolutionError) {
    return (
      <CombatResolutionErrorModal
        onClose={onClose}
        message={characterResolutionError}
      />
    );
  }

  const parsedDc = Number(savingThrowRequest.dc);
  const dc = Number.isFinite(parsedDc) ? parsedDc : 10;

  const handleAddAssist = (uid) => {
    if (!uid) return;
    if (!selectedAssistIds.includes(uid)) {
      setSelectedAssistIds((prev) => [...prev, uid]);
    }
    setAssistDropdownId("");
  };

  const handleRemoveAssist = (uid) => {
    setSelectedAssistIds((prev) => prev.filter((id) => id !== uid));
  };

  const handleRoll = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const result = await onExecuteSavingThrow?.({
        savingThrowRequest,
        attributeLabel: currentAttrOption.label,
        formula: previewFormula,
        rollMode,
        extraBonus: extraBonus.trim(),
        selectedAssists,
        defenderCharacter,
      });
      if (result !== false) {
        onClose?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const subtitle = `${
    savingThrowRequest.targetName || defenderCharacter?.name || "Defensor"
  } • ${savingThrowRequest.sourceName || savingThrowRequest.sourceRollName || "Habilidade"}`;

  return (
    <WindowModal
      variant="cp"
      onClose={onClose}
      zIndex={Z_LAYERS.modalCombat}
      maxWidth="440px"
    >
      <CombatModalHeader
        icon="shield"
        title="TESTE DE RESISTÊNCIA"
        badge={`CD ${dc}`}
        subtitle={subtitle}
        subtitleColor="#e0f2fe"
        onClose={onClose}
      />

      {/* Body */}
      <div
        className="cp-window-inner"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "10px"
        }}
      >
        {savingThrowRequest.effectDescription && (
          <div
            style={{
              padding: "6px 10px",
              borderRadius: "10px",
              background: "#f3e8ff",
              border: "1.5px solid #9333ea",
              color: "#581c87",
              fontSize: "12px",
              fontWeight: 800
            }}
          >
            ⚡ {savingThrowRequest.effectDescription}
          </div>
        )}

        {/* Atributo / Perícia */}
        <div>
          <div
            style={{
              fontSize: "11px",
              fontWeight: 800,
              color: "#003264",
              textTransform: "uppercase",
              marginBottom: "4px"
            }}
          >
            Atributo / Perícia
          </div>
          <select
            className="cp-input"
            value={selectedAttrKey}
            onChange={(e) => setSelectedAttrKey(e.target.value)}
            style={{ fontSize: "12px" }}
          >
            {attributeOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label} ({opt.formula})
              </option>
            ))}
          </select>
        </div>

        {/* Desvantagem / Normal / Vantagem */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "6px" }}>
          <CPButton
            type="button"
            variant={rollMode === "disadvantage" ? "orange" : "default"}
            style={{ padding: "6px", fontSize: "11px" }}
            onClick={() => setRollMode("disadvantage")}
          >
            Desvantagem
          </CPButton>
          <CPButton
            type="button"
            variant={rollMode === "normal" ? "gold" : "default"}
            style={{ padding: "6px", fontSize: "11px" }}
            onClick={() => setRollMode("normal")}
          >
            Normal
          </CPButton>
          <CPButton
            type="button"
            variant={rollMode === "advantage" ? "green" : "default"}
            style={{ padding: "6px", fontSize: "11px" }}
            onClick={() => setRollMode("advantage")}
          >
            Vantagem
          </CPButton>
        </div>

        {/* Dado / Bônus Extra */}
        <div>
          <div
            style={{
              fontSize: "11px",
              fontWeight: 800,
              color: "#003264",
              textTransform: "uppercase",
              marginBottom: "4px"
            }}
          >
            Dado / Bônus Extra
          </div>
          <input
            type="text"
            className="cp-input"
            value={extraBonus}
            onChange={(e) => setExtraBonus(e.target.value)}
            placeholder="Ex: 1d4 + 2"
            style={{ fontFamily: "var(--font-epf)", fontSize: "13px" }}
          />
        </div>

        {/* Habilidade / Item para Auxiliar */}
        {availableAssists.length > 0 && (
          <CombatEntrySelector
            label="Usar Habilidade / Item"
            entries={availableAssists}
            selectedEntries={selectedAssists}
            dropdownValue={assistDropdownId}
            onSelect={handleAddAssist}
            onRemove={handleRemoveAssist}
            chipBorderColor="#9333ea"
            formulaStyle={{
              color: "#6b21a8",
              background: "#f3e8ff",
              border: "1px solid #a855f7"
            }}
          />
        )}

        {/* Botão Rolar */}
        <CPButton
          type="button"
          disabled={submitting}
          onClick={handleRoll}
          variant="gold"
          style={{
            width: "100%",
            padding: "10px",
            fontSize: "13px",
            marginTop: "4px"
          }}
        >
          🎲 Rolar {currentAttrOption.label} ({previewFormula})
        </CPButton>
      </div>
    </WindowModal>
  );
}
