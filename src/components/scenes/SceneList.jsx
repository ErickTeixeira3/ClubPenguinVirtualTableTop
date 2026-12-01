import { isReleasedToPlayers } from "../../domain/permissions.js";
import { useMediaUrl } from "../../hooks/useMediaUrl";
import CPButton from "../ui/CPButton.jsx";

function SceneThumbnail({ url, loading, sceneName }) {
  return (
    <div
      style={{
        width: "96px",
        height: "64px",
        borderRadius: "10px",
        border: "2px solid var(--cp-blue-border)",
        background: "#06192e",
        overflow: "hidden",
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center"
      }}
    >
      {loading && (
        <span style={{ fontSize: "11px", color: "#90caf9" }}>...</span>
      )}
      {!loading && url && (
        <img
          src={url}
          alt={sceneName}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      )}
      {!loading && !url && (
        <span style={{ fontSize: "11px", color: "#64748b" }}>Sem imagem</span>
      )}
    </div>
  );
}

function SceneRow({
  scene,
  isActive,
  campaignId,
  onActivateScene,
  onEditScene,
  onToggleVisibility,
  onRequestDelete
}) {
  const mediaId = scene.mapImage?.image?.mediaId ?? null;
  const externalUrl = scene.mapImage?.image?.url ?? null;
  const { url, loading, metadata } = useMediaUrl(mediaId, externalUrl, campaignId, {
    includeMetadata: true
  });
  const released = isReleasedToPlayers(scene);
  const formattedSize = metadata?.formattedSize || "";

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px",
        padding: "10px",
        borderRadius: "12px",
        border: isActive
          ? "3px solid var(--cp-yellow-gold)"
          : "2px solid var(--cp-blue-border)",
        background: isActive ? "#fff9db" : "#ffffff"
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "10px",
          minWidth: 0
        }}
      >
        <SceneThumbnail url={url} loading={loading} sceneName={scene.name} />

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            minWidth: 0
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              flexWrap: "wrap"
            }}
          >
            <strong style={{ fontSize: "15px" }}>{scene.name}</strong>
            {isActive && (
              <span className="cp-badge cp-badge-gm">NO TABULEIRO</span>
            )}
            <span className="cp-badge cp-badge-player">
              {released ? "VISÍVEL" : "OCULTO"}
            </span>
          </div>

          <div
            style={{
              fontSize: "12px",
              color: "var(--cp-text-muted)",
              fontWeight: 700
            }}
          >
            {scene.mapImage?.widthPx || 1920}x
            {scene.mapImage?.heightPx || 1080}px • Grid{" "}
            {scene.grid?.cellSizePx || 64}px
            {formattedSize ? ` • ${formattedSize}` : ""}
          </div>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "6px",
          flexShrink: 0,
          flexWrap: "wrap",
          justifyContent: "flex-end"
        }}
      >
        <CPButton
          variant={isActive ? "orange" : "gold"}
          style={{ padding: "5px 10px", fontSize: "12px" }}
          onClick={() => onActivateScene(isActive ? null : scene.id)}
        >
          {isActive ? "Tirar" : "Ativar"}
        </CPButton>

        <CPButton
          style={{ padding: "5px 10px", fontSize: "12px" }}
          onClick={() => onEditScene(scene)}
        >
          Editar
        </CPButton>

        <CPButton
          variant="epf"
          style={{ padding: "5px 10px", fontSize: "11px" }}
          onClick={() => onToggleVisibility(scene)}
        >
          {released ? "Ocultar" : "Liberar"}
        </CPButton>

        <CPButton
          variant="orange"
          style={{ padding: "5px 10px", fontSize: "12px" }}
          onClick={() => onRequestDelete(scene)}
        >
          Excluir
        </CPButton>
      </div>
    </div>
  );
}

export default function SceneList({
  scenes = [],
  activeSceneId,
  campaignId,
  onActivateScene,
  onEditScene,
  onToggleVisibility,
  onRequestDelete
}) {
  return (
    <div
      className="cp-window-inner"
      style={{
        overflowY: "auto",
        display: "flex",
        flexDirection: "column",
        gap: "10px"
      }}
    >
      {scenes.length === 0 && (
        <div
          style={{
            textAlign: "center",
            padding: "32px 12px",
            fontWeight: 700,
            color: "var(--cp-text-muted)"
          }}
        >
          Nenhum mapa cadastrado.
        </div>
      )}

      {scenes.map((scene) => (
        <SceneRow
          key={scene.id}
          scene={scene}
          isActive={activeSceneId === scene.id}
          campaignId={campaignId}
          onActivateScene={onActivateScene}
          onEditScene={onEditScene}
          onToggleVisibility={onToggleVisibility}
          onRequestDelete={onRequestDelete}
        />
      ))}
    </div>
  );
}
