import { Suspense, lazy } from "react";

const DamageRollModal = lazy(() => import("./DamageRollModal"));
const SavingThrowModal = lazy(() => import("./SavingThrowModal"));

/**
 * Modais de combate (Rolagem de Dano e Teste de Resistência) carregados sob demanda.
 * Sem fallback para activeCharacter e sem mutação de ref por prop.
 */
export default function CombatModals({
  damageModalMsg,
  setDamageModalMsg,
  activeSavingThrowReq,
  setActiveSavingThrowReq,
  onDismissSavingThrow = null,
  allCharacters = [],
  handleExecuteDamageRoll,
  handleExecuteSavingThrow
}) {
  const damageCharacterId = damageModalMsg?.sender?.characterId || null;
  const damageCharacter = damageCharacterId
    ? allCharacters.find((character) => character.id === damageCharacterId) || null
    : null;
  const defenderCharacterId = activeSavingThrowReq?.targetCharacterId || null;
  const defenderCharacter = defenderCharacterId
    ? allCharacters.find((character) => character.id === defenderCharacterId) || null
    : null;
  const isFreeTokenSavingThrow = Boolean(
    activeSavingThrowReq && !defenderCharacterId && activeSavingThrowReq.targetTokenId
  );
  const savingThrowResolutionError =
    activeSavingThrowReq && !defenderCharacter && !isFreeTokenSavingThrow
      ? "A ficha responsável por esta resistência não está disponível."
      : null;

  return (
    <>
      {damageModalMsg && (
        <Suspense fallback={null}>
          <DamageRollModal
            key={damageModalMsg.id || "damage-open"}
            open={true}
            onClose={() => setDamageModalMsg(null)}
            attackMessage={damageModalMsg}
            character={damageCharacter}
            allCharacters={allCharacters}
            characterResolutionError={
              !damageCharacter
                ? "A ficha que originou esta rolagem não está disponível."
                : null
            }
            onExecuteDamageRoll={handleExecuteDamageRoll}
          />
        </Suspense>
      )}

      {activeSavingThrowReq && (
        <Suspense fallback={null}>
          <SavingThrowModal
            key={activeSavingThrowReq.id || "save-open"}
            open={true}
            onClose={() => {
              if (activeSavingThrowReq.id) {
                onDismissSavingThrow?.(activeSavingThrowReq.id);
              }
              setActiveSavingThrowReq(null);
            }}
            savingThrowRequest={activeSavingThrowReq}
            defenderCharacter={defenderCharacter}
            characterResolutionError={savingThrowResolutionError}
            onExecuteSavingThrow={handleExecuteSavingThrow}
          />
        </Suspense>
      )}
    </>
  );
}
