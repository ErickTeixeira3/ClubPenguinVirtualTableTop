import { useCallback, useRef, useState } from "react";
import { ROLL_KINDS } from "../domain/constants.js";
import { canRespondToSavingThrow } from "../domain/permissions.js";
import { resolveSpeakerIdentity } from "../domain/speakerIdentity.js";
import { summarizeCombatEntryCosts } from "../engines/combat/index.js";
import { consumeCombatCosts } from "../services/combatService.js";
import { notifyError } from "../services/notificationService.js";

/**
 * Gerencia estado e ações de testes de resistência (abertura manual, descarte,
 * deduplicação em voo e execução da rolagem de resposta com custos).
 */
export function useSavingThrowActions({
  campaignId,
  campaign,
  user,
  isGM,
  myMember,
  membersByUid,
  resolvedSceneId,
  allCharacters = [],
  liveTokens = [],
  rollVisibility = "public",
  resolveActorToken,
  executeRoll,
  updateCharacterResource,
  consumeCharacterItem,
  onSaveAnswered = null,
  onAfterDamageOrSave = null
}) {
  const [manualSavingThrowReq, setManualSavingThrowReq] = useState(null);
  const [dismissedSaveIds, setDismissedSaveIds] = useState(() => new Set());
  const inFlightSaveIdsRef = useRef(new Set());

  const handleDismissSavingThrow = useCallback((saveId) => {
    if (!saveId) return;
    setDismissedSaveIds((prev) => {
      if (prev.has(saveId)) return prev;
      const next = new Set(prev);
      next.add(saveId);
      return next;
    });
    setManualSavingThrowReq((prev) => (prev?.id === saveId ? null : prev));
  }, []);

  const handleOpenSavingThrowModal = useCallback(
    (req) => {
      if (!req?.id) return;
      const targetCharacter = req.targetCharacterId
        ? allCharacters.find((c) => c.id === req.targetCharacterId) || null
        : null;
      if (
        !canRespondToSavingThrow({
          uid: user?.uid,
          isGM,
          savingThrowRequest: req,
          targetCharacter
        })
      ) {
        return;
      }
      const targetToken = req.targetTokenId
        ? liveTokens.find((t) => t.id === req.targetTokenId) || null
        : null;
      setManualSavingThrowReq({
        ...req,
        targetLabel: req.targetLabel || targetToken?.label || null
      });
    },
    [allCharacters, isGM, liveTokens, user?.uid]
  );

  const handleExecuteSavingThrow = useCallback(
    async ({
      savingThrowRequest,
      attributeLabel,
      formula,
      selectedAssists = [],
      defenderCharacter
    }) => {
      const saveId = savingThrowRequest?.id;
      if (!savingThrowRequest || !saveId) return false;
      if (inFlightSaveIdsRef.current.has(saveId)) return false;

      inFlightSaveIdsRef.current.add(saveId);

      try {
        const parsedDc = Number(savingThrowRequest.dc);
        const dc = Number.isFinite(parsedDc) ? parsedDc : 10;
        const assistCostSummary = summarizeCombatEntryCosts(selectedAssists);
        const hasAssistCosts =
          assistCostSummary.mp > 0 ||
          assistCostSummary.hp > 0 ||
          assistCostSummary.itemsToConsume.length > 0;

        const speaker = resolveSpeakerIdentity({
          character: defenderCharacter,
          user,
          member: myMember,
          membersByUid
        });

        const resolvedTargetToken = savingThrowRequest.targetTokenId
          ? liveTokens.find((t) => t.id === savingThrowRequest.targetTokenId) ||
            null
          : null;

        await executeRoll({
          title: `Resistência (${attributeLabel}) — ${savingThrowRequest.sourceName || "Teste"}`,
          categoryColor: "#7e22ce",
          description: savingThrowRequest.effectDescription || "",
          character: defenderCharacter,
          senderName:
            defenderCharacter?.name ||
            savingThrowRequest.targetLabel ||
            resolvedTargetToken?.label ||
            speaker.displayName,
          primaryFormula: formula,
          primaryLabel: `${attributeLabel} (CD ${dc})`,
          secondaryFormula: "",
          visibility: rollVisibility,
          icon: "shield",
          rollKind: ROLL_KINDS.SAVING_THROW,
          deferSecondaryDamage: false,
          respondedToSaveId: saveId,
          requestMessageId: savingThrowRequest.parentMessageId,
          parentMessageId: savingThrowRequest.parentMessageId,
          costs: hasAssistCosts
            ? [
                {
                  kind: "combat_items",
                  characterId: defenderCharacter?.id || null,
                  actorTokenId: savingThrowRequest.targetTokenId || null,
                  sceneId: savingThrowRequest.targetSceneId || resolvedSceneId,
                  items: selectedAssists
                }
              ]
            : [],
          executeEffects: hasAssistCosts
            ? ({ opId }) =>
                consumeCombatCosts({
                  campaignId,
                  campaign,
                  user,
                  character: defenderCharacter,
                  actorToken: resolveActorToken(
                    defenderCharacter,
                    savingThrowRequest.targetTokenId
                  ),
                  sceneId: savingThrowRequest.targetSceneId || resolvedSceneId,
                  itemsToConsume: selectedAssists,
                  updateCharacterResource,
                  consumeCharacterItem,
                  opId
                })
            : null
        });

        onSaveAnswered?.(saveId);
        handleDismissSavingThrow(saveId);
        onAfterDamageOrSave?.();
        return true;
      } catch (error) {
        notifyError(error);
        return false;
      } finally {
        inFlightSaveIdsRef.current.delete(saveId);
      }
    },
    [
      user,
      myMember,
      membersByUid,
      executeRoll,
      rollVisibility,
      resolvedSceneId,
      campaignId,
      campaign,
      liveTokens,
      resolveActorToken,
      updateCharacterResource,
      consumeCharacterItem,
      onSaveAnswered,
      handleDismissSavingThrow,
      onAfterDamageOrSave
    ]
  );

  return {
    manualSavingThrowReq,
    setManualSavingThrowReq,
    dismissedSaveIds,
    handleDismissSavingThrow,
    handleOpenSavingThrowModal,
    handleExecuteSavingThrow
  };
}
