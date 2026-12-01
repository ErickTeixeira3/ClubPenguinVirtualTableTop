// Auditoria canônica v2 reutilizando diretamente os validadores de `src/domain/models/`.
// Uso:
//   node scripts/migrations/audit-v2.mjs --target emulator
//   node scripts/migrations/audit-v2.mjs --target production --confirm-production
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  CHARACTER_TYPES,
  FOLDER_DOMAINS,
  NOTE_SCOPES,
  TOKEN_KINDS
} from "../../src/domain/constants.js";
import {
  LEGACY_DRAWING_KEYS,
  LEGACY_FOG_KEYS,
  LEGACY_FOLDER_KEYS,
  LEGACY_NOTE_KEYS,
  LEGACY_PING_KEYS,
  LEGACY_SCENE_KEYS,
  LEGACY_TOKEN_KEYS,
  fromAppConfigDoc,
  fromCampaignDoc,
  fromCharacterDoc,
  fromChatStateDoc,
  fromCompendiumEntryDoc,
  fromDrawingDoc,
  fromFogDoc,
  fromFolderDoc,
  fromInviteDoc,
  fromMediaDoc,
  fromMemberDoc,
  fromMessageDoc,
  fromNoteDoc,
  fromPendingCostDoc,
  fromPingDoc,
  fromPlatformAdminDoc,
  fromPresenceDoc,
  fromSceneDoc,
  fromTokenDoc,
  fromTokenSecretDoc,
  fromTurnStateDoc,
  validateAppConfig,
  validateCampaign,
  validateCharacter,
  validateChatState,
  validateCompendiumEntry,
  validateDrawing,
  validateFog,
  validateFolder,
  validateInvite,
  validateMedia,
  validateMember,
  validateMessage,
  validateNote,
  validatePendingCost,
  validatePing,
  validatePlatformAdmin,
  validatePresence,
  validateScene,
  validateToken,
  validateTokenSecret,
  validateTurnState
} from "../../src/domain/models/index.js";
import { validateItemFolderPlacement } from "../../src/engines/folders/index.js";
import { TARGET_OPTIONS, connectAdmin, describeTarget, resolveTarget } from "../lib/target.mjs";
import { readTargetData } from "./lib/runner.mjs";

function recordValidation(violations, pathStr, codePrefix, res) {
  if (!res || res.ok) return;
  for (const err of res.errors || []) {
    violations.push({
      path: pathStr,
      code: err?.code || `${codePrefix}_INVALID`,
      field: err?.details?.field || null,
      message: err?.message || "Invalid entity"
    });
  }
}

function checkLegacyKeys(violations, pathStr, rawData, legacyKeys) {
  if (!rawData || typeof rawData !== "object") return;
  for (const key of legacyKeys) {
    if (Object.hasOwn(rawData, key)) {
      violations.push({
        path: pathStr,
        code: `LEGACY_FIELD_${key}`,
        field: key,
        message: `Campo legado "${key}" presente.`
      });
    }
  }
}

export function auditSnapshotData({ documents = {}, database = null } = {}) {
  const violations = [];
  let checkedDocuments = 0;
  let checkedRtdbNodes = 0;

  const campaignGmMap = new Map();
  const foldersByCampaign = new Map();
  const charactersByCampaign = new Map();
  const notesByCampaign = new Map();
  const scenesByCampaign = new Map();
  const compendiumByCampaign = new Map();

  const pushCampaignItem = (map, campaignId, entry) => {
    if (!map.has(campaignId)) map.set(campaignId, []);
    map.get(campaignId).push(entry);
  };

  for (const [docPath, raw] of Object.entries(documents || {})) {
    checkedDocuments += 1;
    const segments = docPath.split("/");

    if (segments.length === 2 && segments[0] === "platformAdmins") {
      const entity = fromPlatformAdminDoc(raw, segments[1]);
      recordValidation(violations, docPath, "PLATFORM_ADMIN", validatePlatformAdmin(entity));
      continue;
    }

    if (docPath === "appConfig/runtime") {
      const entity = fromAppConfigDoc(raw, "runtime");
      recordValidation(violations, docPath, "APP_CONFIG", validateAppConfig(entity));
      continue;
    }

    if (segments.length === 2 && segments[0] === "campaigns") {
      const campaignId = segments[1];
      const entity = fromCampaignDoc(raw, campaignId);
      recordValidation(violations, docPath, "CAMPAIGN", validateCampaign(entity));
      if (entity.gmId) {
        campaignGmMap.set(campaignId, entity.gmId);
      }
      continue;
    }

    if (segments[0] !== "campaigns" || segments.length < 4) {
      continue;
    }

    const campaignId = segments[1];
    const subCol = segments[2];
    const docId = segments[3];

    if (segments.length === 6 && subCol === "media" && segments[4] === "chunks") {
      violations.push({
        path: docPath,
        code: "LEGACY_MEDIA_CHUNKS",
        field: "chunks",
        message: "Subcoleção legada media/*/chunks proibida no v2."
      });
      continue;
    }

    if (segments.length !== 4) continue;

    switch (subCol) {
      case "members": {
        const entity = fromMemberDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "MEMBER", validateMember(entity));
        break;
      }
      case "invites": {
        const entity = fromInviteDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "INVITE", validateInvite(entity));
        break;
      }
      case "characters": {
        checkLegacyKeys(violations, docPath, raw, ["isFolder", "scope", "visibleToPlayers"]);
        const entity = fromCharacterDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "CHARACTER", validateCharacter(entity));
        pushCampaignItem(charactersByCampaign, campaignId, { path: docPath, entity });
        break;
      }
      case "folders": {
        checkLegacyKeys(violations, docPath, raw, LEGACY_FOLDER_KEYS);
        const entity = fromFolderDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "FOLDER", validateFolder(entity));
        if (
          entity.scope === NOTE_SCOPES.GM &&
          ((entity.visibleTo?.length || 0) > 0 || (entity.editableBy?.length || 0) > 0)
        ) {
          violations.push({
            path: docPath,
            code: "GM_SCOPE_AUDIENCE_LEAK",
            field: "visibleTo",
            message: "Pasta scope='gm' deve ter visibleTo e editableBy vazios."
          });
        }
        if (!foldersByCampaign.has(campaignId)) foldersByCampaign.set(campaignId, new Map());
        foldersByCampaign.get(campaignId).set(entity.id, entity);
        break;
      }
      case "notes": {
        checkLegacyKeys(violations, docPath, raw, LEGACY_NOTE_KEYS);
        const entity = fromNoteDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "NOTE", validateNote(entity));
        if (
          entity.scope === NOTE_SCOPES.GM &&
          ((entity.visibleTo?.length || 0) > 0 || (entity.editableBy?.length || 0) > 0)
        ) {
          violations.push({
            path: docPath,
            code: "GM_SCOPE_AUDIENCE_LEAK",
            field: "visibleTo",
            message: "Nota scope='gm' deve ter visibleTo e editableBy vazios."
          });
        }
        pushCampaignItem(notesByCampaign, campaignId, { path: docPath, entity });
        break;
      }
      case "scenes": {
        checkLegacyKeys(violations, docPath, raw, LEGACY_SCENE_KEYS);
        const entity = fromSceneDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "SCENE", validateScene(entity));
        pushCampaignItem(scenesByCampaign, campaignId, { path: docPath, entity });
        break;
      }
      case "compendium": {
        checkLegacyKeys(violations, docPath, raw, ["visibleToPlayers"]);
        const entity = fromCompendiumEntryDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "COMPENDIUM", validateCompendiumEntry(entity));
        pushCampaignItem(compendiumByCampaign, campaignId, { path: docPath, entity });
        break;
      }
      case "messages": {
        const entity = fromMessageDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "MESSAGE", validateMessage(entity));
        break;
      }
      case "media": {
        const entity = fromMediaDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "MEDIA", validateMedia(entity));
        break;
      }
      case "pendingCosts": {
        const entity = fromPendingCostDoc(raw, docId, { campaignId });
        recordValidation(violations, docPath, "PENDING_COST", validatePendingCost(entity));
        break;
      }
      case "state": {
        if (docId === "turn") {
          const entity = fromTurnStateDoc(raw, docId);
          recordValidation(violations, docPath, "TURN_STATE", validateTurnState(entity));
        } else if (docId === "chat") {
          const entity = fromChatStateDoc(raw, docId);
          recordValidation(violations, docPath, "CHAT_STATE", validateChatState(entity));
        }
        break;
      }
      default:
        break;
    }
  }

  for (const [campaignId, gmId] of campaignGmMap.entries()) {
    const folderMap = foldersByCampaign.get(campaignId) || new Map();

    for (const { path: docPath, entity } of charactersByCampaign.get(campaignId) || []) {
      const checkGmAudience =
        entity.type === CHARACTER_TYPES.NPC || entity.ownerId !== gmId;
      if (
        checkGmAudience &&
        (entity.visibleTo.includes(gmId) || entity.editableBy.includes(gmId))
      ) {
        violations.push({
          path: docPath,
          code: "GM_AUDIENCE_RESIDUAL",
          field: "visibleTo",
          message: "gmId não deve ser gravado em visibleTo/editableBy."
        });
      }
      if (!entity.isDeleted && entity.folderId) {
        const targetFolder = folderMap.get(entity.folderId) || null;
        const placement = targetFolder
          ? validateItemFolderPlacement({
              item: entity,
              targetFolder,
              domain: FOLDER_DOMAINS.CHARACTER
            })
          : { ok: false };
        if (!targetFolder || !placement.ok) {
          violations.push({
            path: docPath,
            code: "INVALID_FOLDER_REFERENCE",
            field: "folderId",
            message: "folderId de ficha aponta para pasta ausente, excluída ou incompatível."
          });
        }
      }
    }

    for (const { path: docPath, entity } of notesByCampaign.get(campaignId) || []) {
      if (!entity.isDeleted && entity.folderId) {
        const targetFolder = folderMap.get(entity.folderId) || null;
        const placement = targetFolder
          ? validateItemFolderPlacement({
              item: entity,
              targetFolder,
              domain: FOLDER_DOMAINS.JOURNAL
            })
          : { ok: false };
        if (!targetFolder || !placement.ok) {
          violations.push({
            path: docPath,
            code: "INVALID_FOLDER_REFERENCE",
            field: "folderId",
            message: "folderId de nota aponta para pasta ausente, excluída ou incompatível."
          });
        }
      }
    }

    for (const { path: docPath, entity } of scenesByCampaign.get(campaignId) || []) {
      if (entity.visibleTo.includes(gmId)) {
        violations.push({
          path: docPath,
          code: "GM_AUDIENCE_RESIDUAL",
          field: "visibleTo",
          message: "gmId não deve ser gravado em scenes.visibleTo."
        });
      }
    }

    for (const { path: docPath, entity } of compendiumByCampaign.get(campaignId) || []) {
      if (entity.visibleTo.includes(gmId)) {
        violations.push({
          path: docPath,
          code: "GM_AUDIENCE_RESIDUAL",
          field: "visibleTo",
          message: "gmId não deve ser gravado em compendium.visibleTo."
        });
      }
    }
  }

  const rtdbCampaigns = database?.vtt_realtime;
  if (rtdbCampaigns && typeof rtdbCampaigns === "object") {
    for (const [campaignId, campNode] of Object.entries(rtdbCampaigns)) {
      if (!campNode || typeof campNode !== "object") continue;
      const gmId = campNode.meta?.gmId || campaignGmMap.get(campaignId) || null;

      for (const bucket of ["tokens", "hiddenTokens"]) {
        const scenesNode = campNode[bucket] || {};
        for (const [sceneId, tokensMap] of Object.entries(scenesNode)) {
          if (!tokensMap || typeof tokensMap !== "object") continue;
          for (const [tokenId, rawTok] of Object.entries(tokensMap)) {
            checkedRtdbNodes += 1;
            const nodePath = `vtt_realtime/${campaignId}/${bucket}/${sceneId}/${tokenId}`;
            checkLegacyKeys(violations, nodePath, rawTok, LEGACY_TOKEN_KEYS);
            const entity = fromTokenDoc(rawTok, tokenId);
            recordValidation(violations, nodePath, "TOKEN", validateToken(entity));
            const shouldNotHaveGmControl =
              entity.kind === TOKEN_KINDS.NPC ||
              (entity.kind === TOKEN_KINDS.PC && entity.ownerId !== gmId) ||
              (entity.kind === TOKEN_KINDS.FREE && entity.ownerId === gmId);
            if (gmId && shouldNotHaveGmControl && entity.controlledBy?.[gmId] === true) {
              violations.push({
                path: nodePath,
                code: "GM_CONTROLLED_BY_RESIDUAL",
                field: "controlledBy",
                message: "gmId não deve ser gravado em token.controlledBy."
              });
            }
          }
        }
      }

      for (const [sceneId, secretsMap] of Object.entries(campNode.tokenSecrets || {})) {
        if (!secretsMap || typeof secretsMap !== "object") continue;
        for (const [tokenId, rawSec] of Object.entries(secretsMap)) {
          checkedRtdbNodes += 1;
          const nodePath = `vtt_realtime/${campaignId}/tokenSecrets/${sceneId}/${tokenId}`;
          const entity = fromTokenSecretDoc(rawSec);
          recordValidation(violations, nodePath, "TOKEN_SECRET", validateTokenSecret(entity));
        }
      }

      for (const [sceneId, rawFog] of Object.entries(campNode.fog || {})) {
        checkedRtdbNodes += 1;
        const nodePath = `vtt_realtime/${campaignId}/fog/${sceneId}`;
        checkLegacyKeys(violations, nodePath, rawFog, LEGACY_FOG_KEYS);
        const entity = fromFogDoc(rawFog);
        recordValidation(violations, nodePath, "FOG", validateFog(entity));
      }

      for (const [sceneId, drawingsMap] of Object.entries(campNode.drawings || {})) {
        if (!drawingsMap || typeof drawingsMap !== "object") continue;
        for (const [drawingId, rawDraw] of Object.entries(drawingsMap)) {
          checkedRtdbNodes += 1;
          const nodePath = `vtt_realtime/${campaignId}/drawings/${sceneId}/${drawingId}`;
          checkLegacyKeys(violations, nodePath, rawDraw, LEGACY_DRAWING_KEYS);
          const entity = fromDrawingDoc(rawDraw, drawingId);
          recordValidation(violations, nodePath, "DRAWING", validateDrawing(entity));
        }
      }

      for (const [sceneId, pingsMap] of Object.entries(campNode.pings || {})) {
        if (!pingsMap || typeof pingsMap !== "object") continue;
        for (const [pingId, rawPing] of Object.entries(pingsMap)) {
          checkedRtdbNodes += 1;
          const nodePath = `vtt_realtime/${campaignId}/pings/${sceneId}/${pingId}`;
          checkLegacyKeys(violations, nodePath, rawPing, LEGACY_PING_KEYS);
          const entity = fromPingDoc(rawPing, pingId);
          recordValidation(violations, nodePath, "PING", validatePing(entity));
        }
      }

      for (const [uid, conns] of Object.entries(campNode.presence || {})) {
        if (!conns || typeof conns !== "object") continue;
        for (const [connId, rawPres] of Object.entries(conns)) {
          checkedRtdbNodes += 1;
          const nodePath = `vtt_realtime/${campaignId}/presence/${uid}/${connId}`;
          const entity = fromPresenceDoc(rawPres);
          recordValidation(violations, nodePath, "PRESENCE", validatePresence(entity));
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    checkedDocuments,
    checkedRtdbNodes,
    violations
  };
}

async function runCli() {
  const { values } = parseArgs({
    options: {
      ...TARGET_OPTIONS
    }
  });
  const target = resolveTarget(values);
  const { app, firestore, database } = connectAdmin(target);
  try {
    const state = await readTargetData({ firestore, database });
    const result = auditSnapshotData(state);
    console.log(
      JSON.stringify(
        {
          target: describeTarget(target),
          ok: result.ok,
          checkedDocuments: result.checkedDocuments,
          checkedRtdbNodes: result.checkedRtdbNodes,
          violationCount: result.violations.length,
          violations: result.violations
        },
        null,
        2
      )
    );
    if (!result.ok) {
      process.exitCode = 1;
    }
  } finally {
    await app.delete();
  }
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runCli().catch((err) => {
    console.error(err?.message || err);
    process.exitCode = 1;
  });
}
