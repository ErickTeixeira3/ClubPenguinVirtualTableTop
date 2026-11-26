import { FieldValue } from "firebase-admin/firestore";
import { LEGACY_COMPENDIUM_KEYS } from "../../src/domain/models/compendiumEntry.js";
import { LEGACY_DRAWING_KEYS } from "../../src/domain/models/drawing.js";
import { LEGACY_FOG_KEYS } from "../../src/domain/models/fog.js";
import { LEGACY_FOLDER_KEYS } from "../../src/domain/models/folder.js";
import { LEGACY_NOTE_KEYS } from "../../src/domain/models/note.js";
import { LEGACY_PING_KEYS } from "../../src/domain/models/ping.js";
import {
  LEGACY_SCENE_KEYS,
  LEGACY_SCENE_MAP_IMAGE_KEYS
} from "../../src/domain/models/scene.js";
import { LEGACY_TOKEN_KEYS } from "../../src/domain/models/token.js";
import { readAllFirestoreDocuments } from "../lib/snapshot.mjs";
import { evaluateAuditData } from "./audit-v2.mjs";
import {
  AUDIT_VALIDATORS,
  LEGACY_CHAR_ABILITY_FIELDS,
  LEGACY_CHAR_INVENTORY_FIELDS,
  LEGACY_CHAR_SKILL_FIELDS,
  LEGACY_INVITE_TOP_FIELDS
} from "./lib/auditValidators.mjs";

const LEGACY_CAMPAIGN_FIELDS = [
  "players",
  "authorizedUsers",
  "authorizedEmails",
  "gmEmail",
  "combatState"
];

const LEGACY_MEMBER_FIELDS = [
  "avatarMediaId",
  "avatarRemoved",
  "photoURL",
  "role",
  "email",
  "lastSeen"
];

const LEGACY_MEDIA_FIELDS = [
  "sizeBytes",
  "isDeleted",
  "deletedAt",
  "deletedBy",
  "updatedAt",
  "isChunked",
  "chunkCount",
  "chunks"
];

const LEGACY_CHARACTER_FIELDS = [
  "avatarMediaId",
  "avatarExternalUrl",
  "defaultToken",
  "visibleToPlayers",
  "scope",
  "isFolder",
  "migratedToFoldersCollection"
];

const LEGACY_FOLDER_FIELDS = ["id", ...LEGACY_FOLDER_KEYS];
const LEGACY_NOTE_FIELDS = ["id", ...LEGACY_NOTE_KEYS];
const LEGACY_SCENE_FIELDS = ["id", ...LEGACY_SCENE_KEYS];
const LEGACY_MESSAGE_FIELDS = [
  "timestampMs",
  "rollData",
  "skillData",
  "senderId",
  "senderName",
  "senderPhotoURL",
  "senderAvatarMediaId",
  "characterId",
  "characterMediaId",
  "icon"
];

const LEGACY_RTDB_CONTEXT_FIELDS = ["campaignId", "sceneId"];

function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clonePlain(value) {
  if (Array.isArray(value)) return value.map(clonePlain);
  if (isPlainRecord(value)) {
    if (typeof value.toDate === "function") return value;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = clonePlain(v);
    }
    return out;
  }
  return value;
}

function applyPlannedCleanupInMemory(documents, database, operations) {
  const nextDocs = {};
  for (const [docPath, rawDoc] of Object.entries(documents || {})) {
    nextDocs[docPath] = clonePlain(rawDoc);
  }
  const nextDb = clonePlain(database || {});

  for (const op of operations) {
    if (op.kind === "fs.delete") {
      delete nextDocs[op.path];
    } else if (op.kind === "fs.update" && isPlainRecord(nextDocs[op.path])) {
      const target = nextDocs[op.path];
      for (const [fieldPath, val] of Object.entries(op.data || {})) {
        const isDelete =
          val && typeof val.isEqual === "function" && val.isEqual(FieldValue.delete());
        const parts = fieldPath.split(".");
        if (parts.length === 1) {
          if (isDelete) delete target[fieldPath];
          else target[fieldPath] = val;
        } else {
          let cursor = target;
          for (let i = 0; i < parts.length - 1; i += 1) {
            if (!isPlainRecord(cursor[parts[i]])) {
              cursor = null;
              break;
            }
            cursor = cursor[parts[i]];
          }
          if (cursor) {
            const leaf = parts[parts.length - 1];
            if (isDelete) delete cursor[leaf];
            else cursor[leaf] = val;
          }
        }
      }
    } else if (op.kind === "rtdb.update") {
      for (const [relPath, val] of Object.entries(op.data || {})) {
        const parts = relPath.split("/").filter(Boolean);
        let cursor = nextDb;
        for (let i = 0; i < parts.length - 1; i += 1) {
          if (!isPlainRecord(cursor[parts[i]])) {
            cursor = null;
            break;
          }
          cursor = cursor[parts[i]];
        }
        if (cursor) {
          const leaf = parts[parts.length - 1];
          if (val === null) delete cursor[leaf];
          else cursor[leaf] = val;
        }
      }
    }
  }

  return { documents: nextDocs, database: nextDb };
}

function collectLegacyDeletions(rawDoc, forbiddenKeys) {
  const updates = {};
  let removed = 0;
  for (const key of forbiddenKeys) {
    if (Object.hasOwn(rawDoc, key)) {
      updates[key] = FieldValue.delete();
      removed += 1;
    }
  }
  return { updates, removed };
}

export default {
  id: "M011-cleanup",
  description:
    "Valida o estado com audit-v2 e remove campos e nós legados remanescentes no Firestore e no RTDB (Seção 4.2)",
  async plan({
    firestore = null,
    database = null,
    documents = null,
    databaseData = undefined
  } = {}) {
    const resolvedDocuments =
      documents && typeof documents === "object"
        ? documents
        : firestore
          ? await readAllFirestoreDocuments(firestore)
          : {};

    const resolvedDatabase =
      databaseData !== undefined
        ? databaseData
        : database
          ? (await database.ref("/").once("value")).val()
          : {};

    const preAudit = evaluateAuditData(
      {
        source: "M011-pre-audit",
        documents: resolvedDocuments,
        database: resolvedDatabase || {}
      },
      AUDIT_VALIDATORS
    );

    // Pré-condição estrutural: impede que M011 apague dados legados (combatState, mensagens v1,
    // players/authorizedUsers) antes de M001/M008/M009 terem materializado os destinos v2.
    const prerequisiteErrors = [];
    const campaignMemberCounts = new Map();
    for (const docPath of Object.keys(resolvedDocuments)) {
      const m = /^campaigns\/([^/]+)\/members\/[^/]+$/.exec(docPath);
      if (m) {
        campaignMemberCounts.set(m[1], (campaignMemberCounts.get(m[1]) || 0) + 1);
      }
    }
    for (const [docPath, rawDoc] of Object.entries(resolvedDocuments)) {
      const campMatch = /^campaigns\/([^/]+)$/.exec(docPath);
      if (!campMatch || !isPlainRecord(rawDoc)) continue;
      const campaignId = campMatch[1];
      if (!isPlainRecord(resolvedDocuments[`campaigns/${campaignId}/state/chat`])) {
        prerequisiteErrors.push(`campaigns/${campaignId}/state/chat:MISSING_CHAT_STATE`);
      }
      if (!isPlainRecord(resolvedDocuments[`campaigns/${campaignId}/state/turn`])) {
        prerequisiteErrors.push(`campaigns/${campaignId}/state/turn:MISSING_TURN_STATE`);
      }
      if (
        (Object.hasOwn(rawDoc, "players") || Object.hasOwn(rawDoc, "authorizedUsers")) &&
        (campaignMemberCounts.get(campaignId) || 0) === 0
      ) {
        prerequisiteErrors.push(`campaigns/${campaignId}/members:MISSING_MIGRATED_MEMBERS`);
      }
    }
    if (prerequisiteErrors.length > 0) {
      throw new Error(
        `M011-cleanup abortada: pré-requisitos das migrações M001–M010 ausentes (${prerequisiteErrors.slice(0, 5).join(", ")}).`
      );
    }

    const operations = [];
    let firestoreDocsUpdated = 0;
    let firestoreFieldsRemoved = 0;
    let firestoreDocsDeleted = 0;
    let rtdbNodesRemoved = 0;

    for (const [docPath, rawDoc] of Object.entries(resolvedDocuments)) {
      if (!isPlainRecord(rawDoc)) continue;

      if (/^campaigns\/[^/]+\/media\/[^/]+\/chunks\/[^/]+$/.test(docPath)) {
        operations.push({ kind: "fs.delete", path: docPath });
        firestoreDocsDeleted += 1;
        continue;
      }

      if (/^campaigns\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_CAMPAIGN_FIELDS
        );
        if (typeof rawDoc.schemaVersion !== "number" || rawDoc.schemaVersion < 2) {
          updates.schemaVersion = 2;
        }
        if (Object.keys(updates).length > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/members\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_MEMBER_FIELDS
        );
        if (removed > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/invites\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_INVITE_TOP_FIELDS
        );
        if (removed > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/media\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_MEDIA_FIELDS
        );
        if (removed > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/characters\/[^/]+$/.test(docPath)) {
        if (rawDoc.isFolder === true) {
          operations.push({ kind: "fs.delete", path: docPath });
          firestoreDocsDeleted += 1;
          continue;
        }
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_CHARACTER_FIELDS
        );
        let nestedRemoved = 0;
        if (isPlainRecord(rawDoc.abilities)) {
          for (const [abId, ab] of Object.entries(rawDoc.abilities)) {
            if (!isPlainRecord(ab)) continue;
            for (const legacyKey of LEGACY_CHAR_ABILITY_FIELDS) {
              if (Object.hasOwn(ab, legacyKey)) {
                updates[`abilities.${abId}.${legacyKey}`] = FieldValue.delete();
                nestedRemoved += 1;
              }
            }
            if (isPlainRecord(ab.savingThrow) && Object.hasOwn(ab.savingThrow, "attribute")) {
              updates[`abilities.${abId}.savingThrow.attribute`] = FieldValue.delete();
              nestedRemoved += 1;
            }
          }
        }
        if (isPlainRecord(rawDoc.inventory)) {
          for (const [itemId, item] of Object.entries(rawDoc.inventory)) {
            if (!isPlainRecord(item)) continue;
            for (const legacyKey of LEGACY_CHAR_INVENTORY_FIELDS) {
              if (Object.hasOwn(item, legacyKey)) {
                updates[`inventory.${itemId}.${legacyKey}`] = FieldValue.delete();
                nestedRemoved += 1;
              }
            }
            if (isPlainRecord(item.savingThrow) && Object.hasOwn(item.savingThrow, "attribute")) {
              updates[`inventory.${itemId}.savingThrow.attribute`] = FieldValue.delete();
              nestedRemoved += 1;
            }
          }
        }
        if (isPlainRecord(rawDoc.skills)) {
          for (const [skillKey, skill] of Object.entries(rawDoc.skills)) {
            if (!isPlainRecord(skill)) continue;
            for (const legacyKey of LEGACY_CHAR_SKILL_FIELDS) {
              if (Object.hasOwn(skill, legacyKey)) {
                updates[`skills.${skillKey}.${legacyKey}`] = FieldValue.delete();
                nestedRemoved += 1;
              }
            }
          }
        }
        if (removed + nestedRemoved > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed + nestedRemoved;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/folders\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_FOLDER_FIELDS
        );
        if (removed > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/notes\/[^/]+$/.test(docPath)) {
        if (rawDoc.isFolder === true) {
          operations.push({ kind: "fs.delete", path: docPath });
          firestoreDocsDeleted += 1;
          continue;
        }
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_NOTE_FIELDS
        );
        if (removed > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/scenes\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_SCENE_FIELDS
        );
        let nestedRemoved = 0;
        if (isPlainRecord(rawDoc.mapImage)) {
          for (const key of LEGACY_SCENE_MAP_IMAGE_KEYS) {
            if (Object.hasOwn(rawDoc.mapImage, key)) {
              updates[`mapImage.${key}`] = FieldValue.delete();
              nestedRemoved += 1;
            }
          }
        }
        if (removed + nestedRemoved > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed + nestedRemoved;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/compendium\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_COMPENDIUM_KEYS
        );
        let nestedRemoved = 0;
        if (isPlainRecord(rawDoc.savingThrow) && Object.hasOwn(rawDoc.savingThrow, "attribute")) {
          updates["savingThrow.attribute"] = FieldValue.delete();
          nestedRemoved += 1;
        }
        if (removed + nestedRemoved > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed + nestedRemoved;
        }
        continue;
      }

      if (/^campaigns\/[^/]+\/messages\/[^/]+$/.test(docPath)) {
        const { updates, removed } = collectLegacyDeletions(
          rawDoc,
          LEGACY_MESSAGE_FIELDS
        );
        if (removed > 0) {
          operations.push({ kind: "fs.update", path: docPath, data: updates });
          firestoreDocsUpdated += 1;
          firestoreFieldsRemoved += removed;
        }
      }
    }

    const rtdbRemovals = {};
    const queueRtdbNull = (relPath) => {
      rtdbRemovals[relPath] = null;
      rtdbNodesRemoved += 1;
    };

    if (isPlainRecord(resolvedDatabase) && isPlainRecord(resolvedDatabase.vtt_realtime)) {
      for (const [campaignId, campNode] of Object.entries(resolvedDatabase.vtt_realtime)) {
        if (!isPlainRecord(campNode)) continue;
        const campBase = `vtt_realtime/${campaignId}`;

        for (const bucket of ["tokens", "hiddenTokens"]) {
          const root = campNode[bucket];
          if (!isPlainRecord(root)) continue;
          for (const [sceneId, sceneMap] of Object.entries(root)) {
            if (!isPlainRecord(sceneMap)) continue;
            for (const [tokenId, rawTok] of Object.entries(sceneMap)) {
              if (!isPlainRecord(rawTok)) continue;
              for (const legacyKey of LEGACY_TOKEN_KEYS) {
                if (Object.hasOwn(rawTok, legacyKey)) {
                  queueRtdbNull(`${campBase}/${bucket}/${sceneId}/${tokenId}/${legacyKey}`);
                }
              }
            }
          }
        }

        if (isPlainRecord(campNode.tokenSecrets)) {
          for (const [sceneId, sceneMap] of Object.entries(campNode.tokenSecrets)) {
            if (!isPlainRecord(sceneMap)) continue;
            for (const [tokenId, rawSec] of Object.entries(sceneMap)) {
              if (!isPlainRecord(rawSec)) continue;
              for (const key of LEGACY_RTDB_CONTEXT_FIELDS) {
                if (Object.hasOwn(rawSec, key)) {
                  queueRtdbNull(`${campBase}/tokenSecrets/${sceneId}/${tokenId}/${key}`);
                }
              }
            }
          }
        }

        if (isPlainRecord(campNode.fog)) {
          for (const [sceneId, rawFog] of Object.entries(campNode.fog)) {
            if (!isPlainRecord(rawFog)) continue;
            for (const legacyKey of LEGACY_FOG_KEYS) {
              if (Object.hasOwn(rawFog, legacyKey)) {
                queueRtdbNull(`${campBase}/fog/${sceneId}/${legacyKey}`);
              }
            }
            if (isPlainRecord(rawFog.areas)) {
              for (const [areaId, rawArea] of Object.entries(rawFog.areas)) {
                if (!isPlainRecord(rawArea)) continue;
                for (const key of LEGACY_RTDB_CONTEXT_FIELDS) {
                  if (Object.hasOwn(rawArea, key)) {
                    queueRtdbNull(`${campBase}/fog/${sceneId}/areas/${areaId}/${key}`);
                  }
                }
              }
            }
          }
        }

        if (isPlainRecord(campNode.drawings)) {
          for (const [sceneId, sceneMap] of Object.entries(campNode.drawings)) {
            if (!isPlainRecord(sceneMap)) continue;
            for (const [drawingId, rawDrawing] of Object.entries(sceneMap)) {
              if (!isPlainRecord(rawDrawing)) continue;
              for (const legacyKey of LEGACY_DRAWING_KEYS) {
                if (Object.hasOwn(rawDrawing, legacyKey)) {
                  queueRtdbNull(`${campBase}/drawings/${sceneId}/${drawingId}/${legacyKey}`);
                }
              }
            }
          }
        }

        if (isPlainRecord(campNode.pings)) {
          for (const [sceneId, sceneMap] of Object.entries(campNode.pings)) {
            if (!isPlainRecord(sceneMap)) continue;
            for (const [pingId, rawPing] of Object.entries(sceneMap)) {
              if (!isPlainRecord(rawPing)) continue;
              for (const legacyKey of LEGACY_PING_KEYS) {
                if (Object.hasOwn(rawPing, legacyKey)) {
                  queueRtdbNull(`${campBase}/pings/${sceneId}/${pingId}/${legacyKey}`);
                }
              }
            }
          }
        }

        if (isPlainRecord(campNode.presence)) {
          for (const [uid, userNode] of Object.entries(campNode.presence)) {
            if (!isPlainRecord(userNode)) continue;
            for (const [connId, connVal] of Object.entries(userNode)) {
              if (!isPlainRecord(connVal)) {
                queueRtdbNull(`${campBase}/presence/${uid}/${connId}`);
                continue;
              }
              for (const key of LEGACY_RTDB_CONTEXT_FIELDS) {
                if (Object.hasOwn(connVal, key)) {
                  queueRtdbNull(`${campBase}/presence/${uid}/${connId}/${key}`);
                }
              }
            }
          }
        }
      }
    }

    if (Object.keys(rtdbRemovals).length > 0) {
      operations.push({
        kind: "rtdb.update",
        path: "/",
        data: rtdbRemovals
      });
    }

    // Garante que o estado resultante após a limpeza passa 100% no audit-v2 antes de autorizar qualquer escrita.
    const simulatedPost = applyPlannedCleanupInMemory(
      resolvedDocuments,
      resolvedDatabase || {},
      operations
    );
    const postAudit = evaluateAuditData(
      {
        source: "M011-simulated-post-audit",
        documents: simulatedPost.documents,
        database: simulatedPost.database
      },
      AUDIT_VALIDATORS
    );
    if (postAudit.report.violations > 0) {
      const sampleText = postAudit.report.samples
        .slice(0, 5)
        .map((v) => `${v.validator}:${v.path}:${v.code}`)
        .join(", ");
      throw new Error(
        `M011-cleanup abortada: audit-v2 ainda reporta ${postAudit.report.violations} violação(ões) estrutural(is) (${sampleText}).`
      );
    }

    return {
      operations,
      summary: {
        preAuditViolations: preAudit.report.violations,
        postAuditViolations: postAudit.report.violations,
        firestoreDocsUpdated,
        firestoreFieldsRemoved,
        firestoreDocsDeleted,
        rtdbNodesRemoved
      }
    };
  }
};
