import { describe, expect, it, vi } from "vitest";
import { CHARACTER_TYPES, NOTE_SCOPES } from "../../../src/domain/constants.js";
import { normalizeCampaign } from "../../../src/domain/models/campaign.js";
import { normalizeCharacter } from "../../../src/domain/models/character.js";
import { normalizeFolder } from "../../../src/domain/models/folder.js";
import { normalizeMember } from "../../../src/domain/models/member.js";
import { normalizeNote } from "../../../src/domain/models/note.js";
import { auditSnapshotData } from "../../../scripts/migrations/audit-v2.mjs";
import {
  migration,
  planM012
} from "../../../scripts/migrations/M012-gm-audience-cleanup.mjs";
import {
  applyMigrationPlan,
  countPlanWrites
} from "../../../scripts/migrations/lib/runner.mjs";

function buildCleanBaseSnapshot() {
  return {
    documents: {
      "campaigns/camp1": normalizeCampaign(
        {
          id: "camp1",
          name: "Mesa Teste",
          gmId: "gm_new",
          activeSceneId: "sc1"
        },
        "camp1"
      ),
      "campaigns/camp1/members/gm_new": normalizeMember(
        {
          campaignId: "camp1",
          uid: "gm_new",
          role: "gm",
          status: "active",
          displayName: "Mestre",
          joinedAt: 100
        },
        { id: "gm_new", campaignId: "camp1" }
      ),
      "campaigns/camp1/members/p1": normalizeMember(
        {
          campaignId: "camp1",
          uid: "p1",
          role: "player",
          status: "active",
          displayName: "Jogador 1",
          joinedAt: 100
        },
        { id: "p1", campaignId: "camp1" }
      ),
      "campaigns/camp1/members/p2": normalizeMember(
        {
          campaignId: "camp1",
          uid: "p2",
          role: "player",
          status: "active",
          displayName: "Jogador 2",
          joinedAt: 100
        },
        { id: "p2", campaignId: "camp1" }
      )
    },
    database: {
      vtt_realtime: {
        camp1: {
          meta: { gmId: "gm_new" },
          tokens: { sc1: {} },
          hiddenTokens: { sc1: {} }
        }
      }
    }
  };
}

describe("Fase 5 — DOC-1: audit-v2, M012-gm-audience-cleanup e runner", () => {
  it("auditSnapshotData detecta violações SEG-1, SEG-7 e INT-4/INT-7", () => {
    const snap = buildCleanBaseSnapshot();
    snap.documents["campaigns/camp1/characters/npc1"] = {
      ...normalizeCharacter(
        {
          id: "npc1",
          campaignId: "camp1",
          type: CHARACTER_TYPES.NPC,
          ownerId: "gm_old",
          name: "Chefe"
        },
        { campaignId: "camp1", gmId: "gm_new" }
      ),
      visibleTo: ["gm_new"],
      editableBy: ["gm_new"]
    };
    snap.documents["campaigns/camp1/notes/n_gm"] = {
      ...normalizeNote(
        {
          id: "n_gm",
          campaignId: "camp1",
          scope: NOTE_SCOPES.GM,
          ownerId: "gm_new",
          title: "Segredo"
        },
        "n_gm",
        { campaignId: "camp1" }
      ),
      visibleTo: ["gm_new"],
      editableBy: []
    };
    snap.documents["campaigns/camp1/folders/fld_gm"] = {
      ...normalizeFolder(
        {
          id: "fld_gm",
          campaignId: "camp1",
          domain: "journal",
          name: "Pasta GM",
          scope: NOTE_SCOPES.GM,
          ownerId: "gm_new"
        },
        "fld_gm",
        { campaignId: "camp1" }
      ),
      visibleTo: ["gm_new"],
      editableBy: []
    };
    snap.documents["campaigns/camp1/notes/n_bad_folder"] = normalizeNote(
      {
        id: "n_bad_folder",
        campaignId: "camp1",
        scope: NOTE_SCOPES.PARTY,
        ownerId: "p1",
        visibleTo: ["ALL", "p1"],
        editableBy: ["ALL", "p1"],
        title: "Nota em pasta GM",
        folderId: "fld_gm"
      },
      "n_bad_folder",
      { campaignId: "camp1" }
    );
    snap.database.vtt_realtime.camp1.tokens.sc1.tok_npc = {
      id: "tok_npc",
      kind: "npc",
      characterId: "npc1",
      ownerId: "gm_old",
      controlledBy: { gm_new: true, p1: true },
      layer: "tokens",
      hidden: false,
      label: "Chefe",
      image: { mediaId: null, url: null },
      x: 0,
      y: 0,
      sizeInCells: 1,
      rotation: 0,
      ringColor: "#e53935",
      showName: true,
      bars: null,
      rev: 1
    };

    const report = auditSnapshotData(snap);
    expect(report.ok).toBe(false);
    const codes = new Set(report.violations.map((v) => v.code));
    expect(codes.has("GM_AUDIENCE_RESIDUAL")).toBe(true);
    expect(codes.has("GM_SCOPE_AUDIENCE_LEAK")).toBe(true);
    expect(codes.has("INVALID_FOLDER_REFERENCE")).toBe(true);
    expect(codes.has("GM_CONTROLLED_BY_RESIDUAL")).toBe(true);
  });

  it("planM012 limpa desvios em lote único, é idempotente e zera violações após aplicado", () => {
    const snap = buildCleanBaseSnapshot();
    snap.documents["campaigns/camp1/characters/npc1"] = {
      ...normalizeCharacter(
        {
          id: "npc1",
          campaignId: "camp1",
          type: CHARACTER_TYPES.NPC,
          ownerId: "gm_old",
          name: "Guarda"
        },
        { campaignId: "camp1", gmId: "gm_new" }
      ),
      visibleTo: ["gm_new", "p1"],
      editableBy: ["gm_new"]
    };
    snap.documents["campaigns/camp1/notes/n_gm"] = {
      ...normalizeNote(
        {
          id: "n_gm",
          campaignId: "camp1",
          scope: NOTE_SCOPES.GM,
          ownerId: "gm_new",
          title: "Mestre",
          folderId: "fld_other"
        },
        "n_gm",
        { campaignId: "camp1" }
      ),
      visibleTo: ["gm_new"],
      editableBy: ["gm_new"]
    };
    snap.documents["campaigns/camp1/folders/fld_gm"] = {
      ...normalizeFolder(
        {
          id: "fld_gm",
          campaignId: "camp1",
          domain: "journal",
          name: "GM",
          scope: NOTE_SCOPES.GM,
          ownerId: "gm_new"
        },
        "fld_gm",
        { campaignId: "camp1" }
      ),
      visibleTo: ["gm_new"],
      editableBy: ["gm_new"]
    };
    snap.documents["campaigns/camp1/folders/fld_pc_p1"] = normalizeFolder(
      {
        id: "fld_pc_p1",
        campaignId: "camp1",
        domain: "character",
        name: "P1",
        scope: NOTE_SCOPES.PLAYER,
        ownerId: "p1",
        visibleTo: ["p1"],
        editableBy: ["p1"]
      },
      "fld_pc_p1",
      { campaignId: "camp1" }
    );
    snap.documents["campaigns/camp1/characters/pc1"] = {
      ...normalizeCharacter(
        {
          id: "pc1",
          campaignId: "camp1",
          type: CHARACTER_TYPES.PC,
          ownerId: "p2",
          name: "Herói",
          folderId: "fld_pc_p1"
        },
        { campaignId: "camp1", gmId: "gm_new" }
      ),
      visibleTo: ["p2", "gm_new"],
      editableBy: ["p2", "gm_new"]
    };
    snap.database.vtt_realtime.camp1.tokens.sc1.tok_npc = {
      id: "tok_npc",
      kind: "npc",
      characterId: "npc1",
      ownerId: "gm_old",
      controlledBy: { gm_new: true, p2: true },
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
    };

    const plan1 = planM012(snap);
    expect(plan1.id).toBe(migration.id);
    expect(countPlanWrites(plan1).totalWrites).toBeGreaterThan(0);

    // Simula aplicação dos patches no snapshot em memória
    const nextSnap = structuredClone(snap);
    for (const op of plan1.firestoreOps) {
      Object.assign(nextSnap.documents[op.path], op.data);
    }
    expect(nextSnap.documents["campaigns/camp1/characters/npc1"].visibleTo).toEqual(["p1"]);
    expect(nextSnap.documents["campaigns/camp1/characters/npc1"].editableBy).toEqual([]);
    expect(nextSnap.documents["campaigns/camp1/notes/n_gm"].visibleTo).toEqual([]);
    expect(nextSnap.documents["campaigns/camp1/notes/n_gm"].editableBy).toEqual([]);
    expect(nextSnap.documents["campaigns/camp1/notes/n_gm"].folderId).toBeNull();
    expect(nextSnap.documents["campaigns/camp1/folders/fld_gm"].visibleTo).toEqual([]);
    expect(nextSnap.documents["campaigns/camp1/folders/fld_gm"].editableBy).toEqual([]);
    expect(nextSnap.documents["campaigns/camp1/characters/pc1"].visibleTo).toEqual(["p2"]);
    expect(nextSnap.documents["campaigns/camp1/characters/pc1"].editableBy).toEqual(["p2"]);
    expect(nextSnap.documents["campaigns/camp1/characters/pc1"].folderId).toBeNull();

    nextSnap.database.vtt_realtime.camp1.tokens.sc1.tok_npc.controlledBy = { p2: true };

    const plan2 = planM012(nextSnap);
    expect(countPlanWrites(plan2).totalWrites).toBe(0);

    const postAudit = auditSnapshotData(nextSnap);
    expect(postAudit.violations).toEqual([]);
    expect(postAudit.ok).toBe(true);
  });

  it("applyMigrationPlan respeita teto maxWrites e aplica batches no Firestore e multi-path no RTDB", async () => {
    const batchUpdates = [];
    const batchCommits = [];
    const firestore = {
      doc: (path) => ({ path }),
      batch: () => {
        const ops = [];
        return {
          update: (ref, data) => {
            ops.push({ path: ref.path, data });
            batchUpdates.push({ path: ref.path, data });
          },
          commit: async () => {
            batchCommits.push(ops.length);
          }
        };
      }
    };
    const rtdbUpdatesSpy = vi.fn(async () => {});
    const database = {
      ref: () => ({ update: rtdbUpdatesSpy })
    };

    const bigPlan = {
      firestoreOps: [
        { kind: "update", path: "a/1", data: { x: 1 } },
        { kind: "update", path: "a/2", data: { x: 2 } }
      ],
      rtdbUpdates: { "r/1": true }
    };

    await expect(
      applyMigrationPlan({ plan: bigPlan, firestore, database, maxWrites: 2 })
    ).rejects.toThrow(/Limite de escritas excedido/);

    const res = await applyMigrationPlan({
      plan: bigPlan,
      firestore,
      database,
      maxWrites: 10
    });
    expect(res).toEqual({
      applied: true,
      firestoreWrites: 2,
      rtdbWrites: 1,
      totalWrites: 3
    });
    expect(batchUpdates).toHaveLength(2);
    expect(batchCommits).toEqual([2]);
    expect(rtdbUpdatesSpy).toHaveBeenCalledWith({ "r/1": true });
  });
});
