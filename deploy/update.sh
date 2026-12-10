#!/bin/sh
# Обновление игрового сервера на VPS (этап 17д). Запуск: sh /opt/supermarket-paradise/deploy/update.sh [коммит]
#   без аргумента — последняя версия ветки main с GitHub;
#   с коммитом — откат на эту версию (например, sh deploy/update.sh 2313801). Вернуться к main — без аргумента.
# Снимки магазинов лежат в томе и не теряются; при остановке сервер сам сохраняет комнаты (технический перезапуск).
set -eu
cd "$(dirname "$0")/.."
git fetch --quiet origin
if [ "${1:-}" != "" ]; then
  git checkout --quiet --detach "$1"
else
  git checkout --quiet main
  git pull --quiet --ff-only origin main
fi
echo "Версия: $(git log --oneline -1)"
docker compose -f deploy/docker-compose.yml up -d --build
docker image prune -f > /dev/null
docker compose -f deploy/docker-compose.yml ps
