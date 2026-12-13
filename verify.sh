#!/bin/sh
set -eu
if [ "${PGDATABASE:-}" != labpass ]; then exec ./db.sh ./verify.sh; fi
umask 077
dst=".state/backup-$(date +%Y%m%d-%H%M%S).dump"
pg_dump -Fc -f "$dst"
printf 'Saved %s\n' "$dst"
createdb labpass_verify
trap 'dropdb labpass_verify' EXIT
pg_restore -e --no-owner --no-acl -d labpass_verify "$dst"
export LC_ALL=C
for t in people permissions resources bookings booking_events waitlist loans repairs; do
  cmp1=$(psql -XAtc "SELECT md5(coalesce(string_agg(row_to_json(x)::text,',' ORDER BY row_to_json(x)::text),'')) FROM $t x")
  cmp2=$(psql -XAt -d labpass_verify -c "SELECT md5(coalesce(string_agg(row_to_json(x)::text,',' ORDER BY row_to_json(x)::text),'')) FROM $t x")
  [ "$cmp1" = "$cmp2" ] && [ -n "$cmp1" ] || exit 1
  echo "Restored $t OK"
done
psql -X -v ON_ERROR_STOP=1 -q <<'SQL'
BEGIN;
\copy (SELECT code,name,kind,room,lab_id FROM resources ORDER BY code) TO '.state/inventory.csv' CSV HEADER
CREATE TEMP TABLE incoming AS SELECT code,name,kind,room,lab_id FROM resources WITH NO DATA;
\copy incoming FROM '.state/inventory.csv' CSV HEADER
SELECT count(*) AS imported FROM incoming;
ROLLBACK;
SQL
