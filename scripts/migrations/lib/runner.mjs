// Executor das migrações de dados (PLANO_REFATORACAO_2.md, Seção 7.1).
//
// Contrato de uma migração (um arquivo em scripts/migrations/, registrado em registry.mjs):
//   export default {
//     id: "M001-identity",
//     description: "…",
//     async plan({ firestore, database, target }) {
//       return { operations: [...], summary: { …contagens, sem dados pessoais… } };
//     }
//   }
// `plan` só lê; a idempotência vem dele: rodar de novo depois de aplicar planeja 0 operações.
// O plano inclui a gravação de `campaigns/{c}.schemaVersion` quando a migração conclui uma versão.
// Operações: { kind: "fs.set" | "fs.update" | "fs.delete", path, data? }
//            { kind: "rtdb.update", path, data }   (atualização multi-caminho relativa a `path`)
//            { kind: "rtdb.set" | "rtdb.remove", path, data? }
//            { kind: "auth.verifyEmail", path, uid }
//
// Garantias do executor:
// - simulação (dry-run) por padrão; só grava com `apply: true`;
// - em simulação encadeada (`apply: false` com múltiplas migrações), lê o alvo uma única vez
//   e aplica cada plano exclusivamente em memória para que M001→M011 simule o estado real
//   (incluindo a validação final do audit-v2 em M011) sem realizar nenhuma escrita no destino;
// - antes de gravar, aborta se as escritas do dia (registro local por alvo e projeto) mais as planejadas
//   passarem do limite diário (15 mil; cota gratuita do Spark: 20 mil);
// - Firestore em lotes de até 450 operações; cada migração é registrada em local-data/migration-logs/.
import fs from "node:fs";
import path from "node:path";
import { FieldValue, GeoPoint, Timestamp } from "firebase-admin/firestore";
import {
  decodeValue,
  readAllAuthUsers,
  readAllFirestoreDocuments
} from "../../lib/snapshot.mjs";

export const DAILY_WRITE_LIMIT = 15000;
const FIRESTORE_BATCH_LIMIT = 450;
const FIRESTORE_KINDS = new Set(["fs.set", "fs.update", "fs.delete"]);
const RTDB_KINDS = new Set(["rtdb.update", "rtdb.set", "rtdb.remove"]);
const AUTH_KINDS = new Set(["auth.verifyEmail"]);

/** Escritas cobradas de uma operação (rtdb.update conta uma por caminho atualizado). */
export function countWrites(operation) {
  if (operation.kind === "rtdb.update") return Math.max(1, Object.keys(operation.data || {}).length);
  return 1;
}

function validateOperation(op, migrationId) {
  if (!FIRESTORE_KINDS.has(op.kind) && !RTDB_KINDS.has(op.kind) && !AUTH_KINDS.has(op.kind)) {
    throw new Error(`${migrationId}: operação desconhecida "${op.kind}".`);
  }
  if (typeof op.path !== "string" || !op.path) throw new Error(`${migrationId}: operação sem caminho.`);
  if (op.kind === "auth.verifyEmail" && (typeof op.uid !== "string" || !op.uid)) {
    throw new Error(`${migrationId}: operação auth.verifyEmail sem uid.`);
  }
}

function ledgerKey(target, now) {
  return `${target.kind}:${target.projectId}:${now.toISOString().slice(0, 10)}`;
}

function readLedger(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

function normalizePath(p) {
  return String(p || "").replace(/^\/+|\/+$/g, "");
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (value instanceof Date || value instanceof Timestamp || value instanceof GeoPoint) {
    return false;
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return false;
  if (typeof value.listCollections === "function" || typeof value.isEqual === "function") {
    return false;
  }
  return true;
}

function isFieldDelete(value) {
  return Boolean(value && typeof value.isEqual === "function" && value.isEqual(FieldValue.delete()));
}

function isServerTimestamp(value) {
  return Boolean(
    value && typeof value.isEqual === "function" && value.isEqual(FieldValue.serverTimestamp())
  );
}

function resolveFirestoreValue(value, nowDate, { wrapDocRef = null, pathLabel = "" } = {}) {
  if (isServerTimestamp(value)) return Timestamp.fromDate(nowDate);
  if (isFieldDelete(value)) {
    throw new Error(
      `Simulação: FieldValue.delete() não é permitido em ${pathLabel || "fs.set ou mapa aninhado"}.`
    );
  }
  if (value instanceof Date) return Timestamp.fromDate(value);
  if (value instanceof Timestamp) return new Timestamp(value.seconds, value.nanoseconds);
  if (value instanceof GeoPoint) return new GeoPoint(value.latitude, value.longitude);
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value);
  if (value && typeof value === "object" && typeof value.listCollections === "function") {
    return wrapDocRef && typeof value.path === "string" ? wrapDocRef(value.path) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      resolveFirestoreValue(item, nowDate, {
        wrapDocRef,
        pathLabel: pathLabel ? `${pathLabel}[${idx}]` : `[${idx}]`
      })
    );
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      out[k] = resolveFirestoreValue(v, nowDate, {
        wrapDocRef,
        pathLabel: pathLabel ? `${pathLabel}.${k}` : k
      });
    }
    return out;
  }
  return value;
}

function isNonNegativeIntKey(seg) {
  return /^(0|[1-9]\d*)$/.test(seg);
}

function arrayToIndexedObject(arr) {
  const out = {};
  for (let i = 0; i < arr.length; i += 1) {
    if (arr[i] !== null && arr[i] !== undefined) {
      out[String(i)] = arr[i];
    }
  }
  return out;
}

function trimTrailingNulls(arr) {
  while (arr.length > 0 && (arr[arr.length - 1] === null || arr[arr.length - 1] === undefined)) {
    arr.pop();
  }
  return arr;
}

function isEmptyRtdbContainer(node) {
  if (Array.isArray(node)) {
    trimTrailingNulls(node);
    return node.length === 0;
  }
  if (node && typeof node === "object") {
    return Object.keys(node).length === 0;
  }
  return false;
}

function cloneRtdbValue(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return Array.from(value, (item) => (item === undefined ? null : cloneRtdbValue(item)));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = cloneRtdbValue(v);
    }
    return out;
  }
  return value;
}

function resolveRtdbValue(value, nowMs) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const resolved = Array.from(value, (item) => resolveRtdbValue(item, nowMs));
    trimTrailingNulls(resolved);
    return resolved.length > 0 ? resolved : null;
  }
  if (typeof value === "object") {
    if (value[".sv"] === "timestamp") return nowMs;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const resolved = resolveRtdbValue(v, nowMs);
      if (resolved !== null && resolved !== undefined) {
        out[k] = resolved;
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  }
  return value;
}

function getRtdbAtPath(root, relPath) {
  const normalized = normalizePath(relPath);
  if (!normalized) return cloneRtdbValue(root);
  const parts = normalized.split("/");
  let cursor = root;
  for (const part of parts) {
    if (cursor === null || cursor === undefined || typeof cursor !== "object") return null;
    cursor = cursor[part];
  }
  return cursor === undefined ? null : cloneRtdbValue(cursor);
}

function setRtdbAtPath(state, fullPath, rawValue, nowMs) {
  const normalized = normalizePath(fullPath);
  const resolved = resolveRtdbValue(rawValue, nowMs);
  if (!normalized) {
    state.database = resolved;
    return;
  }
  const parts = normalized.split("/");
  if (resolved === null) {
    const parents = [];
    let cursor = state.database;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (!cursor || typeof cursor !== "object") return;
      parents.push([cursor, parts[i]]);
      cursor = cursor[parts[i]];
    }
    if (!cursor || typeof cursor !== "object") return;
    const leaf = parts[parts.length - 1];
    if (Array.isArray(cursor)) {
      if (isNonNegativeIntKey(leaf)) {
        const idx = Number(leaf);
        if (idx < cursor.length) {
          cursor[idx] = null;
          trimTrailingNulls(cursor);
        }
      }
    } else {
      delete cursor[leaf];
    }
    for (let i = parents.length - 1; i >= 0; i -= 1) {
      const [parent, key] = parents[i];
      if (isEmptyRtdbContainer(parent[key])) {
        if (Array.isArray(parent)) {
          if (isNonNegativeIntKey(key)) {
            parent[Number(key)] = null;
            trimTrailingNulls(parent);
          }
        } else {
          delete parent[key];
        }
      }
    }
    if (isEmptyRtdbContainer(state.database)) {
      state.database = null;
    }
    return;
  }

  if (!state.database || typeof state.database !== "object") {
    state.database = {};
  } else if (Array.isArray(state.database) && !isNonNegativeIntKey(parts[0])) {
    state.database = arrayToIndexedObject(state.database);
  }

  let cursor = state.database;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i];
    const nextSeg = parts[i + 1];
    if (Array.isArray(cursor)) {
      const idx = Number(seg);
      while (cursor.length <= idx) cursor.push(null);
    }
    const current = cursor[seg];
    if (!current || typeof current !== "object") {
      cursor[seg] = {};
    } else if (Array.isArray(current) && !isNonNegativeIntKey(nextSeg)) {
      cursor[seg] = arrayToIndexedObject(current);
    }
    cursor = cursor[seg];
  }

  const leaf = parts[parts.length - 1];
  if (Array.isArray(cursor)) {
    const idx = Number(leaf);
    while (cursor.length < idx) cursor.push(null);
    cursor[idx] = resolved;
  } else {
    cursor[leaf] = resolved;
  }
}

async function createDryRunSimulationConnection(connection, now) {
  const encodedDocs = await readAllFirestoreDocuments(connection.firestore);
  const database = connection.database
    ? cloneRtdbValue((await connection.database.ref("/").once("value")).val())
    : null;
  const users = connection.auth ? await readAllAuthUsers(connection.auth) : [];

  const state = { docs: new Map(), database, users };

  const makeDocRef = (rawPath) => {
    const docPath = normalizePath(rawPath);
    const id = docPath.split("/").pop();
    const ref = {
      id,
      path: docPath,
      collection: (sub) => makeCollectionRef(`${docPath}/${normalizePath(sub)}`),
      async get() {
        const exists = state.docs.has(docPath);
        const stored = exists ? state.docs.get(docPath) : undefined;
        return {
          id,
          exists,
          ref,
          data: () =>
            exists ? resolveFirestoreValue(stored, now(), { wrapDocRef: makeDocRef }) : undefined
        };
      },
      async listCollections() {
        const prefix = `${docPath}/`;
        const subNames = new Set();
        for (const key of state.docs.keys()) {
          if (!key.startsWith(prefix)) continue;
          const rest = key.slice(prefix.length).split("/");
          if (rest.length >= 2) subNames.add(rest[0]);
        }
        return [...subNames].sort().map((name) => makeCollectionRef(`${docPath}/${name}`));
      }
    };
    return ref;
  };

  const makeCollectionRef = (rawPath) => {
    const colPath = normalizePath(rawPath);
    const id = colPath.split("/").pop();
    const prefix = `${colPath}/`;
    return {
      id,
      path: colPath,
      doc: (docId) => makeDocRef(`${colPath}/${normalizePath(docId)}`),
      async get() {
        const matched = [];
        for (const key of state.docs.keys()) {
          if (!key.startsWith(prefix)) continue;
          const rest = key.slice(prefix.length);
          if (rest.includes("/")) continue;
          matched.push(key);
        }
        matched.sort();
        const snapshots = matched.map((docPath) => {
          const docRef = makeDocRef(docPath);
          const stored = state.docs.get(docPath);
          return {
            id: docRef.id,
            exists: true,
            ref: docRef,
            data: () => resolveFirestoreValue(stored, now(), { wrapDocRef: makeDocRef })
          };
        });
        return {
          docs: snapshots,
          empty: snapshots.length === 0,
          size: snapshots.length,
          forEach: (fn) => snapshots.forEach(fn)
        };
      },
      async listDocuments() {
        const childIds = new Set();
        for (const key of state.docs.keys()) {
          if (!key.startsWith(prefix)) continue;
          const firstSeg = key.slice(prefix.length).split("/")[0];
          if (firstSeg) childIds.add(firstSeg);
        }
        return [...childIds].sort().map((docId) => makeDocRef(`${colPath}/${docId}`));
      }
    };
  };

  const virtualFirestore = {
    collection: (colPath) => makeCollectionRef(colPath),
    doc: (docPath) => makeDocRef(docPath),
    async listCollections() {
      const roots = new Set();
      for (const key of state.docs.keys()) {
        const first = key.split("/")[0];
        if (first) roots.add(first);
      }
      return [...roots].sort().map((name) => makeCollectionRef(name));
    }
  };

  for (const [docPath, encoded] of Object.entries(encodedDocs)) {
    state.docs.set(normalizePath(docPath), decodeValue(encoded, virtualFirestore));
  }

  const virtualDatabase = connection.database
    ? {
        ref: (rtdbPath = "/") => {
          const readSnap = async () => {
            const val = getRtdbAtPath(state.database, rtdbPath);
            return {
              val: () => cloneRtdbValue(val),
              exists: () => val !== null
            };
          };
          return {
            once: async () => readSnap(),
            get: async () => readSnap()
          };
        }
      }
    : null;

  const cloneAuthUser = (u) => ({
    ...u,
    providerData: u.providerData.map((p) => ({ ...p }))
  });

  const virtualAuth = connection.auth
    ? {
        async listUsers() {
          return {
            users: state.users.map(cloneAuthUser),
            pageToken: undefined
          };
        },
        async getUser(uid) {
          const found = state.users.find((u) => u.uid === uid);
          if (!found) throw new Error(`Simulação Auth: usuário "${uid}" não encontrado.`);
          return cloneAuthUser(found);
        },
        async getUserByEmail(email) {
          const lower = String(email || "").toLowerCase();
          const found = state.users.find((u) => String(u.email || "").toLowerCase() === lower);
          if (!found) throw new Error(`Simulação Auth: e-mail "${email}" não encontrado.`);
          return cloneAuthUser(found);
        }
      }
    : null;

  const applyInMemory = (operations) => {
    const nowDate = now();
    const nowMs = nowDate.getTime();
    for (const op of operations) {
      if (op.kind === "fs.set") {
        const docPath = normalizePath(op.path);
        state.docs.set(
          docPath,
          resolveFirestoreValue(op.data || {}, nowDate, {
            wrapDocRef: makeDocRef,
            pathLabel: docPath
          })
        );
      } else if (op.kind === "fs.update") {
        const docPath = normalizePath(op.path);
        const existing = state.docs.get(docPath);
        if (!existing) {
          throw new Error(`Simulação: fs.update em documento inexistente "${docPath}".`);
        }
        const target = resolveFirestoreValue(existing, nowDate, { wrapDocRef: makeDocRef });
        for (const [fieldPath, val] of Object.entries(op.data || {})) {
          const parts = fieldPath.split(".");
          if (isFieldDelete(val)) {
            let cursor = target;
            for (let i = 0; i < parts.length - 1; i += 1) {
              if (!isPlainObject(cursor[parts[i]])) {
                cursor = null;
                break;
              }
              cursor = cursor[parts[i]];
            }
            if (cursor) delete cursor[parts[parts.length - 1]];
          } else {
            let cursor = target;
            for (let i = 0; i < parts.length - 1; i += 1) {
              if (!isPlainObject(cursor[parts[i]])) {
                cursor[parts[i]] = {};
              }
              cursor = cursor[parts[i]];
            }
            cursor[parts[parts.length - 1]] = resolveFirestoreValue(val, nowDate, {
              wrapDocRef: makeDocRef,
              pathLabel: `${docPath}.${fieldPath}`
            });
          }
        }
        state.docs.set(docPath, target);
      } else if (op.kind === "fs.delete") {
        state.docs.delete(normalizePath(op.path));
      } else if (op.kind === "rtdb.update") {
        const base = normalizePath(op.path);
        for (const [relKey, val] of Object.entries(op.data || {})) {
          const joined = base ? `${base}/${normalizePath(relKey)}` : normalizePath(relKey);
          setRtdbAtPath(state, joined, val, nowMs);
        }
      } else if (op.kind === "rtdb.set") {
        setRtdbAtPath(state, op.path, op.data, nowMs);
      } else if (op.kind === "rtdb.remove") {
        setRtdbAtPath(state, op.path, null, nowMs);
      } else if (op.kind === "auth.verifyEmail") {
        if (connection.auth) {
          const user = state.users.find((u) => u.uid === op.uid);
          if (!user) {
            throw new Error(`Simulação: auth.verifyEmail para usuário inexistente "${op.uid}".`);
          }
          user.emailVerified = true;
        }
      }
    }
  };

  return {
    connection: {
      ...connection,
      firestore: virtualFirestore,
      database: virtualDatabase,
      auth: virtualAuth
    },
    applyInMemory
  };
}

async function applyOperations({ firestore, database, auth }, operations) {
  const fsOps = operations.filter((op) => FIRESTORE_KINDS.has(op.kind));
  for (let i = 0; i < fsOps.length; i += FIRESTORE_BATCH_LIMIT) {
    const batch = firestore.batch();
    for (const op of fsOps.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
      const ref = firestore.doc(op.path);
      if (op.kind === "fs.set") batch.set(ref, op.data);
      else if (op.kind === "fs.update") batch.update(ref, op.data);
      else batch.delete(ref);
    }
    await batch.commit();
  }
  for (const op of operations.filter((o) => RTDB_KINDS.has(o.kind))) {
    const ref = database.ref(op.path);
    if (op.kind === "rtdb.update") await ref.update(op.data);
    else if (op.kind === "rtdb.set") await ref.set(op.data);
    else await ref.remove();
  }
  for (const op of operations.filter((o) => AUTH_KINDS.has(o.kind))) {
    if (op.kind === "auth.verifyEmail") {
      await auth.updateUser(op.uid, { emailVerified: true });
    }
  }
}

/**
 * Executa (ou simula) as migrações em ordem.
 * @returns {Promise<Array<{ id, planned, writes, applied, summary }>>}
 */
export async function runMigrations({
  migrations,
  connection,
  target,
  apply = false,
  logDir,
  dailyWriteLimit = DAILY_WRITE_LIMIT,
  now = () => new Date(),
  log = console.log
}) {
  const results = [];
  const ledgerFile = path.join(logDir, "write-ledger.json");
  const useChainedDryRun =
    !apply &&
    migrations.length > 1 &&
    connection?.firestore &&
    typeof connection.firestore.listCollections === "function";

  const dryRunSim = useChainedDryRun
    ? await createDryRunSimulationConnection(connection, now)
    : null;
  const activeConnection = dryRunSim ? dryRunSim.connection : connection;

  for (const migration of migrations) {
    const { operations = [], summary = {} } = await migration.plan({
      ...activeConnection,
      target
    });
    operations.forEach((op) => validateOperation(op, migration.id));
    const writes = operations.reduce((sum, op) => sum + countWrites(op), 0);
    const result = { id: migration.id, planned: operations.length, writes, applied: false, summary };

    if (dryRunSim && operations.length > 0) {
      dryRunSim.applyInMemory(operations);
    }

    if (apply && operations.length > 0) {
      const ledger = readLedger(ledgerFile);
      const key = ledgerKey(target, now());
      const usedToday = ledger[key] || 0;
      if (usedToday + writes > dailyWriteLimit) {
        throw new Error(
          `${migration.id}: ${writes} escritas planejadas + ${usedToday} já feitas hoje passam do limite diário de ${dailyWriteLimit}. Nada foi gravado.`
        );
      }
      await applyOperations(connection, operations);
      fs.mkdirSync(logDir, { recursive: true });
      fs.writeFileSync(ledgerFile, `${JSON.stringify({ ...ledger, [key]: usedToday + writes }, null, 2)}\n`, "utf8");
      result.applied = true;
    }

    if (apply) {
      fs.mkdirSync(logDir, { recursive: true });
      const stamp = now().toISOString().replace(/[:.]/g, "-");
      fs.writeFileSync(
        path.join(logDir, `${stamp}-${migration.id}-${target.kind}.json`),
        `${JSON.stringify({ ...result, target: { kind: target.kind, projectId: target.projectId } }, null, 2)}\n`,
        "utf8"
      );
    }
    log(`${migration.id}: ${operations.length} operações, ${writes} escritas${apply ? (result.applied ? " — aplicada" : " — nada a aplicar") : " (simulação)"}`);
    results.push(result);
  }
  return results;
}
