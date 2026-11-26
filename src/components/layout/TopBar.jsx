export default function TopBar({
  campaignName,
  isGM,
  isRealGM,
  viewAsPlayer,
  onToggleViewAsPlayer,
  onlineMembers = [],
  currentDisplayName,
  myAvatarUrl = null,
  onOpenProfileModal,
  turnActive = false,
  onStartTurnCombat,
  onOpenGmModal,
  onLogout
}) {
  return (
    <header className="vtt-topbar">
      <div className="vtt-topbar-left">
        <h2 className="cp-title" style={{ fontSize: "20px" }}>
          {campaignName || "CLUB PENGUIN VTT"}
        </h2>

        <span
          className={`cp-badge ${isGM ? "cp-badge-gm" : "cp-badge-player"}`}
        >
          {isGM ? "MESTRE EPF" : "PLAYER"}
        </span>

        {isRealGM && (
          <button
            type="button"
            className={`cp-btn cp-btn-epf ${viewAsPlayer ? "active" : ""}`}
            style={{ padding: "5px 12px", fontSize: "12px" }}
            onClick={onToggleViewAsPlayer}
          >
            {viewAsPlayer ? "Visão: Player" : "Visão: Mestre"}
          </button>
        )}
      </div>

      <div className="vtt-topbar-center">
        <div className="presence-list">
          {onlineMembers.map((u) => (
            <div key={u.uid} className="presence-pill">
              <span className="presence-dot" />
              {u.photoURL && (
                <img
                  src={u.photoURL}
                  alt=""
                  style={{
                    width: "18px",
                    height: "18px",
                    borderRadius: "50%",
                    objectFit: "cover"
                  }}
                />
              )}
              <span>{u.displayName}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="vtt-topbar-right">
        <button
          type="button"
          className="cp-btn cp-btn-gold"
          style={{
            padding: "5px 12px",
            fontSize: "12px",
            display: "flex",
            alignItems: "center",
            gap: "8px"
          }}
          onClick={onOpenProfileModal}
          title="Editar Perfil do Jogador"
        >
          {myAvatarUrl ? (
            <img
              src={myAvatarUrl}
              alt=""
              style={{
                width: "20px",
                height: "20px",
                borderRadius: "50%",
                objectFit: "cover",
                border: "1.5px solid #001b3a"
              }}
            />
          ) : (
            <span style={{ fontSize: "14px" }}>🐧</span>
          )}
          <span>{currentDisplayName}</span>
        </button>

        {isGM && !turnActive && (
          <button
            type="button"
            className="cp-btn cp-btn-epf"
            style={{ padding: "6px 12px", fontSize: "13px" }}
            onClick={onStartTurnCombat}
            title="Iniciar Modo de Turnos"
          >
            ⚔️ Turnos
          </button>
        )}

        {isGM && (
          <button
            type="button"
            className="cp-btn cp-btn-epf"
            style={{ padding: "6px 12px", fontSize: "13px" }}
            onClick={onOpenGmModal}
            title="Painel de Agentes (Mestre)"
          >
            Agentes
          </button>
        )}

        <button
          type="button"
          className="cp-btn cp-btn-orange"
          style={{ padding: "6px 12px", fontSize: "13px" }}
          onClick={onLogout}
        >
          Sair
        </button>
      </div>
    </header>
  );
}
