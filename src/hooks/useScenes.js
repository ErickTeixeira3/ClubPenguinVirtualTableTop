import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";
import { DEFAULT_FOG_DEFAULTS, DEFAULT_GRID_CONFIG } from "../domain/defaults.js";
import { isReleasedToPlayers } from "../domain/permissions.js";
import { notifyError } from "../services/notificationService.js";
import {
  activateScene,
  createScene as createSceneInService,
  softDeleteScene,
  subscribeScenes,
  updateScene as updateSceneInService
} from "../services/sceneService.js";

const EMPTY_SCENES = Object.freeze([]);

export function useScenes({ characters = [] } = {}) {
  const { user } = useAuth();
  const {
    campaignId,
    campaign,
    isRealGM,
    isGM,
    setActiveScene
  } = useCampaign();

  const [rawScenes, setRawScenes] = useState([]);
  const [loadedKey, setLoadedKey] = useState(null);
  const [scenesError, setScenesError] = useState("");

  const listenerUid = user?.uid || null;
  const campaignReady = Boolean(campaign);
  const currentKey =
    listenerUid && campaignId && campaignReady
      ? `${campaignId}:${isRealGM ? "gm" : `p:${listenerUid}`}`
      : null;

  useEffect(() => {
    if (!currentKey) return undefined;

    return subscribeScenes({
      campaignId,
      isRealGM,
      uid: listenerUid,
      onData: (list) => {
        setScenesError("");
        setRawScenes(list);
        setLoadedKey(currentKey);
      },
      onError: (err) => {
        const msg = err?.message || "Erro ao carregar mapas.";
        setScenesError(msg);
        notifyError(err, msg);
      }
    });
  }, [currentKey, listenerUid, campaignId, isRealGM]);

  const loaded = Boolean(currentKey && loadedKey === currentKey);
  const allScenes = loaded ? rawScenes : EMPTY_SCENES;

  const currentUid = user?.uid;
  const scenes = useMemo(() => {
    if (isGM) return allScenes;
    const viewerUid = isRealGM ? null : currentUid;
    return allScenes.filter((s) => isReleasedToPlayers(s, viewerUid));
  }, [allScenes, isGM, isRealGM, currentUid]);

  const activeSceneId = campaign?.activeSceneId || null;

  const activeScene = useMemo(() => {
    if (!activeSceneId) return null;
    return scenes.find((s) => s.id === activeSceneId) || null;
  }, [scenes, activeSceneId]);

  const campaignGmId = campaign?.gmId || null;
  const campaignActiveSceneId = campaign?.activeSceneId || null;

  const createScene = useCallback(
    async ({
      name,
      file = null,
      compressed = null,
      externalUrl = "",
      widthPx = 1920,
      heightPx = 1080,
      isPublic = true,
      visibleTo = null,
      grid = DEFAULT_GRID_CONFIG,
      fogDefaults = DEFAULT_FOG_DEFAULTS,
      ambientAudio = null
    }) => {
      if (!isRealGM || !user) return null;
      try {
        return await createSceneInService({
          campaignId,
          gmId: campaignGmId || user.uid,
          user,
          isGM: isRealGM,
          name,
          file,
          compressed,
          externalUrl,
          widthPx,
          heightPx,
          isPublic,
          visibleTo,
          grid,
          fogDefaults,
          ambientAudio
        });
      } catch (err) {
        notifyError(err, "Erro ao criar mapa.");
        throw err;
      }
    },
    [isRealGM, user, campaignId, campaignGmId]
  );

  const updateScene = useCallback(
    async (sceneId, updates = {}, newImageFile = null) => {
      if (!isRealGM || !user || !sceneId) return null;
      const existing = rawScenes.find((s) => s.id === sceneId) || null;
      try {
        return await updateSceneInService({
          campaignId,
          gmId: campaignGmId || user.uid,
          user,
          isGM: isRealGM,
          sceneId,
          existingScene: existing,
          updates,
          newImageFile
        });
      } catch (err) {
        notifyError(err, "Erro ao atualizar mapa.");
        throw err;
      }
    },
    [isRealGM, user, rawScenes, campaignId, campaignGmId]
  );

  const deleteScene = useCallback(
    async (sceneId) => {
      if (!isRealGM || !user || !sceneId) return;
      try {
        await softDeleteScene({
          campaignId,
          activeSceneId: campaignActiveSceneId,
          sceneId,
          user,
          isGM: isRealGM,
          setActiveScene
        });
      } catch (err) {
        notifyError(err, "Erro ao excluir mapa.");
        throw err;
      }
    },
    [isRealGM, user, campaignId, campaignActiveSceneId, setActiveScene]
  );

  const activateSceneForTable = useCallback(
    async (sceneId) => {
      if (!isRealGM || !user) return;
      const target = sceneId
        ? rawScenes.find((s) => s.id === sceneId) || null
        : null;
      try {
        await activateScene({
          campaignId,
          gmId: campaignGmId || user.uid,
          sceneId: sceneId || null,
          scene: target,
          characters,
          user,
          isGM: isRealGM,
          setActiveScene
        });
      } catch (err) {
        notifyError(err, "Erro ao ativar cena.");
        throw err;
      }
    },
    [isRealGM, user, rawScenes, campaignId, campaignGmId, characters, setActiveScene]
  );

  return {
    scenes,
    allScenes,
    activeScene,
    loaded,
    scenesError,
    createScene,
    updateScene,
    deleteScene,
    activateSceneForTable
  };
}
