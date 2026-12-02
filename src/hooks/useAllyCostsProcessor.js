import { useEffect, useRef } from "react";
import { useOptionalRuntimeConfig } from "../contexts/RuntimeConfigContext.js";
import {
  applyPendingAllyCost,
  subscribePendingAllyCosts
} from "../services/allyCostService.js";
import { notifyError } from "../services/notificationService.js";

export function useAllyCostsProcessor({
  campaignId,
  uid,
  isGM = false,
  editableCharacterIds = [],
  enabled = true,
  onApplied = null
}) {
  const runtimeConfig = useOptionalRuntimeConfig();
  const clientVersionBlocked = Boolean(runtimeConfig?.clientVersionBlocked);
  const inFlightRef = useRef(new Set());
  const failedNotifiedRef = useRef(new Set());
  const onAppliedRef = useRef(onApplied);
  useEffect(() => {
    onAppliedRef.current = onApplied;
  });

  const editableIdsKey = Array.from(
    new Set(editableCharacterIds.filter(Boolean))
  )
    .sort()
    .join("\u001f");

  useEffect(() => {
    if (!enabled || !campaignId || !uid || clientVersionBlocked) return undefined;
    const ids = isGM ? [null] : editableIdsKey.split("\u001f").filter(Boolean);
    if (!isGM && ids.length === 0) return undefined;

    const process = async (pendingCosts) => {
      for (const pending of pendingCosts) {
        if (!pending?.opId || inFlightRef.current.has(pending.opId)) continue;
        inFlightRef.current.add(pending.opId);
        try {
          const result = await applyPendingAllyCost({
            campaignId,
            opId: pending.opId,
            appliedBy: uid
          });
          failedNotifiedRef.current.delete(pending.opId);
          onAppliedRef.current?.(result);
        } catch (error) {
          if (!failedNotifiedRef.current.has(pending.opId)) {
            failedNotifiedRef.current.add(pending.opId);
            notifyError(error);
          }
        } finally {
          inFlightRef.current.delete(pending.opId);
        }
      }
    };

    const unsubscribers = ids.map((characterId) =>
      subscribePendingAllyCosts({
        campaignId,
        characterId,
        isGM,
        onData: process,
        onError: notifyError
      })
    );
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [
    campaignId,
    uid,
    isGM,
    enabled,
    clientVersionBlocked,
    editableIdsKey
  ]);
}

export default useAllyCostsProcessor;
