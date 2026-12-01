import { TOKEN_KINDS } from "../../domain/constants.js";
import {
  DEFAULT_COLORS,
  DEFAULT_FREE_TOKEN_DEFENSE
} from "../../domain/defaults.js";
import { normalizeControlledByList } from "../../domain/permissions.js";

export function createInitialTokenModalState({
  initialToken,
  initialSecret,
  linkedCharacter,
  defaultLayer,
  isGM
}) {
  const isPc = initialToken?.kind === TOKEN_KINDS.PC;
  const hpSource = isPc
    ? linkedCharacter?.resources?.hp ||
      (initialToken?.bars?.hpMax != null
        ? { current: initialToken.bars.hpCurrent, max: initialToken.bars.hpMax }
        : null)
    : initialSecret?.hp || null;
  const mpSource = isPc
    ? linkedCharacter?.resources?.mp ||
      (initialToken?.bars?.mpMax != null
        ? { current: initialToken.bars.mpCurrent, max: initialToken.bars.mpMax }
        : null)
    : initialSecret?.mp || null;
  const defenseSource = isPc
    ? linkedCharacter?.defense ?? DEFAULT_FREE_TOKEN_DEFENSE
    : initialSecret?.defense ?? DEFAULT_FREE_TOKEN_DEFENSE;

  const initialValues = {
    label: initialToken?.label || "",
    layer: initialToken?.layer || (isGM ? defaultLayer : "tokens"),
    externalUrl: initialToken?.image?.url || "",
    sizeInCells: initialToken?.sizeInCells || 1,
    ringColor: initialToken?.ringColor || DEFAULT_COLORS.tokenRing,
    hidden: initialToken ? Boolean(initialToken.hidden) : false,
    showName: initialToken ? initialToken.showName !== false : true,
    hpCurrent: hpSource?.current ?? "",
    hpMax: hpSource?.max ?? "",
    mpCurrent: mpSource?.current ?? "",
    mpMax: mpSource?.max ?? "",
    defense: defenseSource,
    showBarsToPlayers: initialSecret ? initialSecret.showBarsToPlayers !== false : true,
    controlledBy: initialToken
      ? normalizeControlledByList(initialToken.controlledBy)
      : isGM
        ? ["ALL"]
        : []
  };

  return {
    ...initialValues,
    compressedImage: null,
    hasExistingImage: Boolean(
      initialToken?.image?.mediaId || initialToken?.image?.url
    ),
    hadExternalUrlOnly: Boolean(
      initialToken?.image?.url && !initialToken?.image?.mediaId
    ),
    imageCleared: false,
    initialValues,
    dirtyFields: {},
    submitting: false,
    errorMsg: ""
  };
}

export function tokenModalReducer(state, action) {
  switch (action.type) {
    case "SET_FIELD": {
      const nextDirty = { ...state.dirtyFields, [action.field]: true };
      const next = { ...state, [action.field]: action.value, dirtyFields: nextDirty };
      if (action.field === "externalUrl") {
        nextDirty.image = true;
        const trimmed = String(action.value || "").trim();
        if (trimmed) {
          next.imageCleared = false;
        } else if (state.hadExternalUrlOnly && !state.compressedImage) {
          next.imageCleared = true;
        }
      }
      return next;
    }
    case "SET_IMAGE": {
      const autoLabel = !state.label.trim() && Boolean(action.fallbackName);
      return {
        ...state,
        compressedImage: action.compressed,
        imageCleared: false,
        label: state.label.trim() ? state.label : action.fallbackName || state.label,
        dirtyFields: {
          ...state.dirtyFields,
          image: true,
          ...(autoLabel ? { label: true } : {})
        },
        errorMsg: ""
      };
    }
    case "CLEAR_IMAGE":
      return {
        ...state,
        compressedImage: null,
        externalUrl: "",
        imageCleared: true,
        dirtyFields: { ...state.dirtyFields, image: true },
        errorMsg: ""
      };
    case "TOGGLE_CONTROLLER": {
      const target = action.uidOrAll;
      if (target === "ALL") {
        return {
          ...state,
          controlledBy: state.controlledBy.includes("ALL") ? [] : ["ALL"],
          dirtyFields: { ...state.dirtyFields, controlledBy: true }
        };
      }
      const withoutAll = state.controlledBy.filter((id) => id !== "ALL");
      const next = withoutAll.includes(target)
        ? withoutAll.filter((id) => id !== target)
        : [...withoutAll, target];
      return {
        ...state,
        controlledBy: next,
        dirtyFields: { ...state.dirtyFields, controlledBy: true }
      };
    }
    case "SUBMIT_START":
      return { ...state, submitting: true, errorMsg: "" };
    case "SUBMIT_ERROR":
      return { ...state, submitting: false, errorMsg: action.message };
    case "SUBMIT_DONE":
      return { ...state, submitting: false };
    default:
      return state;
  }
}
