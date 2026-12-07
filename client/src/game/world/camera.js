// Камера: следует за целью, не выходит за границы сцены,
// а сцену меньше экрана центрирует. Чистая функция.

function axisOffset(focus, view, scene) {
  if (scene <= view) return 0 - Math.floor((view - scene) / 2); // «0 -» чтобы не получить -0
  const wanted = focus - view / 2;
  return Math.round(Math.min(Math.max(wanted, 0), scene - view));
}

/**
 * @returns {{ x: number, y: number }} смещение левого верхнего угла экрана в координатах сцены.
 *   Целые числа, чтобы пиксели не «плавали».
 */
export function computeCamera(focusX, focusY, viewWidth, viewHeight, sceneWidth, sceneHeight) {
  return {
    x: axisOffset(focusX, viewWidth, sceneWidth),
    y: axisOffset(focusY, viewHeight, sceneHeight),
  };
}
