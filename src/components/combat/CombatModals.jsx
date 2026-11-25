import DamageRollModal from "./DamageRollModal";
import SavingThrowModal from "./SavingThrowModal";

/**
 * Modais de combate (Rolagem de Dano e Teste de Resistência).
 * Sem fallback para activeCharacter e sem mutação de ref por prop (Fase 9).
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
  const damageCharacterId =
    damageModalMsg?.sender?.characterId || damageModalMsg?.characterId || null;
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
      <DamageRollModal
        key={damageModalMsg?.id || "damage-closed"}
        open={Boolean(damageModalMsg)}
        onClose={() => setDamageModalMsg(null)}
        attackMessage={damageModalMsg}
        character={damageCharacter}
        allCharacters={allCharacters}
        characterResolutionError={
          damageModalMsg && !damageCharacter
            ? "A ficha que originou esta rolagem não está disponível."
            : null
        }
        onExecuteDamageRoll={handleExecuteDamageRoll}
      />

      <SavingThrowModal
        key={activeSavingThrowReq?.id || "save-closed"}
        open={Boolean(activeSavingThrowReq)}
        onClose={() => {
          if (activeSavingThrowReq?.id) {
            onDismissSavingThrow?.(activeSavingThrowReq.id);
          }
          setActiveSavingThrowReq(null);
        }}
        savingThrowRequest={activeSavingThrowReq}
        defenderCharacter={defenderCharacter}
        characterResolutionError={savingThrowResolutionError}
        onExecuteSavingThrow={handleExecuteSavingThrow}
      />
    </>
  );
}
