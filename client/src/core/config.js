// Единое место для утверждённых технических констант (ADR-002..004, 007, 044).
// Не дублировать эти значения в других модулях.

export const GAME_CONFIG = Object.freeze({
  /** Внутреннее разрешение мира, px (ADR-002). */
  width: 640,
  height: 360,
  /** Размер тайла, px (ADR-003). */
  tileSize: 32,
  /** Размер персонажа, px (ADR-004). */
  characterWidth: 32,
  characterHeight: 48,
  /** Шаг симуляции, Гц. Совпадает с серверным fixed timestep (ADR-007). */
  simulationHz: 20,
  /**
   * Максимум шагов симуляции за один кадр (ограниченный catch-up, ADR-007).
   * НЕ УТВЕРЖДЕНО: значение временное, пока нет профилирования.
   */
  maxCatchUpSteps: 5,
});

/**
 * ВРЕМЕННЫЕ значения игрока. В docs они НЕ ОПРЕДЕЛЕНЫ (см. process/02_BLOCKERS_AND_QUESTIONS.md).
 * Нужны, чтобы проверить мир и коллизии; будут уточнены пользователем.
 */
export const PLAYER_CONFIG = Object.freeze({
  /** Скорость, px/с (3 тайла в секунду). Постоянная, бега нет. */
  speed: 96,
  /** Физическая область ног, px. Спрайт 32×48 выше неё (ASSET_PIPELINE §6.4). */
  footprintWidth: 24,
  footprintHeight: 16,
});

/**
 * Путь в px, за который сменяется один кадр ходьбы (12 px при скорости 96 px/с даёт 8 кадров/с).
 * НЕ УТВЕРЖДЕНО: FPS анимаций в docs не заданы (ASSET_PIPELINE §12).
 */
export const WALK_STEP_LENGTH = 12;

/** Допустимые лимиты FPS (ADR-044). null = без ограничения. */
export const FPS_LIMITS = Object.freeze([30, 60, 120, null]);

/** Целевая частота кадров по умолчанию (ADR-044). */
export const DEFAULT_FPS_LIMIT = 60;
