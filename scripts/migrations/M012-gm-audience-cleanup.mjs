// Migração pontual M012 (SEG-1, SEG-7, INT-4, INT-7):
// Remove UIDs de Mestre gravados automaticamente em visibleTo/editableBy/controlledBy
// e saneia folderId incompatíveis antes da remoção do legado v1. Idempotente.
//
//   node scripts/migrations/M012-gm-audience-cleanup.mjs --target emulator
//   node scripts/migrations/M012-gm-audience-cleanup.mjs --target emulator --apply
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CHARACTER_TYPES,
  FOLDER_DOMAINS,
  NOTE_SCOPES,
  TOKEN_KINDS
} from "../../src/domain/constants.js";
import { validateItemFolderPlacement } from "../../src/engines/folders/index.js";
import { runMigrationCli } from "./lib/runner.mjs";

function cleanStringList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  for (const entry of list) {
    if (typeof entry === "string") {
      const clean = entry.trim();
      if (clean) seen.add(clean);
    }
  }
  return Array.from(seen);
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  return a.every((item, idx) => item === b[idx]);
}

function stripUid(list, uid) {
  const clean = cleanStringList(list);
  return uid ? clean.filter((item) => item !== uid) : clean;
}

export function planM012({ documents = {}, database = null } = {}) {
  const firestoreOps = [];
  const rtdbUpdates = {};
  const summary = {
    charactersCleaned: 0,
    foldersCleaned: 0,
    notesCleaned: 0,
    scenesCleaned: 0,
    compendiumCleaned: 0,
    invalidFolderRefsCleared: 0,
    rtdbControlledByCleaned: 0
  };

  const campaignGmMap = new Map();
  const foldersByCampaign = new Map();

  for (const [docPath, raw] of Object.entries(documents || {})) {
    const segments = docPath.split("/");
    if (segments.length === 2 && segments[0] === "campaigns" && raw?.gmId) {
      campaignGmMap.set(segments[1], String(raw.gmId).trim());
    } else if (segments.length === 4 && segments[0] === "campaigns" && segments[2] === "folders") {
      const campaignId = segments[1];
      if (!foldersByCampaign.has(campaignId)) foldersByCampaign.set(campaignId, new Map());
      foldersByCampaign.get(campaignId).set(segments[3], {
        id: segments[3],
        ...raw
      });
    }
  }

  for (const [docPath, raw] of Object.entries(documents || {})) {
    const segments = docPath.split("/");
    if (segments[0] !== "campaigns" || segments.length !== 4 || !raw) continue;
    const campaignId = segments[1];
    const subCol = segments[2];
    const docId = segments[3];
    const gmId = campaignGmMap.get(campaignId) || null;
    const folderMap = foldersByCampaign.get(campaignId) || new Map();

    if (subCol === "characters") {
      const patch = {};
      const currentVis = cleanStringList(raw.visibleTo);
      const currentEdit = cleanStringList(raw.editableBy);
      const shouldStripGm =
        Boolean(gmId) &&
        (raw.type === CHARACTER_TYPES.NPC || raw.ownerId !== gmId);

      if (shouldStripGm) {
        const nextVis = stripUid(currentVis, gmId);
        const nextEdit = stripUid(currentEdit, gmId);
        if (raw.type === CHARACTER_TYPES.PC && raw.ownerId) {
          if (!nextVis.includes(raw.ownerId)) nextVis.unshift(raw.ownerId);
          if (!nextEdit.includes(raw.ownerId)) nextEdit.unshift(raw.ownerId);
        }
        if (!arraysEqual(currentVis, nextVis)) patch.visibleTo = nextVis;
        if (!arraysEqual(currentEdit, nextEdit)) patch.editableBy = nextEdit;
      }

      if (raw.isDeleted !== true && raw.folderId) {
        const targetFolder = folderMap.get(raw.folderId) || null;
        const placement = targetFolder
          ? validateItemFolderPlacement({
              item: { id: docId, ...raw },
              targetFolder,
              domain: FOLDER_DOMAINS.CHARACTER
            })
          : { ok: false };
        if (!targetFolder || !placement.ok) {
          patch.folderId = null;
          summary.invalidFolderRefsCleared += 1;
        }
      }

      if (Object.keys(patch).length > 0) {
        firestoreOps.push({ kind: "update", path: docPath, data: patch });
        summary.charactersCleaned += 1;
      }
      continue;
    }

    if (subCol === "folders") {
      if (raw.scope === NOTE_SCOPES.GM) {
        const currentVis = cleanStringList(raw.visibleTo);
        const currentEdit = cleanStringList(raw.editableBy);
        if (currentVis.length > 0 || currentEdit.length > 0) {
          firestoreOps.push({
            kind: "update",
            path: docPath,
            data: { visibleTo: [], editableBy: [] }
          });
          summary.foldersCleaned += 1;
        }
      }
      continue;
    }

    if (subCol === "notes") {
      const patch = {};
      if (raw.scope === NOTE_SCOPES.GM) {
        const currentVis = cleanStringList(raw.visibleTo);
        const currentEdit = cleanStringList(raw.editableBy);
        if (currentVis.length > 0 || currentEdit.length > 0) {
          patch.visibleTo = [];
          patch.editableBy = [];
        }
      }
      if (raw.isDeleted !== true && raw.folderId) {
        const targetFolder = folderMap.get(raw.folderId) || null;
        const placement = targetFolder
          ? validateItemFolderPlacement({
              item: { id: docId, ...raw },
              targetFolder,
              domain: FOLDER_DOMAINS.JOURNAL
            })
          : { ok: false };
        if (!targetFolder || !placement.ok) {
          patch.folderId = null;
          summary.invalidFolderRefsCleared += 1;
        }
      }
      if (Object.keys(patch).length > 0) {
        firestoreOps.push({ kind: "update", path: docPath, data: patch });
        summary.notesCleaned += 1;
      }
      continue;
    }

    if (subCol === "scenes" && gmId) {
      const currentVis = cleanStringList(raw.visibleTo);
      if (currentVis.includes(gmId)) {
        firestoreOps.push({
          kind: "update",
          path: docPath,
          data: { visibleTo: stripUid(currentVis, gmId) }
        });
        summary.scenesCleaned += 1;
      }
      continue;
    }

    if (subCol === "compendium" && gmId) {
      const currentVis = cleanStringList(raw.visibleTo);
      if (currentVis.includes(gmId)) {
        firestoreOps.push({
          kind: "update",
          path: docPath,
          data: { visibleTo: stripUid(currentVis, gmId) }
        });
        summary.compendiumCleaned += 1;
      }
    }
  }

  const rtdbCampaigns = database?.vtt_realtime;
  if (rtdbCampaigns && typeof rtdbCampaigns === "object") {
    for (const [campaignId, campNode] of Object.entries(rtdbCampaigns)) {
      if (!campNode || typeof campNode !== "object") continue;
      const gmId = campNode.meta?.gmId || campaignGmMap.get(campaignId) || null;
      if (!gmId) continue;

      for (const bucket of ["tokens", "hiddenTokens"]) {
        const scenesNode = campNode[bucket] || {};
        for (const [sceneId, tokensMap] of Object.entries(scenesNode)) {
          if (!tokensMap || typeof tokensMap !== "object") continue;
          for (const [tokenId, rawTok] of Object.entries(tokensMap)) {
            if (!rawTok || typeof rawTok !== "object") continue;
            const shouldStripGm =
              rawTok.kind === TOKEN_KINDS.NPC ||
              (rawTok.kind === TOKEN_KINDS.PC && rawTok.ownerId !== gmId) ||
              (rawTok.kind === TOKEN_KINDS.FREE && rawTok.ownerId === gmId);
            if (shouldStripGm && rawTok.controlledBy?.[gmId] === true) {
              rtdbUpdates[
                `vtt_realtime/${campaignId}/${bucket}/${sceneId}/${tokenId}/controlledBy/${gmId}`
              ] = null;
              summary.rtdbControlledByCleaned += 1;
            }
          }
        }
      }
    }
  }

  return {
    id: "M012-gm-audience-cleanup",
    firestoreOps,
    rtdbUpdates,
    summary
  };
}

export const migration = {
  id: "M012-gm-audience-cleanup",
  plan: planM012
};

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runMigrationCli({ migration }).catch((err) => {
    console.error(err?.message || err);
    process.exitCode = 1;
  });
}
