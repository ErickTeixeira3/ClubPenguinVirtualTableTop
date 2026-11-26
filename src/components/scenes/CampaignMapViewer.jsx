import { useEffect } from "react";
import { Z_LAYERS } from "../../constants/zLayers";
import { getAssetUrl } from "../../utils/stringUtils";
import CPButton from "../ui/CPButton.jsx";
import WindowModal from "../ui/WindowModal.jsx";

export default function CampaignMapViewer({
  isGM = false,
  onOpenScenesManager,
  onClose
}) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onClose?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <WindowModal
      variant="cp"
      onClose={onClose}
      zIndex={`calc(${Z_LAYERS.modalBase} + 1)`}
      overlayStyle={{
        background: "rgba(0, 10, 25, 0.78)",
        padding: "16px"
      }}
      panelStyle={{
        background: "transparent",
        border: "none",
        boxShadow: "none",
        padding: 0,
        position: "relative",
        width: "min(1000px, 94vw)",
        maxWidth: "1000px",
        aspectRatio: "1000 / 632",
        maxHeight: "92vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        userSelect: "none"
      }}
    >
      {isGM && (
        <CPButton
          variant="gold"
          style={{
            position: "fixed",
            top: "16px",
            left: "16px",
            zIndex: 60,
            fontSize: "12px",
            padding: "6px 14px",
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            boxShadow: "0 4px 14px rgba(0, 0, 0, 0.6)"
          }}
          onClick={(e) => {
            e.stopPropagation();
            onOpenScenesManager?.();
          }}
          title="Ir para o gerenciador de cenas do tabuleiro"
        >
          ⚙️ Gerenciar Cenas & Tabuleiro
        </CPButton>
      )}

      <img
        src={getAssetUrl("Mapa Campanhaa.jpg")}
        alt="Mapa da Campanha"
        draggable={false}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          display: "block",
          filter: "drop-shadow(0 12px 32px rgba(0, 0, 0, 0.75))",
          pointerEvents: "none"
        }}
      />

      <CPButton
        variant="orange"
        onClick={onClose}
        aria-label="Fechar Mapa"
        title="Fechar Mapa"
        style={{
          position: "absolute",
          top: "8px",
          right: "8px",
          padding: "4px 10px",
          fontSize: "13px",
          minWidth: "32px",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 10
        }}
      >
        ✕
      </CPButton>
    </WindowModal>
  );
}
