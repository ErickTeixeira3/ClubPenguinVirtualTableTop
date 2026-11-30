import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GeoPoint } from "firebase-admin/firestore";
import { afterAll, describe, expect, it } from "vitest";
import { writeSnapshot } from "../../../scripts/lib/snapshot.mjs";
import { runBackup, verifyBackupDir } from "../../../scripts/ops/backup-production.mjs";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p14-unit-"));

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function createFakeAdminConnection({ docs = {}, database = null, users = [] } = {}) {
  const docMap = new Map(Object.entries(docs));

  const makeDocRef = (docPath) => {
    const ref = {
      id: docPath.split("/").pop(),
      path: docPath,
      async get() {
        const exists = docMap.has(docPath);
        return {
          id: ref.id,
          exists,
          ref,
          data: () => (exists ? docMap.get(docPath) : undefined)
        };
      },
      async listCollections() {
        const prefix = `${docPath}/`;
        const subs = new Set();
        for (const k of docMap.keys()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length).split("/");
          if (rest.length >= 2) subs.add(rest[0]);
        }
        return [...subs].sort().map((s) => makeCollectionRef(`${docPath}/${s}`));
      }
    };
    return ref;
  };

  const makeCollectionRef = (colPath) => {
    const prefix = `${colPath}/`;
    return {
      id: colPath.split("/").pop(),
      path: colPath,
      doc: (id) => makeDocRef(`${colPath}/${id}`),
      async listDocuments() {
        const ids = new Set();
        for (const k of docMap.keys()) {
          if (!k.startsWith(prefix)) continue;
          const first = k.slice(prefix.length).split("/")[0];
          if (first) ids.add(first);
        }
        return [...ids].sort().map((id) => makeDocRef(`${colPath}/${id}`));
      }
    };
  };

  const firestore = {
    doc: (docPath) => makeDocRef(docPath),
    collection: (colPath) => makeCollectionRef(colPath),
    async listCollections() {
      const roots = new Set();
      for (const k of docMap.keys()) roots.add(k.split("/")[0]);
      return [...roots].sort().map((r) => makeCollectionRef(r));
    }
  };

  const db = {
    ref: () => ({
      async once() {
        return { val: () => database };
      }
    })
  };

  const auth = {
    async listUsers() {
      return { users, pageToken: undefined };
    }
  };

  return {
    connection: { firestore, database: db, auth }
  };
}

const dummyTarget = { kind: "emulator", projectId: "demo-cpvtt-unit" };

describe("backup-production.mjs — verificação de integridade e proteção contra sobrescrita", () => {
  it("rejeita manifest.json sem counts e rejeita caminho de documento inválido", () => {
    const noCountsDir = path.join(tmpRoot, "no-counts");
    writeSnapshot(noCountsDir, {
      manifest: { kind: "backup" },
      documents: {},
      database: null,
      users: []
    });
    expect(() => verifyBackupDir(noCountsDir)).toThrow(/sem bloco "counts"/);

    const oddPathDir = path.join(tmpRoot, "odd-path");
    writeSnapshot(oddPathDir, {
      manifest: {
        kind: "backup",
        counts: {
          firestoreDocuments: 1,
          firestoreByCollection: { campaigns: 1 },
          databaseBytes: 4,
          authUsers: 0
        }
      },
      documents: { campaigns: { bad: true } },
      database: null,
      users: []
    });
    expect(() => verifyBackupDir(oddPathDir)).toThrow(/caminho de documento inválido/);
  });

  it("aceita firestoreByCollection com ordem de chaves diferente e impede sobrescrever backup existente", async () => {
    const validDir = path.join(tmpRoot, "reordered-counts");
    writeSnapshot(validDir, {
      manifest: {
        kind: "backup",
        counts: {
          firestoreDocuments: 2,
          firestoreByCollection: {
            "campaigns/*/notes": 1,
            campaigns: 1
          },
          databaseBytes: 4,
          authUsers: 0
        }
      },
      documents: {
        "campaigns/c1": { name: "A" },
        "campaigns/c1/notes/n1": { title: "N" }
      },
      database: null,
      users: []
    });
    expect(verifyBackupDir(validDir).counts.firestoreDocuments).toBe(2);

    const { connection } = createFakeAdminConnection({
      docs: {
        "campaigns/c1": { name: "A", geo: new GeoPoint(-23.5, -46.6) }
      }
    });
    await expect(
      runBackup({ target: dummyTarget, outDir: validDir, connection })
    ).rejects.toThrow(/já existe/);
  });
});
