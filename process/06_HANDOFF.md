# Передача контекста в новую сессию

**Дата:** 2026-12-07. Читать вместе с `00_STATUS.md` (что работает), `04_WORK_LOG.md` (хронология), `02_BLOCKERS_AND_QUESTIONS.md` (открытые вопросы), `docs/CHANGELOG.md` (решения пользователя).

## 1. Как работать с пользователем

- Общение — на русском. Требования берутся из `docs/`; `docs/CLAUDE.md` обязателен:
  - не придумывать значения;
  - временные значения помечать «ВРЕМЕННО»;
  - при противоречии — спросить;
  - перед крупной работой — план и одобрение.
- **Каждый шаг записывается:**
  - в `process/`: `04_WORK_LOG` (новое сверху), `00_STATUS`, `02` — вопросы, `05_TEXTURES` — графика;
  - решения пользователя — в нужный документ `docs/` и в `docs/CHANGELOG.md` (новое сверху), с пометкой «решение пользователя 2026-12-07».
- **Коммитить только по просьбе.** Git есть; пользователь коммитит сам.
- Пользователь проверяет игру сам по ссылкам с GET-параметрами. В отчёте всегда давать ссылку для проверки и честно писать, что не проверено.
- Позиции пользователь задаёт в клетках `X` (столбец) и `Y` (ряд). Координаты игрока выводятся под названием сцены.
- Предложения пользователь обычно принимает словами «давай то, что ты порекомендовал». Значит, вариант с пометкой «(Рекомендую)» должен быть действительно лучшим.

## 2. Решения этой сессии (последние, все записаны в docs)

| Тема | Решение |
|---|---|
| Пустая коробка | +$8 — и игроку, и продавцу (было $5 в docs/06; противоречие закрыто) |
| Выбор полки | 1) Мышь: наведение выбирает, клик = E, удержание кнопки мыши = удержание E. Касание выбирает. 2) Крестовина по сетке: вверх/вниз — полка, влево/вправо — столбец. Колесо и стрелки — по кругу: сверху вниз, затем следующий столбец. 3) Первый выбор: полка с тем же товаром → свободная; пустая коробка → полки с товаром; при равенстве ближайшая, затем верхняя |
| Компьютер | кабинет, (4, 3), у верхней стены |
| Складской стеллаж | **4 ряда × 3 = 12 коробок** (было 3×3). В текстуре 4 полки; низы коробок на 13/24/35/46 px атласа |
| Подсказки | все — в UI-текстурах: надписи в `ui-button-wide` (3-slice), клавиши в `ui-button-small`. Счётчик коробки `N/32` — слева от иконки коробки над головой |
| Интервал переноса | 0,25 с (по 1; после 2 с удержания по 2) |
| Кнопка «забрать» | отдельная: **R / X (Xbox) / □ (PS) / экранная R** (в ряду с Q, левее; видна, только когда забрать можно). Работает, пока зажата. **E только выкладывает.** Режим `pending` и порог 0,3 с удалены |

Ранее в этот же день: Q только бросает; цель у стеллажа — слот с жёлтой рамкой; коробка 32; слот 16; E выкладывает сразу всё; мусорка по E; цены оборудования; расстановка зала. Подробности — в CHANGELOG.

## 3. Следующий шаг

Этапы 7–10 сделаны (см. 04_WORK_LOG). Репутация — `game/reputation/reputation.js` (`game.rep`; `game.reputation` — геттер), отладка `?rep=40`, SW v30. Баланс «нет товара» оставлен как есть. Этап 11а (режим строительства) сделан — `game/building/build-mode.js`, UI `ui/build-panel.js` и `ui/build-bar.js`, отладка `?debug=build`. Этап 11б (расширения) сделан — `game/building/expansion.js`, кнопка во вкладке «Строительство», отладка `?expand=N` / `?expandWarehouse=N`. Стартовый баланс $1500. Следующий — этап 12 (интерфейс): согласовать объём. Загрязнения — `game/cleaning/dirt.js` (пятна в `scene.dirt`), воры — `game/security/theft.js`.
Персонал — `game/staff/staff.js` (`StaffSystem`: hire/fire/changeRole/raiseSalary/paySalaries, задачи кассира, грузчика, продавца; переходы через двери `nextDoor`). Ходьба NPC — `game/npc/walker.js` (общая с покупателями). Охраннику этапа 10 — добавить задачу в `#chooseTask` и убрать guard из `ROLES_WITHOUT_TASKS` (`roles.js`). Вкладка компьютера — `ui/staff-panel.js`.
Покупатели — `game/customers/customers.js` (`CustomerSystem`: состояния outside → entering → shopping/to-shelf/browsing → to-checkout/queued/at-register → leaving → exiting → gone; `scan(game, checkoutId)`; очереди `queues`). Кассир-NPC этапа 9 должен вызывать тот же `scan`. Маршрут — `scene.customerRoutes` в `scenes.js`; места у кассы — `cashierSpot` / `customerSpot` в каталоге. Уведомления — `game.notifications.push(text, type)`.

## 4. Карта кода (важное для продолжения)

- `client/src/game/game.js` — `Game`:
  - `update(dt, intent)`; intent из `moveIntent()`: `interactPressed/Held`, `switchDir`, `nav {x,y}`, `pointId`, `pointClick`, `takePressed/Held`, `dropPressed/Held`;
  - `#objectTargets`: слоты `id#idx` с `grid` и `actions {put,take}`; места складского стеллажа `id@idx` с `grid`; мусорка;
  - `#onTakePressed`, `#updateTransfer` (сбор по `takeHeld`), `#rackInteraction`.
- `client/src/game/interaction/interaction-controller.js`:
  - `preferredTarget`, `cycleOrder`, `gridStep` (сетка полок);
  - `pointId` и `pointClick` выбирают и «нажимают» цель.
- `client/src/game/items/stock.js` — `BOX_CAPACITY = 32`, `TRANSFER_INTERVAL_SECONDS = 0.25`, `canStockSlot`, `canTakeSlot`, `stockToSlot`, `takeFromSlot`, `TransferTimer`.
- `client/src/game/items/rack.js` — `RACK_ROWS = 4`, `RACK_COLUMNS = 3`, `putBox`, `takeBoxFromCell`.
- `client/src/game/world/scenes.js` — карты ASCII и `INITIAL_OBJECTS`. Позиция у стены задаётся через `wallContact: true`.
- `client/src/input/`:
  - `input-manager.js` — `consumeTake`, `isTakeHeld`, `getTakeLabel`, `consumeNav`;
  - `gamepad.js` — `TAKE: 2`; `nav` вместо `switchDir`;
  - `pointer.js` — мышь и касание по холсту;
  - `keyboard.js` — `KeyR` добавлен в `GAME_KEYS`.
- `client/src/rendering/`:
  - `ui-container.js` — `drawUiPanel`, `drawUiLabel`, `drawUiKey` (TRIANGLE, SQUARE, CIRCLE);
  - `scene-renderer.js` — `renderScene` возвращает камеру; `pickShelfTargetAt(game, x, y, cam)`; `RACK_LAYOUT`, `SHELF_LAYOUTS`;
  - `interaction-renderer.js` — `drawInteraction(ctx, interaction, foot, cam, labelOrLabels, hints, {hintOffsetX, frameRect, headStack})`.
- `client/src/main.js` — подключение ввода; видимость экранных кнопок Q и R; отладочные параметры.
- `index.html`, `client/styles/main.css` — экранная кнопка `#take-button`.
- `service-worker.js` — кэш **v33**. При добавлении модуля — внести его в PRECACHE и поднять версию.

- Экономика: `game.ledger` (баланс, статьи), `game.market`, `game.discounts`, `game.progression`, `game.day` (`economy/day-cycle.js`), `game.applyMoney(category, cents)` — единственный способ менять деньги.
- `rendering/hud.js` — HUD, итоги, поражение; `ui/computer-screen.js` — экран компьютера (DOM поверх холста).

## 5. Отладочные ссылки (сервер: `npm start` → http://localhost:8080)

- `?debug=` — список через запятую:
  - `stock` — товар на полках;
  - `carry` — коробка хлеба 32;
  - `empty` — пустая коробка в руках;
  - `rack` — коробки на складском стеллаже;
  - `order` — заказ на тротуар;
  - `boxes` — пустые коробки;
  - `targets` — демо-цели;
  - `input` — устройство ввода;
  - `open` — рабочий день начат;
  - `thief` — входит вор; `staff` (+ `&staff=guard,cleaner`) — наняты сотрудники;
  - `dirt` — 4 пятна в зале; `mop` — швабра в руках; `expose` — `window.game`.
- `?time=21:58` — день начат, часы на этом времени.
- `?rep=40` — репутация до начала дня (план покупателей считается от неё).
- `?debug=build` — сразу режим строительства в зале; `&buy=shelf-small` — покупка; `&build=warehouse` — склад.
- `?start=` — точка появления игрока: `street`, `shop`, `shelves`, `shelf`, `checkout`, `warehouse`, `rack`, `computer`.
- `?pad=xbox|playstation` — подсказки с кнопками геймпада без геймпада.
- `?touch=1` — показать сенсорное управление на ПК. `?sprites=goods|equipment|characters` — контрольный лист текстур.
- Примеры:
  - `?debug=stock,empty&start=shelf&touch=1` — сбор кнопкой R;
  - `?debug=stock,carry&start=shelf` — выкладка;
  - `?debug=rack&start=rack` — склад.

## 6. Проверка и подводные камни

- Тесты: `npm test` (node:test). Сейчас 236 (покупатели — `customers.test.js`). Новые: `tests/unit/shelf-grid.test.js`; сбор кнопкой R — в `stock.test.js`.
- **Скриншоты** — headless Edge: `msedge --headless --disable-gpu --screenshot=<путь> --window-size=1280,720 --virtual-time-budget=4000 "<url>"`.
  - Сервер запускать `Start-Process node tools/dev-server.mjs`.
  - Останавливать через `Get-NetTCPConnection -LocalPort 8080 -State Listen | % { Stop-Process -Id $_.OwningProcess }`. Если на порту остался старый сервер, новый молча не стартует.
  - `taskkill` для всех `node.exe` пользователь запретил.
- Правки с `$` в bash-командах блокирует проверка безопасности. Многострочные замены делать python-скриптом (heredoc или файл в scratchpad).
- `Set-Content -Encoding utf8` в PowerShell 5.1 добавляет BOM. Не использовать или убирать BOM.
- В атласе вертикальная линия на x = 203 срезала левый контур спрайтов: при новых вырезках учитывать (см. `05_TEXTURES.md`).
- В `renderScene` параметр называется `ui` — не объявлять внутри переменную с тем же именем.

## 7. Замечено, но не исправлено

- Панель сообщения об отказе на скриншоте не проверялась (проверена логикой и тестами).
- Когда игрок стоит вплотную под стеллажом, счётчик коробки слева от иконки частично перекрывает верхнюю полку. Читается, но тесно.
