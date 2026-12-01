import { useCallback, useMemo } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCampaign } from "../contexts/CampaignContext";
import { useMembers } from "../contexts/MembersContext";
import { sendSkillPingChatMessage } from "../services/chatMessageService.js";
import { executeChatRollMessage } from "../services/combatService.js";

/**
 * Ações mínimas de escrita no chat para a janela destacada, sem assinar a coleção `messages`.
 */
export function useStandaloneChatActions() {
  const { user } = useAuth();
  const { campaignId, campaign, isGM } = useCampaign();
  const { myMember, membersByUid } = useMembers();

  const sendSkillPing = useCallback(
    async (params) =>
      sendSkillPingChatMessage({
        campaignId,
        campaign,
        user,
        member: myMember,
        membersByUid,
        ...params
      }),
    [campaignId, campaign, user, myMember, membersByUid]
  );

  const executeRoll = useCallback(
    async (params) =>
      executeChatRollMessage({
        campaignId,
        campaign,
        user,
        member: myMember,
        membersByUid,
        isGM,
        ...params
      }),
    [campaignId, campaign, user, myMember, membersByUid, isGM]
  );

  return useMemo(
    () => ({
      sendSkillPing,
      executeRoll
    }),
    [sendSkillPing, executeRoll]
  );
}
