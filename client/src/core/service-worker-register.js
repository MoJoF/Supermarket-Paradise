// Регистрация Service Worker для PWA. Работает только в безопасном контексте
// (https или localhost); иначе игра просто запускается без офлайн-кэша.
//
// Сборка (этап 17а, S17а-1а): новая версия скачивается в фоне и ждёт. Когда она готова, onUpdateReady сообщает
// главному меню («Доступна новая версия»); applyUpdate включает её и перезагружает страницу.

import { reportError } from './error-reporter.js';
import { BUILD } from './build-info.js';

/** @param {{ onUpdateReady?: () => void }} [options] */
export async function registerServiceWorker({ onUpdateReady = () => {} } = {}) {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register('./service-worker.js');
    if (!BUILD.release) return;
    // Без controller это первая установка, а не обновление: игра и так из новой версии.
    const notify = () => {
      if (registration.waiting && navigator.serviceWorker.controller) onUpdateReady();
    };
    notify();
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed') notify();
      });
    });
  } catch (error) {
    reportError('service-worker', error);
  }
}

/** Включить скачанную версию и перезагрузить страницу («Обновить» в главном меню). */
export async function applyUpdate() {
  const registration = await navigator.serviceWorker?.getRegistration();
  if (!registration?.waiting) {
    window.location.reload();
    return;
  }
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  registration.waiting.postMessage({ type: 'skip-waiting' });
}
