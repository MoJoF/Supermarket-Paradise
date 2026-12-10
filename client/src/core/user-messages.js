// Тексты ошибок для игрока (этап 17в, ERROR_HANDLING §2.4, §12).
// Игроку — только понятный текст: без исключений, адресов, путей и кодов (S17в-2а).
// Техническая причина пишется в консоль через reportError (сбор ошибок клиента не ведётся, S17в-3а).

export const USER_MESSAGES = Object.freeze({
  // Internal Error — неожиданная ошибка в коде игры (S17в-1а).
  internalNotice: 'Что-то пошло не так, игра продолжается',
  internalFatalTitle: 'Игра остановлена из-за ошибки',
  internalFatalHint: 'После перезагрузки загрузится последнее сохранение',
  reload: 'Перезагрузить',
  // Storage Error — сохранение магазина и настроек.
  saveQuota: 'Не удалось сохранить: не хватает места в браузере',
  saveBlocked: 'Не удалось сохранить: браузер не разрешает сохранять игру',
  settingsNotSaved: 'Настройки не сохранятся после перезагрузки',
  // Network Error.
  serverUnreachable: 'Не удалось подключиться к серверу. Проверьте интернет или попробуйте позже',
  serverBadSave: 'Сервер не принял магазин: сохранение повреждено',
});

/** Текст для игрока об ошибке записи в хранилище браузера (localStorage). */
export function storageFailureText(error) {
  return error?.name === 'QuotaExceededError' ? USER_MESSAGES.saveQuota : USER_MESSAGES.saveBlocked;
}
