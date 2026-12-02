import ChatSidebarPanel from "../chat/ChatSidebarPanel";
import CharactersSidebarList from "../sheets/CharactersSidebarList";
import SidebarJournalList from "./SidebarJournalList";
import CPButton from "../ui/CPButton.jsx";
import { Z_LAYERS } from "../ui/zLayers.js";

export default function Sidebar({
  sidebarOpen,
  onToggleSidebar,
  activeSidebarTab,
  onSelectSidebarTab,
  charactersCount = 0,
  notesCount = 0,
  chatProps = null,
  charactersProps = null,
  journalProps = null
}) {
  return (
    <>
      <CPButton
        type="button"
        variant="gold"
        onClick={onToggleSidebar}
        style={{
          position: "absolute",
          right: "10px",
          top: "50%",
          transform: "translateY(-50%)",
          zIndex: Z_LAYERS.boardUi,
          padding: "14px 8px",
          borderRadius: "12px 0 0 12px"
        }}
      >
        {sidebarOpen ? "▶" : "◀"}
      </CPButton>

      <aside className={`vtt-sidebar ${sidebarOpen ? "" : "collapsed"}`}>
        <div className="vtt-sidebar-tabs">
          <button
            type="button"
            className={`vtt-tab-btn ${
              activeSidebarTab === "chat" ? "active" : ""
            }`}
            onClick={() => onSelectSidebarTab("chat")}
          >
            Chat
          </button>
          <button
            type="button"
            className={`vtt-tab-btn ${
              activeSidebarTab === "sheets" ? "active" : ""
            }`}
            onClick={() => onSelectSidebarTab("sheets")}
          >
            Personagens ({charactersCount})
          </button>
          <button
            type="button"
            className={`vtt-tab-btn ${
              activeSidebarTab === "journal" ? "active" : ""
            }`}
            onClick={() => onSelectSidebarTab("journal")}
          >
            Diários ({notesCount})
          </button>
        </div>

        <div className="vtt-sidebar-content">
          {activeSidebarTab === "chat" && chatProps && (
            <ChatSidebarPanel {...chatProps} />
          )}

          {activeSidebarTab === "sheets" && charactersProps && (
            <CharactersSidebarList {...charactersProps} />
          )}

          {activeSidebarTab === "journal" && journalProps && (
            <SidebarJournalList {...journalProps} />
          )}
        </div>
      </aside>
    </>
  );
}
