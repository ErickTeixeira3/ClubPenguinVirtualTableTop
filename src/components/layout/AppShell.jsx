import { getAssetUrl } from "../ui/assetUrl.js";
import { Z_LAYERS } from "../ui/zLayers.js";

const SNOWBALL_CURSOR_STYLE = {
  "--cp-snowball-cursor": `url("${getAssetUrl("icones/iconeMiraBolaDeNeve.png")}") 32 32, crosshair`
};

export default function AppShell({
  snowballAimActive = false,
  topBar = null,
  combinedError = "",
  actionBlockNotice = null,
  turnTracker = null,
  stageContent = null,
  dock = null,
  sidebar = null,
  modals = null
}) {
  return (
    <div
      className={`vtt-shell ${snowballAimActive ? "cp-snowball-aiming" : ""}`}
      style={SNOWBALL_CURSOR_STYLE}
    >
      {topBar}

      <main className="vtt-stage">
        {combinedError && (
          <div
            className="cp-window"
            style={{
              maxWidth: "460px",
              zIndex: Z_LAYERS.hudBars,
              position: "absolute",
              top: "64px"
            }}
          >
            <div
              className="cp-window-inner"
              style={{ color: "#b71c1c", fontWeight: 700 }}
            >
              {combinedError}
            </div>
          </div>
        )}

        {actionBlockNotice && (
          <div
            style={{
              position: "absolute",
              top: "14px",
              right: "14px",
              zIndex: Z_LAYERS.hudPopovers,
              background: "rgba(185, 28, 28, 0.95)",
              border: "2px solid #fca5a5",
              borderRadius: "999px",
              padding: "5px 14px",
              color: "#ffffff",
              fontSize: "12px",
              fontWeight: 900,
              boxShadow: "0 6px 20px rgba(0,0,0,0.55)"
            }}
          >
            ⏳ {actionBlockNotice}
          </div>
        )}

        {turnTracker}
        {stageContent}
        {dock}
      </main>

      {sidebar}
      {modals}
    </div>
  );
}
