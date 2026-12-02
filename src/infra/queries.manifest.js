function deepFreeze(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

/**
 * Manifesto canônico das consultas Firestore do aplicativo (DIRETRIZES_ARQUITETURA.md §4.4).
 * `scripts/check-indexes.mjs` valida todas as consultas compostas contra `firestore.indexes.json`
 * e verifica consultas compostas declaradas em `src/services/`.
 */
export const FIRESTORE_QUERIES_MANIFEST = deepFreeze([
  // --- Coleções com visibilidade canônica (src/services/visibilityService.js) ---
  {
    id: "characters.playerVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "characters",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" }
    ],
    orderBy: []
  },
  {
    id: "characters.gmVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "characters",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "isDeleted", op: "==" }],
    orderBy: []
  },
  {
    id: "folders.playerVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "folders",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" }
    ],
    orderBy: []
  },
  {
    id: "folders.gmVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "folders",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "isDeleted", op: "==" }],
    orderBy: []
  },
  {
    id: "notes.playerVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "notes",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" }
    ],
    orderBy: []
  },
  {
    id: "notes.gmVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "notes",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "isDeleted", op: "==" }],
    orderBy: []
  },
  {
    id: "scenes.playerVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "scenes",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" }
    ],
    orderBy: []
  },
  {
    id: "scenes.gmVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "scenes",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "isDeleted", op: "==" }],
    orderBy: []
  },
  {
    id: "compendium.playerVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "compendium",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" }
    ],
    orderBy: []
  },
  {
    id: "compendium.gmVisible",
    source: "src/services/visibilityService.js",
    collectionGroup: "compendium",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "isDeleted", op: "==" }],
    orderBy: []
  },

  // --- Chat paginado por seq (U5, src/services/chatMessageService.js) ---
  {
    id: "messages.playerLiveFromPageStart",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" },
      { fieldPath: "seq", op: ">=" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },
  {
    id: "messages.playerFrozenPage",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" },
      { fieldPath: "seq", op: ">=" },
      { fieldPath: "seq", op: "<=" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },
  {
    id: "messages.gmLiveFromPageStart",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "isDeleted", op: "==" },
      { fieldPath: "seq", op: ">=" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },
  {
    id: "messages.gmFrozenPage",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "isDeleted", op: "==" },
      { fieldPath: "seq", op: ">=" },
      { fieldPath: "seq", op: "<=" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },

  // --- Combate / Árbitro / Sagas / Resistência ---
  {
    id: "messages.gmPendingHitEvaluations",
    source: "src/services/refereeService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "isDeleted", op: "==" },
      { fieldPath: "roll.hitEvaluation.status", op: "==" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },
  {
    id: "messages.actorPendingSagas",
    source: "src/services/operationRunner.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "sender.uid", op: "==" },
      { fieldPath: "status", op: "==" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },
  {
    id: "messages.playerSavingThrowRequestsForCharacter",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "isDeleted", op: "==" },
      { fieldPath: "roll.savingThrowRequest.targetCharacterId", op: "==" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },
  {
    id: "messages.gmSavingThrowRequestsForCharacter",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "isDeleted", op: "==" },
      { fieldPath: "roll.savingThrowRequest.targetCharacterId", op: "==" }
    ],
    orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
  },
  {
    id: "messages.playerSavingThrowResponseExists",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "visibleTo", op: "array-contains-any" },
      { fieldPath: "roll.respondsTo.saveId", op: "==" }
    ],
    orderBy: []
  },
  {
    id: "messages.gmSavingThrowResponseExists",
    source: "src/services/chatMessageService.js",
    collectionGroup: "messages",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "roll.respondsTo.saveId", op: "==" }],
    orderBy: []
  },
  {
    id: "pendingCosts.editorPending",
    source: "src/services/allyCostService.js",
    collectionGroup: "pendingCosts",
    queryScope: "COLLECTION",
    filters: [
      { fieldPath: "characterId", op: "==" },
      { fieldPath: "status", op: "==" }
    ],
    orderBy: []
  },
  {
    id: "pendingCosts.gmPending",
    source: "src/services/allyCostService.js",
    collectionGroup: "pendingCosts",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "status", op: "==" }],
    orderBy: []
  },
  {
    id: "invites.byAcceptedBy",
    source: "src/services/memberService.js",
    collectionGroup: "invites",
    queryScope: "COLLECTION",
    filters: [{ fieldPath: "acceptedBy", op: "==" }],
    orderBy: []
  }
]);
