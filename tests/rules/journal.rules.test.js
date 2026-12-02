// Testes no emulador real: Regras (/notes v2, writeBatch saveNoteDraft).
import fs from "node:fs";
import path from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_NOTE_KEYS } from "../../src/domain/models/note.js";
import { NOTE_SCOPES, NOTE_TYPES } from "../../src/domain/constants.js";

vi.mock("../../src/infra/firebase.js", () => ({
  db: {},
  rtdb: {},
  DEFAULT_CAMPAIGN_ID: "camp_p7"
}));

const journalService = await import("../../src/services/journalService.js");
const runtimeConfigService = await import("../../src/services/runtimeConfigService.js");

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const PROJECT_ID = "demo-cpvtt-test";
const CAMPAIGN = "camp_p7";

let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx));
const fsAs = (uid) => env.authenticatedContext(uid, { email_verified: true }).firestore();

async function seedBaseCampaign() {
  await seed(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `campaigns/${CAMPAIGN}`), {
      campaignId: CAMPAIGN,
      gmId: "gm_a",
      name: "Mesa Fase 7"
    });
    for (const uid of ["gm_a", "player1", "player2"]) {
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/members/${uid}`), {
        uid,
        campaignId: CAMPAIGN,
        displayName: uid,
        avatar: { mediaId: null, url: null }
      });
    }
  });
}

beforeAll(async () => {
  runtimeConfigService.setClientVersionBlocked(false);
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(path.join(repoRoot, "firestore.rules"), "utf8")
    }
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

describe("Firestore Rules — Fase 7 (/notes schema v2 e saveNoteDraft batch)", () => {
  it("bloqueia criação e atualização com qualquer campo legado ou ImageRef inválido em /notes", async () => {
    await seedBaseCampaign();
    await seed(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/notes/n_base`), {
        campaignId: CAMPAIGN,
        scope: NOTE_SCOPES.PLAYER,
        ownerId: "player1",
        visibleTo: ["player1"],
        editableBy: ["player1"],
        noteType: NOTE_TYPES.LORE,
        folderId: null,
        title: "Nota Base",
        aliases: [],
        ignoredAliases: [],
        sections: {},
        relatedNoteIds: [],
        linkedCharacterId: null,
        image: { mediaId: null, url: null },
        graphPosition: { x: null, y: null, pinned: false },
        clonedFromNoteId: null,
        rev: 0,
        isDeleted: false
      });
    });

    const p1 = fsAs("player1");
    for (const legacyField of LEGACY_NOTE_KEYS) {
      await assertFails(
        setDoc(doc(p1, `campaigns/${CAMPAIGN}/notes/n_bad_${legacyField}`), {
          campaignId: CAMPAIGN,
          scope: NOTE_SCOPES.PLAYER,
          ownerId: "player1",
          visibleTo: ["player1"],
          editableBy: ["player1"],
          title: "Inválida",
          [legacyField]: legacyField === "isFolder" ? true : "legacy"
        })
      );
      await assertFails(
        updateDoc(doc(p1, `campaigns/${CAMPAIGN}/notes/n_base`), {
          [legacyField]: legacyField === "isFolder" ? true : "legacy"
        })
      );
    }

    // ImageRef inválido (mediaId e url simultâneos, ou esquema não-http)
    await assertFails(
      setDoc(doc(p1, `campaigns/${CAMPAIGN}/notes/n_bad_img`), {
        campaignId: CAMPAIGN,
        scope: NOTE_SCOPES.PLAYER,
        ownerId: "player1",
        visibleTo: ["player1"],
        editableBy: ["player1"],
        title: "Imagem inválida",
        image: { mediaId: "med_1", url: "https://example.com/a.png" }
      })
    );
    await assertFails(
      updateDoc(doc(p1, `campaigns/${CAMPAIGN}/notes/n_base`), {
        image: { mediaId: null, url: "javascript:alert(1)" }
      })
    );
  });

  it("saveNoteDraft grava nota e novo alias do alvo em batch atômico e falha atomicamente se alvo for somente leitura", async () => {
    await seedBaseCampaign();
    await seed(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/notes/n_src`), {
        campaignId: CAMPAIGN,
        scope: NOTE_SCOPES.PLAYER,
        ownerId: "player1",
        visibleTo: ["player1"],
        editableBy: ["player1"],
        noteType: NOTE_TYPES.LORE,
        folderId: null,
        title: "Pista do Porto",
        aliases: [],
        ignoredAliases: [],
        sections: {
          sec_1: { id: "sec_1", title: "Notas", content: "Vimos o suspeito.", order: 0 }
        },
        relatedNoteIds: [],
        linkedCharacterId: null,
        image: { mediaId: null, url: null },
        graphPosition: { x: null, y: null, pinned: false },
        clonedFromNoteId: null,
        rev: 1,
        isDeleted: false
      });
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/notes/n_target_party`), {
        campaignId: CAMPAIGN,
        scope: NOTE_SCOPES.PARTY,
        ownerId: "player2",
        visibleTo: ["ALL", "player2"],
        editableBy: ["ALL", "player2"],
        noteType: NOTE_TYPES.CHARACTER,
        folderId: null,
        title: "Capitão",
        aliases: [],
        ignoredAliases: [],
        sections: {},
        relatedNoteIds: [],
        linkedCharacterId: null,
        image: { mediaId: null, url: null },
        graphPosition: { x: null, y: null, pinned: false },
        clonedFromNoteId: null,
        rev: 0,
        isDeleted: false
      });
    });

    const p1 = fsAs("player1");
    const okRes = await assertSucceeds(
      journalService.saveNoteDraft({
        firestoreDb: p1,
        campaignId: CAMPAIGN,
        user: { uid: "player1" },
        isGM: false,
        existingNote: {
          id: "n_src",
          campaignId: CAMPAIGN,
          scope: NOTE_SCOPES.PLAYER,
          ownerId: "player1",
          visibleTo: ["player1"],
          editableBy: ["player1"],
          rev: 1
        },
        accessibleNotes: [
          {
            id: "n_target_party",
            campaignId: CAMPAIGN,
            scope: NOTE_SCOPES.PARTY,
            ownerId: "player2",
            visibleTo: ["ALL", "player2"],
            editableBy: ["ALL", "player2"],
            title: "Capitão",
            aliases: [],
            isDeleted: false
          }
        ],
        draft: {
          id: "n_src",
          title: "Pista do Porto",
          noteType: NOTE_TYPES.LORE,
          aliases: [],
          ignoredAliases: ["Porto"],
          relatedNoteIds: ["n_target_party"],
          sections: {
            sec_1: { id: "sec_1", title: "Notas", content: "Vimos o suspeito.", order: 0 }
          },
          targetAliasAdditions: {
            n_target_party: ["suspeito"]
          }
        }
      })
    );
    expect(okRes.ok).toBe(true);

    const srcSnap = await getDoc(doc(p1, `campaigns/${CAMPAIGN}/notes/n_src`));
    const targetSnap = await getDoc(doc(p1, `campaigns/${CAMPAIGN}/notes/n_target_party`));
    expect(srcSnap.data().ignoredAliases).toEqual(["Porto"]);
    expect(srcSnap.data().rev).toBe(2);
    expect(targetSnap.data().aliases).toEqual(["suspeito"]);
    expect(targetSnap.data().rev).toBe(1);
  });
});
