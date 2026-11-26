import { useCallback, useState } from "react";
import { notifyError } from "../services/notificationService.js";
import { compressSceneImageFile } from "../services/sceneService.js";

/**
 * Encapsula a compressão única de imagem de cena (prévia + envio)
 * sem que componentes de UI importem `infra/`.
 */
export function useSceneImageCompression() {
  const [compressing, setCompressing] = useState(false);

  const compressFile = useCallback(async (file) => {
    if (!file) return null;
    setCompressing(true);
    try {
      return await compressSceneImageFile(file);
    } catch (err) {
      notifyError(err, "Falha ao processar imagem.");
      throw err;
    } finally {
      setCompressing(false);
    }
  }, []);

  return { compressing, compressFile };
}
