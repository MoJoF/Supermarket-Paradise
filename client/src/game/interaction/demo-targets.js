// ДЕМОНСТРАЦИОННЫЕ цели для проверки системы взаимодействия (этап 4).
// Включаются только параметром ?debug=targets. Это не игровые механики: настоящие действия
// стеллажей, кассы и компьютера появятся на этапах 5+ и будут определены по docs.
// Время удержания и причина отказа здесь выдуманы только для проверки.

import { GAME_CONFIG } from '../../core/config.js';
import { objectRect } from '../world/equipment-catalog.js';

const DEMO_BEHAVIOR = {
  'shelf-small': { kind: 'action', holdSeconds: 0 },
  'shelf-wide': { kind: 'action', holdSeconds: 0 },
  checkout: { kind: 'action', holdSeconds: 2 }, // проверка удержания
  'computer-desk': { kind: 'action', holdSeconds: 0 },
  'warehouse-rack': { kind: 'action', holdSeconds: 0, available: false, unavailableReason: 'Демо: недоступно' },
};

/** @returns {object[]} */
export function createDemoTargets(scenes) {
  const ts = GAME_CONFIG.tileSize;
  const targets = [];
  for (const scene of scenes.values()) {
    for (const object of scene.objects) {
      const behavior = DEMO_BEHAVIOR[object.type];
      if (!behavior) continue;
      targets.push({
        id: object.id,
        sceneId: scene.id,
        rect: objectRect(object, ts),
        kind: behavior.kind,
        holdSeconds: behavior.holdSeconds,
        available: behavior.available ?? true,
        unavailableReason: behavior.unavailableReason ?? '',
      });
    }
  }
  return targets;
}
