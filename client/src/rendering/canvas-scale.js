// Расчёт масштаба холста. Чистая функция, не зависит от DOM.
// Целочисленный масштаб сохраняет равномерные пиксели (Pixel Art, ADR-005).

/**
 * @param {number} windowWidth
 * @param {number} windowHeight
 * @param {number} baseWidth  внутренняя ширина (640)
 * @param {number} baseHeight  внутренняя высота (360)
 * @returns {{ scale: number, cssWidth: number, cssHeight: number }}
 */
export function computeCanvasScale(windowWidth, windowHeight, baseWidth, baseHeight) {
  const fit = Math.min(windowWidth / baseWidth, windowHeight / baseHeight);

  // Окно меньше внутреннего разрешения: целочисленный масштаб невозможен,
  // допускаем дробное уменьшение с сохранением пропорций.
  const scale = fit >= 1 ? Math.floor(fit) : Math.max(fit, 0);

  return {
    scale,
    cssWidth: Math.round(baseWidth * scale),
    cssHeight: Math.round(baseHeight * scale),
  };
}
