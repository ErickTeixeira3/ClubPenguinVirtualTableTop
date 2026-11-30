// Validação dos scripts operacionais set-runtime-config e set-platform-admin no emulador de teste (demo-cpvtt-test).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectAdmin, resolveTarget } from "../../scripts/lib/target.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const TEST_EMULATOR = ["--config", "firebase.test.json", "--project", "demo-cpvtt-test"];
const PROJECT_ID = "demo-cpvtt-test";

function runScript(script, args) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, script), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: process.env
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

describe("Scripts operacionais set-runtime-config e set-platform-admin no emulador", () => {
  const target = resolveTarget({ target: "emulator", config: "firebase.test.json", project: PROJECT_ID });
  let connection;

  beforeAll(async () => {
    connection = connectAdmin(target);
    await connection.database.ref().set(null);

    const colls = await connection.firestore.listCollections();
    for (const col of colls) {
      await connection.firestore.recursiveDelete(col);
    }
  });

  afterAll(async () => {
    connection?.database?.goOffline();
    await connection?.app.delete();
  });

  it("script operacional set-runtime-config em dry-run não grava no Firestore", async () => {
    const rtDry = runScript("scripts/ops/set-runtime-config.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--min-client-version",
      "2.0.0"
    ]);
    expect(rtDry.code).toBe(0);
    expect(JSON.parse(rtDry.out)).toMatchObject({ dryRun: true, applied: false });
    expect((await connection.firestore.doc("appConfig/runtime").get()).exists).toBe(false);
  });

  it("script operacional set-runtime-config com --apply grava appConfig/runtime", async () => {
    const rtApply = runScript("scripts/ops/set-runtime-config.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--min-client-version",
      "2.1.0",
      "--apply"
    ]);
    expect(rtApply.code).toBe(0);
    const runtimeDoc = (await connection.firestore.doc("appConfig/runtime").get()).data();
    expect(runtimeDoc).toMatchObject({ minClientVersion: "2.1.0", schemaVersion: 2 });
  });

  it("script operacional set-platform-admin concede platformAdmins nos dois bancos", async () => {
    const admApply = runScript("scripts/ops/set-platform-admin.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--uid",
      "uid_admin_ops",
      "--apply"
    ]);
    expect(admApply.code).toBe(0);
    expect((await connection.firestore.doc("platformAdmins/uid_admin_ops").get()).exists).toBe(true);
    expect(
      (await connection.database.ref("platformAdmins/uid_admin_ops").once("value")).val()
    ).toBe(true);
  });

  it("script operacional set-platform-admin --remove revoga platformAdmins nos dois bancos", async () => {
    const admRemove = runScript("scripts/ops/set-platform-admin.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--uid",
      "uid_admin_ops",
      "--remove",
      "--apply"
    ]);
    expect(admRemove.code).toBe(0);
    expect((await connection.firestore.doc("platformAdmins/uid_admin_ops").get()).exists).toBe(false);
    expect(
      (await connection.database.ref("platformAdmins/uid_admin_ops").once("value")).exists()
    ).toBe(false);
  });
});
