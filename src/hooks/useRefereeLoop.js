import { useCallback, useEffect, useRef } from "react";
import { useOptionalRuntimeConfig } from "../contexts/RuntimeConfigContext.js";
import {
  evaluatePendingMessage,
  subscribePendingHitEvaluations
} from "../services/refereeService.js";
import { notifyError } from "../services/notificationService.js";

/** Runs only in the real GM main window; processing is idempotent by status. */
export function useRefereeLoop({
  campaignId,
  isRealGM,
  isMainWindow = true,
  tokens = [],
  tokenSecretsById = {},
  characters = [],
  activeSceneId = null,
  tokensLoaded = false,
  tokenSecretsLoaded = false,
  charactersLoaded = false,
  knownSceneIds = null
}) {
  const runtimeConfig = useOptionalRuntimeConfig();
  const clientVersionBlocked = Boolean(runtimeConfig?.clientVersionBlocked);
  const inFlightRef = useRef(new Set());
  const pendingMessagesRef = useRef([]);
  const contextRef = useRef({
    tokens,
    tokenSecretsById,
    characters,
    activeSceneId,
    tokensLoaded,
    tokenSecretsLoaded,
    charactersLoaded,
    knownSceneIds,
    clientVersionBlocked
  });

  useEffect(() => {
    contextRef.current = {
      tokens,
      tokenSecretsById,
      characters,
      activeSceneId,
      tokensLoaded,
      tokenSecretsLoaded,
      charactersLoaded,
      knownSceneIds,
      clientVersionBlocked
    };
  });

  const processPendingList = useCallback(
    async (messages) => {
      const ctx = contextRef.current;
      if (!campaignId || !isRealGM || !isMainWindow || ctx.clientVersionBlocked) return;
      for (const message of messages || []) {
        if (!message?.id || inFlightRef.current.has(message.id)) continue;
        inFlightRef.current.add(message.id);
        try {
          await evaluatePendingMessage({
            campaignId,
            message,
            tokens: ctx.tokens,
            tokenSecretsById: ctx.tokenSecretsById,
            characters: ctx.characters,
            activeSceneId: ctx.activeSceneId,
            tokensLoaded: ctx.tokensLoaded,
            tokenSecretsLoaded: ctx.tokenSecretsLoaded,
            charactersLoaded: ctx.charactersLoaded,
            knownSceneIds: ctx.knownSceneIds
          });
        } catch (error) {
          notifyError(error);
        } finally {
          inFlightRef.current.delete(message.id);
        }
      }
    },
    [campaignId, isRealGM, isMainWindow]
  );

  // Assinatura estável: só depende de (campaignId, isRealGM, isMainWindow).
  useEffect(() => {
    if (!campaignId || !isRealGM || !isMainWindow) {
      pendingMessagesRef.current = [];
      return undefined;
    }
    return subscribePendingHitEvaluations({
      campaignId,
      onData: (messages) => {
        pendingMessagesRef.current = Array.isArray(messages) ? messages : [];
        void processPendingList(pendingMessagesRef.current);
      },
      onError: notifyError
    });
  }, [campaignId, isRealGM, isMainWindow, processPendingList]);

  // Reavalia mensagens que aguardavam carregamento dos tokens/segredos/fichas sem reassinar o Firestore.
  useEffect(() => {
    if (!campaignId || !isRealGM || !isMainWindow || clientVersionBlocked) return;
    if (pendingMessagesRef.current.length === 0) return;
    void processPendingList(pendingMessagesRef.current);
  }, [
    campaignId,
    isRealGM,
    isMainWindow,
    clientVersionBlocked,
    tokens,
    tokenSecretsById,
    characters,
    activeSceneId,
    tokensLoaded,
    tokenSecretsLoaded,
    charactersLoaded,
    knownSceneIds,
    processPendingList
  ]);
}

export default useRefereeLoop;
