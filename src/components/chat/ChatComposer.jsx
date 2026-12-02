import { useMemo, useState } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { useMembers } from "../../contexts/MembersContext";
import {
  MAX_MESSAGE_CONTENT_LENGTH,
  ROLL_KINDS
} from "../../domain/constants.js";
import { resolveSpeakerIdentity } from "../../domain/speakerIdentity.js";
import { parseChatInput } from "../../engines/chat/index.js";
import { useMediaUrl } from "../../hooks/useMediaUrl";
import { notifyError } from "../../hooks/useNotifications.js";
import { getAssetUrl } from "../ui/assetUrl.js";
import CPButton from "../ui/CPButton";

export default function ChatComposer({
  variant = "sidebar",
  campaignId = null,
  activeCharacter = null,
  characters = [],
  canEditCharacter = null,
  rollVisibility = "public",
  isGM = false,
  selectedSpeakerId = undefined,
  onSelectSpeakerId = null,
  onSendText,
  onExecuteRoll,
  onAfterTextSent = null
}) {
  const { user } = useAuth();
  const { myMember, membersByUid } = useMembers();
  const [text, setText] = useState("");
  const [internalSpeakerId, setInternalSpeakerId] = useState(null);
  const userChosenSpeakerId =
    selectedSpeakerId !== undefined ? selectedSpeakerId : internalSpeakerId;
  const setUserChosenSpeakerId = onSelectSpeakerId || setInternalSpeakerId;

  const accessibleCharacters = useMemo(() => {
    if (!Array.isArray(characters)) return [];
    if (isGM) return characters;
    return characters.filter((c) => {
      if (typeof canEditCharacter === "function") {
        return canEditCharacter(c);
      }
      return c.ownerId === user?.uid;
    });
  }, [characters, isGM, canEditCharacter, user?.uid]);

  // A25: falar como jogador mantém character: null explicitamente.
  const speakAs = useMemo(() => {
    if (variant === "dock") {
      return activeCharacter?.id || "player";
    }
    const candidateId =
      userChosenSpeakerId !== null
        ? userChosenSpeakerId
        : activeCharacter?.id || "player";
    if (candidateId === "player") return "player";
    const exists = accessibleCharacters.some((c) => c.id === candidateId);
    return exists ? candidateId : "player";
  }, [variant, userChosenSpeakerId, activeCharacter?.id, accessibleCharacters]);

  const currentCharacter = useMemo(() => {
    if (variant === "dock") return activeCharacter || null;
    if (speakAs === "player") return null;
    return accessibleCharacters.find((c) => c.id === speakAs) || null;
  }, [variant, activeCharacter, speakAs, accessibleCharacters]);

  const { url: selectedCharAvatarUrl } = useMediaUrl(
    currentCharacter?.avatar?.mediaId ?? currentCharacter?.token?.image?.mediaId ?? null,
    currentCharacter?.avatar?.url ?? currentCharacter?.token?.image?.url ?? null,
    campaignId
  );

  const currentIdentity = useMemo(
    () =>
      resolveSpeakerIdentity({
        character: currentCharacter,
        user,
        member: myMember,
        membersByUid,
        resolvedAvatarUrl: selectedCharAvatarUrl
      }),
    [currentCharacter, user, myMember, membersByUid, selectedCharAvatarUrl]
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    const parsed = parseChatInput(text);
    if (parsed.type === "empty") return;

    if (parsed.type === "invalid") {
      notifyError("Informe uma expressão de dados válida após /r.");
      return;
    }

    const submittedText = text;
    setText("");
    const targetCharacter =
      variant === "dock"
        ? activeCharacter || null
        : speakAs === "player"
          ? null
          : currentIdentity.character;

    try {
      if (parsed.type === "roll") {
        await onExecuteRoll?.({
          title: `Rolagem (${parsed.expression})`,
          primaryFormula: parsed.expression,
          primaryLabel: "Resultado",
          rollKind: ROLL_KINDS.CHECK,
          character: targetCharacter,
          senderName: currentIdentity.name,
          senderImage: currentIdentity.image,
          visibility: rollVisibility
        });
        return;
      }

      await onSendText?.({
        content: parsed.text,
        character: targetCharacter,
        senderName: currentIdentity.name,
        senderImage: currentIdentity.image,
        visibility: rollVisibility
      });
      onAfterTextSent?.();
    } catch (err) {
      setText((prev) => (prev === "" ? submittedText : prev));
      notifyError(err, "Não foi possível enviar a mensagem.");
    }
  };

  if (variant === "dock") {
    return (
      <form className="cp-dock-chat-form" onSubmit={handleSubmit}>
        <input
          type="text"
          className="cp-dock-chat-input"
          placeholder="Falar ou /r 1d20+4..."
          maxLength={MAX_MESSAGE_CONTENT_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="cp-dock-chat-send"
          title="Enviar mensagem / rolar"
        >
          <img
            src={getAssetUrl("icones/iconeChat.png")}
            alt="Enviar"
            width="16"
            height="16"
            draggable={false}
            style={{ objectFit: "contain", pointerEvents: "none" }}
          />
        </button>
      </form>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      style={{ display: "flex", flexDirection: "column", gap: "6px" }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "6px",
          background: "#ffffff",
          border: "2px solid var(--cp-blue-border)",
          borderRadius: "10px",
          padding: "4px 8px"
        }}
      >
        <div
          style={{
            width: "24px",
            height: "24px",
            borderRadius: "50%",
            overflow: "hidden",
            border: "1.5px solid #001b3a",
            background: "#e2f1ff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0
          }}
        >
          {currentIdentity.photoURL ? (
            <img
              src={currentIdentity.photoURL}
              alt=""
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : currentIdentity.type === "character" ? (
            <span style={{ fontSize: "12px", fontWeight: "bold" }}>
              {(currentIdentity.name || "P").slice(0, 1).toUpperCase()}
            </span>
          ) : (
            <span style={{ fontSize: "14px" }}>👤</span>
          )}
        </div>

        <select
          aria-label="Falar como"
          value={speakAs}
          onChange={(e) => setUserChosenSpeakerId(e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            background: "transparent",
            border: "none",
            outline: "none",
            fontWeight: 800,
            fontSize: "12px",
            color: "#001b3a",
            cursor: "pointer",
            padding: "2px 0",
            maxHeight: "160px"
          }}
        >
          <option value="player">
            {myMember?.displayName || user?.displayName || "Você"}
          </option>
          {accessibleCharacters.map((char) => (
            <option key={char.id} value={char.id}>
              {char.name}
            </option>
          ))}
        </select>
      </div>

      <div style={{ display: "flex", gap: "6px" }}>
        <input
          type="text"
          className="cp-input"
          style={{ padding: "8px 10px", fontSize: "13px" }}
          placeholder="Mensagem ou /r 1d20+4..."
          maxLength={MAX_MESSAGE_CONTENT_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <CPButton
          type="submit"
          variant="green"
          style={{ padding: "8px 12px", fontSize: "13px" }}
        >
          Enviar
        </CPButton>
      </div>
    </form>
  );
}
