#!/bin/sh
# Резервная копия снимков магазинов (этап 17д, BACKUP_POLICY): архив тома раз в сутки (cron), хранится 7 дней.
#   sh /opt/supermarket-paradise/deploy/backup.sh
# Восстановление — docs/DEPLOYMENT_GUIDE.md, «Восстановление снимков».
set -eu
DIR=/opt/backups/supermarket-paradise
mkdir -p "$DIR"
docker run --rm -v supermarket-paradise_game-data:/data:ro -v "$DIR":/backup alpine \
  tar czf "/backup/shops-$(date +%Y-%m-%d).tar.gz" -C /data .
find "$DIR" -name 'shops-*.tar.gz' -mtime +6 -delete
echo "$(date '+%F %T') копия: $(ls -1 "$DIR" | wc -l) архивов в $DIR"
