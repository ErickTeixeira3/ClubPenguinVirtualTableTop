import { DEFAULT_GRID_CONFIG } from "../../domain/defaults.js";
import { isReleasedToPlayers } from "../../domain/permissions.js";

export function createInitialSceneEditorState() {
  return {
    editingSceneId: null,
    name: "",
    externalUrl: "",
    selectedImage: null,
    clearImage: false,
    hasExistingMedia: false,
    hasExistingUrl: false,
    isPublic: true,
    grid: { ...DEFAULT_GRID_CONFIG },
    submitting: false,
    errorMsg: ""
  };
}

export function sceneEditorReducer(state, action) {
  switch (action.type) {
    case "RESET":
      return createInitialSceneEditorState();

    case "LOAD_SCENE": {
      const scene = action.scene || {};
      const img = scene.mapImage?.image || {};
      const url = img.url || "";
      return {
        editingSceneId: scene.id || null,
        name: scene.name || "",
        externalUrl: url,
        selectedImage: null,
        clearImage: false,
        hasExistingMedia: Boolean(img.mediaId),
        hasExistingUrl: Boolean(url),
        isPublic: isReleasedToPlayers(scene),
        grid: {
          ...DEFAULT_GRID_CONFIG,
          ...(scene.grid || {})
        },
        submitting: false,
        errorMsg: ""
      };
    }

    case "SET_NAME":
      return { ...state, name: action.value };

    case "SET_EXTERNAL_URL":
      return {
        ...state,
        externalUrl: action.value,
        clearImage: false
      };

    case "SET_SELECTED_IMAGE": {
      const compressed = action.compressed || null;
      const shouldFillName =
        !state.name.trim() && typeof action.fallbackName === "string" && action.fallbackName.trim();
      return {
        ...state,
        selectedImage: compressed,
        clearImage: false,
        errorMsg: "",
        name: shouldFillName ? action.fallbackName.trim() : state.name
      };
    }

    case "CLEAR_IMAGE":
      return {
        ...state,
        selectedImage: null,
        externalUrl: "",
        clearImage: true,
        hasExistingMedia: false,
        hasExistingUrl: false
      };

    case "SET_IS_PUBLIC":
      return { ...state, isPublic: Boolean(action.value) };

    case "SET_GRID_FIELD":
      return {
        ...state,
        grid: {
          ...state.grid,
          [action.field]: action.value
        }
      };

    case "SET_SUBMITTING":
      return { ...state, submitting: Boolean(action.value) };

    case "SET_ERROR":
      return { ...state, errorMsg: action.message || "" };

    default:
      return state;
  }
}
