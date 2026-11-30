import { getNoteTypeMeta } from "../journal/noteTypesUi";
import CPButton from "../ui/CPButton.jsx";

export default function SidebarJournalList({
  accessibleNotes = [],
  onOpenJournalWorkspace,
  onOpenCompendium
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        height: "100%",
        minHeight: 0
      }}
    >
      <CPButton
        type="button"
        variant="gold"
        style={{ width: "100%" }}
        onClick={onOpenJournalWorkspace}
      >
        Abrir Diários & Teia ({accessibleNotes.length})
      </CPButton>

      <CPButton
        type="button"
        style={{ width: "100%" }}
        onClick={onOpenCompendium}
      >
        Abrir Livro do Mestre
      </CPButton>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "6px",
          paddingRight: "2px"
        }}
      >
        {accessibleNotes.map((note) => {
          const meta = getNoteTypeMeta(note.noteType);
          return (
            <div
              key={note.id}
              onClick={onOpenJournalWorkspace}
              style={{
                background: "#ffffff",
                border: "2px solid #001b3a",
                borderLeft: `6px solid ${meta.color}`,
                borderRadius: "10px",
                padding: "7px 9px",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: "2px"
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "4px"
                }}
              >
                <span
                  style={{
                    fontWeight: 800,
                    fontSize: "12px",
                    color: "#001b3a"
                  }}
                >
                  {note.title}
                </span>
                <span
                  style={{
                    fontSize: "9px",
                    fontWeight: 800,
                    color: "#02529c"
                  }}
                >
                  {meta.singular.toUpperCase()}
                </span>
              </div>
              {Array.isArray(note.aliases) && note.aliases.length > 0 && (
                <div
                  style={{
                    fontSize: "10px",
                    color: "#475569",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis"
                  }}
                >
                  {note.aliases.join(", ")}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
