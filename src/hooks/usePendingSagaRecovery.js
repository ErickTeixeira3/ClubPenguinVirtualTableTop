import { useEffect, useRef, useState } from "react";
import { useOptionalRuntimeConfig } from "../contexts/RuntimeConfigContext.js";
import { recoverActorPendingSagas } from "../services/combatService.js";
import { notifyError } from "../services/notificationService.js";

/**
 * Executa uma vez por sessão (campaignId + uid) e em reconexões (`online`) a
 * recuperação idempotente de sagas de combate em status `pending` (INT-03 / CMB-3).
 */
export function usePendingSagaRecovery({
  campaignId,
  uid,
  isGM = false,
  campaign = null,
  user = null,
  allCharacters = [],
  liveTokens = [],
  characterIdFilter = null,
  activeSceneId = null,
  ready = false,
  updateCharacterResource = null,
  consumeCharacterItem = null
}) {
  const runtimeConfig = useOptionalRuntimeConfig();
  const clientVersionBlocked = Boolean(runtimeConfig?.clientVersionBlocked);
  const recoveredSessionRef = useRef(null);
  const needsRetryRef = useRef(false);
  const inFlightRef = useRef(false);
  const notifiedFailedIdsRef = useRef(new Set());
  const [onlineTrigger, setOnlineTrigger] = useState(0);
  const latestRef = useRef({
    campaign,
    user,
    allCharacters,
    liveTokens,
    updateCharacterResource,
    consumeCharacterItem
  });

  useEffect(() => {
    latestRef.current = {
      campaign,
      user,
      allCharacters,
      liveTokens,
      updateCharacterResource,
      consumeCharacterItem
    };
  });

  useEffect(() => {
    notifiedFailedIdsRef.current.clear();
  }, [campaignId, uid, characterIdFilter]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleOnline = () => {
      needsRetryRef.current = true;
      setOnlineTrigger((prev) => prev + 1);
    };
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  const tokenIdsKey = (liveTokens || []).map((t) => t?.id).filter(Boolean).sort().join(",");
  const charIdsKey = (allCharacters || []).map((c) => c?.id).filter(Boolean).sort().join(",");

  useEffect(() => {
    if (!ready || !campaignId || !uid || clientVersionBlocked || inFlightRef.current) return;
    const sessionKey = `${campaignId}:${uid}:${characterIdFilter || "*"}`;
    if (recoveredSessionRef.current === sessionKey && !needsRetryRef.current) return;
    inFlightRef.current = true;

    const ctx = latestRef.current;
    void recoverActorPendingSagas({
      campaignId,
      uid,
      isGM,
      campaign: ctx.campaign,
      user: ctx.user,
      allCharacters: ctx.allCharacters,
      liveTokens: ctx.liveTokens,
      characterIdFilter,
      activeSceneId,
      updateCharacterResource: ctx.updateCharacterResource,
      consumeCharacterItem: ctx.consumeCharacterItem
    })
      .then((result) => {
        recoveredSessionRef.current = sessionKey;
        const failedItems = Array.isArray(result?.failed) ? result.failed : [];
        for (const item of failedItems) {
          if (item?.messageId && !notifiedFailedIdsRef.current.has(item.messageId)) {
            notifiedFailedIdsRef.current.add(item.messageId);
            notifyError(
              item.error,
              "Não foi possível concluir uma rolagem pendente."
            );
          }
        }
        needsRetryRef.current = failedItems.some((item) => !item?.markedFailed);
      })
      .catch((error) => {
        recoveredSessionRef.current = null;
        needsRetryRef.current = true;
        notifyError(error);
      })
      .finally(() => {
        inFlightRef.current = false;
      });
  }, [
    campaignId,
    uid,
    isGM,
    ready,
    clientVersionBlocked,
    tokenIdsKey,
    charIdsKey,
    characterIdFilter,
    activeSceneId,
    onlineTrigger
  ]);
}

export default usePendingSagaRecovery;
