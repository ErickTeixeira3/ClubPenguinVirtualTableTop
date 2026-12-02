import { useCallback, useMemo } from "react";
import { canControlToken } from "../domain/permissions.js";

/**
 * Resolve o personagem ativo do usuário atual (ficha destacada, token selecionado,
 * ficha aberta, activeCharacterId do membro ou primeira ficha própria) e o token
 * correspondente na cena ativa.
 */
export function useCombatActorResolution({
  characters = [],
  liveTokens = [],
  selectedTokenOnBoard = null,
  openCharacterId = null,
  standaloneSheetId = null,
  myActiveCharacterId = null,
  canEditCharacter,
  user,
  isGM = false
}) {
  const activeCharacter = useMemo(() => {
    if (standaloneSheetId) {
      const standaloneChar = characters.find((c) => c.id === standaloneSheetId);
      if (standaloneChar && canEditCharacter?.(standaloneChar)) {
        return standaloneChar;
      }
    }

    if (selectedTokenOnBoard) {
      const isControlled = canControlToken(selectedTokenOnBoard, {
        uid: user?.uid,
        isGM
      });

      if (isControlled && selectedTokenOnBoard.characterId) {
        const charFromToken = characters.find(
          (c) => c.id === selectedTokenOnBoard.characterId
        );
        if (charFromToken && canEditCharacter?.(charFromToken)) {
          return charFromToken;
        }
      }
    }

    if (openCharacterId) {
      const opened = characters.find((c) => c.id === openCharacterId);
      if (opened && canEditCharacter?.(opened)) {
        return opened;
      }
    }

    if (myActiveCharacterId) {
      const memberChar = characters.find((c) => c.id === myActiveCharacterId);
      if (memberChar && canEditCharacter?.(memberChar)) {
        return memberChar;
      }
    }

    return characters.find((c) => c.ownerId === user?.uid) || null;
  }, [
    standaloneSheetId,
    selectedTokenOnBoard,
    isGM,
    user,
    characters,
    openCharacterId,
    myActiveCharacterId,
    canEditCharacter
  ]);

  const resolveActorToken = useCallback(
    (character, preferredTokenId = null) => {
      if (!character) return null;
      const boardTokens = liveTokens || [];
      if (preferredTokenId) {
        const preferred = boardTokens.find((t) => t.id === preferredTokenId);
        if (preferred) return preferred;
      }
      if (selectedTokenOnBoard?.characterId === character.id) {
        return (
          boardTokens.find((t) => t.id === selectedTokenOnBoard.id) ||
          selectedTokenOnBoard
        );
      }
      const sameCharTokens = boardTokens.filter(
        (t) => t.characterId === character.id
      );
      return sameCharTokens.length === 1 ? sameCharTokens[0] : null;
    },
    [liveTokens, selectedTokenOnBoard]
  );

  return {
    activeCharacter,
    resolveActorToken
  };
}
