// Отрисовка сцены. Только отображает состояние, ничего не меняет.
// Текстуры: атлас пользователя (пол, стены, оборудование, персонажи) и лист extra.png
// (этап 15б, ВРЕМЕННО нарисован Claude): двери, тротуар, асфальт, разметка, грязь, швабра, значок вора,
// декор (этап 15в, rendering/decor.js).

import { GAME_CONFIG } from '../core/config.js';
import { TILE } from '../game/world/tile-map.js';
import { staffLabel } from '../game/staff/roles.js';
import { isDetainable } from '../game/security/theft.js';
import { EQUIPMENT_TYPES, SHELF_SLOT_CAPACITY, fillState, objectTiles } from '../game/world/equipment-catalog.js';
import { objectAt, previewAt } from '../game/building/build-mode.js';
import { getProduct } from '../game/data/products.js';
import { BOX_CAPACITY } from '../game/items/stock.js';
import { RACK_COLUMNS } from '../game/items/rack.js';
import { computeCamera } from '../game/world/camera.js';
import { walkFrame } from '../game/player/walk-animation.js';
import { drawPixelText } from './pixel-shapes.js';
import { ATLAS_SPRITES, EXTRA_SPRITES, SPRITE_SCALE } from './sprite-catalog.js';
import { HEAD_OFFSET, drawInteraction } from './interaction-renderer.js';
import { UI_TEXT_COLOR, UI_WARNING_COLOR, drawUiBox, drawUiKey, drawUiLabel, drawUiTextBlock, uiPanelSize } from './ui-container.js';
import { drawDaySummary, drawDefeat, drawHud, formatMoney } from './hud.js';
import { discountedPrice } from '../game/economy/discounts.js';
import { alarmFlashAlpha } from './alarm-flash.js';
import { drawWallDecor, groundDecorDrawables, sceneDecor } from './decor.js';
import { atlasSpriteSize, drawAtlasSprite, drawCharacter, drawGoodsSprite, drawSheetRect, goodsSpriteSize } from './sprite-draw.js';
import { drawSnow } from './snow.js';


// Подпись сцены для отладки (?debug=coords).
const SCENE_LABELS = { hall: 'ТОРГОВЫЙ ЗАЛ', office: 'КАБИНЕТ', warehouse: 'СКЛАД' };

/** Тень под персонажем: нижний край тени чуть ниже линии ног. */
const SHADOW_OFFSET_Y = 10;

/** Рисовать ли тени в текущем кадре (настройка «Тени», этап 15в); задаётся в начале renderScene. */
let shadowsOn = true;

/**
 * Предмет с нижним краем sortY может быть виден: рисунки уходят от нижнего края вверх (самые высокие —
 * стеллаж на стене, фигурка с подписью и облачком чата — не выше CULL_ABOVE_PX), вниз — только тень.
 */
export const CULL_ABOVE_PX = 200;
export const CULL_BELOW_PX = 48;

export function isRowVisible(sortY, camY, viewHeight) {
  return sortY >= camY - CULL_BELOW_PX && sortY - CULL_ABOVE_PX <= camY + viewHeight;
}

/**
 * @param {{ interactLabel?: string, bubbleFor?: (playerId: string) => string | null, shadows?: boolean, decor?: boolean,
 *           touch?: boolean, debugCoords?: boolean }} [ui]
 *   shadows, decor — настройки графики (этап 15в); не заданы — включены.
 *   touch — сенсорное управление (HUD без нижнего левого угла); debugCoords — подпись сцены и клетки игрока (?debug=coords).
 */
export function renderScene(ctx, game, alpha, assets, ui = {}) {
  shadowsOn = ui.shadows !== false;
  const { width, height, tileSize: ts } = GAME_CONFIG;
  // Режим строительства: показывается выбранная сцена, камера — за курсором (этап 11а).
  const build = game.build;
  const scene = build ? game.scenes.get(build.sceneId) : game.currentScene;
  const { map } = scene;
  const player = game.player;
  const playerHere = player.sceneId === scene.id;

  const px = player.prevX + (player.x - player.prevX) * alpha;
  const py = player.prevY + (player.y - player.prevY) * alpha;
  // Камера следует за серединой спрайта, а не за ногами; при строительстве — за курсором.
  const focus = build ? { x: (build.cursor.col + 0.5) * ts, y: (build.cursor.row + 0.5) * ts } : { x: px, y: py - ts };
  const cam = computeCamera(focus.x, focus.y, width, height, map.cols * ts, map.rows * ts);

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  drawTiles(ctx, assets, map, cam, width, height, ts);
  // Декор (этап 15в): плакаты — на стене сразу после пола, остальное сортируется с объектами.
  const decor = ui.decor === false ? [] : sceneDecor(scene);
  drawWallDecor(ctx, assets, decor, cam, ts);
  // Пятна лежат на полу под всем остальным (docs/05 §12).
  for (const spot of scene.dirt ?? []) drawDirt(ctx, assets, spot, cam, ts);

  // Оборудование и персонаж сортируются по нижнему краю: кто ниже, тот ближе к зрителю.
  // Ворота мигают, пока не кончилась тревога (вор с товаром прошёл через них); частота и яркость —
  // по настройке «Вспышки и мигание» (docs/10 §10, этап 12а).
  const alarmAlpha = alarmFlashAlpha(game.alarmSeconds, ui.flashes);
  const drawables = scene.objects.map((object) => objectDrawable(object, ts, alarmAlpha));
  for (const item of scene.items ?? []) drawables.push(itemDrawable(item));
  drawables.push(...groundDecorDrawables(decor, ts));
  if (scene === game.hall) {
    // Покупатели — в торговом зале; товары на ленте и пакет — поверх кассы.
    for (const customer of game.customers.customers) drawables.push(customerDrawable(customer, alpha));
    for (const object of scene.objects) {
      if (EQUIPMENT_TYPES[object.type].kind === 'checkout') drawables.push(checkoutGoodsDrawable(object, game.customers.serviceAt(object.id), ts));
    }
  }
  // Сотрудники — в том помещении, где они сейчас (те же фигурки, что у покупателей — пользователь 2026-12-07);
  // кассир-NPC сидит на стуле кассы, как игрок.
  for (const member of game.staff.members) {
    if (member.sceneId !== scene.id) continue;
    const seatedAt = member.seatedAt && scene.objects.find((o) => o.id === member.seatedAt);
    drawables.push(staffDrawable(member, seatedAt ? cashierSeat(seatedAt, ts) : null, alpha, width));
  }
  // За кассой игрок сидит на стуле кассы (пользователь 2026-12-07): поверх текстуры, ноги скрыты стойкой.
  const seatObject = game.cashier && scene.objects.find((o) => o.id === game.cashier.checkoutId);
  const seat = seatObject ? cashierSeat(seatObject, ts) : null;
  if (playerHere) {
    drawables.push(
      seat
        ? { sortY: seat.sortY, draw: () => drawSeated(ctx, assets, player, seat, cam, width) }
        : { sortY: py, draw: () => drawPlayer(ctx, assets, player, px, py, cam) },
    );
  }
  // Другие игроки мультиплеера (этап 14а) — как сотрудники: фигурка, предмет в руках, за кассой — на стуле.
  const others = otherPlayers(game, scene, ts);
  for (const other of others) {
    const drawable = staffDrawable(other.figure, other.seat, alpha, width);
    // Игрок без связи — полупрозрачный (решение пользователя 2026-12-08, этап 14б).
    if (other.offline) drawable.draw = withAlpha(drawable.draw, OFFLINE_ALPHA);
    drawables.push(drawable);
  }
  // Только то, что попадает в кадр по высоте (этап 16а): за краем экрана не рисуются стеллажи с товаром,
  // коробки и люди (150 единиц оборудования: отрисовка −20%). sortY — нижний край.
  const visible = drawables.filter((d) => isRowVisible(d.sortY, cam.y, height));
  visible.sort((a, b) => a.sortY - b.sortY);
  for (const item of visible) item.draw(ctx, assets, cam);
  // Снегопад над улицей (НГ-3а): поверх людей и коробок на улице, под никнеймами, подсказками и HUD.
  if (ui.snow) drawSnow(ctx, ui.time ?? 0, cam, width, height, ts, (col, row) => OUTDOOR.has(map.kindAt(col, row)));
  // Никнеймы над другими игроками; свой не показывается (docs/09). Над ними — облачко чата на 3 с (этап 14в).
  for (const other of others) {
    const top = drawPlayerName(ctx, assets, other, alpha, cam, width);
    const text = ui.bubbleFor?.(other.id);
    if (text && top !== null) drawChatBubble(ctx, assets, text, top.x, top.y - 1, width);
  }
  // Своё облачко — над своей головой.
  const ownBubble = playerHere ? ui.bubbleFor?.(game.focusSession?.id) : null;
  if (ownBubble) {
    const bx = Math.round(seat ? seat.x : px) - cam.x;
    const by = Math.round(seat ? seat.footY : py) - cam.y - HEAD_OFFSET - (game.carrying && !seat ? STAFF_CARRY_LIFT : 0);
    drawChatBubble(ctx, assets, ownBubble, bx, by, width);
  }
  // Над головой сотрудника — имя от игрока или должность (пользователь 2026-12-07); поверх всего в сцене.
  for (const member of game.staff.members) {
    if (member.sceneId === scene.id) drawStaffLabel(ctx, assets, member, scene, alpha, cam, ts, width);
  }
  // Значок над вором после первой кражи (docs/05 §9): thief-mark из extra.png.
  if (scene === game.hall) {
    for (const thief of game.customers.thieves) {
      if (!isDetainable(thief)) continue;
      const tx = thief.prevX + (thief.x - thief.prevX) * alpha;
      const ty = thief.prevY + (thief.y - thief.prevY) * alpha;
      const [, , mw, mh] = EXTRA_SPRITES['thief-mark'];
      const mx = Math.round(tx) - cam.x - mw;
      const my = Math.round(ty) - cam.y - HEAD_OFFSET - mh * SPRITE_SCALE;
      drawSheetRect(ctx, assets.extra, EXTRA_SPRITES['thief-mark'], mx, my);
    }
  }

  if (build) {
    drawBuildOverlay(ctx, assets, game, build, scene, cam, ts, width, height);
    drawPopups(ctx, game, scene, cam, ts);
    drawHud(ctx, assets, game, width, height, { touch: ui.touch });
    return cam;
  }

  // Отладка (?debug=coords, этап 15г): название сцены и клетка игрока (X — колонка, Y — ряд) для указания
  // позиций при расстановке. Под подсказками, чтобы UI-панели их перекрывали; над HUD слева снизу.
  if (ui.debugCoords) {
    const tileX = Math.floor(player.x / ts);
    const tileY = Math.floor((player.y - player.config.footprintHeight / 2) / ts);
    // В панели UI-контейнера, цветом отладки (пользователь 2026-12-08).
    drawUiTextBlock(ctx, assets.atlas, [SCENE_LABELS[scene.id], `X: ${tileX}  Y: ${tileY}`], 4, height - 70);
  }

  // Подсказки над головой — от того места, где персонаж нарисован (сидя за кассой — от стула).
  const footX = Math.round(seat ? seat.x : px) - cam.x;
  const footY = Math.round(seat ? seat.footY : py) - cam.y;
  // Иконка переносимого предмета над головой (docs/09 §3); подсказка E — справа от неё: [коробка] [E].
  const carrying = Boolean(game.carrying);
  if (carrying) drawCarriedIcon(ctx, assets, game.carrying, footX - (game.interaction.hintTarget ? 10 : 0), footY - HEAD_OFFSET, width);
  const interactLabel = ui.interactLabel ?? 'E';
  // У стеллажа рамка — вокруг выбранного слота, над ним название товара и «8 / 16» (docs/07 §7).
  // У складского стеллажа — вокруг ячейки, над ним товар и количество в коробке.
  const hint = game.interaction.hintTarget;
  // У полки: E — если можно выложить, R (X / □) — если можно забрать (решение пользователя 2026-12-07).
  let hintLabel = interactLabel;
  if (hint?.actions) {
    hintLabel = [];
    if (hint.actions.put) hintLabel.push(interactLabel);
    if (hint.actions.take) hintLabel.push(ui.takeLabel ?? 'R');
  }
  const slotTarget = hint?.slot ?? hint?.cell;
  const slotObject = slotTarget && scene.objects.find((o) => o.id === slotTarget.objectId);
  let frame = null;
  if (slotObject && hint.slot) frame = slotScreenRect(slotObject, slotTarget.index, cam, ts);
  if (slotObject && hint.cell) frame = cellScreenRect(slotObject, slotTarget.index, cam, ts);
  // Подсказки — в UI-текстурах (решение пользователя 2026-12-07).
  const hints = {
    key:(label, centerX, bottomY) => drawUiKey(ctx, assets.atlas, label, centerX, bottomY),
    label: (text, centerX, bottomY, color) => drawUiLabel(ctx, assets.atlas, text, centerX, bottomY, width, color),
  };
  if (frame && hint.slot) drawSlotLabel(ctx, assets, game, slotObject.slots[slotTarget.index], frame, width);
  // С пустыми руками у стеллажа — список его товара (пользователь 2026-12-07).
  const shelf = game.inspectedShelf;
  if (shelf) drawShelfList(ctx, assets, game, shelf, cam, ts, width);
  if (frame && hint.cell) drawCellLabel(ctx, assets, slotObject.cells[slotTarget.index], frame, width);
  drawInteraction(ctx, game.interaction, { footX, footY }, cam, hintLabel, hints, {
    hintOffsetX: carrying ? 11 : 0,
    frameRect: frame,
    // За кассой над головой уже клавиши и счётчик товаров: сообщение — выше них.
    headStack: carrying ? (carrying.kind === 'mop' ? MOP_STACK_HEIGHT : CARRIED_STACK_HEIGHT) : game.cashier ? CASHIER_STACK_HEIGHT : 0,
  });
  if (game.cashier) drawCashierHints(ctx, assets, game, footX, footY, ui, width);
  drawPopups(ctx, game, scene, cam, ts);
  drawHud(ctx, assets, game, width, height, { touch: ui.touch });
  // Уведомления — на отдельном холсте поверх меню паузы и компьютера (docs/09 §10, этап 12а): main.js.
  if (game.daySummary) drawDaySummary(ctx, game.daySummary, width, height);
  if (game.defeat) drawDefeat(ctx, game.defeat, width, height);
  return cam;
}

const BUILD_OK = '#4caf50';
const BUILD_BAD = '#e53935';
const BUILD_PICK = '#e8d44d';

/**
 * Режим строительства: сетка, курсор, полупрозрачный предпросмотр объекта (не меняет мир, docs/07 §9).
 * Зелёная рамка — можно, красная — нельзя (причина — на панели режима). ВРЕМЕННО: цвета и прозрачность.
 */
function drawBuildOverlay(ctx, assets, game, build, scene, cam, ts, width, height) {
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  for (let x = -cam.x % ts; x < width; x += ts) ctx.fillRect(Math.round(x), 0, 1, height);
  for (let y = -cam.y % ts; y < height; y += ts) ctx.fillRect(0, Math.round(y), width, 1);

  const preview = previewAt(game, build);
  const { col, row } = build.cursor;
  const ghostType = build.ghostType;
  let tiles = [{ col, row }];
  let color = '#ffffff';
  if (ghostType) {
    const held = build.held ? scene.objects.find((o) => o.id === build.held.id) : null;
    const ghost = held ? { ...held, col, row } : { type: ghostType, col, row };
    ctx.save();
    ctx.globalAlpha = 0.6;
    objectDrawable(ghost, ts).draw(ctx, assets, cam);
    ctx.restore();
    tiles = objectTiles(ghost);
    color = preview.ok ? BUILD_OK : BUILD_BAD;
  } else {
    const object = objectAt(scene, col, row);
    if (object) {
      tiles = objectTiles(object);
      color = preview.ok ? BUILD_PICK : BUILD_BAD;
    }
  }
  const minCol = Math.min(...tiles.map((t) => t.col));
  const maxCol = Math.max(...tiles.map((t) => t.col));
  const minRow = Math.min(...tiles.map((t) => t.row));
  const maxRow = Math.max(...tiles.map((t) => t.row));
  const x = minCol * ts - cam.x;
  const y = minRow * ts - cam.y;
  const w = (maxCol - minCol + 1) * ts;
  const h = (maxRow - minRow + 1) * ts;
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.18;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 1;
  ctx.fillRect(x, y, w, 2);
  ctx.fillRect(x, y + h - 2, w, 2);
  ctx.fillRect(x, y, 2, h);
  ctx.fillRect(x + w - 2, y, 2, h);
}

/**
 * Какую полку (слот торгового стеллажа или место складского) указали мышью или касанием.
 * Ищется только среди текущих целей рядом с игроком. x, y — пиксели холста; cam — из renderScene.
 * @returns {string | null} id цели
 */
export function pickShelfTargetAt(game, x, y, cam) {
  const { tileSize: ts } = GAME_CONFIG;
  const scene = game.currentScene;
  for (const target of game.interaction.candidates) {
    const ref = target.slot ?? target.cell;
    if (!ref) continue;
    const object = scene.objects.find((o) => o.id === ref.objectId);
    if (!object) continue;
    const rect = target.slot ? slotScreenRect(object, ref.index, cam, ts) : cellScreenRect(object, ref.index, cam, ts);
    if (rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) return target.id;
  }
  return null;
}

function drawTiles(ctx, assets, map, cam, width, height, ts) {
  const col0 = Math.max(0, Math.floor(cam.x / ts));
  const col1 = Math.min(map.cols - 1, Math.floor((cam.x + width - 1) / ts));
  const row0 = Math.max(0, Math.floor(cam.y / ts));
  const row1 = Math.min(map.rows - 1, Math.floor((cam.y + height - 1) / ts));

  for (let row = row0; row <= row1; row += 1) {
    for (let col = col0; col <= col1; col += 1) {
      drawTile(ctx, assets, map, map.kindAt(col, row), col, row, col * ts - cam.x, row * ts - cam.y, ts);
    }
  }
}

function drawTile(ctx, assets, map, kind, col, row, x, y, ts) {
  switch (kind) {
    case TILE.WALL:
      drawWall(ctx, assets, map, col, row, x, y, ts);
      break;
    case TILE.WALL_FACE:
      drawWallFace(ctx, assets, map, col, row, x, y);
      break;
    case TILE.DOOR:
      drawWall(ctx, assets, map, col, row, x, y, ts, true);
      break;
    case TILE.SIDEWALK:
      drawBlockQuarter(ctx, assets.extra, EXTRA_SPRITES.sidewalk, col, row, x, y);
      break;
    case TILE.ASPHALT:
      drawBlockQuarter(ctx, assets.extra, EXTRA_SPRITES.asphalt, col, row, x, y);
      break;
    case TILE.ROAD_MARK: {
      drawBlockQuarter(ctx, assets.extra, EXTRA_SPRITES.asphalt, col, row, x, y);
      // Разметка идёт вдоль дороги: вертикальная, если соседи по разметке сверху/снизу. Штрих — через клетку.
      const vertical = map.kindAt(col, row - 1) === TILE.ROAD_MARK || map.kindAt(col, row + 1) === TILE.ROAD_MARK;
      const dash = EXTRA_SPRITES[vertical ? 'road-dash-v' : 'road-dash-h'];
      const dashW = dash[2] * SPRITE_SCALE;
      const dashH = dash[3] * SPRITE_SCALE;
      if (vertical ? row % 2 === 0 : col % 2 === 0) {
        drawSheetRect(ctx, assets.extra, dash, x + (ts - dashW) / 2, y + (ts - dashH) / 2);
      }
      break;
    }
    default:
      drawFloor(ctx, assets, col, row, x, y);
  }
}

const OUTDOOR = new Set([TILE.SIDEWALK, TILE.ASPHALT, TILE.ROAD_MARK]);
const INTERIOR = new Set([TILE.FLOOR, TILE.DOOR, TILE.WALL_FACE]);
/** Толщина тонкой стены (вид сбоку и сзади): 6 px текстуры ×2. */
const BAR = 12;

/**
 * Стена «вид спереди»: срез текстуры wall-panel (48×48 = 3×3 тайла по 16 px).
 * Ряд среза — номер клетки стены сверху (0..2), столбец — левый край, середина или правый край.
 */
function drawWallFace(ctx, assets, map, col, row, x, y) {
  let level = 0;
  while (level < 2 && map.kindAt(col, row - level - 1) === TILE.WALL_FACE) level += 1;
  const leftEdge = map.kindAt(col - 1, row) !== TILE.WALL_FACE;
  const rightEdge = map.kindAt(col + 1, row) !== TILE.WALL_FACE;
  const third = leftEdge ? 0 : rightEdge ? 2 : 1;
  const [px, py] = ATLAS_SPRITES['wall-panel'];
  drawSheetRect(ctx, assets.atlas, [px + third * 16, py + level * 16, 16, 16], x, y);
}

/** Блок 32×32 листа покрывает 2×2 тайла игры: берём нужную четверть (как у пола). */
function drawBlockQuarter(ctx, image, block, col, row, x, y) {
  const quarter = 16;
  drawSheetRect(ctx, image, [block[0] + (col % 2) * quarter, block[1] + (row % 2) * quarter, quarter, quarter], x, y);
}

/**
 * Тонкая стена: вид сбоку (вертикальная полоса) или сзади (горизонтальная) со стороны помещения.
 * Остальная часть клетки — то, что снаружи: тротуар у улицы или пустота.
 * Дверь (door = true) — та же тонкая стена, но вместо полосы вида сбоку — полотно двери (door из extra.png).
 */
function drawWall(ctx, assets, map, col, row, x, y, ts, door = false) {
  const at = (dc, dr) => map.kindAt(col + dc, row + dr);
  const outdoor = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dc, dr]) => OUTDOOR.has(at(dc, dr)));
  if (outdoor) {
    drawBlockQuarter(ctx, assets.extra, EXTRA_SPRITES.sidewalk, col, row, x, y);
  } else {
    ctx.fillStyle = '#000';
    ctx.fillRect(x, y, ts, ts);
  }

  const [vx, vy] = ATLAS_SPRITES['wall-bar-v'];
  const [hx, hy] = ATLAS_SPRITES['wall-bar-h'];
  const inside = (dc, dr) => INTERIOR.has(at(dc, dr));
  if (door) {
    if (inside(-1, 0)) drawSheetRect(ctx, assets.extra, EXTRA_SPRITES.door, x, y);
    if (inside(1, 0)) drawSheetRect(ctx, assets.extra, EXTRA_SPRITES.door, x + ts - BAR, y);
    return;
  }
  const vertical = [vx, vy, 6, 16];
  const horizontal = [hx, hy, 16, 6];
  if (inside(-1, 0)) drawSheetRect(ctx, assets.atlas, vertical, x, y);
  if (inside(1, 0)) drawSheetRect(ctx, assets.atlas, vertical, x + ts - BAR, y);
  if (inside(0, -1)) drawSheetRect(ctx, assets.atlas, horizontal, x, y);
  if (inside(0, 1)) drawSheetRect(ctx, assets.atlas, horizontal, x, y + ts - BAR);
  // Внешние углы: помещение только по диагонали.
  const corner = [hx, hy, 6, 6];
  for (const [dc, dr] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    if (inside(dc, dr) && !inside(dc, 0) && !inside(0, dr)) {
      drawSheetRect(ctx, assets.atlas, corner, dc < 0 ? x : x + ts - BAR, dr < 0 ? y : y + ts - BAR);
    }
  }
}

/** Предмет на полу: коробка стоит нижним краем на точке (x, y). */
/** Подсветка ворот при тревоге (эффект, не текстура). ВРЕМЕННО: цвет. */
const ALARM_COLOR = 'rgba(229, 62, 62, 0.55)';
/** Масштаб брошенного вором товара на полу. ВРЕМЕННО. */
const FLOOR_GOODS_SCALE = 0.75;

/** Пятно грязи: один из трёх вариантов extra.png (по id пятна), полупрозрачное, чуть смещено от центра клетки. */
const DIRT_ALPHA = 0.8;
const DIRT_VARIANTS = ['dirt-1', 'dirt-2', 'dirt-3'];

function drawDirt(ctx, assets, spot, cam, ts) {
  let hash = 0;
  for (const ch of spot.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const jx = (hash % 5) - 2;
  const jy = ((hash >>> 3) % 5) - 2;
  const rect = EXTRA_SPRITES[DIRT_VARIANTS[(hash >>> 6) % DIRT_VARIANTS.length]];
  const x = spot.col * ts + (ts - rect[2] * SPRITE_SCALE) / 2 + jx - cam.x;
  const y = spot.row * ts + (ts - rect[3] * SPRITE_SCALE) / 2 + jy - cam.y;
  ctx.save();
  ctx.globalAlpha = DIRT_ALPHA;
  drawSheetRect(ctx, assets.extra, rect, x, y);
  ctx.restore();
}

/** Швабра на полу (масштаб ×2, пользователь 2026-12-08): нижний край по центру в точке (x, y). */
function drawMopLying(ctx, assets, x, y) {
  const rect = EXTRA_SPRITES['mop-floor'];
  drawSheetRect(ctx, assets.extra, rect, x - rect[2], y - rect[3] * SPRITE_SCALE);
}

/** Швабра над головой (в руках), масштаб ×2: нижним краем на bottomY. */
function drawMopIcon(ctx, assets, centerX, bottomY) {
  const rect = EXTRA_SPRITES['mop-held'];
  drawSheetRect(ctx, assets.extra, rect, Math.round(centerX) - rect[2], Math.round(bottomY) - rect[3] * SPRITE_SCALE);
}

function itemDrawable(item) {
  if (item.kind === 'mop') {
    return { sortY: item.y, draw: (ctx, assets, cam) => drawMopLying(ctx, assets, Math.round(item.x) - cam.x, Math.round(item.y) - cam.y) };
  }
  if (item.kind === 'goods') {
    return {
      sortY: item.y,
      draw: (ctx, assets, cam) => {
        const size = goodsSpriteSize(item.productId, FLOOR_GOODS_SCALE);
        drawGoodsSprite(ctx, assets, item.productId, Math.round(item.x - size.w / 2) - cam.x, Math.round(item.y - size.h) - cam.y, FLOOR_GOODS_SCALE);
      },
    };
  }
  return {
    sortY: item.y,
    draw: (ctx, assets, cam) => {
      // Коробка на полу в масштабе 1 — в 2 раза меньше прежнего (решение пользователя).
      const rect = ATLAS_SPRITES['warehouse-box'];
      const x = Math.round(item.x - rect[2] / 2) - cam.x;
      const y = Math.round(item.y - rect[3]) - cam.y;
      drawSheetRect(ctx, assets.atlas, rect, x, y, false, 1);
      drawBoxProduct(ctx, assets, item, x, y, rect[2], rect[3]);
    },
  };
}

/** Высота подсказок кассира над головой (клавиши и «Товар 1/3»), px. */
const CASHIER_STACK_HEIGHT = 38;

/** Высота иконки коробки над головой, px (счётчик — слева от неё в той же строке). */
const CARRIED_STACK_HEIGHT = 22;
/** Высота швабры в руках над головой, px (mop-held ×2). */
const MOP_STACK_HEIGHT = EXTRA_SPRITES['mop-held'][3] * SPRITE_SCALE;

/** Иконка коробки (box.png, масштаб 1) над головой. */
function drawCarriedIcon(ctx, assets, carried, centerX, bottomY, screenWidth, showCount = true) {
  if (carried?.kind === 'mop') {
    drawMopIcon(ctx, assets, centerX, bottomY);
    return;
  }
  const image = assets.uiBox;
  const w = image?.width ?? 17;
  const h = image?.height ?? 22;
  const x = Math.round(centerX - w / 2);
  const y = Math.round(bottomY - h);
  drawSheetRect(ctx, image, [0, 0, w, h], x, y, false, 1);
  drawBoxProduct(ctx, assets, carried, x, y, w, h);
  // Сколько в коробке: «12/32» — в UI-панели слева от иконки, чтобы не налезать на подпись стеллажа сверху.
  if (showCount && carried?.kind === 'box') {
    const text = `${carried.count}/${BOX_CAPACITY}`;
    const panelW = uiPanelSize(text.length * 8).w;
    drawUiLabel(ctx, assets.atlas, text, x - 1 - panelW / 2, y + h, screenWidth);
  }
}

/** Масштаб текстуры товара на коробке (пользователь: «уменьшенная текстура товара»). */
const BOX_PRODUCT_SCALE = 0.5;

/** Уменьшенная текстура товара на коробке (если коробка не пуста). */
function drawBoxProduct(ctx, assets, box, x, y, w, h) {
  if (!box?.productId || box.count === 0) return;
  const size = goodsSpriteSize(box.productId, BOX_PRODUCT_SCALE);
  drawGoodsSprite(ctx, assets, box.productId, x + Math.round((w - size.w) / 2), y + Math.round((h - size.h) / 2) + 2, BOX_PRODUCT_SCALE);
}

/** Блок пола 32×32 исходника покрывает 2×2 тайла игры: берём нужную четверть. */
function drawFloor(ctx, assets, col, row, x, y) {
  const [bx, by] = ATLAS_SPRITES['floor-tile'];
  const quarter = 16;
  drawSheetRect(
    ctx,
    assets.atlas,
    [bx + (col % 2) * quarter, by + (row % 2) * quarter, quarter, quarter],
    x,
    y,
  );
}

/**
 * Геометрия полок в пикселях исходной текстуры (измерено по атласу):
 * boards — линии полок, на которых стоит товар (сверху вниз, 3 ряда);
 * left/right — внутренние границы между стойками. Каждый ряд делится пополам: 2 вида товара.
 */
const SHELF_LAYOUTS = {
  'shelf-small': { boards: [12, 21, 27], left: 3, right: 45 },
  'shelf-wide': { boards: [10, 18, 26], left: 1, right: 47 },
};

/**
 * Ряды торгового стеллажа (сверху вниз) по эскизу пользователя (Screenshot_2.png):
 * чем ниже ряд, тем мельче товар и тем больше упаковок помещается.
 * scale — масштаб текстуры товара, lift — подъём над линией полки (px экрана), max — упаковок при 16/16.
 */
const SHELF_ROWS = [
  { scale: 0.75, lift: 6, max: 3, gap: 2 },
  { scale: 0.5, lift: 5, max: 4, gap: 2 },
  { scale: 0.4, lift: 2, max: 5, gap: 1 },
];

/**
 * Сколько упаковок показать: пусто — 0, заполнен — max ряда (3 / 4 / 5),
 * не полностью — одинаково во всех рядах: 1–8 шт. — 1 упаковка, 9–15 — 2 (решение пользователя 2026-12-07).
 */
export function visibleUnits(count, max) {
  const state = fillState(count);
  if (state === 'empty') return 0;
  if (state === 'full') return max;
  return count <= SHELF_SLOT_CAPACITY / 2 ? 1 : 2;
}

/**
 * Прямоугольник слота на экране (по геометрии полок SHELF_LAYOUTS).
 * Ряд — между линией полки выше (или верхом текстуры) и своей линией; половина ширины — левый/правый слот.
 */
function slotScreenRect(object, index, cam, ts) {
  const type = EQUIPMENT_TYPES[object.type];
  const layout = SHELF_LAYOUTS[type.sprite];
  if (!layout) return null;
  const { w, h } = atlasSpriteSize(type.sprite);
  const bottom = (object.row + 1) * ts;
  const lift = type.mount === 'wall' ? WALL_MOUNT_LIFT : 0;
  const dx = object.col * ts + (type.cols * ts - w) / 2 - cam.x;
  const dy = bottom - h - lift - cam.y;
  const level = Math.floor(index / 2);
  const top = level === 0 ? 1 : layout.boards[level - 1] + 1;
  const half = ((layout.right - layout.left) * SPRITE_SCALE) / 2;
  return {
    x: Math.round(dx + layout.left * SPRITE_SCALE + (index % 2) * half),
    y: Math.round(dy + top * SPRITE_SCALE),
    w: Math.round(half),
    h: Math.round((layout.boards[level] - top + 1) * SPRITE_SCALE),
    spriteTop: Math.round(dy),
  };
}

/**
 * Геометрия складского стеллажа (пиксели текстуры, измерено по атласу): нижние края коробок
 * трёх рядов и внутренние границы между стойками. Ряд делится на 3 места.
 */
const RACK_LAYOUT = { bottoms: [13, 24, 35, 46], left: 3, right: 45, rowHeight: 11 };

function rackOrigin(object, cam, ts) {
  const type = EQUIPMENT_TYPES[object.type];
  const { w, h } = atlasSpriteSize(type.sprite);
  const bottom = (object.row + 1) * ts;
  return { dx: object.col * ts + (type.cols * ts - w) / 2 - cam.x, dy: bottom - h - cam.y };
}

/** Прямоугольник ячейки на экране. */
function cellScreenRect(object, index, cam, ts) {
  const { dx, dy } = rackOrigin(object, cam, ts);
  const third = ((RACK_LAYOUT.right - RACK_LAYOUT.left) * SPRITE_SCALE) / RACK_COLUMNS;
  const row = Math.floor(index / RACK_COLUMNS);
  const bottom = RACK_LAYOUT.bottoms[row] * SPRITE_SCALE;
  const h = RACK_LAYOUT.rowHeight * SPRITE_SCALE;
  return {
    x: Math.round(dx + RACK_LAYOUT.left * SPRITE_SCALE + (index % RACK_COLUMNS) * third),
    y: Math.round(dy + bottom - h),
    w: Math.round(third),
    h,
    spriteTop: Math.round(dy),
  };
}

/** Коробки на складском стеллаже (текстура коробки ×1 с товаром). */
function drawRackBoxes(ctx, assets, object, dx, dy) {
  const rect = ATLAS_SPRITES['warehouse-box'];
  const third = ((RACK_LAYOUT.right - RACK_LAYOUT.left) * SPRITE_SCALE) / RACK_COLUMNS;
  object.cells.forEach((box, index) => {
    if (!box) return;
    const row = Math.floor(index / RACK_COLUMNS);
    const x = Math.round(dx + RACK_LAYOUT.left * SPRITE_SCALE + (index % RACK_COLUMNS) * third + (third - rect[2]) / 2);
    const y = Math.round(dy + RACK_LAYOUT.bottoms[row] * SPRITE_SCALE - rect[3]);
    drawSheetRect(ctx, assets.atlas, rect, x, y, false, 1);
    drawBoxProduct(ctx, assets, box, x, y, rect[2], rect[3]);
  });
}

/** Над складским стеллажом (в UI-панели): товар в выбранной коробке и количество, или «Свободно». */
function drawCellLabel(ctx, assets, box, frame, screenWidth) {
  const product = box && getProduct(box.productId);
  const text = box ? `${product ? product.name : 'Пустая коробка'} ${box.count}/${BOX_CAPACITY}` : 'Свободно';
  drawUiLabel(ctx, assets.atlas, text, frame.x + frame.w / 2, frame.spriteTop - 1, screenWidth);
}

/** Товар полки: что лежит, а если раскупили — что стояло (ассортимент, его пополняет продавец). */
function slotProductId(slot) {
  return slot.count > 0 ? slot.productId : slot.assignedProductId ?? null;
}

/** Цвет черты, которой зачёркнута старая цена. ВРЕМЕННО. */
const STRIKE_COLOR = '#b3261e';

/**
 * Над выбранным слотом (в UI-панели): товар, цена и количество «Хлеб $1.20 8 / 16».
 * Со скидкой — старая цена зачёркнута, рядом новая (docs/04 §5; цена в подписи полки — пользователь 2026-12-07).
 */
function drawSlotLabel(ctx, assets, game, slot, frame, screenWidth) {
  // Раскупленная полка помнит свой товар: «Хлеб $1 0 / 16» красным (пользователь 2026-12-07).
  const product = getProduct(slotProductId(slot));
  const count = `${slot.count} / ${SHELF_SLOT_CAPACITY}`;
  let text = `Пусто 0 / ${SHELF_SLOT_CAPACITY}`;
  let strike = null; // [начало, длина] зачёркнутой части в символах
  if (product) {
    const retail = game.market.retailPrice(product.id);
    const percent = game.discounts.percentFor(product.id);
    const old = formatMoney(retail);
    if (percent > 0) {
      text = `${product.name} ${old} ${formatMoney(discountedPrice(retail, percent))} ${count}`;
      strike = [product.name.length + 1, old.length];
    } else {
      text = `${product.name} ${old} ${count}`;
    }
  }
  // Над стеллажом, чтобы не перекрывать товар и подсказки над головой.
  const color = product && slot.count === 0 ? UI_WARNING_COLOR : undefined;
  const rect = drawUiLabel(ctx, assets.atlas, text, frame.x + frame.w / 2, frame.spriteTop - 1, screenWidth, color);
  if (strike) {
    // Текст в панели по центру (ui-container.drawUiPanel): x — как там, черта — по середине строки.
    const textX = rect.x + Math.round((rect.w - text.length * 8) / 2);
    const lineY = rect.y + Math.round((rect.h - 8) / 2) - 1 + 4;
    ctx.fillStyle = STRIKE_COLOR;
    ctx.fillRect(textX + strike[0] * 8 - 1, lineY, strike[1] * 8 + 1, 1);
  }
}

/** Высота строки и поля панели со списком товара стеллажа, px. ВРЕМЕННО. */
const LIST_LINE = 11;
const LIST_PAD = 7;
/** Верхние панели HUD (баланс, день, время) — список под них не заходит, px. ВРЕМЕННО. */
const HUD_TOP_RESERVED = 28;

/**
 * Над стеллажом (в ui-panel): по строке на полку с товаром — «Хлеб  $1  8 / 16», со скидкой старая
 * цена зачёркнута, рядом новая. Раскупленная полка — «Хлеб $1 0 / 16» красным: там стоял хлеб, его можно
 * пополнить (пользователь 2026-12-07). Полки без товара и ассортимента не показываются; если таких нет —
 * «Стеллаж пуст».
 */
function drawShelfList(ctx, assets, game, shelf, cam, ts, screenWidth) {
  const rows = [];
  for (const slot of shelf.slots) {
    const product = getProduct(slotProductId(slot));
    if (!product) continue;
    const retail = game.market.retailPrice(product.id);
    const percent = game.discounts.percentFor(product.id);
    rows.push({
      name: product.name,
      old: percent > 0 ? formatMoney(retail) : '',
      price: formatMoney(percent > 0 ? discountedPrice(retail, percent) : retail),
      count: `${slot.count} / ${SHELF_SLOT_CAPACITY}`,
      empty: slot.count === 0,
    });
  }
  // Столбцы выровнены: шрифт моноширинный (8 px на символ).
  const nameW = Math.max(0, ...rows.map((r) => r.name.length));
  const oldW = Math.max(0, ...rows.map((r) => r.old.length));
  const priceW = Math.max(0, ...rows.map((r) => r.price.length));
  const countW = Math.max(0, ...rows.map((r) => r.count.length));
  const lines = rows.map((r) => {
    const old = oldW ? `${r.old.padStart(oldW)} ` : '';
    return {
      text: `${r.name.padEnd(nameW)} ${old}${r.price.padStart(priceW)} ${r.count.padStart(countW)}`,
      strike: r.old ? [nameW + 1 + (oldW - r.old.length), r.old.length] : null,
      color: r.empty ? UI_WARNING_COLOR : UI_TEXT_COLOR,
    };
  });
  if (lines.length === 0) lines.push({ text: 'Стеллаж пуст', strike: null });

  const textW = Math.max(...lines.map((l) => l.text.length)) * 8;
  const w = textW + LIST_PAD * 2;
  const h = lines.length * LIST_LINE + LIST_PAD * 2 - 3;
  const type = EQUIPMENT_TYPES[shelf.type];
  const { h: spriteH } = atlasSpriteSize(type.sprite);
  const lift = type.mount === 'wall' ? WALL_MOUNT_LIFT : 0;
  const spriteTop = (shelf.row + 1) * ts - spriteH - lift - cam.y;
  const left = shelf.col * ts - cam.x;
  const right = left + type.cols * ts;
  let x = Math.max(2, Math.min(screenWidth - w - 2, Math.round((left + right) / 2 - w / 2)));
  let y = Math.round(spriteTop - 2 - h);
  if (y < HUD_TOP_RESERVED) {
    // Над стеллажом не хватает места (у верхней стены) — сбоку, справа или слева.
    y = Math.max(HUD_TOP_RESERVED, Math.round(spriteTop));
    x = right + 2 + w <= screenWidth - 2 ? right + 2 : Math.max(2, left - 2 - w);
  }
  drawUiBox(ctx, assets.atlas, x, y, w, h);
  lines.forEach((line, i) => {
    const ty = y + LIST_PAD + i * LIST_LINE - 1;
    drawPixelText(ctx, line.text, x + LIST_PAD, ty, line.color ?? UI_TEXT_COLOR, null);
    if (line.strike) {
      ctx.fillStyle = STRIKE_COLOR;
      ctx.fillRect(x + LIST_PAD + line.strike[0] * 8 - 1, ty + 4, line.strike[1] * 8 + 1, 1);
    }
  });
}

/** Всплывающие «+16» / «−1» над слотами. */
function drawPopups(ctx, game, scene, cam, ts) {
  for (const popup of game.popups) {
    if (popup.sceneId !== scene.id) continue;
    const object = scene.objects.find((o) => o.id === popup.objectId);
    const rect = object && slotScreenRect(object, popup.slot, cam, ts);
    if (!rect) continue;
    const rise = Math.round((1 - popup.remaining) * 8);
    const color = popup.text.startsWith('+') ? '#9be37a' : '#ffd83a';
    drawPixelText(ctx, popup.text, rect.x + rect.w / 2 - popup.text.length * 4, rect.y - 22 - rise, color);
  }
}

/** Настенный стеллаж поднят над линией пола, чтобы висел на стене (пользователь: 4 + 3 px). Все новые — на этой же высоте. */
const WALL_MOUNT_LIFT = 7;

function objectDrawable(object, ts, alarmAlpha = 0) {
  const type = EQUIPMENT_TYPES[object.type];
  const { w, h } = atlasSpriteSize(type.sprite);
  const bottom = (object.row + 1) * ts;
  const lift = type.mount === 'wall' ? WALL_MOUNT_LIFT : 0;
  return {
    sortY: bottom,
    draw: (ctx, assets, cam) => {
      const dx = object.col * ts + (type.cols * ts - w) / 2 - cam.x;
      const dy = bottom - h - lift - cam.y;
      drawAtlasSprite(ctx, assets, type.sprite, dx, dy);
      if (object.slots) drawShelfGoods(ctx, assets, object, type.sprite, dx, dy);
      if (object.cells) drawRackBoxes(ctx, assets, object, dx, dy);
      if (alarmAlpha > 0 && type.kind === 'gate') {
        ctx.save();
        ctx.globalAlpha = alarmAlpha;
        ctx.fillStyle = ALARM_COLOR;
        ctx.fillRect(Math.round(dx), Math.round(dy), w, h);
        ctx.restore();
      }
    },
  };
}

function drawShelfGoods(ctx, assets, object, sprite, spriteX, spriteY) {
  const layout = SHELF_LAYOUTS[sprite];
  if (!layout) return;
  const half = ((layout.right - layout.left) * SPRITE_SCALE) / 2;
  object.slots.forEach((slot, i) => {
    const level = Math.floor(i / 2);
    const board = layout.boards[level];
    const rowStyle = SHELF_ROWS[level];
    if (board === undefined || !rowStyle || !getProduct(slot.productId)) return;
    const units = visibleUnits(slot.count, rowStyle.max);
    if (units === 0) return;
    const goods = goodsSpriteSize(slot.productId, rowStyle.scale);
    const regionX = spriteX + layout.left * SPRITE_SCALE + (i % 2) * half;
    const total = units * goods.w + (units - 1) * rowStyle.gap;
    const startX = Math.round(regionX + (half - total) / 2);
    const y = Math.round(spriteY + board * SPRITE_SCALE - rowStyle.lift - goods.h);
    for (let u = 0; u < units; u += 1) {
      drawGoodsSprite(ctx, assets, slot.productId, startX + u * (goods.w + rowStyle.gap), y, rowStyle.scale);
    }
  });
}

/** Покупатель: тень и персонаж, как у игрока. */
/** Сотрудник: идёт (с коробкой — иконка над головой, без счётчика) или сидит за кассой. */
function staffDrawable(member, seat, alpha, width) {
  if (seat) return { sortY: seat.sortY, draw: (ctx, assets, cam) => drawSeated(ctx, assets, member, seat, cam, width) };
  const cx = member.prevX + (member.x - member.prevX) * alpha;
  const cy = member.prevY + (member.y - member.prevY) * alpha;
  return {
    sortY: cy,
    draw: (ctx, assets, cam) => {
      drawPlayer(ctx, assets, member, cx, cy, cam);
      if (member.carrying) drawCarriedIcon(ctx, assets, member.carrying, Math.round(cx) - cam.x, Math.round(cy) - cam.y - HEAD_OFFSET, width, false);
    },
  };
}

/** Подпись сотрудника над головой; у несущего коробку — над иконкой коробки. */
function drawStaffLabel(ctx, assets, member, scene, alpha, cam, ts, width) {
  const seatedAt = member.seatedAt && scene.objects.find((o) => o.id === member.seatedAt);
  const seat = seatedAt ? cashierSeat(seatedAt, ts) : null;
  const x = seat ? seat.x : member.prevX + (member.x - member.prevX) * alpha;
  const y = seat ? seat.footY : member.prevY + (member.y - member.prevY) * alpha;
  const lift = member.carrying ? STAFF_CARRY_LIFT : 0;
  drawUiLabel(ctx, assets.atlas, staffLabel(member), Math.round(x) - cam.x, Math.round(y) - cam.y - HEAD_OFFSET - lift, width, STAFF_LABEL_COLOR);
}

/**
 * Другие игроки в этой сцене (этап 14а): фигурка в виде сотрудника (те же поля) и стул кассы, если он за ней.
 * @returns {{ figure: object, seat: object | null, nickname: string }[]}
 */
function otherPlayers(game, scene, ts) {
  const own = game.focusSession;
  const result = [];
  for (const session of game.sessionList ?? []) {
    const p = session.player;
    if (session === own || p.sceneId !== scene.id) continue;
    const seatObject = session.cashier && scene.objects.find((o) => o.id === session.cashier.checkoutId);
    const figure = {
      x: p.x, y: p.y, prevX: p.prevX, prevY: p.prevY, skin: p.skin, direction: p.direction,
      walkDistance: p.walkDistance, isMoving: p.isMoving, carrying: session.carrying,
    };
    result.push({ id: session.id, figure, seat: seatObject ? cashierSeat(seatObject, ts) : null, nickname: session.nickname, offline: session.offline });
  }
  return result;
}

/**
 * Никнейм над другим игроком; у несущего предмет — над иконкой. Цвет ВРЕМЕННО.
 * @returns {{ x: number, y: number } | null} середина и верх надписи — для облачка чата
 */
function drawPlayerName(ctx, assets, { figure, seat, nickname, offline }, alpha, cam, width) {
  if (!nickname) return null;
  const x = Math.round(seat ? seat.x : figure.prevX + (figure.x - figure.prevX) * alpha) - cam.x;
  const y = Math.round(seat ? seat.footY : figure.prevY + (figure.y - figure.prevY) * alpha) - cam.y - HEAD_OFFSET - (figure.carrying && !seat ? STAFF_CARRY_LIFT : 0);
  if (!offline) {
    const label = drawUiLabel(ctx, assets.atlas, nickname, x, y, width, PLAYER_NAME_COLOR);
    return { x, y: label.y };
  }
  // Под никнеймом — «нет связи» (этап 14б).
  const below = drawUiLabel(ctx, assets.atlas, OFFLINE_LABEL, x, y, width, OFFLINE_LABEL_COLOR);
  const label = drawUiLabel(ctx, assets.atlas, nickname, x, below.y - 1, width, PLAYER_NAME_COLOR);
  return { x, y: label.y };
}

/** Облачко чата: символов в строке и строк. ВРЕМЕННО. */
const BUBBLE_LINE = 22;
const BUBBLE_LINES = 3;

/**
 * Текст облачка по строкам: перенос по словам, длинное слово режется; больше 3 строк — многоточие.
 * @returns {string[]}
 */
export function wrapBubble(text, perLine = BUBBLE_LINE, maxLines = BUBBLE_LINES) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = [...word];
    while (rest.length > 0) {
      const room = perLine - [...line].length - (line ? 1 : 0);
      if (rest.length <= room) {
        line = line ? `${line} ${rest.join('')}` : rest.join('');
        rest = [];
      } else if (line) {
        lines.push(line);
        line = '';
      } else {
        lines.push(rest.slice(0, perLine).join(''));
        rest = rest.slice(perLine);
      }
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = [...kept[maxLines - 1]];
  kept[maxLines - 1] = `${last.slice(0, perLine - 1).join('')}…`;
  return kept;
}

/** Облачко чата над игроком (docs/09 §12): середина — centerX, низ — bottomY. ВРЕМЕННО: вид. */
function drawChatBubble(ctx, assets, text, centerX, bottomY, width) {
  const lines = wrapBubble(text);
  const w = Math.max(...lines.map((l) => [...l].length)) * 8 + 12;
  const h = lines.length * 10 + 8;
  const x = Math.max(2, Math.min(width - w - 2, Math.round(centerX - w / 2)));
  const y = Math.max(2, Math.round(bottomY - h));
  drawUiBox(ctx, assets.atlas, x, y, w, h);
  lines.forEach((line, i) => drawPixelText(ctx, line, x + 6, y + 4 + i * 10, UI_TEXT_COLOR, null));
}

/** Обернуть рисование: полупрозрачно. */
function withAlpha(draw, value) {
  return (ctx, ...args) => {
    const previous = ctx.globalAlpha;
    ctx.globalAlpha = previous * value;
    try {
      draw(ctx, ...args);
    } finally {
      ctx.globalAlpha = previous;
    }
  };
}

const PLAYER_NAME_COLOR = '#2f855a';
/** Игрок без связи: прозрачность и подпись. ВРЕМЕННО: значения прозрачности и цвета. */
const OFFLINE_ALPHA = 0.5;
const OFFLINE_LABEL = 'нет связи';
const OFFLINE_LABEL_COLOR = '#8a8f98';

/** Цвет подписи сотрудника и подъём над иконкой коробки. ВРЕМЕННО. */
const STAFF_LABEL_COLOR = '#2b6cb0';
const STAFF_CARRY_LIFT = 24;

function customerDrawable(customer, alpha) {
  const cx = customer.prevX + (customer.x - customer.prevX) * alpha;
  const cy = customer.prevY + (customer.y - customer.prevY) * alpha;
  return {
    sortY: cy,
    draw: (ctx, assets, cam) => drawPlayer(ctx, assets, customer, cx, cy, cam),
  };
}

/**
 * Геометрия кассы в пикселях текстуры (измерено по атласу): длинная лента слева, короткая справа;
 * belt — линия, на которой стоят товары и пакет.
 */
const CHECKOUT_LAYOUT = {
  longBelt: [3, 30],
  shortBelt: [50, 62],
  belt: 22,
  // Стул кассира: столбцы 34–45 (центр 40), спинка — ряды 0–10. Перед стулом монитор (ряды 11–20),
  // кассир сидит за ним: видно только то, что выше монитора (пользователь 2026-12-07).
  seat: { x: 40, feet: 25, monitorTop: 11 },
};

/** Где рисовать сидящего кассира (мировые px): центр стула, линия ног, верх монитора (ниже — не видно). */
function cashierSeat(object, ts) {
  const type = EQUIPMENT_TYPES[object.type];
  const { w, h } = atlasSpriteSize(type.sprite);
  const bottom = (object.row + 1) * ts;
  const left = object.col * ts + (type.cols * ts - w) / 2;
  const top = bottom - h;
  const { x, feet, monitorTop } = CHECKOUT_LAYOUT.seat;
  return {
    x: left + x * SPRITE_SCALE,
    footY: top + feet * SPRITE_SCALE,
    clipY: top + monitorTop * SPRITE_SCALE,
    sortY: bottom + 0.25, // после кассы, до товаров на ленте
  };
}

/** Сидящий кассир: кадр стойки (отдельной текстуры сидения нет), ниже верха монитора обрезан, без тени. */
function drawSeated(ctx, assets, player, seat, cam, width) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, Math.round(seat.clipY) - cam.y);
  ctx.clip();
  drawCharacter(ctx, assets, player.skin, 'down', walkFrame(0, false), Math.round(seat.x) - cam.x, Math.round(seat.footY) - cam.y);
  ctx.restore();
}
/** Масштаб товаров на ленте. ВРЕМЕННО (размер пакета и товаров на кассе не задан). */
const BELT_GOODS_SCALE = 0.75;

/**
 * Обслуживание на кассе (пользователь 2026-12-07): товары покупателя лежат на длинной ленте и при
 * сканировании исчезают; пакет появляется на короткой ленте, когда покупатель выложил первый товар; после оплаты исчезает.
 */
function checkoutGoodsDrawable(object, customer, ts) {
  const type = EQUIPMENT_TYPES[object.type];
  const bottom = (object.row + 1) * ts;
  return {
    sortY: bottom + 0.5,
    draw: (ctx, assets, cam) => {
      if (!customer) return;
      const { w, h } = atlasSpriteSize(type.sprite);
      const dx = object.col * ts + (type.cols * ts - w) / 2 - cam.x;
      const dy = bottom - h - cam.y;
      const beltY = dy + CHECKOUT_LAYOUT.belt * SPRITE_SCALE;
      const items = customer.basket.slice(customer.scanned);
      if (items.length > 0) {
        const [from, to] = CHECKOUT_LAYOUT.longBelt.map((v) => dx + v * SPRITE_SCALE);
        const widths = items.map((it) => goodsSpriteSize(it.productId, BELT_GOODS_SCALE).w);
        const step = Math.min(Math.max(...widths) + 1, (to - from - widths[widths.length - 1]) / Math.max(1, items.length - 1));
        items.forEach((it, i) => {
          const size = goodsSpriteSize(it.productId, BELT_GOODS_SCALE);
          drawGoodsSprite(ctx, assets, it.productId, Math.round(from + i * step), Math.round(beltY - size.h), BELT_GOODS_SCALE);
        });
      }
      // Пакет — на короткой ленте, как только покупатель выложил товар (пользователь 2026-12-07).
      if (customer.basket.length > 0) {
        const bag = atlasSpriteSize('bag');
        const [from, to] = CHECKOUT_LAYOUT.shortBelt.map((v) => dx + v * SPRITE_SCALE);
        drawAtlasSprite(ctx, assets, 'bag', Math.round((from + to - bag.w) / 2), Math.round(beltY - bag.h));
      }
    },
  };
}

/** За кассой: над головой E — сканировать (если есть покупатель) и Q — выйти; сколько отсканировано. */
function drawCashierHints(ctx, assets, game, footX, footY, ui, width) {
  const headY = footY - HEAD_OFFSET;
  const customer = game.customers.serviceAt(game.cashier.checkoutId);
  const keys = customer ? [ui.interactLabel ?? 'E', ui.dropLabel ?? 'Q'] : [ui.dropLabel ?? 'Q'];
  keys.forEach((label, i) => drawUiKey(ctx, assets.atlas, label, footX - ((keys.length - 1) * 20) / 2 + i * 20, headY));
  const text = customer ? `Товар ${customer.scanned + 1}/${customer.basket.length}` : 'Нет покупателя';
  drawUiLabel(ctx, assets.atlas, text, footX, headY - 20, width);
}

function drawPlayer(ctx, assets, player, px, py, cam) {
  const footX = Math.round(px) - cam.x;
  const footY = Math.round(py) - cam.y;
  if (shadowsOn) {
    const shadow = atlasSpriteSize('shadow');
    drawAtlasSprite(ctx, assets, 'shadow', footX - shadow.w / 2, footY - SHADOW_OFFSET_Y);
  }
  drawCharacter(
    ctx,
    assets,
    player.skin,
    player.direction,
    walkFrame(player.walkDistance, player.isMoving),
    footX,
    footY,
  );
}
