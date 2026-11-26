import { useRef, useState } from "react";
import { getAssetUrl } from "../../utils/stringUtils";
import ChatComposer from "../chat/ChatComposer";
import EmotePickerMenu from "./EmotePickerMenu";
import QuickActionsHotbar from "./QuickActionsHotbar";

function DockIconButton({
  active = false,
  title,
  onClick,
  iconAsset = null,
  iconAlt = "",
  buttonRef = null,
  children = null
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`cp-dock-btn ${active ? "active" : ""}`}
      title={title}
      onClick={onClick}
    >
      {iconAsset ? (
        <img
          src={getAssetUrl(iconAsset)}
          alt={iconAlt || title}
          width="22"
          height="22"
          draggable={false}
          style={{ objectFit: "contain", pointerEvents: "none" }}
        />
      ) : (
        children
      )}
    </button>
  );
}

export default function Dock({
  campaignId,
  activeDockModule,
  onSelectDockModule,
  scenesModalOpen,
  onOpenCampaignMap,
  snowballAimActive,
  onToggleSnowballAim,
  openCharacterId,
  compendiumModalOpen,
  onOpenCompendium,
  gmModalOpen,
  onOpenGmModal,
  activeCharacter,
  rollVisibility,
  isGM,
  onSendText,
  onExecuteRoll,
  onUpdateCharacter,
  onSetHotbarSlot,
  onOpenSheet,
  onOpenMyCharacter,
  onSelectEmote,
  onAfterTextSent
}) {
  const [hotbarOpen, setHotbarOpen] = useState(false);
  const [emotePickerOpen, setEmotePickerOpen] = useState(false);
  const hotbarBtnRef = useRef(null);
  const emoteBtnRef = useRef(null);

  return (
    <>
      <button
        type="button"
        className={`cp-dock-map-trigger ${scenesModalOpen ? "active" : ""}`}
        onClick={onOpenCampaignMap}
        title="Mapa da Campanha"
      >
        <img
          src={getAssetUrl("map-icon.png")}
          alt="Mapa da Campanha"
          className="cp-dock-map-img"
        />
      </button>

      <nav className="vtt-dock">
        <div className="cp-dock-group">
          <DockIconButton
            active={activeDockModule === "board"}
            title="Tabuleiro (Mapa Atual)"
            onClick={() => onSelectDockModule("board")}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <path d="M3 9h18" />
              <path d="M3 15h18" />
              <path d="M9 3v18" />
              <path d="M15 3v18" />
            </svg>
          </DockIconButton>

          <div style={{ position: "relative" }}>
            <DockIconButton
              buttonRef={hotbarBtnRef}
              active={hotbarOpen}
              title="Ações Rápidas"
              iconAsset="icones/iconeAcoesRapidas.png"
              iconAlt="Ações Rápidas"
              onClick={() => setHotbarOpen((prev) => !prev)}
            />

            {hotbarOpen && (
              <QuickActionsHotbar
                character={activeCharacter}
                anchorRef={hotbarBtnRef}
                onExecuteRoll={onExecuteRoll}
                onUpdateCharacter={onUpdateCharacter}
                onSetHotbarSlot={onSetHotbarSlot}
                onOpenSheet={onOpenSheet}
                onClose={() => setHotbarOpen(false)}
              />
            )}
          </div>

          <DockIconButton
            active={snowballAimActive}
            title="Bola de Neve"
            iconAsset="icones/iconeBolaDeNeve.png"
            iconAlt="Bola de Neve"
            onClick={onToggleSnowballAim}
          />

          <div style={{ position: "relative" }}>
            <DockIconButton
              buttonRef={emoteBtnRef}
              active={emotePickerOpen}
              title="Emotes"
              iconAsset="icones/iconeEmotes.webp"
              iconAlt="Emotes"
              onClick={() => setEmotePickerOpen((prev) => !prev)}
            />

            {emotePickerOpen && (
              <EmotePickerMenu
                anchorRef={emoteBtnRef}
                onSelectEmote={async (emote) => {
                  setEmotePickerOpen(false);
                  await onSelectEmote?.(emote);
                }}
                onClose={() => setEmotePickerOpen(false)}
              />
            )}
          </div>
        </div>

        <ChatComposer
          variant="dock"
          campaignId={campaignId}
          activeCharacter={activeCharacter}
          rollVisibility={rollVisibility}
          isGM={isGM}
          onSendText={onSendText}
          onExecuteRoll={onExecuteRoll}
          onAfterTextSent={onAfterTextSent}
        />

        <div className="cp-dock-group">
          <DockIconButton
            active={Boolean(openCharacterId)}
            title="Meu Pinguim (Ficha)"
            iconAsset="icones/iconeFicha.png"
            iconAlt="Meu Pinguim"
            onClick={onOpenMyCharacter}
          />

          <DockIconButton
            active={compendiumModalOpen}
            title="Livro / Compêndio"
            iconAsset="icones/iconeCompendio.png"
            iconAlt="Livro / Compêndio"
            onClick={onOpenCompendium}
          />

          <DockIconButton
            active={activeDockModule === "journal"}
            title="Diários e Teias"
            iconAsset="icones/iconeDiarios.png"
            iconAlt="Diários e Teias"
            onClick={() => onSelectDockModule("journal")}
          />

          <DockIconButton
            active={gmModalOpen}
            title="Lista de Amigos / Agentes"
            iconAsset="icones/iconeListaMembros.webp"
            iconAlt="Lista de Amigos"
            onClick={onOpenGmModal}
          />
        </div>
      </nav>
    </>
  );
}
