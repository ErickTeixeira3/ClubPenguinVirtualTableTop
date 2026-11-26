import { Timestamp } from "firebase-admin/firestore";
import {
  DEFAULT_MAP_DIMENSIONS,
  MIN_GRID_CELL_SIZE_PX
} from "../../src/domain/constants.js";
import {
  DEFAULT_FOG_DEFAULTS,
  DEFAULT_GRID_CONFIG
} from "../../src/domain/defaults.js";
import {
  LEGACY_SCENE_KEYS,
  LEGACY_SCENE_MAP_IMAGE_KEYS,
  fromSceneDoc,
  normalizeScene,
  toSceneDoc,
  validateScene
} from "../../src/domain/models/scene.js";

function decodeSnapshotValue(value) {
  if (Array.isArray(value)) return value.map(decodeSnapshotValue);
  if (value && typeof value === "object") {
    if (value instanceof Timestamp || typeof value.toDate === "function") {
      return value;
    }
    if (value.__type === "timestamp") {
      return new Timestamp(value.seconds || 0, value.nanoseconds || 0);
    }
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, decodeSnapshotValue(v)])
    );
  }
  return value;
}

function stableEquals(a, b) {
  if (Object.is(a, b)) return true;
  if (a instanceof Timestamp && b instanceof Timestamp) {
    return a.seconds === b.seconds && a.nanoseconds === b.nanoseconds;
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, idx) => stableEquals(entry, b[idx]))
    );
  }
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key, idx) => key === keysB[idx] && stableEquals(a[key], b[key]));
}

function hasAnyLegacySceneKeys(rawDoc) {
  for (const key of ["id", ...LEGACY_SCENE_KEYS]) {
    if (Object.hasOwn(rawDoc, key)) {
      return true;
    }
  }
  const rawMapImage = rawDoc.mapImage;
  if (rawMapImage && typeof rawMapImage === "object" && !Array.isArray(rawMapImage)) {
    for (const key of LEGACY_SCENE_MAP_IMAGE_KEYS) {
      if (Object.hasOwn(rawMapImage, key)) {
        return true;
      }
    }
  }
  return false;
}

function repairGrid(rawGrid) {
  const g = rawGrid && typeof rawGrid === "object" ? rawGrid : {};
  const rawCell = typeof g.cellSizePx === "number" ? g.cellSizePx : Number(g.cellSizePx);
  let cellSizePx = DEFAULT_GRID_CONFIG.cellSizePx;
  if (Number.isFinite(rawCell) && rawCell > 0) {
    cellSizePx = Math.max(MIN_GRID_CELL_SIZE_PX, rawCell);
  }

  const rawOpacity = typeof g.opacity === "number" ? g.opacity : Number(g.opacity);
  const opacity =
    Number.isFinite(rawOpacity) && rawOpacity >= 0 && rawOpacity <= 1
      ? rawOpacity
      : DEFAULT_GRID_CONFIG.opacity;

  return {
    enabled: typeof g.enabled === "boolean" ? g.enabled : DEFAULT_GRID_CONFIG.enabled,
    snapToGrid:
      typeof g.snapToGrid === "boolean"
        ? g.snapToGrid
        : DEFAULT_GRID_CONFIG.snapToGrid,
    cellSizePx,
    offsetX:
      typeof g.offsetX === "number" && Number.isFinite(g.offsetX)
        ? g.offsetX
        : DEFAULT_GRID_CONFIG.offsetX,
    offsetY:
      typeof g.offsetY === "number" && Number.isFinite(g.offsetY)
        ? g.offsetY
        : DEFAULT_GRID_CONFIG.offsetY,
    color:
      typeof g.color === "string" && g.color.trim()
        ? g.color.trim()
        : DEFAULT_GRID_CONFIG.color,
    opacity
  };
}

function repairFogDefaults(rawFog) {
  const f = rawFog && typeof rawFog === "object" ? rawFog : {};
  return {
    enabled:
      typeof f.enabled === "boolean" ? f.enabled : DEFAULT_FOG_DEFAULTS.enabled,
    defaultOpaque:
      typeof f.defaultOpaque === "boolean"
        ? f.defaultOpaque
        : DEFAULT_FOG_DEFAULTS.defaultOpaque
  };
}

export default {
  id: "M010-scenes-v2",
  description:
    "Migra scenes para schema v2 (mapImage.image ImageRef, mimeType via media, fogDefaults, grid.cellSizePx >= mínimo, sem campos legados)",
  async plan({ firestore = null, documents = null } = {}) {
    const operations = [];
    let scenesScanned = 0;
    let scenesMigrated = 0;
    let mapImagesConverted = 0;
    let fogDefaultsConverted = 0;
    let gridCellsRepaired = 0;

    const gmByCampaign = new Map();
    const mediaMimeByCampaign = new Map();
    const sceneEntries = [];

    if (firestore) {
      const campaignsSnap = await firestore.collection("campaigns").get();
      for (const campDoc of campaignsSnap.docs) {
        const campaignId = campDoc.id;
        const campData = campDoc.data() || {};
        if (typeof campData.gmId === "string" && campData.gmId.trim()) {
          gmByCampaign.set(campaignId, campData.gmId.trim());
        }

        const mediaMap = new Map();
        const mediaSnap = await firestore
          .collection(`campaigns/${campaignId}/media`)
          .get();
        for (const mDoc of mediaSnap.docs) {
          const mData = mDoc.data() || {};
          if (typeof mData.mimeType === "string" && mData.mimeType.trim()) {
            mediaMap.set(mDoc.id, mData.mimeType.trim());
          }
        }
        mediaMimeByCampaign.set(campaignId, mediaMap);

        const scenesSnap = await firestore
          .collection(`campaigns/${campaignId}/scenes`)
          .get();
        for (const sDoc of scenesSnap.docs) {
          sceneEntries.push({
            campaignId,
            sceneId: sDoc.id,
            docPath: sDoc.ref.path,
            rawDoc: sDoc.data() || {}
          });
        }
      }
    } else if (documents && typeof documents === "object") {
      for (const [docPath, rawDoc] of Object.entries(documents)) {
        if (!rawDoc || typeof rawDoc !== "object") continue;

        const campMatch = /^campaigns\/([^/]+)$/.exec(docPath);
        if (campMatch) {
          const campaignId = campMatch[1];
          if (typeof rawDoc.gmId === "string" && rawDoc.gmId.trim()) {
            gmByCampaign.set(campaignId, rawDoc.gmId.trim());
          }
          continue;
        }

        const mediaMatch = /^campaigns\/([^/]+)\/media\/([^/]+)$/.exec(docPath);
        if (mediaMatch) {
          const [, campaignId, mediaId] = mediaMatch;
          if (!mediaMimeByCampaign.has(campaignId)) {
            mediaMimeByCampaign.set(campaignId, new Map());
          }
          if (typeof rawDoc.mimeType === "string" && rawDoc.mimeType.trim()) {
            mediaMimeByCampaign.get(campaignId).set(mediaId, rawDoc.mimeType.trim());
          }
          continue;
        }

        const sceneMatch = /^campaigns\/([^/]+)\/scenes\/([^/]+)$/.exec(docPath);
        if (sceneMatch) {
          const [, campaignId, sceneId] = sceneMatch;
          sceneEntries.push({
            campaignId,
            sceneId,
            docPath,
            rawDoc
          });
        }
      }
    }

    for (const { campaignId, sceneId, docPath, rawDoc } of sceneEntries) {
      scenesScanned += 1;
      const gmId = gmByCampaign.get(campaignId) || null;
      const mediaMimes = mediaMimeByCampaign.get(campaignId) || new Map();
      const decoded = decodeSnapshotValue(rawDoc);

      const parsed = fromSceneDoc(decoded, sceneId, {
        id: sceneId,
        campaignId,
        gmId
      });

      const visibleTo =
        Array.isArray(parsed.visibleTo) && parsed.visibleTo.length > 0
          ? parsed.visibleTo
          : gmId
            ? [gmId]
            : ["ALL"];

      const image = parsed.mapImage.image;
      const resolvedMimeType =
        image.mediaId !== null
          ? mediaMimes.get(image.mediaId) ?? parsed.mapImage.mimeType ?? null
          : null;

      const widthPx =
        typeof parsed.mapImage.widthPx === "number" &&
        Number.isFinite(parsed.mapImage.widthPx) &&
        parsed.mapImage.widthPx > 0
          ? parsed.mapImage.widthPx
          : DEFAULT_MAP_DIMENSIONS.widthPx;
      const heightPx =
        typeof parsed.mapImage.heightPx === "number" &&
        Number.isFinite(parsed.mapImage.heightPx) &&
        parsed.mapImage.heightPx > 0
          ? parsed.mapImage.heightPx
          : DEFAULT_MAP_DIMENSIONS.heightPx;

      const repairedGrid = repairGrid(decoded.grid);
      const repairedFogDefaults = repairFogDefaults(
        decoded.fogDefaults ?? decoded.fogOfWar
      );

      const repaired = normalizeScene(
        {
          ...parsed,
          id: sceneId,
          campaignId,
          visibleTo,
          mapImage: {
            image,
            mimeType: resolvedMimeType,
            widthPx,
            heightPx
          },
          grid: repairedGrid,
          fogDefaults: repairedFogDefaults,
          createdAt: decoded.createdAt ?? Timestamp.now(),
          updatedAt: decoded.updatedAt ?? decoded.createdAt ?? Timestamp.now()
        },
        { id: sceneId, campaignId }
      );

      const validation = validateScene(repaired);
      if (!validation.ok) {
        throw new Error(
          `Cena inválida após migração M010 (${docPath}): ${validation.errors.map((e) => e.message).join("; ")}`
        );
      }

      const targetDoc = toSceneDoc(repaired);
      const legacyPresent = hasAnyLegacySceneKeys(rawDoc);
      if (!legacyPresent && stableEquals(decoded, targetDoc)) {
        continue;
      }

      scenesMigrated += 1;
      if (
        !decoded.mapImage?.image ||
        Object.hasOwn(decoded.mapImage || {}, "mediaId") ||
        Object.hasOwn(decoded.mapImage || {}, "externalUrl") ||
        Object.hasOwn(decoded.mapImage || {}, "sizeBytes")
      ) {
        mapImagesConverted += 1;
      }
      if (Object.hasOwn(rawDoc, "fogOfWar")) {
        fogDefaultsConverted += 1;
      }
      if (
        typeof decoded.grid?.cellSizePx !== "number" ||
        !Number.isFinite(decoded.grid?.cellSizePx) ||
        decoded.grid.cellSizePx < MIN_GRID_CELL_SIZE_PX
      ) {
        gridCellsRepaired += 1;
      }

      operations.push({
        kind: "fs.set",
        path: docPath,
        data: targetDoc
      });
    }

    return {
      operations,
      summary: {
        scenesScanned,
        scenesMigrated,
        mapImagesConverted,
        fogDefaultsConverted,
        gridCellsRepaired
      }
    };
  }
};
