import { useMemo } from "react";
import { createFrozenTurnPolicy } from "../engines/turn/index.js";
import { TurnPolicyContext } from "./TurnPolicyContext.js";

/**
 * Provedor da política de Modo de Turno (U1 — comportamento congelado).
 * Aceita uma `policy` injetada para testes ou constrói a política congelada a partir de `state/turn`.
 */
export default function TurnPolicyProvider({
  turnState = null,
  combatState = null,
  isRealGM = undefined,
  viewAsPlayer = false,
  isGM = undefined,
  onConsumeMovement = null,
  onConsumeAction = null,
  policy = null,
  children
}) {
  const effectiveState = turnState ?? combatState;
  const value = useMemo(() => {
    if (policy) return policy;
    return createFrozenTurnPolicy({
      turnState: effectiveState,
      isRealGM,
      viewAsPlayer,
      isGM,
      onConsumeMovement,
      onConsumeAction
    });
  }, [
    policy,
    effectiveState,
    isRealGM,
    viewAsPlayer,
    isGM,
    onConsumeMovement,
    onConsumeAction
  ]);

  return (
    <TurnPolicyContext.Provider value={value}>
      {children}
    </TurnPolicyContext.Provider>
  );
}
