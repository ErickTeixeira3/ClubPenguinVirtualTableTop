import { doc, getDoc, runTransaction, serverTimestamp } from "firebase/firestore";
import { ID_PREFIXES } from "../domain/constants.js";
import { AppError, ERROR_CODES } from "../domain/errors.js";
import { computeModifiedEffectValue } from "../engines/combat/index.js";
import { systemClock } from "../infra/clock.js";
import { db } from "../infra/firebase.js";
import { characterDocPath, messageDocPath } from "../infra/firestorePaths.js";
import { createDeterministicSaveId, createId } from "../infra/ids.js";
import {
  pruneRecentOps,
  runFirestoreIdempotentTransaction
} from "../infra/transactions.js";
import {
  buildResourceDeductionPatch,
  consumeItem
} from "./characterService.js";
import {
  buildChatRollMessageOptions,
  createChatMessage
} from "./chatMessageService.js";
import { recoverPendingOperations, runSagaOperation } from "./operationRunner.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";
import {
  adjustTokenResource,
  spawnCharacterToken
} from "./tokenService.js";

/**
 * Fase 3.1 / Fase 8: regra única "matriz GM/NPC vs. PC" (Princípio 6). Uma ficha é matriz quando é NPC
 * ou pertence ao Mestre; um token é instância de matriz/livre quando `kind === "npc" | "free"` ou legado `isGmToken`.
 */
export function isGmTemplateCharacter(character, campaign, token = null) {
  return Boolean(
    token?.kind === "npc" ||
      token?.kind === "free" ||
      character?.type === "npc"
  );
}

/**
 * Fase 3.1 (V-05) / Fase 8 (T4): desconta custos (MP/HP) do ATOR respeitando o Princípio 6 e U3.
 * - PC: desconta na ficha (Firestore); a projeção atualiza os tokens da cena ativa.
 * - Matriz GM/NPC ou token livre: desconta transacionalmente em `tokenSecrets` + projeta `bars`.
 */
export async function deductActorResources({
  firestoreDb = db,
  realtimeDb = null,
  campaignId,
  campaign,
  user = null,
  character,
  actorToken = null,
  sceneId = null,
  costs = {},
  updateCharacterResource,
  opId = null
}) {
  if (!character) return { deducted: false, applied: false };
  const template = isGmTemplateCharacter(character, campaign, actorToken);
  const positiveCosts = {};
  for (const resKey of ["hp", "mp"]) {
    const amount = Number(costs?.[resKey]) || 0;
    if (amount > 0) {
      positiveCosts[resKey] = amount;
    }
  }
  const entries = Object.entries(positiveCosts);
  if (entries.length === 0) return { deducted: false, applied: false, template };

  if (!template && opId && campaignId && character.id) {
    const result = await applyCharacterCostsIdempotently({
      firestoreDb,
      campaignId,
      characterId: character.id,
      costs: positiveCosts,
      opId
    });
    return {
      ...result,
      deducted: Boolean(result?.applied || result?.duplicate),
      template
    };
  }

  if (template) {
    const tokenSceneId = actorToken?.sceneId || sceneId;
    if (!campaignId || !actorToken?.id || !tokenSceneId) {
      return {
        deducted: false,
        applied: false,
        template: true,
        reason: "no_actor_token"
      };
    }
  }

  let deducted = false;
  let anyApplied = false;
  let anyDuplicate = false;
  let hasNoPool = false;

  for (const [resKey, amount] of entries) {
    if (template) {
      const tokenSceneId = actorToken?.sceneId || sceneId;
      const res = await adjustTokenResource({
        ...(realtimeDb ? { realtimeDb } : {}),
        campaignId,
        sceneId: tokenSceneId,
        token: actorToken,
        inHiddenBucket: Boolean(actorToken.inHiddenBucket || actorToken.hidden),
        resourceKey: resKey,
        delta: -amount,
        opId: opId ? `${opId}_${resKey}` : null,
        user: user || { uid: campaign?.gmId || "gm" }
      });
      if (res?.reason === "no_pool") {
        hasNoPool = true;
      } else if (res?.applied || res?.duplicate) {
        deducted = true;
        if (res.applied) anyApplied = true;
        if (res.duplicate) anyDuplicate = true;
      }
    } else if (updateCharacterResource) {
      const currentVal = Number(character.resources?.[resKey]?.current ?? 0);
      await updateCharacterResource(character.id, resKey, Math.max(0, currentVal - amount));
      deducted = true;
      anyApplied = true;
    }
  }

  return {
    deducted,
    applied: anyApplied,
    duplicate: !anyApplied && anyDuplicate,
    template,
    ...(hasNoPool && !deducted ? { reason: "no_pool" } : {})
  };
}

/** Applies all PC resource costs in one idempotent character transaction. */
export async function applyCharacterCostsIdempotently({
  firestoreDb = db,
  campaignId,
  characterId,
  costs = {},
  opId
}) {
  assertClientUpToDate();
  const characterRef = doc(
    firestoreDb,
    characterDocPath(campaignId, characterId)
  );
  return runFirestoreIdempotentTransaction(firestoreDb, characterRef, {
    opId,
    mutate: (current) => buildResourceDeductionPatch(current, costs)
  });
}

/**
 * Canonical pending-message saga for rolls with costs. A crash after the
 * authority update leaves the message pending; retry uses the same opId.
 */
export async function executeCostedRollSaga({
  firestoreDb = db,
  realtimeDb = null,
  campaignId,
  messagePayload,
  character = null,
  actorToken = null,
  sceneId = null,
  campaign = null,
  user = null,
  costs = {},
  opId = null,
  messageId = null,
  onBeforeEffects = null,
  onAfterEffects = null,
  markFailedOnPermanentError = true
}) {
  const resolvedOpId = opId || createId(ID_PREFIXES.OPERATION);
  return runSagaOperation({
    firestoreDb,
    campaignId,
    messageId,
    opId: resolvedOpId,
    messagePayload,
    writeAdditional: messagePayload?.writeAdditional || null,
    onBeforeEffects,
    onAfterEffects,
    markFailedOnPermanentError,
    executeEffects: async ({ opId: sagaOpId }) => {
      if (!character) return { applied: false, deducted: false };
      return deductActorResources({
        firestoreDb,
        realtimeDb,
        campaignId,
        campaign,
        user,
        character,
        actorToken,
        sceneId,
        costs,
        opId: sagaOpId
      });
    }
  });
}

/**
 * Saga única de produção e testes para rolagens no chat (CMB-2 / TST-2).
 * Custos de MP/HP e itens consumíveis rodam dentro de `runSagaOperation`.
 */
export async function executeChatRollMessage(options = {}) {
  const built = buildChatRollMessageOptions(options);
  const {
    messageOptions,
    character,
    cost,
    hasResourceCost,
    consumableItem,
    hasConsumableItem
  } = built;
  const firestoreDb = options.firestoreDb || db;
  const realtimeDb = options.realtimeDb || null;
  const campaignId = options.campaignId;

  const executeEffects =
    typeof options.executeEffects === "function"
      ? options.executeEffects
      : hasResourceCost || hasConsumableItem
        ? async ({ opId, messageId, message, roll }) => {
            let resourceResult = null;
            let itemResult = null;
            if (hasResourceCost) {
              if (typeof options.onDeductResource === "function") {
                const current = Number(character?.resources?.[cost.resource]?.current || 0);
                resourceResult = await options.onDeductResource(
                  character?.id,
                  cost.resource,
                  Math.max(0, current - Number(cost.amount)),
                  { amount: Number(cost.amount), opId, messageId, message, roll }
                );
              } else {
                resourceResult = await deductActorResources({
                  firestoreDb,
                  realtimeDb,
                  campaignId,
                  campaign: options.campaign || null,
                  user: options.user || null,
                  character,
                  actorToken: options.actorToken || null,
                  sceneId: options.sceneId || null,
                  costs: { [cost.resource]: Number(cost.amount) },
                  updateCharacterResource: options.updateCharacterResource || null,
                  opId
                });
              }
            }
            if (hasConsumableItem) {
              if (typeof options.consumeCharacterItem === "function" && !opId) {
                itemResult = await options.consumeCharacterItem(
                  character.id,
                  consumableItem.itemId,
                  1
                );
              } else {
                itemResult = await consumeItem({
                  firestoreDb,
                  campaignId: campaignId || character.campaignId,
                  charId: character.id,
                  itemId: consumableItem.itemId,
                  amount: 1,
                  opId: `${opId}_item_${consumableItem.itemId}`
                });
              }
            }
            return { resourceResult, itemResult };
          }
        : null;

  if (!executeEffects) {
    return createChatMessage(messageOptions);
  }

  const sagaResult = await runSagaOperation({
    firestoreDb,
    campaignId,
    messageId: messageOptions.messageId,
    opId: options.opId || null,
    messagePayload: messageOptions,
    writeAdditional: messageOptions.writeAdditional || null,
    executeEffects,
    onBeforeEffects: options.onBeforeEffects || null,
    onAfterEffects: options.onAfterEffects || null,
    markFailedOnPermanentError: options.markFailedOnPermanentError !== false
  });

  return sagaResult.payload;
}

export async function executeSavingThrowSaga({
  saveId,
  requestMessageId,
  roll,
  messagePayload = {},
  ...sagaOptions
}) {
  if (!saveId || !requestMessageId) {
    throw new AppError(
      ERROR_CODES.MISSING_REQUIRED_FIELD,
      "saveId e requestMessageId são obrigatórios."
    );
  }
  return executeCostedRollSaga({
    ...sagaOptions,
    messageId: createDeterministicSaveId(saveId),
    messagePayload: {
      ...messagePayload,
      roll: {
        ...(roll || {}),
        respondsTo: { messageId: requestMessageId, saveId }
      }
    }
  });
}

/**
 * Consome custos de recursos (MP/HP) de habilidades e dá baixa no inventário de itens consumíveis.
 * Reutilizado por rolagens de dano/efeito e testes de resistência.
 * Fase 3.1 (V-05): MP/HP são descontados via deductActorResources (token da matriz GM/NPC,
 * nunca a ficha-matriz). A baixa de itens consumíveis continua no inventário da ficha,
 * pois tokens não possuem inventário próprio.
 */
export async function consumeCombatCosts({
  firestoreDb = db,
  realtimeDb = null,
  campaignId = null,
  campaign = null,
  user = null,
  character,
  actorToken = null,
  sceneId = null,
  itemsToConsume = [],
  updateCharacterResource,
  consumeCharacterItem = null,
  opId = null
}) {
  if (!character || !Array.isArray(itemsToConsume) || itemsToConsume.length === 0) {
    return { mpChanged: false, hpChanged: false, invChanged: false };
  }

  let mpCost = 0;
  let hpCost = 0;
  let mpChanged = false;
  let hpChanged = false;
  const itemCountsToConsume = new Map();
  let invChanged = false;

  for (const entry of itemsToConsume) {
    if (!entry) continue;

    if (entry.sourceType === "ability") {
      const costMp =
        Number(entry.costMp) ||
        (entry.cost?.resource === "mp" ? Number(entry.cost?.amount) || 0 : 0);
      const costHp =
        Number(entry.costHp) ||
        (entry.cost?.resource === "hp" ? Number(entry.cost?.amount) || 0 : 0);

      if (costMp > 0) {
        mpCost += costMp;
        mpChanged = true;
      }
      if (costHp > 0) {
        hpCost += costHp;
        hpChanged = true;
      }
    } else if (entry.sourceType === "item" && entry.consumeOnUse) {
      const targetItemId = entry.sourceId || entry.id;
      if (targetItemId) {
        itemCountsToConsume.set(
          targetItemId,
          (itemCountsToConsume.get(targetItemId) || 0) + 1
        );
      }
      invChanged = true;
    }
  }

  let deductedResource = false;
  if (mpChanged || hpChanged) {
    const deductRes = await deductActorResources({
      firestoreDb,
      realtimeDb,
      campaignId,
      campaign,
      user,
      character,
      actorToken,
      sceneId,
      costs: { mp: mpCost, hp: hpCost },
      updateCharacterResource,
      opId,
    });
    deductedResource = Boolean(deductRes?.deducted);
  }
  if (invChanged) {
    if (itemCountsToConsume.size > 0) {
      for (const [targetItemId, count] of itemCountsToConsume.entries()) {
        if (consumeCharacterItem && !opId) {
          await consumeCharacterItem(character.id, targetItemId, count);
        } else {
          await consumeItem({
            firestoreDb,
            campaignId: campaignId || character.campaignId,
            charId: character.id,
            itemId: targetItemId,
            amount: count,
            opId: opId ? `${opId}_item_${targetItemId}` : null
          });
        }
      }
    }
  }

  return {
    mpChanged: mpChanged && deductedResource,
    hpChanged: hpChanged && deductedResource,
    invChanged,
  };
}

async function assertMissingCharacterResolution({
  firestoreDb,
  campaignId,
  characterId,
  opId
}) {
  try {
    const snap = await getDoc(doc(firestoreDb, characterDocPath(campaignId, characterId)));
    if (snap.exists() && snap.data()?.isDeleted !== true) {
      throw new AppError(
        ERROR_CODES.INVALID_REFERENCE,
        "Ficha necessária para recuperar a saga ainda não está carregada.",
        { characterId, opId, transient: true }
      );
    }
    throw new AppError(
      ERROR_CODES.INVALID_REFERENCE,
      "Ficha da saga foi excluída ou não existe mais.",
      { characterId, opId }
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    const code = String(error?.code || "").toLowerCase();
    if (code === "permission-denied") {
      throw new AppError(
        ERROR_CODES.PERMISSION_DENIED,
        "Sem permissão para recuperar custo desta ficha.",
        { characterId, opId }
      );
    }
    throw new AppError(
      ERROR_CODES.INVALID_STATE,
      "Erro transitório ao verificar ficha da saga.",
      { characterId, opId, transient: true, cause: error }
    );
  }
}

/**
 * Reexecuta idempotentemente as sagas `pending` do próprio usuário ao iniciar/conectar (INT-03 / CMB-3).
 */
export async function recoverActorPendingSagas({
  firestoreDb = db,
  realtimeDb = null,
  campaignId,
  uid,
  isGM = false,
  campaign = null,
  user = null,
  allCharacters = [],
  liveTokens = [],
  characterIdFilter = null,
  activeSceneId = null,
  updateCharacterResource = null,
  consumeCharacterItem = null
}) {
  if (!campaignId || !uid) {
    return { recovered: [], failed: [] };
  }
  return recoverPendingOperations({
    firestoreDb,
    campaignId,
    uid,
    isGM,
    filterMessage: characterIdFilter
      ? (message) => {
          const costEntries = Array.isArray(message.roll?.costs)
            ? message.roll.costs
            : [];
          const costCharIds = costEntries
            .map((entry) => entry?.characterId)
            .filter(Boolean);
          if (costCharIds.length > 0) {
            return costCharIds.every((id) => id === characterIdFilter);
          }
          return message.sender?.characterId === characterIdFilter;
        }
      : null,
    executeRecoveryEffects: async (message) => {
      const opId = message.opId;
      const costEntries = Array.isArray(message.roll?.costs) ? message.roll.costs : [];
      const aggregatedResourceCosts = new Map();

      for (const entry of costEntries) {
        if (!entry || typeof entry !== "object") continue;
        const character = entry.characterId
          ? allCharacters.find((c) => c.id === entry.characterId) || null
          : null;
        if (entry.characterId && !character) {
          await assertMissingCharacterResolution({
            firestoreDb,
            campaignId,
            characterId: entry.characterId,
            opId
          });
        }
        if (!character) continue;
        const actorToken = entry.actorTokenId
          ? liveTokens.find((t) => t.id === entry.actorTokenId) || null
          : null;
        const sceneId = entry.sceneId || actorToken?.sceneId || null;
        const isNpcEntry = isGmTemplateCharacter(character, campaign, actorToken);

        if (entry.kind === "combat_items" && Array.isArray(entry.items)) {
          const hasNpcResourceCost =
            isNpcEntry &&
            entry.items.some(
              (item) =>
                item?.sourceType === "ability" &&
                (Number(item.costMp) > 0 ||
                  Number(item.costHp) > 0 ||
                  Number(item.cost?.amount) > 0)
            );
          if (hasNpcResourceCost && entry.actorTokenId && !actorToken) {
            const isPermanentMissing = Boolean(
              activeSceneId && sceneId && activeSceneId === sceneId
            );
            throw new AppError(
              ERROR_CODES.INVALID_REFERENCE,
              isPermanentMissing
                ? "Token NPC da saga foi removido da cena ativa."
                : "Token NPC necessário para recuperar a saga ainda não está disponível na cena.",
              {
                actorTokenId: entry.actorTokenId,
                sceneId,
                opId,
                ...(isPermanentMissing ? {} : { transient: true })
              }
            );
          }
          await consumeCombatCosts({
            firestoreDb,
            realtimeDb,
            campaignId,
            campaign,
            user: user || { uid },
            character,
            actorToken,
            sceneId,
            itemsToConsume: entry.items,
            updateCharacterResource,
            consumeCharacterItem,
            opId
          });
        } else if (entry.resource && Number(entry.amount) > 0) {
          if (isNpcEntry && entry.actorTokenId && !actorToken) {
            const isPermanentMissing = Boolean(
              activeSceneId && sceneId && activeSceneId === sceneId
            );
            throw new AppError(
              ERROR_CODES.INVALID_REFERENCE,
              isPermanentMissing
                ? "Token NPC da saga foi removido da cena ativa."
                : "Token NPC necessário para recuperar a saga ainda não está disponível na cena.",
              {
                actorTokenId: entry.actorTokenId,
                sceneId,
                opId,
                ...(isPermanentMissing ? {} : { transient: true })
              }
            );
          }
          const key = `${character.id}::${actorToken?.id || ""}::${sceneId || ""}`;
          const existing = aggregatedResourceCosts.get(key) || {
            character,
            actorToken,
            sceneId,
            costs: {}
          };
          existing.costs[entry.resource] =
            (existing.costs[entry.resource] || 0) + Number(entry.amount);
          aggregatedResourceCosts.set(key, existing);
        }
      }

      for (const bucket of aggregatedResourceCosts.values()) {
        await deductActorResources({
          firestoreDb,
          realtimeDb,
          campaignId,
          campaign,
          user: user || { uid },
          character: bucket.character,
          actorToken: bucket.actorToken,
          sceneId: bucket.sceneId,
          costs: bucket.costs,
          updateCharacterResource,
          opId
        });
      }
      return { replayedCount: costEntries.length };
    }
  });
}

export function createCombatEffectOpId() {
  return createId(ID_PREFIXES.OPERATION);
}

/**
 * GM-only effect command for message v2. The target comes exclusively from
 * the immutable message snapshot; UI selection can never redirect it.
 */
export async function applyCombatEffect({
  firestoreDb = db,
  realtimeDb = null,
  campaignId,
  user,
  message,
  opId = null,
  targetTokenId = null,
  baseValue,
  scaleMode = "full",
  customValue = null,
  effectType = "damage",
  manualModifiers = [],
  sourceCharacter = null,
  targetCharacter = null,
  targetToken = null
}) {
  assertClientUpToDate();
  if (!message?.id) {
    throw new AppError(ERROR_CODES.MISSING_REQUIRED_FIELD, "message.id is required.");
  }
  const messageTargets = Array.isArray(message.roll?.targets) ? message.roll.targets : [];
  const target = targetTokenId
    ? messageTargets.find((entry) => entry?.tokenId === targetTokenId) || null
    : messageTargets[0] || null;
  if (!target?.tokenId) {
    throw new AppError(
      ERROR_CODES.INVALID_REFERENCE,
      "A mensagem não contém um alvo de token."
    );
  }
  if (targetToken?.id && targetToken.id !== target.tokenId) {
    throw new AppError(ERROR_CODES.INVALID_REFERENCE, "Token alvo divergente da mensagem.");
  }
  const resolvedOpId = opId || createCombatEffectOpId();
  const computed = computeModifiedEffectValue({
    baseValue,
    scaleMode,
    customValue,
    effectType,
    sourceCharacter,
    targetCharacter,
    targetToken,
    manualModifiers
  });
  const resourceKey = computed.resourceKey || null;
  const appliedEffect = {
    effectType: computed.effectType,
    scaleMode,
    finalValue: computed.finalValue,
    targetTokenId: target.tokenId,
    targetLabel: target.label || targetCharacter?.name || targetToken?.label || "Alvo",
    appliedBy: user?.uid || null,
    at: serverTimestamp()
  };

  const msgRef = doc(firestoreDb, messageDocPath(campaignId, message.id));
  let authorityResult = { applied: false };

  if (resourceKey && computed.resourceDelta !== 0 && targetCharacter?.type === "pc") {
    const charRef = doc(firestoreDb, characterDocPath(campaignId, targetCharacter.id));
    const txOutcome = await runTransaction(firestoreDb, async (tx) => {
      const [charSnap, msgSnap] = await Promise.all([
        tx.get(charRef),
        tx.get(msgRef)
      ]);
      if (!charSnap.exists()) {
        throw new AppError(
          ERROR_CODES.INVALID_REFERENCE,
          "Ficha do alvo não encontrada.",
          { characterId: targetCharacter.id }
        );
      }
      if (!msgSnap.exists()) {
        throw new AppError(
          ERROR_CODES.INVALID_REFERENCE,
          "Mensagem de combate não encontrada.",
          { messageId: message.id }
        );
      }
      const msgData = msgSnap.data() || {};
      if (
        msgData.roll?.appliedEffects &&
        Object.hasOwn(msgData.roll.appliedEffects, resolvedOpId)
      ) {
        return {
          authorityResult: { applied: false, duplicate: true },
          duplicate: true
        };
      }

      const charData = charSnap.data() || {};
      const pruned = pruneRecentOps(
        charData.recentOps,
        resolvedOpId,
        systemClock.now()
      );
      let charResult = { applied: false, duplicate: true, resourceKey };
      if (!pruned.alreadyApplied) {
        const pool = charData.resources?.[resourceKey];
        const currentVal = Number(pool?.current ?? 0);
        const hasMax = typeof pool?.max === "number" && Number.isFinite(pool.max);
        const maxVal = hasMax ? pool.max : Number.POSITIVE_INFINITY;
        const nextVal = Math.max(0, Math.min(maxVal, currentVal + computed.resourceDelta));
        const nextRev =
          (Number.isInteger(charData.rev) ? charData.rev : Number(charData.rev) || 0) + 1;
        const charPatch =
          pool && typeof pool === "object"
            ? { [`resources.${resourceKey}.current`]: nextVal }
            : {
                [`resources.${resourceKey}`]: {
                  current: nextVal,
                  max: hasMax ? maxVal : Math.max(nextVal, 0)
                }
              };
        tx.update(charRef, {
          ...charPatch,
          recentOps: pruned.recentOps,
          rev: nextRev,
          updatedAt: serverTimestamp()
        });
        charResult = {
          applied: true,
          duplicate: false,
          rev: nextRev,
          resourceKey,
          previousValue: currentVal,
          value: nextVal
        };
      }

      tx.update(msgRef, {
        [`roll.appliedEffects.${resolvedOpId}`]: appliedEffect,
        updatedAt: serverTimestamp()
      });

      return { authorityResult: charResult, duplicate: false };
    });
    authorityResult = txOutcome.authorityResult;
    return {
      opId: resolvedOpId,
      duplicate: Boolean(txOutcome.duplicate),
      computed,
      authorityResult,
      appliedEffect
    };
  }

  if (resourceKey && computed.resourceDelta !== 0) {
    if (!targetToken || !target.sceneId) {
      throw new AppError(
        ERROR_CODES.INVALID_REFERENCE,
        "Segredo autoritativo do token alvo indisponível."
      );
    }
    authorityResult = await adjustTokenResource({
      ...(realtimeDb ? { realtimeDb } : {}),
      campaignId,
      sceneId: target.sceneId,
      token: targetToken,
      inHiddenBucket: Boolean(targetToken.inHiddenBucket || targetToken.hidden),
      resourceKey,
      delta: computed.resourceDelta,
      opId: resolvedOpId,
      user
    });
    if (authorityResult?.reason === "no_pool") {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        `O token alvo não possui ${resourceKey === "mp" ? "MP" : "HP"} configurado para receber este efeito.`,
        {
          tokenId: target.tokenId,
          resourceKey,
          reason: "no_pool"
        }
      );
    }
  }

  const msgDuplicate = await runTransaction(firestoreDb, async (tx) => {
    const msgSnap = await tx.get(msgRef);
    if (!msgSnap.exists()) {
      throw new AppError(
        ERROR_CODES.INVALID_REFERENCE,
        "Mensagem de combate não encontrada.",
        { messageId: message.id }
      );
    }
    const msgData = msgSnap.data() || {};
    if (
      msgData.roll?.appliedEffects &&
      Object.hasOwn(msgData.roll.appliedEffects, resolvedOpId)
    ) {
      return true;
    }
    tx.update(msgRef, {
      [`roll.appliedEffects.${resolvedOpId}`]: appliedEffect,
      updatedAt: serverTimestamp()
    });
    return false;
  });

  return {
    opId: resolvedOpId,
    duplicate: msgDuplicate,
    computed,
    authorityResult,
    appliedEffect
  };
}

/**
 * Instancia o token de uma ficha no centro da cena ativa no RTDB (v2).
 */
export async function spawnCharacterTokenToScene({
  campaignId,
  campaign,
  user,
  isGM,
  canEditCharacter,
  activeScene,
  char,
  spawnOptions = {},
  fog = null,
}) {
  if (!isGM && !canEditCharacter?.(char)) return null;
  return spawnCharacterToken({
    campaignId,
    campaign,
    scene: activeScene,
    char,
    user,
    isGM,
    canEditCharacter,
    spawnOptions,
    fog,
  });
}

/**
 * Sincroniza alterações feitas no Token (Tabuleiro) de volta para a Ficha (Firestore)
 * exclusivamente para personagens de jogadores (PCs). Tokens/fichas matrizes do Mestre permanecem isolados.
 * INT-06: sem `skipTokenSync` — a atualização da ficha (autoridade U3) projeta em todos os tokens do PC.
 */
export async function syncTokenUpdatesToCharacter({
  token,
  updatedFields = {},
  allCharacters = [],
  campaign,
  canEditCharacter,
  updateCharacter,
}) {
  if (!token?.characterId || !updatedFields || !updateCharacter) return;
  const char = allCharacters.find((c) => c.id === token.characterId);
  if (!char || !canEditCharacter?.(char)) return;

  if (isGmTemplateCharacter(char, campaign, token)) return;

  const charUpdates = {};

  if ("label" in updatedFields && updatedFields.label) {
    charUpdates.name = updatedFields.label;
  } else if ("name" in updatedFields && updatedFields.name) {
    charUpdates.name = updatedFields.name;
  }
  if (
    "defense" in updatedFields &&
    updatedFields.defense !== undefined &&
    updatedFields.defense !== null
  ) {
    charUpdates.defense = Number(updatedFields.defense);
  }
  if ("ringColor" in updatedFields && updatedFields.ringColor) {
    charUpdates.cardColor = updatedFields.ringColor;
  }

  for (const [resKey, curField, maxField, defaultMax] of [
    ["hp", "hpCurrent", "hpMax", 25],
    ["mp", "mpCurrent", "mpMax", 15],
  ]) {
    const hasBars =
      updatedFields.bars &&
      (curField in updatedFields.bars || maxField in updatedFields.bars);
    const hasFlat = curField in updatedFields || maxField in updatedFields;
    if (!hasBars && !hasFlat) continue;
    const srcObj = hasBars ? updatedFields.bars : updatedFields;
    const existingRes = char.resources?.[resKey];
    if (!existingRes) {
      const nextCurrent =
        curField in srcObj && srcObj[curField] !== null
          ? Number(srcObj[curField])
          : defaultMax;
      const nextMax =
        maxField in srcObj && srcObj[maxField] !== null
          ? Number(srcObj[maxField])
          : defaultMax;
      charUpdates[`resources.${resKey}`] = {
        current: Math.max(0, nextCurrent),
        max: Math.max(0, nextMax),
      };
      continue;
    }
    if (curField in srcObj && srcObj[curField] !== null) {
      charUpdates[`resources.${resKey}.current`] = Math.max(
        0,
        Number(srcObj[curField])
      );
    }
    if (maxField in srcObj && srcObj[maxField] !== null) {
      charUpdates[`resources.${resKey}.max`] = Math.max(
        0,
        Number(srcObj[maxField])
      );
    }
  }

  if ("showName" in updatedFields) {
    charUpdates["token.showName"] = updatedFields.showName !== false;
  }
  if ("sizeInCells" in updatedFields && updatedFields.sizeInCells) {
    charUpdates["token.sizeInCells"] = Math.max(
      1,
      Math.min(8, Number(updatedFields.sizeInCells) || 1)
    );
  }
  if ("image" in updatedFields && updatedFields.image && typeof updatedFields.image === "object") {
    const nextMediaId = updatedFields.image.mediaId || null;
    const nextUrl = nextMediaId ? null : updatedFields.image.url || null;
    charUpdates["token.image"] = {
      mediaId: nextMediaId,
      url: nextUrl,
    };
  } else if ("mediaId" in updatedFields || "externalUrl" in updatedFields) {
    const nextMediaId =
      "mediaId" in updatedFields
        ? updatedFields.mediaId || null
        : updatedFields.externalUrl
          ? null
          : char.token?.image?.mediaId || null;
    const nextUrl = nextMediaId
      ? null
      : "externalUrl" in updatedFields
        ? updatedFields.externalUrl || null
        : char.token?.image?.url || null;
    charUpdates["token.image"] = {
      mediaId: nextMediaId,
      url: nextUrl,
    };
  }

  if (Object.keys(charUpdates).length > 0) {
    await updateCharacter(char.id, charUpdates);
  }
}
