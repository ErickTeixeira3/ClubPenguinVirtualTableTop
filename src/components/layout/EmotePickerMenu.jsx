import { useEffect, useRef } from "react";
import { CP_FLASH_ICONS } from "../sheets/CpFlashIcons";
import DockPopupArrow from "./DockPopupArrow";

export default function EmotePickerMenu({
  onSelectEmote,
  onClose,
  anchorRef = null
}) {
  const containerRef = useRef(null);

  // FUN-13: ignora cliques no botão âncora da dock para não fechar e reabrir no click seguinte.
  useEffect(() => {
    const handlePointerDownOutside = (e) => {
      if (containerRef.current && containerRef.current.contains(e.target)) {
        return;
      }
      if (anchorRef?.current && anchorRef.current.contains(e.target)) {
        return;
      }
      onClose();
    };
    document.addEventListener("mousedown", handlePointerDownOutside);
    return () => {
      document.removeEventListener("mousedown", handlePointerDownOutside);
    };
  }, [onClose, anchorRef]);

  return (
    <div
      ref={containerRef}
      className="cp-emote-popup"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="cp-emote-scroll-container">
        <div className="cp-emote-grid">
          {CP_FLASH_ICONS.map((emote) => (
            <button
              key={emote.id}
              type="button"
              className="cp-emote-slot"
              onClick={() => onSelectEmote(emote)}
              title={emote.label}
            >
              <div
                style={{
                  width: "32px",
                  height: "32px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  pointerEvents: "none"
                }}
              >
                {emote.render(30)}
              </div>
            </button>
          ))}
        </div>
      </div>

      <DockPopupArrow />
    </div>
  );
}

