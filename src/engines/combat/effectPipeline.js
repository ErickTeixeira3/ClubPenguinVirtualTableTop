import { EFFECT_TYPES, EFFECT_TYPE_META } from "../../domain/constants.js";
import { AppError, ERROR_CODES } from "../../domain/errors.js";

export function computeModifiedEffectValue(options = {}) {
  const src = options && typeof options === "object" ? options : {};
  const baseValue = src.baseValue ?? 0;
  const scaleMode = src.scaleMode ?? "full";
  const customValue = src.customValue ?? null;
  const rawEffectType = src.effectType;
  const effectType =
    rawEffectType === undefined || rawEffectType === null
      ? EFFECT_TYPES.DAMAGE
      : rawEffectType;
  const sourceCharacter = src.sourceCharacter ?? null;
  const targetCharacter = src.targetCharacter ?? null;
  const targetToken = src.targetToken ?? null;
  const manualModifiers = Array.isArray(src.manualModifiers)
    ? src.manualModifiers
    : [];
  const modifierHooks = Array.isArray(src.modifierHooks)
    ? src.modifierHooks
    : [];

  if (
    typeof effectType !== "string" ||
    !Object.hasOwn(EFFECT_TYPE_META, effectType)
  ) {
    throw new AppError(
      ERROR_CODES.INVALID_ENUM_VALUE,
      `Tipo de efeito desconhecido: "${String(effectType)}".`,
      { field: "effectType", value: effectType }
    );
  }

  const effectMeta = EFFECT_TYPE_META[effectType];

  const hasCustom =
    scaleMode === "custom" &&
    customValue !== null &&
    customValue !== undefined &&
    customValue !== "";
  const initialBase = Math.max(
    0,
    Number(hasCustom ? customValue : baseValue) || 0
  );

  let current = initialBase;
  const appliedModifiers = [];

  const applyModList = (mods) => {
    for (const mod of mods) {
      const flat = Number(mod.flatDelta) || 0;
      const mult =
        mod.multiplier !== undefined && mod.multiplier !== null
          ? Number(mod.multiplier)
          : 1;
      if (flat !== 0) {
        current = Math.max(0, current + flat);
      }
      if (Number.isFinite(mult) && mult !== 1) {
        current = Math.max(0, current * mult);
      }
      if (flat !== 0 || (Number.isFinite(mult) && mult !== 1)) {
        appliedModifiers.push({
          id: mod.id,
          label: mod.label,
          flatDelta: flat,
          multiplier: mult
        });
      }
    }
  };

  if (scaleMode !== "custom") {
    const outgoingMods = manualModifiers.filter(
      (m) => m && m.phase === "outgoing" && m.enabled !== false
    );
    applyModList(outgoingMods);

    const incomingMods = manualModifiers.filter(
      (m) => m && m.phase !== "outgoing" && m.enabled !== false
    );
    applyModList(incomingMods);

    for (const hookFn of modifierHooks) {
      if (typeof hookFn !== "function") {
        continue;
      }
      const res = hookFn({
        baseValue: initialBase,
        currentValue: current,
        effectType: effectMeta.id,
        sourceCharacter,
        targetCharacter,
        targetToken
      });
      if (res && typeof res === "object") {
        applyModList([
          {
            id: res.id || "hook",
            label: res.label || "Efeito Passivo",
            flatDelta: res.flatDelta,
            multiplier: res.multiplier
          }
        ]);
      }
    }
  } else {
    applyModList(manualModifiers.filter((m) => m && m.enabled !== false));
  }

  let finalValue =
    scaleMode === "half" ? Math.floor(current / 2) : Math.round(current);
  finalValue = Math.max(0, finalValue);

  const resourceDelta =
    finalValue === 0 || effectMeta.deltaSign === 0
      ? 0
      : finalValue * effectMeta.deltaSign;

  return {
    baseValue: initialBase,
    finalValue,
    scaleMode,
    effectType: effectMeta.id,
    resourceKey: effectMeta.resourceKey,
    resourceDelta,
    appliedModifiers
  };
}
