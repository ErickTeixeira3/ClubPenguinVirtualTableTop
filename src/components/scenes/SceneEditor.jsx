import { MIN_GRID_CELL_SIZE_PX } from "../../domain/constants.js";
import { useSceneImageCompression } from "../../hooks/useSceneImageCompression.js";
import CPButton from "../ui/CPButton.jsx";

export default function SceneEditor({
  state,
  dispatch,
  activeSceneId,
  onCreateScene,
  onUpdateScene,
  onActivateScene
}) {
  const { compressing, compressFile } = useSceneImageCompression();

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    dispatch({ type: "SET_ERROR", message: "" });

    try {
      const compressed = await compressFile(file);
      if (!compressed) return;
      const cleanName = file.name.replace(/\.[^/.]+$/, "");
      dispatch({
        type: "SET_SELECTED_IMAGE",
        compressed,
        fallbackName: cleanName
      });
    } catch (err) {
      dispatch({
        type: "SET_ERROR",
        message: err?.message || "Falha ao processar imagem."
      });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = state.name.trim();
    if (!trimmedName) return;

    const parsedCellSize = Number(state.grid?.cellSizePx);
    if (!Number.isFinite(parsedCellSize) || parsedCellSize < MIN_GRID_CELL_SIZE_PX) {
      dispatch({
        type: "SET_ERROR",
        message: `O tamanho da célula deve ser pelo menos ${MIN_GRID_CELL_SIZE_PX}px.`
      });
      return;
    }

    dispatch({ type: "SET_SUBMITTING", value: true });
    dispatch({ type: "SET_ERROR", message: "" });

    try {
      const trimmedExternalUrl = state.externalUrl.trim();
      const validatedGrid = {
        ...state.grid,
        cellSizePx: parsedCellSize
      };

      if (state.editingSceneId) {
        const updatePayload = {
          name: trimmedName,
          isPublic: state.isPublic,
          grid: validatedGrid,
          ...(state.clearImage ? { clearImage: true } : {}),
          ...(!state.clearImage && !state.selectedImage && (trimmedExternalUrl || state.hasExistingUrl)
            ? { externalUrl: trimmedExternalUrl }
            : {})
        };
        await onUpdateScene(
          state.editingSceneId,
          updatePayload,
          state.selectedImage
        );
      } else {
        const createdId = await onCreateScene({
          name: trimmedName,
          file: state.selectedImage,
          externalUrl: trimmedExternalUrl,
          isPublic: state.isPublic,
          grid: validatedGrid
        });
        if (createdId && !activeSceneId) {
          await onActivateScene(createdId);
        }
      }
      dispatch({ type: "RESET" });
    } catch (err) {
      dispatch({
        type: "SET_ERROR",
        message: err?.message || "Erro ao salvar mapa."
      });
    } finally {
      dispatch({ type: "SET_SUBMITTING", value: false });
    }
  };

  const hasAnyImage = Boolean(
    state.selectedImage ||
      state.externalUrl.trim() ||
      state.hasExistingMedia ||
      state.hasExistingUrl
  );

  return (
    <form
      onSubmit={handleSubmit}
      className="cp-window-inner"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        overflowY: "auto"
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between"
        }}
      >
        <strong style={{ fontSize: "15px" }}>
          {state.editingSceneId ? "Editar Mapa" : "Novo Mapa"}
        </strong>
        {state.editingSceneId && (
          <CPButton
            style={{ padding: "3px 10px", fontSize: "11px" }}
            onClick={() => dispatch({ type: "RESET" })}
          >
            Novo
          </CPButton>
        )}
      </div>

      <input
        type="text"
        className="cp-input"
        placeholder="Nome do Mapa (ex: Taverna, Caverna)"
        value={state.name}
        onChange={(e) => dispatch({ type: "SET_NAME", value: e.target.value })}
        required
      />

      <label
        className="cp-btn"
        style={{ width: "100%", textAlign: "center" }}
      >
        {state.selectedImage ? "Trocar Arquivo WebP" : "Selecionar Imagem do Mapa"}
        <input
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          style={{ display: "none" }}
        />
      </label>

      {state.selectedImage && (
        <div
          style={{
            background: "#ffffff",
            border: "2px solid var(--cp-blue-border)",
            borderRadius: "10px",
            padding: "8px",
            display: "flex",
            flexDirection: "column",
            gap: "6px"
          }}
        >
          <img
            src={state.selectedImage.dataUrl}
            alt="Preview"
            style={{
              width: "100%",
              height: "110px",
              objectFit: "cover",
              borderRadius: "6px"
            }}
          />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "11px",
              fontWeight: 800
            }}
          >
            <span>
              {state.selectedImage.widthPx}x{state.selectedImage.heightPx}px (WebP)
            </span>
            <span style={{ color: "var(--cp-green-dark)" }}>
              {state.selectedImage.formattedOriginalSize} →{" "}
              {state.selectedImage.formattedSize}
            </span>
          </div>
        </div>
      )}

      <input
        type="url"
        className="cp-input"
        placeholder="Ou URL direta da imagem (opcional)"
        value={state.externalUrl}
        onChange={(e) =>
          dispatch({ type: "SET_EXTERNAL_URL", value: e.target.value })
        }
      />

      {hasAnyImage && (
        <CPButton
          variant="orange"
          style={{ padding: "4px 10px", fontSize: "11px" }}
          onClick={() => dispatch({ type: "CLEAR_IMAGE" })}
        >
          Remover Imagem
        </CPButton>
      )}

      {/* Controles de Grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "8px"
        }}
      >
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            fontSize: "13px",
            fontWeight: 700,
            cursor: "pointer"
          }}
        >
          <input
            type="checkbox"
            checked={state.grid.enabled}
            onChange={(e) =>
              dispatch({
                type: "SET_GRID_FIELD",
                field: "enabled",
                value: e.target.checked
              })
            }
          />
          Exibir Grid
        </label>

        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            fontSize: "13px",
            fontWeight: 700,
            cursor: "pointer"
          }}
        >
          <input
            type="checkbox"
            checked={state.grid.snapToGrid}
            onChange={(e) =>
              dispatch({
                type: "SET_GRID_FIELD",
                field: "snapToGrid",
                value: e.target.checked
              })
            }
          />
          Snap ao Grid
        </label>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: "8px"
        }}
      >
        <div>
          <div style={{ fontSize: "11px", fontWeight: 800 }}>Célula (px)</div>
          <input
            type="number"
            className="cp-input"
            aria-label="Célula (px)"
            min={MIN_GRID_CELL_SIZE_PX}
            max={256}
            value={state.grid.cellSizePx}
            onChange={(e) =>
              dispatch({
                type: "SET_GRID_FIELD",
                field: "cellSizePx",
                value: Number(e.target.value)
              })
            }
          />
        </div>

        <div>
          <div style={{ fontSize: "11px", fontWeight: 800 }}>Offset X</div>
          <input
            type="number"
            className="cp-input"
            aria-label="Offset X"
            value={state.grid.offsetX}
            onChange={(e) =>
              dispatch({
                type: "SET_GRID_FIELD",
                field: "offsetX",
                value: Number(e.target.value)
              })
            }
          />
        </div>

        <div>
          <div style={{ fontSize: "11px", fontWeight: 800 }}>Offset Y</div>
          <input
            type="number"
            className="cp-input"
            aria-label="Offset Y"
            value={state.grid.offsetY}
            onChange={(e) =>
              dispatch({
                type: "SET_GRID_FIELD",
                field: "offsetY",
                value: Number(e.target.value)
              })
            }
          />
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "8px",
          alignItems: "center"
        }}
      >
        <div>
          <div style={{ fontSize: "11px", fontWeight: 800 }}>Cor do Grid</div>
          <input
            type="color"
            className="cp-input"
            aria-label="Cor do Grid"
            style={{ height: "38px", padding: "4px" }}
            value={state.grid.color || "#ffffff"}
            onChange={(e) =>
              dispatch({
                type: "SET_GRID_FIELD",
                field: "color",
                value: e.target.value
              })
            }
          />
        </div>

        <div>
          <div style={{ fontSize: "11px", fontWeight: 800 }}>
            Opacidade ({Math.round((state.grid.opacity ?? 0.28) * 100)}%)
          </div>
          <input
            type="range"
            aria-label="Opacidade"
            min="0.05"
            max="0.9"
            step="0.05"
            style={{ width: "100%" }}
            value={state.grid.opacity ?? 0.28}
            onChange={(e) =>
              dispatch({
                type: "SET_GRID_FIELD",
                field: "opacity",
                value: Number(e.target.value)
              })
            }
          />
        </div>
      </div>

      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          fontSize: "13px",
          fontWeight: 800,
          cursor: "pointer"
        }}
      >
        <input
          type="checkbox"
          checked={state.isPublic}
          onChange={(e) =>
            dispatch({ type: "SET_IS_PUBLIC", value: e.target.checked })
          }
        />
        Liberado para Players
      </label>

      {state.errorMsg && (
        <div
          role="alert"
          style={{
            background: "#ffebee",
            border: "2px solid #c62828",
            color: "#b71c1c",
            borderRadius: "8px",
            padding: "6px 10px",
            fontSize: "12px",
            fontWeight: 700
          }}
        >
          {state.errorMsg}
        </div>
      )}

      <CPButton
        type="submit"
        variant="green"
        disabled={state.submitting || compressing}
        style={{ width: "100%", marginTop: "4px" }}
      >
        {state.submitting
          ? "Salvando..."
          : state.editingSceneId
            ? "Salvar Alterações"
            : "Criar Mapa"}
      </CPButton>
    </form>
  );
}
