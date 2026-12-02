export function stripAccents(str) {
  if (str === null || str === undefined) {
    return "";
  }
  return String(str)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function normalizeFormulaKey(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "");
}
