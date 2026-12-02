import { onSnapshot, query, where } from "firebase/firestore";

/**
 * Fase 4 — Regras canônicas de visibilidade (`visibleTo`, `editableBy`, `scope`).
 * Sem fallback para `visibleToPlayers`, sem leitura por `ownerId` ou `scope == 'party'` fora de `visibleTo`,
 * e sem `or(...)` nas consultas.
 */

/**
 * Consulta canônica única para não-Mestre:
 * `visibleTo array-contains-any ["ALL", uid]` combinado com `isDeleted == false`.
 */
export function buildPlayerVisibilityQuery(colRef, uid) {
  const safeUid = typeof uid === "string" && uid.trim() ? uid.trim() : null;
  const keys = Array.from(new Set(["ALL", safeUid].filter(Boolean)));
  return query(
    colRef,
    where("visibleTo", "array-contains-any", keys),
    where("isDeleted", "==", false)
  );
}

/**
 * Listener canônico de coleção com visibilidade por usuário.
 * Sem `or(...)` nem fallback silencioso.
 */
export function subscribeVisibleCollection({
  colRef,
  isRealGM,
  uid,
  onNext,
  onError
}) {
  const q = isRealGM
    ? query(colRef, where("isDeleted", "==", false))
    : buildPlayerVisibilityQuery(colRef, uid);
  return onSnapshot(q, onNext, onError);
}
