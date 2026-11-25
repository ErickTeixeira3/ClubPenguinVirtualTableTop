import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { useMembers } from "../../contexts/MembersContext";
import { ROLL_KINDS } from "../../domain/constants.js";
import { resolveSpeakerIdentity } from "../../domain/speakerIdentity.js";
import { useNotifications } from "../../hooks/useNotifications.js";
import ConfirmDialog from "../ui/ConfirmDialog";
import ChatComposer from "./ChatComposer";
import ChatPaginationBar from "./ChatPaginationBar";
import QuickDiceRoller from "./QuickDiceRoller";
import { resolveMessageRenderer } from "./messageRenderers.js";

const EMPTY_MESSAGES = [];

export default function ChatSidebarPanel({
  messages = [],
  pageMessages = null,
  liveMessages = null,
  currentPage = 1,
  totalPages = 1,
  isLivePage = true,
  loadingPage = false,
  goToPage,
  goToFirstPage,
  goToPrevPage,
  goToNextPage,
  goToLatestPage,
  campaignId,
  activeCharacter = null,
  characters = [],
  allCharacters = [],
  targetedToken = null,
  canEditCharacter,
  rollVisibility = "public",
  onChangeRollVisibility,
  onSendText,
  onExecuteRoll,
  onOpenDamageModal,
  onOpenSavingThrowModal,
  onApplyEffect,
  onDeleteMessage,
  isGM = false
}) {
  const { user } = useAuth();
  const { playersMap, myPlayerProfile } = useMembers();
  const { notifyError } = useNotifications();
  const [pendingDeleteMsg, setPendingDeleteMsg] = useState(null);
  const [selectedSpeakerId, setSelectedSpeakerId] = useState(null);

  const quickRollCharacter = useMemo(() => {
    const candidateId =
      selectedSpeakerId !== null ? selectedSpeakerId : activeCharacter?.id || "player";
    if (candidateId === "player") return null;
    const accessible = (characters || []).filter((c) =>
      isGM
        ? true
        : typeof canEditCharacter === "function"
          ? canEditCharacter(c)
          : c.ownerId === user?.uid
    );
    return accessible.find((c) => c.id === candidateId) || null;
  }, [selectedSpeakerId, activeCharacter?.id, characters, isGM, canEditCharacter, user?.uid]);

  const scrollContainerRef = useRef(null);
  const bottomRef = useRef(null);
  const scrollPositionsByPageRef = useRef(new Map());
  const prevPageRef = useRef(currentPage);
  const prevLastSeqRef = useRef(0);

  const displayedMessages = pageMessages ?? messages ?? EMPTY_MESSAGES;
  const allLiveMessages = liveMessages ?? messages ?? EMPTY_MESSAGES;
  const allMessagesForCards = useMemo(() => {
    if (!pageMessages || pageMessages === allLiveMessages) {
      return displayedMessages;
    }
    const byId = new Map();
    for (const m of displayedMessages) {
      if (m?.id) byId.set(m.id, m);
    }
    for (const m of allLiveMessages) {
      if (m?.id && !byId.has(m.id)) byId.set(m.id, m);
    }
    return Array.from(byId.values());
  }, [pageMessages, displayedMessages, allLiveMessages]);

  const latestLiveSeq = useMemo(() => {
    let max = 0;
    for (const m of displayedMessages) {
      if (Number.isInteger(m?.seq) && m.seq > max) max = m.seq;
    }
    return max;
  }, [displayedMessages]);

  // Preserva posição de rolagem ao trocar de página e rola ao fim apenas quando chega mensagem nova na vista ao vivo.
  useEffect(() => {
    const container = scrollContainerRef.current;
    const prevPage = prevPageRef.current;
    if (prevPage !== currentPage) {
      prevPageRef.current = currentPage;
      prevLastSeqRef.current = latestLiveSeq;
      if (container && scrollPositionsByPageRef.current.has(currentPage)) {
        container.scrollTop = scrollPositionsByPageRef.current.get(currentPage);
      }
      return;
    }

    if (isLivePage && latestLiveSeq > prevLastSeqRef.current) {
      bottomRef.current?.scrollIntoView?.({ behavior: "smooth" });
    } else if (
      isLivePage &&
      prevLastSeqRef.current === 0 &&
      displayedMessages.length > 0 &&
      !scrollPositionsByPageRef.current.has(currentPage)
    ) {
      bottomRef.current?.scrollIntoView?.({ behavior: "smooth" });
    }
    prevLastSeqRef.current = latestLiveSeq;
  }, [currentPage, isLivePage, latestLiveSeq, displayedMessages.length]);

  const handleQuickDie = async (sides) => {
    const speaker = resolveSpeakerIdentity({
      character: quickRollCharacter,
      user,
      myPlayerProfile,
      playersMap
    });
    try {
      await onExecuteRoll?.({
        title: `1d${sides}`,
        categoryColor: "#02529c",
        primaryFormula: `1d${sides}`,
        primaryLabel: `d${sides}`,
        rollKind: ROLL_KINDS.CHECK,
        character: quickRollCharacter,
        senderName: speaker.displayName,
        senderImage: speaker.image,
        senderPhotoURL: speaker.photoURL,
        visibility: rollVisibility
      });
    } catch (err) {
      notifyError(err, "Não foi possível rolar o dado.");
    }
  };

  const confirmDelete = async () => {
    const target = pendingDeleteMsg;
    setPendingDeleteMsg(null);
    if (!target?.id) return;
    await onDeleteMessage?.(target.id);
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        overflow: "hidden",
        gap: "8px"
      }}
    >
      <ChatPaginationBar
        currentPage={currentPage}
        totalPages={totalPages}
        isLivePage={isLivePage}
        loadingPage={loadingPage}
        onGoToPage={goToPage}
        onFirstPage={goToFirstPage}
        onPrevPage={goToPrevPage}
        onNextPage={goToNextPage}
        onLatestPage={goToLatestPage}
      />

      <QuickDiceRoller
        rollVisibility={rollVisibility}
        onChangeRollVisibility={onChangeRollVisibility}
        onRollQuickDie={handleQuickDie}
      />

      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          scrollPositionsByPageRef.current.set(
            currentPage,
            e.currentTarget.scrollTop
          );
        }}
        className="cp-chat-scrollable"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          overflowX: "hidden",
          display: "flex",
          flexDirection: "column",
          gap: "8px",
          paddingRight: "4px",
          userSelect: "text",
          WebkitUserSelect: "text"
        }}
      >
        {displayedMessages.map((msg) => {
          const Renderer = resolveMessageRenderer(msg);
          return (
            <Renderer
              key={msg.id}
              msg={msg}
              campaignId={campaignId}
              targetedToken={targetedToken}
              allCharacters={allCharacters}
              characters={characters}
              user={user}
              isGM={isGM}
              messages={allMessagesForCards}
              canEditCharacter={canEditCharacter}
              onExecuteRoll={onExecuteRoll}
              onOpenDamageModal={onOpenDamageModal}
              onOpenSavingThrowModal={onOpenSavingThrowModal}
              onApplyEffect={onApplyEffect}
              onRequestDelete={(targetMsg) => setPendingDeleteMsg(targetMsg)}
            />
          );
        })}
        <div ref={bottomRef} />
      </div>

      <ChatComposer
        variant="sidebar"
        campaignId={campaignId}
        activeCharacter={activeCharacter}
        characters={characters}
        canEditCharacter={canEditCharacter}
        rollVisibility={rollVisibility}
        isGM={isGM}
        selectedSpeakerId={selectedSpeakerId}
        onSelectSpeakerId={setSelectedSpeakerId}
        onSendText={onSendText}
        onExecuteRoll={onExecuteRoll}
      />

      {pendingDeleteMsg && (
        <ConfirmDialog
          title="Excluir mensagem?"
          question="Deseja remover esta mensagem do chat?"
          confirmLabel="Excluir"
          onConfirm={confirmDelete}
          onCancel={() => setPendingDeleteMsg(null)}
        />
      )}
    </div>
  );
}
