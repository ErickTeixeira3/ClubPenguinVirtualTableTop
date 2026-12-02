import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FIRESTORE_QUERIES_MANIFEST } from "../src/infra/queries.manifest.js";

const ARRAY_OPS = new Set(["array-contains", "array-contains-any"]);
const EQUALITY_OPS = new Set(["==", "in"]);
const RANGE_OPS = new Set(["<", "<=", ">", ">=", "!=", "not-in"]);

const COLLECTION_PATH_HELPER_MAP = {
  charactersCollectionPath: "characters",
  foldersCollectionPath: "folders",
  notesCollectionPath: "notes",
  scenesCollectionPath: "scenes",
  compendiumCollectionPath: "compendium",
  messagesCollectionPath: "messages",
  pendingCostsCollectionPath: "pendingCosts",
  invitesCollectionPath: "invites",
  membersCollectionPath: "members",
  mediaCollectionPath: "media"
};

function stripCommentsForQueryScan(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function findBalancedParenEnd(text, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        i += text[i] === "\\" ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function splitTopLevelArgs(argsText) {
  const args = [];
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let start = 0;
  let i = 0;
  while (i < argsText.length) {
    const ch = argsText[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < argsText.length && argsText[i] !== quote) {
        i += argsText[i] === "\\" ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen -= 1;
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket -= 1;
    else if (ch === "{") depthBrace += 1;
    else if (ch === "}") depthBrace -= 1;
    else if (ch === "," && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      args.push(argsText.slice(start, i).trim());
      start = i + 1;
    }
    i += 1;
  }
  const tail = argsText.slice(start).trim();
  if (tail) args.push(tail);
  return args;
}

function extractWhereCalls(text) {
  const results = [];
  const re = /\bwhere\s*\(/g;
  for (const match of text.matchAll(re)) {
    const openIdx = text.indexOf("(", match.index);
    const closeIdx = findBalancedParenEnd(text, openIdx);
    if (closeIdx === -1) continue;
    const parts = splitTopLevelArgs(text.slice(openIdx + 1, closeIdx));
    const fieldMatch = parts[0]?.match(/^["']([^"']+)["']$/);
    const opMatch = parts[1]?.match(/^["']([^"']+)["']$/);
    if (fieldMatch && opMatch) {
      results.push({ fieldPath: fieldMatch[1], op: opMatch[1] });
    }
  }
  return results;
}

function extractOrderByCalls(text) {
  const results = [];
  const re = /\borderBy\s*\(/g;
  for (const match of text.matchAll(re)) {
    const openIdx = text.indexOf("(", match.index);
    const closeIdx = findBalancedParenEnd(text, openIdx);
    if (closeIdx === -1) continue;
    const parts = splitTopLevelArgs(text.slice(openIdx + 1, closeIdx));
    const fieldMatch = parts[0]?.match(/^["']([^"']+)["']$/);
    if (!fieldMatch) continue;
    const dirRaw = parts[1]?.match(/^["']([^"']+)["']$/)?.[1]?.toLowerCase() || "asc";
    results.push({
      fieldPath: fieldMatch[1],
      direction: dirRaw === "desc" ? "DESCENDING" : "ASCENDING"
    });
  }
  return results;
}

function inferCollectionGroup(queryIndex, cleanCode, firstArg) {
  const tryMatch = (snippet) => {
    for (const [helper, colName] of Object.entries(COLLECTION_PATH_HELPER_MAP)) {
      if (snippet.includes(`${helper}(`)) return colName;
    }
    const collectionLiteral = snippet.match(/\bcollection\s*\([^,]+,\s*["']([^"']+)["']/);
    if (collectionLiteral) {
      const segments = collectionLiteral[1].split("/").filter(Boolean);
      return segments.at(-1) || null;
    }
    return null;
  };

  const direct = tryMatch(firstArg || "");
  if (direct) return direct;

  const lookback = cleanCode.slice(Math.max(0, queryIndex - 700), queryIndex);
  const varName = firstArg?.match(/^[A-Za-z_$][\w$]*$/) ? firstArg : null;
  if (varName) {
    const assignRe = new RegExp(`(?:const|let|var)\\s+${varName}\\s*=([\\s\\S]*?);`, "g");
    let lastMatch = null;
    for (const m of lookback.matchAll(assignRe)) {
      lastMatch = m[1];
    }
    if (lastMatch) {
      const fromVar = tryMatch(lastMatch);
      if (fromVar) return fromVar;
    }
  }
  return tryMatch(lookback.slice(-220));
}

export function scanServiceQueries({ servicesDir, repoRoot = defaultRepoRoot } = {}) {
  if (!servicesDir || !fs.existsSync(servicesDir)) return [];
  const entries = fs.readdirSync(servicesDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && /\.(js|mjs)$/.test(entry.name))
    .map((entry) => path.join(servicesDir, entry.name))
    .sort();

  const scanned = [];
  for (const file of files) {
    const rawCode = fs.readFileSync(file, "utf8");
    const cleanCode = stripCommentsForQueryScan(rawCode);
    const relSource = path.relative(repoRoot, file).split(path.sep).join("/");
    const queryRe = /(?<![.\w$])query\s*\(/g;

    for (const match of cleanCode.matchAll(queryRe)) {
      const openIdx = cleanCode.indexOf("(", match.index);
      const closeIdx = findBalancedParenEnd(cleanCode, openIdx);
      if (closeIdx === -1) continue;
      const line = cleanCode.slice(0, match.index).split("\n").length;
      const argsText = cleanCode.slice(openIdx + 1, closeIdx);
      const args = splitTopLevelArgs(argsText);
      const collectionGroup = inferCollectionGroup(match.index, cleanCode, args[0]);
      const baseFilters = extractWhereCalls(argsText);
      const baseOrderBy = extractOrderByCalls(argsText);

      let extraConditionalSets = [[]];
      const lookback = cleanCode.slice(Math.max(0, match.index - 1000), match.index);
      const spreadMatches = [...argsText.matchAll(/\.\.\.([A-Za-z_$][\w$]*)(?:\s*\([^)]*\))?/g)];
      for (const sp of spreadMatches) {
        const spreadName = sp[1];
        if (spreadName === "buildVisibilityConstraints") {
          extraConditionalSets = [
            [],
            [{ fieldPath: "visibleTo", op: "array-contains-any" }]
          ];
          continue;
        }
        const declRe = new RegExp(`(?:const|let)\\s+${spreadName}\\s*=\\s*(\\[[\\s\\S]*?\\]);`, "g");
        let blockSnippet = "";
        for (const decl of lookback.matchAll(declRe)) {
          blockSnippet = lookback.slice(decl.index);
        }
        if (blockSnippet) {
          const condFilters = extractWhereCalls(blockSnippet);
          const unshifted = condFilters.filter((f) =>
            !baseFilters.some((b) => b.fieldPath === f.fieldPath && b.op === f.op)
          );
          if (unshifted.length > 0) {
            extraConditionalSets = [[], unshifted];
          }
        }
      }

      const variants = extraConditionalSets.map((extra) => ({
        source: relSource,
        line,
        collectionGroup,
        filters: [...extra, ...baseFilters],
        orderBy: baseOrderBy
      }));
      scanned.push(...variants);
    }
  }
  return scanned;
}

function normalizeQueryShape(q) {
  const filterKeys = Array.from(
    new Set((q.filters || []).map((f) => `${f.fieldPath}:${f.op}`))
  ).sort();
  const orderKeys = (q.orderBy || []).map(
    (o) => `${o.fieldPath}:${o.direction || "ASCENDING"}`
  );
  return `${filterKeys.join("|")}::${orderKeys.join(",")}`;
}

export function validateServiceQueriesAgainstManifest({ manifest = [], scannedQueries = [] } = {}) {
  const errors = [];
  const compositeScanned = scannedQueries.filter(requiresCompositeIndex);

  for (const scanned of compositeScanned) {
    const shape = normalizeQueryShape(scanned);
    const matched = manifest.some((entry) => {
      if (entry.source !== scanned.source) return false;
      if (scanned.collectionGroup && entry.collectionGroup !== scanned.collectionGroup) {
        return false;
      }
      return normalizeQueryShape(entry) === shape;
    });

    if (!matched) {
      errors.push(
        `Consulta composta em ${scanned.source}:${scanned.line} (${scanned.collectionGroup || "genérica"}) ausente de src/infra/queries.manifest.js: filtros=[${scanned.filters
          .map((f) => `${f.fieldPath} ${f.op}`)
          .join(", ")}] orderBy=[${scanned.orderBy
          .map((o) => `${o.fieldPath} ${o.direction}`)
          .join(", ")}]`
      );
    }
  }

  return errors;
}

const defaultRepoRoot = path.resolve(import.meta.dirname, "..");

export function requiresCompositeIndex(queryDef) {
  const filters = Array.isArray(queryDef?.filters) ? queryDef.filters : [];
  const orderBy = Array.isArray(queryDef?.orderBy) ? queryDef.orderBy : [];
  const distinctFilterFields = new Set(filters.map((f) => f.fieldPath));
  const distinctAllFields = new Set([
    ...distinctFilterFields,
    ...orderBy.map((o) => o.fieldPath)
  ]);

  if (distinctAllFields.size > 1) {
    return true;
  }
  if (distinctFilterFields.size === 1 && orderBy.length === 1) {
    const filter = filters[0];
    if (ARRAY_OPS.has(filter.op) || EQUALITY_OPS.has(filter.op)) {
      return false;
    }
  }
  return false;
}

export function buildExpectedSortFields(queryDef) {
  const filters = Array.isArray(queryDef?.filters) ? queryDef.filters : [];
  const orderBy = Array.isArray(queryDef?.orderBy) ? queryDef.orderBy : [];

  const eqMap = new Map();
  const rangeFields = new Set();

  for (const filter of filters) {
    if (ARRAY_OPS.has(filter.op)) {
      eqMap.set(filter.fieldPath, "CONTAINS");
    } else if (EQUALITY_OPS.has(filter.op)) {
      if (!eqMap.has(filter.fieldPath)) {
        eqMap.set(filter.fieldPath, "EQUAL");
      }
    } else if (RANGE_OPS.has(filter.op)) {
      rangeFields.add(filter.fieldPath);
    }
  }

  const orderedRangeAndSort = [];
  const seenSort = new Set();

  for (const item of orderBy) {
    const dir = item.direction || "ASCENDING";
    if (!seenSort.has(item.fieldPath)) {
      seenSort.add(item.fieldPath);
      orderedRangeAndSort.push({ fieldPath: item.fieldPath, direction: dir });
    }
  }

  for (const fieldPath of rangeFields) {
    if (!seenSort.has(fieldPath)) {
      seenSort.add(fieldPath);
      orderedRangeAndSort.push({ fieldPath, direction: "ASCENDING" });
    }
  }

  return { eqMap, orderedRangeAndSort };
}

export function matchesCompositeIndex(queryDef, indexDef) {
  if (!queryDef || !indexDef) return false;
  const queryScope = queryDef.queryScope || "COLLECTION";
  const indexScope = indexDef.queryScope || "COLLECTION";
  if (queryDef.collectionGroup !== indexDef.collectionGroup) return false;
  if (queryScope !== indexScope) return false;

  const indexFields = Array.isArray(indexDef.fields) ? indexDef.fields : [];
  const { eqMap, orderedRangeAndSort } = buildExpectedSortFields(queryDef);

  const expectedCount = eqMap.size + orderedRangeAndSort.length;
  if (indexFields.length !== expectedCount) {
    return false;
  }

  // Prefixo: todos os filtros de igualdade / array-contains em qualquer ordem relativa
  const prefix = indexFields.slice(0, eqMap.size);
  const seenPrefix = new Set();
  for (const field of prefix) {
    const kind = eqMap.get(field.fieldPath);
    if (!kind || seenPrefix.has(field.fieldPath)) {
      return false;
    }
    if (kind === "CONTAINS" && field.arrayConfig !== "CONTAINS") {
      return false;
    }
    if (kind === "EQUAL" && !field.order) {
      return false;
    }
    seenPrefix.add(field.fieldPath);
  }
  if (seenPrefix.size !== eqMap.size) {
    return false;
  }

  // Sufixo: campos de range e orderBy na ordem e direção exatas
  const suffix = indexFields.slice(eqMap.size);
  for (let i = 0; i < orderedRangeAndSort.length; i += 1) {
    const expected = orderedRangeAndSort[i];
    const actual = suffix[i];
    if (
      !actual ||
      actual.fieldPath !== expected.fieldPath ||
      actual.order !== expected.direction
    ) {
      return false;
    }
  }

  return true;
}

function indexSignature(indexDef) {
  const scope = indexDef.queryScope || "COLLECTION";
  const fields = (indexDef.fields || [])
    .map((f) => `${f.fieldPath}:${f.arrayConfig || f.order || ""}`)
    .join(",");
  return `${indexDef.collectionGroup}|${scope}|${fields}`;
}

export function validateIndexes({
  manifest,
  indexesDoc,
  firebaseConfig,
  servicesDir = null,
  repoRoot = defaultRepoRoot
}) {
  const errors = [];
  const indexes = Array.isArray(indexesDoc?.indexes) ? indexesDoc.indexes : [];

  if (firebaseConfig && firebaseConfig?.firestore?.indexes !== "firestore.indexes.json") {
    errors.push(
      `firebase.json deve referenciar "firestore.indexes.json" em firestore.indexes (atual: ${JSON.stringify(firebaseConfig?.firestore?.indexes ?? null)}).`
    );
  }

  const seenSignatures = new Set();
  for (const idx of indexes) {
    const sig = indexSignature(idx);
    if (seenSignatures.has(sig)) {
      errors.push(`Índice composto duplicado em firestore.indexes.json: ${sig}`);
    }
    seenSignatures.add(sig);
  }

  const compositeQueries = (manifest || []).filter(requiresCompositeIndex);
  const usedIndexIndices = new Set();

  for (const q of compositeQueries) {
    const matchedIdx = indexes.findIndex((idx) => matchesCompositeIndex(q, idx));
    if (matchedIdx === -1) {
      errors.push(
        `Índice composto ausente para consulta "${q.id}" (${q.collectionGroup}): filtros=[${q.filters
          .map((f) => `${f.fieldPath} ${f.op}`)
          .join(", ")}] orderBy=[${(q.orderBy || [])
          .map((o) => `${o.fieldPath} ${o.direction || "ASCENDING"}`)
          .join(", ")}]`
      );
    } else {
      usedIndexIndices.add(matchedIdx);
    }
  }

  indexes.forEach((idx, i) => {
    if (!usedIndexIndices.has(i)) {
      errors.push(
        `Índice órfão em firestore.indexes.json sem consulta correspondente no manifesto: ${indexSignature(idx)}`
      );
    }
  });

  let scannedServiceQueries = 0;
  if (servicesDir) {
    const scanned = scanServiceQueries({ servicesDir, repoRoot });
    scannedServiceQueries = scanned.length;
    errors.push(
      ...validateServiceQueriesAgainstManifest({
        manifest: manifest || [],
        scannedQueries: scanned
      })
    );
  }

  return {
    ok: errors.length === 0,
    totalQueries: (manifest || []).length,
    compositeQueries: compositeQueries.length,
    totalIndexes: indexes.length,
    scannedServiceQueries,
    errors
  };
}

function main() {
  const repoRoot = defaultRepoRoot;
  const indexesPath = path.join(repoRoot, "firestore.indexes.json");
  const firebasePath = path.join(repoRoot, "firebase.json");
  const servicesDir = path.join(repoRoot, "src", "services");

  const indexesDoc = JSON.parse(fs.readFileSync(indexesPath, "utf8"));
  const firebaseConfig = JSON.parse(fs.readFileSync(firebasePath, "utf8"));

  const report = validateIndexes({
    manifest: FIRESTORE_QUERIES_MANIFEST,
    indexesDoc,
    firebaseConfig,
    servicesDir,
    repoRoot
  });

  if (!report.ok) {
    console.error("Falha na verificação de índices do Firestore:");
    for (const err of report.errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Índices Firestore OK — ${report.compositeQueries} consultas compostas cobertas por ${report.totalIndexes} índices (${report.totalQueries} consultas no manifesto; ${report.scannedServiceQueries} consultas verificadas em src/services).`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
