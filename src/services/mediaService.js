import {
  arrayUnion,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp
} from "firebase/firestore";
import { computeAudience } from "../domain/audience.js";
import { ID_PREFIXES } from "../domain/constants.js";
import {
  normalizeMedia,
  validateMedia,
  validateMediaAudienceExpansion
} from "../domain/models/media.js";
import { db, DEFAULT_CAMPAIGN_ID } from "../infra/firebase.js";
import { mediaDocPath } from "../infra/firestorePaths.js";
import { createId } from "../infra/ids.js";
import {
  compressDataUrlToWebP,
  compressImageToWebP,
  formatBytes,
  measureDataUrlBytes
} from "../infra/imageCompression.js";
import {
  getCachedMediaMetadataSync as getCachedMetadataFromStore,
  getCachedMediaSync as getCachedFromStore,
  resolveWithCache,
  setCachedMedia,
  setCachedMediaMetadata as setCachedMetadataInStore
} from "../infra/mediaCache.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";

const mediaMetadataCache = new Map();
const inFlightMetadata = new Map();
const grantedAudienceCache = new Map();

function resolveCampaignId(campaignId) {
  return campaignId === undefined || campaignId === null || campaignId === ""
    ? DEFAULT_CAMPAIGN_ID
    : campaignId;
}

function buildMetadataRecord(mediaId, raw = {}) {
  const byteLength = Number(raw.byteLength ?? 0) || 0;
  const formatter =
    typeof formatBytes === "function" ? formatBytes : (bytes) => `${bytes} B`;
  return {
    mediaId,
    byteLength,
    mimeType: typeof raw.mimeType === "string" && raw.mimeType.trim() ? raw.mimeType.trim() : null,
    widthPx: Number(raw.widthPx) || 0,
    heightPx: Number(raw.heightPx) || 0,
    formattedSize: byteLength > 0 ? formatter(byteLength) : ""
  };
}

function storeCachedMetadata(campaignId, mediaId, raw) {
  if (!mediaId) return null;
  const record = buildMetadataRecord(mediaId, raw);
  mediaMetadataCache.set(`${resolveCampaignId(campaignId)}:${mediaId}`, record);
  return record;
}

export function clearMediaMetadataCache() {
  mediaMetadataCache.clear();
  inFlightMetadata.clear();
}

export function clearMediaAudienceCache() {
  grantedAudienceCache.clear();
}

function recordGrantedAudience(campaignId, mediaId, entries = []) {
  if (!mediaId || !Array.isArray(entries) || entries.length === 0) return;
  const cacheKey = `${resolveCampaignId(campaignId)}:${mediaId}`;
  const cleanEntries = entries
    .filter((entry) => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (cleanEntries.length === 0) return;
  if (cleanEntries.includes("ALL")) {
    grantedAudienceCache.set(cacheKey, "ALL");
    return;
  }
  const existing = grantedAudienceCache.get(cacheKey);
  if (existing === "ALL") return;
  const nextSet = existing instanceof Set ? existing : new Set();
  for (const entry of cleanEntries) {
    nextSet.add(entry);
  }
  grantedAudienceCache.set(cacheKey, nextSet);
}

function hasGrantedAudience(campaignId, mediaId, requested = []) {
  const cacheKey = `${resolveCampaignId(campaignId)}:${mediaId}`;
  const existing = grantedAudienceCache.get(cacheKey);
  if (!existing) return false;
  if (existing === "ALL") return true;
  if (!(existing instanceof Set)) return false;
  return requested.every((entry) => existing.has(entry));
}

function getCachedAudienceSnapshot(campaignId, mediaId) {
  const cacheKey = `${resolveCampaignId(campaignId)}:${mediaId}`;
  const existing = grantedAudienceCache.get(cacheKey);
  if (existing === "ALL") return ["ALL"];
  if (existing instanceof Set) return Array.from(existing);
  return [];
}

export function getCachedMediaMetadataSync(mediaId, campaignId = DEFAULT_CAMPAIGN_ID) {
  if (!mediaId) return null;
  const targetCampaignId = resolveCampaignId(campaignId);
  const cacheKey = `${targetCampaignId}:${mediaId}`;
  const mem = mediaMetadataCache.get(cacheKey);
  if (mem) return mem;
  const storeMeta = getCachedMetadataFromStore?.(targetCampaignId, mediaId) || null;
  if (storeMeta) {
    mediaMetadataCache.set(cacheKey, storeMeta);
  }
  return storeMeta;
}

export { DEFAULT_CAMPAIGN_ID, formatBytes };

export function getCachedMediaSync(campaignId, mediaId) {
  if (!campaignId || !mediaId) return null;
  return getCachedFromStore(resolveCampaignId(campaignId), mediaId);
}

export async function uploadCompressedMedia({
  file,
  compressed = null,
  category = "scene",
  campaignId = DEFAULT_CAMPAIGN_ID,
  uploadedBy = "system",
  visibleTo = null,
  firestoreDb = db
}) {
  assertClientUpToDate();
  const targetCampaignId = resolveCampaignId(campaignId);
  const result = await compressImageToWebP(compressed || file, category);
  const mediaId = createId(ID_PREFIXES.MEDIA);
  const byteLength = Math.max(
    1,
    Math.round(result.sizeBytes ?? measureDataUrlBytes(result.dataUrl))
  );
  const audience = computeAudience({
    uploadedBy,
    visibleTo
  });

  const mediaEntity = normalizeMedia(
    {
      id: mediaId,
      campaignId: targetCampaignId,
      category,
      mimeType: result.mimeType,
      widthPx: result.widthPx,
      heightPx: result.heightPx,
      byteLength,
      dataUrl: result.dataUrl,
      uploadedBy,
      visibleTo: audience.visibleTo,
      createdAt: null
    },
    { id: mediaId, campaignId: targetCampaignId }
  );
  const mediaCheck = validateMedia(mediaEntity);
  if (!mediaCheck.ok) {
    throw mediaCheck.errors[0];
  }

  const mediaRef = doc(firestoreDb, mediaDocPath(targetCampaignId, mediaId));
  await setDoc(mediaRef, {
    id: mediaId,
    campaignId: targetCampaignId,
    category,
    mimeType: result.mimeType,
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    byteLength,
    dataUrl: result.dataUrl,
    uploadedBy,
    visibleTo: audience.visibleTo,
    createdAt: serverTimestamp()
  });

  const metadata = storeCachedMetadata(targetCampaignId, mediaId, {
    byteLength,
    mimeType: result.mimeType,
    widthPx: result.widthPx,
    heightPx: result.heightPx
  });
  await setCachedMedia(targetCampaignId, mediaId, result.dataUrl, metadata);
  recordGrantedAudience(targetCampaignId, mediaId, audience.visibleTo);

  return {
    mediaId,
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    byteLength,
    originalSizeBytes: result.originalSizeBytes,
    mimeType: result.mimeType,
    dataUrl: result.dataUrl,
    visibleTo: audience.visibleTo
  };
}

export async function uploadDataUrlMedia({
  dataUrl,
  category = "avatar",
  campaignId = DEFAULT_CAMPAIGN_ID,
  uploadedBy = "system",
  widthPx = 256,
  heightPx = 256,
  mimeType: _mimeType = "image/webp",
  visibleTo = null,
  firestoreDb = db
}) {
  assertClientUpToDate();
  if (!dataUrl || typeof dataUrl !== "string") return null;

  const targetCampaignId = resolveCampaignId(campaignId);
  const compressed = await compressDataUrlToWebP(dataUrl, category, {
    fallbackWidthPx: widthPx,
    fallbackHeightPx: heightPx
  });
  const mediaId = createId(ID_PREFIXES.MEDIA);
  const byteLength = Math.max(
    1,
    Math.round(compressed.sizeBytes ?? measureDataUrlBytes(compressed.dataUrl))
  );
  const audience = computeAudience({
    uploadedBy,
    visibleTo
  });

  const mediaEntity = normalizeMedia(
    {
      id: mediaId,
      campaignId: targetCampaignId,
      category,
      mimeType: compressed.mimeType,
      widthPx: compressed.widthPx,
      heightPx: compressed.heightPx,
      byteLength,
      dataUrl: compressed.dataUrl,
      uploadedBy,
      visibleTo: audience.visibleTo,
      createdAt: null
    },
    { id: mediaId, campaignId: targetCampaignId }
  );
  const mediaCheck = validateMedia(mediaEntity);
  if (!mediaCheck.ok) {
    throw mediaCheck.errors[0];
  }

  const mediaRef = doc(firestoreDb, mediaDocPath(targetCampaignId, mediaId));
  await setDoc(mediaRef, {
    id: mediaId,
    campaignId: targetCampaignId,
    category,
    mimeType: compressed.mimeType,
    widthPx: compressed.widthPx,
    heightPx: compressed.heightPx,
    byteLength,
    dataUrl: compressed.dataUrl,
    uploadedBy,
    visibleTo: audience.visibleTo,
    createdAt: serverTimestamp()
  });

  const metadata = storeCachedMetadata(targetCampaignId, mediaId, {
    byteLength,
    mimeType: compressed.mimeType,
    widthPx: compressed.widthPx,
    heightPx: compressed.heightPx
  });
  await setCachedMedia(targetCampaignId, mediaId, compressed.dataUrl, metadata);
  recordGrantedAudience(targetCampaignId, mediaId, audience.visibleTo);

  return {
    mediaId,
    widthPx: compressed.widthPx,
    heightPx: compressed.heightPx,
    byteLength,
    mimeType: compressed.mimeType,
    dataUrl: compressed.dataUrl,
    visibleTo: audience.visibleTo
  };
}

/**
 * Expande de forma estritamente monotônica a audiência `visibleTo` de uma mídia existente
 * via `arrayUnion` sem leitura prévia (CUS-1), evitando baixar `dataUrl` de até 800 KB.
 */
export async function grantMediaAudience({
  campaignId = DEFAULT_CAMPAIGN_ID,
  mediaId,
  visibleTo = [],
  firestoreDb = db
}) {
  assertClientUpToDate();
  const cleanId = typeof mediaId === "string" ? mediaId.trim() : "";
  if (!cleanId) return null;

  const requested = Array.isArray(visibleTo)
    ? Array.from(
        new Set(
          visibleTo
            .filter((entry) => typeof entry === "string")
            .map((entry) => entry.trim())
            .filter(Boolean)
        )
      )
    : [];
  if (requested.length === 0) return null;

  const targetCampaignId = resolveCampaignId(campaignId);
  if (hasGrantedAudience(targetCampaignId, cleanId, requested)) {
    return {
      mediaId: cleanId,
      visibleTo: getCachedAudienceSnapshot(targetCampaignId, cleanId),
      updated: false
    };
  }

  const cachedEntry = grantedAudienceCache.get(`${targetCampaignId}:${cleanId}`);
  const toAdd =
    cachedEntry instanceof Set && !requested.includes("ALL")
      ? requested.filter((entry) => !cachedEntry.has(entry))
      : requested;

  if (toAdd.length === 0) {
    return {
      mediaId: cleanId,
      visibleTo: getCachedAudienceSnapshot(targetCampaignId, cleanId),
      updated: false
    };
  }

  const previousAudience = getCachedAudienceSnapshot(targetCampaignId, cleanId);
  const expansionCheck = validateMediaAudienceExpansion(
    previousAudience,
    Array.from(new Set([...previousAudience, ...toAdd]))
  );
  if (!expansionCheck.ok) {
    throw expansionCheck.errors[0];
  }

  const mediaRef = doc(firestoreDb, mediaDocPath(targetCampaignId, cleanId));
  try {
    await updateDoc(mediaRef, { visibleTo: arrayUnion(...toAdd) });
  } catch (err) {
    if (err?.code === "not-found" || err?.code === "firestore/not-found") {
      return null;
    }
    throw err;
  }

  recordGrantedAudience(targetCampaignId, cleanId, toAdd);
  return {
    mediaId: cleanId,
    visibleTo: getCachedAudienceSnapshot(targetCampaignId, cleanId),
    updated: true
  };
}

export { grantMediaAudience as grantAudience };

export async function getMediaMetadata(
  mediaId,
  campaignId = DEFAULT_CAMPAIGN_ID,
  { firestoreDb = db } = {}
) {
  if (!mediaId) return null;
  const targetCampaignId = resolveCampaignId(campaignId);
  const cacheKey = `${targetCampaignId}:${mediaId}`;
  const cached = getCachedMediaMetadataSync(mediaId, targetCampaignId);
  if (cached) {
    return cached;
  }
  if (inFlightMetadata.has(cacheKey)) {
    return inFlightMetadata.get(cacheKey);
  }

  const promise = (async () => {
    const mediaRef = doc(firestoreDb, mediaDocPath(targetCampaignId, mediaId));
    const snapshot = await getDoc(mediaRef);
    if (!snapshot.exists()) {
      return null;
    }
    const data = snapshot.data() || {};
    recordGrantedAudience(targetCampaignId, mediaId, data.visibleTo);
    const record = storeCachedMetadata(targetCampaignId, mediaId, data);
    if (record && typeof setCachedMetadataInStore === "function") {
      await setCachedMetadataInStore(targetCampaignId, mediaId, record);
    }
    return record;
  })().finally(() => {
    inFlightMetadata.delete(cacheKey);
  });

  inFlightMetadata.set(cacheKey, promise);
  return promise;
}

export async function getMediaDataUrl(
  mediaId,
  campaignId = DEFAULT_CAMPAIGN_ID,
  { firestoreDb = db } = {}
) {
  if (!mediaId) return null;
  const targetCampaignId = resolveCampaignId(campaignId);

  return resolveWithCache(targetCampaignId, mediaId, async () => {
    const mediaRef = doc(firestoreDb, mediaDocPath(targetCampaignId, mediaId));
    const snapshot = await getDoc(mediaRef);
    if (!snapshot.exists()) {
      return null;
    }
    const data = snapshot.data() || {};
    recordGrantedAudience(targetCampaignId, mediaId, data.visibleTo);
    const metadata = storeCachedMetadata(targetCampaignId, mediaId, data);
    if (!data.dataUrl) {
      return null;
    }
    return {
      dataUrl: data.dataUrl,
      metadata
    };
  });
}
