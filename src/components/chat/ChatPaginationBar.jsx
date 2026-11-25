import { useState } from "react";
import { clampPageNumber } from "../../engines/chat/index.js";
import CPButton from "../ui/CPButton";

export default function ChatPaginationBar({
  currentPage = 1,
  totalPages = 1,
  isLivePage = true,
  loadingPage = false,
  onGoToPage,
  onFirstPage,
  onPrevPage,
  onNextPage,
  onLatestPage
}) {
  const [editing, setEditing] = useState(false);
  const [draftPage, setDraftPage] = useState("");

  const displayValue = editing ? draftPage : String(currentPage);

  const commitDraft = () => {
    setEditing(false);
    const parsed = clampPageNumber(draftPage, totalPages);
    if (parsed !== null && parsed !== currentPage) {
      onGoToPage?.(parsed);
    }
  };

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "4px",
        background: "#ffffff",
        border: "2px solid var(--cp-blue-border)",
        borderRadius: "10px",
        padding: "4px 6px",
        flexShrink: 0
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
        <CPButton
          title="Primeira página"
          aria-label="Primeira página"
          disabled={loadingPage || currentPage <= 1}
          onClick={() => onFirstPage?.()}
          style={{ padding: "2px 6px", fontSize: "11px" }}
        >
          «
        </CPButton>
        <CPButton
          title="Página anterior"
          aria-label="Página anterior"
          disabled={loadingPage || currentPage <= 1}
          onClick={() => onPrevPage?.()}
          style={{ padding: "2px 6px", fontSize: "11px" }}
        >
          ‹
        </CPButton>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          commitDraft();
        }}
        style={{ display: "flex", alignItems: "center", gap: "4px" }}
      >
        <input
          type="number"
          min={1}
          max={totalPages}
          aria-label="Página do chat"
          value={displayValue}
          disabled={loadingPage}
          onFocus={() => {
            setEditing(true);
            setDraftPage(String(currentPage));
          }}
          onChange={(e) => setDraftPage(e.target.value)}
          onBlur={commitDraft}
          style={{
            width: "44px",
            textAlign: "center",
            padding: "2px 4px",
            borderRadius: "6px",
            border: "1.5px solid var(--cp-blue-border)",
            fontSize: "11px",
            fontWeight: 800,
            color: "#001b3a",
            background: "#f8fafc"
          }}
        />
        <span style={{ fontSize: "11px", fontWeight: 800, color: "#013567" }}>
          / {totalPages}
        </span>
      </form>

      <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
        <CPButton
          title="Próxima página"
          aria-label="Próxima página"
          disabled={loadingPage || currentPage >= totalPages}
          onClick={() => onNextPage?.()}
          style={{ padding: "2px 6px", fontSize: "11px" }}
        >
          ›
        </CPButton>
        <CPButton
          variant={isLivePage ? "default" : "gold"}
          title="Página atual"
          aria-label="Página atual"
          disabled={loadingPage || isLivePage}
          onClick={() => onLatestPage?.()}
          style={{ padding: "2px 7px", fontSize: "11px" }}
        >
          Atual
        </CPButton>
      </div>
    </div>
  );
}
