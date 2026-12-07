// Регистрация Service Worker для PWA. Работает только в безопасном контексте
// (https или localhost); иначе игра просто запускается без офлайн-кэша.

import { reportError } from './error-reporter.js';

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./service-worker.js');
  } catch (error) {
    reportError('service-worker', error);
  }
}
