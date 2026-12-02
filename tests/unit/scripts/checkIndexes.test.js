import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FIRESTORE_QUERIES_MANIFEST } from "../../../src/infra/queries.manifest.js";
import {
  matchesCompositeIndex,
  requiresCompositeIndex,
  scanServiceQueries,
  validateIndexes
} from "../../../scripts/check-indexes.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const tempDirs = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("scripts/check-indexes.mjs e FIRESTORE_QUERIES_MANIFEST", () => {
  it("valida 100% do firestore.indexes.json, firebase.json e consultas de src/services contra o manifesto real", () => {
    const indexesDoc = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "firestore.indexes.json"), "utf8")
    );
    const firebaseConfig = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "firebase.json"), "utf8")
    );

    const report = validateIndexes({
      manifest: FIRESTORE_QUERIES_MANIFEST,
      indexesDoc,
      firebaseConfig,
      servicesDir: path.join(repoRoot, "src", "services"),
      repoRoot
    });

    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.compositeQueries).toBeGreaterThanOrEqual(13);
    expect(report.scannedServiceQueries).toBeGreaterThanOrEqual(10);
  });

  it("detecta consulta composta em serviço ausente de src/infra/queries.manifest.js", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-idx-"));
    tempDirs.push(tempRoot);
    const servicesDir = path.join(tempRoot, "src", "services");
    fs.mkdirSync(servicesDir, { recursive: true });
    fs.writeFileSync(
      path.join(servicesDir, "customService.js"),
      `export function buildCustom(db) {
        return query(
          collection(db, notesCollectionPath("c1")),
          where("isDeleted", "==", false),
          where("scope", "==", "party"),
          orderBy("updatedAt", "desc")
        );
      }\n`,
      "utf8"
    );

    const scanned = scanServiceQueries({ servicesDir, repoRoot: tempRoot });
    expect(scanned).toHaveLength(1);
    expect(scanned[0]).toMatchObject({
      source: "src/services/customService.js",
      collectionGroup: "notes"
    });

    const report = validateIndexes({
      manifest: FIRESTORE_QUERIES_MANIFEST,
      indexesDoc: JSON.parse(fs.readFileSync(path.join(repoRoot, "firestore.indexes.json"), "utf8")),
      firebaseConfig: JSON.parse(fs.readFileSync(path.join(repoRoot, "firebase.json"), "utf8")),
      servicesDir,
      repoRoot: tempRoot
    });

    expect(report.ok).toBe(false);
    expect(
      report.errors.some(
        (e) =>
          e.includes("src/services/customService.js") &&
          e.includes("ausente de src/infra/queries.manifest.js")
      )
    ).toBe(true);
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
