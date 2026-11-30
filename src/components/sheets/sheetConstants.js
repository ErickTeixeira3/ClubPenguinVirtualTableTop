import {
  EFFECT_TYPES,
  SKILL_AOE_TYPES,
  SKILL_RANGE_TYPES,
  TRIGGER_TYPES
} from "../../domain/constants.js";

/**
 * Constantes e seletores puros compartilhados pelos componentes da Ficha.
 */
export const TRIGGER_TYPE_OPTIONS = Object.freeze([
  { id: TRIGGER_TYPES.ACTIVE, label: "Ativa (Uso Direto)" },
  { id: TRIGGER_TYPES.ON_HIT, label: "Ao Acertar (Gatilho)" },
  { id: TRIGGER_TYPES.ON_CRIT, label: "Ao Critar (Gatilho)" },
  { id: TRIGGER_TYPES.ON_BEING_HIT, label: "Ao Receber Golpe (Reação)" },
  { id: TRIGGER_TYPES.ON_SAVE, label: "Em Teste de Resistência" },
  { id: TRIGGER_TYPES.PASSIVE, label: "Passiva" }
]);

export const EFFECT_TYPE_OPTIONS = Object.freeze([
  { id: EFFECT_TYPES.DAMAGE, label: "Dano (PV)", resourceKey: "hp", deltaSign: -1 },
  { id: EFFECT_TYPES.HEAL, label: "Cura (PV)", resourceKey: "hp", deltaSign: 1 },
  { id: EFFECT_TYPES.MP_DAMAGE, label: "Dreno de Energia (PE)", resourceKey: "mp", deltaSign: -1 },
  { id: EFFECT_TYPES.MP_HEAL, label: "Recuperar Energia (PE)", resourceKey: "mp", deltaSign: 1 },
  { id: EFFECT_TYPES.UTILITY, label: "Utilidade / Condição", resourceKey: null, deltaSign: 0 }
]);

export const SKILL_RANGE_TYPE_OPTIONS = Object.freeze([
  { id: SKILL_RANGE_TYPES.SELF, label: "Próprio" },
  { id: SKILL_RANGE_TYPES.TOUCH, label: "Toque" },
  { id: SKILL_RANGE_TYPES.RANGED, label: "Distância" }
]);

export const SKILL_AOE_TYPE_OPTIONS = Object.freeze([
  { id: SKILL_AOE_TYPES.SINGLE, label: "Alvo Único" },
  { id: SKILL_AOE_TYPES.CIRCLE, label: "Circular" },
  { id: SKILL_AOE_TYPES.CONE, label: "Cônica" }
]);
export const CARD_COLORS = Object.freeze([
  "#008be3", // CP Blue Classic
  "#02529c", // CP Navy Deep
  "#c62828", // Vermelho
  "#2e7d32", // Verde
  "#f59f00", // Laranja
  "#d84315", // Marrom
  "#6a1b9a", // Roxo
  "#ad1457", // Rosa
  "#00838f", // Turquesa
  "#1a202c"  // Preto
]);

export const TABS = Object.freeze([
  { id: "inventory", label: "Inventário" },
  { id: "attributes", label: "Atributos" },
  { id: "skills", label: "Skills" },
  { id: "notes", label: "História & Notas" },
  { id: "rolls", label: "Rolagens & Ações" }
]);

export function resolveItemIcon(item) {
  if (!item) return "sword";
  if (typeof item === "string") return item.trim() || "sword";
  return typeof item.icon === "string" && item.icon.trim()
    ? item.icon.trim()
    : "sword";
}

export function toSortedEntries(collection, keyField = "id") {
  if (Array.isArray(collection)) {
    return collection.filter(Boolean);
  }
  if (!collection || typeof collection !== "object") {
    return [];
  }
  return Object.entries(collection)
    .map(([mapKey, value]) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
      }
      return value[keyField] ? value : { [keyField]: mapKey, ...value };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const orderDiff = (Number(a.order) || 0) - (Number(b.order) || 0);
      if (orderDiff !== 0) return orderDiff;
      const aId = String(a[keyField] || a.name || a.label || "");
      const bId = String(b[keyField] || b.name || b.label || "");
      return aId.localeCompare(bId);
    });
}
