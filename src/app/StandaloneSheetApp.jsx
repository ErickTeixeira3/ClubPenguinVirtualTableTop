import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SavingThrowCoordinator from "../components/combat/SavingThrowCoordinator";
import CharacterSheetModal from "../components/sheets/CharacterSheetModal";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";
import { useCombatActions } from "../contexts/CombatActionsContext.js";
import CombatActionsProvider from "../contexts/CombatActionsProvider.jsx";
import { useMembers } from "../contexts/MembersContext";
import { useTargetSelection } from "../contexts/TargetSelectionContext.js";
import TargetSelectionProvider from "../contexts/TargetSelectionProvider.jsx";
import TurnPolicyProvider from "../contexts/TurnPolicyProvider.jsx";
import { useCharacterSavingThrows } from "../hooks/useCharacterSavingThrows.js";
import { useCompendium } from "../hooks/useCompendium";
import { useCrossWindowSync } from "../hooks/useCrossWindowSync";
import { usePendingSagaRecovery } from "../hooks/usePendingSagaRecovery.js";
import { useSceneTokens } from "../hooks/useSceneTokens.js";
import { useStandaloneCharacter } from "../hooks/useStandaloneCharacter.js";
import { useStandaloneChatActions } from "../hooks/useStandaloneChatActions.js";
import { useTokenSecrets } from "../hooks/useTokenSecrets.js";
import { useTurnState } from "../hooks/useTurnState.js";
import { notifyError } from "../services/notificationService.js";

/**
 * Janela destacada da ficha (`?campaignId=&sheetId=`).
 * Assina apenas campanha, membros, ficha alvo, compêndio, tokens da cena ativa,
 * `state/turn` e pedidos de resistência dirigidos à ficha (PERF-03 / FUN-25).
 */
export default function StandaloneSheetApp({ sheetId }) {
  const { user } = useAuth();
  const { campaignId, campaign, isRealGM, isGM, viewAsPlayer } = useCampaign();
  const activeSceneId = campaign?.activeSceneId || null;
  const tokensApi = useSceneTokens(activeSceneId);
  const boardTokens = useMemo(
    () =>
      tokensApi.loaded
        ? { publicTokens: tokensApi.publicTokens, hiddenTokens: tokensApi.hiddenTokens }
        : null,
    [tokensApi.loaded, tokensApi.publicTokens, tokensApi.hiddenTokens]
  );
  const standaloneApi = useStandaloneCharacter(sheetId, { boardTokens });
  const compendiumApi = useCompendium();
  const turnApi = useTurnState();
  const savingThrowsApi = useCharacterSavingThrows(sheetId);
  const chatActions = useStandaloneChatActions();

  const secretsByTokenId = useTokenSecrets(
    activeSceneId,
    tokensApi.publicTokens
  );

  const { tokens: sceneTokens, isTokenInHiddenBucket } = tokensApi;
  const liveTokensWithSecrets = useMemo(
    () =>
      (sceneTokens || []).map((tok) => ({
        ...tok,
        secrets: secretsByTokenId[tok.id] || null,
        inHiddenBucket: isTokenInHiddenBucket(tok.id),
        sceneId: activeSceneId
      })),
    [sceneTokens, isTokenInHiddenBucket, secretsByTokenId, activeSceneId]
  );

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

  const [rollVisibility, setRollVisibility] = useState("public");

  usePendingSagaRecovery({
    campaignId,
    uid: user?.uid || null,
    isGM: isRealGM,
    campaign,
    user,
    allCharacters: standaloneApi.allCharacters,
    liveTokens: liveTokensWithSecrets,
    characterIdFilter: sheetId,
    activeSceneId,
    ready: Boolean(
      campaignId &&
        user?.uid &&
        standaloneApi.loaded &&
        tokensApi.loaded
    ),
    updateCharacterResource: standaloneApi.updateCharacterResource,
    consumeCharacterItem: standaloneApi.consumeCharacterItem
  });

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
        sceneId={activeSceneId}
        sceneTokens={liveTokensWithSecrets}
        tokensLoaded={tokensApi.loaded}
        registerExternalReceiver={registerExternalTargetReceiver}
        onTargetsChange={handleTargetsChange}
      >
        <CombatActionsProvider
          characters={standaloneApi.allCharacters}
          allCharacters={standaloneApi.allCharacters}
          activeSceneId={activeSceneId}
          liveTokens={liveTokensWithSecrets}
          standaloneSheetId={sheetId}
          canEditCharacter={standaloneApi.canEditCharacter}
          rollVisibility={rollVisibility}
          executeRoll={chatActions.executeRoll}
          sendSkillPing={chatActions.sendSkillPing}
          updateCharacter={standaloneApi.updateCharacter}
          updateCharacterResource={standaloneApi.updateCharacterResource}
          consumeCharacterItem={standaloneApi.consumeCharacterItem}
          onSaveAnswered={savingThrowsApi.markSaveAnswered}
        >
          <StandaloneSheetAppInner
            sheetId={sheetId}
            campaignId={campaignId}
            activeSceneId={activeSceneId}
            isGM={isGM}
            standaloneApi={standaloneApi}
            compendiumEntries={compendiumApi.entries}
            savingThrowsApi={savingThrowsApi}
            liveTokensWithSecrets={liveTokensWithSecrets}
            rollVisibility={rollVisibility}
            setRollVisibility={setRollVisibility}
            externalTargetReceiverRef={externalTargetReceiverRef}
            broadcastTargetsRef={broadcastTargetsRef}
          />
        </CombatActionsProvider>
      </TargetSelectionProvider>
    </TurnPolicyProvider>
  );
}

function StandaloneSheetAppInner({
  sheetId,
  campaignId,
  activeSceneId,
  isGM,
  standaloneApi,
  compendiumEntries,
  savingThrowsApi,
  liveTokensWithSecrets,
  rollVisibility,
  setRollVisibility,
  externalTargetReceiverRef,
  broadcastTargetsRef
}) {
  const { members } = useMembers();
  const { targetedTokens } = useTargetSelection();
  const {
    handleExecuteSheetRoll,
    handlePingSkill,
    handleSpawnCharacterToken
  } = useCombatActions();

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

  if (!standaloneApi.character) {
    return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        <div className="cp-window">
          <h2 className="cp-title" style={{ padding: "12px 24px" }}>
            {standaloneApi.loaded
              ? "FICHA NÃO ENCONTRADA"
              : "CARREGANDO FICHA..."}
          </h2>
        </div>
      </div>
    );
  }

  return (
    <>
      <CharacterSheetModal
        character={standaloneApi.character}
        campaignId={campaignId}
        members={members}
        compendiumEntries={compendiumEntries}
        canEdit={standaloneApi.canEdit}
        isGM={isGM}
        rollVisibility={rollVisibility}
        onChangeRollVisibility={setRollVisibility}
        onUpdateCharacter={standaloneApi.updateCharacter}
        onRenameCharacter={standaloneApi.renameCharacter}
        onUpdateCharacterResource={standaloneApi.updateCharacterResource}
        onAddCharacterEntry={standaloneApi.addCharacterEntry}
        onUpdateCharacterEntry={standaloneApi.updateCharacterEntry}
        onRemoveCharacterEntry={standaloneApi.removeCharacterEntry}
        onReorderCharacterEntries={standaloneApi.reorderCharacterEntries}
        onSetHotbarSlot={standaloneApi.setCharacterHotbarSlot}
        onShareCharacter={standaloneApi.shareCharacter}
        onTransferCharacter={standaloneApi.transferCharacter}
        onConsumeCharacterItem={standaloneApi.consumeCharacterItem}
        onPullCompendiumEntry={standaloneApi.pullCompendiumEntry}
        onUploadCharacterImage={standaloneApi.uploadCharacterImage}
        onExecuteRoll={handleExecuteSheetRoll}
        onPingSkill={handlePingSkill}
        onSpawnTokenOnMap={activeSceneId ? handleSpawnCharacterToken : null}
        onStartAoeDemarcate={handleStartAoeDemarcate}
        isStandaloneWindow={true}
      />

      <SavingThrowCoordinator
        messages={savingThrowsApi.requestMessages}
        externalAnsweredSaveIds={savingThrowsApi.answeredSaveIds}
        allCharacters={standaloneApi.allCharacters}
        liveTokens={liveTokensWithSecrets}
        standaloneSheetId={sheetId}
        showDamageModal={false}
      />
    </>
  );
}
