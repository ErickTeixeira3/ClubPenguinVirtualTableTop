import { useCallback, useMemo, useRef, useState } from "react";
import { ID_PREFIXES, TOKEN_KINDS } from "../../domain/constants.js";
import { AppError, ERROR_CODES } from "../../domain/errors.js";
import {
  canDeleteToken as canDeleteTokenPermission,
  toControlledByMap
} from "../../domain/permissions.js";

function buildNpcResourceSecretPatch({
  isCurrentDirty,
  isMaxDirty,
  formPool,
  livePool
}) {
  if (!isCurrentDirty && !isMaxDirty) return undefined;
  if (formPool === null) return null;
  if (!formPool || typeof formPool !== "object") return undefined;
  if (isCurrentDirty && isMaxDirty) return formPool;
  if (livePool && typeof livePool === "object") {
    if (isMaxDirty) return { max: formPool.max };
    if (isCurrentDirty) return { current: formPool.current };
  }
  return formPool;
}

/**
 * Gerencia ações de edição de token no tabuleiro: modal de criação/edição
 * (PC, NPC e token livre com dirtyFields/resourceDeltas) e ações rápidas
 * (visibilidade, exibição de nome e ajuste rápido de HP).
 */
export function useBoardTokenActions({
  tokens = [],
  allCharacters = [],
  secretsByTokenId = {},
  isGM = false,
  currentUid = null,
  fogEnabled = false,
  effectiveLayer = "tokens",
  widthPx = 1920,
  heightPx = 1080,
  cellSizePx = 64,
  grid,
  snapCoordinate,
  canControlToken,
  createFreeToken,
  updateTokenEditable,
  updateTokenAdmin,
  adjustTokenResource,
  setTokenVisibility,
  uploadTokenMedia,
  onSyncTokenToCharacter,
  onAdjustPcResource,
  createOpId = null
}) {
  const [tokenModalState, setTokenModalState] = useState({
    open: false,
    editingTokenId: null
  });
  const attemptOpRef = useRef({ key: null, opId: null });
  const opSeqRef = useRef(0);

  const editingToken = useMemo(
    () =>
      tokenModalState.editingTokenId
        ? tokens.find((t) => t.id === tokenModalState.editingTokenId) || null
        : null,
    [tokenModalState.editingTokenId, tokens]
  );

  const editingTokenCharacterId = editingToken?.characterId || null;
  const editingTokenLinkedChar = useMemo(
    () =>
      editingTokenCharacterId
        ? allCharacters.find((c) => c.id === editingTokenCharacterId) || null
        : null,
    [editingTokenCharacterId, allCharacters]
  );

  const canDeleteToken = useCallback(
    (tok) => canDeleteTokenPermission(tok, { uid: currentUid, isGM }),
    [isGM, currentUid]
  );

  const handleOpenEditTokenModal = useCallback((tok) => {
    attemptOpRef.current = { key: null, opId: null };
    setTokenModalState({ open: true, editingTokenId: tok?.id || null });
  }, []);

  const handleOpenNewTokenModal = useCallback(() => {
    attemptOpRef.current = { key: null, opId: null };
    setTokenModalState({ open: true, editingTokenId: null });
  }, []);

  const handleCloseTokenModal = useCallback(() => {
    attemptOpRef.current = { key: null, opId: null };
    setTokenModalState({ open: false, editingTokenId: null });
  }, []);

  const handleSaveTokenModal = useCallback(
    async (formData, compressedImage) => {
      if (tokenModalState.editingTokenId && !editingToken) {
        throw new AppError(ERROR_CODES.NOT_FOUND, "O token não está mais no mapa.");
      }
      const isEditingPc = editingToken?.kind === TOKEN_KINDS.PC;
      let nextImage = null;
      if (compressedImage) {
        const keepPrivateUntilPublished =
          Boolean(formData.hidden) || Boolean(isGM && !isEditingPc && fogEnabled);
        const visibleTo = keepPrivateUntilPublished
          ? [currentUid].filter(Boolean)
          : ["ALL"];
        const uploaded = await uploadTokenMedia({
          compressed: compressedImage,
          visibleTo
        });
        if (uploaded?.mediaId) {
          nextImage = { mediaId: uploaded.mediaId, url: null };
        }
      } else if (formData.externalUrl) {
        nextImage = { mediaId: null, url: formData.externalUrl };
      }

      if (editingToken) {
        const dirty =
          formData.dirtyFields && typeof formData.dirtyFields === "object"
            ? formData.dirtyFields
            : null;
        const isDirty = (field) => (dirty ? Boolean(dirty[field]) : true);
        const imageChanged =
          isDirty("image") || Boolean(compressedImage) || Boolean(formData.imageCleared);
        const resolvedImage = formData.imageCleared
          ? { mediaId: null, url: null }
          : (nextImage ?? editingToken.image);

        if (editingToken.kind === TOKEN_KINDS.PC) {
          const adminPatch = {};
          if (isGM) {
            if (isDirty("layer") && formData.layer !== editingToken.layer) {
              adminPatch.layer = formData.layer;
            }
            if (
              isDirty("hidden") &&
              Boolean(formData.hidden) !== Boolean(editingToken.hidden)
            ) {
              adminPatch.hidden = formData.hidden;
            }
            if (isDirty("controlledBy")) {
              const prevControlled = toControlledByMap(editingToken.controlledBy);
              const nextControlled = toControlledByMap(formData.controlledBy);
              const prevKeys = Object.keys(prevControlled).sort();
              const nextKeys = Object.keys(nextControlled).sort();
              const controlledChanged =
                prevKeys.length !== nextKeys.length ||
                prevKeys.some((k, idx) => k !== nextKeys[idx]);
              if (controlledChanged) {
                adminPatch.controlledBy = formData.controlledBy;
              }
            }
            if (Object.keys(adminPatch).length > 0) {
              await updateTokenAdmin(editingToken, adminPatch);
            }
          }

          // U3: grava max/campos na ficha antes dos deltas transacionais de current, com opId por recurso.
          const hpDelta = formData.resourceDeltas?.hp;
          const mpDelta = formData.resourceDeltas?.mp;
          const hasHpDelta =
            isDirty("hpCurrent") && typeof hpDelta === "number" && Number.isFinite(hpDelta);
          const hasMpDelta =
            isDirty("mpCurrent") && typeof mpDelta === "number" && Number.isFinite(mpDelta);
          const pcUpdates = {};
          const pcBars = {};
          if (isDirty("label")) pcUpdates.label = formData.label;
          if (isDirty("ringColor")) pcUpdates.ringColor = formData.ringColor;
          if (isDirty("showName")) pcUpdates.showName = formData.showName;
          if (isDirty("sizeInCells")) pcUpdates.sizeInCells = formData.sizeInCells;
          if (imageChanged) pcUpdates.image = resolvedImage;
          if (isDirty("defense")) pcUpdates.defense = formData.defense;
          if (isDirty("hpMax") && formData.hp?.max != null) {
            pcBars.hpMax = formData.hp.max;
          }
          if (isDirty("mpMax") && formData.mp?.max != null) {
            pcBars.mpMax = formData.mp.max;
          }
          if (isDirty("hpCurrent") && !hasHpDelta && formData.hp?.current != null) {
            pcBars.hpCurrent = formData.hp.current;
          }
          if (isDirty("mpCurrent") && !hasMpDelta && formData.mp?.current != null) {
            pcBars.mpCurrent = formData.mp.current;
          }
          if (Object.keys(pcBars).length > 0) {
            pcUpdates.bars = pcBars;
          }

          let submitOpId =
            typeof formData.submitOpId === "string" && formData.submitOpId.trim()
              ? formData.submitOpId.trim()
              : null;
          if (!submitOpId && ((hasHpDelta && hpDelta !== 0) || (hasMpDelta && mpDelta !== 0))) {
            const attemptKey = JSON.stringify({
              tokenId: editingToken.id,
              hpDelta: hasHpDelta ? hpDelta : null,
              mpDelta: hasMpDelta ? mpDelta : null,
              hpMax: pcBars.hpMax ?? null,
              mpMax: pcBars.mpMax ?? null,
              dirty: dirty || null
            });
            if (attemptOpRef.current.key !== attemptKey || !attemptOpRef.current.opId) {
              opSeqRef.current += 1;
              let nextOpId = null;
              if (typeof createOpId === "function") {
                nextOpId = createOpId();
              } else {
                const suffix =
                  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                    ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
                    : `${Date.now().toString(36)}_${opSeqRef.current}`;
                nextOpId = `${ID_PREFIXES.OPERATION}_${suffix}`;
              }
              attemptOpRef.current = { key: attemptKey, opId: nextOpId };
            }
            submitOpId = attemptOpRef.current.opId;
          }

          if (Object.keys(pcUpdates).length > 0) {
            await onSyncTokenToCharacter?.(editingToken, pcUpdates);
          }
          if (hasHpDelta && hpDelta !== 0) {
            await onAdjustPcResource?.(editingToken.characterId, "hp", hpDelta, {
              opId: `${submitOpId}_hp`
            });
          }
          if (hasMpDelta && mpDelta !== 0) {
            await onAdjustPcResource?.(editingToken.characterId, "mp", mpDelta, {
              opId: `${submitOpId}_mp`
            });
          }
          attemptOpRef.current = { key: null, opId: null };
          return;
        }

        if (isGM) {
          const tokenPatch = {};
          if (isDirty("label")) tokenPatch.label = formData.label;
          if (isDirty("layer")) tokenPatch.layer = formData.layer;
          if (isDirty("hidden")) tokenPatch.hidden = formData.hidden;
          if (isDirty("controlledBy")) tokenPatch.controlledBy = formData.controlledBy;
          if (isDirty("sizeInCells")) tokenPatch.sizeInCells = formData.sizeInCells;
          if (isDirty("ringColor")) tokenPatch.ringColor = formData.ringColor;
          if (isDirty("showName")) tokenPatch.showName = formData.showName;
          if (imageChanged) tokenPatch.image = resolvedImage;

          const liveSecret = secretsByTokenId[editingToken.id] || null;
          const secretPatch = {};
          if (isDirty("defense")) secretPatch.defense = formData.defense;
          const hpPatch = buildNpcResourceSecretPatch({
            isCurrentDirty: isDirty("hpCurrent"),
            isMaxDirty: isDirty("hpMax"),
            formPool: formData.hp,
            livePool: liveSecret?.hp || null
          });
          if (hpPatch !== undefined) secretPatch.hp = hpPatch;
          const mpPatch = buildNpcResourceSecretPatch({
            isCurrentDirty: isDirty("mpCurrent"),
            isMaxDirty: isDirty("mpMax"),
            formPool: formData.mp,
            livePool: liveSecret?.mp || null
          });
          if (mpPatch !== undefined) secretPatch.mp = mpPatch;
          if (isDirty("showBarsToPlayers")) {
            secretPatch.showBarsToPlayers = formData.showBarsToPlayers;
          }

          const hasSecretUpdates = Object.keys(secretPatch).length > 0;
          if (Object.keys(tokenPatch).length > 0 || hasSecretUpdates) {
            await updateTokenAdmin(editingToken, tokenPatch, {
              currentSecret: liveSecret,
              secretPatch: hasSecretUpdates ? secretPatch : null
            });
          }
        } else {
          const editablePatch = {};
          if (isDirty("label")) editablePatch.label = formData.label;
          if (isDirty("sizeInCells")) editablePatch.sizeInCells = formData.sizeInCells;
          if (isDirty("ringColor")) editablePatch.ringColor = formData.ringColor;
          if (isDirty("showName")) editablePatch.showName = formData.showName;
          if (imageChanged) editablePatch.image = resolvedImage;
          if (Object.keys(editablePatch).length > 0) {
            await updateTokenEditable(editingToken, editablePatch);
          }
        }
        return;
      }

      const centerX = snapCoordinate(widthPx / 2 - cellSizePx / 2, grid.offsetX);
      const centerY = snapCoordinate(heightPx / 2 - cellSizePx / 2, grid.offsetY);
      await createFreeToken({
        ...formData,
        image: nextImage || { mediaId: null, url: null },
        layer: formData.layer || effectiveLayer,
        x: centerX,
        y: centerY
      });
    },
    [
      tokenModalState.editingTokenId,
      editingToken,
      isGM,
      fogEnabled,
      currentUid,
      uploadTokenMedia,
      updateTokenAdmin,
      onAdjustPcResource,
      onSyncTokenToCharacter,
      secretsByTokenId,
      updateTokenEditable,
      snapCoordinate,
      widthPx,
      cellSizePx,
      grid.offsetX,
      grid.offsetY,
      heightPx,
      createFreeToken,
      effectiveLayer,
      createOpId
    ]
  );

  const handleQuickToggleVisibility = useCallback(
    async (token) => {
      if (!isGM) return;
      try {
        await setTokenVisibility(token, !token.hidden);
      } catch {
        // Erro já notificado pelo hook.
      }
    },
    [isGM, setTokenVisibility]
  );

  const handleQuickToggleName = useCallback(
    async (token) => {
      if (!token || (!isGM && !canControlToken(token))) return;
      const nextShowName = token.showName === false;
      try {
        if (token.kind === TOKEN_KINDS.PC) {
          await onSyncTokenToCharacter?.(token, { showName: nextShowName });
        } else if (isGM) {
          await updateTokenAdmin(token, { showName: nextShowName });
        } else {
          await updateTokenEditable(token, { showName: nextShowName });
        }
      } catch {
        // Erro já notificado pelo hook/provider.
      }
    },
    [isGM, canControlToken, onSyncTokenToCharacter, updateTokenAdmin, updateTokenEditable]
  );

  // Ajuste rápido de HP: PC → Firestore (U3); NPC/livre → transação em `tokenSecrets`
  const handleQuickAdjustHp = useCallback(
    async (token, delta) => {
      if (!token || (!isGM && !canControlToken(token)) || !delta) return;
      try {
        if (token.kind === TOKEN_KINDS.PC && token.characterId) {
          await onAdjustPcResource?.(token.characterId, "hp", delta);
          return;
        }
        await adjustTokenResource(token, "hp", delta);
      } catch {
        // Erro já notificado pelo hook.
      }
    },
    [isGM, canControlToken, onAdjustPcResource, adjustTokenResource]
  );

  return {
    tokenModalState,
    editingToken,
    editingTokenLinkedChar,
    canDeleteToken,
    handleOpenEditTokenModal,
    handleOpenNewTokenModal,
    handleCloseTokenModal,
    handleSaveTokenModal,
    handleQuickToggleVisibility,
    handleQuickToggleName,
    handleQuickAdjustHp
  };
}
