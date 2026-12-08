// Централизованная загрузка графики (ASSET_PIPELINE §15): загрузка один раз, кэш, ссылки системам.
// Отсутствующий ресурс не роняет игру: вместо него рисуется заметная заглушка.

import { reportError } from '../core/error-reporter.js';
import { SHEET_FILES } from './sprite-catalog.js';

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    image.src = url;
  });
}

/**
 * Загружает все листы. Ошибка одного файла не отменяет остальные.
 * @param {{ onProgress?: () => void }} [options]  onProgress — после каждого листа, загруженного или нет (экран загрузки, этап 17б)
 * @returns {Promise<Record<string, HTMLImageElement | undefined>>}
 */
export async function loadAssets({ onProgress = () => {} } = {}) {
  const entries = await Promise.all(
    Object.entries(SHEET_FILES).map(async ([key, url]) => {
      try {
        return [key, await loadImage(url)];
      } catch (error) {
        reportError('assets', error);
        return [key, undefined];
      } finally {
        onProgress();
      }
    }),
  );
  return Object.fromEntries(entries);
}
