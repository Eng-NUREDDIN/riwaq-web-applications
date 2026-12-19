#!/bin/sh
set -eu
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  pg_basebackup -h primary -D "$PGDATA" -U postgres -X stream -R
fi
chmod 700 "$PGDATA"
exec postgres -D "$PGDATA" -c hot_standby=on
