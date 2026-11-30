/**
 * Resolve o caminho de um asset estático em `public/` respeitando `import.meta.env.BASE_URL`.
 */
export function getAssetUrl(assetPath) {
  const base = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
  const cleanPath = String(assetPath || "").replace(/^\/+/, "");
  return cleanPath ? `${base}/${cleanPath}` : `${base}/`;
}
