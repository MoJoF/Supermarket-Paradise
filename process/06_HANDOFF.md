# Передача контекста в новую сессию

**Дата:** 2026-12-08, после этапа 14г (до этого — 2026-12-07, после 11б). Читать вместе с `00_STATUS.md` (что работает), `04_WORK_LOG.md` (хронология), `02_BLOCKERS_AND_QUESTIONS.md` (вопросы и ответы), `docs/CHANGELOG.md` (решения пользователя).

## 1. Как работать с пользователем

- Общение — на русском. Требования берутся из `docs/`; `docs/CLAUDE.md` обязателен:
  - не придумывать значения; временные помечать «ВРЕМЕННО» (в коде и в docs);
  - при противоречии или пробеле в docs — спросить (несколько вариантов, рекомендуемый первым с «(Рекомендую)»);
  - перед новым этапом — вопросы по тому, что не задано в docs, затем работа.
- **Каждый шаг записывается:**
  - `process/` (пользователь называет её «папка progress» — новую папку не создавать): `04_WORK_LOG` (новое сверху), `00_STATUS`, `02` — вопросы этапа и ответы (раздел `S<этап>`), `03` — планы этапов, `05_TEXTURES` — графика, этот файл;
  - решения пользователя — в нужный документ `docs/` и в `docs/CHANGELOG.md` (новое сверху), с пометкой «решение пользователя 2026-12-07».
- **Коммитить только по просьбе.** Обычно пользователь коммитит сам.
- Отчёт: что сделано, что ВРЕМЕННО, что не проверено (честно), ссылки для проверки с GET-параметрами («нажмите Ctrl+F5»).
- Позиции пользователь задаёт в клетках `X` (столбец) и `Y` (ряд); координаты игрока выводятся под названием сцены.
- «Давай дальше» — следующий этап: сначала вопросы, потом реализация.

## 2. Где остановились

Этапы 1–11 готовы. Последние решения (все в docs и CHANGELOG):

| Тема | Решение |
|---|---|
| 10в репутация | штрафы раз в игровой час, сильнейшая причина: нет товара −5, очередь −4, грязь −3, цены −3; «мягкие» пороги; восстановление в конце дня без штрафов +2 (<50) / +1; баланс «нет товара» — оставить как есть |
| 11а строительство | вкладка компьютера «Строительство», курсор по сетке, покупка / перенос (с товаром) / продажа пустого за 75%, Undo/Redo с полным возвратом; поворот — когда будут текстуры |
| 11б расширения | зал и склад — вниз, +2 ряда, $2000 фиксированно, без предела, аренда +$40 |
| Баланс | старт **$1500** (было $15000) |
| `?pad=` | подсказки с кнопками геймпада без геймпада |

**Сделаны 12а (пауза и настройки) и 12б (скидки во вкладке компьютера; планшеты отменены). 12в (обзорная карта) отменён пользователем 2026-12-07. После 12б — правки пользователя (S12-доп в `02`): свой выпадающий список для геймпада, должности без слота, «Есть» в заказе, пауза не поверх меню, отступы таблиц, список товара над стеллажом. 12г (вкладки «Склад», «Финансы и статистика», «Развитие») сделан. Достижения (12д) сделаны — список утверждён (docs/12 §11а). Этап 12 закрыт. Этап 13 (сохранения, docs/11 §16а) сделан. Следующий шаг — этап 14 «Мультиплеер» (сначала стек сервера ADR-006 и вопросы).** Исходное описание этапа 12 — (`docs/DEVELOPMENT_PLAN.md` §14: HUD, обзорная карта, пауза, компьютер, планшеты, меню развития, персонал, уведомления, чат, достижения, настройки). Пункты большие — сначала спросить у пользователя объём, порядок и деление на части (как 11а/11б). Часть уже есть: HUD, уведомления, компьютер с вкладками «Рабочий день», «Персонал», «Заказ», «Цены», «Строительство». Отложенное «до этапа 12»: переназначение кнопок геймпада и экран настроек, вкладка «Склад» со списком коробок, иконки кнопок вместо текста.

## 2а. Этап 14 (2026-12-08)

Стек — Node.js + ws (ADR-006), хранение — JSON-файлы, игрок — никнейм + токен (S14 в `02`). Части 14а–14г готовы; этап 14 закрыт.

## 2б. Этап 15 (2026-12-08)

Ответы S15 в `02`: 15а звуки (сделано, пользователь: «Звуки норм») → 15б недостающая графика (сделано: `sprites/extra.png`, координаты `EXTRA_SPRITES`, генератор `tools/draw-extra-sprites.mjs`, PNG — `tools/png.mjs`; иконка в панели — опция `icon` у `drawUiPanel`) → 15в пресеты (сделано: `settings/graphics-presets.js` — пресеты, `matchPreset`, автоподбор `detectPreset`; `rendering/decor.js` — места декора; тени и декор — `ui.shadows` / `ui.decor` в `renderScene`) → 15г согласованность. Перед каждой частью — план и одобрение.

## 2в. Этап 16 — где остановились (2026-12-08)

Части 16а–16д сделаны, отчёты — `process/16A_PERF_REPORT.md`, `16B_NET_REPORT.md`, `16V_DEVICES_REPORT.md`, `16G_BALANCE_REPORT.md`, `16D_EDGE_REPORT.md`. Последний коммит пользователя — 231ced2 «Оптимизация и тестирование.»; после него не закоммичено: 16д (тесты крайних случаев, хаос-бот, проверка «Итоги дня» в `save-format.js`, SW v67) и записи в docs / process. Коммитить — только по просьбе пользователя.

**Ответы S16д-4…8 внесены 2026-12-08 (4а 5а 6а 7а 8а, `04_WORK_LOG`); этап 16 закрыт.** Были вопросы S16д-4…8 (`process/16D_EDGE_REPORT.md`, раздел «Вопросы пользователю»; `02`). Расхождения кода с docs/14, игру не ломают:
1. S16д-4 — коробка в руках в конце дня остаётся в руках; docs/14 §8.3 — на пол под игроком. а) по docs (Рекомендую); б) оставить, поправить docs.
2. S16д-5 — на стеллаж в переносе другой игрок может выкладывать и забирать; docs/14 §4.5 — недоступно. а) по docs, причина «Стеллаж переносят» (Рекомендую); б) оставить. Тест уже написан с пометкой `todo: 'S16д-5'` (`tests/unit/edge-multiplayer.test.js`) — при «а» снять пометку.
3. S16д-6 — вора задерживает первый по порядку обработки; docs/14 §4.4 — ближайший. а) по docs (Рекомендую); б) оставить.
4. S16д-7 — уборщик моет пятно под предметом, предмет не переносит; docs/14 §9.4 — переносит. а) оставить, поправить docs (Рекомендую); б) по docs.
5. S16д-8 — достижения откатываются вместе с резервной копией; docs/11, docs/12 — сохраняются. а) хранить отдельно от магазина, удалять вместе с ним (Рекомендую); б) оставить.

## 2г. Этап 17 (2026-12-08)

**Новогоднее обновление (вне этапа 17, сделано):** зимний lofi и приглушение (`LofiMusic.setMuffled`), снег над улицей (`rendering/snow.js`, только с «Эффектами»), меню категорий в «Заказе» (`orderCategories()` из `CATEGORIES`; новые товары — в `products.js` с категорией, новая категория появится в меню сама). Решения НГ — в `02`. Пользователь собирается загрузить новые текстуры и добавлять товары.

Ответы S17 и S17а — в `02`. Части: 17а (сделана) → 17б экран загрузки и стартовая страница (сделана) → 17в сообщения об ошибках (сделана 2026-12-10) → 17г браузеры и финальное тестирование (сделана 2026-12-10, отчёт `process/17G_FINAL_REPORT.md`) → **17д Docker и выкладка на VPS — следующая**. После 17г: S17г-5а — подтверждение выхода сделано (`pause-menu.js` `showExitConfirm`), S17г-6б — лимиты отложены. **17д: клиент (front-end) — на Cloudflare Pages пользователя (minoyo-games.pages.dev/supermarket/, кладёт пользователь из `npm run build:pages`), сервер (back-end) — на Kamatera 79.108.166.4 в Docker + Caddy, https://market.aurora-friend.store — работает с 2026-12-10; мультиплеер на живом сервере проверен пользователем. Этап 17 закрыт.** Команды на сервере выполняет пользователь (SSH по паролю, ключа нет) — давать ему команды из DEPLOYMENT_GUIDE §0; проверять снаружи `node tools/check/wss.mjs`. Обновить сервер: `sh /opt/supermarket-paradise/deploy/update.sh` (после push в main). **Коммиты и push на GitHub (origin MoJoF/Supermarket-Paradise, ветка main) делает Claude сам** (решение 2026-12-10). Перед каждой — план в `03` и одобрение.
- Сборка: `tools/build.mjs` — только файлы PRECACHE; версия по содержимому; новый модуль без записи в PRECACHE — сборка остановится. `client/src/core/build-info.js` (`BUILD.release`, `BUILD.version`) — версия в правом нижнем углу главного меню (17б).
- Экран загрузки (17б): разметка в `index.html`; `core/loading-boot.js` — обычный скрипт (ошибка загрузки кода, 30 с), `core/loading-screen.js` — прогресс, `loading.finish()` после `mainMenu.show()` в `start()`. В 17в — общие тексты ошибок (ERROR_HANDLING); «Не удалось загрузить игру» уже есть.
- Ошибки (17в): тексты для игрока — только из `core/user-messages.js` (ERROR_HANDLING §12а); неожиданные ошибки считает `core/error-watch.js` (подписчик `onError` в `main.js`), окно остановки — `core/fatal-error-screen.js`; после него `fatalStopped` — не сохранять и не запускать цикл.
- Браузеры (17г): `npm run check:browsers [edge] [chrome] [firefox]` — одна проверка сборки и игры в каждом браузере; Firefox (162, установлен пользователем) — через WebDriver BiDi, `tools/check/bidi.mjs` (без новых пакетов). Минимальные версии — Chrome/Edge 98, Firefox 94, Safari 15.4; старый браузер ловит `loading-boot.js` (`browserSupported()`, «Браузер не поддерживается…»), `main.js` тогда не стартует (`window.spBrowserUnsupported`).
- Проверки в браузере (`check:pwa`, `check:devices`, `check:browsers`) запускать по одной и не вместе с `npm test`: под полной загрузкой процессора бывают сбои по времени (17г-6 в отчёте).
- Аренда — $100 (`BASE_RENT_CENTS`, решение 2026-12-08). Место швабры — (7, 4) кабинета (пользователь 2026-12-10).
- 17д: у пользователя уже есть VPS с доступом по SSH, купленный домен и DNS-запись (2026-12-10). Адрес, имя домена и ОС сервера — спросить в начале 17д.
- `tools/check/cdp.mjs` `close()` асинхронный (`Browser.close`): без него headless Edge оставался в памяти на порту отладки и ломал следующий прогон. Если проверки ведут себя странно — посмотреть `msedge.exe` с профилем `sp-devices-*`.
- SW: `RELEASE` (в исходниках false, в dist true). Обновление — `service-worker-register.js` (`onUpdateReady`, `applyUpdate`), кнопка «Обновить» в главном меню.
- В сборке `params` в `main.js` — только `pad` и `server`.
- Файлы в рабочей копии — CRLF (core.autocrlf=true), а Git Bash показывает их без \r: правки многострочного текста node-скриптом — нормализовать \r\n → \n и вернуть обратно. Python в системе нет.

**Было после 16:** этап 17 (сначала вопросы) → Docker и Kamatera (в конце 17). Стеллаж в переносе — `game.movingObjectIds()`; задержание вора — `#resolveDetains` после шагов всех игроков; отдельная запись достижений — `SAVE_KEYS.achievements` в `save-store.js`. В папке не было `node_modules` — `npm ci` перед `npm test`.

**Ещё ждут пользователя:** чек-листы на своих устройствах — 16б (сеть, `16B_NET_REPORT.md`) и 16в (телефон и геймпад, `16V_DEVICES_REPORT.md`; от п. 7 и 8 зависят кэш картинки полки и крупные кнопки).

**Осторожно с git stash:** у пользователя есть своя запись `stash@{0}` (WIP on f9eef5b) — не трогать. Временно откатывать файлы — только копией файла, не `git stash`.

**Серверы для проверок:** `npm start` (8080) и игровой сервер `node server/index.mjs` (8081). Останавливать только по порту (`Get-NetTCPConnection -LocalPort <порт> -State Listen | % { Stop-Process -Id $_.OwningProcess }`), не все node.exe.

## 3. Карта кода

- **Мультиплеер (14а).** `game/player/player-session.js` — состояние игрока. В `Game` поля игрока (`player`, `carrying`, `cashier`, `computerOpen`, `build`, `menuOpen`, `transfer`, `interaction`) — геттеры **текущей сессии** (`#active`: во время шага игрока — он, иначе `focusId`). Код, которому нужен другой игрок, — через `game.asSession(id, fn)` или `game.sessionList`. Первая сессия — Host (её сохраняет `serializeGame`).
- `game/commands.js` — все действия интерфейса (`executeCommand(game, sessionId, { commandId, action, payload })`); UI вызывает `sendCommand` из `net/command-bus.js`, а не методы `game`. Новое действие интерфейса — сюда.
- `game/save/net-state.js` — состояние для сети. `net/net-client.js` — клиент (предсказание, интерполяция, уведомления; 14б — переподключение, ping, состояние по номерам, повтор команд, `suspend` / `resume`). `net/delta.js` — изменения состояния; `net/protocol.js` — версия протокола (поднять при изменении сообщений) и сроки. `ui/connection-indicator.js` — ping у часов и надписи соединения. `ui/room-screen.js` — «Мультиплеер» в паузе (14в — настройки комнаты, «Исключить»). 14в: `ui/chat.js` — чат (DOM, только `textContent`), `ui/room-browser.js` — «Найти комнату»; облачко — `wrapBubble` в `scene-renderer.js`; правила текста и лимиты — `cleanText` и константы в `net/protocol.js`, настройки — `cleanSettings` в `server/room.mjs`, список — `listRooms` в `server/index.mjs`. Сервер: `server/index.mjs` (соединения, комнаты по коду, шаг 20 Гц), `server/room.mjs`, `server/protocol.mjs`. 14г: `server/shop-store.mjs` — снимки магазинов на диске (`server/data/`, в .gitignore; тесты — `dataDir` во временной папке, без `dataDir` сервер снимков не пишет); выбор источника и восстановление — `openRoom` в `index.mjs`; места прежних игроков и пауза — `room.mjs`; игроки узнаются по хешу токена (`hashToken`). Остановка сервера пользователя по Ctrl+C пишет снимки; `Stop-Process` — как падение (снимок не свежий, до 30 с).

- `client/src/game/game.js` — `Game`: `update(dt, intent)`; intent из `moveIntent()` (`interactPressed/Held`, `takePressed/Held`, `dropPressed/Held`, `switchDir`, `nav`, `pointId`, `pointClick`, `undoPressed`, `redoPressed`, `buildTile`). Деньги меняются только `applyMoney(category, cents)` (статьи — `economy/ledger.js`). Поля: `ledger`, `market`, `discounts`, `progression`, `day`, `rep` (+ геттер `reputation`), `staff`, `customers`, `notifications`, `build`, `expansions`, `expansionsBy`, `computerOpen`, `cashier`, `carrying`.
- `game/world/` — `scenes.js` (ASCII-карты, `INITIAL_OBJECTS`, `KEEP_CLEAR`, `CUSTOMER_ROUTES`, `EXPANSION_TEMPLATES`), `tile-map.js`, `world-objects.js` (`canPlace`, `placeObject`, `moveObject`, `removeObject`, `restoreObject`), `equipment-catalog.js`.
- `game/building/` — `build-mode.js` (режим строительства), `expansion.js` (`buyExpansion`, `expandedMap`).
- `game/customers/` — `customers.js` (`CustomerSystem`, `replanArea`), `flow.js` (`dailyPlanParts`), `pathfinding.js`. `game/npc/walker.js` — ходьба NPC.
- `game/staff/staff.js` — сотрудники (`releaseCheckout`). `game/security/theft.js` — воры. `game/cleaning/dirt.js` — пятна и швабра. `game/reputation/reputation.js` — репутация.
- `game/items/` — `stock.js` (полки, коробка 32), `rack.js` (склад 4×3), `floor-items.js` (`STARTING_BALANCE_CENTS`, предметы на полу), `stock-summary.js` (наличие товара для «Заказа»). `Game.inspectedShelf` — стеллаж рядом с пустыми руками (список товара рисует `drawShelfList` в `scene-renderer.js`, фон — `drawUiBox` из `ui-container.js`).
- `client/src/input/` — `input-manager.js` (подписи по устройству: `getLabels()`, `forcedPadKind` для `?pad=`), `gamepad.js` (A=0 взаимодействие, B=1, X=2, LB=4, RB=5; меню — `MENU_BUTTONS`), `keyboard.js`, `pointer.js`, `touch-joystick.js`.
- `client/src/rendering/` — `scene-renderer.js` (`renderScene`, `drawBuildOverlay`), `hud.js`, `interaction-renderer.js`, `ui-container.js`.
- `client/src/ui/` — DOM поверх холста: `computer-screen.js` и панели `staff-panel`, `order-panel`, `price-panel`, `discount-panel`, `build-panel`, `warehouse-panel`, `finance-panel`, `development-panel`; статистика — `game/economy/statistics.js` (`game.stats`); `build-bar.js` — панель режима строительства. `menu-navigation.js` — выбор пунктов и свой выпадающий список (`openMenuPicker` / `closeMenuPicker`): B сначала закрывает список. Перенос текста в таблицах — класс `.cell-wrap`.
- `client/src/main.js` — сборка, ввод, отладочные параметры. Любой параметр адреса, кроме `pad`, `server`, `debug=expose`, `debug=coords` (подпись сцены и клетки игрока) и `debug=perf` (счётчики производительности, этап 16а), — отладка: без главного меню и автосохранения. Загрузка и новый магазин — `replaceGame` (состояние переносится в общий объект `game`).
- `client/src/game/save/` — `save-format.js` (снимок, проверка, восстановление), `save-store.js` (localStorage, копии). `ui/main-menu.js` — главное меню.
- `client/src/audio/` — `audio-context.js` (`AudioHub`: один AudioContext, разблокировка, скрытая вкладка), `lofi-music.js` (музыка), `sound-effects.js` (рецепты эффектов и интерфейса `SOUND_RECIPES`, каналы sfx / ui), `sound-cues.js` (`captureSoundState` + `soundCues`: звуки из разницы состояния кадров; вызывается в `playSoundCues` в `main.js`). Новый звук — рецепт + правило в `soundCues` (или прямой `sfx.play`). Перемещение по меню — `onMenuMove` в `menu-navigation.js`, щелчок — общий обработчик click в `main.js`.
- `client/src/settings/` — `settings-store.js` (настройки устройства, localStorage), `fps-monitor.js`. `ui/pause-menu.js`, `ui/settings-screen.js`, `ui/touch-layout-editor.js`, `ui/menu-navigation.js` — меню паузы (этап 12а). Уведомления и FPS рисуются в `main.js` на `#overlay-canvas`, не в `renderScene`.
- `tools/perf/` — замеры этапа 16а: `stress.mjs` (нагрузочные сценарии, работают и в Node, и в браузере через `import('/tools/perf/stress.mjs')`), `bench-sim.mjs` (шаг симуляции, `long N` — N дней подряд). Отчёт — `process/16A_PERF_REPORT.md`. Сеть (16б): `bench-net.mjs` (боты — настоящий `NetClient`; сервер отдельным процессом `net-server.mjs`; `one --players 8 --scenario max --delay 200 --loss 0.05`), `net-proxy.mjs` (задержка и потери, `dropAll()` — обрыв). Отчёт — `process/16B_NET_REPORT.md`. Протокол — версия 5; полное состояние раз в 30 с (S16б-4).
- `tools/balance/` — 16г: `npm run balance` (автоигра 30 дней, стратегии cautious / greedy / growth / idle / no-clean, `--days`, `--runs`), сводка — `process/16g_balance/summary.md` (повтор после решений S16г-4а/5а — `process/16g_balance_2/`, `--out`). Отчёт — `process/16G_BALANCE_REPORT.md`. Предел шагов на день — `MAX_DAY_STEPS`: зависший день отмечается `stuck`.
- `tools/check/chaos.mjs` — 16д: `npm run check:chaos [--seeds 100 --days 5 --from 1]`, итог — `process/16d_chaos/chaos.json` (проблема — с последними 30 действиями). Крайние случаи — `tests/unit/edge-cases.test.js`, `edge-multiplayer.test.js`; старые сохранения — `tests/fixtures/saves/` (`make-save.mjs`). Отчёт — `process/16D_EDGE_REPORT.md`.
- `tools/check/` — 16в: `npm run check:devices [screens] [pad] [perf]` (headless Edge: три экрана с сенсором, подменённый геймпад, FPS ×4; нужны `npm start` и `npm run server`). Отчёт — `process/16V_DEVICES_REPORT.md`.
- `service-worker.js` — кэш **v72** (в разработке; в сборке — хеш). Новый модуль — в PRECACHE и поднять версию (тест `pwa` проверяет).

## 4. Отладочные ссылки (`npm start` → http://localhost:8080)

- `?debug=` через запятую: `stock`, `carry`, `empty`, `rack`, `order`, `boxes`, `targets`, `input`, `open`, `thief`, `staff` (+ `&staff=guard,cleaner`), `dirt`, `mop`, `customers`, `build` (+ `&buy=shelf-small`, `&build=warehouse`), `expose` (`window.game`).
- `?start=street|shop|shelves|shelf|checkout|warehouse|rack|computer` — где появится игрок.
- `?time=21:58` — день начат, часы на этом времени. `?rep=40` — репутация. `?debug=customers&customers=N` — день начат, на тротуаре N покупателей.
- `?expand=N` / `?expandWarehouse=N` — зал / склад расширены N раз (без списания денег).
- `?pad=xbox|playstation` — подсказки геймпада. `?debug=pad` — что браузер отдаёт о геймпадах (защищённый контекст, оси, кнопки). `?touch=1` — сенсорное управление на ПК. `?sprites=goods|equipment|characters` — лист текстур.

## 5. Проверка и подводные камни

- Тесты: `npm test` — **510/510**. Кэш SW — v74. Мультиплеер в Edge: свой сервер на другом порту (`node server/index.mjs --port 8091`) и `?debug=expose&server=ws://127.0.0.1:8091` — так не мешает серверу пользователя на 8081; бот-Host — Node-скрипт с ws (hello с `v: PROTOCOL_VERSION`). Edge удобно водить по CDP (`--remote-debugging-port`, `Input.dispatchKeyEvent` / `Input.insertText` для Enter и чата). Текст в python-скриптах правок: `\u…` внутри строк превращается в настоящие символы — регулярные выражения с ними писать node-скриптом. В тестах строительства баланс поднят до $15000 (старт $1500 мал для серии покупок).
- Скриншоты со сценарием: `node tools/cdp-take.mjs "<url>" <папка> wait:1500 "js:game.player.placeAtTile('hall',4,4)" down:ArrowUp up:ArrowUp shot:имя` (для `js:` нужен `debug=expose`). Простой снимок: `msedge --headless --disable-gpu --screenshot=<путь> --window-size=1280,720 --virtual-time-budget=4000 "<url>"`.
- Сервер: `Start-Process node tools/dev-server.mjs` — слушает все интерфейсы (в сети: http://192.168.100.35:8080; геймпад и SW там не работают — нужен localhost / https). Остановка — только `Get-NetTCPConnection -LocalPort 8080 -State Listen | % { Stop-Process -Id $_.OwningProcess }`. Убивать все `node.exe` пользователь запретил. Если порт занят старым сервером, новый молча не стартует.
- Многострочные правки и правки с `$` — python-скриптом (файл в scratchpad). `Set-Content -Encoding utf8` в PowerShell 5.1 добавляет BOM — не использовать.
- В `renderScene` параметр называется `ui` — не объявлять переменную с тем же именем.
- В атласе линия на x = 203 срезает левый контур спрайтов (см. `05_TEXTURES.md`).
- Подсказка у полки появляется только с коробкой в руках; у кассы — когда игрок стоит за ней (сверху).

- Мультиплеер вручную: `npm run server` (8081) и `npm start` (8080). Бот для проверки — скрипт в scratchpad: открывает комнату через ws, пишет код в файл, принимает всех. Гость-бот — `js:` в странице Host (WebSocket на 8081, `room.join` с `net.code`).

## 6. Не проверено и замечено

- Не проверено вручную: мышь и касание в режиме строительства, реальный геймпад, реальные телефон и планшет.
- Счётчик коробки над головой частично перекрывает верхнюю полку, когда игрок вплотную под стеллажом.
- «Нет товара» штрафует почти каждый час при стартовом ассортименте — пользователь решил оставить (стимул расширяться).
