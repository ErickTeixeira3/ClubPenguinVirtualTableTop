// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { uid: "p1", email: "p1@example.com", displayName: "Pinguim Um" },
  campaignId: "camp1",
  campaign: { id: "camp1", name: "Mesa Polar", gmId: "gm1", activeSceneId: "sc1" },
  isRealGM: false,
  isGM: false,
  viewAsPlayer: false,
  myMember: { uid: "p1", displayName: "Pinguim Um", activeCharacterId: null },
  members: [{ uid: "p1", displayName: "Pinguim Um" }],
  membersByUid: { p1: { uid: "p1", displayName: "Pinguim Um" } },
  targetedTokens: [],
  hasSheetOpen: vi.fn(() => false),
  notifyError: vi.fn(),
  standaloneApi: null,
  savingThrowsApi: null,
  turnApi: null,
  chatActions: null,
  executeRoll: vi.fn(async () => ({ id: "msg_1" })),
  sendSkillPing: vi.fn(async () => true),
  consumeAction: vi.fn(async () => {}),
  journalHookCalls: 0,
  chatRollsHookCalls: 0,
  scenesHookCalls: 0,
  fogHookCalls: 0
}));

vi.mock("../../../src/infra/firebase.js", () => ({
  db: {},
  rtdb: {},
  auth: { currentUser: null }
}));

vi.mock("../../../src/infra/mediaStorage.js", () => ({
  uploadMediaFile: vi.fn(),
  deleteMediaFile: vi.fn(),
  getMediaDownloadUrl: vi.fn()
}));

vi.mock("../../../src/contexts/AuthContext.js", () => ({
  useAuth: () => ({ user: state.user })
}));

vi.mock("../../../src/contexts/CampaignContext.js", () => ({
  useCampaign: () => ({
    campaignId: state.campaignId,
    campaign: state.campaign,
    isRealGM: state.isRealGM,
    isGM: state.isGM,
    viewAsPlayer: state.viewAsPlayer
  })
}));

vi.mock("../../../src/contexts/MembersContext.js", () => ({
  useMembers: () => ({
    members: state.members,
    membersByUid: state.membersByUid,
    myMember: state.myMember,
    memberAvatarsByUid: {}
  })
}));

vi.mock("../../../src/contexts/PresenceContext.js", () => ({
  usePresence: () => ({
    hasSheetOpen: state.hasSheetOpen,
    onlineByUid: {},
    isUserOnline: () => true
  })
}));

vi.mock("../../../src/hooks/useNotifications.js", () => ({
  useNotifications: () => ({ notifyError: state.notifyError }),
  notifyError: state.notifyError
}));

vi.mock("../../../src/services/notificationService.js", async () => {
  const actual = await vi.importActual("../../../src/services/notificationService.js");
  return {
    ...actual,
    notifyError: state.notifyError
  };
});

vi.mock("../../../src/hooks/useStandaloneCharacter.js", () => ({
  useStandaloneCharacter: () => state.standaloneApi
}));

vi.mock("../../../src/hooks/useCharacterSavingThrows.js", () => ({
  useCharacterSavingThrows: () => state.savingThrowsApi
}));

vi.mock("../../../src/hooks/useStandaloneChatActions.js", () => ({
  useStandaloneChatActions: () => state.chatActions
}));

vi.mock("../../../src/hooks/useCompendium.js", () => ({
  useCompendium: () => ({ entries: [] })
}));

vi.mock("../../../src/hooks/useTurnState.js", () => ({
  useTurnState: () => state.turnApi
}));

vi.mock("../../../src/hooks/useSceneTokens.js", () => ({
  useSceneTokens: () => ({
    tokens: [],
    publicTokens: [],
    loaded: true,
    isTokenInHiddenBucket: () => false
  })
}));

vi.mock("../../../src/hooks/useTokenSecrets.js", () => ({
  useTokenSecrets: () => ({})
}));

vi.mock("../../../src/hooks/useCrossWindowSync.js", () => ({
  useCrossWindowSync: () => ({
    broadcastTargets: vi.fn(),
    broadcastAoeDemarcate: vi.fn()
  })
}));

vi.mock("../../../src/hooks/usePendingSagaRecovery.js", () => ({
  usePendingSagaRecovery: vi.fn()
}));

// Hooks pesados proibidos na janela destacada (PERF-03)
vi.mock("../../../src/hooks/useJournalNotes.js", () => ({
  useJournalNotes: () => {
    state.journalHookCalls += 1;
    return {};
  }
}));
vi.mock("../../../src/hooks/useChatRolls.js", () => ({
  useChatRolls: () => {
    state.chatRollsHookCalls += 1;
    return {};
  }
}));
vi.mock("../../../src/hooks/useScenes.js", () => ({
  useScenes: () => {
    state.scenesHookCalls += 1;
    return {};
  }
}));
vi.mock("../../../src/hooks/useFog.js", () => ({
  useFog: () => {
    state.fogHookCalls += 1;
    return {};
  }
}));

vi.mock("../../../src/components/sheets/CharacterSheetModal.jsx", () => ({
  default: ({ character, onExecuteRoll }) => (
    <div data-testid="standalone-sheet-modal">
      <span>{character?.name}</span>
      <button type="button" onClick={() => onExecuteRoll?.({ title: "Ataque" })}>
        Rolar da Ficha
      </button>
    </div>
  )
}));

vi.mock("../../../src/components/combat/CombatModals.jsx", () => ({
  default: () => <div data-testid="combat-modals" />
}));

vi.mock("../../../src/components/combat/SavingThrowModal.jsx", () => ({
  default: ({ savingThrowRequest }) => (
    <div data-testid="saving-throw-modal">{savingThrowRequest?.label || "Save"}</div>
  )
}));

vi.mock("../../../src/components/chat/ChatComposer.jsx", () => ({
  default: () => <div data-testid="chat-composer" />
}));
vi.mock("../../../src/components/chat/ChatSidebarPanel.jsx", () => ({
  default: () => <div data-testid="chat-sidebar-panel" />
}));
vi.mock("../../../src/components/sheets/CharactersSidebarList.jsx", () => ({
  default: () => <div data-testid="characters-sidebar-list" />
}));
vi.mock("../../../src/components/layout/EmotePickerMenu.jsx", () => ({
  default: () => <div data-testid="emote-picker" />
}));
vi.mock("../../../src/components/layout/QuickActionsHotbar.jsx", () => ({
  default: () => <div data-testid="quick-actions-hotbar" />
}));

const { usePendingSagaRecovery } = await import("../../../src/hooks/usePendingSagaRecovery.js");
const { default: StandaloneSheetApp } = await import("../../../src/app/StandaloneSheetApp.jsx");
const { default: TurnPolicyProvider } = await import("../../../src/contexts/TurnPolicyProvider.jsx");
const { default: TargetSelectionProvider } = await import("../../../src/contexts/TargetSelectionProvider.jsx");
const { default: CombatActionsProvider } = await import("../../../src/contexts/CombatActionsProvider.jsx");
const { useCombatActions } = await import("../../../src/contexts/CombatActionsContext.js");
const { default: SavingThrowCoordinator } = await import("../../../src/components/combat/SavingThrowCoordinator.jsx");
const { default: TopBar } = await import("../../../src/components/layout/TopBar.jsx");
const { default: TurnTracker } = await import("../../../src/components/layout/TurnTracker.jsx");
const { default: Dock } = await import("../../../src/components/layout/Dock.jsx");
const { default: Sidebar } = await import("../../../src/components/layout/Sidebar.jsx");
const { default: SidebarJournalList } = await import("../../../src/components/layout/SidebarJournalList.jsx");
const { default: AppShell } = await import("../../../src/components/layout/AppShell.jsx");

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { uid: "p1", email: "p1@example.com", displayName: "Pinguim Um" };
  state.campaignId = "camp1";
  state.campaign = { id: "camp1", name: "Mesa Polar", gmId: "gm1", activeSceneId: "sc1" };
  state.isRealGM = false;
  state.isGM = false;
  state.viewAsPlayer = false;
  state.myMember = { uid: "p1", displayName: "Pinguim Um", activeCharacterId: null };
  state.journalHookCalls = 0;
  state.chatRollsHookCalls = 0;
  state.scenesHookCalls = 0;
  state.fogHookCalls = 0;
  state.hasSheetOpen.mockReturnValue(false);

  const char42 = {
    id: "char_42",
    name: "Agente 42",
    ownerId: "p1",
    visibleTo: ["ALL"],
    editableBy: ["p1"]
  };
  state.standaloneApi = {
    character: char42,
    allCharacters: [char42],
    loaded: true,
    canEdit: true,
    updateCharacter: vi.fn(async () => {}),
    renameCharacter: vi.fn(async () => {}),
    updateCharacterResource: vi.fn(async () => {}),
    addCharacterEntry: vi.fn(async () => {}),
    updateCharacterEntry: vi.fn(async () => {}),
    removeCharacterEntry: vi.fn(async () => {}),
    reorderCharacterEntries: vi.fn(async () => {}),
    setCharacterHotbarSlot: vi.fn(async () => {}),
    shareCharacter: vi.fn(async () => {}),
    transferCharacter: vi.fn(async () => {}),
    consumeCharacterItem: vi.fn(async () => {}),
    pullCompendiumEntry: vi.fn(async () => {}),
    uploadCharacterImage: vi.fn(async () => {})
  };
  state.savingThrowsApi = {
    requestMessages: [
      {
        id: "msg_save_1",
        roll: {
          savingThrowRequest: {
            id: "save_1",
            targetCharacterId: "char_42",
            label: "Reflexos CD 15"
          }
        }
      }
    ],
    answeredSaveIds: new Set()
  };
  state.turnApi = {
    turnState: { active: false, round: 1, activeTurnIndex: 0, turnOrder: [] },
    loaded: true,
    consumeMovement: vi.fn(async () => {}),
    consumeAction: vi.fn(async () => {})
  };
  state.chatActions = {
    executeRoll: state.executeRoll,
    sendSkillPing: state.sendSkillPing
  };
});

afterEach(cleanup);

describe("Fase 11 UI — StandaloneSheetApp (PERF-03 / FUN-25)", () => {
  it("monta apenas ficha + SavingThrowModal (nunca DamageRollModal nem hooks globais do tabuleiro)", async () => {
    render(<StandaloneSheetApp sheetId="char_42" />);

    expect(screen.getByTestId("standalone-sheet-modal")).toBeTruthy();
    expect(screen.getByText("Agente 42")).toBeTruthy();
    expect(await screen.findByTestId("saving-throw-modal")).toBeTruthy();
    expect(screen.getByText("Reflexos CD 15")).toBeTruthy();
    expect(screen.queryByTestId("combat-modals")).toBeNull();

    expect(state.journalHookCalls).toBe(0);
    expect(state.chatRollsHookCalls).toBe(0);
    expect(state.scenesHookCalls).toBe(0);
    expect(state.fogHookCalls).toBe(0);
    expect(usePendingSagaRecovery).toHaveBeenCalledWith(
      expect.objectContaining({
        characterIdFilter: "char_42",
        activeSceneId: "sc1"
      })
    );
  });

  it("exibe estado de não encontrada quando a ficha é inacessível após carregar", () => {
    state.standaloneApi.character = null;
    state.standaloneApi.loaded = true;
    render(<StandaloneSheetApp sheetId="char_404" />);
    expect(screen.getByText("FICHA NÃO ENCONTRADA")).toBeTruthy();
  });
});

describe("Fase 11 UI — CombatActionsProvider (FUN-04) e TurnPolicy injetável", () => {
  function ActiveCharProbe() {
    const { activeCharacter, handleExecuteSheetRoll, handlePingSkill } = useCombatActions();
    return (
      <div>
        <span data-testid="active-char-name">{activeCharacter?.name || "NONE"}</span>
        <button type="button" onClick={() => handleExecuteSheetRoll({ title: "Teste" })}>
          Executar Rolagem
        </button>
        <button type="button" onClick={() => handlePingSkill({ skill: { name: "Furtividade" } })}>
          Enviar Ping
        </button>
      </div>
    );
  }

  it("FUN-04: nunca faz fallback por nome de token nem escolhe characters[0] para o Mestre", () => {
    state.user = { uid: "gm1", email: "gm@example.com", displayName: "Mestre" };
    state.isGM = true;
    state.isRealGM = true;
    state.myMember = { uid: "gm1", activeCharacterId: null };

    const npc = { id: "npc1", name: "Dragão", ownerId: "other" };
    render(
      <TurnPolicyProvider isRealGM={true} isGM={true}>
        <TargetSelectionProvider>
          <CombatActionsProvider
            characters={[npc]}
            allCharacters={[npc]}
            selectedTokenOnBoard={{ id: "tok_orphan", name: "Dragão", ownerId: "gm1" }}
            canEditCharacter={() => true}
            executeRoll={state.executeRoll}
            sendSkillPing={state.sendSkillPing}
          >
            <ActiveCharProbe />
          </CombatActionsProvider>
        </TargetSelectionProvider>
      </TurnPolicyProvider>
    );

    expect(screen.getByTestId("active-char-name").textContent).toBe("NONE");
  });

  it("aceita política falsa injetada em TurnPolicyProvider para bloquear rolagem na UI e propaga erros com notifyError", async () => {
    const onBlocked = vi.fn();
    const fakePolicy = {
      isActive: true,
      turnState: { active: true },
      combatState: { active: true },
      activeCombatant: null,
      canMove: () => ({ allowed: true }),
      canActorMove: () => ({ allowed: true }),
      canAct: () => ({ allowed: false, reason: "Bloqueado pelo fake" }),
      canActorAct: () => ({ allowed: false, reason: "Bloqueado pelo fake" }),
      isActorTurn: () => false,
      findCombatant: () => null,
      shouldConsumeAction: () => false,
      consumeMovement: vi.fn(),
      consumeAction: vi.fn()
    };

    const char1 = { id: "c1", name: "Pinguim", ownerId: "p1" };
    const failPing = vi.fn(async () => {
      throw new Error("falha no chat");
    });

    render(
      <TurnPolicyProvider policy={fakePolicy}>
        <TargetSelectionProvider>
          <CombatActionsProvider
            characters={[char1]}
            allCharacters={[char1]}
            canEditCharacter={() => true}
            executeRoll={state.executeRoll}
            sendSkillPing={failPing}
            onActionBlocked={onBlocked}
          >
            <ActiveCharProbe />
          </CombatActionsProvider>
        </TargetSelectionProvider>
      </TurnPolicyProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Executar Rolagem" }));
    expect(onBlocked).toHaveBeenCalledWith("Bloqueado pelo fake");
    expect(state.executeRoll).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Enviar Ping" }));
    await waitFor(() => {
      expect(state.notifyError).toHaveBeenCalledTimes(1);
    });
  });

  it("CMB-6: CombatActionsProvider bloqueia consumível com qty <= 0 e repassa consumableItem na saga quando disponível", async () => {
    const charInv = {
      id: "c_inv",
      name: "Pinguim",
      ownerId: "p1",
      inventory: {
        it_zero: { id: "it_zero", name: "Vazio", qty: 0, consumeOnUse: true },
        it_ok: { id: "it_ok", name: "Poção", qty: 2, consumeOnUse: true }
      }
    };

    function ConsumableProbe() {
      const { handleExecuteSheetRoll } = useCombatActions();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              handleExecuteSheetRoll({
                title: "Item: Vazio",
                primaryFormula: "1d4",
                consumableItem: { itemId: "it_zero", consumeOnUse: true, qty: 0 }
              })
            }
          >
            Usar Vazio
          </button>
          <button
            type="button"
            onClick={() =>
              handleExecuteSheetRoll({
                title: "Item: Poção",
                primaryFormula: "2d4",
                consumableItem: { itemId: "it_ok", consumeOnUse: true, qty: 2 }
              })
            }
          >
            Usar Poção
          </button>
        </div>
      );
    }

    render(
      <TurnPolicyProvider>
        <TargetSelectionProvider>
          <CombatActionsProvider
            characters={[charInv]}
            allCharacters={[charInv]}
            canEditCharacter={() => true}
            executeRoll={state.executeRoll}
            sendSkillPing={state.sendSkillPing}
          >
            <ConsumableProbe />
          </CombatActionsProvider>
        </TargetSelectionProvider>
      </TurnPolicyProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Usar Vazio" }));
    expect(state.executeRoll).not.toHaveBeenCalled();
    expect(state.notifyError).toHaveBeenCalledWith(
      "O item não possui unidades disponíveis para consumo."
    );

    fireEvent.click(screen.getByRole("button", { name: "Usar Poção" }));
    await waitFor(() => expect(state.executeRoll).toHaveBeenCalledTimes(1));
    expect(state.executeRoll).toHaveBeenCalledWith(
      expect.objectContaining({
        consumableItem: { itemId: "it_ok", consumeOnUse: true, qty: 2 }
      })
    );
  });

  it("SavingThrowCoordinator renderiza CombatModals quando showDamageModal=true", () => {
    render(
      <TurnPolicyProvider>
        <TargetSelectionProvider>
          <CombatActionsProvider
            characters={[]}
            allCharacters={[]}
            canEditCharacter={() => true}
            executeRoll={state.executeRoll}
            sendSkillPing={state.sendSkillPing}
          >
            <SavingThrowCoordinator showDamageModal={true} messages={[]} />
          </CombatActionsProvider>
        </TargetSelectionProvider>
      </TurnPolicyProvider>
    );
    expect(screen.getByTestId("combat-modals")).toBeTruthy();
  });
});

describe("Fase 11 UI — Casca modular (AppShell, TopBar, TurnTracker, Dock, Sidebar, SidebarJournalList)", () => {
  it("TopBar e TurnTracker exibem ações de Mestre e callbacks corretamente", () => {
    const onToggleView = vi.fn();
    const onStartTurn = vi.fn();
    const onAdvance = vi.fn();
    const onRegress = vi.fn();
    const onStop = vi.fn();
    const onLogout = vi.fn();

    render(
      <AppShell
        topBar={
          <TopBar
            campaignName="Ilha Gelada"
            isGM={true}
            isRealGM={true}
            viewAsPlayer={false}
            onToggleViewAsPlayer={onToggleView}
            onlineMembers={[{ uid: "gm1", displayName: "Mestre", photoURL: null }]}
            currentDisplayName="Mestre"
            onOpenProfileModal={vi.fn()}
            turnActive={false}
            onStartTurnCombat={onStartTurn}
            onOpenGmModal={vi.fn()}
            onLogout={onLogout}
          />
        }
        turnTracker={
          <TurnTracker
            turnState={{
              active: true,
              round: 2,
              activeTurnIndex: 0,
              turnOrder: [{ combatantId: "a", name: "Agente A", movementBudgetMeters: 9, movementUsedMeters: 3 }]
            }}
            isGM={true}
            onRegressTurn={onRegress}
            onAdvanceTurn={onAdvance}
            onStopTurnCombat={onStop}
          />
        }
        actionBlockNotice="Aguarde seu turno"
      />
    );

    expect(screen.getByText("Ilha Gelada")).toBeTruthy();
    expect(screen.getByText("R2")).toBeTruthy();
    expect(screen.getByText("Agente A")).toBeTruthy();
    expect(screen.getByText("6,0m")).toBeTruthy();
    expect(screen.getByText(/Aguarde seu turno/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Visão: Mestre" }));
    fireEvent.click(screen.getByTitle("Iniciar Modo de Turnos"));
    fireEvent.click(screen.getByTitle("Turno Anterior"));
    fireEvent.click(screen.getByTitle("Próximo Turno"));
    fireEvent.click(screen.getByTitle("Encerrar Turnos"));
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));

    expect(onToggleView).toHaveBeenCalledTimes(1);
    expect(onStartTurn).toHaveBeenCalledTimes(1);
    expect(onRegress).toHaveBeenCalledTimes(1);
    expect(onAdvance).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("Dock, Sidebar e SidebarJournalList alternam módulos/abas e abrem diários/compêndio", () => {
    const onSelectModule = vi.fn();
    const onSelectTab = vi.fn();
    const onOpenJournal = vi.fn();
    const onOpenCompendium = vi.fn();

    const { rerender } = render(
      <>
        <Dock
          campaignId="camp1"
          activeDockModule="board"
          onSelectDockModule={onSelectModule}
          scenesModalOpen={false}
          onOpenCampaignMap={vi.fn()}
          snowballAimActive={false}
          onToggleSnowballAim={vi.fn()}
          openCharacterId={null}
          compendiumModalOpen={false}
          onOpenCompendium={onOpenCompendium}
          gmModalOpen={false}
          onOpenGmModal={vi.fn()}
          activeCharacter={null}
          rollVisibility="public"
          isGM={true}
          onSendText={vi.fn()}
          onExecuteRoll={vi.fn()}
          onUpdateCharacter={vi.fn()}
          onSetHotbarSlot={vi.fn()}
          onOpenSheet={vi.fn()}
          onOpenMyCharacter={vi.fn()}
          onSelectEmote={vi.fn()}
        />
        <Sidebar
          sidebarOpen={true}
          onToggleSidebar={vi.fn()}
          activeSidebarTab="journal"
          onSelectSidebarTab={onSelectTab}
          charactersCount={2}
          notesCount={1}
          chatProps={{}}
          charactersProps={{}}
          journalProps={{
            accessibleNotes: [{ id: "n1", title: "Dossiê Secreto", noteType: "note", aliases: ["EPF"] }],
            onOpenJournalWorkspace: onOpenJournal,
            onOpenCompendium
          }}
        />
      </>
    );

    expect(screen.getByText("Dossiê Secreto")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Abrir Diários & Teia/ }));
    expect(onOpenJournal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Livro do Mestre" }));
    expect(onOpenCompendium).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTitle("Diários e Teias"));
    expect(onSelectModule).toHaveBeenCalledWith("journal");
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(onSelectTab).toHaveBeenCalledWith("chat");

    rerender(
      <SidebarJournalList
        accessibleNotes={[]}
        onOpenJournalWorkspace={onOpenJournal}
        onOpenCompendium={onOpenCompendium}
      />
    );
    expect(screen.getByText("Abrir Diários & Teia (0)")).toBeTruthy();
  });
});
