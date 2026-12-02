import { useMemo, useState } from "react";
import { useCombatActorResolution } from "../hooks/useCombatActorResolution.js";
import { useCombatRollActions } from "../hooks/useCombatRollActions.js";
import { useCombatTokenActions } from "../hooks/useCombatTokenActions.js";
import { useSavingThrowActions } from "../hooks/useSavingThrowActions.js";
import { useAuth } from "./AuthContext.js";
import { useCampaign } from "./CampaignContext.js";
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

  const [damageModalMsg, setDamageModalMsg] = useState(null);

  const resolvedSceneId = activeScene?.id || activeSceneId || null;
  const myActiveCharacterId = myMember?.activeCharacterId || null;

  const { activeCharacter, resolveActorToken } = useCombatActorResolution({
    characters,
    liveTokens,
    selectedTokenOnBoard,
    openCharacterId,
    standaloneSheetId,
    myActiveCharacterId,
    canEditCharacter,
    user,
    isGM
  });

  const {
    manualSavingThrowReq,
    setManualSavingThrowReq,
    dismissedSaveIds,
    handleDismissSavingThrow,
    handleOpenSavingThrowModal,
    handleExecuteSavingThrow
  } = useSavingThrowActions({
    campaignId,
    campaign,
    user,
    isGM,
    myMember,
    membersByUid,
    resolvedSceneId,
    allCharacters,
    liveTokens,
    rollVisibility,
    resolveActorToken,
    executeRoll,
    updateCharacterResource,
    consumeCharacterItem,
    onSaveAnswered,
    onAfterDamageOrSave
  });

  const {
    handleExecuteSheetRoll,
    handlePingSkill,
    handleExecuteDamageRoll,
    handleApplyCombatEffect
  } = useCombatRollActions({
    campaignId,
    campaign,
    user,
    isGM,
    resolvedSceneId,
    allCharacters,
    liveTokens,
    targetedTokens,
    activeCharacter,
    resolveActorToken,
    turnPolicy,
    rollVisibility,
    executeRoll,
    sendSkillPing,
    updateCharacterResource,
    consumeCharacterItem,
    onActionBlocked,
    onAfterRollOrPing,
    onAfterDamageOrSave
  });

  const { handleSpawnCharacterToken, handleSyncTokenToCharacter } =
    useCombatTokenActions({
      campaignId,
      campaign,
      user,
      isGM,
      activeScene,
      resolvedSceneId,
      fog,
      allCharacters,
      canEditCharacter,
      updateCharacter,
      onActionBlocked
    });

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
    ]
  );

  return (
    <CombatActionsContext.Provider value={value}>
      {children}
    </CombatActionsContext.Provider>
  );
}
