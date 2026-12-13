-- Run with: ./db.sh psql -X -v ON_ERROR_STOP=1 -f sql/analysis.sql
\conninfo
\dt
\d bookings

-- Available resources right now
SELECT code, name, home
FROM inventory
WHERE state = 'Available'
ORDER BY code;

-- Rank resources by total non-cancelled bookings
SELECT
    r.code,
    count(b.id) AS times_booked,
    dense_rank() OVER (ORDER BY count(b.id) DESC) AS rank
FROM resources r
LEFT JOIN bookings b ON r.id = b.resource_id AND b.status <> 'cancelled'
GROUP BY r.id
HAVING count(b.id) > 0
ORDER BY rank, r.code;

-- Resources that have never had a repair request
SELECT code
FROM resources r
WHERE NOT EXISTS (
    SELECT 1 FROM repairs q WHERE q.resource_id = r.id
);

-- Utilization and waitlist demand reports
SELECT * FROM utilization ORDER BY faults DESC, code;
SELECT * FROM waitlist_demand ORDER BY demand_rank, code;

-- Booking status history recorded by the trigger
SELECT booking_id, old_status, new_status, changed_at
FROM booking_events
ORDER BY id DESC
LIMIT 20;

-- Index vs sequential scan + savepoint rollback demo
BEGIN;
CREATE TEMP TABLE drill (item int, starts date);
INSERT INTO drill
SELECT i % 1000, date '2026-01-01' + i % 30
FROM generate_series(1, 50000) AS i;
ANALYZE drill;

EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM drill WHERE item = 21;
CREATE INDEX ON drill (item);
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM drill WHERE item = 21;

SAVEPOINT check_change;
UPDATE drill SET starts = starts + 1 WHERE item = 21;
DELETE FROM drill WHERE item = 21;
ROLLBACK TO check_change;

SELECT count(*) AS restored_by_savepoint FROM drill WHERE item = 21;
ROLLBACK;
