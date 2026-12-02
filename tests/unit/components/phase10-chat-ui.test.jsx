// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notifyMocks = vi.hoisted(() => ({
  notifyError: vi.fn()
}));

vi.mock("../../../src/hooks/useMediaUrl", () => ({
  useMediaUrl: () => ({ url: null })
}));
vi.mock("../../../src/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { uid: "p1", displayName: "Jogador Um" } })
}));
vi.mock("../../../src/contexts/MembersContext", () => ({
  useMembers: () => ({
    membersByUid: {
      p1: {
        uid: "p1",
        displayName: "Jogador Um",
        avatar: { mediaId: null, url: null }
      }
    },
    myMember: {
      uid: "p1",
      displayName: "Jogador Um",
      avatar: { mediaId: null, url: null }
    }
  })
}));
vi.mock("../../../src/hooks/useNotifications.js", () => ({
  useNotifications: () => ({ notifyError: notifyMocks.notifyError }),
  notifyError: notifyMocks.notifyError
}));

import ChatComposer from "../../../src/components/chat/ChatComposer.jsx";
import ChatPaginationBar from "../../../src/components/chat/ChatPaginationBar.jsx";
import ChatSidebarPanel from "../../../src/components/chat/ChatSidebarPanel.jsx";
import { MESSAGE_RENDERERS, resolveMessageRenderer } from "../../../src/components/chat/messageRenderers.js";
import EmotePickerMenu from "../../../src/components/layout/EmotePickerMenu.jsx";
import QuickActionsHotbar from "../../../src/components/layout/QuickActionsHotbar.jsx";

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const baseTextMsg = {
  id: "m_txt_1",
  type: "text",
  seq: 1,
  visibility: "public",
  visibleTo: ["ALL"],
  sender: {
    uid: "p1",
    characterId: null,
    displayName: "Jogador Um",
    image: { mediaId: null, url: null }
  },
  status: "committed",
  content: "Olá pinguins!",
  isDeleted: false
};

const baseUtilityRollMsg = {
  id: "m_util_1",
  type: "roll",
  seq: 2,
  visibility: "public",
  visibleTo: ["ALL"],
  sender: {
    uid: "p1",
    characterId: "c1",
    displayName: "Rookie",
    image: { mediaId: null, url: null }
  },
  status: "committed",
  content: "",
  roll: {
    kind: "utility",
    title: "Bomba de Fumaça",
    icon: "smoke",
    color: "#64748b",
    rolls: [{ label: "Resultado", total: 14, isCrit: false, isFumble: false }],
    costs: [],
    targets: [
      { tokenId: "tok_1", sceneId: "sc_1", characterId: "c2", label: "Guarda" }
    ],
    hitEvaluation: { status: "none", results: [] },
    savingThrowRequest: null,
    respondsTo: null,
    secondary: null,
    allyCostOps: [],
    appliedEffects: {}
  }
};

describe("Fase 10 UI — Chat paginado, ChatComposer, MESSAGE_RENDERERS e pop-ups da dock", () => {
  it("ChatPaginationBar permite navegar e ir direto a uma página pelo número sem textos explicativos", () => {
    const onGoToPage = vi.fn();
    const onFirstPage = vi.fn();
    const onPrevPage = vi.fn();
    const onNextPage = vi.fn();
    const onLatestPage = vi.fn();

    render(
      <ChatPaginationBar
        currentPage={41}
        totalPages={41}
        isLivePage={true}
        onGoToPage={onGoToPage}
        onFirstPage={onFirstPage}
        onPrevPage={onPrevPage}
        onNextPage={onNextPage}
        onLatestPage={onLatestPage}
      />
    );

    expect(screen.getByText("/ 41")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Próxima página" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Página atual" }).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Primeira página" }));
    expect(onFirstPage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Página anterior" }));
    expect(onPrevPage).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText("Página do chat");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.submit(input.closest("form"));
    expect(onGoToPage).toHaveBeenCalledWith(20);
  });

  it("ChatComposer (dock) respeita rollVisibility (SEG-10) e usa chatCommandParser", async () => {
    const onSendText = vi.fn(async () => {});
    const onExecuteRoll = vi.fn(async () => {});
    const onAfterTextSent = vi.fn();

    const { rerender } = render(
      <ChatComposer
        variant="dock"
        campaignId="camp_1"
        activeCharacter={{ id: "c1", name: "Rookie" }}
        rollVisibility="gm_only"
        onSendText={onSendText}
        onExecuteRoll={onExecuteRoll}
        onAfterTextSent={onAfterTextSent}
      />
    );

    const input = screen.getByPlaceholderText("Falar ou /r 1d20+4...");
    fireEvent.change(input, { target: { value: "Plano secreto" } });
    fireEvent.submit(input.closest("form"));

    await waitFor(() => expect(onSendText).toHaveBeenCalledTimes(1));
    expect(onSendText).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "Plano secreto",
        visibility: "gm_only"
      })
    );
    expect(onAfterTextSent).toHaveBeenCalledTimes(1);

    // Comando /r inválido notifica erro sem enviar
    fireEvent.change(input, { target: { value: "/r   " } });
    fireEvent.submit(input.closest("form"));
    expect(notifyMocks.notifyError).toHaveBeenCalledTimes(1);
    expect(onExecuteRoll).not.toHaveBeenCalled();

    // Comando /r válido executa rolagem mantendo rollVisibility="gm_only"
    rerender(
      <ChatComposer
        variant="dock"
        campaignId="camp_1"
        activeCharacter={{ id: "c1", name: "Rookie" }}
        rollVisibility="gm_only"
        onSendText={onSendText}
        onExecuteRoll={onExecuteRoll}
      />
    );
    fireEvent.change(input, { target: { value: "/r 2d6+1" } });
    fireEvent.submit(input.closest("form"));
    await waitFor(() => expect(onExecuteRoll).toHaveBeenCalledTimes(1));
    expect(onExecuteRoll).toHaveBeenCalledWith(
      expect.objectContaining({
        primaryFormula: "2d6+1",
        rollKind: "check",
        visibility: "gm_only"
      })
    );
  });

  it("ChatComposer (sidebar) envia character=null ao falar como jogador (A25)", async () => {
    const onSendText = vi.fn(async () => {});
    const char1 = { id: "c1", name: "Rookie", ownerId: "p1" };

    render(
      <ChatComposer
        variant="sidebar"
        campaignId="camp_1"
        activeCharacter={char1}
        characters={[char1]}
        canEditCharacter={() => true}
        rollVisibility="public"
        onSendText={onSendText}
        onExecuteRoll={() => {}}
      />
    );

    fireEvent.change(screen.getByLabelText("Falar como"), {
      target: { value: "player" }
    });
    const input = screen.getByPlaceholderText("Mensagem ou /r 1d20+4...");
    fireEvent.change(input, { target: { value: "Falando fora do personagem" } });
    fireEvent.submit(input.closest("form"));

    await waitFor(() => expect(onSendText).toHaveBeenCalledTimes(1));
    expect(onSendText).toHaveBeenCalledWith(
      expect.objectContaining({
        character: null,
        senderName: "Jogador Um",
        content: "Falando fora do personagem"
      })
    );
  });

  it("MESSAGE_RENDERERS cobre tipos v2 e EffectApplyMenu preserva 'utility' (FUN-26)", () => {
    expect(Object.keys(MESSAGE_RENDERERS)).toEqual(
      expect.arrayContaining(["text", "emote", "skill_ping", "roll"])
    );
    expect(resolveMessageRenderer({ type: "emote" })).toBe(MESSAGE_RENDERERS.emote);
    expect(resolveMessageRenderer({ type: "unknown" })).toBe(MESSAGE_RENDERERS.text);

    render(
      <ChatSidebarPanel
        pageMessages={[baseTextMsg, baseUtilityRollMsg]}
        liveMessages={[baseTextMsg, baseUtilityRollMsg]}
        currentPage={1}
        totalPages={1}
        isLivePage={true}
        campaignId="camp_1"
        characters={[]}
        allCharacters={[]}
        rollVisibility="public"
        onChangeRollVisibility={() => {}}
        onSendText={() => {}}
        onExecuteRoll={() => {}}
        onDeleteMessage={() => {}}
        isGM={true}
      />
    );

    fireEvent.click(screen.getByTitle("Aplicar Efeito"));
    const select = screen.getByLabelText("Tipo de efeito");
    expect(select.value).toBe("utility");
    expect(select.textContent).toContain("Utilidade / Condição");
  });

  it("ChatSidebarPanel exige confirmação antes de excluir mensagem (U6) e preserva scrollTop por página", () => {
    const onDeleteMessage = vi.fn();
    const { container, rerender } = render(
      <ChatSidebarPanel
        pageMessages={[baseTextMsg]}
        liveMessages={[baseTextMsg]}
        currentPage={1}
        totalPages={2}
        isLivePage={false}
        campaignId="camp_1"
        characters={[]}
        allCharacters={[]}
        rollVisibility="public"
        onChangeRollVisibility={() => {}}
        onSendText={() => {}}
        onExecuteRoll={() => {}}
        onDeleteMessage={onDeleteMessage}
        isGM={true}
      />
    );

    // Confirmação U6 ao excluir mensagem
    fireEvent.click(screen.getByRole("button", { name: "Excluir mensagem" }));
    expect(onDeleteMessage).not.toHaveBeenCalled();
    expect(screen.getByText("Excluir mensagem?")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));
    expect(onDeleteMessage).toHaveBeenCalledWith("m_txt_1");

    // Preservação de scrollTop por página
    const scrollable = container.querySelector(".cp-chat-scrollable");
    Object.defineProperty(scrollable, "scrollTop", {
      value: 140,
      writable: true,
      configurable: true
    });
    fireEvent.scroll(scrollable);

    rerender(
      <ChatSidebarPanel
        pageMessages={[baseUtilityRollMsg]}
        liveMessages={[baseUtilityRollMsg]}
        currentPage={2}
        totalPages={2}
        isLivePage={true}
        campaignId="camp_1"
        characters={[]}
        allCharacters={[]}
        rollVisibility="public"
        onChangeRollVisibility={() => {}}
        onSendText={() => {}}
        onExecuteRoll={() => {}}
        onDeleteMessage={onDeleteMessage}
        isGM={true}
      />
    );

    scrollable.scrollTop = 0;
    rerender(
      <ChatSidebarPanel
        pageMessages={[baseTextMsg]}
        liveMessages={[baseUtilityRollMsg]}
        currentPage={1}
        totalPages={2}
        isLivePage={false}
        campaignId="camp_1"
        characters={[]}
        allCharacters={[]}
        rollVisibility="public"
        onChangeRollVisibility={() => {}}
        onSendText={() => {}}
        onExecuteRoll={() => {}}
        onDeleteMessage={onDeleteMessage}
        isGM={true}
      />
    );
    expect(scrollable.scrollTop).toBe(140);
  });

  it("FUN-13: QuickActionsHotbar e EmotePickerMenu não fecham no mousedown do botão âncora (evitando reabertura no click)", () => {
    function DockHarness() {
      const [hotbarOpen, setHotbarOpen] = React.useState(true);
      const [emoteOpen, setEmoteOpen] = React.useState(true);
      const hotbarBtnRef = React.useRef(null);
      const emoteBtnRef = React.useRef(null);
      return (
        <div>
          <button
            ref={hotbarBtnRef}
            type="button"
            onClick={() => setHotbarOpen((prev) => !prev)}
          >
            Toggle Hotbar
          </button>
          {hotbarOpen && (
            <QuickActionsHotbar
              character={null}
              anchorRef={hotbarBtnRef}
              onClose={() => setHotbarOpen(false)}
            />
          )}

          <button
            ref={emoteBtnRef}
            type="button"
            onClick={() => setEmoteOpen((prev) => !prev)}
          >
            Toggle Emotes
          </button>
          {emoteOpen && (
            <EmotePickerMenu
              anchorRef={emoteBtnRef}
              onSelectEmote={() => {}}
              onClose={() => setEmoteOpen(false)}
            />
          )}
          <div data-testid="outside-area">Fora</div>
        </div>
      );
    }

    render(<DockHarness />);
    expect(screen.getByText("Nenhuma ficha ativa")).toBeTruthy();

    // Sequência real do browser: mousedown + click no botão da dock fecha e NÃO reabre
    const hotbarBtn = screen.getByRole("button", { name: "Toggle Hotbar" });
    fireEvent.mouseDown(hotbarBtn);
    fireEvent.click(hotbarBtn);
    expect(screen.queryByText("Nenhuma ficha ativa")).toBeNull();

    // Reabre com outro clique
    fireEvent.mouseDown(hotbarBtn);
    fireEvent.click(hotbarBtn);
    expect(screen.getByText("Nenhuma ficha ativa")).toBeTruthy();

    // O mesmo para EmotePickerMenu
    const emoteBtn = screen.getByRole("button", { name: "Toggle Emotes" });
    fireEvent.mouseDown(emoteBtn);
    fireEvent.click(emoteBtn);
    expect(screen.queryByTitle("Rir")).toBeNull();
  });

  it("SEG-6: ChatComposer aplica maxLength=4000 e restaura o texto se onSendText rejeitar", async () => {
    const onSendText = vi.fn().mockRejectedValue(new Error("A mensagem pode ter no máximo 4000 caracteres."));
    render(<ChatComposer variant="sidebar" onSendText={onSendText} />);

    const input = screen.getByPlaceholderText("Mensagem ou /r 1d20+4...");
    expect(input.getAttribute("maxLength")).toBe("4000");

    fireEvent.change(input, { target: { value: "Texto que falhou ao enviar" } });
    fireEvent.submit(input.closest("form"));

    await waitFor(() => {
      expect(notifyMocks.notifyError).toHaveBeenCalledTimes(1);
    });
    expect(input.value).toBe("Texto que falhou ao enviar");
  });
});
