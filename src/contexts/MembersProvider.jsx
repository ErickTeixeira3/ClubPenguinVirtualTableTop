import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCachedMediaSync, getMediaDataUrl } from "../services/mediaService.js";
import * as memberService from "../services/memberService.js";
import { notifyError } from "../services/notificationService.js";
import * as profileService from "../services/profileService.js";
import { useAuth } from "./AuthContext.js";
import { useCampaign } from "./CampaignContext.js";
import { MembersContext } from "./MembersContext.js";

export default function MembersProvider({ children }) {
  const { user } = useAuth();
  const { campaignId, campaign, isRealGM } = useCampaign();

  const [membersState, setMembersState] = useState({
    sessionKey: null,
    items: [],
    error: ""
  });
  const [invitesState, setInvitesState] = useState({
    sessionKey: null,
    items: []
  });
  const [resolvedAvatars, setResolvedAvatars] = useState({});
  const avatarRequestsRef = useRef(new Set());
  const pendingAvatarAttemptedRef = useRef(new Set());
  const mountedRef = useRef(true);
  const activeKeyRef = useRef(null);
  const resolvedAvatarsRef = useRef(resolvedAvatars);

  const uid = user?.uid || null;
  const campaignReady = Boolean(campaign);
  const gmId = campaign?.gmId || null;
  const activeKey = uid && campaignId && campaignReady ? `${uid}:${campaignId}` : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeKeyRef.current = activeKey;
  }, [activeKey]);

  useEffect(() => {
    resolvedAvatarsRef.current = resolvedAvatars;
  }, [resolvedAvatars]);

  useEffect(() => {
    if (!activeKey) return undefined;

    return memberService.subscribeMembers({
      campaignId,
      onData: (list) => {
        setMembersState({
          sessionKey: activeKey,
          items: list,
          error: ""
        });
      },
      onError: (err) => {
        const msg = err?.message || "Erro ao carregar membros da campanha.";
        setMembersState({
          sessionKey: activeKey,
          items: [],
          error: msg
        });
        notifyError(err, "Erro ao carregar membros da campanha.");
      }
    });
  }, [activeKey, campaignId]);

  useEffect(() => {
    if (!activeKey || !isRealGM) return undefined;

    return memberService.subscribeInvites({
      campaignId,
      onData: (list) => {
        setInvitesState({
          sessionKey: activeKey,
          items: list
        });
      },
      onError: (err) => {
        notifyError(err, "Erro ao carregar convites da campanha.");
      }
    });
  }, [activeKey, campaignId, isRealGM]);

  const members = useMemo(
    () => (activeKey && membersState.sessionKey === activeKey ? membersState.items : []),
    [activeKey, membersState]
  );

  const invites = useMemo(
    () =>
      activeKey && isRealGM && invitesState.sessionKey === activeKey
        ? invitesState.items
        : [],
    [activeKey, isRealGM, invitesState]
  );

  // Resolve avatares em cache / Firestore media em paralelo sem cancelar buscas em voo (FUN-9)
  useEffect(() => {
    if (!activeKey || members.length === 0) return;

    const reqActiveKey = activeKey;
    const syncBatch = {};

    for (const member of members) {
      const mediaId = member?.avatar?.mediaId;
      if (!mediaId) continue;
      const cacheKey = `${campaignId}:${mediaId}`;
      if (
        resolvedAvatarsRef.current[cacheKey] ||
        avatarRequestsRef.current.has(cacheKey)
      ) {
        continue;
      }
      const syncUrl = getCachedMediaSync(campaignId, mediaId);
      if (syncUrl) {
        syncBatch[cacheKey] = syncUrl;
        continue;
      }

      avatarRequestsRef.current.add(cacheKey);
      getMediaDataUrl(mediaId, campaignId)
        .then((dataUrl) => {
          if (mountedRef.current && activeKeyRef.current === reqActiveKey && dataUrl) {
            setResolvedAvatars((prev) =>
              prev[cacheKey] === dataUrl ? prev : { ...prev, [cacheKey]: dataUrl }
            );
          }
        })
        .catch((err) => {
          if (mountedRef.current && activeKeyRef.current === reqActiveKey) {
            notifyError(err, "Não foi possível carregar o avatar do membro.");
          }
        })
        .finally(() => {
          avatarRequestsRef.current.delete(cacheKey);
        });
    }

    if (Object.keys(syncBatch).length > 0) {
      Promise.resolve().then(() => {
        if (!mountedRef.current || activeKeyRef.current !== reqActiveKey) return;
        setResolvedAvatars((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [key, url] of Object.entries(syncBatch)) {
            if (next[key] !== url) {
              next[key] = url;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      });
    }
  }, [activeKey, campaignId, members]);

  const myMember = useMemo(
    () => (uid ? members.find((m) => m.uid === uid) || null : null),
    [members, uid]
  );

  // Envia avatar pendente do cadastro somente após o usuário virar membro na campanha
  useEffect(() => {
    if (!activeKey || !myMember) return;
    if (pendingAvatarAttemptedRef.current.has(activeKey)) return;
    pendingAvatarAttemptedRef.current.add(activeKey);

    profileService
      .migratePendingAvatar({
        campaignId,
        uid,
        currentMember: myMember
      })
      .then((res) => {
        if (res?.avatar?.mediaId && res?.uploadedDataUrl) {
          const cacheKey = `${campaignId}:${res.avatar.mediaId}`;
          setResolvedAvatars((prev) => ({
            ...prev,
            [cacheKey]: res.uploadedDataUrl
          }));
        }
      })
      .catch((err) => {
        notifyError(err, "Falha ao enviar a foto de cadastro.");
      });
  }, [activeKey, campaignId, uid, myMember]);

  const scopedResolvedAvatars = useMemo(() => {
    const out = {};
    const prefix = `${campaignId}:`;
    for (const [k, url] of Object.entries(resolvedAvatars)) {
      if (k.startsWith(prefix)) {
        out[k.slice(prefix.length)] = url;
      }
    }
    for (const member of members) {
      const mediaId = member?.avatar?.mediaId;
      if (mediaId && !out[mediaId]) {
        const syncUrl = getCachedMediaSync(campaignId, mediaId);
        if (syncUrl) {
          out[mediaId] = syncUrl;
        }
      }
    }
    return out;
  }, [campaignId, resolvedAvatars, members]);

  const membersByUid = useMemo(() => {
    const map = {};
    for (const member of members) {
      if (member?.uid) {
        map[member.uid] = member;
      }
    }
    return map;
  }, [members]);

  const memberAvatarsByUid = useMemo(() => {
    const map = {};
    for (const member of members) {
      if (!member?.uid) continue;
      const mediaId = member.avatar?.mediaId || null;
      const externalUrl = member.avatar?.url || null;
      map[member.uid] =
        (mediaId ? scopedResolvedAvatars[mediaId] || null : null) ||
        externalUrl ||
        null;
    }
    return map;
  }, [members, scopedResolvedAvatars]);

  const myAvatarUrl = uid ? memberAvatarsByUid[uid] || null : null;

  const inviteMember = useCallback(
    async ({ email, defaultDisplayName }) => {
      if (!isRealGM || !campaignId) return null;
      try {
        return await memberService.inviteMember({
          campaignId,
          email,
          defaultDisplayName
        });
      } catch (err) {
        notifyError(err, "Erro ao enviar convite.");
        throw err;
      }
    },
    [isRealGM, campaignId]
  );

  const revokeMember = useCallback(
    async (targetUid) => {
      if (!isRealGM || !campaignId) return null;
      try {
        return await memberService.revokeMember({
          campaignId,
          targetUid,
          currentGmId: gmId
        });
      } catch (err) {
        notifyError(err, "Erro ao remover membro.");
        throw err;
      }
    },
    [isRealGM, campaignId, gmId]
  );

  const revokeInvite = useCallback(
    async (email) => {
      if (!isRealGM || !campaignId) return null;
      try {
        return await memberService.revokeInvite({
          campaignId,
          email,
          currentGmId: gmId
        });
      } catch (err) {
        notifyError(err, "Erro ao remover convite.");
        throw err;
      }
    },
    [isRealGM, campaignId, gmId]
  );

  const updateMyProfile = useCallback(
    async (params) => {
      if (!uid || !campaignId) return null;
      try {
        const res = await profileService.updateMemberProfile({
          campaignId,
          uid,
          currentMember: myMember,
          ...params
        });
        if (res?.avatar?.mediaId && res?.uploadedDataUrl) {
          const cacheKey = `${campaignId}:${res.avatar.mediaId}`;
          setResolvedAvatars((prev) => ({
            ...prev,
            [cacheKey]: res.uploadedDataUrl
          }));
        }
        return res;
      } catch (err) {
        notifyError(err, "Erro ao atualizar perfil.");
        throw err;
      }
    },
    [uid, campaignId, myMember]
  );

  const compressAvatarFile = useCallback(
    (file) => profileService.compressAvatarFile(file),
    []
  );

  const membersError =
    activeKey && membersState.sessionKey === activeKey ? membersState.error : "";

  const value = useMemo(
    () => ({
      members,
      membersByUid,
      resolvedAvatars: scopedResolvedAvatars,
      memberAvatarsByUid,
      invites,
      membersError,
      myMember,
      myAvatarUrl,
      inviteMember,
      revokeMember,
      revokeInvite,
      updateMyProfile,
      compressAvatarFile
    }),
    [
      members,
      membersByUid,
      scopedResolvedAvatars,
      memberAvatarsByUid,
      invites,
      membersError,
      myMember,
      myAvatarUrl,
      inviteMember,
      revokeMember,
      revokeInvite,
      updateMyProfile,
      compressAvatarFile
    ]
  );

  return (
    <MembersContext.Provider value={value}>{children}</MembersContext.Provider>
  );
}
