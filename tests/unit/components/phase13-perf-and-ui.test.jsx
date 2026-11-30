// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { Profiler } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CombatModals from "../../../src/components/combat/CombatModals.jsx";
import CPButton from "../../../src/components/ui/CPButton.jsx";
import WindowModal from "../../../src/components/ui/WindowModal.jsx";

let suspendSavingThrow = false;
const neverResolvingPromise = new Promise(() => {});

vi.mock("../../../src/components/combat/DamageRollModal", () => ({
  default: ({ open, attackMessage }) =>
    open ? <div data-testid="lazy-damage-modal">{attackMessage?.roll?.title}</div> : null
}));

vi.mock("../../../src/components/combat/SavingThrowModal", () => ({
  default: ({ open, savingThrowRequest }) => {
    if (suspendSavingThrow) throw neverResolvingPromise;
    return open ? <div data-testid="lazy-save-modal">{savingThrowRequest?.id}</div> : null;
  }
}));

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");

function listFiles(dir, extRe = /\.(jsx?|mjs)$/) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full, extRe);
    return extRe.test(entry.name) ? [full] : [];
  });
}

afterEach(() => {
  suspendSavingThrow = false;
  cleanup();
});

describe("Fase 13 — Desempenho (React Profiler + lazy) e qualidade UI", () => {
  it("CombatModals não monta DamageRollModal nem SavingThrowModal quando fechados e monta sob demanda (Profiler)", async () => {
    const commits = [];
    const onRender = (id, phase, actualDuration, baseDuration) => {
      commits.push({ id, phase, actualDuration, baseDuration });
    };

    const { rerender } = render(
      <Profiler id="CombatModals" onRender={onRender}>
        <CombatModals
          damageModalMsg={null}
          setDamageModalMsg={() => {}}
          activeSavingThrowReq={null}
          setActiveSavingThrowReq={() => {}}
          allCharacters={[]}
          handleExecuteDamageRoll={async () => {}}
          handleExecuteSavingThrow={async () => {}}
        />
      </Profiler>
    );

    expect(screen.queryByTestId("lazy-damage-modal")).toBeNull();
    expect(screen.queryByTestId("lazy-save-modal")).toBeNull();
    expect(commits.length).toBeGreaterThanOrEqual(1);
    expect(commits[0].phase).toBe("mount");
    expect(Number.isFinite(commits[0].actualDuration)).toBe(true);

    rerender(
      <Profiler id="CombatModals" onRender={onRender}>
        <CombatModals
          damageModalMsg={{
            id: "msg_1",
            sender: { characterId: "ch_1" },
            roll: { title: "Bola de Neve", secondary: { formula: "1d6" } }
          }}
          setDamageModalMsg={() => {}}
          activeSavingThrowReq={null}
          setActiveSavingThrowReq={() => {}}
          allCharacters={[{ id: "ch_1", name: "Rookie" }]}
          handleExecuteDamageRoll={async () => {}}
          handleExecuteSavingThrow={async () => {}}
        />
      </Profiler>
    );

    await waitFor(() => {
      expect(screen.getByTestId("lazy-damage-modal").textContent).toBe("Bola de Neve");
    });
    expect(screen.queryByTestId("lazy-save-modal")).toBeNull();

    // Suspense isolado por modal: suspender SavingThrowModal não oculta DamageRollModal aberto
    suspendSavingThrow = true;
    rerender(
      <Profiler id="CombatModals" onRender={onRender}>
        <CombatModals
          damageModalMsg={{
            id: "msg_1",
            sender: { characterId: "ch_1" },
            roll: { title: "Bola de Neve", secondary: { formula: "1d6" } }
          }}
          setDamageModalMsg={() => {}}
          activeSavingThrowReq={{ id: "sv_1", targetCharacterId: "ch_1" }}
          setActiveSavingThrowReq={() => {}}
          allCharacters={[{ id: "ch_1", name: "Rookie" }]}
          handleExecuteDamageRoll={async () => {}}
          handleExecuteSavingThrow={async () => {}}
        />
      </Profiler>
    );
    expect(screen.getByTestId("lazy-damage-modal").textContent).toBe("Bola de Neve");
  });

  it("WindowModal suporta variante bare (incluindo zIndex e clique no overlay) e CPButton preserva variantes oficiais", () => {
    const onClose = vi.fn();
    const { container } = render(
      <WindowModal variant="bare" zIndex={2222} onClose={onClose}>
        <CPButton variant="gold">Confirmar</CPButton>
      </WindowModal>
    );
    const overlay = container.querySelector(".cp-modal-overlay");
    expect(overlay).not.toBeNull();
    expect(overlay.style.zIndex).toBe("2222");
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(1);
    const btn = screen.getByRole("button", { name: "Confirmar" });
    expect(btn.className).toBe("cp-btn cp-btn-gold");
  });

  it("garante ausência total de adaptadores TRANSITION, arquivos legados e botões/overlays manuais em src/", () => {
    expect(fs.existsSync(path.join(repoRoot, "src/services/migrationService.js"))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, "src/utils/stringUtils.js"))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, "src/constants/zLayers.js"))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, "src/constants/authorizedUsers.js"))).toBe(false);

    const srcFiles = listFiles(path.join(repoRoot, "src"));
    const transitionHits = [];
    const rawOverlayHits = [];
    const rawCpButtonHits = [];

    for (const file of srcFiles) {
      const rel = path.relative(repoRoot, file).replace(/\\/g, "/");
      const content = fs.readFileSync(file, "utf8");
      if (content.includes("TRANSITION(")) {
        transitionHits.push(rel);
      }
      if (rel !== "src/components/ui/WindowModal.jsx" && content.includes("cp-modal-overlay")) {
        rawOverlayHits.push(rel);
      }
      if (rel !== "src/components/ui/CPButton.jsx") {
        // Verifica se há qualquer tag <button ...> contendo cp-btn
        let idx = 0;
        while ((idx = content.indexOf("<button", idx)) !== -1) {
          const end = content.indexOf(">", idx);
          if (end === -1) break;
          if (content.slice(idx, end + 1).includes("cp-btn")) {
            rawCpButtonHits.push(rel);
            break;
          }
          idx = end + 1;
        }
      }
    }

    expect(transitionHits).toEqual([]);
    expect(rawOverlayHits).toEqual([]);
    expect(rawCpButtonHits).toEqual([]);
  });
});
