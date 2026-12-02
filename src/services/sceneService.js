import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc
} from "firebase/firestore";
import { computeAudience } from "../domain/audience.js";
import {
  DEFAULT_CELL_SIZE_PX,
  ID_PREFIXES
} from "../domain/constants.js";
import {
  DEFAULT_FOG_DEFAULTS,
  DEFAULT_GRID_CONFIG
} from "../domain/defaults.js";
import { AppError, ERROR_CODES } from "../domain/errors.js";
import {
  buildSceneMapImage,
  fromSceneDoc,
  normalizeScene,
  toSceneDoc,
  validateScene
} from "../domain/models/scene.js";
import { isReleasedToPlayers } from "../domain/permissions.js";
import { sceneConverter } from "../infra/converters/firestoreConverters.js";
import { db, rtdb } from "../infra/firebase.js";
import {
  sceneDocPath,
  scenesCollectionPath
} from "../infra/firestorePaths.js";
import { createId } from "../infra/ids.js";
import {
  compressImageToWebP,
  formatBytes
} from "../infra/imageCompression.js";
import { initializeSceneFog, readSceneFog } from "./fogService.js";
import {
  grantMediaAudience,
  uploadCompressedMedia
} from "./mediaService.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";
import {
  readSceneTokensSnapshot,
  reconcileSceneFogPartition,
  reconcileScenePcProjections
} from "./tokenService.js";
import { subscribeVisibleCollection } from "./visibilityService.js";

function assertGmPermission(isGM, user, campaignId, actionMessage) {
  if (!isGM || !user?.uid || !campaignId) {
    throw new AppError(
      ERROR_CODES.PERMISSION_DENIED,
      actionMessage || "Apenas o Mestre pode gerenciar cenas."
    );
  }
}

function resolveSceneAudience({ isPublic, visibleTo, fallback = null }) {
  if (isPublic !== undefined) {
    return isPublic ? ["ALL"] : [];
  }
  if (Array.isArray(visibleTo)) {
    return visibleTo.includes("ALL")
      ? ["ALL"]
      : computeAudience({ visibleTo }).visibleTo;
  }
  if (Array.isArray(fallback) && fallback.length > 0) {
    return fallback;
  }
  return [];
}

function normalizeGridInput(rawGrid, baseGrid = DEFAULT_GRID_CONFIG) {
  const src = rawGrid && typeof rawGrid === "object" ? rawGrid : {};
  const merged = {
    ...baseGrid,
    ...src
  };
  return {
    enabled: Boolean(merged.enabled),
    snapToGrid: Boolean(merged.snapToGrid),
    cellSizePx:
      typeof merged.cellSizePx === "number"
        ? merged.cellSizePx
        : Number(merged.cellSizePx),
    offsetX: Number(merged.offsetX) || 0,
    offsetY: Number(merged.offsetY) || 0,
    color:
      typeof merged.color === "string" && merged.color.trim()
        ? merged.color.trim()
        : DEFAULT_GRID_CONFIG.color,
    opacity:
      merged.opacity === undefined || merged.opacity === null
        ? DEFAULT_GRID_CONFIG.opacity
        : Number(merged.opacity)
  };
}

export async function compressSceneImageFile(file) {
  if (!file) return null;
  const compressed = await compressImageToWebP(file, "scene");
  return {
    ...compressed,
    formattedSize: formatBytes(compressed.sizeBytes),
    formattedOriginalSize: formatBytes(compressed.originalSizeBytes)
  };
}

export function subscribeScenes({
  campaignId,
  isRealGM = false,
  uid = null,
  onData,
  onError,
  firestoreDb = db
}) {
  if (!campaignId || !uid) {
    onData?.([]);
    return () => {};
  }

  const colRef = collection(firestoreDb, scenesCollectionPath(campaignId)).withConverter(
    sceneConverter
  );
  return subscribeVisibleCollection({
    colRef,
    isRealGM,
    uid,
    onNext: (snapshot) => {
      const list = snapshot.docs
        .map((d) => ({
          id: d.id,
          ...d.data()
        }))
        .filter((scene) => !scene.isDeleted);
      list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      onData?.(list);
    },
    onError
  });
}

export async function createScene({
  campaignId,
  gmId = null,
  user,
  isGM = false,
  name,
  file = null,
  compressed = null,
  externalUrl = "",
  widthPx,
  heightPx,
  isPublic = true,
  visibleTo = null,
  grid = DEFAULT_GRID_CONFIG,
  fogDefaults = DEFAULT_FOG_DEFAULTS,
  ambientAudio = null,
  firestoreDb = db,
  realtimeDb = rtdb
}) {
  assertClientUpToDate();
  assertGmPermission(isGM, user, campaignId, "Apenas o Mestre pode criar cenas.");

  const resolvedGmId = gmId || user.uid;
  const canonicalVisibleTo = resolveSceneAudience({
    isPublic: visibleTo !== null ? undefined : isPublic,
    visibleTo,
    gmId: resolvedGmId
  });
  const normalizedGrid = normalizeGridInput(grid, DEFAULT_GRID_CONFIG);
  const cleanName = typeof name === "string" && name.trim() ? name.trim() : "Novo Mapa";
  const hasUploadInput = Boolean(compressed || file);

  const preliminary = normalizeScene(
    {
      campaignId,
      name: cleanName,
      visibleTo: canonicalVisibleTo,
      mapImage: buildSceneMapImage({
        externalUrl: hasUploadInput ? "" : externalUrl,
        widthPx,
        heightPx
      }),
      grid: normalizedGrid,
      fogDefaults: fogDefaults || DEFAULT_FOG_DEFAULTS,
      ambientAudio,
      isDeleted: false
    },
    { campaignId }
  );
  const preCheck = validateScene(preliminary);
  if (!preCheck.ok) {
    throw preCheck.errors[0];
  }

  let uploaded = null;
  if (hasUploadInput) {
    uploaded = await uploadCompressedMedia({
      file,
      compressed,
      category: "scene",
      campaignId,
      uploadedBy: user.uid,
      visibleTo: canonicalVisibleTo,
      ...(firestoreDb !== db ? { firestoreDb } : {})
    });
  }

  const finalMapImage = buildSceneMapImage({
    uploaded,
    externalUrl: uploaded ? undefined : externalUrl,
    widthPx,
    heightPx
  });

  const sceneId = createId(ID_PREFIXES.SCENE);
  const finalScene = normalizeScene(
    {
      ...preliminary,
      id: sceneId,
      mapImage: finalMapImage
    },
    { id: sceneId, campaignId }
  );
  const finalCheck = validateScene(finalScene);
  if (!finalCheck.ok) {
    throw finalCheck.errors[0];
  }

  if (ambientAudio?.mediaId) {
    await grantMediaAudience({
      campaignId,
      mediaId: ambientAudio.mediaId,
      visibleTo: canonicalVisibleTo,
      ...(firestoreDb !== db ? { firestoreDb } : {})
    });
  }

  const payload = toSceneDoc(finalScene);
  const sceneRef = doc(firestoreDb, sceneDocPath(campaignId, sceneId));
  await setDoc(sceneRef, {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  if (finalScene.fogDefaults?.enabled === true) {
    await initializeSceneFog({
      campaignId,
      sceneId,
      enabled: true,
      isGM,
      realtimeDb
    });
  }

  return sceneId;
}

export async function updateScene({
  campaignId,
  gmId = null,
  user,
  isGM = false,
  sceneId,
  existingScene = null,
  updates = {},
  newImageFile = null,
  compressed = null,
  firestoreDb = db
}) {
  assertClientUpToDate();
  assertGmPermission(isGM, user, campaignId, "Apenas o Mestre pode editar cenas.");
  if (!sceneId) return null;

  const resolvedGmId = gmId || user.uid;
  let existing = existingScene
    ? fromSceneDoc(existingScene, sceneId, { id: sceneId, campaignId, gmId: resolvedGmId })
    : null;

  if (!existing) {
    const ref = doc(firestoreDb, sceneDocPath(campaignId, sceneId)).withConverter(
      sceneConverter
    );
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return null;
    }
    existing = snap.data();
  }

  const {
    isPublic: nextIsPublic,
    visibleToPlayers: _legacyVisibleFlag,
    externalUrl: nextExternalUrl,
    clearImage: nextClearImage,
    ...cleanUpdates
  } = updates || {};

  const effectiveVisibleTo = resolveSceneAudience({
    isPublic: nextIsPublic,
    visibleTo: cleanUpdates.visibleTo,
    gmId: resolvedGmId,
    fallback: existing.visibleTo
  });

  const nextName =
    cleanUpdates.name !== undefined
      ? typeof cleanUpdates.name === "string"
        ? cleanUpdates.name.trim()
        : ""
      : existing.name;

  const nextGrid =
    cleanUpdates.grid !== undefined
      ? normalizeGridInput(cleanUpdates.grid, existing.grid)
      : existing.grid;

  const nextFogDefaults =
    cleanUpdates.fogDefaults !== undefined
      ? { ...existing.fogDefaults, ...cleanUpdates.fogDefaults }
      : existing.fogDefaults;

  const nextAmbientAudio =
    cleanUpdates.ambientAudio !== undefined
      ? cleanUpdates.ambientAudio
      : existing.ambientAudio;

  const hasUploadInput = Boolean(compressed || newImageFile);
  const preMapImage = buildSceneMapImage({
    externalUrl: hasUploadInput ? undefined : nextExternalUrl,
    clearImage: Boolean(nextClearImage),
    mapImage: cleanUpdates.mapImage,
    existingMapImage: existing.mapImage
  });

  const preliminary = normalizeScene(
    {
      ...existing,
      ...cleanUpdates,
      id: sceneId,
      campaignId,
      name: nextName,
      visibleTo: effectiveVisibleTo,
      mapImage: preMapImage,
      grid: nextGrid,
      fogDefaults: nextFogDefaults,
      ambientAudio: nextAmbientAudio
    },
    { id: sceneId, campaignId }
  );
  const preCheck = validateScene(preliminary);
  if (!preCheck.ok) {
    throw preCheck.errors[0];
  }

  let uploaded = null;
  if (hasUploadInput) {
    uploaded = await uploadCompressedMedia({
      file: newImageFile,
      compressed,
      category: "scene",
      campaignId,
      uploadedBy: user.uid,
      visibleTo: effectiveVisibleTo,
      ...(firestoreDb !== db ? { firestoreDb } : {})
    });
  }

  const finalMapImage = buildSceneMapImage({
    uploaded,
    externalUrl: uploaded ? undefined : nextExternalUrl,
    clearImage: Boolean(nextClearImage),
    mapImage: cleanUpdates.mapImage,
    existingMapImage: existing.mapImage
  });

  const finalScene = normalizeScene(
    {
      ...preliminary,
      mapImage: finalMapImage
    },
    { id: sceneId, campaignId }
  );
  const finalCheck = validateScene(finalScene);
  if (!finalCheck.ok) {
    throw finalCheck.errors[0];
  }

  const visibilityTouched =
    nextIsPublic !== undefined || Array.isArray(cleanUpdates.visibleTo);
  const nextMapMediaId = finalScene.mapImage?.image?.mediaId || null;
  const mapMediaChanged =
    Boolean(nextMapMediaId) &&
    nextMapMediaId !== (existing.mapImage?.image?.mediaId || null);

  if (nextMapMediaId && !uploaded && (visibilityTouched || mapMediaChanged)) {
    await grantMediaAudience({
      campaignId,
      mediaId: nextMapMediaId,
      visibleTo: effectiveVisibleTo,
      ...(firestoreDb !== db ? { firestoreDb } : {})
    });
  }

  const nextAudioMediaId = finalScene.ambientAudio?.mediaId || null;
  const audioMediaChanged =
    Boolean(nextAudioMediaId) &&
    nextAudioMediaId !== (existing.ambientAudio?.mediaId || null);

  if (nextAudioMediaId && (visibilityTouched || audioMediaChanged)) {
    await grantMediaAudience({
      campaignId,
      mediaId: nextAudioMediaId,
      visibleTo: effectiveVisibleTo,
      ...(firestoreDb !== db ? { firestoreDb } : {})
    });
  }

  const docPayload = toSceneDoc(finalScene);
  if (existing.createdAt == null) {
    delete docPayload.createdAt;
  }
  if (
    !visibilityTouched &&
    Array.isArray(existing.visibleTo) &&
    existing.visibleTo.length > 0
  ) {
    delete docPayload.visibleTo;
  }
  docPayload.updatedAt = serverTimestamp();

  const sceneRef = doc(firestoreDb, sceneDocPath(campaignId, sceneId));
  await updateDoc(sceneRef, docPayload);

  return finalScene;
}

export async function softDeleteScene({
  campaignId,
  activeSceneId = null,
  sceneId,
  user,
  isGM = false,
  setActiveScene,
  firestoreDb = db
}) {
  assertClientUpToDate();
  assertGmPermission(isGM, user, campaignId, "Apenas o Mestre pode excluir cenas.");
  if (!sceneId) return;

  if (activeSceneId === sceneId && typeof setActiveScene === "function") {
    await setActiveScene(null);
  }

  const sceneRef = doc(firestoreDb, sceneDocPath(campaignId, sceneId));
  await updateDoc(sceneRef, {
    isDeleted: true,
    deletedAt: serverTimestamp(),
    deletedBy: user.uid,
    updatedAt: serverTimestamp()
  });
}

export async function activateScene({
  campaignId,
  gmId = null,
  sceneId = null,
  scene = null,
  characters = [],
  user,
  isGM = false,
  setActiveScene,
  firestoreDb = db,
  realtimeDb = rtdb
}) {
  assertClientUpToDate();
  assertGmPermission(isGM, user, campaignId, "Apenas o Mestre pode ativar cenas.");

  if (!sceneId) {
    await setActiveScene?.(null);
    return { activated: false, sceneId: null };
  }

  const resolvedGmId = gmId || user.uid;
  let target = scene
    ? fromSceneDoc(scene, sceneId, { id: sceneId, campaignId, gmId: resolvedGmId })
    : null;

  if (!target) {
    const snap = await getDoc(
      doc(firestoreDb, sceneDocPath(campaignId, sceneId)).withConverter(sceneConverter)
    );
    target = snap.exists() ? snap.data() : null;
  }

  // 1. Liberar a cena para os jogadores antes de torná-la ativa na campanha
  if (target && !isReleasedToPlayers(target)) {
    const mapMediaId = target.mapImage?.image?.mediaId || null;
    if (mapMediaId) {
      await grantMediaAudience({
        campaignId,
        mediaId: mapMediaId,
        visibleTo: ["ALL"],
        ...(firestoreDb !== db ? { firestoreDb } : {})
      });
    }
    const audioMediaId = target.ambientAudio?.mediaId || null;
    if (audioMediaId) {
      await grantMediaAudience({
        campaignId,
        mediaId: audioMediaId,
        visibleTo: ["ALL"],
        ...(firestoreDb !== db ? { firestoreDb } : {})
      });
    }

    const sceneRef = doc(firestoreDb, sceneDocPath(campaignId, sceneId));
    await updateDoc(sceneRef, {
      visibleTo: ["ALL"],
      updatedAt: serverTimestamp()
    });
  }

  // 2. Reconciliar projeções PC e partição pela névoa daquela cena
  const [{ publicTokens, hiddenTokens }, fog] = await Promise.all([
    readSceneTokensSnapshot({
      campaignId,
      sceneId,
      isGM: true,
      realtimeDb
    }),
    readSceneFog({
      campaignId,
      sceneId,
      fogDefaults: target?.fogDefaults || null,
      realtimeDb
    })
  ]);

  await reconcileScenePcProjections({
    campaignId,
    sceneId,
    characters,
    publicTokens,
    hiddenTokens,
    user,
    isGM: true,
    realtimeDb,
    firestoreDb
  });

  await reconcileSceneFogPartition({
    campaignId,
    sceneId,
    publicTokens,
    hiddenTokens,
    fog,
    cellSizePx: Number(target?.grid?.cellSizePx) || DEFAULT_CELL_SIZE_PX,
    gmId: resolvedGmId,
    user,
    isGM: true,
    realtimeDb,
    firestoreDb
  });

  // 3. Só então definir activeSceneId
  await setActiveScene?.(sceneId);
  return { activated: true, sceneId };
}
