import { beforeEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "../../../src/domain/errors.js";
import { fakeDb, resetFakeDb } from "../../support/fakeFirebase.js";

const callLog = [];

vi.mock("firebase/firestore", async () => (await import("../../support/fakeFirebase.js")).firestoreModule);
vi.mock("firebase/database", async () => (await import("../../support/fakeFirebase.js")).databaseModule);
vi.mock("../../../src/infra/firebase.js", async () => (await import("../../support/fakeFirebase.js")).appModule);

vi.mock("../../../src/infra/imageCompression.js", () => ({
  compressImageToWebP: vi.fn(async (input) => ({
    dataUrl: input?.dataUrl || "data:image/webp;base64,AAAA",
    mimeType: "image/webp",
    widthPx: 2048,
    heightPx: 1024,
    sizeBytes: 12345,
    originalSizeBytes: 50000
  })),
  compressDataUrlToWebP: vi.fn(async (url) => ({
    dataUrl: url,
    mimeType: "image/webp",
    widthPx: 256,
    heightPx: 256,
    sizeBytes: String(url || "").length,
    originalSizeBytes: String(url || "").length
  })),
  formatBytes: (bytes) => `${bytes} B`,
  measureDataUrlBytes: (url) => String(url || "").length
}));

vi.mock("../../../src/infra/mediaCache.js", () => {
  const store = new Map();
  const metaStore = new Map();
  return {
    getCachedMediaSync: (c, id) => store.get(`${c}:${id}`) || null,
    getCachedMediaMetadataSync: (c, id) => metaStore.get(`${c}:${id}`) || null,
    setCachedMediaMetadata: async (c, id, meta) => {
      if (meta) metaStore.set(`${c}:${id}`, meta);
      return meta;
    },
    setCachedMedia: async (c, id, val, meta = null) => {
      store.set(`${c}:${id}`, val);
      if (meta) metaStore.set(`${c}:${id}`, meta);
    },
    resolveWithCache: async (c, id, fetcher) => {
      const k = `${c}:${id}`;
      if (store.has(k)) return store.get(k);
      const val = await fetcher();
      if (val && typeof val === "object" && typeof val.dataUrl === "string") {
        store.set(k, val.dataUrl);
        if (val.metadata) metaStore.set(k, val.metadata);
        return val.dataUrl;
      }
      if (val) store.set(k, val);
      return val;
    }
  };
});

const fogService = await import("../../../src/services/fogService.js");
const mediaService = await import("../../../src/services/mediaService.js");
const sceneService = await import("../../../src/services/sceneService.js");
const tokenService = await import("../../../src/services/tokenService.js");

describe("Fase 12 — sceneService & mediaService metadata", () => {
  beforeEach(() => {
    resetFakeDb();
    mediaService.clearMediaMetadataCache();
    mediaService.clearMediaAudienceCache();
    callLog.length = 0;
  });

  it("subscribeScenes aplica sceneConverter, filtra soft-deleted e ordena por nome", () => {
    fakeDb.collections.set("campaigns/camp_1/scenes", [
      {
        id: "s_b",
        name: "Taverna",
        visibleTo: ["ALL"],
        mapImage: {
          image: { mediaId: null, url: "https://cdn.site/b.png" },
          widthPx: 1280,
          heightPx: 720,
          mimeType: null
        },
        fogDefaults: { enabled: true, defaultOpaque: false },
        isDeleted: false
      },
      {
        id: "s_del",
        name: "Apagada",
        visibleTo: ["ALL"],
        isDeleted: true
      },
      {
        id: "s_a",
        name: "Arena",
        visibleTo: ["gm_1"],
        mapImage: { image: { mediaId: "med_a", url: null }, mimeType: "image/webp" },
        fogDefaults: { enabled: false, defaultOpaque: false },
        isDeleted: false
      }
    ]);

    let received = [];
    const unsub = sceneService.subscribeScenes({
      campaignId: "camp_1",
      isRealGM: true,
      uid: "gm_1",
      onData: (list) => {
        received = list;
      }
    });
    expect(typeof unsub).toBe("function");
    expect(received.map((s) => s.id)).toEqual(["s_a", "s_b"]);
    expect(received[1].mapImage.image).toEqual({
      mediaId: null,
      url: "https://cdn.site/b.png"
    });
    expect(received[1].fogDefaults).toEqual({ enabled: true, defaultOpaque: false });
    expect(received[1]).not.toHaveProperty("fogOfWar");
    unsub();
  });

  it("createScene grava schema v2 e recusa grid.cellSizePx 0 ou < 8 antes de subir mídia", async () => {
    await expect(
      sceneService.createScene({
        campaignId: "camp_1",
        gmId: "gm_1",
        user: { uid: "gm_1" },
        isGM: true,
        name: "Inválida 0",
        grid: { cellSizePx: 0 }
      })
    ).rejects.toMatchObject({ code: ERROR_CODES.OUT_OF_RANGE });

    await expect(
      sceneService.createScene({
        campaignId: "camp_1",
        gmId: "gm_1",
        user: { uid: "gm_1" },
        isGM: true,
        name: "Inválida 7",
        grid: { cellSizePx: 7 }
      })
    ).rejects.toMatchObject({ code: ERROR_CODES.OUT_OF_RANGE });

    expect(fakeDb.writes).toEqual([]);

    const sceneId = await sceneService.createScene({
      campaignId: "camp_1",
      gmId: "gm_1",
      user: { uid: "gm_1" },
      isGM: true,
      name: "Porto Gelado",
      file: { name: "porto.png" },
      isPublic: false,
      grid: { cellSizePx: 48 }
    });

    expect(sceneId).toMatch(/^scene_/);
    const setWrite = fakeDb.writes.find((w) => w.op === "set" && w.path.includes("/scenes/"));
    expect(setWrite.payload.mapImage).toEqual({
      image: { mediaId: expect.stringMatching(/^media_/), url: null },
      mimeType: "image/webp",
      widthPx: 2048,
      heightPx: 1024
    });
    expect(setWrite.payload.fogDefaults).toEqual({ enabled: false, defaultOpaque: false });
    expect(setWrite.payload).not.toHaveProperty("fogOfWar");
    expect(setWrite.payload).not.toHaveProperty("visibleToPlayers");
    expect(setWrite.payload.grid.cellSizePx).toBe(48);
  });

  it("updateScene limpa URL externa, preserva mediaId ao editar nome/grid, recusa cellSizePx 0 e amplia mídia", async () => {
    const urlScene = {
      id: "s_url",
      campaignId: "camp_1",
      name: "Mapa URL",
      visibleTo: ["gm_1"],
      mapImage: {
        image: { mediaId: null, url: "https://cdn.site/old.png" },
        mimeType: null,
        widthPx: 1920,
        heightPx: 1080
      },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 64, offsetX: 0, offsetY: 0, color: "#ffffff", opacity: 0.28 },
      fogDefaults: { enabled: false, defaultOpaque: false },
      isDeleted: false
    };

    const mediaScene = {
      id: "s_med",
      campaignId: "camp_1",
      name: "Mapa Media",
      visibleTo: ["gm_1"],
      mapImage: {
        image: { mediaId: "med_existing", url: null },
        mimeType: "image/webp",
        widthPx: 1920,
        heightPx: 1080
      },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 64, offsetX: 0, offsetY: 0, color: "#ffffff", opacity: 0.28 },
      fogDefaults: { enabled: false, defaultOpaque: false },
      isDeleted: false
    };

    fakeDb.collections.set("campaigns/camp_1/media", [
      { id: "med_existing", campaignId: "camp_1", visibleTo: ["gm_1"], byteLength: 4000, mimeType: "image/webp" }
    ]);

    await expect(
      sceneService.updateScene({
        campaignId: "camp_1",
        gmId: "gm_1",
        user: { uid: "gm_1" },
        isGM: true,
        sceneId: "s_url",
        existingScene: urlScene,
        updates: { grid: { cellSizePx: 0 } }
      })
    ).rejects.toMatchObject({ code: ERROR_CODES.OUT_OF_RANGE });

    await sceneService.updateScene({
      campaignId: "camp_1",
      gmId: "gm_1",
      user: { uid: "gm_1" },
      isGM: true,
      sceneId: "s_url",
      existingScene: urlScene,
      updates: { externalUrl: "" }
    });
    const clearedUpdate = fakeDb.writes.find((w) => w.op === "update" && w.path.endsWith("/s_url"));
    expect(clearedUpdate.payload.mapImage.image).toEqual({ mediaId: null, url: null });
    expect(clearedUpdate.payload.mapImage.mimeType).toBeNull();

    fakeDb.writes.length = 0;
    await sceneService.updateScene({
      campaignId: "camp_1",
      gmId: "gm_1",
      user: { uid: "gm_1" },
      isGM: true,
      sceneId: "s_med",
      existingScene: mediaScene,
      updates: { name: "Mapa Media 2", isPublic: true, externalUrl: "" }
    });
    const mediaGrant = fakeDb.writes.find((w) => w.op === "update" && w.path.endsWith("/med_existing"));
    expect(mediaGrant.payload.visibleTo).toEqual({
      __op: "arrayUnion",
      items: ["ALL"]
    });
    const mediaSceneUpdate = fakeDb.writes.find((w) => w.op === "update" && w.path.endsWith("/s_med"));
    expect(mediaSceneUpdate.payload.mapImage.image).toEqual({ mediaId: "med_existing", url: null });
    expect(mediaSceneUpdate.payload.mapImage.mimeType).toBe("image/webp");
  });

  it("softDeleteScene limpa activeSceneId se ativa e grava isDeleted", async () => {
    const setActiveScene = vi.fn(async () => {});
    await sceneService.softDeleteScene({
      campaignId: "camp_1",
      activeSceneId: "s_1",
      sceneId: "s_1",
      user: { uid: "gm_1" },
      isGM: true,
      setActiveScene
    });

    expect(setActiveScene).toHaveBeenCalledWith(null);
    const delWrite = fakeDb.writes.find((w) => w.op === "update" && w.path.endsWith("/s_1"));
    expect(delWrite.payload.isDeleted).toBe(true);
    expect(delWrite.payload.deletedBy).toBe("gm_1");
  });

  it("activateScene libera cena, reconcilia projeções PC e partição pela névoa ANTES de setActiveScene", async () => {
    const order = [];
    const privateScene = {
      id: "s_secret",
      campaignId: "camp_1",
      name: "Covil",
      visibleTo: ["gm_1"],
      mapImage: {
        image: { mediaId: "med_covil", url: null },
        mimeType: "image/webp",
        widthPx: 1920,
        heightPx: 1080
      },
      grid: { enabled: true, snapToGrid: true, cellSizePx: 64, offsetX: 0, offsetY: 0, color: "#ffffff", opacity: 0.28 },
      fogDefaults: { enabled: true, defaultOpaque: true },
      isDeleted: false
    };

    fakeDb.collections.set("campaigns/camp_1/scenes", [privateScene]);
    fakeDb.collections.set("campaigns/camp_1/media", [
      { id: "med_covil", campaignId: "camp_1", visibleTo: ["gm_1"], byteLength: 500 }
    ]);
    fakeDb.rtdb["vtt_realtime/camp_1/tokens/s_secret"] = {
      tok_pc: {
        id: "tok_pc",
        kind: "pc",
        characterId: "char_1",
        ownerId: "p_1",
        controlledBy: { gm_1: true, p_1: true },
        layer: "tokens",
        hidden: false,
        label: "Antigo",
        image: { mediaId: null, url: null },
        x: 64,
        y: 64,
        sizeInCells: 1,
        rotation: 0,
        ringColor: "#3090f0",
        showName: true,
        bars: { hpCurrent: 10, hpMax: 25, mpCurrent: 5, mpMax: 15 },
        rev: 1
      },
      tok_npc: {
        id: "tok_npc",
        kind: "npc",
        characterId: "char_npc",
        ownerId: "gm_1",
        controlledBy: { gm_1: true },
        layer: "tokens",
        hidden: false,
        label: "Puffle Selvagem",
        image: { mediaId: null, url: null },
        x: 96,
        y: 96,
        sizeInCells: 1,
        rotation: 0,
        ringColor: "#e53935",
        showName: true,
        bars: null,
        rev: 0
      }
    };
    fakeDb.rtdb["vtt_realtime/camp_1/fog/s_secret"] = {
      enabled: true,
      areas: {}
    };

    const pcProjectionSpy = vi.spyOn(tokenService, "reconcileScenePcProjections");
    const fogPartitionSpy = vi.spyOn(tokenService, "reconcileSceneFogPartition");
    const setActiveScene = vi.fn(async (id) => {
      order.push(`setActive:${id}`);
      // Quando setActiveScene é chamado, cena já foi liberada e tokens já reconciliados
      const sceneRelease = fakeDb.writes.find(
        (w) => w.op === "update" && w.path.endsWith("/scenes/s_secret")
      );
      expect(sceneRelease?.payload.visibleTo).toEqual(["ALL"]);
      const pcUpdate = fakeDb.writes.find(
        (w) => w.store === "rtdb" && w.path.endsWith("/tokens/s_secret/tok_pc")
      );
      expect(pcUpdate?.payload.rev).toBe(5);
      const fogPartitionUpdate = fakeDb.writes.find(
        (w) => w.store === "rtdb" && w.path === "vtt_realtime/camp_1"
      );
      expect(fogPartitionUpdate?.payload["hiddenTokens/s_secret/tok_npc"]).toBeTruthy();
      expect(fogPartitionUpdate?.payload["tokens/s_secret/tok_npc"]).toBeNull();
    });

    await sceneService.activateScene({
      campaignId: "camp_1",
      gmId: "gm_1",
      sceneId: "s_secret",
      characters: [
        {
          id: "char_1",
          type: "pc",
          name: "Nome Atualizado",
          rev: 5,
          cardColor: "#112233",
          resources: { hp: { current: 20, max: 25 }, mp: { current: 10, max: 15 } },
          token: { image: { mediaId: null, url: null }, sizeInCells: 1, showName: true }
        }
      ],
      user: { uid: "gm_1" },
      isGM: true,
      setActiveScene
    });

    expect(order).toEqual(["setActive:s_secret"]);
    expect(pcProjectionSpy).toHaveBeenCalled();
    expect(fogPartitionSpy).toHaveBeenCalled();
  });

  it("mediaService.getMediaMetadata e getMediaDataUrl compartilham cache sem leitura extra", async () => {
    fakeDb.collections.set("campaigns/camp_1/media", [
      {
        id: "med_meta",
        campaignId: "camp_1",
        byteLength: 2048,
        mimeType: "image/webp",
        widthPx: 800,
        heightPx: 600,
        dataUrl: "data:image/webp;base64,BBBB"
      }
    ]);

    const url = await mediaService.getMediaDataUrl("med_meta", "camp_1");
    expect(url).toBe("data:image/webp;base64,BBBB");
    const cachedMeta = mediaService.getCachedMediaMetadataSync("med_meta", "camp_1");
    expect(cachedMeta).toMatchObject({
      mediaId: "med_meta",
      byteLength: 2048,
      mimeType: "image/webp",
      formattedSize: "2048 B"
    });
  });

  it("ARQ-7: createScene com fogDefaults.enabled inicializa RTDB e readSceneFog respeita fallback", async () => {
    const newId = await sceneService.createScene({
      campaignId: "camp_1",
      gmId: "gm_1",
      user: { uid: "gm_1" },
      isGM: true,
      name: "Caverna Escura",
      fogDefaults: { enabled: true, defaultOpaque: true }
    });
    expect(fakeDb.rtdb[`vtt_realtime/camp_1/fog/${newId}`]).toMatchObject({
      enabled: true
    });

    const fallbackFog = await fogService.readSceneFog({
      campaignId: "camp_1",
      sceneId: "scene_sem_rtdb",
      fogDefaults: { enabled: true, defaultOpaque: true }
    });
    expect(fallbackFog).toEqual({ enabled: true, areas: {}, updatedAt: null });
  });
});
