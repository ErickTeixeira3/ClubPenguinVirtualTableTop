import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import BoardViewport from "../components/canvas/BoardViewport";
import SavingThrowCoordinator from "../components/combat/SavingThrowCoordinator";
import AppShell from "../components/layout/AppShell";
import Dock from "../components/layout/Dock";
import Sidebar from "../components/layout/Sidebar";
import TopBar from "../components/layout/TopBar";
import TurnTracker from "../components/layout/TurnTracker";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";

const CompendiumModal = lazy(() =>
  import("../components/compendium/CompendiumModal")
);
const GMPanelModal = lazy(() => import("../components/gm/GMPanelModal"));
const JournalWorkspace = lazy(() =>
  import("../components/journal/JournalWorkspace")
);
const PlayerProfileModal = lazy(() =>
  import("../components/layout/PlayerProfileModal")
);
const ScenesManagerModal = lazy(() =>
  import("../components/scenes/ScenesManagerModal")
);
const CharacterSheetModal = lazy(() =>
  import("../components/sheets/CharacterSheetModal")
);
import { useCombatActions } from "../contexts/CombatActionsContext.js";
import CombatActionsProvider from "../contexts/CombatActionsProvider.jsx";
import { useMembers } from "../contexts/MembersContext";
import { usePresence } from "../contexts/PresenceContext";
import { useTargetSelection } from "../contexts/TargetSelectionContext.js";
import TargetSelectionProvider from "../contexts/TargetSelectionProvider.jsx";
import TurnPolicyProvider from "../contexts/TurnPolicyProvider.jsx";
import {
  DEFAULT_CELL_SIZE_PX,
  MIN_GRID_CELL_SIZE_PX
} from "../domain/constants.js";
import { resolveSpeakerIdentity } from "../domain/speakerIdentity.js";
import { useAllyCostsProcessor } from "../hooks/useAllyCostsProcessor.js";
import { useBoardReconciliation } from "../hooks/useBoardReconciliation.js";
import { useCharacters } from "../hooks/useCharacters";
import { useChatRolls } from "../hooks/useChatRolls";
import { useCompendium } from "../hooks/useCompendium";
import { useCrossWindowSync } from "../hooks/useCrossWindowSync";
import { useSheetModalProps } from "../hooks/useSheetModalProps.js";
import { useFog } from "../hooks/useFog.js";
import { useJournalNotes } from "../hooks/useJournalNotes";
import { usePendingSagaRecovery } from "../hooks/usePendingSagaRecovery.js";
import { useRefereeLoop } from "../hooks/useRefereeLoop.js";
import { useScenes } from "../hooks/useScenes";
import { useSceneTokens } from "../hooks/useSceneTokens.js";
import { useTokenSecrets } from "../hooks/useTokenSecrets.js";
import { useTurnState } from "../hooks/useTurnState.js";
import { notifyError } from "../services/notificationService.js";

export default function MainApp() {
  const { campaignId, campaign, isRealGM, isGM, viewAsPlayer } = useCampaign();
  const boardTokensRef = useRef(null);
  const charactersApi = useCharacters({ boardTokensRef });
  const scenesApi = useScenes({ characters: charactersApi.allCharacters });
  const turnApi = useTurnState();

  const visibleActiveScene = scenesApi.activeScene || null;
  const visibleActiveSceneId = visibleActiveScene?.id || null;
  const authoritativeActiveScene = useMemo(() => {
    if (!isRealGM) return visibleActiveScene;
    if (visibleActiveScene) return visibleActiveScene;
    const id = campaign?.activeSceneId || null;
    return id ? (scenesApi.allScenes || []).find((s) => s.id === id) || null : null;
  }, [isRealGM, visibleActiveScene, scenesApi.allScenes, campaign?.activeSceneId]);

  const activeSceneId = authoritativeActiveScene?.id || null;
  const activeSceneFogDefaultEnabled = Boolean(
    authoritativeActiveScene?.fogDefaults?.enabled
  );
  const cellSizePx = Math.max(
    MIN_GRID_CELL_SIZE_PX,
    Number(authoritativeActiveScene?.grid?.cellSizePx) || DEFAULT_CELL_SIZE_PX
  );

  const fogApi = useFog(activeSceneId, activeSceneFogDefaultEnabled);
  const tokensApi = useSceneTokens(activeSceneId, {
    fog: fogApi.fog,
    cellSizePx
  });

  useEffect(() => {
    boardTokensRef.current = tokensApi.loaded
      ? { publicTokens: tokensApi.publicTokens, hiddenTokens: tokensApi.hiddenTokens }
      : null;
  }, [tokensApi.loaded, tokensApi.publicTokens, tokensApi.hiddenTokens]);

  const { secretsByTokenId, loaded: tokenSecretsLoaded } = useTokenSecrets(
    activeSceneId,
    tokensApi.publicTokens
  );

  useBoardReconciliation({
    sceneId: activeSceneId,
    characters: charactersApi.allCharacters || [],
    publicTokens: tokensApi.publicTokens,
    hiddenTokens: tokensApi.hiddenTokens,
    tokensLoaded: tokensApi.loaded,
    fog: fogApi.fog,
    fogLoaded: fogApi.loaded,
    fogSceneKey: fogApi.loadedSceneKey,
    cellSizePx
  });

  const {
    tokens: sceneTokens,
    publicTokens,
    hiddenTokens,
    isTokenInHiddenBucket
  } = tokensApi;
  const liveTokensWithSecrets = useMemo(() => {
    if (!visibleActiveSceneId) return [];
    return (sceneTokens || []).map((tok) => ({
      ...tok,
      secrets: secretsByTokenId[tok.id] || null,
      inHiddenBucket: isTokenInHiddenBucket(tok.id),
      sceneId: visibleActiveSceneId
    }));
  }, [visibleActiveSceneId, sceneTokens, isTokenInHiddenBucket, secretsByTokenId]);

  // Lista autoritativa completa do Mestre real (public + hidden + segredos),
  // imune à Visão Player para árbitro e recuperação de sagas pendentes.
  const authoritativeTokensWithSecrets = useMemo(() => {
    if (!isRealGM) return liveTokensWithSecrets;
    return [...(publicTokens || []), ...(hiddenTokens || [])].map((tok) => ({
      ...tok,
      secrets: secretsByTokenId[tok.id] || null,
      inHiddenBucket: isTokenInHiddenBucket(tok.id),
      sceneId: activeSceneId
    }));
  }, [
    isRealGM,
    liveTokensWithSecrets,
    publicTokens,
    hiddenTokens,
    secretsByTokenId,
    isTokenInHiddenBucket,
    activeSceneId
  ]);

  const externalTargetReceiverRef = useRef(null);
  const broadcastTargetsRef = useRef(null);

  const registerExternalTargetReceiver = useCallback((fn) => {
    externalTargetReceiverRef.current = fn;
    return () => {
      if (externalTargetReceiverRef.current === fn) {
        externalTargetReceiverRef.current = null;
      }
    };
  }, []);

  const handleTargetsChange = useCallback((_ids, resolvedTokens) => {
    broadcastTargetsRef.current?.(resolvedTokens);
  }, []);

  const {
    user
  } = useAuth();
  const chatApi = useChatRolls();
  const [selectedTokenOnBoard, setSelectedTokenOnBoard] = useState(null);
  const [openCharacterId, setOpenCharacterId] = useState(null);
  const [rollVisibility, setRollVisibility] = useState("public");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeSidebarTab, setActiveSidebarTab] = useState("sheets");
  const [actionBlockNotice, setActionBlockNotice] = useState(null);
  const actionNoticeTimerRef = useRef(null);

  const showActionBlockNotice = useCallback((msg) => {
    if (!msg) return;
    setActionBlockNotice(msg);
    if (actionNoticeTimerRef.current) clearTimeout(actionNoticeTimerRef.current);
    actionNoticeTimerRef.current = setTimeout(
      () => setActionBlockNotice(null),
      2600
    );
  }, []);

  useEffect(() => {
    return () => {
      if (actionNoticeTimerRef.current) clearTimeout(actionNoticeTimerRef.current);
    };
  }, []);

  const handleAfterRollOrPing = useCallback(() => {
    setSidebarOpen(true);
    setActiveSidebarTab("chat");
  }, []);

  return (
    <TurnPolicyProvider
      turnState={turnApi.turnState}
      isRealGM={isRealGM}
      viewAsPlayer={viewAsPlayer}
      isGM={isGM}
      onConsumeMovement={turnApi.consumeMovement}
      onConsumeAction={turnApi.consumeAction}
    >
      <TargetSelectionProvider
        sceneId={visibleActiveSceneId}
        sceneTokens={liveTokensWithSecrets}
        tokensLoaded={visibleActiveSceneId ? tokensApi.loaded : false}
        registerExternalReceiver={registerExternalTargetReceiver}
        onTargetsChange={handleTargetsChange}
      >
        <CombatActionsProvider
          characters={charactersApi.characters}
          allCharacters={charactersApi.allCharacters || []}
          activeScene={visibleActiveScene}
          activeSceneId={visibleActiveSceneId}
          fog={fogApi.fog}
          liveTokens={liveTokensWithSecrets}
          selectedTokenOnBoard={selectedTokenOnBoard}
          openCharacterId={openCharacterId}
          canEditCharacter={charactersApi.canEditCharacter}
          rollVisibility={rollVisibility}
          executeRoll={chatApi.executeRoll}
          sendSkillPing={chatApi.sendSkillPing}
          updateCharacter={charactersApi.updateCharacter}
          updateCharacterResource={charactersApi.updateCharacterResource}
          consumeCharacterItem={charactersApi.consumeCharacterItem}
          onActionBlocked={showActionBlockNotice}
          onAfterRollOrPing={handleAfterRollOrPing}
          onAfterDamageOrSave={handleAfterRollOrPing}
        >
          <MainAppInner
            user={user}
            campaignId={campaignId}
            campaign={campaign}
            isRealGM={isRealGM}
            isGM={isGM}
            viewAsPlayer={viewAsPlayer}
            scenesApi={scenesApi}
            charactersApi={charactersApi}
            turnApi={turnApi}
            fogApi={fogApi}
            tokensApi={tokensApi}
            secretsByTokenId={secretsByTokenId}
            tokenSecretsLoaded={tokenSecretsLoaded}
            liveTokensWithSecrets={liveTokensWithSecrets}
            authoritativeTokensWithSecrets={authoritativeTokensWithSecrets}
            chatApi={chatApi}
            externalTargetReceiverRef={externalTargetReceiverRef}
            broadcastTargetsRef={broadcastTargetsRef}
            setSelectedTokenOnBoard={setSelectedTokenOnBoard}
            openCharacterId={openCharacterId}
            setOpenCharacterId={setOpenCharacterId}
            rollVisibility={rollVisibility}
            setRollVisibility={setRollVisibility}
            sidebarOpen={sidebarOpen}
            setSidebarOpen={setSidebarOpen}
            activeSidebarTab={activeSidebarTab}
            setActiveSidebarTab={setActiveSidebarTab}
            actionBlockNotice={actionBlockNotice}
          />
        </CombatActionsProvider>
      </TargetSelectionProvider>
    </TurnPolicyProvider>
  );
}

function MainAppInner({
  user,
  campaignId,
  campaign,
  isRealGM,
  isGM,
  viewAsPlayer,
  scenesApi,
  charactersApi,
  turnApi,
  fogApi,
  tokensApi,
  secretsByTokenId,
  tokenSecretsLoaded,
  liveTokensWithSecrets,
  authoritativeTokensWithSecrets,
  chatApi,
  externalTargetReceiverRef,
  broadcastTargetsRef,
  setSelectedTokenOnBoard,
  openCharacterId,
  setOpenCharacterId,
  rollVisibility,
  setRollVisibility,
  sidebarOpen,
  setSidebarOpen,
  activeSidebarTab,
  setActiveSidebarTab,
  actionBlockNotice
}) {
  const { logout } = useAuth();
  const { setViewAsPlayer, firestoreError } = useCampaign();
  const { members, membersByUid, myMember, memberAvatarsByUid, myAvatarUrl } =
    useMembers();
  const { isUserOnline, onlineByUid } = usePresence();
  const { targetedTokens, primaryTarget: targetedToken } = useTargetSelection();
  const {
    activeCharacter,
    setDamageModalMsg,
    handleOpenSavingThrowModal,
    handleExecuteSheetRoll,
    handlePingSkill,
    handleApplyCombatEffect,
    handleSpawnCharacterToken,
    handleSyncTokenToCharacter
  } = useCombatActions();

  const compendiumApi = useCompendium();
  const journalApi = useJournalNotes();

  const [activeDockModule, setActiveDockModule] = useState("board");
  const [gmModalOpen, setGmModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [scenesModalOpen, setScenesModalOpen] = useState(false);
  const [scenesModalInitialTab, setScenesModalInitialTab] = useState("map");
  const [compendiumModalOpen, setCompendiumModalOpen] = useState(false);
  const [snowballAimActive, setSnowballAimActive] = useState(false);
  const [aoeDemarcateConfig, setAoeDemarcateConfig] = useState(null);

  const { broadcastTargets, broadcastAoeDemarcate } = useCrossWindowSync({
    campaignId,
    targetedTokens,
    aoeDemarcateConfig,
    onTargetsReceived: (payload) => {
      externalTargetReceiverRef.current?.(payload);
    },
    onAoeDemarcateReceived: (config) => {
      setAoeDemarcateConfig(config || null);
    },
    onTransportError: (err) => {
      notifyError(err, "Erro na sincronização entre janelas.");
    }
  });

  useEffect(() => {
    broadcastTargetsRef.current = broadcastTargets;
  }, [broadcastTargets, broadcastTargetsRef]);

  const handleStartAoeDemarcate = useCallback(
    (config) => {
      const next = config || null;
      setAoeDemarcateConfig(next);
      broadcastAoeDemarcate(next);
    },
    [broadcastAoeDemarcate]
  );

  const allCharacters = useMemo(
    () => charactersApi.allCharacters || [],
    [charactersApi.allCharacters]
  );

  const editableCharacterIds = useMemo(
    () =>
      allCharacters
        .filter((character) => charactersApi.canEditCharacter(character))
        .map((character) => character.id),
    [allCharacters, charactersApi]
  );

  useAllyCostsProcessor({
    campaignId,
    uid: user?.uid || null,
    isGM: isRealGM,
    editableCharacterIds,
    enabled: Boolean(campaignId && user)
  });

  const activeSceneId = campaign?.activeSceneId || scenesApi.activeScene?.id || null;
  const knownSceneIds = useMemo(
    () =>
      scenesApi.loaded
        ? (scenesApi.allScenes || []).map((scene) => scene.id).filter(Boolean)
        : null,
    [scenesApi.loaded, scenesApi.allScenes]
  );

  useRefereeLoop({
    campaignId,
    isRealGM,
    isMainWindow: true,
    tokens: authoritativeTokensWithSecrets,
    tokenSecretsById: secretsByTokenId,
    characters: allCharacters,
    activeSceneId,
    tokensLoaded: tokensApi.loaded,
    tokenSecretsLoaded,
    charactersLoaded: charactersApi.loaded,
    knownSceneIds
  });

  usePendingSagaRecovery({
    campaignId,
    uid: user?.uid || null,
    isGM: isRealGM,
    campaign,
    user,
    allCharacters,
    liveTokens: authoritativeTokensWithSecrets,
    activeSceneId,
    ready: Boolean(
      campaignId && user?.uid && charactersApi.loaded && tokensApi.loaded
    ),
    updateCharacterResource: charactersApi.updateCharacterResource,
    consumeCharacterItem: charactersApi.consumeCharacterItem
  });

  const onlineMembers = useMemo(
    () =>
      (members || [])
        .filter((m) => isUserOnline(m.uid))
        .map((m) => ({
          uid: m.uid,
          displayName: m.displayName || "Pinguim",
          photoURL: memberAvatarsByUid?.[m.uid] || m.avatar?.url || null
        })),
    [members, isUserOnline, memberAvatarsByUid]
  );

  const currentDisplayName = resolveSpeakerIdentity({
    user,
    member: myMember,
    membersByUid
  }).senderName;

  const openedSheetCharacter = useMemo(() => {
    if (!openCharacterId) return null;
    return charactersApi.characters.find((c) => c.id === openCharacterId) || null;
  }, [charactersApi.characters, openCharacterId]);

  const handleCloseSheetModal = useCallback(
    () => setOpenCharacterId(null),
    [setOpenCharacterId]
  );

  const sheetModalProps = useSheetModalProps({
    character: openedSheetCharacter,
    campaignId,
    members,
    compendiumEntries: compendiumApi.entries,
    canEdit: openedSheetCharacter
      ? charactersApi.canEditCharacter(openedSheetCharacter)
      : false,
    isGM,
    rollVisibility,
    onChangeRollVisibility: setRollVisibility,
    characterActions: charactersApi,
    onExecuteRoll: handleExecuteSheetRoll,
    onPingSkill: handlePingSkill,
    onSpawnTokenOnMap: scenesApi.activeScene ? handleSpawnCharacterToken : null,
    onStartAoeDemarcate: handleStartAoeDemarcate,
    onClose: handleCloseSheetModal
  });

  const handleSelectEmote = useCallback(
    async (emote) => {
      if (!emote) return;
      const speaker = resolveSpeakerIdentity({
        character: activeCharacter,
        user,
        member: myMember,
        membersByUid
      });
      try {
        await chatApi.sendEmoteMessage({
          icon: emote.id,
          character: activeCharacter,
          senderName: speaker.senderName,
          senderImage: speaker.image,
          visibility: rollVisibility
        });
        setSidebarOpen(true);
        setActiveSidebarTab("chat");
      } catch (err) {
        notifyError(err, "Erro ao enviar emote.");
      }
    },
    [
      activeCharacter,
      user,
      myMember,
      membersByUid,
      chatApi,
      rollVisibility,
      setSidebarOpen,
      setActiveSidebarTab
    ]
  );

  const handleOpenMyCharacter = useCallback(async () => {
    if (activeCharacter) {
      setOpenCharacterId(activeCharacter.id);
      return;
    }
    const displayName =
      user?.displayName || user?.email?.split("@")[0] || "Pinguim";
    try {
      const createdId = await charactersApi.createCharacter({
        name: displayName,
        type: "pc",
        visibleToAll: true
      });
      if (createdId) {
        setOpenCharacterId(createdId);
      } else {
        setSidebarOpen(true);
        setActiveSidebarTab("sheets");
      }
    } catch (err) {
      notifyError(err, "Não foi possível abrir ou criar sua ficha.");
    }
  }, [
    activeCharacter,
    user,
    charactersApi,
    setOpenCharacterId,
    setSidebarOpen,
    setActiveSidebarTab
  ]);

  const combinedError = firestoreError || scenesApi.scenesError;

  const topBar = (
    <TopBar
      campaignName={campaign?.name}
      isGM={isGM}
      isRealGM={isRealGM}
      viewAsPlayer={viewAsPlayer}
      onToggleViewAsPlayer={() => setViewAsPlayer((prev) => !prev)}
      onlineMembers={onlineMembers}
      currentDisplayName={currentDisplayName}
      myAvatarUrl={myAvatarUrl}
      onOpenProfileModal={() => setProfileModalOpen(true)}
      turnActive={Boolean(turnApi.turnState?.active)}
      onStartTurnCombat={() =>
        turnApi.startTurnCombat({
          tokens: liveTokensWithSecrets,
          allCharacters
        })
      }
      onOpenGmModal={() => setGmModalOpen(true)}
      onLogout={logout}
    />
  );

  const turnTracker = (
    <TurnTracker
      turnState={turnApi.turnState}
      isGM={isGM}
      onRegressTurn={turnApi.regressTurn}
      onAdvanceTurn={turnApi.advanceTurn}
      onStopTurnCombat={turnApi.stopTurnCombat}
    />
  );

  const stageContent = (
    <>
      {activeDockModule === "board" && (
        <BoardViewport
          activeScene={scenesApi.activeScene}
          campaignId={campaignId}
          members={members}
          isGM={isGM}
          messages={chatApi.liveMessages}
          activeCharacter={activeCharacter}
          allCharacters={allCharacters}
          tokensApi={tokensApi}
          secretsByTokenId={secretsByTokenId}
          fogApi={fogApi}
          onUpdateSceneGrid={scenesApi.updateScene}
          onOpenScenesManager={() => {
            setScenesModalInitialTab("scenes");
            setScenesModalOpen(true);
          }}
          onSelectedTokenChange={setSelectedTokenOnBoard}
          aoeDemarcateConfig={aoeDemarcateConfig}
          onCloseAoeDemarcate={() => handleStartAoeDemarcate(null)}
          snowballAimActive={snowballAimActive}
          onDeactivateSnowballAim={() => setSnowballAimActive(false)}
          onSyncTokenToCharacter={handleSyncTokenToCharacter}
          onAdjustPcResource={charactersApi.applyCharacterResourceDelta}
        />
      )}

      {activeDockModule === "journal" && (
        <Suspense fallback={null}>
          <JournalWorkspace
            campaignId={campaignId}
            currentUserId={user?.uid}
            isGM={isGM}
            members={members}
            characters={charactersApi.characters}
            accessibleNotes={journalApi.accessibleNotes}
            accessibleFolders={journalApi.accessibleFolders}
            onCreateNote={journalApi.createNote}
            onUpdateNote={journalApi.updateNote}
            onSaveNoteDraft={journalApi.saveNoteDraft}
            onUpdateNodePosition={journalApi.updateNodePosition}
            onCloneNoteToTarget={journalApi.cloneNoteToTarget}
            onShareNoteWithTarget={journalApi.shareNoteWithTarget}
            onRevokeNoteAccess={journalApi.revokeNoteAccess}
            onDeleteNote={journalApi.deleteNote}
            onCreateFolder={journalApi.createFolder}
            onRenameFolder={journalApi.renameFolder}
            onMoveFolder={journalApi.moveFolder}
            onMoveNoteToFolder={journalApi.moveNoteToFolder}
            onDeleteFolder={journalApi.deleteFolder}
            canEditNote={journalApi.canEditNote}
            canDeleteNote={journalApi.canDeleteNote}
            canEditFolder={journalApi.canEditFolder}
            canDeleteFolder={journalApi.canDeleteFolder}
            onOpenCharacterSheet={(charId) => setOpenCharacterId(charId)}
          />
        </Suspense>
      )}
    </>
  );

  const dock = (
    <Dock
      campaignId={campaignId}
      activeDockModule={activeDockModule}
      onSelectDockModule={setActiveDockModule}
      scenesModalOpen={scenesModalOpen}
      onOpenCampaignMap={() => {
        setScenesModalInitialTab("map");
        setScenesModalOpen(true);
      }}
      snowballAimActive={snowballAimActive}
      onToggleSnowballAim={() => {
        if (!snowballAimActive) {
          if (activeDockModule !== "board") {
            setActiveDockModule("board");
          }
          setSnowballAimActive(true);
        } else {
          setSnowballAimActive(false);
        }
      }}
      openCharacterId={openCharacterId}
      compendiumModalOpen={compendiumModalOpen}
      onOpenCompendium={() => setCompendiumModalOpen(true)}
      gmModalOpen={gmModalOpen}
      onOpenGmModal={() => setGmModalOpen(true)}
      activeCharacter={activeCharacter}
      rollVisibility={rollVisibility}
      isGM={isGM}
      onSendText={chatApi.sendTextMessage}
      onExecuteRoll={handleExecuteSheetRoll}
      onSetHotbarSlot={charactersApi.setCharacterHotbarSlot}
      onOpenSheet={(charId) => setOpenCharacterId(charId)}
      onOpenMyCharacter={handleOpenMyCharacter}
      onSelectEmote={handleSelectEmote}
      onAfterTextSent={() => {
        setSidebarOpen(true);
        setActiveSidebarTab("chat");
      }}
    />
  );

  const sidebar = (
    <Sidebar
      sidebarOpen={sidebarOpen}
      onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
      activeSidebarTab={activeSidebarTab}
      onSelectSidebarTab={setActiveSidebarTab}
      charactersCount={charactersApi.characters.length}
      notesCount={journalApi.accessibleNotes.length}
      chatProps={{
        liveMessages: chatApi.liveMessages,
        pageMessages: chatApi.pageMessages,
        currentPage: chatApi.currentPage,
        totalPages: chatApi.totalPages,
        isLivePage: chatApi.isLivePage,
        loadingPage: chatApi.loadingPage,
        goToPage: chatApi.goToPage,
        goToFirstPage: chatApi.goToFirstPage,
        goToPrevPage: chatApi.goToPrevPage,
        goToNextPage: chatApi.goToNextPage,
        goToLatestPage: chatApi.goToLatestPage,
        campaignId,
        activeCharacter,
        characters: charactersApi.characters,
        allCharacters,
        targetedToken,
        canEditCharacter: charactersApi.canEditCharacter,
        rollVisibility,
        onChangeRollVisibility: setRollVisibility,
        onSendText: chatApi.sendTextMessage,
        onExecuteRoll: handleExecuteSheetRoll,
        onOpenDamageModal: setDamageModalMsg,
        onOpenSavingThrowModal: handleOpenSavingThrowModal,
        onApplyEffect: handleApplyCombatEffect,
        onDeleteMessage: chatApi.deleteMessage,
        isGM
      }}
      charactersProps={{
        characters: charactersApi.characters,
        folders: charactersApi.folders,
        campaignId,
        isGM,
        canEditCharacter: charactersApi.canEditCharacter,
        canDeleteCharacter: charactersApi.canDeleteCharacter,
        canEditFolder: charactersApi.canEditFolder,
        canDeleteFolder: charactersApi.canDeleteFolder,
        currentUser: user,
        membersByUid,
        gmId: campaign?.gmId,
        onlineByUid,
        onCreateCharacter: charactersApi.createCharacter,
        onOpenSheet: (charId) => setOpenCharacterId(charId),
        onSpawnToken: scenesApi.activeScene ? handleSpawnCharacterToken : null,
        onDeleteCharacter: charactersApi.deleteCharacter,
        onCreateFolder: charactersApi.createFolder,
        onRenameFolder: charactersApi.renameFolder,
        onUpdateFolder: charactersApi.updateFolder,
        onTransferFolderOwnership: charactersApi.transferFolderOwnership,
        onDeleteFolder: charactersApi.deleteFolder,
        onMoveCharacterToFolder: charactersApi.moveCharacterToFolder,
        onMoveFolder: charactersApi.moveFolder
      }}
      journalProps={{
        accessibleNotes: journalApi.accessibleNotes,
        onOpenJournalWorkspace: () => setActiveDockModule("journal"),
        onOpenCompendium: () => setCompendiumModalOpen(true)
      }}
    />
  );

  const modals = (
    <>
      {profileModalOpen && (
        <Suspense fallback={null}>
          <PlayerProfileModal onClose={() => setProfileModalOpen(false)} />
        </Suspense>
      )}

      {gmModalOpen && (
        <Suspense fallback={null}>
          <GMPanelModal onClose={() => setGmModalOpen(false)} />
        </Suspense>
      )}

      {scenesModalOpen && (
        <Suspense fallback={null}>
          <ScenesManagerModal
            scenes={scenesApi.scenes}
            activeSceneId={campaign?.activeSceneId || null}
            campaignId={campaignId}
            isGM={isGM}
            initialTab={scenesModalInitialTab}
            onCreateScene={scenesApi.createScene}
            onUpdateScene={scenesApi.updateScene}
            onDeleteScene={scenesApi.deleteScene}
            onActivateScene={scenesApi.activateSceneForTable}
            onClose={() => setScenesModalOpen(false)}
          />
        </Suspense>
      )}

      {compendiumModalOpen && (
        <Suspense fallback={null}>
          <CompendiumModal
            entries={compendiumApi.entries}
            isGM={isGM}
            characters={charactersApi.characters}
            activeCharacter={activeCharacter}
            canEditCharacter={charactersApi.canEditCharacter}
            onAddCharacterEntry={charactersApi.addCharacterEntry}
            onPullCompendiumEntry={charactersApi.pullCompendiumEntry}
            onCreateEntry={compendiumApi.createEntry}
            onUpdateEntry={compendiumApi.updateEntry}
            onDeleteEntry={compendiumApi.deleteEntry}
            onClose={() => setCompendiumModalOpen(false)}
          />
        </Suspense>
      )}

      {sheetModalProps && (
        <Suspense fallback={null}>
          <CharacterSheetModal {...sheetModalProps} />
        </Suspense>
      )}

      <SavingThrowCoordinator
        messages={chatApi.liveMessages}
        allCharacters={allCharacters}
        liveTokens={liveTokensWithSecrets}
        showDamageModal={true}
      />
    </>
  );

  return (
    <AppShell
      snowballAimActive={snowballAimActive}
      topBar={topBar}
      combinedError={combinedError}
      actionBlockNotice={actionBlockNotice}
      turnTracker={turnTracker}
      stageContent={stageContent}
      dock={dock}
      sidebar={sidebar}
      modals={modals}
    />
  );
}
