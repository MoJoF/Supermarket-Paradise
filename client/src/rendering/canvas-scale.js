// Расчёт масштаба холста. Чистая функция, не зависит от DOM.
// Целочисленный масштаб сохраняет равномерные пиксели (Pixel Art, ADR-005).
//
// Масштаб считается в ФИЗИЧЕСКИХ пикселях экрана (CSS-пиксели × devicePixelRatio).
// На ноутбуке с масштабированием Windows 125% окно 1534×690 CSS px — это 1918×862 физических px:
// в CSS-пикселях целый масштаб был бы 1 (игра в треть экрана), в физических — 2.

/**
 * @param {number} windowWidth  ширина окна, CSS px
 * @param {number} windowHeight  высота окна, CSS px
 * @param {number} baseWidth  внутренняя ширина (640)
 * @param {number} baseHeight  внутренняя высота (360)
 * @param {number} [pixelRatio=1]  window.devicePixelRatio
 * @returns {{ scale: number, cssWidth: number, cssHeight: number }}
 *   scale — физических пикселей экрана на один пиксель мира; cssWidth/cssHeight — размер холста в CSS px.
 */
export function computeCanvasScale(windowWidth, windowHeight, baseWidth, baseHeight, pixelRatio = 1) {
  const ratio = pixelRatio > 0 ? pixelRatio : 1;
  const fit = Math.min((windowWidth * ratio) / baseWidth, (windowHeight * ratio) / baseHeight);

  // Окно меньше внутреннего разрешения: целочисленный масштаб невозможен,
  // допускаем дробное уменьшение с сохранением пропорций.
  const scale = fit >= 1 ? Math.floor(fit) : Math.max(fit, 0);

  return {
    scale,
    cssWidth: (baseWidth * scale) / ratio,
    cssHeight: (baseHeight * scale) / ratio,
  };
}
