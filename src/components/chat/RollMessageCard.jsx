import { useState } from "react";
import { renderCpFlashIcon } from "../sheets/CpFlashIcons";
import EffectApplyMenu from "./EffectApplyMenu";
import MessageHeader from "./MessageHeader";
import RollLines from "./RollLines";
import SaveRequestButton from "./SaveRequestButton";
import { TargetOutcomeBadges, TargetTitleBadge } from "./TargetBadges";
import { EFFECT_TYPE_LABELS, useRollCardModel } from "./useRollCardModel.js";

export default function RollMessageCard({
  msg,
  targetedToken = null,
  allCharacters = [],
  user = null,
  isGM = false,
  characters = [],
  messages = [],
  campaignId,
  onRequestDelete = null,
  onDeleteMessage = null,
  onOpenDamageModal,
  onOpenSavingThrowModal,
  onApplyEffect
}) {
  const [effectMenuOpen, setEffectMenuOpen] = useState(false);

  const model = useRollCardModel({
    msg,
    targetedToken,
    allCharacters,
    characters,
    user,
    isGM,
    messages
  });

  if (!model) return null;

  const {
    roll,
    isSecret,
    isAttackMessage,
    targetEntries,
    isPendingHitEval,
    hasHitOutcome,
    saveOutcome,
    canRollDeferredDamage,
    isCritSuggested,
    saveReq,
    saveResponseMsg,
    saveResponseOutcome,
    canRespondToSave,
    costBadge,
    rollsList,
    baseEffectVal,
    defaultEffectType,
    appliedEffectsList,
    sourceChar,
    cardStyle
  } = model;

  const handleDeleteClick = onRequestDelete || (onDeleteMessage ? () => onDeleteMessage(msg.id) : null);

  return (
    <div
      onContextMenu={(e) => {
        if (!isGM) return;
        e.preventDefault();
        e.stopPropagation();
        setEffectMenuOpen((prev) => !prev);
      }}
      style={{
        background: cardStyle.cardBg,
        color: isSecret ? "#e2f1ff" : "var(--cp-text-dark)",
        border: `3.5px solid ${cardStyle.borderColor}`,
        borderRadius: "14px",
        padding: "8px 10px",
        boxShadow: cardStyle.cardBoxShadow,
        position: "relative"
      }}
    >
      <MessageHeader
        msg={msg}
        campaignId={campaignId}
        isSecret={isSecret}
        color="inherit"
        isGM={isGM}
        onRequestDelete={handleDeleteClick}
        secretBadge={
          <span
            className="cp-badge cp-badge-gm"
            style={{ fontSize: "9px", padding: "1px 6px" }}
          >
            SECRETO
          </span>
        }
        rightSlot={
          <>
            <TargetOutcomeBadges
              isPendingHitEval={isPendingHitEval}
              hasHitOutcome={hasHitOutcome}
              targetEntries={targetEntries}
              saveOutcome={saveOutcome}
            />
            {costBadge && (
              <span
                style={{
                  background: "#02529c",
                  color: "#ffffff",
                  borderRadius: "999px",
                  padding: "1px 6px",
                  fontSize: "10px"
                }}
              >
                -{costBadge.amount} {costBadge.resource}
              </span>
            )}
            {isGM && (
              <button
                type="button"
                onClick={() => setEffectMenuOpen((prev) => !prev)}
                title="Aplicar Efeito"
                style={{
                  background: effectMenuOpen
                    ? "#02529c"
                    : "rgba(2, 82, 156, 0.14)",
                  border: "1px solid #02529c",
                  color: effectMenuOpen
                    ? "#ffffff"
                    : isSecret
                      ? "#90caf9"
                      : "#02529c",
                  borderRadius: "6px",
                  cursor: "pointer",
                  fontWeight: 900,
                  fontSize: "10px",
                  padding: "0px 5px",
                  lineHeight: "16px"
                }}
              >
                ▾
              </button>
            )}
          </>
        }
      />

      <div
        style={{
          fontFamily: "var(--font-display)",
          fontSize: "15px",
          color: cardStyle.borderColor,
          marginBottom: "4px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px"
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
          {roll.icon && (
            <div
              style={{
                width: "22px",
                height: "22px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0
              }}
            >
              {renderCpFlashIcon(roll.icon, 20)}
            </div>
          )}
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap"
            }}
          >
            {roll.title}
          </span>
        </div>

        <TargetTitleBadge
          isAttackMessage={isAttackMessage}
          targetEntries={targetEntries}
          isSecret={isSecret}
        />
      </div>

      <RollLines
        rollsList={rollsList}
        isSecret={isSecret}
        hasHitOutcome={hasHitOutcome}
        borderColor={cardStyle.borderColor}
      />

      {canRollDeferredDamage && (
        <button
          type="button"
          onClick={() => onOpenDamageModal?.(msg)}
          style={{
            marginTop: "6px",
            width: "100%",
            padding: "6px 10px",
            borderRadius: "10px",
            border: isCritSuggested
              ? "2px solid #f59e0b"
              : "2px solid #02529c",
            background: isCritSuggested
              ? "linear-gradient(180deg, #fef08a 0%, #f59e0b 100%)"
              : "linear-gradient(180deg, #38bdf8 0%, #0284c7 100%)",
            color: isCritSuggested ? "#1e293b" : "#ffffff",
            fontWeight: 900,
            fontSize: "12px",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: isCritSuggested
              ? "0 0 12px rgba(245, 158, 11, 0.55), 0 2px 0 #78350f"
              : "0 2px 0 #001b3a"
          }}
        >
          Rolar dano
        </button>
      )}

      <SaveRequestButton
        saveReq={saveReq}
        parentMessageId={msg.id}
        saveResponseMsg={saveResponseMsg}
        saveResponseOutcome={saveResponseOutcome}
        canRespondToSave={canRespondToSave}
        onOpenSavingThrowModal={onOpenSavingThrowModal}
      />

      {msg.content && (
        <div
          style={{
            fontSize: "11px",
            marginTop: "6px",
            opacity: 0.9
          }}
        >
          {msg.content}
        </div>
      )}

      {appliedEffectsList.length > 0 && (
        <div
          style={{
            marginTop: "6px",
            display: "flex",
            flexWrap: "wrap",
            gap: "4px"
          }}
        >
          {appliedEffectsList.map((eff) => (
            <span
              key={eff.opId}
              style={{
                fontSize: "10px",
                fontWeight: 800,
                background: "rgba(15, 23, 42, 0.85)",
                color: "#f8fafc",
                borderRadius: "6px",
                padding: "2px 6px"
              }}
            >
              ✓ {EFFECT_TYPE_LABELS[eff.effectType] || eff.effectType}:{" "}
              {eff.finalValue} em {eff.targetLabel}
            </span>
          ))}
        </div>
      )}

      {isGM && effectMenuOpen && (
        <EffectApplyMenu
          msg={msg}
          baseEffectVal={baseEffectVal}
          defaultEffectType={defaultEffectType}
          targetEntries={targetEntries}
          allCharacters={allCharacters}
          sourceChar={sourceChar}
          targetedToken={targetedToken}
          onApplyEffect={onApplyEffect}
          onClose={() => setEffectMenuOpen(false)}
        />
      )}
    </div>
  );
}
