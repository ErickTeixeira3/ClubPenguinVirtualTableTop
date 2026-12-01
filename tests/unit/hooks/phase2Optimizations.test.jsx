// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb } from "../../support/fakeFirebase.js";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const state = vi.hoisted(() => ({
  auth: { user: { uid: "p1", displayName: "Pinguim Um" } },
  campaign: {
    campaignId: "camp1",
    campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
    isGM: false,
    isRealGM: false
  },
  cachedDataUrls: new Map(),
  cachedMetadata: new Map(),
  getMediaDataUrlMock: vi.fn(),
  getMediaMetadataMock: vi.fn(),
  membersFeedCb: null,
  saveRequestsCb: null,
  savingThrowResponseExistsMock: vi.fn(),
  notifyErrorMock: vi.fn()
}));

vi.mock("firebase/firestore", async () => (await import("../../support/fakeFirebase.js")).firestoreModule);
vi.mock("firebase/database", async () => (await import("../../support/fakeFirebase.js")).databaseModule);
vi.mock("../../../src/infra/firebase.js", async () => (await import("../../support/fakeFirebase.js")).appModule);

vi.mock("../../../src/contexts/AuthContext", () => ({
  useAuth: () => state.auth
}));
vi.mock("../../../src/contexts/AuthContext.js", () => ({
  useAuth: () => state.auth
}));
vi.mock("../../../src/contexts/CampaignContext", () => ({
  useCampaign: () => state.campaign
}));
vi.mock("../../../src/contexts/CampaignContext.js", () => ({
  useCampaign: () => state.campaign
}));

vi.mock("../../../src/services/notificationService.js", () => ({
  notifyError: state.notifyErrorMock
}));

vi.mock("../../../src/services/runtimeConfigService.js", () => ({
  assertClientUpToDate: vi.fn()
}));

vi.mock("../../../src/services/mediaService.js", () => ({
  DEFAULT_CAMPAIGN_ID: "main-table",
  getCachedMediaSync: (campaignId, mediaId) =>
    state.cachedDataUrls.get(`${campaignId}:${mediaId}`) || null,
  getCachedMediaMetadataSync: (mediaId, campaignId) =>
    state.cachedMetadata.get(`${campaignId}:${mediaId}`) || null,
  getMediaDataUrl: (...args) => state.getMediaDataUrlMock(...args),
  getMediaMetadata: (...args) => state.getMediaMetadataMock(...args),
  grantMediaAudience: vi.fn(async () => ({ updated: true })),
  uploadCompressedMedia: vi.fn(async () => ({ mediaId: "med_up" }))
}));

vi.mock("../../../src/services/memberService.js", () => ({
  subscribeMembers: ({ onData }) => {
    state.membersFeedCb = onData;
    return () => {};
  },
  subscribeInvites: () => () => {},
  inviteMember: vi.fn(),
  revokeMember: vi.fn(),
  revokeInvite: vi.fn()
}));

vi.mock("../../../src/services/profileService.js", () => ({
  migratePendingAvatar: vi.fn(async () => null),
  updateMemberProfile: vi.fn(),
  compressAvatarFile: vi.fn()
}));

vi.mock("../../../src/services/chatMessageService.js", () => ({
  subscribeCharacterSavingThrowRequests: ({ onData }) => {
    state.saveRequestsCb = onData;
    return () => {};
  },
  savingThrowResponseExists: (...args) => state.savingThrowResponseExistsMock(...args)
}));

vi.mock("../../../src/hooks/useFolders", () => ({
  useFolders: () => ({ folders: [], setFolders: vi.fn() })
}));

const { useMediaUrl } = await import("../../../src/hooks/useMediaUrl.js");
const { useCharacters } = await import("../../../src/hooks/useCharacters.js");
const { useCharacterSavingThrows } = await import("../../../src/hooks/useCharacterSavingThrows.js");
const MembersProvider = (await import("../../../src/contexts/MembersProvider.jsx")).default;
const { useMembers } = await import("../../../src/contexts/MembersContext.js");

beforeEach(() => {
  resetFakeDb();
  state.cachedDataUrls.clear();
  state.cachedMetadata.clear();
  state.getMediaDataUrlMock.mockReset();
  state.getMediaMetadataMock.mockReset();
  state.savingThrowResponseExistsMock.mockReset();
  state.notifyErrorMock.mockReset();
  state.membersFeedCb = null;
  state.saveRequestsCb = null;
  state.auth = { user: { uid: "p1", displayName: "Pinguim Um" } };
  state.campaign = {
    campaignId: "camp1",
    campaign: { id: "camp1", gmId: "gm1", activeSceneId: "sc1" },
    isGM: false,
    isRealGM: false
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Fase 2 — Otimizações Spark, Cache e Estado Paralelo", () => {
  it("CUS-2: useMediaUrl só busca metadados quando includeMetadata: true", async () => {
    state.cachedDataUrls.set("camp1:med_scene", "data:image/webp;base64,CACHED");
    state.getMediaMetadataMock.mockResolvedValue({
      mediaId: "med_scene",
      byteLength: 4096,
      formattedSize: "4.0 KB"
    });

    // Padrão (includeMetadata = false): acerta cache e não chama getMediaMetadata
    const { result: defaultResult } = renderHook(() =>
      useMediaUrl("med_scene", null, "camp1")
    );
    expect(defaultResult.current.url).toBe("data:image/webp;base64,CACHED");
    expect(defaultResult.current.metadata).toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(state.getMediaMetadataMock).not.toHaveBeenCalled();

    // Opt-in (includeMetadata = true, ex: SceneList): busca metadados quando faltantes em memória
    const { result: metaResult } = renderHook(() =>
      useMediaUrl("med_scene", null, "camp1", { includeMetadata: true })
    );
    await waitFor(() => {
      expect(metaResult.current.metadata?.formattedSize).toBe("4.0 KB");
    });
    expect(state.getMediaMetadataMock).toHaveBeenCalledTimes(1);
    expect(state.getMediaMetadataMock).toHaveBeenCalledWith("med_scene", "camp1");
  });

  it("CUS-4: useCharacters com boardTokensRef projeta token PC sem chamar rtdbGet", async () => {
    const firestoreModule = (await import("../../support/fakeFirebase.js")).firestoreModule;
    const databaseModule = (await import("../../support/fakeFirebase.js")).databaseModule;
    const rtdbGetSpy = vi.spyOn(databaseModule, "get");
    const rtdbUpdateSpy = vi.spyOn(databaseModule, "update");
    vi.spyOn(firestoreModule, "updateDoc");

    fakeDb.collections.set("campaigns/camp1/characters", [
      {
        id: "char_pc1",
        campaignId: "camp1",
        type: "pc",
        name: "Pinguim",
        ownerId: "p1",
        visibleTo: ["p1"],
        editableBy: ["p1"],
        cardColor: "#112233",
        resources: { hp: { current: 20, max: 25 }, mp: { current: 10, max: 15 } },
        avatar: { mediaId: null, url: null },
        token: { image: { mediaId: null, url: null }, sizeInCells: 1, showName: true },
        rev: 1,
        isDeleted: false
      }
    ]);

    const boardTokensRef = {
      current: {
        publicTokens: [
          {
            id: "tok_pc1",
            kind: "pc",
            characterId: "char_pc1",
            ownerId: "p1",
            controlledBy: { p1: true },
            rev: 1
          }
        ],
        hiddenTokens: []
      }
    };

    const { result } = renderHook(() => useCharacters({ boardTokensRef }));
    await act(async () => {
      await Promise.resolve();
    });

    rtdbGetSpy.mockClear();
    rtdbUpdateSpy.mockClear();

    await act(async () => {
      await result.current.renameCharacter("char_pc1", "Pinguim Renomeado");
    });

    expect(rtdbGetSpy).not.toHaveBeenCalled();
    expect(rtdbUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "vtt_realtime/camp1/tokens/sc1/tok_pc1"
      }),
      expect.objectContaining({
        label: "Pinguim Renomeado",
        rev: 2
      })
    );
  });

  it("FUN-9: MembersProvider carrega avatares em paralelo sem cancelar em voo e limpa ref em falha", async () => {
    const d1 = createDeferred();
    const d2 = createDeferred();
    const dFail = createDeferred();
    state.getMediaDataUrlMock.mockImplementation((mediaId) => {
      if (mediaId === "med_1") return d1.promise;
      if (mediaId === "med_2") return d2.promise;
      if (mediaId === "med_err") return dFail.promise;
      return Promise.resolve("data:image/webp;base64,RETRY_OK");
    });

    const { result } = renderHook(() => useMembers(), {
      wrapper: MembersProvider
    });

    act(() => {
      state.membersFeedCb?.([
        { uid: "u1", displayName: "Um", avatar: { mediaId: "med_1", url: null } },
        { uid: "u2", displayName: "Dois", avatar: { mediaId: "med_2", url: null } },
        { uid: "u3", displayName: "Três", avatar: { mediaId: "med_err", url: null } }
      ]);
    });

    expect(state.getMediaDataUrlMock).toHaveBeenCalledTimes(3);

    // Resolve o 1º antes do 2º: não deve cancelar o 2º nem re-disparar
    await act(async () => {
      d1.resolve("data:image/webp;base64,AV1");
      await Promise.resolve();
    });
    expect(result.current.memberAvatarsByUid.u1).toBe("data:image/webp;base64,AV1");

    await act(async () => {
      d2.resolve("data:image/webp;base64,AV2");
      await Promise.resolve();
    });
    expect(result.current.memberAvatarsByUid.u2).toBe("data:image/webp;base64,AV2");

    // Falha no 3º notifica erro e libera avatarRequestsRef para nova tentativa
    await act(async () => {
      dFail.reject(new Error("Falha temporária"));
      await Promise.resolve();
    });
    expect(state.notifyErrorMock).toHaveBeenCalledTimes(1);

    state.getMediaDataUrlMock.mockImplementationOnce(async () => "data:image/webp;base64,AV3");
    act(() => {
      state.membersFeedCb?.([
        { uid: "u1", displayName: "Um", avatar: { mediaId: "med_1", url: null } },
        { uid: "u2", displayName: "Dois", avatar: { mediaId: "med_2", url: null } },
        { uid: "u3", displayName: "Três", avatar: { mediaId: "med_err", url: null } }
      ]);
    });

    await waitFor(() => {
      expect(result.current.memberAvatarsByUid.u3).toBe("data:image/webp;base64,AV3");
    });
  });

  it("FUN-9: useCharacterSavingThrows não cancela verificação paralela quando outro save é marcado como respondido", async () => {
    const dSave1 = createDeferred();
    const dSave2 = createDeferred();
    state.savingThrowResponseExistsMock.mockImplementation(({ saveId }) => {
      if (saveId === "save_1") return dSave1.promise;
      if (saveId === "save_2") return dSave2.promise;
      return Promise.resolve(false);
    });

    const { result } = renderHook(() => useCharacterSavingThrows("char_1"));

    act(() => {
      state.saveRequestsCb?.([
        { id: "m1", roll: { savingThrowRequest: { id: "save_1" } } },
        { id: "m2", roll: { savingThrowRequest: { id: "save_2" } } }
      ]);
    });

    expect(state.savingThrowResponseExistsMock).toHaveBeenCalledTimes(2);

    // Marca save_1 durante a verificação de save_2 (altera answeredSaveIds)
    act(() => {
      result.current.markSaveAnswered("save_1");
    });

    await act(async () => {
      dSave1.resolve(true);
      dSave2.resolve(true);
      await Promise.resolve();
    });

    expect(result.current.answeredSaveIds.has("save_1")).toBe(true);
    expect(result.current.answeredSaveIds.has("save_2")).toBe(true);
  });
});
