import { useCallback, useMemo, useRef, useState } from "react";
import { ROLL_KINDS } from "../domain/constants.js";
import { hasControlledByAccess, isUserResponsibleForSavingThrow } from "../domain/permissions.js";
import { resolveSpeakerIdentity } from "../domain/speakerIdentity.js";
import { summarizeCombatEntryCosts } from "../engines/combat/index.js";
import { composeDamageFormula } from "../engines/rolls/index.js";
import { useNotifications } from "../hooks/useNotifications.js";
import {
  applyCombatEffect,
  consumeCombatCosts,
  deductActorResources,
  spawnCharacterTokenToScene,
  syncTokenUpdatesToCharacter
} from "../services/combatService.js";
import { useAuth } from "./AuthContext.jsx";
import { useCampaign } from "./CampaignContext.jsx";
import { CombatActionsContext } from "./CombatActionsContext.js";
import { useMembers } from "./MembersContext.js";
import { useTargetSelection } from "./TargetSelectionContext.js";
import { useTurnPolicy } from "./TurnPolicyContext.js";

export default function CombatActionsProvider({
  characters = [],
  allCharacters = [],
  activeScene = null,
  activeSceneId = null,
  fog = null,
  liveTokens = [],
  selectedTokenOnBoard = null,
  openCharacterId = null,
  standaloneSheetId = null,
  canEditCharacter,
  rollVisibility = "public",
  executeRoll,
  sendSkillPing,
  updateCharacter,
  updateCharacterResource,
  consumeCharacterItem,
  onActionBlocked = null,
  onAfterRollOrPing = null,
  onAfterDamageOrSave = null,
  onSaveAnswered = null,
  children
}) {
  const { user } = useAuth();
  const { campaignId, campaign, isGM } = useCampaign();
  const { myMember, membersByUid } = useMembers();
  const turnPolicy = useTurnPolicy();
  const { targetedTokens } = useTargetSelection();
  const { notifyError } = useNotifications();

  const [damageModalMsg, setDamageModalMsg] = useState(null);
  const [manualSavingThrowReq, setManualSavingThrowReq] = useState(null);
  const [dismissedSaveIds, setDismissedSaveIds] = useState(() => new Set());
  const inFlightSaveIdsRef = useRef(new Set());

  const resolvedSceneId = activeScene?.id || activeSceneId || null;
  const myActiveCharacterId = myMember?.activeCharacterId || null;

  const activeCharacter = useMemo(() => {
    if (standaloneSheetId) {
      const standaloneChar = characters.find((c) => c.id === standaloneSheetId);
      if (standaloneChar && canEditCharacter?.(standaloneChar)) {
        return standaloneChar;
      }
    }

    if (selectedTokenOnBoard) {
      const isControlled =
        isGM ||
        Boolean(user && selectedTokenOnBoard.ownerId === user.uid) ||
        hasControlledByAccess(selectedTokenOnBoard.controlledBy, user?.uid);

      if (isControlled && selectedTokenOnBoard.characterId) {
        const charFromToken = characters.find(
          (c) => c.id === selectedTokenOnBoard.characterId
        );
        if (charFromToken && canEditCharacter?.(charFromToken)) {
          return charFromToken;
        }
      }
    }

    if (openCharacterId) {
      const opened = characters.find((c) => c.id === openCharacterId);
      if (opened && canEditCharacter?.(opened)) {
        return opened;
      }
    }

    if (myActiveCharacterId) {
      const memberChar = characters.find((c) => c.id === myActiveCharacterId);
      if (memberChar && canEditCharacter?.(memberChar)) {
        return memberChar;
      }
    }

    return characters.find((c) => c.ownerId === user?.uid) || null;
  }, [
    standaloneSheetId,
    selectedTokenOnBoard,
    isGM,
    user,
    characters,
    openCharacterId,
    myActiveCharacterId,
    canEditCharacter
  ]);

  const resolveActorToken = useCallback(
    (character, preferredTokenId = null) => {
      if (!character) return null;
      const boardTokens = liveTokens || [];
      if (preferredTokenId) {
        const preferred = boardTokens.find((t) => t.id === preferredTokenId);
        if (preferred) return preferred;
      }
      if (selectedTokenOnBoard?.characterId === character.id) {
        return (
          boardTokens.find((t) => t.id === selectedTokenOnBoard.id) ||
          selectedTokenOnBoard
        );
      }
      const sameCharTokens = boardTokens.filter(
        (t) => t.characterId === character.id
      );
      return sameCharTokens.length === 1 ? sameCharTokens[0] : null;
    },
    [liveTokens, selectedTokenOnBoard]
  );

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
      const targetToken = req.targetTokenId
        ? liveTokens.find((t) => t.id === req.targetTokenId) || null
        : null;
      if (
        !isGM &&
        !isUserResponsibleForSavingThrow({
          uid: user?.uid,
          isGM,
          savingThrowRequest: req,
          campaignGmId: campaign?.gmId,
          targetCharacter,
          targetToken
        })
      ) {
        return;
      }
      setManualSavingThrowReq(req);
    },
    [allCharacters, liveTokens, isGM, user?.uid, campaign?.gmId]
  );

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
          onDeductResource: async (charId, resKey, nextVal, meta = {}) => {
            const payer = allCharacters.find((c) => c.id === charId) || actor;
            const amount =
              Number(meta.amount) ||
              Math.max(
                0,
                Number(payer?.resources?.[resKey]?.current ?? 0) -
                  Number(nextVal)
              );
            return await deductActorResources({
              campaignId,
              campaign,
              user,
              character: payer,
              actorToken: resolveActorToken(payer),
              sceneId: resolvedSceneId,
              costs: { [resKey]: amount },
              updateCharacterResource,
              opId: meta.opId || null
            });
          }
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
      notifyError,
      executeRoll,
      resolveActorToken,
      resolvedSceneId,
      allCharacters,
      campaignId,
      campaign,
      user,
      updateCharacterResource,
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
    [
      sendSkillPing,
      activeCharacter,
      rollVisibility,
      onAfterRollOrPing,
      notifyError
    ]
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
      notifyError,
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

        await executeRoll({
          title: `Resistência (${attributeLabel}) — ${savingThrowRequest.sourceName || savingThrowRequest.sourceRollName || "Teste"}`,
          categoryColor: "#7e22ce",
          description: savingThrowRequest.effectDescription || "",
          character: defenderCharacter,
          senderName:
            savingThrowRequest.targetName ||
            defenderCharacter?.name ||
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
      resolveActorToken,
      updateCharacterResource,
      consumeCharacterItem,
      onSaveAnswered,
      handleDismissSavingThrow,
      onAfterDamageOrSave,
      notifyError
    ]
  );

  const handleApplyCombatEffect = useCallback(
    async ({
      msg,
      targetTokenId = null,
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
    [liveTokens, allCharacters, campaignId, user, notifyError]
  );

  const handleSpawnCharacterToken = useCallback(
    async (char, spawnOptions = {}) => {
      if (char && !isGM && !canEditCharacter?.(char)) {
        const msg =
          "Só quem pode editar esta ficha coloca o token dela no mapa.";
        if (onActionBlocked) {
          onActionBlocked(msg);
        } else {
          notifyError(msg);
        }
        return null;
      }
      const targetScene =
        activeScene || (resolvedSceneId ? { id: resolvedSceneId } : null);
      try {
        return await spawnCharacterTokenToScene({
          campaignId,
          campaign,
          user,
          isGM,
          canEditCharacter,
          activeScene: targetScene,
          char,
          spawnOptions,
          fog
        });
      } catch (err) {
        if (onActionBlocked) {
          onActionBlocked("Não foi possível colocar o token no mapa.");
        }
        notifyError(err, "Não foi possível colocar o token no mapa.");
        return null;
      }
    },
    [
      isGM,
      canEditCharacter,
      onActionBlocked,
      notifyError,
      activeScene,
      resolvedSceneId,
      campaignId,
      campaign,
      user,
      fog
    ]
  );

  const handleSyncTokenToCharacter = useCallback(
    async (token, updatedFields = {}) => {
      try {
        await syncTokenUpdatesToCharacter({
          token,
          updatedFields,
          allCharacters,
          campaign,
          canEditCharacter,
          updateCharacter
        });
      } catch (err) {
        notifyError(err, "Erro ao sincronizar token com a ficha.");
      }
    },
    [allCharacters, campaign, canEditCharacter, updateCharacter, notifyError]
  );

  const value = useMemo(
    () => ({
      activeCharacter,
      resolveActorToken,
      damageModalMsg,
      setDamageModalMsg,
      manualSavingThrowReq,
      setManualSavingThrowReq,
      dismissedSaveIds,
      handleDismissSavingThrow,
      handleOpenSavingThrowModal,
      handleExecuteSheetRoll,
      handlePingSkill,
      handleExecuteDamageRoll,
      handleExecuteSavingThrow,
      handleApplyCombatEffect,
      handleSpawnCharacterToken,
      handleSyncTokenToCharacter
    }),
    [
      activeCharacter,
      resolveActorToken,
      damageModalMsg,
      manualSavingThrowReq,
      dismissedSaveIds,
      handleDismissSavingThrow,
      handleOpenSavingThrowModal,
      handleExecuteSheetRoll,
      handlePingSkill,
      handleExecuteDamageRoll,
      handleExecuteSavingThrow,
      handleApplyCombatEffect,
      handleSpawnCharacterToken,
      handleSyncTokenToCharacter
    ]
  );

  return (
    <CombatActionsContext.Provider value={value}>
      {children}
    </CombatActionsContext.Provider>
  );
}
