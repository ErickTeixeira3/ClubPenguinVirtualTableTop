import ConfirmDialog from "../ui/ConfirmDialog.jsx";
import TokenModal from "./TokenModal.jsx";

/**
 * Modais do tabuleiro montados fora do container interativo do canvas (FUN-1)
 * para evitar vazamento de eventos de ponteiro para o tabuleiro.
 */
export default function BoardModals({
  tokenModalState,
  editingToken,
  editingTokenLinkedChar,
  secretsByTokenId,
  defaultLayer,
  members,
  isGM,
  canDeleteToken,
  onSaveTokenModal,
  onDeleteToken,
  onCloseTokenModal,
  confirmAction,
  onConfirmClearDrawings,
  onConfirmResetFog,
  onCancelConfirm
}) {
  return (
    <>
      {tokenModalState.open && (
        <TokenModal
          key={tokenModalState.editingTokenId || "new-token"}
          initialToken={editingToken}
          initialSecret={
            editingToken ? secretsByTokenId[editingToken.id] || null : null
          }
          linkedCharacter={editingTokenLinkedChar}
          defaultLayer={defaultLayer}
          members={members}
          isGM={isGM}
          canDelete={canDeleteToken(editingToken)}
          onSave={onSaveTokenModal}
          onDelete={
            editingToken && canDeleteToken(editingToken) ? onDeleteToken : null
          }
          onClose={onCloseTokenModal}
        />
      )}

      {/* U6 / U6a: confirmação exclusivamente para as 2 ações destrutivas de "tudo" do Mestre */}
      {confirmAction === "clearDrawings" && (
        <ConfirmDialog
          variant="cp"
          title="Apagar Todos os Desenhos"
          question="Apagar todos os desenhos desta cena?"
          confirmLabel="Apagar Tudo"
          cancelLabel="Cancelar"
          confirmVariant="orange"
          onConfirm={onConfirmClearDrawings}
          onCancel={onCancelConfirm}
        />
      )}

      {confirmAction === "resetFog" && (
        <ConfirmDialog
          variant="cp"
          title="Recobrir Mapa"
          question="Recobrir o mapa inteiro com a névoa de guerra?"
          confirmLabel="Cobrir Tudo"
          cancelLabel="Cancelar"
          confirmVariant="orange"
          onConfirm={onConfirmResetFog}
          onCancel={onCancelConfirm}
        />
      )}
    </>
  );
}
