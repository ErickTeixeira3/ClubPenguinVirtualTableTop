import { useMemo } from "react";
import {
  EFFECT_TYPES,
  HIT_EVALUATION_STATUS,
  ROLL_KINDS
} from "../../domain/constants.js";
import {
  canSeeTargetOutcome,
  isUserResponsibleForSavingThrow
} from "../../domain/permissions.js";
import { evaluateSavingThrowOutcome } from "../../engines/combat/index.js";
import { isAttackRollMessage } from "../../engines/rolls/rollClassifier.js";

export const EFFECT_TYPE_LABELS = {
  [EFFECT_TYPES.DAMAGE]: "Dano (PV)",
  [EFFECT_TYPES.HEAL]: "Cura (PV)",
  [EFFECT_TYPES.MP_DAMAGE]: "Dreno de Energia (PE)",
  [EFFECT_TYPES.MP_HEAL]: "Recuperar Energia (PE)",
  [EFFECT_TYPES.UTILITY]: "Utilidade / Condição"
};

function findCharacterById(list, id) {
  if (!id || !Array.isArray(list)) return null;
  return list.find((c) => c?.id === id) || null;
}

export function buildRollCardModel({
  msg,
  targetedToken = null,
  allCharacters = [],
  characters = [],
  user = null,
  isGM = false,
  messages = []
}) {
  const roll = msg?.roll || null;
  if (!roll) return null;

  const isSecret = Boolean(msg.visibility && msg.visibility !== "public");
  const isAttackMessage = isAttackRollMessage({ roll });
  const isDamageRollMessage = roll.kind === ROLL_KINDS.DAMAGE;

  const targets = Array.isArray(roll.targets)
    ? roll.targets.filter((entry) => entry?.tokenId)
    : [];
  const evalResults = Array.isArray(roll.hitEvaluation?.results)
    ? roll.hitEvaluation.results
    : [];

  const targetEntries = targets.map((target) => {
    const outcome =
      evalResults.find((entry) => entry?.tokenId === target.tokenId) || null;
    return {
      tokenId: target.tokenId,
      sceneId: target.sceneId || null,
      characterId: target.characterId || null,
      label: target.label || "Alvo",
      hit: typeof outcome?.hit === "boolean" ? outcome.hit : null,
      crit: Boolean(outcome?.crit),
      fumble: Boolean(outcome?.fumble)
    };
  });

  const primaryTarget = targetEntries[0] || null;
  const primaryTargetChar = primaryTarget?.characterId
    ? findCharacterById(allCharacters, primaryTarget.characterId) ||
      findCharacterById(characters, primaryTarget.characterId)
    : null;
  const primaryMessageToken = primaryTarget
    ? targetedToken?.id === primaryTarget.tokenId
      ? targetedToken
      : {
          id: primaryTarget.tokenId,
          characterId: primaryTarget.characterId,
          label: primaryTarget.label
        }
    : null;

  const showTargetOutcome = Boolean(
    primaryTarget &&
      canSeeTargetOutcome({
        uid: user?.uid,
        isGM,
        senderUid: msg.sender?.uid || null,
        token: primaryMessageToken,
        character: primaryTargetChar
      })
  );

  const hitEvalStatus = roll.hitEvaluation?.status || HIT_EVALUATION_STATUS.NONE;

  const isPendingHitEval =
    isAttackMessage &&
    !isDamageRollMessage &&
    targetEntries.length > 0 &&
    hitEvalStatus === HIT_EVALUATION_STATUS.PENDING;

  const hasHitOutcome =
    isAttackMessage &&
    !isDamageRollMessage &&
    showTargetOutcome &&
    hitEvalStatus === HIT_EVALUATION_STATUS.DONE &&
    targetEntries.some((entry) => typeof entry.hit === "boolean");

  const anyTargetHit = targetEntries.some((entry) => entry.hit === true);

  const respondsTo = roll.respondsTo || null;
  const parentSaveMsg = respondsTo
    ? (messages || []).find(
        (m) =>
          m?.id === respondsTo.messageId ||
          m?.roll?.savingThrowRequest?.id === respondsTo.saveId
      ) || null
    : null;
  const parentSaveReq = parentSaveMsg?.roll?.savingThrowRequest || null;
  const saveOutcome =
    respondsTo && parentSaveReq
      ? evaluateSavingThrowOutcome({
          dc: parentSaveReq.dc,
          rollTotal: roll.rolls?.[0]?.total
        })
      : null;

  let cardBg = isSecret ? "#0b192c" : "#ffffff";
  let borderColor = roll.color || "#02529c";
  let cardBoxShadow = "0 3px 0 #001b3a";

  if (hasHitOutcome) {
    if (anyTargetHit) {
      cardBg = isSecret ? "#064e3b" : "#dcfce7";
      borderColor = "#16a34a";
      cardBoxShadow = "0 0 12px rgba(22, 163, 74, 0.55), 0 3px 0 #14532d";
    } else {
      cardBg = isSecret ? "#7f1d1d" : "#fee2e2";
      borderColor = "#dc2626";
      cardBoxShadow = "0 0 12px rgba(220, 38, 38, 0.55), 0 3px 0 #7f1d1d";
    }
  } else if (saveOutcome) {
    if (saveOutcome.passed) {
      cardBg = isSecret ? "#064e3b" : "#dcfce7";
      borderColor = "#16a34a";
      cardBoxShadow = "0 0 12px rgba(22, 163, 74, 0.55), 0 3px 0 #14532d";
    } else {
      cardBg = isSecret ? "#7f1d1d" : "#fee2e2";
      borderColor = "#dc2626";
      cardBoxShadow = "0 0 12px rgba(220, 38, 38, 0.55), 0 3px 0 #7f1d1d";
    }
  }

  const secondary = roll.secondary || null;
  const canRollDeferredDamage = Boolean(
    secondary &&
      secondary.deferred &&
      !secondary.rolled &&
      typeof secondary.formula === "string" &&
      secondary.formula.trim().length > 0
  );
  const isCritSuggested = Boolean(roll.rolls?.[0]?.isCrit);

  const saveReq = roll.savingThrowRequest || null;
  const saveResponseMsg = saveReq
    ? (messages || []).find(
        (m) => m?.roll?.respondsTo?.saveId === saveReq.id
      ) || null
    : null;
  const saveResponseOutcome =
    saveReq && saveResponseMsg
      ? evaluateSavingThrowOutcome({
          dc: saveReq.dc,
          rollTotal: saveResponseMsg.roll?.rolls?.[0]?.total
        })
      : null;

  const canRespondToSave = saveReq
    ? Boolean(
        isGM ||
          isUserResponsibleForSavingThrow({
            uid: user?.uid,
            isGM,
            savingThrowRequest: saveReq,
            targetCharacter: saveReq.targetCharacterId
              ? findCharacterById(allCharacters, saveReq.targetCharacterId)
              : null
          })
      )
    : false;

  const resourceCost =
    msg.status !== "failed" && Array.isArray(roll.costs)
      ? roll.costs.find(
          (entry) =>
            entry &&
            typeof entry === "object" &&
            typeof entry.resource === "string" &&
            Number(entry.amount) > 0
        ) || null
      : null;
  const costBadge = resourceCost
    ? {
        resource: resourceCost.resource.toUpperCase(),
        amount: Number(resourceCost.amount)
      }
    : null;

  const rollsList = Array.isArray(roll.rolls) ? roll.rolls : [];
  const baseEffectVal =
    rollsList.length > 0
      ? Number(rollsList[rollsList.length - 1]?.total) || 0
      : 0;

  const defaultEffectType =
    secondary?.effectType ||
    (roll.kind === ROLL_KINDS.HEAL
      ? EFFECT_TYPES.HEAL
      : roll.kind === ROLL_KINDS.MP_DAMAGE
        ? EFFECT_TYPES.MP_DAMAGE
        : roll.kind === ROLL_KINDS.MP_HEAL
          ? EFFECT_TYPES.MP_HEAL
          : roll.kind === ROLL_KINDS.UTILITY
            ? EFFECT_TYPES.UTILITY
            : EFFECT_TYPES.DAMAGE);

  const appliedEffectsMap =
    roll.appliedEffects &&
    typeof roll.appliedEffects === "object" &&
    !Array.isArray(roll.appliedEffects)
      ? roll.appliedEffects
      : {};
  const appliedEffectsList = Object.entries(appliedEffectsMap).map(
    ([opId, eff]) => ({
      opId,
      ...(eff || {}),
      targetLabel: eff?.targetLabel || "Alvo"
    })
  );

  const sourceChar = msg.sender?.characterId
    ? findCharacterById(allCharacters, msg.sender.characterId)
    : null;

  return {
    roll,
    isSecret,
    isAttackMessage,
    isDamageRollMessage,
    targetEntries,
    primaryTarget,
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
    cardStyle: {
      cardBg,
      borderColor,
      cardBoxShadow
    }
  };
}

export function useRollCardModel({
  msg,
  targetedToken,
  allCharacters,
  characters,
  user,
  isGM,
  messages
}) {
  return useMemo(
    () =>
      buildRollCardModel({
        msg,
        targetedToken,
        allCharacters,
        characters,
        user,
        isGM,
        messages
      }),
    [msg, targetedToken, allCharacters, characters, user, isGM, messages]
  );
}
