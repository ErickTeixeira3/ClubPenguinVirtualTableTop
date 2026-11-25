import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where
} from "firebase/firestore";
import { HIT_EVALUATION_STATUS } from "../domain/constants.js";
import { AppError, ERROR_CODES } from "../domain/errors.js";
import { evaluatePendingHitEvaluation } from "../engines/combat/index.js";
import { messageConverter } from "../infra/converters/firestoreConverters.js";
import { db } from "../infra/firebase.js";
import {
  messageDocPath,
  messagesCollectionPath
} from "../infra/firestorePaths.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";

export function buildPendingHitEvaluationsQuery({
  firestoreDb = db,
  campaignId
}) {
  return query(
    collection(firestoreDb, messagesCollectionPath(campaignId)),
    where("roll.hitEvaluation.status", "==", HIT_EVALUATION_STATUS.PENDING),
    orderBy("seq", "asc")
  );
}

export function subscribePendingHitEvaluations({
  firestoreDb = db,
  campaignId,
  onData,
  onError
}) {
  return onSnapshot(
    buildPendingHitEvaluationsQuery({ firestoreDb, campaignId }),
    (snapshot) => onData?.(snapshot.docs.map((item) => messageConverter.fromFirestore(item))),
    onError
  );
}

function resolveEvaluation(message, { tokens = [], tokenSecretsById = {}, characters = [] }) {
  const targets = Array.isArray(message.roll?.targets) ? message.roll.targets : [];
  if (targets.length === 0) {
    return { status: HIT_EVALUATION_STATUS.PENDING, results: [] };
  }
  const tokensById = new Map((tokens || []).filter((t) => t?.id).map((t) => [t.id, t]));
  const targetedTokens = [];
  for (const target of targets) {
    const found = target?.tokenId ? tokensById.get(target.tokenId) : null;
    if (!found) {
      return { status: HIT_EVALUATION_STATUS.PENDING, results: [] };
    }
    targetedTokens.push(found);
  }
  const mergedSecrets = { ...(tokenSecretsById || {}) };
  for (const tok of targetedTokens) {
    if (tok?.id && tok.secrets && !Object.hasOwn(mergedSecrets, tok.id)) {
      mergedSecrets[tok.id] = tok.secrets;
    }
  }
  const primary = message.roll?.rolls?.[0] || null;
  return evaluatePendingHitEvaluation({
    targetedTokens,
    tokenSecretsById: mergedSecrets,
    allCharacters: characters,
    sceneId: targets[0]?.sceneId || null,
    actorUid: message.sender?.uid || null,
    isGM: true,
    attackTotal: primary?.total ?? null,
    isCrit: Boolean(primary?.isCrit),
    isFumble: Boolean(primary?.isFumble)
  });
}

/** Transactionally turns pending into done; repeated referee loops are no-ops. */
export async function evaluatePendingMessage({
  firestoreDb = db,
  campaignId,
  message,
  tokens = [],
  tokenSecretsById = {},
  characters = []
}) {
  assertClientUpToDate();
  if (!message?.id) {
    throw new AppError(ERROR_CODES.MISSING_REQUIRED_FIELD, "message.id is required.");
  }
  const evaluation = resolveEvaluation(message, {
    tokens,
    tokenSecretsById,
    characters
  });
  if (evaluation.status !== HIT_EVALUATION_STATUS.DONE) {
    return { updated: false, reason: "missing_authoritative_target", evaluation };
  }

  const messageRef = doc(firestoreDb, messageDocPath(campaignId, message.id));
  try {
    return await runTransaction(firestoreDb, async (tx) => {
      const snapshot = await tx.get(messageRef);
      if (!snapshot.exists()) {
        return { updated: false, reason: "missing_message", evaluation };
      }
      const raw = snapshot.data() || {};
      if (raw.roll?.hitEvaluation?.status !== HIT_EVALUATION_STATUS.PENDING) {
        return { updated: false, reason: "already_evaluated", evaluation };
      }
      tx.update(messageRef, {
        "roll.hitEvaluation": evaluation,
        updatedAt: serverTimestamp()
      });
      return { updated: true, evaluation };
    });
  } catch (error) {
    const code = String(error?.code || "").toLowerCase();
    if (code === "permission-denied" || code === "aborted") {
      try {
        const latest = await getDoc(messageRef);
        if (latest.exists() && latest.data()?.roll?.hitEvaluation?.status === HIT_EVALUATION_STATUS.DONE) {
          return { updated: false, reason: "already_evaluated", evaluation };
        }
      } catch {
        // Propaga o erro original
      }
    }
    throw error;
  }
}

export async function processPendingHitEvaluations({
  firestoreDb = db,
  campaignId,
  resolveContext
}) {
  const snapshot = await getDocs(
    buildPendingHitEvaluationsQuery({ firestoreDb, campaignId })
  );
  const results = [];
  for (const item of snapshot.docs) {
    const message = messageConverter.fromFirestore(item);
    const context = (await resolveContext?.(message)) || {};
    results.push(
      await evaluatePendingMessage({
        firestoreDb,
        campaignId,
        message,
        ...context
      })
    );
  }
  return results;
}

