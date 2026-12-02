// Testes nos emuladores reais (Firestore + RTDB): CLI de M012 e audit-v2.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHARACTER_TYPES, NOTE_SCOPES } from "../../src/domain/constants.js";
import { normalizeCampaign } from "../../src/domain/models/campaign.js";
import { normalizeCharacter } from "../../src/domain/models/character.js";
import { normalizeFolder } from "../../src/domain/models/folder.js";
import { normalizeMember } from "../../src/domain/models/member.js";
import { normalizeNote } from "../../src/domain/models/note.js";
import { writeSnapshot } from "../../scripts/lib/snapshot.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const TEST_EMULATOR = ["--config", "firebase.test.json", "--project", "demo-cpvtt-test"];
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-m012-"));

function runScript(script, args) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, script), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: process.env
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const dirtyFixture = {
  manifest: {
    createdAt: "2026-12-01T00:00:00.000Z",
    source: "fixture",
    projectId: "fixture",
    counts: {}
  },
  documents: {
    "campaigns/camp_m012": normalizeCampaign(
      {
        id: "camp_m012",
        name: "Mesa M012",
        gmId: "gm_new",
        activeSceneId: "sc1"
      },
      "camp_m012"
    ),
    "campaigns/camp_m012/members/gm_new": normalizeMember(
      {
        campaignId: "camp_m012",
        uid: "gm_new",
        role: "gm",
        status: "active",
        displayName: "Mestre",
        joinedAt: 100
      },
      { id: "gm_new", campaignId: "camp_m012" }
    ),
    "campaigns/camp_m012/members/p1": normalizeMember(
      {
        campaignId: "camp_m012",
        uid: "p1",
        role: "player",
        status: "active",
        displayName: "Jogador",
        joinedAt: 100
      },
      { id: "p1", campaignId: "camp_m012" }
    ),
    "campaigns/camp_m012/folders/fld_gm": {
      ...normalizeFolder(
        {
          id: "fld_gm",
          campaignId: "camp_m012",
          domain: "journal",
          name: "Pasta GM",
          scope: NOTE_SCOPES.GM,
          ownerId: "gm_new"
        },
        "fld_gm",
        { campaignId: "camp_m012" }
      ),
      visibleTo: ["gm_new"],
      editableBy: ["gm_new"]
    },
    "campaigns/camp_m012/notes/n_gm": {
      ...normalizeNote(
        {
          id: "n_gm",
          campaignId: "camp_m012",
          scope: NOTE_SCOPES.GM,
          ownerId: "gm_new",
          title: "Nota GM",
          folderId: "fld_gm"
        },
        "n_gm",
        { campaignId: "camp_m012" }
      ),
      visibleTo: ["gm_new"],
      editableBy: ["gm_new"]
    },
    "campaigns/camp_m012/notes/n_bad": normalizeNote(
      {
        id: "n_bad",
        campaignId: "camp_m012",
        scope: NOTE_SCOPES.PARTY,
        ownerId: "p1",
        visibleTo: ["ALL", "p1"],
        editableBy: ["ALL", "p1"],
        title: "Nota Fora de Pasta",
        folderId: "fld_gm"
      },
      "n_bad",
      { campaignId: "camp_m012" }
    ),
    "campaigns/camp_m012/characters/npc1": {
      ...normalizeCharacter(
        {
          id: "npc1",
          campaignId: "camp_m012",
          type: CHARACTER_TYPES.NPC,
          ownerId: "gm_old",
          name: "Guarda"
        },
        { campaignId: "camp_m012", gmId: "gm_new" }
      ),
      visibleTo: ["gm_new"],
      editableBy: ["gm_new"]
    }
  },
  database: {
    vtt_realtime: {
      camp_m012: {
        meta: { gmId: "gm_new" },
        tokens: {
          sc1: {
            tok_npc: {
              id: "tok_npc",
              kind: "npc",
              characterId: "npc1",
              ownerId: "gm_old",
              controlledBy: { gm_new: true },
              layer: "tokens",
              hidden: false,
              label: "Guarda",
              image: { mediaId: null, url: null },
              x: 0,
              y: 0,
              sizeInCells: 1,
              rotation: 0,
              ringColor: "#e53935",
              showName: true,
              bars: null,
              rev: 1
            }
          }
        }
      }
    }
  },
  users: []
};

beforeAll(() => {
  writeSnapshot(path.join(tmpRoot, "dirty"), dirtyFixture);
  const seeded = runScript("scripts/ops/seed-emulator.mjs", [
    ...TEST_EMULATOR,
    "--snapshot",
    path.join(tmpRoot, "dirty")
  ]);
  expect(seeded.err).toBe("");
  expect(seeded.code).toBe(0);
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Fase 5 emulador: M012 + audit-v2", () => {
  it("detecta desvios no audit-v2, aplica M012 idempotentemente e zera violações", () => {
    const auditBefore = runScript("scripts/migrations/audit-v2.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR
    ]);
    expect(auditBefore.code).toBe(1);
    const beforeReport = JSON.parse(auditBefore.out);
    expect(beforeReport.ok).toBe(false);
    expect(beforeReport.violationCount).toBeGreaterThan(0);

    const dryRun = runScript("scripts/migrations/M012-gm-audience-cleanup.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR
    ]);
    expect(dryRun.code).toBe(0);
    const dryJson = JSON.parse(dryRun.out);
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.applied).toBe(false);
    expect(dryJson.totalWrites).toBeGreaterThan(0);

    const applied = runScript("scripts/migrations/M012-gm-audience-cleanup.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--apply"
    ]);
    expect(applied.code).toBe(0);
    const appliedJson = JSON.parse(applied.out);
    expect(appliedJson.dryRun).toBe(false);
    expect(appliedJson.applied).toBe(true);

    const secondPass = runScript("scripts/migrations/M012-gm-audience-cleanup.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR,
      "--apply"
    ]);
    expect(secondPass.code).toBe(0);
    expect(JSON.parse(secondPass.out).totalWrites).toBe(0);

    const auditAfter = runScript("scripts/migrations/audit-v2.mjs", [
      "--target",
      "emulator",
      ...TEST_EMULATOR
    ]);
    expect(auditAfter.code).toBe(0);
    const afterReport = JSON.parse(auditAfter.out);
    expect(afterReport.ok).toBe(true);
    expect(afterReport.violationCount).toBe(0);
  });
});
