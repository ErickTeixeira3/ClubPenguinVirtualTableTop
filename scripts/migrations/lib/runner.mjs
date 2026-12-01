// Executor enxuto para migrações pontuais no Schema v2.
// Simulação (--dry-run) por padrão; exige --apply para gravar e --confirm-production para produção.
import { parseArgs } from "node:util";
import { TARGET_OPTIONS, connectAdmin, describeTarget, resolveTarget } from "../../lib/target.mjs";

export const DEFAULT_MAX_WRITES = 15000;
export const FIRESTORE_BATCH_LIMIT = 450;

export async function readTargetData({ firestore, database }) {
  const documents = {};
  if (firestore) {
    const visitCollection = async (collectionRef) => {
      const refs = await collectionRef.listDocuments();
      for (const ref of refs) {
        const snap = await ref.get();
        if (snap.exists) {
          documents[ref.path] = snap.data();
        }
        for (const sub of await ref.listCollections()) {
          await visitCollection(sub);
        }
      }
    };
    for (const root of await firestore.listCollections()) {
      await visitCollection(root);
    }
  }

  let databaseRoot = null;
  if (database) {
    const snap = await database.ref().get();
    databaseRoot = snap.exists() ? snap.val() : null;
  }

  return { documents, database: databaseRoot };
}

export function countPlanWrites(plan = {}) {
  const firestoreOps = Array.isArray(plan.firestoreOps) ? plan.firestoreOps : [];
  const rtdbUpdates =
    plan.rtdbUpdates && typeof plan.rtdbUpdates === "object"
      ? plan.rtdbUpdates
      : {};
  const firestoreWrites = firestoreOps.length;
  const rtdbWrites = Object.keys(rtdbUpdates).length;
  return {
    firestoreWrites,
    rtdbWrites,
    totalWrites: firestoreWrites + rtdbWrites
  };
}

export async function applyMigrationPlan({
  plan = {},
  firestore,
  database,
  maxWrites = DEFAULT_MAX_WRITES
}) {
  const firestoreOps = Array.isArray(plan.firestoreOps) ? plan.firestoreOps : [];
  const rtdbUpdates =
    plan.rtdbUpdates && typeof plan.rtdbUpdates === "object"
      ? plan.rtdbUpdates
      : {};
  const counts = countPlanWrites(plan);

  if (counts.totalWrites > maxWrites) {
    throw new Error(
      `Limite de escritas excedido (${counts.totalWrites} > ${maxWrites}). Use --max-writes para ajustar conscientemente.`
    );
  }

  for (let i = 0; i < firestoreOps.length; i += FIRESTORE_BATCH_LIMIT) {
    const slice = firestoreOps.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = firestore.batch();
    for (const op of slice) {
      const docRef = firestore.doc(op.path);
      if (op.kind === "set") {
        batch.set(docRef, op.data, op.options || {});
      } else if (op.kind === "delete") {
        batch.delete(docRef);
      } else {
        batch.update(docRef, op.data);
      }
    }
    await batch.commit();
  }

  if (counts.rtdbWrites > 0 && database) {
    await database.ref().update(rtdbUpdates);
  }

  return {
    applied: true,
    ...counts
  };
}

export async function runMigrationCli({ migration, argv = process.argv.slice(2) }) {
  const { values } = parseArgs({
    args: argv,
    options: {
      ...TARGET_OPTIONS,
      apply: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      "max-writes": { type: "string", default: String(DEFAULT_MAX_WRITES) }
    }
  });

  const target = resolveTarget(values);
  const shouldApply = Boolean(values.apply) && !values["dry-run"];
  const parsedMax = Number(values["max-writes"]);
  const maxWrites =
    Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : DEFAULT_MAX_WRITES;

  const { app, firestore, database } = connectAdmin(target);
  try {
    const state = await readTargetData({ firestore, database });
    const plan = await migration.plan(state);
    const counts = countPlanWrites(plan);

    if (counts.totalWrites > maxWrites) {
      throw new Error(
        `Plano excede --max-writes (${counts.totalWrites} > ${maxWrites}).`
      );
    }

    let applied = false;
    if (shouldApply && counts.totalWrites > 0) {
      await applyMigrationPlan({ plan, firestore, database, maxWrites });
      applied = true;
    }

    const report = {
      id: migration.id,
      target: describeTarget(target),
      dryRun: !shouldApply,
      applied,
      ...counts,
      summary: plan.summary || {}
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    await app.delete();
  }
}
