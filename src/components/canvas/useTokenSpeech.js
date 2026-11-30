import { useCallback, useMemo } from "react";
import { getMessageTimestampMs } from "../../engines/chat/index.js";

/**
 * Seletor da origem de fala diretamente sobre o schema v2 de mensagens.
 * FUN-04: identifica falas exclusivamente por `tokenId` ou `characterId` (sem casar nomes).
 */
export function getSpeechSource(msg) {
  if (!msg || typeof msg !== "object") return null;

  const type = msg.type || "text";
  const icon = msg.emote?.icon || msg.roll?.icon || null;
  const content = typeof msg.content === "string" ? msg.content : "";
  const isText = type === "text" && Boolean(content.trim());
  const isEmote = type === "emote" && Boolean(icon);
  const isRollWithIcon = type === "roll" && Boolean(icon);

  if (!isText && !isEmote && !isRollWithIcon) {
    return null;
  }

  return {
    tokenId: msg.tokenId || msg.sender?.tokenId || null,
    characterId: msg.sender?.characterId || null,
    speech: {
      id: msg.id || null,
      text: isEmote || isRollWithIcon ? null : content,
      icon: isEmote || isRollWithIcon ? icon : null,
      timestampMs: getMessageTimestampMs(msg.createdAt)
    }
  };
}

export function useTokenSpeech(messages = []) {
  const latestSpeeches = useMemo(() => {
    const byTokenId = {};
    const byCharId = {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return { byTokenId, byCharId };
    }

    for (const msg of messages) {
      const parsed = getSpeechSource(msg);
      if (!parsed) continue;
      if (parsed.tokenId) {
        byTokenId[parsed.tokenId] = parsed.speech;
      }
      if (parsed.characterId) {
        byCharId[parsed.characterId] = parsed.speech;
      }
    }

    return { byTokenId, byCharId };
  }, [messages]);

  const getTokenSpeech = useCallback(
    (token) => {
      if (!token) return null;
      if (token.id && latestSpeeches.byTokenId[token.id]) {
        return latestSpeeches.byTokenId[token.id];
      }
      if (token.characterId && latestSpeeches.byCharId[token.characterId]) {
        return latestSpeeches.byCharId[token.characterId];
      }
      return null;
    },
    [latestSpeeches]
  );

  return { getTokenSpeech };
}
