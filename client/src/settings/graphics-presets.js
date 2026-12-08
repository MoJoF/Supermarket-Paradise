// Пресеты графики (docs/10 §2; этап 15в, решения пользователя 2026-12-08).
//
// «Низкие» / «Средние» / «Высокие» задают тени, декор, визуальные эффекты и ограничение FPS.
// Пресет не хранится отдельно: он определяется по этим четырём значениям. Любое ручное изменение,
// после которого значения не совпадают ни с одним пресетом, — «Своя».
// ВРЕМЕННО: состав пресетов и пороги автоподбора предложены Claude и одобрены пользователем 2026-12-08.

export const GRAPHICS_PRESETS = Object.freeze(['low', 'medium', 'high']);

export const PRESET_TEXT = Object.freeze({ low: 'Низкие', medium: 'Средние', high: 'Высокие', custom: 'Своя' });

/** Значения пресетов. ВРЕМЕННО. */
export const PRESET_VALUES = Object.freeze({
  low: Object.freeze({ shadows: false, decor: false, effects: false, fpsLimit: 30 }),
  medium: Object.freeze({ shadows: true, decor: false, effects: true, fpsLimit: 60 }),
  high: Object.freeze({ shadows: true, decor: true, effects: true, fpsLimit: 60 }),
});

/** Параметры, которые меняет пресет. */
export const PRESET_KEYS = Object.freeze(['shadows', 'decor', 'effects', 'fpsLimit']);

/** Записывает значения пресета в графические настройки. */
export function applyPreset(graphics, preset) {
  const values = PRESET_VALUES[preset];
  if (!values) throw new Error(`Unknown graphics preset "${preset}"`);
  Object.assign(graphics, values);
  return graphics;
}

/** Пресет, которому соответствуют настройки, или 'custom'. */
export function matchPreset(graphics) {
  return GRAPHICS_PRESETS.find((preset) => PRESET_KEYS.every((key) => graphics[key] === PRESET_VALUES[preset][key])) ?? 'custom';
}

/** Пороги автоподбора: не больше 4 ядер или 4 ГБ памяти — слабое устройство. ВРЕМЕННО. */
export const WEAK_CORES = 4;
export const WEAK_MEMORY_GB = 4;

/**
 * Автоподбор при первом запуске (docs/10 §1–2): сенсорный экран или слабое устройство — «Низкие»,
 * иначе — «Высокие». Неизвестные значения (браузер их не сообщает) слабым устройство не делают.
 * @param {{ coarse?: boolean, cores?: number, memoryGb?: number }} device
 * @returns {'low' | 'high'}
 */
export function detectPreset({ coarse = false, cores, memoryGb } = {}) {
  if (coarse) return 'low';
  if (Number.isFinite(cores) && cores <= WEAK_CORES) return 'low';
  if (Number.isFinite(memoryGb) && memoryGb <= WEAK_MEMORY_GB) return 'low';
  return 'high';
}

/** Сведения об устройстве из браузера для detectPreset. */
export function browserDevice(win) {
  return {
    coarse: Boolean(win.matchMedia?.('(pointer: coarse)').matches),
    cores: win.navigator?.hardwareConcurrency,
    memoryGb: win.navigator?.deviceMemory,
  };
}
