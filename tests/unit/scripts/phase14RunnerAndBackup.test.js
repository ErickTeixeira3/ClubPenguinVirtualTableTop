import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FieldValue, GeoPoint, Timestamp } from "firebase-admin/firestore";
import { afterAll, describe, expect, it, vi } from "vitest";
import { writeSnapshot } from "../../../scripts/lib/snapshot.mjs";
import { runMigrations } from "../../../scripts/migrations/lib/runner.mjs";
import { runBackup, verifyBackupDir } from "../../../scripts/ops/backup-production.mjs";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-p14-unit-"));

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function createFakeAdminConnection({ docs = {}, database = null, users = [] } = {}) {
  const liveReadSpy = vi.fn();
  const docMap = new Map(Object.entries(docs));

  const makeDocRef = (docPath) => {
    const ref = {
      id: docPath.split("/").pop(),
      path: docPath,
      async get() {
        liveReadSpy(docPath);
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
    connection: { firestore, database: db, auth },
    liveReadSpy
  };
}

const dummyTarget = { kind: "emulator", projectId: "demo-cpvtt-unit" };

describe("runner.mjs — simulação encadeada em memória (edge cases)", () => {
  it("converte Date em Timestamp, mantém DocumentReference no firestore virtual e suporta subcoleções órfãs", async () => {
    const fake = createFakeAdminConnection({
      docs: {
        "campaigns/c1": { name: "Original" },
        "orphanParent/x/children/y": { ok: true }
      }
    });
    // Adiciona DocumentReference apontando para campaigns/c1 no doc inicial
    const linkRef = fake.connection.firestore.doc("campaigns/c1");
    const docsWithRef = createFakeAdminConnection({
      docs: {
        "campaigns/c1": { name: "Original", refTarget: linkRef },
        "orphanParent/x/children/y": { ok: true }
      }
    });

    const fixedDate = new Date("2026-11-26T12:00:00.000Z");
    let observedInM2 = null;
    const readsAfterInitialSnapshot = [];

    const m1 = {
      id: "M-TEST-1",
      async plan() {
        readsAfterInitialSnapshot.push(docsWithRef.liveReadSpy.mock.calls.length);
        return {
          operations: [
            {
              kind: "fs.update",
              path: "campaigns/c1",
              data: {
                name: "Atualizada",
                migratedAt: fixedDate,
                "nested.keep": 1,
                "nested.drop": 2
              }
            }
          ],
          summary: {}
        };
      }
    };

    const m2 = {
      id: "M-TEST-2",
      async plan({ firestore }) {
        const snap = await firestore.doc("campaigns/c1").get();
        const data = snap.data();
        const followedSnap = await data.refTarget.get();
        const orphanDocs = await firestore.collection("orphanParent").listDocuments();
        const orphanSubs = await orphanDocs[0].listCollections();
        const childSnap = await orphanSubs[0].doc("y").get();

        observedInM2 = {
          isTimestamp: data.migratedAt instanceof Timestamp,
          millis: data.migratedAt instanceof Timestamp ? data.migratedAt.toMillis() : null,
          followedName: followedSnap.data()?.name,
          orphanOk: childSnap.data()?.ok
        };

        return {
          operations: [
            {
              kind: "fs.update",
              path: "campaigns/c1",
              data: { "nested.drop": FieldValue.delete() }
            }
          ],
          summary: {}
        };
      }
    };

    const m3 = {
      id: "M-TEST-3",
      async plan({ firestore }) {
        const snap = await firestore.doc("campaigns/c1").get();
        observedInM2.nestedAfterDelete = snap.data().nested;
        return { operations: [], summary: {} };
      }
    };

    await runMigrations({
      migrations: [m1, m2, m3],
      connection: docsWithRef.connection,
      target: dummyTarget,
      apply: false,
      logDir: path.join(tmpRoot, "logs-1"),
      log: () => {}
    });

    expect(observedInM2).toEqual({
      isTimestamp: true,
      millis: fixedDate.getTime(),
      followedName: "Atualizada",
      orphanOk: true,
      nestedAfterDelete: { keep: 1 }
    });
    // Nenhuma leitura real após o carregamento inicial da simulação
    expect(docsWithRef.liveReadSpy.mock.calls.length).toBe(readsAfterInitialSnapshot[0]);
  });

  it("rejeita FieldValue.delete() em fs.set ou dentro de mapa aninhado de fs.update", async () => {
    const { connection } = createFakeAdminConnection({
      docs: { "campaigns/c1": { a: { b: 1 } } }
    });

    await expect(
      runMigrations({
        migrations: [
          {
            id: "M-BAD-SET",
            async plan() {
              return {
                operations: [
                  { kind: "fs.set", path: "campaigns/c1", data: { a: FieldValue.delete() } }
                ]
              };
            }
          },
          { id: "M-NOOP", async plan() { return { operations: [] }; } }
        ],
        connection,
        target: dummyTarget,
        apply: false,
        logDir: path.join(tmpRoot, "logs-bad-set"),
        log: () => {}
      })
    ).rejects.toThrow(/FieldValue\.delete\(\)/);

    await expect(
      runMigrations({
        migrations: [
          {
            id: "M-BAD-NESTED",
            async plan() {
              return {
                operations: [
                  {
                    kind: "fs.update",
                    path: "campaigns/c1",
                    data: { a: { b: FieldValue.delete() } }
                  }
                ]
              };
            }
          },
          { id: "M-NOOP", async plan() { return { operations: [] }; } }
        ],
        connection,
        target: dummyTarget,
        apply: false,
        logDir: path.join(tmpRoot, "logs-bad-nested"),
        log: () => {}
      })
    ).rejects.toThrow(/FieldValue\.delete\(\)/);
  });

  it("respeita semântica do RTDB para arrays vazios, remoção de índices, poda de ancestrais e atualização em arrays", async () => {
    const { connection } = createFakeAdminConnection({
      docs: { "campaigns/c1": { ok: true } },
      database: {
        vtt_realtime: {
          c1: {
            arr: ["a", "b"],
            nested: { emptyMe: ["only"] }
          }
        }
      }
    });

    let snapshotAfter = null;

    await runMigrations({
      migrations: [
        {
          id: "M-RTDB-1",
          async plan() {
            return {
              operations: [
                {
                  kind: "rtdb.update",
                  path: "vtt_realtime/c1",
                  data: {
                    "arr/1": "B",
                    "arr/extra": true,
                    emptyArr: [],
                    nullArr: [null, null],
                    trimmed: [1, 2, null],
                    "nested/emptyMe/0": null
                  }
                }
              ]
            };
          }
        },
        {
          id: "M-RTDB-2",
          async plan({ database }) {
            snapshotAfter = (await database.ref("/").once("value")).val();
            return { operations: [] };
          }
        }
      ],
      connection,
      target: dummyTarget,
      apply: false,
      logDir: path.join(tmpRoot, "logs-rtdb"),
      log: () => {}
    });

    expect(snapshotAfter).toEqual({
      vtt_realtime: {
        c1: {
          arr: { "0": "a", "1": "B", extra: true },
          trimmed: [1, 2]
        }
      }
    });
  });

  it("falha na simulação quando auth.verifyEmail referencia UID inexistente", async () => {
    const { connection } = createFakeAdminConnection({
      docs: { "campaigns/c1": { ok: true } },
      users: [
        {
          uid: "u1",
          email: "u1@example.invalid",
          emailVerified: false,
          displayName: null,
          photoURL: null,
          disabled: false,
          providerData: []
        }
      ]
    });

    await expect(
      runMigrations({
        migrations: [
          {
            id: "M-AUTH-BAD",
            async plan() {
              return {
                operations: [{ kind: "auth.verifyEmail", path: "auth/missing", uid: "missing" }]
              };
            }
          },
          { id: "M-NOOP", async plan() { return { operations: [] }; } }
        ],
        connection,
        target: dummyTarget,
        apply: false,
        logDir: path.join(tmpRoot, "logs-auth"),
        log: () => {}
      })
    ).rejects.toThrow(/usuário inexistente/);
  });
});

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
