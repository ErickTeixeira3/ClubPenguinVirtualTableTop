import { createContext, useContext } from "react";

export const CampaignContext = createContext(null);

export function useCampaign() {
  const context = useContext(CampaignContext);
  if (!context) {
    throw new Error("useCampaign deve ser utilizado dentro de um CampaignProvider");
  }
  return context;
}
