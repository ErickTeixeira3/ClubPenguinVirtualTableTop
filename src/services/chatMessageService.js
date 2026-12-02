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
  updateDoc,
  where
} from "firebase/firestore";
import { computeAudience } from "../domain/audience.js";
import {
  CHAT_PAGE_SIZE,
  HIT_EVALUATION_STATUS,
  ID_PREFIXES,
  MAX_MESSAGE_CONTENT_LENGTH,
  MESSAGE_STATUS,
  MESSAGE_TYPES,
  MESSAGE_VISIBILITY,
  ROLL_KINDS
} from "../domain/constants.js";
import { AppError, ERROR_CODES } from "../domain/errors.js";
import { normalizeChatState, validateChatState } from "../domain/models/chatState.js";
import { normalizeMessage, validateMessage } from "../domain/models/message.js";
import { toMessageSender } from "../domain/speakerIdentity.js";
import { resolveSpeakerIdentity } from "../domain/speakerIdentity.js";
import {
  compareMessagesV2,
  getPageSeqBounds
} from "../engines/chat/index.js";
import {
  buildTargetInfo,
  evaluateDcFormula
} from "../engines/combat/index.js";
import { evaluateFormula } from "../engines/formula/index.js";
import { classifyRollKind } from "../engines/rolls/index.js";
import {
  chatStateConverter,
  messageConverter
} from "../infra/converters/firestoreConverters.js";
import { db } from "../infra/firebase.js";
import {
  chatStateDocPath,
  messageDocPath,
  messagesCollectionPath
} from "../infra/firestorePaths.js";
import { createDeterministicSaveId, createId } from "../infra/ids.js";
import { writePendingAllyCosts } from "./allyCostService.js";
import { grantMediaAudience } from "./mediaService.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";

function assertRequiredString(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new AppError(
      ERROR_CODES.MISSING_REQUIRED_FIELD,
      `${field} is required.`,
      { field }
    );
  }
  return value.trim();
}

function assertValidMessageContent(rawContent) {
  if (typeof rawContent === "string" && rawContent.length > MAX_MESSAGE_CONTENT_LENGTH) {
    throw new AppError(
      ERROR_CODES.OUT_OF_RANGE,
      `A mensagem pode ter no máximo ${MAX_MESSAGE_CONTENT_LENGTH} caracteres.`,
      { field: "content", maxLength: MAX_MESSAGE_CONTENT_LENGTH, length: rawContent.length }
    );
  }
}

function buildMessageAudience({ visibility, gmId, senderUid, visibleTo }) {
  if (Array.isArray(visibleTo)) {
    return Array.from(new Set(visibleTo.filter((uid) => typeof uid === "string" && uid.trim())));
  }
  return computeAudience({
    visibility: visibility || MESSAGE_VISIBILITY.PUBLIC,
    gmId,
    senderUid
  }).visibleTo;
}

async function grantSenderImageAudience({ campaignId, sender, visibleTo }) {
  const mediaId = sender?.image?.mediaId;
  if (!mediaId || !Array.isArray(visibleTo) || visibleTo.length === 0) return;
  await grantMediaAudience({ campaignId, mediaId, visibleTo });
}

const MAX_CHAT_COUNTER_ATTEMPTS = 6;

function isCounterContentionCode(error) {
  const code = String(error?.code || "").toLowerCase();
  return code === "aborted" || code === "permission-denied" || code === "failed-precondition";
}

/**
 * Creates every message together with the monotonic chat counter. Firestore
 * transactions intentionally fail while offline, so callers can surface an
 * explicit delivery error instead of queuing an invalid sequence.
 */
export async function createChatMessage({
  firestoreDb = db,
  campaignId,
  messageId = null,
  sender,
  gmId = null,
  type = MESSAGE_TYPES.TEXT,
  visibility = MESSAGE_VISIBILITY.PUBLIC,
  visibleTo = null,
  status = MESSAGE_STATUS.COMMITTED,
  opId = null,
  content = "",
  emote = null,
  skillPing = null,
  roll = null,
  writeAdditional = null
}) {
  assertClientUpToDate();
  const cleanCampaignId = assertRequiredString(campaignId, "campaignId");
  assertValidMessageContent(content);
  const cleanSender = toMessageSender(sender);
  assertRequiredString(cleanSender.uid, "sender.uid");
  const resolvedMessageId = messageId || createId(ID_PREFIXES.MESSAGE);
  const resolvedVisibleTo = buildMessageAudience({
    visibility,
    gmId,
    senderUid: cleanSender.uid,
    visibleTo
  });

  await grantSenderImageAudience({
    campaignId: cleanCampaignId,
    sender: cleanSender,
    visibleTo: resolvedVisibleTo
  });

  const chatRef = doc(firestoreDb, chatStateDocPath(cleanCampaignId));
  const messageRef = doc(
    firestoreDb,
    messageDocPath(cleanCampaignId, resolvedMessageId)
  );

  let lastError = null;
  for (let attempt = 1; attempt <= MAX_CHAT_COUNTER_ATTEMPTS; attempt += 1) {
    let observedLastSeq = null;
    try {
      const result = await runTransaction(firestoreDb, async (tx) => {
        const chatSnapshot = await tx.get(chatRef);
        if (!chatSnapshot.exists()) {
          throw new AppError(
            ERROR_CODES.INVALID_REFERENCE,
            "O contador do chat ainda não foi inicializado.",
            { campaignId: cleanCampaignId }
          );
        }
        const chatState = chatSnapshot.data() || {};
        const lastSeq = Number(chatState.lastSeq);
        if (!Number.isInteger(lastSeq) || lastSeq < 0) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            "O contador do chat é inválido.",
            { campaignId: cleanCampaignId, lastSeq: chatState.lastSeq }
          );
        }
        observedLastSeq = lastSeq;
        const seq = lastSeq + 1;
        const entity = normalizeMessage(
          {
            id: resolvedMessageId,
            campaignId: cleanCampaignId,
            type,
            seq,
            visibility,
            visibleTo: resolvedVisibleTo,
            sender: cleanSender,
            status,
            opId,
            content: typeof content === "string" ? content : "",
            emote,
            skillPing,
            roll,
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          },
          { id: resolvedMessageId, campaignId: cleanCampaignId, gmId }
        );
        const validation = validateMessage(entity);
        if (!validation.ok) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            "A mensagem não corresponde ao contrato v2.",
            { errors: validation.errors }
          );
        }
        const nextChatState = normalizeChatState({
          lastSeq: seq,
          lastMessageId: resolvedMessageId
        });
        const chatValidation = validateChatState(nextChatState);
        if (!chatValidation.ok) {
          throw chatValidation.errors[0];
        }
        const payload = messageConverter.toFirestore(entity);
        tx.set(messageRef, payload);
        tx.update(chatRef, {
          campaignId: cleanCampaignId,
          ...chatStateConverter.toFirestore(nextChatState)
        });
        if (typeof writeAdditional === "function") {
          await writeAdditional(tx, {
            campaignId: cleanCampaignId,
            messageId: resolvedMessageId,
            seq,
            entity,
            payload
          });
        }
        return { entity, payload, seq };
      });
      return {
        ...result.entity,
        id: resolvedMessageId,
        seq: result.seq
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      lastError = error;

      // Sob contenção simultânea em state/chat, o emulador pode avaliar a regra
      // `seq == lastSeq + 1` contra o novo contador antes de retornar `aborted`.
      // Só repete se o contador realmente avançou (e a mensagem ainda não existe).
      if (
        attempt < MAX_CHAT_COUNTER_ATTEMPTS &&
        observedLastSeq !== null &&
        isCounterContentionCode(error)
      ) {
        try {
          const latestChat = await getDoc(chatRef);
          const latestSeq = Number(latestChat.data()?.lastSeq);
          if (Number.isInteger(latestSeq) && latestSeq > observedLastSeq) {
            continue;
          }
        } catch {
          // Sem leitura ou offline: não repete.
        }
      }
      break;
    }
  }

  if (String(lastError?.code || "").toLowerCase() === "permission-denied") {
    throw new AppError(
      ERROR_CODES.PERMISSION_DENIED,
      "Sem permissão para enviar esta mensagem.",
      { campaignId: cleanCampaignId, messageId: resolvedMessageId, cause: lastError }
    );
  }

  throw new AppError(
    ERROR_CODES.INVALID_STATE,
    "Não foi possível enviar a mensagem. Verifique a conexão e tente novamente.",
    { campaignId: cleanCampaignId, messageId: resolvedMessageId, cause: lastError }
  );
}

function sendTextMessage(options) {
  const content = typeof options?.content === "string" ? options.content.trim() : "";
  if (!content) {
    throw new AppError(ERROR_CODES.MISSING_REQUIRED_FIELD, "Digite uma mensagem.");
  }
  assertValidMessageContent(content);
  return createChatMessage({ ...options, type: MESSAGE_TYPES.TEXT, content });
}

function sendEmoteMessage(options) {
  return createChatMessage({
    ...options,
    type: MESSAGE_TYPES.EMOTE,
    emote: options?.emote || { icon: options?.icon || null }
  });
}

function truncateDerivedContent(text) {
  if (typeof text !== "string" || text.length === 0) return "";
  return text.length > MAX_MESSAGE_CONTENT_LENGTH
    ? text.slice(0, MAX_MESSAGE_CONTENT_LENGTH)
    : text;
}

function sendSkillPingMessage(options) {
  const hasExplicitContent =
    typeof options?.content === "string" && options.content.length > 0;
  const fallbackDescription =
    options?.skillPing?.description || options?.skill?.description || "";
  const derivedContent = hasExplicitContent
    ? options.content
    : truncateDerivedContent(fallbackDescription);
  return createChatMessage({
    ...options,
    type: MESSAGE_TYPES.SKILL_PING,
    skillPing: options?.skillPing || options?.skill || null,
    content: derivedContent
  });
}

function sendRollMessage(options) {
  return createChatMessage({ ...options, type: MESSAGE_TYPES.ROLL });
}

export async function sendSavingThrowResponse({
  requestMessageId,
  saveId,
  roll,
  ...options
}) {
  const deterministicId = createDeterministicSaveId(saveId);
  return sendRollMessage({
    ...options,
    messageId: deterministicId,
    roll: {
      ...(roll || {}),
      respondsTo: {
        messageId: assertRequiredString(requestMessageId, "requestMessageId"),
        saveId: assertRequiredString(saveId, "saveId")
      }
    }
  });
}

export async function updateMessageStatus({
  firestoreDb = db,
  campaignId,
  messageId,
  status
}) {
  assertClientUpToDate();
  if (![MESSAGE_STATUS.COMMITTED, MESSAGE_STATUS.FAILED].includes(status)) {
    throw new AppError(ERROR_CODES.INVALID_ENUM_VALUE, "Invalid terminal message status.");
  }
  await updateDoc(doc(firestoreDb, messageDocPath(campaignId, messageId)), {
    status,
    updatedAt: serverTimestamp()
  });
  return { messageId, status };
}

async function softDeleteMessage({
  firestoreDb = db,
  campaignId,
  messageId,
  deletedBy
}) {
  assertClientUpToDate();
  await updateDoc(doc(firestoreDb, messageDocPath(campaignId, messageId)), {
    isDeleted: true,
    deletedAt: serverTimestamp(),
    deletedBy: assertRequiredString(deletedBy, "deletedBy"),
    updatedAt: serverTimestamp()
  });
}

export async function savingThrowResponseExists({
  firestoreDb = db,
  campaignId,
  saveId,
  uid = null,
  isGM = false
}) {
  const responseId = createDeterministicSaveId(saveId);
  const constraints = [where("roll.respondsTo.saveId", "==", saveId)];
  if (!isGM && uid) {
    constraints.unshift(where("visibleTo", "array-contains-any", ["ALL", uid]));
  }
  const q = query(
    collection(firestoreDb, messagesCollectionPath(campaignId)),
    ...constraints
  );
  const snapshot = await getDocs(q);
  return snapshot.docs.some((item) => item.id === responseId);
}

function normalizeVisibility(value) {
  return value === MESSAGE_VISIBILITY.PUBLIC
    ? MESSAGE_VISIBILITY.PUBLIC
    : MESSAGE_VISIBILITY.GM_ONLY;
}

function evaluateRollFormula(formula, character, rng = Math.random) {
  const result = evaluateFormula(formula, character, { rng });
  if (!result?.ok) {
    throw new AppError(
      result?.error?.code || ERROR_CODES.VALIDATION_FAILED,
      result?.error?.message || "Não foi possível avaliar a fórmula.",
      result?.error?.details || null
    );
  }
  return result;
}

function prepareAllyCosts(rawCosts, { campaignId, messageId, createdBy }) {
  if (!Array.isArray(rawCosts)) return [];
  return rawCosts
    .filter((cost) => cost?.characterId)
    .map((cost) => ({
      opId: cost.opId || createId(ID_PREFIXES.OPERATION),
      campaignId,
      characterId: cost.characterId,
      sourceMessageId: messageId,
      costs: cost.costs || {},
      itemId: cost.itemId || null,
      createdBy
    }));
}

function buildSenderFromLegacyOptions(options = {}) {
  return resolveSpeakerIdentity({
    character: options.character || null,
    user: options.user || null,
    member: options.member || null,
    membersByUid: options.membersByUid || null,
    senderName: options.senderName || null,
    image: options.senderImage || null
  });
}

export async function sendTextChatMessage(options = {}) {
  const sender = buildSenderFromLegacyOptions(options);
  return sendTextMessage({
    ...options,
    sender,
    gmId: options.gmId || options.campaign?.gmId || null,
    visibility: normalizeVisibility(options.visibility)
  });
}

export async function sendEmoteChatMessage(options = {}) {
  const sender = buildSenderFromLegacyOptions(options);
  return sendEmoteMessage({
    ...options,
    sender,
    gmId: options.gmId || options.campaign?.gmId || null,
    visibility: normalizeVisibility(options.visibility),
    emote: options.emote || { icon: options.icon || "wave" }
  });
}

export async function sendSkillPingChatMessage(options = {}) {
  const sender = buildSenderFromLegacyOptions(options);
  const skill = options.skillPing || options.skill || {};
  return sendSkillPingMessage({
    ...options,
    sender,
    gmId: options.gmId || options.campaign?.gmId || null,
    visibility: normalizeVisibility(options.visibility),
    skillPing: {
      name: skill.name || "Habilidade",
      icon: skill.icon || null,
      elementColor: skill.elementColor || skill.color || "#02529c",
      description: skill.description || "",
      hitFormula: skill.hitFormula || "",
      effectFormula: skill.effectFormula || skill.rollFormula || "",
      rollKind: skill.rollKind || null,
      trigger: skill.trigger || "active",
      effectType: skill.effectType || "utility",
      cost: skill.cost || null,
      range: skill.range || null,
      aoe: skill.aoe || null,
      savingThrow: skill.savingThrow || null
    }
  });
}

/**
 * Monta as opções canônicas v2 de mensagem de rolagem no navegador (U2),
 * sem executar efeitos colaterais de saga (orquestrados em `combatService.js`).
 */
export function buildChatRollMessageOptions(options = {}) {
  const sender = buildSenderFromLegacyOptions(options);
  const character = options.character || null;
  const rng = options.rng || Math.random;
  const rawPrimaryFormula = String(options.primaryFormula ?? "").trim();
  const secondaryFormula = String(options.secondaryFormula ?? "").trim();
  const hasPrimary = rawPrimaryFormula.length > 0;
  const hasSecondary = secondaryFormula.length > 0;
  const deferSecondary = options.deferSecondaryDamage !== false;
  const resolvedEffectType = options.effectType || (hasSecondary ? "damage" : null);

  const isAttackWithDeferredSecondary = deferSecondary && hasPrimary && hasSecondary;
  const isStandaloneDeferredDamage =
    deferSecondary &&
    !hasPrimary &&
    hasSecondary &&
    resolvedEffectType === "damage";

  const rolls = [];
  let primary = null;
  let secondaryResult = null;

  if (hasPrimary) {
    primary = evaluateRollFormula(rawPrimaryFormula, character, rng);
    rolls.push({
      label: options.primaryLabel || (hasSecondary ? "Acerto" : "Resultado"),
      ...primary
    });
  } else if (!hasSecondary) {
    primary = evaluateRollFormula("1d20", character, rng);
    rolls.push({
      label: options.primaryLabel || "Resultado",
      ...primary
    });
  }

  if (hasSecondary && !isAttackWithDeferredSecondary && !isStandaloneDeferredDamage) {
    secondaryResult = evaluateRollFormula(secondaryFormula, character, rng);
    rolls.push({
      label: options.secondaryLabel || "Efeito",
      ...secondaryResult
    });
  }

  const kind = classifyRollKind({
    rollKind: options.rollKind,
    primaryFormula: rawPrimaryFormula,
    secondaryFormula,
    deferSecondaryDamage: deferSecondary,
    effectType: resolvedEffectType
  });
  const targetedTokens = Array.isArray(options.targetedTokens)
    ? options.targetedTokens.filter(Boolean)
    : options.targetedToken
      ? [options.targetedToken]
      : [];
  const tokenSecretsById = Object.fromEntries(
    targetedTokens
      .filter((token) => token?.id && token?.secrets)
      .map((token) => [token.id, token.secrets])
  );
  const explicitOverrideTargets = Array.isArray(options.targetsOverride)
    ? options.targetsOverride
    : options.targetInfoOverride
      ? Array.isArray(options.targetInfoOverride.targets)
        ? options.targetInfoOverride.targets
        : [options.targetInfoOverride]
      : null;

  const targetFacts = explicitOverrideTargets
    ? {
        targets: explicitOverrideTargets
          .filter((target) => target?.tokenId)
          .map((target) => ({
            tokenId: target.tokenId,
            sceneId: target.sceneId || null,
            characterId: target.characterId || null,
            label: target.label || target.name || "Alvo"
          })),
        hitEvaluation: { status: HIT_EVALUATION_STATUS.NONE, results: [] }
      }
    : buildTargetInfo({
        targetedToken: options.targetedToken || targetedTokens[0] || null,
        targetedTokens,
        tokenSecretsById,
        allCharacters: options.allCharacters || [],
        sceneId: options.sceneId || null,
        actorUid: options.user?.uid || null,
        isGM: Boolean(options.isGM),
        isAttackRoll: kind === ROLL_KINDS.ATTACK,
        attackTotal: primary?.total ?? null,
        isCrit: Boolean(primary?.isCrit),
        isFumble: Boolean(primary?.isFumble)
      }) || {
        targets: [],
        hitEvaluation: { status: HIT_EVALUATION_STATUS.NONE, results: [] }
      };

  const attackConfirmedAllMissed =
    kind === ROLL_KINDS.ATTACK &&
    targetFacts.hitEvaluation?.status === HIT_EVALUATION_STATUS.DONE &&
    Array.isArray(targetFacts.hitEvaluation?.results) &&
    targetFacts.hitEvaluation.results.length > 0 &&
    targetFacts.hitEvaluation.results.every((entry) => !entry.hit);

  const savingThrow =
    options.savingThrow?.enabled && !attackConfirmedAllMissed
      ? options.savingThrow
      : null;
  const savingThrowRequest = savingThrow
    ? {
        id: createId(ID_PREFIXES.SAVE),
        targetCharacterId: targetFacts.targets[0]?.characterId || null,
        targetTokenId: targetFacts.targets[0]?.tokenId || null,
        targetSceneId: targetFacts.targets[0]?.sceneId || null,
        dc: evaluateDcFormula(savingThrow.dcFormula, character, { rng }),
        attributeKey:
          savingThrow.attributeKey || savingThrow.attribute || "resistencia",
        effectDescription: savingThrow.effectDescription || "",
        sourceName: options.title || "Rolagem"
      }
    : null;
  const respondsTo = options.respondedToSaveId
    ? {
        messageId: assertRequiredString(
          options.parentMessageId || options.requestMessageId,
          "requestMessageId"
        ),
        saveId: options.respondedToSaveId
      }
    : null;
  const resolvedMessageId = options.respondedToSaveId
    ? createDeterministicSaveId(options.respondedToSaveId)
    : options.messageId || createId(ID_PREFIXES.MESSAGE);
  const allyCosts = prepareAllyCosts(options.allyCosts, {
    campaignId: options.campaignId,
    messageId: resolvedMessageId,
    createdBy: sender.uid
  });
  const secondaryCritFormula =
    typeof (options.secondaryCritFormula ?? options.critFormula) === "string"
      ? (options.secondaryCritFormula ?? options.critFormula).trim()
      : "";
  const baseCosts = Array.isArray(options.costs)
    ? [...options.costs]
    : options.cost?.resource && Number(options.cost?.amount) > 0
      ? [
          {
            kind: "resource",
            characterId: character?.id || null,
            resource: options.cost.resource,
            amount: Number(options.cost.amount),
            ...(options.actorToken?.id
              ? { actorTokenId: options.actorToken.id }
              : {}),
            ...(options.sceneId ? { sceneId: options.sceneId } : {})
          }
        ]
      : [];
  const consumableItem =
    options.consumableItem?.consumeOnUse && options.consumableItem?.itemId
      ? {
          itemId: String(options.consumableItem.itemId).trim(),
          consumeOnUse: true
        }
      : null;
  const hasConsumableItem = Boolean(character?.id && consumableItem?.itemId);
  if (
    hasConsumableItem &&
    !baseCosts.some(
      (entry) =>
        entry?.kind === "combat_items" &&
        Array.isArray(entry.items) &&
        entry.items.some(
          (item) => (item?.id || item?.sourceId) === consumableItem.itemId
        )
    )
  ) {
    baseCosts.push({
      kind: "combat_items",
      characterId: character.id,
      items: [
        {
          sourceType: "item",
          id: consumableItem.itemId,
          consumeOnUse: true
        }
      ]
    });
  }
  const roll = {
    kind,
    title: options.title || "Rolagem",
    icon: options.icon || null,
    color: options.categoryColor || options.color || "#02529c",
    rolls,
    costs: baseCosts,
    targets: targetFacts.targets || [],
    hitEvaluation: targetFacts.hitEvaluation || {
      status: HIT_EVALUATION_STATUS.NONE,
      results: []
    },
    savingThrowRequest,
    respondsTo,
    secondary: hasSecondary
      ? {
          formula: secondaryFormula,
          ...(secondaryCritFormula ? { critFormula: secondaryCritFormula } : {}),
          label: options.secondaryLabel || "Efeito",
          effectType: resolvedEffectType || "damage",
          deferred: Boolean(isAttackWithDeferredSecondary || isStandaloneDeferredDamage),
          rolled: Boolean(secondaryResult)
        }
      : null,
    allyCostOps: allyCosts.map((cost) => cost.opId),
    appliedEffects: {}
  };
  const visibility = normalizeVisibility(options.visibility);
  const messageOptions = {
    campaignId: options.campaignId,
    firestoreDb: options.firestoreDb || db,
    messageId: resolvedMessageId,
    sender,
    gmId: options.gmId || options.campaign?.gmId || null,
    visibility,
    type: MESSAGE_TYPES.ROLL,
    content: truncateDerivedContent(options.description || ""),
    roll,
    writeAdditional: allyCosts.length > 0
      ? async (tx, context) => {
          writePendingAllyCosts(tx, {
            firestoreDb: options.firestoreDb || db,
            campaignId: options.campaignId,
            costs: allyCosts
          });
          await options.writeAdditional?.(tx, context);
        }
      : options.writeAdditional || null
  };
  const cost = options.cost;
  const hasResourceCost = Boolean(Number(cost?.amount) > 0 && cost?.resource);
  return {
    messageOptions,
    roll,
    character,
    cost: hasResourceCost ? cost : null,
    hasResourceCost,
    consumableItem: hasConsumableItem ? consumableItem : null,
    hasConsumableItem
  };
}

export async function softDeleteChatMessage({
  firestoreDb = db,
  campaignId,
  user,
  msgId
}) {
  return softDeleteMessage({
    firestoreDb,
    campaignId,
    messageId: msgId,
    deletedBy: user?.uid
  });
}

export async function readChatState({ firestoreDb = db, campaignId }) {
  const cleanCampaignId = assertRequiredString(campaignId, "campaignId");
  const ref = doc(firestoreDb, chatStateDocPath(cleanCampaignId)).withConverter(
    chatStateConverter
  );
  const snapshot = await getDoc(ref);
  if (!snapshot.exists()) {
    return { lastSeq: 0, lastMessageId: null };
  }
  return snapshot.data() || { lastSeq: 0, lastMessageId: null };
}

function buildVisibilityConstraints({ isRealGM, uid }) {
  if (isRealGM) return [];
  const cleanUid = assertRequiredString(uid, "uid");
  return [where("visibleTo", "array-contains-any", ["ALL", cleanUid])];
}

export function buildLiveChatMessagesQuery({
  firestoreDb = db,
  campaignId,
  startSeq = 1,
  isRealGM = false,
  uid = null
}) {
  const cleanCampaignId = assertRequiredString(campaignId, "campaignId");
  const normalizedStart =
    Number.isInteger(Number(startSeq)) && Number(startSeq) >= 1
      ? Math.floor(Number(startSeq))
      : 1;
  const colRef = collection(
    firestoreDb,
    messagesCollectionPath(cleanCampaignId)
  ).withConverter(messageConverter);
  return query(
    colRef,
    ...buildVisibilityConstraints({ isRealGM, uid }),
    where("isDeleted", "==", false),
    where("seq", ">=", normalizedStart),
    orderBy("seq", "asc")
  );
}

export function buildChatPageQuery({
  firestoreDb = db,
  campaignId,
  page,
  pageSize = CHAT_PAGE_SIZE,
  isRealGM = false,
  uid = null
}) {
  const cleanCampaignId = assertRequiredString(campaignId, "campaignId");
  const { startSeq, endSeq } = getPageSeqBounds(page, pageSize);
  const colRef = collection(
    firestoreDb,
    messagesCollectionPath(cleanCampaignId)
  ).withConverter(messageConverter);
  return query(
    colRef,
    ...buildVisibilityConstraints({ isRealGM, uid }),
    where("isDeleted", "==", false),
    where("seq", ">=", startSeq),
    where("seq", "<=", endSeq),
    orderBy("seq", "asc")
  );
}

export function subscribeLiveChatMessages({
  firestoreDb = db,
  campaignId,
  startSeq = 1,
  isRealGM = false,
  uid = null,
  onData,
  onError,
  onSnapshotMeta = null
}) {
  const liveQuery = buildLiveChatMessagesQuery({
    firestoreDb,
    campaignId,
    startSeq,
    isRealGM,
    uid
  });
  return onSnapshot(
    liveQuery,
    (snapshot) => {
      onSnapshotMeta?.({
        size: snapshot.size,
        changes:
          typeof snapshot.docChanges === "function"
            ? snapshot.docChanges().length
            : snapshot.size
      });
      const list = snapshot.docs
        .map((docSnap) => docSnap.data())
        .filter((msg) => msg && !msg.isDeleted);
      list.sort(compareMessagesV2);
      onData?.(list);
    },
    onError
  );
}

export async function fetchChatPage({
  firestoreDb = db,
  campaignId,
  page,
  pageSize = CHAT_PAGE_SIZE,
  isRealGM = false,
  uid = null
}) {
  const pageQuery = buildChatPageQuery({
    firestoreDb,
    campaignId,
    page,
    pageSize,
    isRealGM,
    uid
  });
  const snapshot = await getDocs(pageQuery);
  const list = snapshot.docs
    .map((docSnap) => docSnap.data())
    .filter((msg) => msg && !msg.isDeleted);
  list.sort(compareMessagesV2);
  return list;
}

export function buildCharacterSavingThrowRequestsQuery({
  firestoreDb = db,
  campaignId,
  characterId,
  isRealGM = false,
  uid = null
}) {
  const cleanCampaignId = assertRequiredString(campaignId, "campaignId");
  const cleanCharacterId = assertRequiredString(characterId, "characterId");
  const colRef = collection(
    firestoreDb,
    messagesCollectionPath(cleanCampaignId)
  ).withConverter(messageConverter);
  return query(
    colRef,
    ...buildVisibilityConstraints({ isRealGM, uid }),
    where("isDeleted", "==", false),
    where("roll.savingThrowRequest.targetCharacterId", "==", cleanCharacterId),
    orderBy("seq", "asc")
  );
}

export function subscribeCharacterSavingThrowRequests({
  firestoreDb = db,
  campaignId,
  characterId,
  isRealGM = false,
  uid = null,
  onData,
  onError
}) {
  const requestsQuery = buildCharacterSavingThrowRequestsQuery({
    firestoreDb,
    campaignId,
    characterId,
    isRealGM,
    uid
  });
  return onSnapshot(
    requestsQuery,
    (snapshot) => {
      const list = snapshot.docs
        .map((docSnap) => docSnap.data())
        .filter((msg) => msg && !msg.isDeleted);
      list.sort(compareMessagesV2);
      onData?.(list);
    },
    onError
  );
}

