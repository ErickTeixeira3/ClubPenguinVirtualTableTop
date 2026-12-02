import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where
} from "firebase/firestore";
import { PENDING_COST_STATUS } from "../domain/constants.js";
import { AppError, ERROR_CODES } from "../domain/errors.js";
import { validatePendingCost } from "../domain/models/pendingCost.js";
import {
  characterConverter,
  pendingCostConverter
} from "../infra/converters/firestoreConverters.js";
import { db } from "../infra/firebase.js";
import {
  characterDocPath,
  pendingCostDocPath,
  pendingCostsCollectionPath
} from "../infra/firestorePaths.js";
import { pruneRecentOps } from "../infra/transactions.js";
import {
  buildInventoryConsumptionPatch,
  buildResourceDeductionPatch
} from "./characterService.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";

function cleanString(value, field) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!clean) {
    throw new AppError(ERROR_CODES.MISSING_REQUIRED_FIELD, `${field} is required.`, {
      field
    });
  }
  return clean;
}

export function buildPendingAllyCost({
  campaignId,
  opId,
  characterId,
  sourceMessageId,
  costs = {},
  itemId = null,
  createdBy,
  createdAt = null
}) {
  const entity = {
    id: cleanString(opId, "opId"),
    opId: cleanString(opId, "opId"),
    campaignId: cleanString(campaignId, "campaignId"),
    characterId: cleanString(characterId, "characterId"),
    sourceMessageId: cleanString(sourceMessageId, "sourceMessageId"),
    costs: {
      ...(Number(costs?.hp) > 0 ? { hp: Number(costs.hp) } : {}),
      ...(Number(costs?.mp) > 0 ? { mp: Number(costs.mp) } : {})
    },
    itemId: typeof itemId === "string" && itemId.trim() ? itemId.trim() : null,
    createdBy: cleanString(createdBy, "createdBy"),
    status: PENDING_COST_STATUS.PENDING,
    appliedBy: null,
    appliedAt: null,
    createdAt: createdAt || serverTimestamp()
  };
  const check = validatePendingCost(entity);
  if (!check.ok) {
    throw check.errors[0];
  }
  return entity;
}

export function writePendingAllyCosts(tx, {
  firestoreDb = db,
  campaignId,
  costs = []
}) {
  const entities = costs.map((cost) => buildPendingAllyCost({ campaignId, ...cost }));
  for (const entity of entities) {
    tx.set(
      doc(firestoreDb, pendingCostDocPath(campaignId, entity.opId)),
      pendingCostConverter.toFirestore(entity)
    );
  }
  return entities;
}

function computeCharacterPatch(character, pendingCost, opId) {
  const recent = pruneRecentOps(character.recentOps, opId);
  if (recent.alreadyApplied) {
    return { duplicate: true, patch: null };
  }
  const patch = {
    recentOps: recent.recentOps,
    rev: (Number(character.rev) || 0) + 1,
    updatedAt: serverTimestamp(),
    ...buildResourceDeductionPatch(character, pendingCost.costs)
  };
  if (pendingCost.itemId) {
    const { patch: itemPatch } = buildInventoryConsumptionPatch(
      character,
      pendingCost.itemId,
      1
    );
    Object.assign(patch, itemPatch);
  }
  return { duplicate: false, patch };
}

function isContentionOrPermissionError(error) {
  const code = String(error?.code || "").toLowerCase();
  return code === "permission-denied" || code === "aborted" || code === "failed-precondition";
}

/** Applies cost and marks the queue entry in one Firestore transaction. */
export async function applyPendingAllyCost({
  firestoreDb = db,
  campaignId,
  opId,
  appliedBy
}) {
  assertClientUpToDate();
  const cleanOpId = cleanString(opId, "opId");
  const cleanAppliedBy = cleanString(appliedBy, "appliedBy");
  const pendingRef = doc(
    firestoreDb,
    pendingCostDocPath(campaignId, cleanOpId)
  );
  try {
    return await runTransaction(firestoreDb, async (tx) => {
      const pendingSnapshot = await tx.get(pendingRef);
      if (!pendingSnapshot.exists()) {
        throw new AppError(ERROR_CODES.INVALID_REFERENCE, "Custo aliado não encontrado.", {
          opId: cleanOpId
        });
      }
      const pending = pendingCostConverter.fromFirestore(pendingSnapshot);
      if (pending.status === PENDING_COST_STATUS.APPLIED) {
        return { applied: false, duplicate: true, failed: false, pendingCost: pending };
      }
      if (pending.status === PENDING_COST_STATUS.FAILED) {
        return { applied: false, duplicate: false, failed: true, pendingCost: pending };
      }

      const markFailed = (reason) => {
        const failedCheck = validatePendingCost({
          ...pending,
          status: PENDING_COST_STATUS.FAILED,
          appliedBy: cleanAppliedBy
        });
        if (!failedCheck.ok) {
          throw failedCheck.errors[0];
        }
        tx.update(pendingRef, {
          status: PENDING_COST_STATUS.FAILED,
          appliedBy: cleanAppliedBy,
          appliedAt: serverTimestamp()
        });
        return {
          applied: false,
          duplicate: false,
          failed: true,
          reason,
          pendingCost: { ...pending, status: PENDING_COST_STATUS.FAILED }
        };
      };

      const characterRef = doc(
        firestoreDb,
        characterDocPath(campaignId, pending.characterId)
      );
      const characterSnapshot = await tx.get(characterRef);
      if (!characterSnapshot.exists()) {
        return markFailed("missing_character");
      }
      const character = characterConverter.fromFirestore(characterSnapshot);
      if (character.isDeleted === true) {
        return markFailed("deleted_character");
      }
      const appliedCheck = validatePendingCost({
        ...pending,
        status: PENDING_COST_STATUS.APPLIED,
        appliedBy: cleanAppliedBy
      });
      if (!appliedCheck.ok) {
        throw appliedCheck.errors[0];
      }
      const alreadyApplied = pruneRecentOps(character.recentOps, cleanOpId).alreadyApplied;
      if (!alreadyApplied && pending.itemId) {
        const item = character.inventory?.[pending.itemId];
        if (!item) {
          return markFailed("missing_item");
        }
        const currentQty = Math.round(Number(item.qty ?? 0));
        if (!Number.isFinite(currentQty) || currentQty <= 0) {
          return markFailed("insufficient_item_qty");
        }
      }
      const computed = computeCharacterPatch(character, pending, cleanOpId);
      if (!computed.duplicate) {
        tx.update(characterRef, computed.patch);
      }
      tx.update(pendingRef, {
        status: PENDING_COST_STATUS.APPLIED,
        appliedBy: cleanAppliedBy,
        appliedAt: serverTimestamp()
      });
      return {
        applied: !computed.duplicate,
        duplicate: computed.duplicate,
        failed: false,
        pendingCost: pending
      };
    });
  } catch (error) {
    // Em concorrência real (dono + Mestre ao mesmo tempo), o segundo commit pode encontrar
    // `status == "applied"` ou `"failed"` na regra antes da detecção de conflito MVCC. Se o
    // documento já foi encerrado por outro cliente autorizado, trata como no-op idempotente.
    if (isContentionOrPermissionError(error)) {
      try {
        const latestSnapshot = await getDoc(pendingRef);
        if (latestSnapshot.exists()) {
          const latest = pendingCostConverter.fromFirestore(latestSnapshot);
          if (latest.status === PENDING_COST_STATUS.APPLIED) {
            return { applied: false, duplicate: true, failed: false, pendingCost: latest };
          }
          if (latest.status === PENDING_COST_STATUS.FAILED) {
            return { applied: false, duplicate: false, failed: true, pendingCost: latest };
          }
        }
      } catch {
        // Sem permissão de leitura ou falha de rede: propaga o erro original.
      }
    }
    throw error;
  }
}

export function subscribePendingAllyCosts({
  firestoreDb = db,
  campaignId,
  characterId = null,
  isGM = false,
  onData,
  onError
}) {
  const constraints = [where("status", "==", PENDING_COST_STATUS.PENDING)];
  if (!isGM) {
    constraints.unshift(
      where("characterId", "==", cleanString(characterId, "characterId"))
    );
  }
  const q = query(
    collection(firestoreDb, pendingCostsCollectionPath(campaignId)),
    ...constraints
  );
  return onSnapshot(
    q,
    (snapshot) =>
      onData?.(snapshot.docs.map((item) => pendingCostConverter.fromFirestore(item))),
    onError
  );
}

