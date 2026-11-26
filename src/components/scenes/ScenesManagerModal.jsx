import { useEffect, useReducer, useState } from "react";
import { Z_LAYERS } from "../../constants/zLayers";
import { isReleasedToPlayers } from "../../domain/permissions.js";
import CPButton from "../ui/CPButton.jsx";
import ConfirmDialog from "../ui/ConfirmDialog.jsx";
import WindowModal from "../ui/WindowModal.jsx";
import CampaignMapViewer from "./CampaignMapViewer.jsx";
import SceneEditor from "./SceneEditor.jsx";
import {
  createInitialSceneEditorState,
  sceneEditorReducer
} from "./sceneEditorReducer.js";
import SceneList from "./SceneList.jsx";

export default function ScenesManagerModal({
  scenes = [],
  activeSceneId,
  campaignId,
  isGM = false,
  initialTab = "map",
  onCreateScene,
  onUpdateScene,
  onDeleteScene,
  onActivateScene,
  onClose
}) {
  const tabSyncKey = `${initialTab}:${isGM}`;
  const [tabState, setTabState] = useState(() => ({
    syncKey: tabSyncKey,
    tab: isGM ? initialTab : "map"
  }));
  const activeTab = isGM
    ? tabState.syncKey === tabSyncKey
      ? tabState.tab
      : initialTab
    : "map";
  const setActiveTab = (nextTab) => {
    setTabState({ syncKey: tabSyncKey, tab: nextTab });
  };

  const [state, dispatch] = useReducer(
    sceneEditorReducer,
    undefined,
    createInitialSceneEditorState
  );
  const [scenePendingDelete, setScenePendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (activeTab !== "scenes") return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !scenePendingDelete) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTab, scenePendingDelete, onClose]);

  const handleToggleVisibility = async (scene) => {
    try {
      await onUpdateScene(scene.id, {
        isPublic: !isReleasedToPlayers(scene)
      });
    } catch (err) {
      dispatch({
        type: "SET_ERROR",
        message: err?.message || "Erro ao alterar visibilidade."
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!scenePendingDelete || deleting) return;
    setDeleting(true);
    try {
      await onDeleteScene(scenePendingDelete.id);
      if (state.editingSceneId === scenePendingDelete.id) {
        dispatch({ type: "RESET" });
      }
      setScenePendingDelete(null);
    } catch (err) {
      dispatch({
        type: "SET_ERROR",
        message: err?.message || "Erro ao excluir mapa."
      });
      setScenePendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  if (activeTab === "map") {
    return (
      <CampaignMapViewer
        isGM={isGM}
        onOpenScenesManager={() => setActiveTab("scenes")}
        onClose={onClose}
      />
    );
  }

  return (
    <>
      <WindowModal
        variant="cp"
        onClose={onClose}
        zIndex={Z_LAYERS.modalBase}
        panelStyle={{
          width: "min(1080px, 94vw)",
          maxWidth: "1080px",
          height: "min(760px, 88vh)",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden"
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "10px",
            gap: "10px"
          }}
        >
          <h2 className="cp-title" style={{ fontSize: "20px", margin: 0 }}>
            GERENCIADOR DE MAPAS & CENAS
          </h2>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <CPButton
              variant="epf"
              style={{
                padding: "5px 12px",
                fontSize: "12px",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px"
              }}
              onClick={() => setActiveTab("map")}
              title="Ver o mapa da campanha"
            >
              🗺️ Mapa da Campanha
            </CPButton>

            {activeSceneId && (
              <CPButton
                variant="epf"
                style={{ padding: "5px 12px", fontSize: "12px" }}
                onClick={() => onActivateScene(null)}
              >
                Recolher Mapa da Mesa
              </CPButton>
            )}

            <CPButton
              variant="orange"
              style={{
                padding: "4px 10px",
                fontSize: "13px",
                minWidth: "32px",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center"
              }}
              onClick={onClose}
              title="Fechar"
            >
              ✕
            </CPButton>
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "340px 1fr",
            gap: "12px",
            overflow: "hidden",
            flex: 1,
            minHeight: 0
          }}
        >
          <SceneEditor
            state={state}
            dispatch={dispatch}
            activeSceneId={activeSceneId}
            onCreateScene={onCreateScene}
            onUpdateScene={onUpdateScene}
            onActivateScene={onActivateScene}
          />

          <SceneList
            scenes={scenes}
            activeSceneId={activeSceneId}
            campaignId={campaignId}
            onActivateScene={onActivateScene}
            onEditScene={(scene) => dispatch({ type: "LOAD_SCENE", scene })}
            onToggleVisibility={handleToggleVisibility}
            onRequestDelete={(scene) => setScenePendingDelete(scene)}
          />
        </div>
      </WindowModal>

      {scenePendingDelete && (
        <ConfirmDialog
          title="Excluir Cena"
          question={`Deseja excluir o mapa "${scenePendingDelete.name || "Sem nome"}"?`}
          confirmLabel={deleting ? "Excluindo..." : "Excluir"}
          onConfirm={handleConfirmDelete}
          onCancel={() => !deleting && setScenePendingDelete(null)}
          disabled={deleting}
          zIndex={Z_LAYERS.modalNested}
        />
      )}
    </>
  );
}
