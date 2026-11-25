export default function SaveRequestButton({
  saveReq,
  parentMessageId,
  saveResponseMsg = null,
  saveResponseOutcome = null,
  canRespondToSave = false,
  onOpenSavingThrowModal
}) {
  if (!saveReq) return null;

  const attrLabel = saveReq.attributeKey || saveReq.attribute || "resistencia";

  return (
    <div style={{ marginTop: "6px" }}>
      {saveResponseMsg ? (
        <div
          style={{
            width: "100%",
            padding: "5px 10px",
            borderRadius: "10px",
            border: "2px solid #7e22ce",
            background: saveResponseOutcome?.passed ? "#15803d" : "#b91c1c",
            color: "#ffffff",
            fontWeight: 900,
            fontSize: "11px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            boxShadow: "0 2px 0 #3b0764"
          }}
        >
          <span>
            🛡️ Resistência ({attrLabel}) — CD {saveReq.dc}
          </span>
          <span style={{ fontSize: "10px" }}>
            {`${saveResponseOutcome?.passed ? "PASSOU" : "FALHOU"} (${
              saveResponseMsg.roll?.rolls?.[0]?.total ?? ""
            })`}
          </span>
        </div>
      ) : canRespondToSave ? (
        <button
          type="button"
          onClick={() => {
            onOpenSavingThrowModal?.({
              ...saveReq,
              parentMessageId
            });
          }}
          style={{
            width: "100%",
            padding: "5px 10px",
            borderRadius: "10px",
            border: "2px solid #7e22ce",
            background: "linear-gradient(180deg, #a855f7 0%, #6b21a8 100%)",
            color: "#ffffff",
            fontWeight: 900,
            fontSize: "11px",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            boxShadow: "0 2px 0 #3b0764"
          }}
        >
          <span>
            🛡️ Resistência ({attrLabel}) — CD {saveReq.dc}
          </span>
          <span style={{ fontSize: "10px" }}>ROLAR</span>
        </button>
      ) : (
        <div
          style={{
            width: "100%",
            padding: "5px 10px",
            borderRadius: "10px",
            border: "2px solid #7e22ce",
            background: "linear-gradient(180deg, #a855f7 0%, #6b21a8 100%)",
            color: "#ffffff",
            fontWeight: 900,
            fontSize: "11px",
            opacity: 0.65,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            boxShadow: "0 2px 0 #3b0764"
          }}
        >
          <span>
            🛡️ Resistência ({attrLabel}) — CD {saveReq.dc}
          </span>
          <span style={{ fontSize: "10px" }}>AGUARDANDO</span>
        </div>
      )}
    </div>
  );
}
