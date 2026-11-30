// Testes no emulador real: Regras (/folders, /characters.folderId) e concorrência/lotes em folderService.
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
import { normalizeCharacter, toCharacterDoc } from "../../src/domain/models/character.js";

vi.mock("../../src/infra/firebase.js", () => ({
  db: {},
  rtdb: {},
  DEFAULT_CAMPAIGN_ID: "camp_p6"
}));

const folderService = await import("../../src/services/folderService.js");
const runtimeConfigService = await import("../../src/services/runtimeConfigService.js");

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const PROJECT_ID = "demo-cpvtt-test";
const CAMPAIGN = "camp_p6";

let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx));
const fsAs = (uid) => env.authenticatedContext(uid, { email_verified: true }).firestore();

async function seedBaseCampaign() {
  await seed(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `campaigns/${CAMPAIGN}`), {
      campaignId: CAMPAIGN,
      gmId: "gm_a",
      name: "Mesa Fase 6"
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

describe("Firestore Rules — Fase 6 (/folders e /characters.folderId)", () => {
  it("A4: editor em editableBy pode renomear, mas não alterar parentId/scope/owner/audience/soft-delete nem usar '/'", async () => {
    await seedBaseCampaign();
    await seed(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/folders/f_p2`), {
        campaignId: CAMPAIGN,
        domain: "journal",
        scope: "party",
        noteType: "lore",
        name: "Diário Compartilhado",
        parentId: null,
        ownerId: "player2",
        visibleTo: ["ALL", "player2"],
        editableBy: ["ALL", "player2"],
        order: 0,
        isDeleted: false
      });
    });

    const dbP1 = fsAs("player1");
    const ref = doc(dbP1, `campaigns/${CAMPAIGN}/folders/f_p2`);

    // Editor não-dono pode renomear com nome válido sem '/'
    await assertSucceeds(updateDoc(ref, { name: "Renomeado P1" }));

    // Rejeita '/' e nome vazio
    await assertFails(updateDoc(ref, { name: "Ato 1/Cena 2" }));
    await assertFails(updateDoc(ref, { name: "   " }));

    // Rejeita alteração de parentId/audiência/scope/domínio/soft-delete por não-dono
    await assertFails(updateDoc(ref, { parentId: "outra_pasta" }));
    await assertFails(updateDoc(ref, { visibleTo: ["player1", "player2"] }));
    await assertFails(updateDoc(ref, { editableBy: ["player2"] }));
    await assertFails(updateDoc(ref, { scope: "player" }));
    await assertFails(updateDoc(ref, { domain: "character" }));
    await assertFails(updateDoc(ref, { noteType: "quest" }));
    await assertFails(updateDoc(ref, { isDeleted: true }));

    // Rejeita criação com '/' no nome
    await assertFails(
      setDoc(doc(dbP1, `campaigns/${CAMPAIGN}/folders/f_bad`), {
        campaignId: CAMPAIGN,
        domain: "character",
        name: "Sub/Invalida",
        parentId: null,
        ownerId: "player1",
        visibleTo: ["ALL"],
        editableBy: ["player1"],
        isDeleted: false
      })
    );
  });

  it("não-dono em editableBy de ficha não pode alterar folderId; dono pode", async () => {
    await seedBaseCampaign();
    const charDoc = toCharacterDoc(
      normalizeCharacter(
        {
          id: "ch_p2",
          campaignId: CAMPAIGN,
          type: "pc",
          ownerId: "player2",
          visibleTo: ["ALL"],
          editableBy: ["player2", "player1"],
          name: "Pinguim P2",
          folderId: null
        },
        { campaignId: CAMPAIGN, gmId: "gm_a" }
      )
    );
    await seed(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `campaigns/${CAMPAIGN}/characters/ch_p2`), charDoc);
    });

    const dbP1 = fsAs("player1");
    const dbP2 = fsAs("player2");
    const refP1 = doc(dbP1, `campaigns/${CAMPAIGN}/characters/ch_p2`);
    const refP2 = doc(dbP2, `campaigns/${CAMPAIGN}/characters/ch_p2`);

    // Editor pode alterar campo de ficha (ex: bio), mas não folderId
    await assertSucceeds(updateDoc(refP1, { bio: "Editado por P1" }));
    await assertFails(updateDoc(refP1, { folderId: "f_qualquer" }));

    // Dono altera folderId normalmente
    await assertSucceeds(updateDoc(refP2, { folderId: "f_p2_dir" }));
  });

  it("permite reparenting de subpasta de terceiro apenas no batch que exclui o pai (D-2)", async () => {
    await seedBaseCampaign();
    const folders = [
      {
        id: "f_p1_parent",
        campaignId: CAMPAIGN,
        domain: "journal",
        scope: "party",
        noteType: "lore",
        name: "Pasta P1",
        parentId: null,
        ownerId: "player1",
        visibleTo: ["ALL", "player1"],
        editableBy: ["ALL", "player1"],
        order: 0,
        isDeleted: false
      },
      {
        id: "f_p2_child",
        campaignId: CAMPAIGN,
        domain: "journal",
        scope: "party",
        noteType: "lore",
        name: "Subpasta P2",
        parentId: "f_p1_parent",
        ownerId: "player2",
        visibleTo: ["ALL", "player2"],
        editableBy: ["ALL", "player2"],
        order: 0,
        isDeleted: false
      }
    ];

    await seed(async (ctx) => {
      const db = ctx.firestore();
      for (const f of folders) {
        await setDoc(doc(db, `campaigns/${CAMPAIGN}/folders/${f.id}`), f);
      }
    });

    const dbP1 = fsAs("player1");

    // Atualização arbitrária de parentId fora do batch de exclusão é bloqueada
    await assertFails(
      updateDoc(doc(dbP1, `campaigns/${CAMPAIGN}/folders/f_p2_child`), {
        parentId: null
      })
    );

    // Exclusão em batch via folderService (mode: "moveToParent") funciona via getAfter()
    await assertSucceeds(
      folderService.deleteFolder({
        firestoreDb: dbP1,
        campaignId: CAMPAIGN,
        user: { uid: "player1" },
        isGM: false,
        folderId: "f_p1_parent",
        mode: "moveToParent",
        folders,
        items: []
      })
    );

    const parentSnap = await getDoc(doc(dbP1, `campaigns/${CAMPAIGN}/folders/f_p1_parent`));
    const childSnap = await getDoc(doc(dbP1, `campaigns/${CAMPAIGN}/folders/f_p2_child`));
    expect(parentSnap.data().isDeleted).toBe(true);
    expect(childSnap.data().parentId).toBeNull();
  });
});

describe("Codex — reproduções reais no emulador via folderService", () => {
  it("bloqueia ciclo em moveFolder e promove subpasta alheia em deleteAll (D-3)", async () => {
    await seedBaseCampaign();
    const seededFolders = [
      {
        id: "f_gm_root",
        campaignId: CAMPAIGN,
        domain: "journal",
        scope: "party",
        noteType: "lore",
        name: "Raiz Sobrevivente",
        parentId: null,
        ownerId: "gm_a",
        visibleTo: ["ALL", "gm_a"],
        editableBy: ["ALL", "gm_a"],
        order: 0,
        isDeleted: false
      },
      {
        id: "f_p1_mid",
        campaignId: CAMPAIGN,
        domain: "journal",
        scope: "party",
        noteType: "lore",
        name: "Pasta P1",
        parentId: "f_gm_root",
        ownerId: "player1",
        visibleTo: ["ALL", "player1"],
        editableBy: ["ALL", "player1"],
        order: 0,
        isDeleted: false
      },
      {
        id: "f_p2_leaf",
        campaignId: CAMPAIGN,
        domain: "journal",
        scope: "party",
        noteType: "lore",
        name: "Subpasta P2",
        parentId: "f_p1_mid",
        ownerId: "player2",
        visibleTo: ["ALL", "player2"],
        editableBy: ["ALL", "player2"],
        order: 0,
        isDeleted: false
      }
    ];

    await seed(async (ctx) => {
      const db = ctx.firestore();
      for (const f of seededFolders) {
        await setDoc(doc(db, `campaigns/${CAMPAIGN}/folders/${f.id}`), f);
      }
    });

    const dbGm = fsAs("gm_a");
    await expect(
      folderService.moveFolder({
        firestoreDb: dbGm,
        campaignId: CAMPAIGN,
        user: { uid: "gm_a" },
        isGM: true,
        gmId: "gm_a",
        folderId: "f_gm_root",
        targetParentId: "f_p2_leaf",
        folders: seededFolders
      })
    ).rejects.toMatchObject({ code: "CYCLE_DETECTED" });

    const rootAfterCycle = await getDoc(doc(dbGm, `campaigns/${CAMPAIGN}/folders/f_gm_root`));
    expect(rootAfterCycle.data().parentId).toBeNull();

    // Player1 exclui f_p1_mid em deleteAll: f_p2_leaf (outro dono) sobrevive e sobe para f_gm_root
    const dbP1 = fsAs("player1");
    await assertSucceeds(
      folderService.deleteFolder({
        firestoreDb: dbP1,
        campaignId: CAMPAIGN,
        user: { uid: "player1" },
        isGM: false,
        folderId: "f_p1_mid",
        mode: "deleteAll",
        folders: seededFolders,
        items: []
      })
    );

    const midAfter = await getDoc(doc(dbGm, `campaigns/${CAMPAIGN}/folders/f_p1_mid`));
    const leafAfter = await getDoc(doc(dbGm, `campaigns/${CAMPAIGN}/folders/f_p2_leaf`));
    expect(midAfter.data().isDeleted).toBe(true);
    expect(leafAfter.data().isDeleted).toBe(false);
    expect(leafAfter.data().parentId).toBe("f_gm_root");
  });
});
