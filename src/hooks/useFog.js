import { useCallback, useEffect, useState } from "react";
import { isPointRevealed } from "../engines/fog/index.js";
import {
  addFogArea as addFogAreaService,
  resetFogCoverAll as resetFogCoverAllService,
  setFogEnabled as setFogEnabledService,
  subscribeFog
} from "../services/fogService.js";
import { notifyError } from "../services/notificationService.js";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";

const EMPTY_FOG = Object.freeze({
  enabled: false,
  areas: {},
  updatedAt: null
});

const DEFAULT_ENABLED_FOG = Object.freeze({
  enabled: true,
  areas: {},
  updatedAt: null
});

export function useFog(sceneId, fogDefaultEnabled = false) {
  const { user } = useAuth();
  const { campaignId, campaign, isGM } = useCampaign();
  const [fog, setFog] = useState(EMPTY_FOG);
  const [loadedSceneKey, setLoadedSceneKey] = useState(null);

  const active = Boolean(user?.uid && campaignId && sceneId && campaign);
  const currentSceneKey = active ? `${campaignId}:${sceneId}` : null;
  const normalizedDefaultEnabled = Boolean(fogDefaultEnabled);

  useEffect(() => {
    if (!currentSceneKey) return undefined;
    return subscribeFog({
      campaignId,
      sceneId,
      fogDefaults: { enabled: normalizedDefaultEnabled },
      onData: (data) => {
        setFog(data);
        setLoadedSceneKey(currentSceneKey);
      },
      onError: notifyError
    });
  }, [currentSceneKey, campaignId, sceneId, normalizedDefaultEnabled]);

  const loaded = Boolean(currentSceneKey && loadedSceneKey === currentSceneKey);
  const loading = Boolean(currentSceneKey && !loaded);
  const fallbackFog = normalizedDefaultEnabled ? DEFAULT_ENABLED_FOG : EMPTY_FOG;
  const currentFog = loaded ? fog : fallbackFog;

  const toggleFogEnabled = useCallback(
    async (enabled) => {
      try {
        await setFogEnabledService({
          campaignId,
          sceneId,
          enabled,
          isGM
        });
      } catch (err) {
        notifyError(err);
      }
    },
    [campaignId, sceneId, isGM]
  );

  const addFogArea = useCallback(
    async (rect, op = "reveal") => {
      try {
        return await addFogAreaService({
          campaignId,
          sceneId,
          rect,
          op,
          isGM
        });
      } catch (err) {
        notifyError(err);
        return null;
      }
    },
    [campaignId, sceneId, isGM]
  );

  const resetFogCoverAll = useCallback(async () => {
    try {
      await resetFogCoverAllService({
        campaignId,
        sceneId,
        isGM
      });
    } catch (err) {
      notifyError(err);
    }
  }, [campaignId, sceneId, isGM]);

  const checkPointRevealed = useCallback(
    (px, py) => isPointRevealed(px, py, currentFog),
    [currentFog]
  );

  return {
    fog: currentFog,
    loaded,
    loading,
    loadedSceneKey: loaded ? loadedSceneKey : null,
    toggleFogEnabled,
    addFogArea,
    resetFogCoverAll,
    isPointRevealed: checkPointRevealed
  };
}
