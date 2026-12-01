import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";
import {
  savingThrowResponseExists,
  subscribeCharacterSavingThrowRequests
} from "../services/chatMessageService.js";
import { notifyError } from "../services/notificationService.js";

export function useCharacterSavingThrows(characterId) {
  const { user } = useAuth();
  const { campaignId, campaign, isRealGM } = useCampaign();
  const [reqState, setReqState] = useState({
    sessionKey: null,
    messages: []
  });
  const [answeredSaveIds, setAnsweredSaveIds] = useState(() => new Set());
  const checkedSaveIdsRef = useRef(new Set());
  const activeSessionKeyRef = useRef(null);
  const answeredSaveIdsRef = useRef(answeredSaveIds);

  const uid = user?.uid || null;
  const campaignReady = Boolean(campaign);
  const sessionKey =
    uid && campaignId && campaignReady && characterId
      ? `${uid}:${campaignId}:${characterId}:${isRealGM ? "gm" : "player"}`
      : null;

  useEffect(() => {
    answeredSaveIdsRef.current = answeredSaveIds;
  }, [answeredSaveIds]);

  useEffect(() => {
    checkedSaveIdsRef.current.clear();
    activeSessionKeyRef.current = sessionKey;
    return () => {
      activeSessionKeyRef.current = null;
    };
  }, [sessionKey]);

  useEffect(() => {
    if (!sessionKey || !uid || !campaignId || !characterId) return undefined;
    return subscribeCharacterSavingThrowRequests({
      campaignId,
      characterId,
      isRealGM,
      uid,
      onData: (list) => {
        setReqState({
          sessionKey,
          messages: list
        });
      },
      onError: (err) => {
        notifyError(err, "Erro ao carregar pedidos de resistência da ficha.");
      }
    });
  }, [sessionKey, uid, campaignId, characterId, isRealGM]);

  const requestMessages = useMemo(
    () => (sessionKey && reqState.sessionKey === sessionKey ? reqState.messages : []),
    [sessionKey, reqState]
  );

  useEffect(() => {
    if (!sessionKey || !campaignId || !uid || requestMessages.length === 0) return;

    const reqSessionKey = sessionKey;
    const pendingToCheck = [];
    for (const msg of requestMessages) {
      const saveId = msg?.roll?.savingThrowRequest?.id;
      if (!saveId) continue;
      if (
        answeredSaveIdsRef.current.has(saveId) ||
        checkedSaveIdsRef.current.has(saveId)
      ) {
        continue;
      }
      checkedSaveIdsRef.current.add(saveId);
      pendingToCheck.push(saveId);
    }

    if (pendingToCheck.length === 0) return;

    Promise.allSettled(
      pendingToCheck.map(async (saveId) => {
        const exists = await savingThrowResponseExists({
          campaignId,
          saveId,
          uid,
          isGM: isRealGM
        });
        return { saveId, exists };
      })
    ).then((results) => {
      if (activeSessionKeyRef.current !== reqSessionKey) return;
      const resolved = [];
      let firstError = null;
      for (let idx = 0; idx < results.length; idx += 1) {
        const res = results[idx];
        const saveId = pendingToCheck[idx];
        if (res.status === "fulfilled") {
          if (res.value.exists) {
            resolved.push(res.value.saveId);
          }
        } else {
          checkedSaveIdsRef.current.delete(saveId);
          if (!firstError) firstError = res.reason;
        }
      }
      if (resolved.length > 0) {
        setAnsweredSaveIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const id of resolved) {
            if (!next.has(id)) {
              next.add(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
      if (firstError) {
        notifyError(firstError, "Erro ao verificar resposta de resistência.");
      }
    });
  }, [sessionKey, campaignId, uid, isRealGM, requestMessages]);

  const markSaveAnswered = useCallback((saveId) => {
    if (!saveId) return;
    setAnsweredSaveIds((prev) => {
      if (prev.has(saveId)) return prev;
      const next = new Set(prev);
      next.add(saveId);
      return next;
    });
  }, []);

  return useMemo(
    () => ({
      requestMessages,
      answeredSaveIds,
      markSaveAnswered
    }),
    [requestMessages, answeredSaveIds, markSaveAnswered]
  );
}
