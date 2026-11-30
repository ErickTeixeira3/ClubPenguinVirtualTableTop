import { createContext, useContext } from "react";

export const CombatActionsContext = createContext(null);

export function useCombatActions() {
  const ctx = useContext(CombatActionsContext);
  if (!ctx) {
    throw new Error("useCombatActions deve ser usado dentro de CombatActionsProvider");
  }
  return ctx;
}
