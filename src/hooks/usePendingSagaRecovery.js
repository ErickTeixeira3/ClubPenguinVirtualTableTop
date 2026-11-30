import { useEffect, useRef } from "react";
import { useOptionalRuntimeConfig } from "../contexts/RuntimeConfigContext.js";
import { recoverActorPendingSagas } from "../services/combatService.js";
import { notifyError } from "../services/notificationService.js";

/**
 * Executa uma vez por sessão (campaignId + uid) a recuperação idempotente de
 * sagas de combate que ficaram em status `pending` (INT-03).
 */
export function usePendingSagaRecovery({
  campaignId,
  uid,
  isGM = false,
  campaign = null,
  user = null,
  allCharacters = [],
  liveTokens = [],
  ready = false,
  updateCharacterResource = null,
  consumeCharacterItem = null
}) {
  const runtimeConfig = useOptionalRuntimeConfig();
  const clientVersionBlocked = Boolean(runtimeConfig?.clientVersionBlocked);
  const recoveredSessionRef = useRef(null);
  const needsRetryRef = useRef(false);
  const inFlightRef = useRef(false);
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

  const tokenIdsKey = (liveTokens || []).map((t) => t?.id).filter(Boolean).sort().join(",");
  const charIdsKey = (allCharacters || []).map((c) => c?.id).filter(Boolean).sort().join(",");

  useEffect(() => {
    if (!ready || !campaignId || !uid || clientVersionBlocked || inFlightRef.current) return;
    const sessionKey = `${campaignId}:${uid}`;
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
      updateCharacterResource: ctx.updateCharacterResource,
      consumeCharacterItem: ctx.consumeCharacterItem
    })
      .then((result) => {
        recoveredSessionRef.current = sessionKey;
        needsRetryRef.current = Boolean(result?.failed?.length > 0);
      })
      .catch((error) => {
        recoveredSessionRef.current = null;
        needsRetryRef.current = true;
        notifyError(error);
      })
      .finally(() => {
        inFlightRef.current = false;
      });
  }, [campaignId, uid, isGM, ready, clientVersionBlocked, tokenIdsKey, charIdsKey]);
}

export default usePendingSagaRecovery;
