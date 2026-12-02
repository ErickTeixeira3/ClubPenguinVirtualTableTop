import fs from "node:fs";
import path from "node:path";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import {
  doc,
  serverTimestamp,
  setDoc,
  writeBatch
} from "firebase/firestore";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CHAT_PAGE_SIZE } from "../../src/domain/constants.js";
import {
  filterMessagesForPage,
  getMaxMessageSeq,
  getPageSeqBounds,
  getTotalPages
} from "../../src/engines/chat/index.js";

vi.mock("../../src/infra/firebase.js", () => ({ db: {}, rtdb: {} }));

const {
  createChatMessage,
  fetchChatPage,
  readChatState,
  savingThrowResponseExists,
  softDeleteChatMessage,
  subscribeLiveChatMessages
} = await import("../../src/services/chatMessageService.js");

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const CAMPAIGN = "camp_phase10";
const TOTAL_SEEDED = 2030; // 41 páginas de 50 mensagens (última página: 2001..2030)

let env;

const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const fsAs = (uid) =>
  env.authenticatedContext(uid, { email_verified: true }).firestore();

function buildSeedMessage(seq) {
  // Coloca mensagens gm_only e deletadas em páginas antigas (p20) e na página atual (p41)
  const isGmOnly = seq === 960 || seq === 2010;
  const isDeleted = seq === 970 || seq === 2020;
  return {
    campaignId: CAMPAIGN,
    type: "text",
    seq,
    visibility: isGmOnly ? "gm_only" : "public",
    visibleTo: isGmOnly ? ["gm1"] : ["ALL"],
    sender: {
      uid: isGmOnly ? "gm1" : "p1",
      characterId: null,
      displayName: isGmOnly ? "Mestre" : "P1",
      image: { mediaId: null, url: null }
    },
    status: "committed",
    opId: null,
    content: `Mensagem #${seq}`,
    emote: null,
    skillPing: null,
    roll: null,
    isDeleted,
    deletedAt: isDeleted ? serverTimestamp() : null,
    deletedBy: isDeleted ? "gm1" : null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
}

describe("Fase 10 Emulador — Chat paginado por seq com 2.030 mensagens", () => {
  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: "demo-cpvtt-test",
      firestore: {
        rules: fs.readFileSync(path.join(repoRoot, "firestore.rules"), "utf8"),
        host: "127.0.0.1",
        port: 18085
      }
    });
    await env.clearFirestore();

    await seed(async (db) => {
      await setDoc(doc(db, `campaigns/${CAMPAIGN}`), {
        campaignId: CAMPAIGN,
        gmId: "gm1",
        name: "Mesa Fase 10"
      });
      for (const uid of ["gm1", "p1", "p2"]) {
        await setDoc(doc(db, `campaigns/${CAMPAIGN}/members/${uid}`), {
          uid,
          campaignId: CAMPAIGN,
          displayName: uid,
          avatar: { mediaId: null, url: null }
        });
      }

      for (let start = 1; start <= TOTAL_SEEDED; start += 450) {
        const end = Math.min(TOTAL_SEEDED, start + 449);
        const batch = writeBatch(db);
        for (let seq = start; seq <= end; seq += 1) {
          const msgId = `m_${String(seq).padStart(4, "0")}`;
          batch.set(
            doc(db, `campaigns/${CAMPAIGN}/messages/${msgId}`),
            buildSeedMessage(seq)
          );
        }
        await batch.commit();
      }

      await setDoc(doc(db, `campaigns/${CAMPAIGN}/state/chat`), {
        campaignId: CAMPAIGN,
        lastSeq: TOTAL_SEEDED,
        lastMessageId: `m_${String(TOTAL_SEEDED).padStart(4, "0")}`
      });
    });
  }, 45000);

  afterAll(async () => {
    await env.cleanup();
  });

  it("entrada lê 1 contador + no máximo 1 página, mantém numeração igual com gm_only, página congelada e 0 leituras nos demais clientes", async () => {
    const p1Db = fsAs("p1");
    const p2Db = fsAs("p2");
    const gmDb = fsAs("gm1");

    // 1. Entrada do jogador p1: 1 leitura do state/chat + no máximo 1 página (página 41: 2001..2030)
    const p1Counter = await readChatState({ firestoreDb: p1Db, campaignId: CAMPAIGN });
    const gmCounter = await readChatState({ firestoreDb: gmDb, campaignId: CAMPAIGN });
    expect(p1Counter.lastSeq).toBe(2030);
    expect(gmCounter.lastSeq).toBe(2030);
    expect(getTotalPages(p1Counter.lastSeq, CHAT_PAGE_SIZE)).toBe(41);
    expect(getTotalPages(gmCounter.lastSeq, CHAT_PAGE_SIZE)).toBe(41);

    const { startSeq } = getPageSeqBounds(41, CHAT_PAGE_SIZE);
    expect(startSeq).toBe(2001);

    let p1ReadsOnEntry = 0;
    let p1Live = [];
    const unsubP1 = await new Promise((resolve, reject) => {
      let resolved = false;
      const unsub = subscribeLiveChatMessages({
        firestoreDb: p1Db,
        campaignId: CAMPAIGN,
        startSeq,
        isRealGM: false,
        uid: "p1",
        onSnapshotMeta: ({ size }) => {
          p1ReadsOnEntry += size;
        },
        onData: (list) => {
          p1Live = list;
          if (!resolved) {
            resolved = true;
            resolve(unsub);
          }
        },
        onError: reject
      });
    });

    // Página 41 tem 30 msgs (2001..2030), menos 1 gm_only (2010) e 1 isDeleted (2020) = 28 docs lidos
    expect(p1ReadsOnEntry).toBe(28);
    expect(p1Live.some((m) => m.seq === 2010)).toBe(false);
    expect(p1Live.some((m) => m.seq === 2020)).toBe(false);

    // 2. Cliente p2 conectado na vista ao vivo não recebe leituras quando p1 abre páginas antigas
    let p2Snapshots = 0;
    const unsubP2 = await new Promise((resolve, reject) => {
      let resolved = false;
      const unsub = subscribeLiveChatMessages({
        firestoreDb: p2Db,
        campaignId: CAMPAIGN,
        startSeq,
        isRealGM: false,
        uid: "p2",
        onSnapshotMeta: () => {
          p2Snapshots += 1;
        },
        onData: () => {
          if (!resolved) {
            resolved = true;
            resolve(unsub);
          }
        },
        onError: reject
      });
    });
    expect(p2Snapshots).toBe(1);

    // 3. p1 vai direto à página 20 (951..1000) sem carregar páginas 1..19 ou 21..40
    const p1Page20 = await fetchChatPage({
      firestoreDb: p1Db,
      campaignId: CAMPAIGN,
      page: 20,
      isRealGM: false,
      uid: "p1"
    });
    expect(p1Page20).toHaveLength(48); // 50 - gm_only(960) - isDeleted(970)
    expect(p1Page20[0].seq).toBe(951);
    expect(p1Page20[p1Page20.length - 1].seq).toBe(1000);
    expect(p1Page20.some((m) => m.seq === 960 || m.seq === 970)).toBe(false);

    // Mestre vendo página 20 vê a mensagem gm_only (960)
    const gmPage20 = await fetchChatPage({
      firestoreDb: gmDb,
      campaignId: CAMPAIGN,
      page: 20,
      isRealGM: true
    });
    expect(gmPage20).toHaveLength(49);
    expect(gmPage20.some((m) => m.seq === 960)).toBe(true);

    // p1 também abre página 1 -> p2 continua com exatamente 1 snapshot (0 leituras extras)
    const p1Page1 = await fetchChatPage({
      firestoreDb: p1Db,
      campaignId: CAMPAIGN,
      page: 1,
      isRealGM: false,
      uid: "p1"
    });
    expect(p1Page1).toHaveLength(50);
    expect(p2Snapshots).toBe(1);

    // 4. Página congelada (p1Page20 já lida) não muda após mutação na página 20 até ser reaberta
    const frozenSnapshotBeforeDelete = p1Page20.map((m) => m.id);
    await softDeleteChatMessage({
      firestoreDb: gmDb,
      campaignId: CAMPAIGN,
      user: { uid: "gm1" },
      msgId: "m_0955"
    });
    // Como fetchChatPage não cria listener, a cópia congelada continua igual até reabrir:
    expect(frozenSnapshotBeforeDelete).toContain("m_0955");
    const p1Page20Reopened = await fetchChatPage({
      firestoreDb: p1Db,
      campaignId: CAMPAIGN,
      page: 20,
      isRealGM: false,
      uid: "p1"
    });
    expect(p1Page20Reopened).toHaveLength(47);
    expect(p1Page20Reopened.some((m) => m.seq === 955)).toBe(false);

    // 5. Mensagem nova aparece na vista atual e avançar além de 2050 muda a vista atual da página 41 para 42
    await seed(async (db) => {
      const batch = writeBatch(db);
      for (let seq = 2031; seq <= 2050; seq += 1) {
        const id = `m_${String(seq).padStart(4, "0")}`;
        batch.set(
          doc(db, `campaigns/${CAMPAIGN}/messages/${id}`),
          buildSeedMessage(seq)
        );
      }
      batch.update(doc(db, `campaigns/${CAMPAIGN}/state/chat`), {
        lastSeq: 2050,
        lastMessageId: "m_2050"
      });
      await batch.commit();
    });

    const created2051 = await createChatMessage({
      firestoreDb: p1Db,
      campaignId: CAMPAIGN,
      gmId: "gm1",
      sender: {
        uid: "p1",
        characterId: null,
        displayName: "P1",
        image: { mediaId: null, url: null }
      },
      content: "Virou a página!"
    });
    expect(created2051.seq).toBe(2051);

    await vi.waitFor(() => {
      expect(p1Live.some((m) => m.seq === 2051)).toBe(true);
    });
    const newTotalPages = getTotalPages(
      getMaxMessageSeq(p1Live, p1Counter.lastSeq),
      CHAT_PAGE_SIZE
    );
    expect(newTotalPages).toBe(42);
    expect(filterMessagesForPage(p1Live, newTotalPages, CHAT_PAGE_SIZE).map((m) => m.seq)).toEqual([
      2051
    ]);

    // 6. Soft delete pelo Mestre remove da vista atual
    await softDeleteChatMessage({
      firestoreDb: gmDb,
      campaignId: CAMPAIGN,
      user: { uid: "gm1" },
      msgId: created2051.id
    });
    await vi.waitFor(() => {
      expect(p1Live.some((m) => m.id === created2051.id)).toBe(false);
    });

    unsubP1();
    unsubP2();

    // 7. Consulta savingThrowResponseExists para não-GM funciona com regras e índice
    const exists = await savingThrowResponseExists({
      firestoreDb: p1Db,
      campaignId: CAMPAIGN,
      saveId: "save_inexistente",
      uid: "p1",
      isGM: false
    });
    expect(exists).toBe(false);
  });
});
