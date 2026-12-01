import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";
import { canEditResource } from "../domain/permissions.js";
import { subscribeCharacterById } from "../services/characterService.js";
import { notifyError } from "../services/notificationService.js";
import { useCharacterActions } from "./useCharacterActions.js";

export function useStandaloneCharacter(
  sheetId,
  { boardTokens = null, boardTokensRef = null } = {}
) {
  const { user } = useAuth();
  const { campaignId, campaign, isGM } = useCampaign();
  const [state, setState] = useState({
    sessionKey: null,
    character: null
  });

  const listenerUid = user?.uid || null;
  const gmId = campaign?.gmId || null;
  const campaignReady = Boolean(campaign);
  const sessionKey =
    listenerUid && campaignId && campaignReady && sheetId
      ? `${campaignId}:${listenerUid}:${sheetId}`
      : null;

  useEffect(() => {
    if (!sessionKey) return undefined;
    return subscribeCharacterById({
      campaignId,
      characterId: sheetId,
      gmId,
      onData: (item) => {
        setState({
          sessionKey,
          character: item
        });
      },
      onError: (err) => {
        notifyError(err, "Erro ao carregar ficha destacada.");
        setState({
          sessionKey,
          character: null
        });
      }
    });
  }, [sessionKey, campaignId, sheetId, gmId]);

  const loaded = Boolean(sessionKey && state.sessionKey === sessionKey);
  const character = loaded ? state.character : null;

  const rawCharacters = useMemo(
    () => (character ? [character] : []),
    [character]
  );
  const emptyFolders = useMemo(() => [], []);

  const actions = useCharacterActions({
    rawCharacters,
    rawFolders: emptyFolders,
    boardTokens,
    boardTokensRef
  });

  const canEdit = useMemo(
    () => (character ? canEditResource(character, { uid: user?.uid, isGM }) : false),
    [character, user?.uid, isGM]
  );

  const canEditCharacter = useCallback(
    (target) => canEditResource(target, { uid: user?.uid, isGM }),
    [user?.uid, isGM]
  );

  return useMemo(
    () => ({
      character,
      allCharacters: rawCharacters,
      loaded,
      canEdit,
      canEditCharacter,
      ...actions
    }),
    [character, rawCharacters, loaded, canEdit, canEditCharacter, actions]
  );
}
