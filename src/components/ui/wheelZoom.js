export const WHEEL_IGNORE_SELECTOR =
  "[data-wheel-ignore='true'], .vtt-tool-flyout, textarea";

/**
 * Indica se um evento `wheel` teve origem dentro de uma área interativa/rolável
 * que não deve disparar zoom de câmera (modais, flyouts, toolbars, painéis com scroll, textareas).
 * Normaliza nós de texto (`Text`) para `parentElement`, pois nós de texto não implementam `.closest()`.
 */
export function shouldIgnoreWheelEvent(event) {
  const rawTarget = event?.target;
  const element =
    rawTarget && typeof rawTarget.closest === "function"
      ? rawTarget
      : rawTarget?.parentElement || null;
  if (!element || typeof element.closest !== "function") return false;
  return Boolean(element.closest(WHEEL_IGNORE_SELECTOR));
}

/**
 * Retorna verdadeiro apenas quando o evento `wheel` possui deslocamento vertical (`deltaY !== 0`)
 * e não ocorreu dentro de um elemento ignorado. Evita que rolagem horizontal de trackpad
 * (`deltaY === 0`) ou scroll em painéis/modais dispare zoom indesejado.
 */
export function shouldHandleWheelZoom(event) {
  if (!event || !event.deltaY) return false;
  return !shouldIgnoreWheelEvent(event);
}
