import { MESSAGE_TYPES } from "../../domain/constants.js";
import EmoteMessageCard from "./EmoteMessageCard";
import RollMessageCard from "./RollMessageCard";
import SkillPingCard from "./SkillPingCard";
import TextMessageCard from "./TextMessageCard";

export const MESSAGE_RENDERERS = Object.freeze({
  [MESSAGE_TYPES.EMOTE]: EmoteMessageCard,
  [MESSAGE_TYPES.SKILL_PING]: SkillPingCard,
  [MESSAGE_TYPES.ROLL]: RollMessageCard,
  [MESSAGE_TYPES.TEXT]: TextMessageCard
});

export function resolveMessageRenderer(msg) {
  const type = msg?.type || MESSAGE_TYPES.TEXT;
  const rollKind = msg?.roll?.kind || null;
  if (rollKind && MESSAGE_RENDERERS[`${type}:${rollKind}`]) {
    return MESSAGE_RENDERERS[`${type}:${rollKind}`];
  }
  return MESSAGE_RENDERERS[type] || MESSAGE_RENDERERS[MESSAGE_TYPES.TEXT];
}
