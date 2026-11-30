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
  campaignId = DEFAULT_CAMPAIGN_ID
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

  const syncCached = mediaId ? getCachedMediaSync(mediaId, campaignId) : null;
  const syncMeta = mediaId ? getCachedMediaMetadataSync(mediaId, campaignId) : null;

  useEffect(() => {
    if (!mediaId || externalUrl) return;
    const key = `${campaignId}:${mediaId}`;
    let cancelled = false;

    if (!getCachedMediaSync(mediaId, campaignId)) {
      getMediaDataUrl(mediaId, campaignId)
        .then((dataUrl) => {
          if (!cancelled) {
            setResolvedState({
              key,
              url: dataUrl,
              metadata: getCachedMediaMetadataSync(mediaId, campaignId)
            });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResolvedState({ key, url: null, metadata: null });
          }
        });
    } else if (!getCachedMediaMetadataSync(mediaId, campaignId)) {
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
    }

    return () => {
      cancelled = true;
    };
  }, [mediaId, externalUrl, campaignId]);

  if (externalUrl) {
    return { url: externalUrl, loading: false, metadata: null };
  }

  if (!mediaId) {
    return { url: null, loading: false, metadata: null };
  }

  const activeMeta =
    syncMeta ||
    (resolvedState.key === cacheKey ? resolvedState.metadata : null) ||
    (metadataState.key === cacheKey ? metadataState.metadata : null);

  if (syncCached) {
    return { url: syncCached, loading: false, metadata: activeMeta };
  }

  if (resolvedState.key === cacheKey) {
    return { url: resolvedState.url, loading: false, metadata: activeMeta };
  }

  return { url: null, loading: true, metadata: activeMeta };
}

