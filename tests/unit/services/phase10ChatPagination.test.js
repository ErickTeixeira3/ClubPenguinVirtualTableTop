// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb } from "../../support/fakeFirebase.js";

const mockAuthState = vi.hoisted(() => ({
  user: { uid: "gm1", displayName: "Mestre", email: "gm@test.com" }
}));
const mockCampaignState = vi.hoisted(() => ({
  campaignId: "camp1",
  campaign: { id: "camp1", gmId: "gm1", name: "Mesa" },
  isRealGM: true,
  isGM: true
}));
const mockMembersState = vi.hoisted(() => ({
  membersByUid: { gm1: { uid: "gm1", displayName: "Mestre", avatar: { mediaId: null, url: null } } },
  myMember: { uid: "gm1", displayName: "Mestre", avatar: { mediaId: null, url: null } }
}));
const mockNotifications = vi.hoisted(() => ({
  notifyError: vi.fn()
}));

const { firestoreModule } = await import("../../support/fakeFirebase.js");
const querySpy = vi.fn((...args) => firestoreModule.query(...args));
const whereSpy = vi.fn((...args) => firestoreModule.where(...args));
const orderBySpy = vi.fn((...args) => firestoreModule.orderBy(...args));
const getDocSpy = vi.fn((...args) => firestoreModule.getDoc(...args));
const getDocsSpy = vi.fn((...args) => firestoreModule.getDocs(...args));
const updateDocSpy = vi.fn((...args) => firestoreModule.updateDoc(...args));

let liveSnapshotListener = null;

vi.mock("firebase/firestore", () => ({
  ...firestoreModule,
  query: querySpy,
  where: whereSpy,
  orderBy: orderBySpy,
  getDoc: getDocSpy,
  getDocs: getDocsSpy,
  updateDoc: updateDocSpy,
  onSnapshot: (queryOrRef, onNext, onError) => {
    fakeDb.snapshotQueries.push(queryOrRef);
    liveSnapshotListener = { queryOrRef, onNext, onError };
    const converter = queryOrRef?.converter || queryOrRef?.colRef?.converter || null;
    const docs = (fakeDb.collections.get("campaigns/camp1/messages") || []).map((item) => {
      const snap = {
        id: item.id,
        ref: { kind: "doc", id: item.id, path: `campaigns/camp1/messages/${item.id}` },
        data: () => item
      };
      return converter?.fromFirestore
        ? { ...snap, data: () => converter.fromFirestore(snap) }
        : snap;
    });
    onNext({ docs, size: docs.length, docChanges: () => docs, metadata: { fromCache: false } });
    return () => {
      liveSnapshotListener = null;
    };
  }
}));

vi.mock("../../../src/infra/firebase.js", () => ({
  db: {},
  rtdb: {},
  auth: { currentUser: null },
  DEFAULT_CAMPAIGN_ID: "main-table"
}));

vi.mock("../../../src/contexts/AuthContext", () => ({
  useAuth: () => mockAuthState
}));
vi.mock("../../../src/contexts/CampaignContext", () => ({
  useCampaign: () => mockCampaignState
}));
vi.mock("../../../src/contexts/MembersContext", () => ({
  useMembers: () => mockMembersState
}));
vi.mock("../../../src/services/notificationService.js", () => ({
  notifyError: mockNotifications.notifyError
}));
vi.mock("../../../src/services/runtimeConfigService.js", () => ({
  assertClientUpToDate: () => {}
}));

const chatService = await import("../../../src/services/chatMessageService.js");
const { useChatRolls } = await import("../../../src/hooks/useChatRolls.js");

function makeMsg(seq, visibility = "public") {
  return {
    id: `msg_${seq}`,
    campaignId: "camp1",
    type: "text",
    seq,
    visibility,
    visibleTo: visibility === "public" ? ["ALL"] : ["gm1"],
    sender: {
      uid: "gm1",
      characterId: null,
      displayName: "Mestre",
      image: { mediaId: null, url: null }
    },
    status: "committed",
    opId: null,
    content: `Msg ${seq}`,
    isDeleted: false,
    deletedAt: null,
    deletedBy: null,
    createdAt: seq * 1000,
    updatedAt: seq * 1000
  };
}

describe("Fase 10 — chatMessageService paginação e useChatRolls", () => {
  beforeEach(() => {
    resetFakeDb();
    vi.clearAllMocks();
    liveSnapshotListener = null;
    mockAuthState.user = { uid: "gm1", displayName: "Mestre", email: "gm@test.com" };
    mockCampaignState.campaignId = "camp1";
    mockCampaignState.campaign = { id: "camp1", gmId: "gm1", name: "Mesa" };
    mockCampaignState.isRealGM = true;
    mockCampaignState.isGM = true;
  });

  it("readChatState, buildLiveChatMessagesQuery e buildChatPageQuery constroem consultas v2 corretas", async () => {
    const emptyState = await chatService.readChatState({ campaignId: "camp1" });
    expect(emptyState).toEqual({ lastSeq: 0, lastMessageId: null });

    fakeDb.collections.set("campaigns/camp1/state", [
      { id: "chat", lastSeq: 120, lastMessageId: "msg_120" }
    ]);
    const filled = await chatService.readChatState({ campaignId: "camp1" });
    expect(filled).toEqual({ lastSeq: 120, lastMessageId: "msg_120" });

    const playerLiveQ = chatService.buildLiveChatMessagesQuery({
      campaignId: "camp1",
      startSeq: 101,
      isRealGM: false,
      uid: "p1"
    });
    expect(playerLiveQ.constraints).toEqual([
      { kind: "where", field: "visibleTo", op: "array-contains-any", value: ["ALL", "p1"] },
      { kind: "where", field: "isDeleted", op: "==", value: false },
      { kind: "where", field: "seq", op: ">=", value: 101 },
      { kind: "orderBy", field: "seq", dir: "asc" }
    ]);

    const gmPageQ = chatService.buildChatPageQuery({
      campaignId: "camp1",
      page: 2,
      pageSize: 50,
      isRealGM: true
    });
    expect(gmPageQ.constraints).toEqual([
      { kind: "where", field: "isDeleted", op: "==", value: false },
      { kind: "where", field: "seq", op: ">=", value: 51 },
      { kind: "where", field: "seq", op: "<=", value: 100 },
      { kind: "orderBy", field: "seq", dir: "asc" }
    ]);
  });

  it("useChatRolls lê state/chat, assina vista atual, avança de página ao encher e navega com 0 leituras ao voltar ao vivo", async () => {
    fakeDb.collections.set("campaigns/camp1/state", [
      { id: "chat", lastSeq: 100, lastMessageId: "msg_100" }
    ]);
    fakeDb.collections.set("campaigns/camp1/messages", [
      makeMsg(51),
      makeMsg(100)
    ]);

    const { result } = renderHook(() => useChatRolls());

    await waitFor(() => expect(result.current.loadingPage).toBe(false));
    expect(result.current.totalPages).toBe(2);
    expect(result.current.currentPage).toBe(2);
    expect(result.current.isLivePage).toBe(true);
    expect(result.current.pageMessages.map((m) => m.seq)).toEqual([51, 100]);
    expect(getDocSpy).toHaveBeenCalledTimes(1);
    expect(getDocsSpy).toHaveBeenCalledTimes(0);

    // Mensagem 101 chega ao vivo e avança automaticamente para página 3
    act(() => {
      liveSnapshotListener.onNext({
        docs: [makeMsg(51), makeMsg(100), makeMsg(101)].map((item) => ({
          id: item.id,
          data: () => item
        })),
        size: 3,
        docChanges: () => []
      });
    });
    expect(result.current.totalPages).toBe(3);
    expect(result.current.currentPage).toBe(3);
    expect(result.current.pageMessages.map((m) => m.seq)).toEqual([101]);

    // Ir para página 1 (congelada) executa 1 consulta getDocs
    fakeDb.collections.set("campaigns/camp1/messages", [makeMsg(1), makeMsg(2)]);
    await act(async () => {
      await result.current.goToPage(1);
    });
    expect(getDocsSpy).toHaveBeenCalledTimes(1);
    expect(result.current.isLivePage).toBe(false);
    expect(result.current.currentPage).toBe(1);
    expect(result.current.pageMessages.map((m) => m.seq)).toEqual([1, 2]);
    // liveMessages continua intacto para balões de fala e resistência automática
    expect(result.current.liveMessages.map((m) => m.seq)).toEqual([51, 100, 101]);

    // Voltar para página atual (3) usa 0 getDocs adicionais
    await act(async () => {
      await result.current.goToLatestPage();
    });
    expect(getDocsSpy).toHaveBeenCalledTimes(1);
    expect(result.current.isLivePage).toBe(true);
    expect(result.current.currentPage).toBe(3);
    expect(result.current.pageMessages.map((m) => m.seq)).toEqual([101]);
  });

  it("useChatRolls mantém guardas isGM/isRealGM coerentes na Visão Player (FUN-26) e descarta respostas antigas fora de ordem", async () => {
    mockCampaignState.isRealGM = true;
    mockCampaignState.isGM = false; // Mestre usando Visão Player

    fakeDb.collections.set("campaigns/camp1/state", [
      { id: "chat", lastSeq: 150, lastMessageId: "msg_150" }
    ]);
    const secretFromOther = { ...makeMsg(102, "gm_only"), visibleTo: ["gm_prev"] };
    fakeDb.collections.set("campaigns/camp1/messages", [
      makeMsg(101, "public"),
      secretFromOther
    ]);

    const { result } = renderHook(() => useChatRolls());
    await waitFor(() => expect(result.current.loadingPage).toBe(false));

    // Visão Player filtra na UI mensagens cujo visibleTo não inclui ALL/uid, e bloqueia deleteMessage
    expect(result.current.pageMessages.map((m) => m.seq)).toEqual([101]);
    await act(async () => {
      await result.current.deleteMessage("msg_101");
    });
    expect(updateDocSpy).not.toHaveBeenCalled();

    // Resposta mais antiga de goToPage não sobrescreve requisição mais recente
    let resolvePage1;
    let resolvePage2;
    getDocsSpy
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolvePage1 = res;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolvePage2 = res;
          })
      );

    let p1Promise;
    let p2Promise;
    act(() => {
      p1Promise = result.current.goToPage(1);
      p2Promise = result.current.goToPage(2);
    });

    await act(async () => {
      resolvePage2({
        docs: [{ id: "msg_55", data: () => makeMsg(55) }]
      });
      await p2Promise;
    });
    expect(result.current.currentPage).toBe(2);
    expect(result.current.pageMessages.map((m) => m.seq)).toEqual([55]);

    await act(async () => {
      resolvePage1({
        docs: [{ id: "msg_5", data: () => makeMsg(5) }]
      });
      await p1Promise;
    });
    expect(result.current.currentPage).toBe(2);
    expect(result.current.pageMessages.map((m) => m.seq)).toEqual([55]);
  });
});
