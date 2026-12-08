// Экран загрузки, запасной путь (этап 17б, решение пользователя S17б-4а). Обычный скрипт, не модуль:
// работает, даже если код игры не загрузился (нет сети при первом входе, битый файл).
// Показывает «Не удалось загрузить игру» и «Повторить», если:
//   - не загрузился скрипт (ошибка загрузки модуля main.js или его импортов);
//   - во время загрузки было необработанное исключение (ошибка в коде модуля);
//   - игра не запустилась за LOADING_TIMEOUT_MS.
// Прогресс и закрытие экрана — client/src/core/loading-screen.js.
(function () {
  /** Сколько ждать запуска игры. ВРЕМЕННО. */
  var LOADING_TIMEOUT_MS = 30000;

  function fail() {
    var root = document.getElementById('loading-screen');
    if (!root || root.hidden) return;
    var error = document.getElementById('loading-error');
    if (error) error.hidden = false;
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
