import {
  get as rtdbGet,
  onValue,
  ref,
  serverTimestamp as rtdbServerTimestamp,
  set as rtdbSet,
  update as rtdbUpdate
} from "firebase/database";
import { ID_PREFIXES, MIN_FOG_AREA_PX } from "../domain/constants.js";
import { AppError, ERROR_CODES } from "../domain/errors.js";
import {
  normalizeFog,
  normalizeFogArea,
  validateFog,
  validateFogArea
} from "../domain/models/index.js";
import { fogAreaMapper, fogMapper } from "../infra/converters/rtdbMappers.js";
import { rtdb } from "../infra/firebase.js";
import { createId } from "../infra/ids.js";
import { sceneFogPath } from "../infra/rtdbPaths.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";

function buildDefaultFog(fogDefaults = null) {
  return normalizeFog({
    enabled: Boolean(fogDefaults?.enabled),
    areas: {},
    updatedAt: null
  });
}

export function subscribeFog({
  campaignId,
  sceneId,
  fogDefaults = null,
  realtimeDb = rtdb,
  onData,
  onError
}) {
  if (!campaignId || !sceneId) {
    onData?.(buildDefaultFog(fogDefaults));
    return () => {};
  }

  return onValue(
    ref(realtimeDb, sceneFogPath(campaignId, sceneId)),
    (snap) => {
      if (!snap.exists()) {
        onData?.(buildDefaultFog(fogDefaults));
        return;
      }
      const parsed = fogMapper.fromRtdb(snap.val());
      onData?.(parsed || buildDefaultFog(fogDefaults));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function initializeSceneFog({
  campaignId,
  sceneId,
  enabled = false,
  isGM = false,
  realtimeDb = rtdb
}) {
  assertClientUpToDate();
  if (!isGM) {
    throw new AppError(
      ERROR_CODES.PERMISSION_DENIED,
      "Apenas o Mestre pode inicializar a névoa de guerra."
    );
  }
  if (!campaignId || !sceneId) return null;

  const normalized = buildDefaultFog({ enabled });
  const check = validateFog(normalized);
  if (!check.ok) {
    throw check.errors[0];
  }

  await rtdbSet(
    ref(realtimeDb, sceneFogPath(campaignId, sceneId)),
    fogMapper.toRtdb({
      ...normalized,
      updatedAt: rtdbServerTimestamp()
    })
  );
  return normalized;
}

export async function setFogEnabled({
  campaignId,
  sceneId,
  enabled,
  isGM = false,
  realtimeDb = rtdb
}) {
  assertClientUpToDate();
  if (!isGM) {
    throw new AppError(
      ERROR_CODES.PERMISSION_DENIED,
      "Apenas o Mestre pode alterar a névoa de guerra."
    );
  }
  if (!campaignId || !sceneId) return;

  await rtdbUpdate(ref(realtimeDb, sceneFogPath(campaignId, sceneId)), {
    enabled: Boolean(enabled),
    updatedAt: rtdbServerTimestamp()
  });
}

export async function addFogArea({
  campaignId,
  sceneId,
  rect,
  op = "reveal",
  isGM = false,
  realtimeDb = rtdb
}) {
  assertClientUpToDate();
  if (!isGM) {
    throw new AppError(
      ERROR_CODES.PERMISSION_DENIED,
      "Apenas o Mestre pode editar áreas da névoa de guerra."
    );
  }
  if (!campaignId || !sceneId || !rect) return null;

  const w = Math.round(Number(rect.w) || 0);
  const h = Math.round(Number(rect.h) || 0);
  if (w < MIN_FOG_AREA_PX || h < MIN_FOG_AREA_PX) {
    return null;
  }

  const areaId = createId(ID_PREFIXES.FOG_AREA);
  const normalized = normalizeFogArea(
    {
      id: areaId,
      op: op === "hide" ? "hide" : "reveal",
      x: Math.round(Number(rect.x) || 0),
      y: Math.round(Number(rect.y) || 0),
      w,
      h,
      createdAt: null
    },
    areaId
  );

  const check = validateFogArea(normalized, areaId);
  if (!check.ok) {
    throw check.errors[0];
  }

  const wireArea = fogAreaMapper.toRtdb({
    ...normalized,
    createdAt: rtdbServerTimestamp()
  });

  await rtdbUpdate(ref(realtimeDb, sceneFogPath(campaignId, sceneId)), {
    enabled: true,
    [`areas/${areaId}`]: wireArea,
    updatedAt: rtdbServerTimestamp()
  });

  return normalized;
}

export async function resetFogCoverAll({
  campaignId,
  sceneId,
  isGM = false,
  realtimeDb = rtdb
}) {
  assertClientUpToDate();
  if (!isGM) {
    throw new AppError(
      ERROR_CODES.PERMISSION_DENIED,
      "Apenas o Mestre pode recobrir o mapa inteiro."
    );
  }
  if (!campaignId || !sceneId) return;

  const normalized = normalizeFog({ enabled: true, areas: {}, updatedAt: null });
  const check = validateFog(normalized);
  if (!check.ok) {
    throw check.errors[0];
  }

  await rtdbSet(
    ref(realtimeDb, sceneFogPath(campaignId, sceneId)),
    fogMapper.toRtdb({
      ...normalized,
      updatedAt: rtdbServerTimestamp()
    })
  );
}

export async function readSceneFog({
  campaignId,
  sceneId,
  fogDefaults = null,
  realtimeDb = rtdb
}) {
  if (!campaignId || !sceneId) {
    return buildDefaultFog(fogDefaults);
  }
  const snap = await rtdbGet(ref(realtimeDb, sceneFogPath(campaignId, sceneId)));
  if (!snap.exists()) {
    return buildDefaultFog(fogDefaults);
  }
  return fogMapper.fromRtdb(snap.val()) || buildDefaultFog(fogDefaults);
}
