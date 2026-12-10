// Экран загрузки, запасной путь (этап 17б, решение пользователя S17б-4а). Обычный скрипт, не модуль:
// работает, даже если код игры не загрузился (нет сети при первом входе, битый файл).
// Показывает «Не удалось загрузить игру» и «Повторить», если:
//   - не загрузился скрипт (ошибка загрузки модуля main.js или его импортов);
//   - во время загрузки было необработанное исключение (ошибка в коде модуля);
//   - игра не запустилась за LOADING_TIMEOUT_MS.
// Браузер без нужных возможностей (этап 17г, S17г-2а) — сразу «Браузер не поддерживается…», без «Повторить»;
// main.js в таком браузере сам не запускается (window.spBrowserUnsupported).
// Прогресс и закрытие экрана — client/src/core/loading-screen.js.
(function () {
  /** Сколько ждать запуска игры. ВРЕМЕННО. */
  var LOADING_TIMEOUT_MS = 30000;
  /** Текст — ERROR_HANDLING §12а. */
  var UNSUPPORTED_TEXT = 'Браузер не поддерживается. Обновите Chrome, Firefox или Edge';

  /**
   * Есть ли то, без чего игра не работает. Минимум по этим возможностям — Chrome / Edge 98, Firefox 94,
   * Safari 15.4 (PROJECT_SPEC §3): модули, structuredClone, Array.prototype.at, Object.hasOwn,
   * приватные поля классов, ?? и ?. (проверка синтаксиса через new Function — старый браузер не разберёт).
   */
  function browserSupported() {
    try {
      if (!('noModule' in document.createElement('script'))) return false;
      if (typeof structuredClone !== 'function' || typeof Array.prototype.at !== 'function' || typeof Object.hasOwn !== 'function') return false;
      return new Function('class A { #a = 1; static has(o) { return #a in o; } } return A.has(new A()) && (({}).b?.c ?? true);')() === true;
    } catch (e) {
      return false;
    }
  }

  var unsupported = !browserSupported();

  function fail() {
    if (unsupported) return;
    var root = document.getElementById('loading-screen');
    if (!root || root.hidden) return;
    var error = document.getElementById('loading-error');
    if (error) error.hidden = false;
  }

  function showUnsupported() {
    var error = document.getElementById('loading-error');
    if (!error) return;
    var text = error.querySelector('p');
    var retry = error.querySelector('[data-loading="retry"]');
    if (text) text.textContent = UNSUPPORTED_TEXT;
    if (retry) retry.hidden = true;
    error.hidden = false;
  }

  window.spBrowserUnsupported = unsupported;
  if (unsupported) {
    // Экран загрузки стоит выше этого скрипта в разметке — элементы уже есть.
    showUnsupported();
    return;
  }

  window.spLoadingFail = fail;
  window.spLoadingTimer = setTimeout(fail, LOADING_TIMEOUT_MS);
  window.addEventListener('error', function (event) {
    var target = event.target;
    if ((target && target.tagName === 'SCRIPT') || event instanceof ErrorEvent) fail();
  }, true);
  document.addEventListener('click', function (event) {
    if (event.target && event.target.closest && event.target.closest('[data-loading="retry"]')) window.location.reload();
  });
})();
