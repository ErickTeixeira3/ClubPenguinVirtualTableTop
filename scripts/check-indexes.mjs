import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FIRESTORE_QUERIES_MANIFEST } from "../src/infra/queries.manifest.js";

const ARRAY_OPS = new Set(["array-contains", "array-contains-any"]);
const EQUALITY_OPS = new Set(["==", "in"]);
const RANGE_OPS = new Set(["<", "<=", ">", ">=", "!=", "not-in"]);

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

export function validateIndexes({ manifest, indexesDoc, firebaseConfig }) {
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

  return {
    ok: errors.length === 0,
    totalQueries: (manifest || []).length,
    compositeQueries: compositeQueries.length,
    totalIndexes: indexes.length,
    errors
  };
}

function main() {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const indexesPath = path.join(repoRoot, "firestore.indexes.json");
  const firebasePath = path.join(repoRoot, "firebase.json");

  const indexesDoc = JSON.parse(fs.readFileSync(indexesPath, "utf8"));
  const firebaseConfig = JSON.parse(fs.readFileSync(firebasePath, "utf8"));

  const report = validateIndexes({
    manifest: FIRESTORE_QUERIES_MANIFEST,
    indexesDoc,
    firebaseConfig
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
    `Índices Firestore OK — ${report.compositeQueries} consultas compostas cobertas por ${report.totalIndexes} índices (${report.totalQueries} consultas no manifesto).`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
