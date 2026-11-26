// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createInitialSceneEditorState,
  sceneEditorReducer
} from "../../../src/components/scenes/sceneEditorReducer.js";
import { getAssetUrl } from "../../../src/components/ui/assetUrl.js";

const mockCompressFile = vi.fn(async () => ({
  dataUrl: "data:image/webp;base64,MOCK",
  mimeType: "image/webp",
  widthPx: 1920,
  heightPx: 1080,
  sizeBytes: 1024,
  originalSizeBytes: 4096,
  formattedSize: "1 KB",
  formattedOriginalSize: "4 KB"
}));

vi.mock("../../../src/hooks/useSceneImageCompression.js", () => ({
  useSceneImageCompression: () => ({
    compressing: false,
    compressFile: mockCompressFile
  })
}));

vi.mock("../../../src/hooks/useMediaUrl", () => ({
  useMediaUrl: (mediaId, externalUrl) => ({
    url: externalUrl || (mediaId ? `mock://${mediaId}` : null),
    loading: false,
    metadata: mediaId ? { mediaId, byteLength: 2048, formattedSize: "2 KB" } : null
  })
}));

const CampaignMapViewer = (await import("../../../src/components/scenes/CampaignMapViewer.jsx")).default;
const ScenesManagerModal = (await import("../../../src/components/scenes/ScenesManagerModal.jsx")).default;

beforeEach(() => {
  mockCompressFile.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("Fase 12 — sceneEditorReducer", () => {
  it("carrega cena v2 com mapImage.image e suporta CLEAR_IMAGE / RESET", () => {
    const initial = createInitialSceneEditorState();
    expect(initial.grid.cellSizePx).toBe(64);

    const loaded = sceneEditorReducer(initial, {
      type: "LOAD_SCENE",
      scene: {
        id: "sc_1",
        name: "Dojo",
        visibleTo: ["gm_1"],
        mapImage: {
          image: { mediaId: null, url: "https://cdn.site/dojo.png" },
          mimeType: null,
          widthPx: 1920,
          heightPx: 1080
        },
        grid: { cellSizePx: 48 }
      }
    });
    expect(loaded.editingSceneId).toBe("sc_1");
    expect(loaded.externalUrl).toBe("https://cdn.site/dojo.png");
    expect(loaded.hasExistingUrl).toBe(true);
    expect(loaded.isPublic).toBe(false);
    expect(loaded.grid.cellSizePx).toBe(48);

    const cleared = sceneEditorReducer(loaded, { type: "CLEAR_IMAGE" });
    expect(cleared.clearImage).toBe(true);
    expect(cleared.externalUrl).toBe("");
    expect(cleared.hasExistingUrl).toBe(false);

    const reset = sceneEditorReducer(cleared, { type: "RESET" });
    expect(reset).toEqual(initial);
  });
});

describe("Fase 12 — ScenesManagerModal, SceneEditor, SceneList & CampaignMapViewer", () => {
  it("CampaignMapViewer usa getAssetUrl e exibe botão de fechar visível", () => {
    const onClose = vi.fn();
    render(
      <CampaignMapViewer
        isGM
        onOpenScenesManager={() => {}}
        onClose={onClose}
      />
    );

    const img = screen.getByAltText("Mapa da Campanha");
    expect(img.getAttribute("src")).toBe(getAssetUrl("Mapa Campanhaa.jpg"));

    const closeBtn = screen.getByTitle("Fechar Mapa");
    expect(closeBtn.textContent).toBe("✕");
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("SceneEditor recusa cellSizePx 0 na submissão e limpa URL externa ao editar", async () => {
    const onCreateScene = vi.fn(async () => "sc_new");
    const onUpdateScene = vi.fn(async () => {});

    render(
      <ScenesManagerModal
        scenes={[
          {
            id: "sc_url",
            name: "Praça URL",
            visibleTo: ["ALL"],
            mapImage: {
              image: { mediaId: null, url: "https://cdn.site/praca.png" },
              mimeType: null,
              widthPx: 1600,
              heightPx: 900
            },
            grid: { cellSizePx: 64 }
          }
        ]}
        activeSceneId="sc_url"
        campaignId="camp_1"
        isGM
        initialTab="scenes"
        onCreateScene={onCreateScene}
        onUpdateScene={onUpdateScene}
        onDeleteScene={vi.fn(async () => {})}
        onActivateScene={vi.fn(async () => {})}
        onClose={() => {}}
      />
    );

    fireEvent.change(screen.getByPlaceholderText("Nome do Mapa (ex: Taverna, Caverna)"), {
      target: { value: "Mapa Ruim" }
    });
    fireEvent.change(screen.getByLabelText("Célula (px)"), {
      target: { value: "0" }
    });
    fireEvent.submit(screen.getByText("Criar Mapa").closest("form"));
    expect(onCreateScene).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("8px");

    // Editar cena com URL externa e limpar URL
    fireEvent.click(screen.getByText("Editar"));
    fireEvent.change(screen.getByPlaceholderText("Ou URL direta da imagem (opcional)"), {
      target: { value: "" }
    });
    fireEvent.submit(screen.getByText("Salvar Alterações").closest("form"));
    await Promise.resolve();
    expect(onUpdateScene).toHaveBeenCalledWith(
      "sc_url",
      expect.objectContaining({
        name: "Praça URL",
        externalUrl: ""
      }),
      null
    );
  });

  it("SceneList exibe tamanho vindo do byteLength da mídia e exige ConfirmDialog (U6) antes de excluir", async () => {
    const onDeleteScene = vi.fn(async () => {});

    render(
      <ScenesManagerModal
        scenes={[
          {
            id: "sc_media",
            name: "Caverna",
            visibleTo: ["ALL"],
            mapImage: {
              image: { mediaId: "med_caverna", url: null },
              mimeType: "image/webp",
              widthPx: 1920,
              heightPx: 1080
            },
            grid: { cellSizePx: 64 }
          }
        ]}
        activeSceneId={null}
        campaignId="camp_1"
        isGM
        initialTab="scenes"
        onCreateScene={vi.fn(async () => {})}
        onUpdateScene={vi.fn(async () => {})}
        onDeleteScene={onDeleteScene}
        onActivateScene={vi.fn(async () => {})}
        onClose={() => {}}
      />
    );

    expect(screen.getByText(/2 KB/)).toBeTruthy();

    fireEvent.click(screen.getByText("Excluir"));
    expect(onDeleteScene).not.toHaveBeenCalled();
    expect(screen.getByText("Excluir Cena")).toBeTruthy();

    fireEvent.click(screen.getByText("Cancelar"));
    expect(onDeleteScene).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Excluir"));
    const confirmButtons = screen.getAllByText("Excluir");
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    await Promise.resolve();
    expect(onDeleteScene).toHaveBeenCalledWith("sc_media");
  });
});
