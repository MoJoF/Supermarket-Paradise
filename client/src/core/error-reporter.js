// Централизованная обработка ошибок клиента (ERROR_HANDLING.md).
// Ошибки не глотаются: они всегда попадают в консоль и в список подписчиков.

const listeners = new Set();

/**
 * Сообщает об ошибке. Не бросает исключений сам.
 * @param {string} source  где произошла ошибка (например, 'update', 'render')
 * @param {unknown} error
 */
export function reportError(source, error) {
  console.error(`[${source}]`, error);
  for (const listener of listeners) {
    try {
      listener(source, error);
    } catch (listenerError) {
      // Ошибка в подписчике не должна скрывать исходную ошибку.
      console.error('[error-reporter] listener failed', listenerError);
    }
  }
}

/** @returns {() => void} функция отписки */
export function onError(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Подключает перехват необработанных ошибок окна. */
export function installGlobalErrorHandlers(target) {
  target.addEventListener('error', (event) => {
    reportError('window', event.error ?? event.message);
  });
  target.addEventListener('unhandledrejection', (event) => {
    reportError('promise', event.reason);
  });
}
