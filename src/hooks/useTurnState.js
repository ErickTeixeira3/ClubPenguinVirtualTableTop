import { useCallback, useEffect, useMemo, useState } from "react";
import { useCampaign } from "../contexts/CampaignContext.jsx";
import { normalizeCombatState } from "../engines/turn/index.js";
import { notifyError } from "../services/notificationService.js";
import {
  advanceCampaignTurn,
  consumeCampaignTurnAction,
  consumeCampaignTurnMovement,
  regressCampaignTurn,
  startTurnCombat as startTurnCombatService,
  stopTurnCombat as stopTurnCombatService,
  subscribeTurnState
} from "../services/turnService.js";

const DEFAULT_TURN_STATE = Object.freeze(normalizeCombatState(null));

export function useTurnState() {
  const { campaignId, campaign, isRealGM } = useCampaign();
  const [state, setState] = useState({
    sessionKey: null,
    turnState: DEFAULT_TURN_STATE
  });

  const campaignReady = Boolean(campaign);
  const sessionKey = campaignId && campaignReady ? campaignId : null;

  useEffect(() => {
    if (!sessionKey) return undefined;
    return subscribeTurnState({
      campaignId: sessionKey,
      onData: (next) => {
        setState({
          sessionKey,
          turnState: next || DEFAULT_TURN_STATE
        });
      },
      onError: (err) => {
        notifyError(err, "Erro ao carregar estado do Modo de Turno.");
      }
    });
  }, [sessionKey]);

  const loaded = Boolean(sessionKey && state.sessionKey === sessionKey);
  const turnState = loaded ? state.turnState : DEFAULT_TURN_STATE;

  const startTurnCombat = useCallback(
    async ({ tokens = [], allCharacters = [], initialTurnOrder = null } = {}) => {
      if (!isRealGM || !campaignId) return null;
      try {
        return await startTurnCombatService({
          campaignId,
          tokens,
          allCharacters,
          initialTurnOrder
        });
      } catch (err) {
        notifyError(err, "Erro ao iniciar o Modo de Turnos.");
        return null;
      }
    },
    [isRealGM, campaignId]
  );

  const stopTurnCombat = useCallback(async () => {
    if (!isRealGM || !campaignId) return null;
    try {
      return await stopTurnCombatService(campaignId, turnState);
    } catch (err) {
      notifyError(err, "Erro ao encerrar o Modo de Turnos.");
      return null;
    }
  }, [isRealGM, campaignId, turnState]);

  const advanceTurn = useCallback(async () => {
    if (!isRealGM || !campaignId) return null;
    try {
      return await advanceCampaignTurn(campaignId, turnState);
    } catch (err) {
      notifyError(err, "Erro ao avançar turno.");
      return null;
    }
  }, [isRealGM, campaignId, turnState]);

  const regressTurn = useCallback(async () => {
    if (!isRealGM || !campaignId) return null;
    try {
      return await regressCampaignTurn(campaignId, turnState);
    } catch (err) {
      notifyError(err, "Erro ao voltar turno.");
      return null;
    }
  }, [isRealGM, campaignId, turnState]);

  const consumeMovement = useCallback(
    async (actorRef, distanceMeters) => {
      if (!turnState?.active || !isRealGM || !campaignId) return null;
      try {
        return await consumeCampaignTurnMovement(
          campaignId,
          turnState,
          actorRef,
          distanceMeters
        );
      } catch (err) {
        notifyError(err, "Erro ao descontar deslocamento no turno.");
        return null;
      }
    },
    [turnState, isRealGM, campaignId]
  );

  const consumeAction = useCallback(
    async (actorRef, actionKind) => {
      if (!turnState?.active || !isRealGM || !campaignId) return null;
      try {
        return await consumeCampaignTurnAction(
          campaignId,
          turnState,
          actorRef,
          actionKind
        );
      } catch (err) {
        notifyError(err, "Erro ao descontar ação no turno.");
        return null;
      }
    },
    [turnState, isRealGM, campaignId]
  );

  return useMemo(
    () => ({
      turnState,
      loaded,
      startTurnCombat,
      stopTurnCombat,
      advanceTurn,
      regressTurn,
      consumeMovement,
      consumeAction
    }),
    [
      turnState,
      loaded,
      startTurnCombat,
      stopTurnCombat,
      advanceTurn,
      regressTurn,
      consumeMovement,
      consumeAction
    ]
  );
}
