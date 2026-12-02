import { useCallback } from "react";
import { notifyError } from "../services/notificationService.js";
import {
  spawnCharacterTokenToScene,
  syncTokenUpdatesToCharacter
} from "../services/tokenService.js";

/**
 * Orquestra colocação de tokens de ficha no tabuleiro e sincronização reversa
 * de edições de token PC para a ficha autoritativa no Firestore.
 */
export function useCombatTokenActions({
  campaignId,
  campaign,
  user,
  isGM,
  activeScene = null,
  resolvedSceneId = null,
  fog = null,
  allCharacters = [],
  canEditCharacter,
  updateCharacter,
  onActionBlocked = null
}) {
  const handleSpawnCharacterToken = useCallback(
    async (char, spawnOptions = {}) => {
      if (char && !isGM && !canEditCharacter?.(char)) {
        const msg =
          "Só quem pode editar esta ficha coloca o token dela no mapa.";
        if (onActionBlocked) {
          onActionBlocked(msg);
        } else {
          notifyError(msg);
        }
        return null;
      }
      const targetScene =
        activeScene || (resolvedSceneId ? { id: resolvedSceneId } : null);
      try {
        return await spawnCharacterTokenToScene({
          campaignId,
          campaign,
          user,
          isGM,
          canEditCharacter,
          activeScene: targetScene,
          char,
          spawnOptions,
          fog
        });
      } catch (err) {
        if (onActionBlocked) {
          onActionBlocked("Não foi possível colocar o token no mapa.");
        }
        notifyError(err, "Não foi possível colocar o token no mapa.");
        return null;
      }
    },
    [
      isGM,
      canEditCharacter,
      onActionBlocked,
      activeScene,
      resolvedSceneId,
      campaignId,
      campaign,
      user,
      fog
    ]
  );

  const handleSyncTokenToCharacter = useCallback(
    async (token, updatedFields = {}) => {
      try {
        await syncTokenUpdatesToCharacter({
          token,
          updatedFields,
          allCharacters,
          campaign,
          canEditCharacter,
          updateCharacter
        });
      } catch (err) {
        notifyError(err, "Erro ao sincronizar token com a ficha.");
        throw err;
      }
    },
    [allCharacters, campaign, canEditCharacter, updateCharacter]
  );

  return {
    handleSpawnCharacterToken,
    handleSyncTokenToCharacter
  };
}
