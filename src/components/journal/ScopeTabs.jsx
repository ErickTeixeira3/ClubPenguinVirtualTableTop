import { NOTE_SCOPES } from "../../domain/constants.js";
import CPButton from "../ui/CPButton.jsx";

export default function ScopeTabs({
  isGM,
  activeScopeTab,
  totalNotesCount,
  selectedPlayerUid,
  playersList = [],
  onChangeScopeTab,
  onChangeSelectedPlayerUid
}) {
  return (
    <>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: isGM ? "1fr 1fr" : "1fr 1fr 1fr",
          gap: "4px"
        }}
      >
        {isGM && (
          <CPButton
            type="button"
            variant={activeScopeTab === NOTE_SCOPES.GM ? "gold" : "default"}
            style={{ padding: "3px 6px", fontSize: "10px" }}
            onClick={() => onChangeScopeTab(NOTE_SCOPES.GM)}
          >
            Mestre
          </CPButton>
        )}

        <CPButton
          type="button"
          variant={activeScopeTab === NOTE_SCOPES.PLAYER ? "gold" : "default"}
          style={{ padding: "3px 6px", fontSize: "10px" }}
          onClick={() => onChangeScopeTab(NOTE_SCOPES.PLAYER)}
        >
          {isGM ? "Player" : "Meu Diário"}
        </CPButton>

        <CPButton
          type="button"
          variant={activeScopeTab === NOTE_SCOPES.PARTY ? "gold" : "default"}
          style={{ padding: "3px 6px", fontSize: "10px" }}
          onClick={() => onChangeScopeTab(NOTE_SCOPES.PARTY)}
        >
          Grupo
        </CPButton>

        <CPButton
          type="button"
          variant={activeScopeTab === "unified" ? "gold" : "default"}
          style={{ padding: "3px 6px", fontSize: "10px" }}
          onClick={() => onChangeScopeTab("unified")}
        >
          Todos ({totalNotesCount})
        </CPButton>
      </div>

      {isGM && activeScopeTab === NOTE_SCOPES.PLAYER && (
        <select
          className="cp-input"
          style={{
            width: "100%",
            padding: "3px 8px",
            fontSize: "11px",
            height: "26px"
          }}
          value={selectedPlayerUid}
          onChange={(e) => onChangeSelectedPlayerUid(e.target.value)}
        >
          {playersList.map((p) => (
            <option key={p.uid} value={p.uid}>
              Diário de: {p.displayName}
            </option>
          ))}
        </select>
      )}
    </>
  );
}
