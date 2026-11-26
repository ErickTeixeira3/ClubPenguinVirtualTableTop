import { DEFAULT_MOVEMENT_BUDGET_METERS } from "../../domain/constants.js";
import {
  evaluateActorAct,
  evaluateActorMove,
  findCombatantByActor,
  getActiveCombatant,
  isActorTurn,
  normalizeCombatState
} from "./turnState.js";

/**
 * Interface de politica de Modo de Turno (U1 — comportamento congelado).
 * Isola o tabuleiro e acoes de combate de `state/turn`, permitindo trocar a
 * implementacao futura sem reescrever componentes.
 */
export function createFrozenTurnPolicy({
  turnState = null,
  combatState = null,
  isRealGM = undefined,
  viewAsPlayer = false,
  isGM = undefined,
  onConsumeMovement = null,
  onConsumeAction = null
} = {}) {
  const state = normalizeCombatState(turnState ?? combatState);
  const effectiveIsGM =
    isGM !== undefined
      ? Boolean(isGM)
      : Boolean(isRealGM) && !viewAsPlayer;
  const realGM = isRealGM !== undefined ? Boolean(isRealGM) : effectiveIsGM;
  const activeCombatant = getActiveCombatant(state);

  const canMove = (actorRef, distanceMeters = 0, options = {}) =>
    evaluateActorMove(state, actorRef, distanceMeters, {
      isGM: options.isGM ?? effectiveIsGM
    });
  const canAct = (actorRef, actionKind = "active", options = {}) =>
    evaluateActorAct(state, actorRef, actionKind, {
      isGM: options.isGM ?? effectiveIsGM,
      isFollowUp: options.isFollowUp ?? false
    });
  const shouldConsumeAction = (actorRef, actCheck, options = {}) =>
    Boolean(
      state.active &&
        realGM &&
        actorRef &&
        actCheck?.budgetField &&
        !options?.isFollowUp
    );

  return Object.freeze({
    isActive: state.active,
    turnState: state,
    combatState: state,
    activeCombatant,
    canMove,
    canAct,
    canActorMove: canMove,
    canActorAct: canAct,
    isActorTurn(actorRef) {
      return isActorTurn(state, actorRef);
    },
    findCombatant(actorRef) {
      return findCombatantByActor(state, actorRef);
    },
    shouldConsumeAction,
    consumeMovement(actorRef, distanceMeters) {
      if (
        state.active &&
        realGM &&
        typeof onConsumeMovement === "function" &&
        distanceMeters > 0
      ) {
        return onConsumeMovement(actorRef, distanceMeters);
      }
      return null;
    },
    consumeAction(actorRef, actionKind = "active", options = {}) {
      if (typeof onConsumeAction !== "function") {
        return null;
      }
      if (options?.actCheck !== undefined) {
        if (!shouldConsumeAction(actorRef, options.actCheck, options)) {
          return null;
        }
      } else if (!state.active || !realGM || options?.isFollowUp) {
        return null;
      }
      return onConsumeAction(actorRef, actionKind);
    }
  });
}

export function createPermissiveTurnPolicy() {
  const state = normalizeCombatState(null);
  const canMove = (_actorRef, distanceMeters = 0) => ({
    allowed: true,
    reason: null,
    remainingMeters: DEFAULT_MOVEMENT_BUDGET_METERS,
    nextMovementUsedMeters: Math.max(0, Number(distanceMeters) || 0),
    combatant: null
  });
  const canAct = () => ({
    allowed: true,
    reason: null,
    budgetField: null,
    combatant: null
  });

  return Object.freeze({
    isActive: false,
    turnState: state,
    combatState: state,
    activeCombatant: null,
    canMove,
    canAct,
    canActorMove: canMove,
    canActorAct: canAct,
    isActorTurn() {
      return true;
    },
    findCombatant() {
      return null;
    },
    shouldConsumeAction() {
      return false;
    },
    consumeMovement() {
      return null;
    },
    consumeAction() {
      return null;
    }
  });
}
