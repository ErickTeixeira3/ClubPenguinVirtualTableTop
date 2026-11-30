// Scripts operacionais contra os emuladores de TESTE (firebase.test.json, projeto demo-cpvtt-test).
// Roda em `npm run test:rules` (os emuladores sobem via `firebase emulators:exec`). Nada aqui toca a produção:
// os testes das travas de produção falham antes de qualquer conexão.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readSnapshot, writeSnapshot } from "../../scripts/lib/snapshot.mjs";
import { resolveTarget } from "../../scripts/lib/target.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const TEST_EMULATOR = ["--config", "firebase.test.json", "--project", "demo-cpvtt-test"];
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-ops-"));

function runScript(script, args) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, script), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: process.env
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const fixture = {
  manifest: { createdAt: "2026-11-17T00:00:00.000Z", source: "fixture", projectId: "fixture", counts: {} },
  documents: {
    "campaigns/main-table": {
      name: "Mesa",
      gmId: "gm1",
      createdAt: { __type: "timestamp", seconds: 1763000000, nanoseconds: 5000 },
      players: { gm1: { displayName: "Mestre" } }
    },
    "campaigns/main-table/characters/c1": { name: "Pinguim", ownerId: "p1", visibleTo: ["ALL"], abilities: [{ id: "a1", name: "Rajada" }] },
    "campaigns/main-table/messages/m1": { type: "text", content: "oi", senderId: "p1", timestampMs: 1763000000123 },
    "orphanParent/x/children/y": { ok: true }
  },
  database: {
    vtt_realtime: {
      "main-table": {
        meta: { gmId: "gm1" },
        tokens: { s1: { t1: { ownerId: "p1", x: 64, y: 128, controlledBy: { p1: true } } } }
      }
    }
  },
  users: [
    {
      uid: "gm1",
      email: "gm@example.invalid",
      emailVerified: true,
      displayName: "Mestre",
      photoURL: null,
      disabled: false,
      providerData: [{ providerId: "google.com", uid: "google-sub-1", email: "gm@example.invalid", displayName: "Mestre", photoURL: null }]
    },
    {
      uid: "p1",
      email: "p1@example.invalid",
      emailVerified: false,
      displayName: null,
      photoURL: null,
      disabled: false,
      providerData: [{ providerId: "password", uid: "p1@example.invalid", email: "p1@example.invalid", displayName: null, photoURL: null }]
    }
  ]
};

beforeAll(() => {
  writeSnapshot(path.join(tmpRoot, "fixture"), fixture);
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("travas de alvo", () => {
  it("sem --target, os scripts recusam rodar", () => {
    const res = runScript("scripts/ops/export-production.mjs", []);
    expect(res.code).not.toBe(0);
    expect(res.err).toContain("--target emulator ou --target production");
  });

  it("produção exige --confirm-production", () => {
    const res = runScript("scripts/ops/export-production.mjs", ["--target", "production"]);
    expect(res.code).not.toBe(0);
    expect(res.err).toContain("--confirm-production");
  });

  it("produção é recusada com variáveis de emulador no ambiente", () => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBeTruthy();
    const res = runScript("scripts/ops/export-production.mjs", ["--target", "production", "--confirm-production"]);
    expect(res.code).not.toBe(0);
    expect(res.err).toContain("variáveis de emulador");
  });

  it("o emulador só aceita projeto demo-", () => {
    expect(() => resolveTarget({ target: "emulator", config: "firebase.test.json", project: "clubpenguintabletop" })).toThrow(/demo-/);
  });
});

describe("snapshot → seed → export", () => {
  it("o estado exportado do emulador é idêntico ao snapshot semeado", () => {
    const seeded = runScript("scripts/ops/seed-emulator.mjs", [...TEST_EMULATOR, "--snapshot", path.join(tmpRoot, "fixture")]);
    expect(seeded.err).toBe("");
    expect(seeded.code).toBe(0);

    const exported = runScript("scripts/ops/export-production.mjs", [
      "--target", "emulator", ...TEST_EMULATOR, "--out", tmpRoot, "--label", "roundtrip"
    ]);
    expect(exported.code).toBe(0);

    const back = readSnapshot(path.join(tmpRoot, "roundtrip"));
    expect(back.documents).toEqual(fixture.documents);
    expect(back.database).toEqual(fixture.database);
    expect(back.manifest).toMatchObject({ source: "emulator", projectId: "demo-cpvtt-test" });
    expect(back.manifest.counts).toMatchObject({ firestoreDocuments: 4, authUsers: 2 });
    expect(back.users.map((u) => [u.uid, u.email, u.emailVerified, u.providerData.map((p) => p.providerId).sort()])).toEqual([
      ["gm1", "gm@example.invalid", true, ["google.com"]],
      ["p1", "p1@example.invalid", false, ["password"]]
    ]);
  });

  it("a conta de e-mail e senha entra com a senha local de desenvolvimento e mantém o UID", async () => {
    const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    const res = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "p1@example.invalid", password: "pinguim123", returnSecureToken: true })
    });
    expect(res.status).toBe(200);
    expect((await res.json()).localId).toBe("p1");
  });
});
