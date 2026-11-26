import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { normalizeTurnState } from "../../src/domain/models/turnState.js";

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

export default {
  id: "M009-turn-state",
  description:
    "Extrai campaign.combatState para campaigns/{c}/state/turn e remove o campo legado da campanha",
  async plan({ firestore = null, documents = null } = {}) {
    const operations = [];
    let campaignsScanned = 0;
    let turnStatesCreated = 0;
    let turnStatesUpdated = 0;
    let legacyCombatStatesRemoved = 0;

    const entries = [];
    if (firestore) {
      const campaignsSnap = await firestore.collection("campaigns").get();
      for (const campDoc of campaignsSnap.docs) {
        const campaignId = campDoc.id;
        const turnSnap = await firestore
          .doc(`campaigns/${campaignId}/state/turn`)
          .get();
        entries.push({
          campaignId,
          docPath: campDoc.ref.path,
          rawCampaign: campDoc.data() || {},
          rawTurn: turnSnap.exists ? turnSnap.data() || {} : null
        });
      }
    } else if (documents && typeof documents === "object") {
      for (const [docPath, rawCampaign] of Object.entries(documents)) {
        const match = /^campaigns\/([^/]+)$/.exec(docPath);
        if (!match || !rawCampaign || typeof rawCampaign !== "object") continue;
        const campaignId = match[1];
        entries.push({
          campaignId,
          docPath,
          rawCampaign,
          rawTurn: documents[`campaigns/${campaignId}/state/turn`] || null
        });
      }
    }

    for (const { campaignId, docPath, rawCampaign, rawTurn } of entries) {
      campaignsScanned += 1;
      const turnPath = `campaigns/${campaignId}/state/turn`;
      const decodedCampaign = decodeSnapshotValue(rawCampaign);
      const decodedTurn =
        rawTurn && typeof rawTurn === "object" ? decodeSnapshotValue(rawTurn) : null;
      const hasLegacyCombatState = Object.hasOwn(rawCampaign, "combatState");

      const sourceTurn = decodedTurn || decodedCampaign.combatState || null;
      const normalized = normalizeTurnState(sourceTurn);
      const targetTurn = {
        campaignId,
        ...normalized
      };

      const existingComparable = decodedTurn
        ? Object.fromEntries(
            Object.entries(decodedTurn).filter(([k]) => k !== "updatedAt")
          )
        : null;

      if (!rawTurn) {
        turnStatesCreated += 1;
        operations.push({
          kind: "fs.set",
          path: turnPath,
          data: {
            ...targetTurn,
            updatedAt: decodedCampaign.updatedAt || Timestamp.now()
          }
        });
      } else if (!stableEquals(existingComparable, targetTurn)) {
        turnStatesUpdated += 1;
        operations.push({
          kind: "fs.set",
          path: turnPath,
          data: {
            ...targetTurn,
            updatedAt: decodedTurn.updatedAt || decodedCampaign.updatedAt || Timestamp.now()
          }
        });
      }

      if (hasLegacyCombatState) {
        legacyCombatStatesRemoved += 1;
        operations.push({
          kind: "fs.update",
          path: docPath,
          data: {
            combatState: FieldValue.delete()
          }
        });
      }
    }

    return {
      operations,
      summary: {
        campaignsScanned,
        turnStatesCreated,
        turnStatesUpdated,
        legacyCombatStatesRemoved
      }
    };
  }
};
