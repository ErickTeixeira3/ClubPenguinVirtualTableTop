import { useCallback } from "react";
import { ROLL_KINDS } from "../domain/constants.js";
import { summarizeCombatEntryCosts } from "../engines/combat/index.js";
import { composeDamageFormula } from "../engines/rolls/index.js";
import {
  applyCombatEffect,
  consumeCombatCosts
} from "../services/combatService.js";
import { notifyError } from "../services/notificationService.js";

/**
 * Orquestra ações de rolagem de ficha, ping de habilidade, rolagem de dano diferido
 * (com gatilhos e assistências) e aplicação de efeitos de combate.
 */
export function useCombatRollActions({
  campaignId,
  campaign,
  user,
  isGM,
  resolvedSceneId,
  allCharacters = [],
  liveTokens = [],
  targetedTokens = [],
  activeCharacter = null,
  resolveActorToken,
  turnPolicy,
  rollVisibility = "public",
  executeRoll,
  sendSkillPing,
  updateCharacterResource,
  consumeCharacterItem,
  onActionBlocked = null,
  onAfterRollOrPing = null,
  onAfterDamageOrSave = null
}) {
  const handleExecuteSheetRoll = useCallback(
    async (incomingRollParams) => {
      const rollParams = incomingRollParams || {};
      const activeTargets =
        Array.isArray(rollParams.targetedTokens) &&
        rollParams.targetedTokens.length > 0
          ? rollParams.targetedTokens
          : targetedTokens;
      const primaryTarget =
        rollParams.targetedToken ?? activeTargets[0] ?? null;

      const actor = rollParams.character || activeCharacter;
      const resolvedActionKind =
        rollParams.trigger ||
        (rollParams.rollKind === ROLL_KINDS.SAVING_THROW
          ? "saving_throw"
          : rollParams.rollKind === ROLL_KINDS.CHECK
            ? "check"
            : "active");
      const isFollowUp = Boolean(
        rollParams.isFollowUp || rollParams.parentMessageId
      );
      const actCheck = turnPolicy.canActorAct(actor, resolvedActionKind, {
        isGM,
        isFollowUp
      });
      if (!actCheck.allowed) {
        if (onActionBlocked) {
          onActionBlocked(actCheck.reason);
        } else if (actCheck.reason) {
          notifyError(actCheck.reason);
        }
        return false;
      }

      if (
        rollParams.consumableItem?.consumeOnUse &&
        rollParams.consumableItem?.itemId
      ) {
        const liveItem = actor?.inventory?.[rollParams.consumableItem.itemId];
        const availableQty = Math.round(Number(liveItem?.qty ?? 0));
        if (!liveItem || availableQty <= 0) {
          notifyError("O item não possui unidades disponíveis para consumo.");
          return false;
        }
      }

      try {
        const sentMsg = await executeRoll({
          ...rollParams,
          character: actor,
          actorToken: resolveActorToken(actor),
          sceneId: resolvedSceneId,
          targetedToken: primaryTarget,
          targetedTokens:
            activeTargets.length > 0
              ? activeTargets
              : primaryTarget
                ? [primaryTarget]
                : [],
          allCharacters,
          consumableItem: rollParams.consumableItem || null,
          updateCharacterResource,
          consumeCharacterItem
        });
        if (!sentMsg) return false;

        await turnPolicy.consumeAction(actor, resolvedActionKind, {
          actCheck,
          isFollowUp
        });

        onAfterRollOrPing?.();
        return true;
      } catch (err) {
        notifyError(err, "Erro ao executar a rolagem.");
        return false;
      }
    },
    [
      targetedTokens,
      activeCharacter,
      turnPolicy,
      isGM,
      onActionBlocked,
      executeRoll,
      resolveActorToken,
      resolvedSceneId,
      allCharacters,
      updateCharacterResource,
      consumeCharacterItem,
      onAfterRollOrPing
    ]
  );

  const handlePingSkill = useCallback(
    async (pingParams) => {
      try {
        await sendSkillPing({
          character: pingParams?.character || activeCharacter,
          skill: pingParams?.skill,
          visibility: pingParams?.visibility || rollVisibility
        });
        onAfterRollOrPing?.();
        return true;
      } catch (err) {
        notifyError(err, "Erro ao enviar habilidade para o chat.");
        return false;
      }
    },
    [sendSkillPing, activeCharacter, rollVisibility, onAfterRollOrPing]
  );

  const handleExecuteDamageRoll = useCallback(
    async ({
      isCrit,
      baseFormula,
      critFormula,
      extraDamage,
      selectedTriggers = [],
      selectedAllyAssists = [],
      attackMessage,
      character
    }) => {
      const attacker =
        character ||
        allCharacters.find(
          (c) =>
            c.id ===
            (attackMessage?.sender?.characterId || attackMessage?.characterId)
        ) ||
        null;
      if (!attacker) {
        notifyError("A ficha que originou esta rolagem não está disponível.");
        return false;
      }

      const allSelectedModifiers = [
        ...selectedTriggers,
        ...selectedAllyAssists
      ];
      const combinedFormula = composeDamageFormula({
        isCrit,
        baseFormula,
        critFormula,
        extraDamage,
        triggerFormulas: allSelectedModifiers
      });

      const triggerWithSave = allSelectedModifiers.find(
        (t) => t.savingThrow?.enabled
      );
      const saveToAttach = triggerWithSave?.savingThrow || null;

      const triggerNames = allSelectedModifiers.map((t) =>
        t.allyCharacterName ? `${t.allyCharacterName}: ${t.name}` : t.name
      );
      const baseTitle = attackMessage?.roll?.title || "Ataque";
      const rollTitle = `${baseTitle} — ${isCrit ? "Dano Crítico" : "Dano"}${
        triggerNames.length > 0 ? ` (+ ${triggerNames.join(", ")})` : ""
      }`;

      const messageTargets = Array.isArray(attackMessage?.roll?.targets)
        ? attackMessage.roll.targets
        : [];
      const targetsOverride =
        messageTargets.length > 0 ? messageTargets : null;

      const triggerCostSummary = summarizeCombatEntryCosts(selectedTriggers);
      const hasOwnCosts =
        triggerCostSummary.mp > 0 ||
        triggerCostSummary.hp > 0 ||
        triggerCostSummary.itemsToConsume.length > 0;

      const allyCosts = [];
      for (const assist of selectedAllyAssists) {
        if (!assist?.allyCharacterId) continue;
        const summary = summarizeCombatEntryCosts([assist]);
        const costsObj = {};
        if (summary.mp > 0) costsObj.mp = summary.mp;
        if (summary.hp > 0) costsObj.hp = summary.hp;
        const itemId = summary.itemsToConsume[0]?.itemId || null;
        if (Object.keys(costsObj).length > 0 || itemId) {
          allyCosts.push({
            characterId: assist.allyCharacterId,
            costs: costsObj,
            itemId
          });
        }
      }

      try {
        await executeRoll({
          title: rollTitle,
          categoryColor: isCrit
            ? "#f59e0b"
            : attackMessage?.roll?.color || "#e53935",
          description:
            triggerNames.length > 0
              ? `Gatilhos: ${triggerNames.join(", ")}`
              : "",
          character: attacker,
          primaryFormula: combinedFormula,
          primaryLabel: isCrit ? "Dano Crítico (2x)" : "Dano",
          secondaryFormula: "",
          visibility: attackMessage?.visibility || rollVisibility,
          icon: attackMessage?.roll?.icon || "sword",
          targetedToken: null,
          allCharacters,
          effectType:
            triggerWithSave?.effectType ||
            attackMessage?.roll?.secondary?.effectType ||
            "damage",
          savingThrow: saveToAttach,
          rollKind: ROLL_KINDS.DAMAGE,
          deferSecondaryDamage: false,
          targetsOverride,
          parentMessageId: attackMessage?.id || null,
          allyCosts,
          costs: hasOwnCosts
            ? [
                {
                  kind: "combat_items",
                  characterId: attacker.id,
                  actorTokenId: resolveActorToken(attacker)?.id || null,
                  sceneId: resolvedSceneId,
                  items: selectedTriggers
                }
              ]
            : [],
          executeEffects: hasOwnCosts
            ? ({ opId }) =>
                consumeCombatCosts({
                  campaignId,
                  campaign,
                  user,
                  character: attacker,
                  actorToken: resolveActorToken(attacker),
                  sceneId: resolvedSceneId,
                  itemsToConsume: selectedTriggers,
                  updateCharacterResource,
                  consumeCharacterItem,
                  opId
                })
            : null
        });

        onAfterDamageOrSave?.();
        return true;
      } catch (err) {
        notifyError(err, "Erro ao executar rolagem de dano.");
        return false;
      }
    },
    [
      allCharacters,
      executeRoll,
      rollVisibility,
      resolveActorToken,
      resolvedSceneId,
      campaignId,
      campaign,
      user,
      updateCharacterResource,
      consumeCharacterItem,
      onAfterDamageOrSave
    ]
  );

  const handleApplyCombatEffect = useCallback(
    async ({
      msg,
      targetTokenId = null,
      opId = null,
      baseValue,
      scaleMode = "full",
      customValue = null,
      effectType = "damage",
      manualModifiers = []
    }) => {
      const messageTargets = Array.isArray(msg?.roll?.targets)
        ? msg.roll.targets
        : [];
      const targetRef = targetTokenId
        ? messageTargets.find((entry) => entry?.tokenId === targetTokenId) ||
          null
        : messageTargets[0] || null;
      const targetToken = targetRef?.tokenId
        ? liveTokens.find((token) => token.id === targetRef.tokenId) || null
        : null;
      const targetCharacter = targetRef?.characterId
        ? allCharacters.find(
            (character) => character.id === targetRef.characterId
          ) || null
        : null;
      const sourceCharacter = msg?.sender?.characterId
        ? allCharacters.find(
            (character) => character.id === msg.sender.characterId
          ) || null
        : null;
      try {
        return await applyCombatEffect({
          campaignId,
          user,
          message: msg,
          opId,
          targetTokenId: targetRef?.tokenId || null,
          baseValue,
          scaleMode,
          customValue,
          effectType,
          manualModifiers,
          sourceCharacter,
          targetCharacter,
          targetToken
        });
      } catch (err) {
        notifyError(err, "Erro ao aplicar efeito de combate.");
        return null;
      }
    },
    [liveTokens, allCharacters, campaignId, user]
  );

  return {
    handleExecuteSheetRoll,
    handlePingSkill,
    handleExecuteDamageRoll,
    handleApplyCombatEffect
  };
}
