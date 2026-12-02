import { createContext, useContext } from "react";

export const JournalSidebarContext = createContext(null);

export function useJournalSidebar() {
  const ctx = useContext(JournalSidebarContext);
  if (!ctx) {
    throw new Error(
      "useJournalSidebar deve ser usado dentro de JournalSidebarContext.Provider"
    );
  }
  return ctx;
}
