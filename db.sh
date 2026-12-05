#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p .state
export PGHOST="$PWD/.state" PGPORT=54672 PGDATABASE=labpass PGUSER="$(id -un)"
export PGDATA="$PGHOST/cluster"
if [ "${1:-}" = stop ]; then exec pg_ctl -D "$PGDATA" stop -m fast; fi
if [ ! -f "$PGDATA/PG_VERSION" ]; then
  initdb --no-locale --encoding=UTF8 --auth-local=peer --auth-host=reject -D "$PGDATA" > .state/init.log
  printf "\nlisten_addresses = ''\nport = 54672\nunix_socket_directories = '%s'\ntimezone = 'Asia/Bishkek'\n" "$PGHOST" >> "$PGDATA/postgresql.conf"
fi
if ! pg_ctl -D "$PGDATA" status >/dev/null; then pg_ctl -D "$PGDATA" -l "$PGHOST/server.log" start; fi
if ! psql -X -d postgres -Atc "SELECT datname FROM pg_database WHERE datname='labpass'" | grep -qx labpass; then createdb labpass; fi
if [ -z "$(psql -XAtc "SELECT to_regclass('public.people')")" ]; then
  psql -X -v ON_ERROR_STOP=1 -1 -f sql/schema.sql -f sql/sample.sql
fi
if [ "$#" -gt 0 ]; then exec "$@"; fi
