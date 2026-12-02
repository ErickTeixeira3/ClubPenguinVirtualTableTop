import {
  collection,
  getDocs,
  orderBy,
  query,
  where
} from "firebase/firestore";
import { computeAudience } from "../domain/audience.js";
import {
  ID_PREFIXES,
  MESSAGE_STATUS,
  MESSAGE_TYPES,
  MESSAGE_VISIBILITY
} from "../domain/constants.js";
import { AppError, ERROR_CODES } from "../domain/errors.js";
import { db } from "../infra/firebase.js";
import { messagesCollectionPath } from "../infra/firestorePaths.js";
import { createId } from "../infra/ids.js";
import {
  applyFirestoreResourceDelta,
  applyRtdbResourceDelta,
  pruneRecentOps,
  runFirestoreIdempotentTransaction,
  runRtdbIdempotentTransaction
} from "../infra/transactions.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";
import {
  createChatMessage,
  updateMessageStatus
} from "./chatMessageService.js";
import { messageConverter } from "../infra/converters/firestoreConverters.js";

export {
  applyFirestoreResourceDelta,
  applyRtdbResourceDelta,
  pruneRecentOps,
  runFirestoreIdempotentTransaction,
  runRtdbIdempotentTransaction
};

const TERMINAL_OPERATION_STATUSES = new Set([
  MESSAGE_STATUS.COMMITTED,
  MESSAGE_STATUS.FAILED
]);

const PERMANENT_SAGA_ERROR_CODES = new Set([
  ERROR_CODES.VALIDATION_FAILED,
  ERROR_CODES.PERMISSION_DENIED,
  ERROR_CODES.INVALID_TYPE,
  ERROR_CODES.INVALID_ENUM_VALUE,
  ERROR_CODES.MISSING_REQUIRED_FIELD,
  ERROR_CODES.OUT_OF_RANGE,
  ERROR_CODES.INVALID_REFERENCE,
  ERROR_CODES.NOT_FOUND
]);

const TRANSIENT_FIREBASE_CODES = new Set([
  "unavailable",
  "deadline-exceeded",
  "aborted",
  "failed-precondition",
  "internal",
  "resource-exhausted",
  "cancelled"
]);

const PERMANENT_FIREBASE_CODES = new Set([
  "permission-denied",
  "invalid-argument",
  "not-found"
]);

export function isPermanentSagaError(error) {
  if (!error || typeof error !== "object") return false;
  if (error.details?.transient === true) return false;
  if (error.code === ERROR_CODES.CLIENT_OUTDATED) return false;
  const rawCode = String(error.code || "").trim();
  if (!rawCode) return false;
  if (PERMANENT_SAGA_ERROR_CODES.has(rawCode)) return true;
  const normalized = rawCode
    .toLowerCase()
    .replace(/^firestore\/|^database\//, "")
    .replace(/_/g, "-");
  if (TRANSIENT_FIREBASE_CODES.has(normalized)) return false;
  return PERMANENT_FIREBASE_CODES.has(normalized);
}

export async function createPendingOperationMessage({
  firestoreDb = db,
  campaignId,
  messageId = null,
  opId = null,
  sender,
  visibleTo = null,
  visibility = MESSAGE_VISIBILITY.PUBLIC,
  gmId = null,
  type = MESSAGE_TYPES.ROLL,
  content = "",
  emote = null,
  skillPing = null,
  roll = null,
  writeAdditional = null
}) {
  assertClientUpToDate();
  if (!campaignId || typeof campaignId !== "string") {
    throw new AppError(
      ERROR_CODES.MISSING_REQUIRED_FIELD,
      "campaignId is required to create a pending operation message."
    );
  }
  const resolvedSenderUid = sender?.uid;
  if (!resolvedSenderUid || typeof resolvedSenderUid !== "string") {
    throw new AppError(
      ERROR_CODES.MISSING_REQUIRED_FIELD,
      "sender.uid is required to create a pending operation message."
    );
  }

  const resolvedOpId = opId || createId(ID_PREFIXES.OPERATION);
  const resolvedMessageId = messageId || createId(ID_PREFIXES.MESSAGE);
  const resolvedVisibleTo = Array.isArray(visibleTo)
    ? visibleTo
    : computeAudience({
        visibility,
        gmId,
        senderUid: resolvedSenderUid
      }).visibleTo;

  const created = await createChatMessage({
    firestoreDb,
    campaignId,
    messageId: resolvedMessageId,
    sender,
    visibleTo: resolvedVisibleTo,
    visibility,
    gmId,
    type,
    status: MESSAGE_STATUS.PENDING,
    opId: resolvedOpId,
    content,
    emote,
    skillPing,
    roll,
    writeAdditional
  });

  return {
    opId: resolvedOpId,
    messageId: resolvedMessageId,
    payload: created,
    seq: created.seq
  };
}

export async function commitOperationStatus({
  firestoreDb = db,
  campaignId,
  messageId,
  status = MESSAGE_STATUS.COMMITTED
}) {
  assertClientUpToDate();
  if (!TERMINAL_OPERATION_STATUSES.has(status)) {
    throw new AppError(
      ERROR_CODES.INVALID_ENUM_VALUE,
      `Invalid operation commit status "${String(status)}".`,
      { status }
    );
  }
  return updateMessageStatus({
    firestoreDb,
    campaignId,
    messageId,
    status
  });
}

export async function runSagaOperation({
  firestoreDb = db,
  campaignId,
  messageId = null,
  opId = null,
  messagePayload = {},
  writeAdditional = null,
  executeEffects,
  onBeforeEffects = null,
  onAfterEffects = null,
  markFailedOnPermanentError = true
}) {
  const created = await createPendingOperationMessage({
    firestoreDb,
    campaignId,
    messageId,
    opId,
    writeAdditional: writeAdditional ?? messagePayload?.writeAdditional ?? null,
    ...messagePayload
  });

  let effectResult = null;
  try {
    if (typeof onBeforeEffects === "function") {
      await onBeforeEffects({
        opId: created.opId,
        messageId: created.messageId,
        campaignId,
        message: created.payload,
        roll: created.payload?.roll || null
      });
    }

    effectResult =
      typeof executeEffects === "function"
        ? await executeEffects({
            opId: created.opId,
            messageId: created.messageId,
            campaignId,
            message: created.payload,
            roll: created.payload?.roll || null
          })
        : null;
  } catch (err) {
    if (markFailedOnPermanentError && isPermanentSagaError(err)) {
      try {
        await commitOperationStatus({
          firestoreDb,
          campaignId,
          messageId: created.messageId,
          status: MESSAGE_STATUS.FAILED
        });
      } catch {
        // Preserva o erro permanente original se o status failed não puder ser gravado.
      }
    }
    throw err;
  }

  if (typeof onAfterEffects === "function") {
    await onAfterEffects({
      opId: created.opId,
      messageId: created.messageId,
      campaignId,
      effectResult,
      message: created.payload,
      roll: created.payload?.roll || null
    });
  }

  await commitOperationStatus({
    firestoreDb,
    campaignId,
    messageId: created.messageId,
    status: MESSAGE_STATUS.COMMITTED
  });

  return {
    opId: created.opId,
    messageId: created.messageId,
    status: MESSAGE_STATUS.COMMITTED,
    effectResult,
    seq: created.seq,
    payload: {
      ...created.payload,
      status: MESSAGE_STATUS.COMMITTED
    }
  };
}

export function buildPendingOperationsQuery({
  firestoreDb = db,
  campaignId,
  uid
}) {
  if (!campaignId || typeof campaignId !== "string") {
    throw new AppError(
      ERROR_CODES.MISSING_REQUIRED_FIELD,
      "campaignId is required to query pending operations."
    );
  }
  if (!uid || typeof uid !== "string") {
    throw new AppError(
      ERROR_CODES.MISSING_REQUIRED_FIELD,
      "uid is required to query pending operations."
    );
  }

  // Apêndice A: o remetente sempre está em visibleTo ("ALL" ou [gmId, uid]),
  // então a mesma consulta e o mesmo índice composto atendem jogador e Mestre.
  const colRef = collection(firestoreDb, messagesCollectionPath(campaignId));
  return query(
    colRef,
    where("visibleTo", "array-contains-any", ["ALL", uid]),
    where("sender.uid", "==", uid),
    where("status", "==", MESSAGE_STATUS.PENDING),
    orderBy("seq", "asc")
  );
}

export async function recoverPendingOperations({
  firestoreDb = db,
  campaignId,
  uid,
  isGM = false,
  executeRecoveryEffects,
  filterMessage = null,
  markFailedOnError = false,
  markFailedOnPermanentError = true
}) {
  if (typeof executeRecoveryEffects !== "function") {
    throw new AppError(
      ERROR_CODES.MISSING_REQUIRED_FIELD,
      "executeRecoveryEffects callback is required."
    );
  }

  const pendingQuery = buildPendingOperationsQuery({
    firestoreDb,
    campaignId,
    uid,
    isGM
  });
  const snapshot = await getDocs(pendingQuery);

  const recovered = [];
  const failed = [];

  for (const docSnap of snapshot.docs) {
    const message = messageConverter.fromFirestore(docSnap);
    if (!message.opId) {
      continue;
    }
    if (typeof filterMessage === "function" && !filterMessage(message)) {
      continue;
    }

    try {
      const effectResult = await executeRecoveryEffects(message);
      await commitOperationStatus({
        firestoreDb,
        campaignId,
        messageId: message.id,
        status: MESSAGE_STATUS.COMMITTED
      });
      recovered.push({
        messageId: message.id,
        opId: message.opId,
        effectResult
      });
    } catch (err) {
      const permanent = isPermanentSagaError(err);
      let markedFailed = false;
      if (markFailedOnError || (markFailedOnPermanentError && permanent)) {
        try {
          await commitOperationStatus({
            firestoreDb,
            campaignId,
            messageId: message.id,
            status: MESSAGE_STATUS.FAILED
          });
          markedFailed = true;
        } catch {
          // Mantém erro original se a gravação do status terminal falhar.
        }
      }
      failed.push({
        messageId: message.id,
        opId: message.opId,
        error: err,
        permanent,
        markedFailed
      });
    }
  }

  return { recovered, failed };
}
