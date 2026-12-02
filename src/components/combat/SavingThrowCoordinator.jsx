import { Suspense, lazy, useCallback, useMemo } from "react";
import { useAuth } from "../../contexts/AuthContext.js";
import { useCampaign } from "../../contexts/CampaignContext.js";
import { useCombatActions } from "../../contexts/CombatActionsContext.js";
import { usePresence } from "../../contexts/PresenceContext.js";
import { isUserResponsibleForSavingThrow } from "../../domain/permissions.js";
import CombatModals from "./CombatModals.jsx";

const SavingThrowModal = lazy(() => import("./SavingThrowModal.jsx"));

export default function SavingThrowCoordinator({
  messages = [],
  externalAnsweredSaveIds = null,
  allCharacters = [],
  standaloneSheetId = null,
  showDamageModal = true
}) {
  const { user } = useAuth();
  const { campaign, isGM } = useCampaign();
  const { hasSheetOpen } = usePresence();
  const {
    damageModalMsg,
    setDamageModalMsg,
    manualSavingThrowReq,
    setManualSavingThrowReq,
    dismissedSaveIds,
    handleDismissSavingThrow,
    handleExecuteDamageRoll,
    handleExecuteSavingThrow
  } = useCombatActions();

  const answeredSaveIds = useMemo(() => {
    const next = new Set(externalAnsweredSaveIds || []);
    for (const msg of messages || []) {
      const saveId = msg?.roll?.respondsTo?.saveId;
      if (saveId) next.add(saveId);
    }
    return next;
  }, [externalAnsweredSaveIds, messages]);

  const autoSavingThrowReq = useMemo(() => {
    if (!user || !Array.isArray(messages) || messages.length === 0) return null;

    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      const req = m?.roll?.savingThrowRequest;
      if (!req || !req.id) continue;
      if (answeredSaveIds.has(req.id) || dismissedSaveIds.has(req.id)) continue;

      const targetCharacter = req.targetCharacterId
        ? allCharacters.find((c) => c.id === req.targetCharacterId) || null
        : null;

      if (
        !isUserResponsibleForSavingThrow({
          uid: user.uid,
          isGM,
          savingThrowRequest: req,
          campaignGmId: campaign?.gmId,
          targetCharacter
        })
      ) {
        continue;
      }

      if (standaloneSheetId && req.targetCharacterId !== standaloneSheetId) {
        continue;
      }

      if (!standaloneSheetId && hasSheetOpen(user.uid, req.targetCharacterId)) {
        continue;
      }

      const matchedTarget = req.targetTokenId
        ? (m?.roll?.targets || []).find((t) => t?.tokenId === req.targetTokenId) ||
          null
        : null;

      return {
        ...req,
        parentMessageId: m.id,
        targetLabel: req.targetLabel || matchedTarget?.label || null
      };
    }
    return null;
  }, [
    messages,
    answeredSaveIds,
    dismissedSaveIds,
    user,
    isGM,
    campaign?.gmId,
    standaloneSheetId,
    allCharacters,
    hasSheetOpen
  ]);

  const activeSavingThrowReq =
    manualSavingThrowReq && !answeredSaveIds.has(manualSavingThrowReq.id)
      ? manualSavingThrowReq
      : autoSavingThrowReq;

  const handleExecuteSave = useCallback(
    async (params) => {
      if (answeredSaveIds.has(params?.savingThrowRequest?.id)) {
        handleDismissSavingThrow(params?.savingThrowRequest?.id);
        return false;
      }
      return handleExecuteSavingThrow(params);
    },
    [answeredSaveIds, handleDismissSavingThrow, handleExecuteSavingThrow]
  );

  if (!showDamageModal) {
    const defenderCharacterId = activeSavingThrowReq?.targetCharacterId || null;
    const defenderCharacter = defenderCharacterId
      ? allCharacters.find((c) => c.id === defenderCharacterId) || null
      : null;
    const isFreeTokenSavingThrow = Boolean(
      activeSavingThrowReq &&
        !defenderCharacterId &&
        activeSavingThrowReq.targetTokenId
    );
    const savingThrowResolutionError =
      activeSavingThrowReq && !defenderCharacter && !isFreeTokenSavingThrow
        ? "A ficha responsável por esta resistência não está disponível."
        : null;

    if (!activeSavingThrowReq) {
      return null;
    }

    return (
      <Suspense fallback={null}>
        <SavingThrowModal
          key={activeSavingThrowReq.id || "save-open"}
          open={true}
          onClose={() => {
            if (activeSavingThrowReq.id) {
              handleDismissSavingThrow(activeSavingThrowReq.id);
            }
            setManualSavingThrowReq(null);
          }}
          savingThrowRequest={activeSavingThrowReq}
          defenderCharacter={defenderCharacter}
          characterResolutionError={savingThrowResolutionError}
          onExecuteSavingThrow={handleExecuteSave}
        />
      </Suspense>
    );
  }

  return (
    <CombatModals
      damageModalMsg={damageModalMsg}
      setDamageModalMsg={setDamageModalMsg}
      activeSavingThrowReq={activeSavingThrowReq}
      setActiveSavingThrowReq={setManualSavingThrowReq}
      onDismissSavingThrow={handleDismissSavingThrow}
      allCharacters={allCharacters}
      handleExecuteDamageRoll={handleExecuteDamageRoll}
      handleExecuteSavingThrow={handleExecuteSave}
    />
  );
}
