// Service Worker: после первого посещения игра запускается без интернета (docs/PERFORMANCE_BUDGET §2).
//
// Стратегия (предварительная, не утверждена): ресурсы кэшируются при установке,
// дальше «сначала сеть, при ошибке — кэш». Так обновления кода доходят до игрока,
// а без сети работает кэшированная версия. Версия кэша меняется при изменении списка файлов.
// Локальные сохранения (IndexedDB) этот файл не затрагивает.

const CACHE_NAME = 'supermarket-paradise-v66';

const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './client/styles/main.css',
  './client/assets/fonts/PressStart2P-Regular.ttf',
  './client/assets/icons/icon-192.png',
  './client/assets/icons/icon-512.png',
  './client/assets/icons/icon-maskable-512.png',
  './client/assets/sprites/atlas.png',
  './client/assets/sprites/characters-male-walk.png',
  './client/assets/sprites/characters-female-walk.png',
  './client/assets/sprites/ui-box.png',
  './client/assets/sprites/extra.png',
  './client/src/main.js',
  './client/src/core/config.js',
  './client/src/core/error-reporter.js',
  './client/src/core/game-loop.js',
  './client/src/core/service-worker-register.js',
  './client/src/game/data/products.js',
  './client/src/game/game.js',
  './client/src/game/interaction/demo-targets.js',
  './client/src/game/economy/orders.js',
  './client/src/game/economy/day-cycle.js',
  './client/src/game/economy/discounts.js',
  './client/src/game/economy/ledger.js',
  './client/src/game/economy/pricing.js',
  './client/src/game/economy/progression.js',
  './client/src/game/economy/sales.js',
  './client/src/game/customers/customers.js',
  './client/src/game/customers/flow.js',
  './client/src/game/customers/pathfinding.js',
  './client/src/game/notifications.js',
  './client/src/game/npc/walker.js',
  './client/src/game/staff/roles.js',
  './client/src/game/staff/staff.js',
  './client/src/game/security/theft.js',
  './client/src/game/cleaning/dirt.js',
  './client/src/game/reputation/reputation.js',
  './client/src/game/building/build-mode.js',
  './client/src/game/building/expansion.js',
  './client/src/game/items/floor-items.js',
  './client/src/game/items/rack.js',
  './client/src/game/items/stock.js',
  './client/src/game/items/stock-summary.js',
  './client/src/game/interaction/interaction-controller.js',
  './client/src/game/interaction/targets.js',
  './client/src/game/player/player.js',
  './client/src/game/player/player-session.js',
  './client/src/game/commands.js',
  './client/src/net/command-bus.js',
  './client/src/net/net-client.js',
  './client/src/net/delta.js',
  './client/src/net/protocol.js',
  './client/src/ui/connection-indicator.js',
  './client/src/game/save/net-state.js',
  './client/src/ui/room-screen.js',
  './client/src/ui/room-browser.js',
  './client/src/ui/chat.js',
  './client/src/game/player/walk-animation.js',
  './client/src/game/world/camera.js',
  './client/src/game/world/collision.js',
  './client/src/game/world/equipment-catalog.js',
  './client/src/game/world/scenes.js',
  './client/src/game/world/tile-map.js',
  './client/src/game/world/world-objects.js',
  './client/src/input/gamepad.js',
  './client/src/input/input-manager.js',
  './client/src/input/keyboard.js',
  './client/src/input/touch-joystick.js',
  './client/src/input/wheel.js',
  './client/src/input/pointer.js',
  './client/src/rendering/assets.js',
  './client/src/rendering/canvas-scale.js',
  './client/src/rendering/canvas-view.js',
  './client/src/rendering/interaction-renderer.js',
  './client/src/rendering/ui-container.js',
  './client/src/rendering/hud.js',
  './client/src/rendering/alarm-flash.js',
  './client/src/settings/settings-store.js',
  './client/src/settings/graphics-presets.js',
  './client/src/settings/fps-monitor.js',
  './client/src/core/perf-probe.js',
  './client/src/ui/computer-screen.js',
  './client/src/ui/build-panel.js',
  './client/src/ui/build-bar.js',
  './client/src/ui/discount-panel.js',
  './client/src/ui/warehouse-panel.js',
  './client/src/ui/achievements-screen.js',
  './client/src/ui/main-menu.js',
  './client/src/game/save/save-format.js',
  './client/src/game/save/save-store.js',
  './client/src/game/achievements/achievements.js',
  './client/src/audio/audio-context.js',
  './client/src/audio/lofi-music.js',
  './client/src/audio/sound-cues.js',
  './client/src/audio/sound-effects.js',
  './client/src/ui/finance-panel.js',
  './client/src/ui/development-panel.js',
  './client/src/game/economy/statistics.js',
  './client/src/ui/menu-navigation.js',
  './client/src/ui/pause-menu.js',
  './client/src/ui/settings-screen.js',
  './client/src/ui/touch-layout-editor.js',
  './client/src/ui/staff-panel.js',
  './client/src/ui/html.js',
  './client/src/ui/order-panel.js',
  './client/src/ui/price-panel.js',
  './client/src/rendering/pixel-shapes.js',
  './client/src/rendering/scene-renderer.js',
  './client/src/rendering/decor.js',
  './client/src/rendering/sprite-catalog.js',
  './client/src/rendering/sprite-draw.js',
  './client/src/rendering/sprite-sheet-view.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Только свой origin. WebSocket и чужие запросы не трогаем.
  if (url.origin !== self.location.origin) return;

  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    // Навигация без сети и без точного совпадения: отдаём главную страницу.
    if (request.mode === 'navigate') {
      const index = await cache.match('./index.html');
      if (index) return index;
    }
    throw error;
  }
}
