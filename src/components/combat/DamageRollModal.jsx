import React, { useMemo, useState } from "react";
import { collectCombatTriggers, evaluateDcFormula } from "../../engines/combat/index.js";
import { composeDamageFormula, doubleDiceInFormula } from "../../engines/rolls/index.js";
import WindowModal from "../ui/WindowModal";
import { Z_LAYERS } from "../../constants/zLayers";
import {
  CombatEntrySelector,
  CombatModalHeader,
  CombatResolutionErrorModal
} from "./CombatModalShared.jsx";

function asTrimmedFormula(value) {
  return typeof value === "string" ? value.trim() : "";
}

export default function DamageRollModal({
  open,
  onClose,
  attackMessage,
  character,
  allCharacters = [],
  characterResolutionError = null,
  onExecuteDamageRoll,
}) {
  const [extraDamage, setExtraDamage] = useState("");
  const [selectedTriggerIds, setSelectedTriggerIds] = useState([]);
  const [selectedDropdownId, setSelectedDropdownId] = useState("");
  const [selectedAllyIds, setSelectedAllyIds] = useState([]);
  const [selectedAllyDropdownId, setSelectedAllyDropdownId] = useState("");
  const [showAllAbilities, setShowAllAbilities] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [hoveredMode, setHoveredMode] = useState(null); // "normal" | "crit" | null

  const rollData = attackMessage?.rollData || attackMessage?.roll || {};
  const damageConfig = rollData.damageConfig || {};
  const baseFormula =
    asTrimmedFormula(damageConfig.formula) ||
    asTrimmedFormula(rollData.secondary?.formula) ||
    asTrimmedFormula(attackMessage?.roll?.secondary?.formula) ||
    asTrimmedFormula(rollData.secondary?.formulaOriginal) ||
    asTrimmedFormula(attackMessage?.roll?.secondary?.formulaOriginal) ||
    asTrimmedFormula(rollData.rolls?.[1]?.formulaOriginal);
  const explicitCritFormula =
    asTrimmedFormula(damageConfig.critFormula) ||
    asTrimmedFormula(rollData.secondary?.critFormula) ||
    asTrimmedFormula(attackMessage?.roll?.secondary?.critFormula);
  const critFormula = useMemo(
    () => explicitCritFormula || doubleDiceInFormula(baseFormula),
    [explicitCritFormula, baseFormula]
  );

  const isCritSuggested = Boolean(
    rollData.primary?.isCrit ||
      rollData.rolls?.[0]?.isCrit ||
      damageConfig.isCritSuggested
  );

  // Coleta habilidades e itens elegíveis como gatilho de acerto
  const availableTriggers = useMemo(() => {
    return collectCombatTriggers(character, { includeAll: showAllAbilities });
  }, [character, showAllAbilities]);

  const selectedTriggers = useMemo(() => {
    return selectedTriggerIds
      .map((uid) => availableTriggers.find((t) => t.uid === uid))
      .filter(Boolean);
  }, [selectedTriggerIds, availableTriggers]);

  const availableAllyAssists = useMemo(() => {
    if (!character || !Array.isArray(allCharacters)) return [];
    const entries = [];
    for (const ally of allCharacters) {
      if (!ally?.id || ally.id === character.id || ally.type === "npc") continue;
      const allyTriggers = collectCombatTriggers(ally, { includeAll: showAllAbilities });
      for (const trig of allyTriggers) {
        entries.push({
          ...trig,
          uid: `ally_${ally.id}_${trig.uid}`,
          allyCharacterId: ally.id,
          allyCharacterName: ally.name || "Aliado"
        });
      }
    }
    return entries;
  }, [character, allCharacters, showAllAbilities]);

  const selectedAllyAssists = useMemo(() => {
    return selectedAllyIds
      .map((uid) => availableAllyAssists.find((t) => t.uid === uid))
      .filter(Boolean);
  }, [selectedAllyIds, availableAllyAssists]);

  const allSelectedFormulas = useMemo(
    () => [...selectedTriggers, ...selectedAllyAssists],
    [selectedTriggers, selectedAllyAssists]
  );

  const normalFormulaPreview = useMemo(() => {
    return (
      composeDamageFormula({
        isCrit: false,
        baseFormula,
        critFormula,
        extraDamage,
        triggerFormulas: allSelectedFormulas
      }) || baseFormula
    );
  }, [baseFormula, critFormula, extraDamage, allSelectedFormulas]);

  const critFormulaPreview = useMemo(() => {
    return (
      composeDamageFormula({
        isCrit: true,
        baseFormula,
        critFormula,
        extraDamage,
        triggerFormulas: allSelectedFormulas
      }) || critFormula
    );
  }, [baseFormula, critFormula, extraDamage, allSelectedFormulas]);

  if (!open || !attackMessage) return null;

  if (characterResolutionError) {
    return (
      <CombatResolutionErrorModal
        onClose={onClose}
        message={characterResolutionError}
      />
    );
  }

  const handleAddTrigger = (uid) => {
    if (!uid) return;
    if (!selectedTriggerIds.includes(uid)) {
      setSelectedTriggerIds((prev) => [...prev, uid]);
    }
    setSelectedDropdownId("");
  };

  const handleRemoveTrigger = (uid) => {
    setSelectedTriggerIds((prev) => prev.filter((id) => id !== uid));
  };

  const handleAddAllyAssist = (uid) => {
    if (!uid) return;
    if (!selectedAllyIds.includes(uid)) {
      setSelectedAllyIds((prev) => [...prev, uid]);
    }
    setSelectedAllyDropdownId("");
  };

  const handleRemoveAllyAssist = (uid) => {
    setSelectedAllyIds((prev) => prev.filter((id) => id !== uid));
  };

  const handleRoll = async (isCritMode) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const result = await onExecuteDamageRoll?.({
        isCrit: isCritMode,
        baseFormula,
        critFormula,
        extraDamage: extraDamage.trim(),
        selectedTriggers,
        selectedAllyAssists,
        attackMessage,
        character,
      });
      if (result !== false) {
        onClose?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const targetName =
    rollData.targetInfo?.name ||
    (Array.isArray(rollData.targets) && rollData.targets.length > 0
      ? rollData.targets.length === 1
        ? rollData.targets[0].label
        : `${rollData.targets.length} alvos`
      : null);

  return (
    <WindowModal
      variant="cp"
      onClose={onClose}
      zIndex={Z_LAYERS.modalCombat}
      maxWidth="440px"
    >
      <CombatModalHeader
        icon={rollData.icon || attackMessage.icon || rollData.rollIcon || "sword"}
        title={rollData.title || rollData.rollName || "ROLAR DANO"}
        subtitle={targetName ? `🎯 ${targetName}` : null}
        subtitleColor="#fecdd3"
        onClose={onClose}
      />

      {/* Body */}
      <div
        className="cp-window-inner"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "12px"
        }}
      >
        {/* Campo de Dano Extra */}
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
            Dano Extra
          </div>
          <input
            type="text"
            className="cp-input"
            value={extraDamage}
            onChange={(e) => setExtraDamage(e.target.value)}
            placeholder="Ex: 1d6 + 2"
            style={{ fontFamily: "var(--font-epf)", fontSize: "13px" }}
          />
        </div>

        {/* Seletor de Gatilho de Acerto */}
        <CombatEntrySelector
          label="Habilidade / Item (Gatilho)"
          actionLabel={showAllAbilities ? "Apenas Gatilhos" : "Mostrar Todas"}
          onAction={() => setShowAllAbilities((v) => !v)}
          entries={availableTriggers}
          selectedEntries={selectedTriggers}
          dropdownValue={selectedDropdownId}
          onSelect={handleAddTrigger}
          onRemove={handleRemoveTrigger}
          chipBorderColor="#008be3"
          formulaPrefix="+"
          renderExtraBadge={(trig) => {
            if (!trig.savingThrow?.enabled) return null;
            const dcVal = evaluateDcFormula(trig.savingThrow.dcFormula, character);
            return (
              <span
                style={{
                  fontSize: "10px",
                  fontWeight: 800,
                  color: "#6b21a8",
                  background: "#f3e8ff",
                  border: "1px solid #a855f7",
                  borderRadius: "6px",
                  padding: "1px 5px"
                }}
              >
                CD {dcVal}
              </span>
            );
          }}
        />

        {/* Assistência de Aliados (D-DER-3 / pendingCosts) */}
        {availableAllyAssists.length > 0 && (
          <CombatEntrySelector
            label="Assistência de Aliado"
            placeholder="Selecionar assistência de aliado..."
            entries={availableAllyAssists}
            selectedEntries={selectedAllyAssists}
            dropdownValue={selectedAllyDropdownId}
            onSelect={handleAddAllyAssist}
            onRemove={handleRemoveAllyAssist}
            chipBorderColor="#0d9488"
            formulaPrefix="+"
            formulaStyle={{
              color: "#0f766e",
              background: "#ccfbf1",
              border: "1px solid #14b8a6"
            }}
          />
        )}

        {/* Botões de Rolagem: Normal vs Crítico */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "10px",
            marginTop: "4px"
          }}
        >
          <button
            type="button"
            disabled={submitting}
            onMouseEnter={() => setHoveredMode("normal")}
            onMouseLeave={() => setHoveredMode(null)}
            onClick={() => handleRoll(false)}
            style={{
              position: "relative",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "12px 8px",
              borderRadius: "12px",
              cursor: "pointer",
              border: !isCritSuggested
                ? "3px solid #16a34a"
                : hoveredMode === "normal"
                ? "3px solid #0284c7"
                : "2.5px solid #64748b",
              background: !isCritSuggested
                ? "linear-gradient(180deg, #dcfce7 0%, #86efac 100%)"
                : "#ffffff",
              boxShadow: !isCritSuggested
                ? "0 0 14px rgba(22, 163, 74, 0.45), 0 3px 0 #14532d"
                : "0 3px 0 #334155",
              transition: "transform 0.1s ease, box-shadow 0.15s ease"
            }}
          >
            {!isCritSuggested && (
              <span
                style={{
                  position: "absolute",
                  top: "-9px",
                  right: "8px",
                  background: "#16a34a",
                  color: "#ffffff",
                  fontSize: "9px",
                  fontWeight: 900,
                  padding: "1px 7px",
                  borderRadius: "999px",
                  border: "1.5px solid #ffffff"
                }}
              >
                GOLPE NORMAL
              </span>
            )}
            <span
              style={{
                fontSize: "13px",
                fontWeight: 900,
                color: "#001b3a",
                textTransform: "uppercase"
              }}
            >
              Dano Normal
            </span>
            <span
              style={{
                marginTop: "3px",
                fontFamily: "var(--font-epf)",
                fontSize: "12px",
                fontWeight: 800,
                color: "#15803d"
              }}
            >
              {normalFormulaPreview}
            </span>
          </button>

          <button
            type="button"
            disabled={submitting}
            onMouseEnter={() => setHoveredMode("crit")}
            onMouseLeave={() => setHoveredMode(null)}
            onClick={() => handleRoll(true)}
            style={{
              position: "relative",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "12px 8px",
              borderRadius: "12px",
              cursor: "pointer",
              border: isCritSuggested
                ? "3px solid #d97706"
                : hoveredMode === "crit"
                ? "3px solid #f59e0b"
                : "2.5px solid #64748b",
              background: isCritSuggested
                ? "linear-gradient(180deg, #fef08a 0%, #fbbf24 100%)"
                : "#ffffff",
              boxShadow: isCritSuggested
                ? "0 0 18px rgba(245, 158, 11, 0.65), 0 3px 0 #78350f"
                : "0 3px 0 #334155",
              transition: "transform 0.1s ease, box-shadow 0.15s ease"
            }}
          >
            {isCritSuggested && (
              <span
                style={{
                  position: "absolute",
                  top: "-9px",
                  right: "8px",
                  background: "#d97706",
                  color: "#ffffff",
                  fontSize: "9px",
                  fontWeight: 900,
                  padding: "1px 7px",
                  borderRadius: "999px",
                  border: "1.5px solid #ffffff"
                }}
              >
                CRÍTICO!
              </span>
            )}
            <span
              style={{
                fontSize: "13px",
                fontWeight: 900,
                color: "#78350f",
                textTransform: "uppercase"
              }}
            >
              {explicitCritFormula ? "Dano Crítico" : "Dano Crítico (2x)"}
            </span>
            <span
              style={{
                marginTop: "3px",
                fontFamily: "var(--font-epf)",
                fontSize: "12px",
                fontWeight: 800,
                color: "#b45309"
              }}
            >
              {critFormulaPreview}
            </span>
          </button>
        </div>
      </div>
    </WindowModal>
  );
}
