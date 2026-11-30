import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FIRESTORE_QUERIES_MANIFEST } from "../../../src/infra/queries.manifest.js";
import {
  matchesCompositeIndex,
  requiresCompositeIndex,
  validateIndexes
} from "../../../scripts/check-indexes.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

describe("scripts/check-indexes.mjs e FIRESTORE_QUERIES_MANIFEST", () => {
  it("valida 100% do firestore.indexes.json e firebase.json contra o manifesto real", () => {
    const indexesDoc = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "firestore.indexes.json"), "utf8")
    );
    const firebaseConfig = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "firebase.json"), "utf8")
    );

    const report = validateIndexes({
      manifest: FIRESTORE_QUERIES_MANIFEST,
      indexesDoc,
      firebaseConfig
    });

    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.compositeQueries).toBeGreaterThanOrEqual(13);
  });

  it("detecta consulta composta sem índice, direção divergente, arrayConfig incorreto e índice órfão", () => {
    const queryDef = {
      id: "messages.playerFrozenPage",
      collectionGroup: "messages",
      queryScope: "COLLECTION",
      filters: [
        { fieldPath: "visibleTo", op: "array-contains-any" },
        { fieldPath: "isDeleted", op: "==" },
        { fieldPath: "seq", op: ">=" },
        { fieldPath: "seq", op: "<=" }
      ],
      orderBy: [{ fieldPath: "seq", direction: "ASCENDING" }]
    };
    expect(requiresCompositeIndex(queryDef)).toBe(true);
    expect(
      requiresCompositeIndex({
        collectionGroup: "pendingCosts",
        filters: [{ fieldPath: "status", op: "==" }],
        orderBy: []
      })
    ).toBe(false);

    expect(
      matchesCompositeIndex(queryDef, {
        collectionGroup: "messages",
        queryScope: "COLLECTION",
        fields: [
          { fieldPath: "isDeleted", order: "ASCENDING" },
          { fieldPath: "visibleTo", arrayConfig: "CONTAINS" },
          { fieldPath: "seq", order: "ASCENDING" }
        ]
      })
    ).toBe(true);

    // Falha se faltar arrayConfig CONTAINS ou mudar direção de seq
    expect(
      matchesCompositeIndex(queryDef, {
        collectionGroup: "messages",
        queryScope: "COLLECTION",
        fields: [
          { fieldPath: "visibleTo", order: "ASCENDING" },
          { fieldPath: "isDeleted", order: "ASCENDING" },
          { fieldPath: "seq", order: "ASCENDING" }
        ]
      })
    ).toBe(false);

    const invalidReport = validateIndexes({
      manifest: [queryDef],
      indexesDoc: {
        indexes: [
          {
            collectionGroup: "messages",
            queryScope: "COLLECTION",
            fields: [
              { fieldPath: "visibleTo", arrayConfig: "CONTAINS" },
              { fieldPath: "isDeleted", order: "ASCENDING" },
              { fieldPath: "seq", order: "DESCENDING" }
            ]
          }
        ]
      },
      firebaseConfig: { firestore: {} }
    });

    expect(invalidReport.ok).toBe(false);
    expect(invalidReport.errors.some((e) => e.includes("firebase.json"))).toBe(true);
    expect(invalidReport.errors.some((e) => e.includes("Índice composto ausente"))).toBe(
      true
    );
    expect(invalidReport.errors.some((e) => e.includes("Índice órfão"))).toBe(true);
  });
});
