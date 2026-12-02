import { useMemo } from "react";

/**
 * Monta e memoriza o contrato de props do `CharacterSheetModal`, compartilhado
 * entre `MainApp` (modal da mesa) e `StandaloneSheetApp` (janela destacada).
 */
export function useSheetModalProps({
  character,
  campaignId,
  members = [],
  compendiumEntries = [],
  canEdit = false,
  isGM = false,
  rollVisibility = "public",
  onChangeRollVisibility,
  characterActions,
  onExecuteRoll,
  onPingSkill,
  onSpawnTokenOnMap = null,
  onStartAoeDemarcate,
  onClose,
  isStandaloneWindow = false
}) {
  return useMemo(() => {
    if (!character) return null;

    const props = {
      character,
      campaignId,
      members,
      compendiumEntries,
      canEdit,
      isGM,
      rollVisibility,
      onChangeRollVisibility,
      onUpdateCharacter: characterActions?.updateCharacter,
      onRenameCharacter: characterActions?.renameCharacter,
      onUpdateCharacterResource: characterActions?.updateCharacterResource,
      onAddCharacterEntry: characterActions?.addCharacterEntry,
      onUpdateCharacterEntry: characterActions?.updateCharacterEntry,
      onRemoveCharacterEntry: characterActions?.removeCharacterEntry,
      onReorderCharacterEntries: characterActions?.reorderCharacterEntries,
      onSetHotbarSlot: characterActions?.setCharacterHotbarSlot,
      onShareCharacter: characterActions?.shareCharacter,
      onTransferCharacter: characterActions?.transferCharacter,
      onConsumeCharacterItem: characterActions?.consumeCharacterItem,
      onPullCompendiumEntry: characterActions?.pullCompendiumEntry,
      onUploadCharacterImage: characterActions?.uploadCharacterImage,
      onExecuteRoll,
      onPingSkill,
      onSpawnTokenOnMap,
      onStartAoeDemarcate
    };

    if (onClose) {
      props.onClose = onClose;
    }
    if (isStandaloneWindow) {
      props.isStandaloneWindow = true;
    }

    return props;
  }, [
    character,
    campaignId,
    members,
    compendiumEntries,
    canEdit,
    isGM,
    rollVisibility,
    onChangeRollVisibility,
    characterActions,
    onExecuteRoll,
    onPingSkill,
    onSpawnTokenOnMap,
    onStartAoeDemarcate,
    onClose,
    isStandaloneWindow
  ]);
}
