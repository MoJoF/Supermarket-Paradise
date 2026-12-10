// Сведения о сборке (этап 17а). В исходниках — разработка; `npm run build` переписывает этот файл в dist/:
// release: true, version — хеш содержимого файлов игры (он же версия кэша service worker).
// В сборке отладочные параметры адреса выключены (S17а-2а), service worker берёт файлы из кэша (S17а-1а).
// server (17д) — адрес игрового сервера из `npm run build -- --server wss://…`; пусто — тот же компьютер, порт 8081.

export const BUILD = Object.freeze({ release: false, version: 'dev', server: '' });
