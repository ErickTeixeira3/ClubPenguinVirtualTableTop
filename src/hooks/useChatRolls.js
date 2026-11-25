import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";
import { useMembers } from "../contexts/MembersContext";
import { CHAT_PAGE_SIZE } from "../domain/constants.js";
import {
  clampPageNumber,
  filterMessagesForPage,
  getMaxMessageSeq,
  getPageSeqBounds,
  getTotalPages
} from "../engines/chat/index.js";
import {
  executeChatRollMessage,
  fetchChatPage,
  readChatState,
  sendEmoteChatMessage,
  sendSkillPingChatMessage,
  sendTextChatMessage,
  softDeleteChatMessage,
  subscribeLiveChatMessages
} from "../services/chatMessageService.js";
import { notifyError } from "../services/notificationService.js";

const EMPTY_CHAT_SESSION = Object.freeze({
  sessionKey: null,
  initialLastSeq: 0,
  liveMessages: [],
  selectedPage: null,
  frozenPageMessages: [],
  loadingPage: false
});

export function useChatRolls() {
  const { user } = useAuth();
  const { campaignId, campaign, isRealGM, isGM } = useCampaign();
  // T1 permanece até a Fase 11: identidade de membro ainda expõe o mapa legado ao VTTLayout/composers.
  const { playersMap } = useMembers();
  const [chatState, setChatState] = useState(EMPTY_CHAT_SESSION);
  const pageRequestIdRef = useRef(0);

  const listenerUid = user?.uid || null;
  const campaignReady = Boolean(campaign);
  const activeSessionKey =
    listenerUid && campaignId && campaignReady
      ? `${listenerUid}:${campaignId}:${isRealGM ? "gm" : "player"}`
      : null;

  useEffect(() => {
    if (!activeSessionKey || !listenerUid || !campaignId) {
      return undefined;
    }

    let cancelled = false;
    let unsubscribeLive = null;

    readChatState({ campaignId })
      .then((counter) => {
        if (cancelled) return;
        const initialLastSeq = Number.isInteger(Number(counter?.lastSeq))
          ? Math.max(0, Number(counter.lastSeq))
          : 0;
        const initialPage = getTotalPages(initialLastSeq, CHAT_PAGE_SIZE);
        const { startSeq } = getPageSeqBounds(initialPage, CHAT_PAGE_SIZE);

        setChatState({
          sessionKey: activeSessionKey,
          initialLastSeq,
          liveMessages: [],
          selectedPage: null,
          frozenPageMessages: [],
          loadingPage: true
        });

        unsubscribeLive = subscribeLiveChatMessages({
          campaignId,
          startSeq,
          isRealGM,
          uid: listenerUid,
          onData: (list) => {
            if (cancelled) return;
            setChatState((prev) => {
              if (prev.sessionKey !== activeSessionKey) return prev;
              return {
                ...prev,
                liveMessages: list,
                loadingPage: prev.selectedPage === null ? false : prev.loadingPage
              };
            });
          },
          onError: (err) => {
            if (cancelled) return;
            notifyError(err, "Erro ao carregar mensagens do chat.");
            setChatState((prev) => {
              if (prev.sessionKey !== activeSessionKey) return prev;
              return { ...prev, loadingPage: false };
            });
          }
        });
      })
      .catch((err) => {
        if (cancelled) return;
        notifyError(err, "Erro ao inicializar o histórico do chat.");
        setChatState({
          sessionKey: activeSessionKey,
          initialLastSeq: 0,
          liveMessages: [],
          selectedPage: null,
          frozenPageMessages: [],
          loadingPage: false
        });
      });

    return () => {
      cancelled = true;
      unsubscribeLive?.();
    };
  }, [activeSessionKey, listenerUid, campaignId, isRealGM]);

  const activeState = useMemo(() => {
    if (!activeSessionKey) {
      return EMPTY_CHAT_SESSION;
    }
    if (chatState.sessionKey !== activeSessionKey) {
      return { ...EMPTY_CHAT_SESSION, sessionKey: activeSessionKey, loadingPage: true };
    }
    return chatState;
  }, [activeSessionKey, chatState]);

  const effectiveLastSeq = useMemo(
    () => getMaxMessageSeq(activeState.liveMessages, activeState.initialLastSeq),
    [activeState.liveMessages, activeState.initialLastSeq]
  );

  const totalPages = useMemo(
    () => getTotalPages(effectiveLastSeq, CHAT_PAGE_SIZE),
    [effectiveLastSeq]
  );

  const isLivePage = activeState.selectedPage === null;
  const currentPage = isLivePage
    ? totalPages
    : Math.min(activeState.selectedPage, totalPages);

  // Filtro de UI quando o Mestre liga a Visão Player (segurança real vem das Rules + consulta isRealGM).
  const visibleLiveMessages = useMemo(() => {
    if (isGM) return activeState.liveMessages;
    return activeState.liveMessages.filter((msg) => {
      const vis = Array.isArray(msg.visibleTo) ? msg.visibleTo : [];
      return vis.includes("ALL") || (listenerUid && vis.includes(listenerUid));
    });
  }, [activeState.liveMessages, isGM, listenerUid]);

  const pageMessages = useMemo(() => {
    if (isLivePage) {
      return filterMessagesForPage(visibleLiveMessages, totalPages, CHAT_PAGE_SIZE);
    }
    if (isGM) return activeState.frozenPageMessages;
    return activeState.frozenPageMessages.filter((msg) => {
      const vis = Array.isArray(msg.visibleTo) ? msg.visibleTo : [];
      return vis.includes("ALL") || (listenerUid && vis.includes(listenerUid));
    });
  }, [isLivePage, visibleLiveMessages, totalPages, isGM, activeState.frozenPageMessages, listenerUid]);

  const goToPage = useCallback(
    async (requestedPage) => {
      if (!activeSessionKey || !campaignId || !listenerUid) return;
      const targetPage = clampPageNumber(requestedPage, totalPages);
      if (targetPage === null) return;

      if (targetPage >= totalPages) {
        pageRequestIdRef.current += 1;
        setChatState((prev) => {
          if (prev.sessionKey !== activeSessionKey) return prev;
          return {
            ...prev,
            selectedPage: null,
            frozenPageMessages: [],
            loadingPage: false
          };
        });
        return;
      }

      const requestId = ++pageRequestIdRef.current;
      setChatState((prev) => {
        if (prev.sessionKey !== activeSessionKey) return prev;
        return {
          ...prev,
          selectedPage: targetPage,
          loadingPage: true
        };
      });

      try {
        const fetched = await fetchChatPage({
          campaignId,
          page: targetPage,
          pageSize: CHAT_PAGE_SIZE,
          isRealGM,
          uid: listenerUid
        });
        if (pageRequestIdRef.current !== requestId) return;
        setChatState((prev) => {
          if (prev.sessionKey !== activeSessionKey) return prev;
          return {
            ...prev,
            selectedPage: targetPage,
            frozenPageMessages: fetched,
            loadingPage: false
          };
        });
      } catch (err) {
        if (pageRequestIdRef.current !== requestId) return;
        notifyError(err, "Erro ao carregar página do chat.");
        setChatState((prev) => {
          if (prev.sessionKey !== activeSessionKey) return prev;
          return { ...prev, loadingPage: false };
        });
      }
    },
    [activeSessionKey, campaignId, listenerUid, totalPages, isRealGM]
  );

  const goToFirstPage = useCallback(() => goToPage(1), [goToPage]);
  const goToPrevPage = useCallback(
    () => goToPage(Math.max(1, currentPage - 1)),
    [goToPage, currentPage]
  );
  const goToNextPage = useCallback(
    () => goToPage(Math.min(totalPages, currentPage + 1)),
    [goToPage, currentPage, totalPages]
  );
  const goToLatestPage = useCallback(() => goToPage(totalPages), [goToPage, totalPages]);

  const campaignWithPlayers = useMemo(
    () => (campaign ? { ...campaign, players: playersMap } : null),
    [campaign, playersMap]
  );

  const sendEmoteMessage = useCallback(
    async (params) =>
      sendEmoteChatMessage({
        campaignId,
        campaign: campaignWithPlayers,
        user,
        ...params
      }),
    [campaignId, campaignWithPlayers, user]
  );

  const sendTextMessage = useCallback(
    async (params) =>
      sendTextChatMessage({
        campaignId,
        campaign: campaignWithPlayers,
        user,
        ...params
      }),
    [campaignId, campaignWithPlayers, user]
  );

  const sendSkillPing = useCallback(
    async (params) =>
      sendSkillPingChatMessage({
        campaignId,
        campaign: campaignWithPlayers,
        user,
        ...params
      }),
    [campaignId, campaignWithPlayers, user]
  );

  const executeRoll = useCallback(
    async (params) =>
      executeChatRollMessage({
        campaignId,
        campaign: campaignWithPlayers,
        user,
        isGM,
        ...params
      }),
    [campaignId, campaignWithPlayers, user, isGM]
  );

  const deleteMessage = useCallback(
    async (msgId) => {
      if (!isGM || !campaignId || !msgId) return;
      try {
        await softDeleteChatMessage({ campaignId, user, msgId });
      } catch (err) {
        notifyError(err, "Erro ao excluir mensagem.");
      }
    },
    [isGM, campaignId, user]
  );

  return {
    messages: visibleLiveMessages,
    liveMessages: visibleLiveMessages,
    pageMessages,
    currentPage,
    totalPages,
    isLivePage,
    loadingPage: activeState.loadingPage,
    goToPage,
    goToFirstPage,
    goToPrevPage,
    goToNextPage,
    goToLatestPage,
    sendTextMessage,
    sendEmoteMessage,
    sendSkillPing,
    executeRoll,
    deleteMessage
  };
}
