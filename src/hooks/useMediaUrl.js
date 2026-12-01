import { useEffect, useState } from "react";
import {
  DEFAULT_CAMPAIGN_ID,
  getCachedMediaMetadataSync,
  getCachedMediaSync,
  getMediaDataUrl,
  getMediaMetadata
} from "../services/mediaService.js";

export function useMediaUrl(
  mediaId,
  externalUrl = null,
  campaignId = DEFAULT_CAMPAIGN_ID,
  { includeMetadata = false } = {}
) {
  const cacheKey = mediaId ? `${campaignId}:${mediaId}` : null;
  const [resolvedState, setResolvedState] = useState({
    key: null,
    url: null,
    metadata: null
  });
  const [metadataState, setMetadataState] = useState({
    key: null,
    metadata: null
  });

  const syncCached = mediaId ? getCachedMediaSync(campaignId, mediaId) : null;
  const syncMeta =
    includeMetadata && mediaId
      ? getCachedMediaMetadataSync(mediaId, campaignId)
      : null;

  useEffect(() => {
    if (!mediaId || externalUrl) return;
    const key = `${campaignId}:${mediaId}`;
    let cancelled = false;

    const ensureMetadataIfNeeded = () => {
      if (!includeMetadata || getCachedMediaMetadataSync(mediaId, campaignId)) {
        return;
      }
      getMediaMetadata(mediaId, campaignId)
        .then((meta) => {
          if (!cancelled) {
            setMetadataState({ key, metadata: meta });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setMetadataState({ key, metadata: null });
          }
        });
    };

    if (!getCachedMediaSync(campaignId, mediaId)) {
      getMediaDataUrl(mediaId, campaignId)
        .then((dataUrl) => {
          if (!cancelled) {
            setResolvedState({
              key,
              url: dataUrl,
              metadata: includeMetadata
                ? getCachedMediaMetadataSync(mediaId, campaignId)
                : null
            });
            if (dataUrl) {
              ensureMetadataIfNeeded();
            }
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResolvedState({ key, url: null, metadata: null });
          }
        });
    } else {
      ensureMetadataIfNeeded();
    }

    return () => {
      cancelled = true;
    };
  }, [mediaId, externalUrl, campaignId, includeMetadata]);

  if (externalUrl) {
    return { url: externalUrl, loading: false, metadata: null };
  }

  if (!mediaId) {
    return { url: null, loading: false, metadata: null };
  }

  const activeMeta = includeMetadata
    ? syncMeta ||
      (resolvedState.key === cacheKey ? resolvedState.metadata : null) ||
      (metadataState.key === cacheKey ? metadataState.metadata : null)
    : null;

  if (syncCached) {
    return { url: syncCached, loading: false, metadata: activeMeta };
  }

  if (resolvedState.key === cacheKey) {
    return { url: resolvedState.url, loading: false, metadata: activeMeta };
  }

  return { url: null, loading: true, metadata: activeMeta };
}

