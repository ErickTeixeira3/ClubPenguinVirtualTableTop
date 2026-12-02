import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  fromTurnStateDoc,
  toTurnStateDoc,
  validateTurnState
} from "../domain/models/turnState.js";
import {
  advanceTurnInState,
  consumeActionInState,
  consumeMovementInState,
  createCombatantEntry,
  normalizeCombatState,
  regressTurnInState,
  sortTurnOrder
} from "../engines/turn/index.js";
import { db } from "../infra/firebase.js";
import { turnStateDocPath } from "../infra/firestorePaths.js";
import { assertClientUpToDate } from "./runtimeConfigService.js";

/**
 * Assina `campaigns/{c}/state/turn`. Quando o documento não existe, emite o estado padrão inativo.
 */
export function subscribeTurnState({
  campaignId,
  firestoreDb = db,
  onData,
  onError
}) {
  if (!campaignId) return () => {};
  const turnRef = doc(firestoreDb, turnStateDocPath(campaignId));
  return onSnapshot(
    turnRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onData?.(fromTurnStateDoc(null));
        return;
      }
      onData?.(fromTurnStateDoc(snapshot.data() || null));
    },
    (err) => {
      onError?.(err);
    }
  );
}

/**
 * Persiste o estado normalizado de turno em `campaigns/{c}/state/turn`.
 */
export async function persistTurnState(
  campaignId,
  turnState,
  { firestoreDb = db } = {}
) {
  if (!campaignId) return null;
  assertClientUpToDate();
  const normalized = normalizeCombatState(turnState);
  const check = validateTurnState(normalized);
  if (!check.ok) {
    throw check.errors[0];
  }
  await setDoc(doc(firestoreDb, turnStateDocPath(campaignId)), {
    campaignId,
    ...toTurnStateDoc(normalized),
    updatedAt: serverTimestamp()
  });
  return normalized;
}

export async function startTurnCombat({
  campaignId,
  tokens = [],
  allCharacters = [],
  initialTurnOrder = null,
  firestoreDb = db
}) {
  if (!campaignId) return null;

  const builtOrder =
    Array.isArray(initialTurnOrder) && initialTurnOrder.length > 0
      ? sortTurnOrder(initialTurnOrder)
      : sortTurnOrder(
          tokens
            .filter((t) => (t?.layer || "tokens") === "tokens")
            .map((tok) => {
              const linkedChar = tok.characterId
                ? allCharacters.find((c) => c.id === tok.characterId) || null
                : null;
              return createCombatantEntry({
                token: tok,
                character: linkedChar,
                initiative: 0
              });
            })
        );

  const nextState = normalizeCombatState({
    active: true,
    round: 1,
    activeTurnIndex: 0,
    lockMovementOutsideTurn: true,
    lockActionsOutsideTurn: true,
    turnOrder: builtOrder
  });

  return persistTurnState(campaignId, nextState, { firestoreDb });
}

export async function stopTurnCombat(
  campaignId,
  currentTurnState = null,
  { firestoreDb = db } = {}
) {
  const current = normalizeCombatState(currentTurnState);
  return persistTurnState(
    campaignId,
    {
      ...current,
      active: false,
      round: 1,
      activeTurnIndex: 0,
      turnOrder: []
    },
    { firestoreDb }
  );
}

export async function advanceCampaignTurn(
  campaignId,
  currentTurnState,
  { firestoreDb = db } = {}
) {
  const next = advanceTurnInState(currentTurnState);
  return persistTurnState(campaignId, next, { firestoreDb });
}

export async function regressCampaignTurn(
  campaignId,
  currentTurnState,
  { firestoreDb = db } = {}
) {
  const next = regressTurnInState(currentTurnState);
  return persistTurnState(campaignId, next, { firestoreDb });
}

export async function consumeCampaignTurnMovement(
  campaignId,
  currentTurnState,
  actorRef,
  distanceMeters,
  { firestoreDb = db } = {}
) {
  const next = consumeMovementInState(currentTurnState, actorRef, distanceMeters);
  return persistTurnState(campaignId, next, { firestoreDb });
}

export async function consumeCampaignTurnAction(
  campaignId,
  currentTurnState,
  actorRef,
  actionKind,
  { firestoreDb = db } = {}
) {
  const next = consumeActionInState(currentTurnState, actorRef, actionKind);
  return persistTurnState(campaignId, next, { firestoreDb });
}
