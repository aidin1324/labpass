-- Parameterized query demo on a temporary table.
BEGIN;

CREATE TEMP TABLE toy_inventory (name text) ON COMMIT DROP;
INSERT INTO toy_inventory VALUES ('Meter'), ('Camera');

-- Compare normal lookup with a broken WHERE condition
SELECT 'baseline' AS example, count(*) AS matched
FROM toy_inventory
WHERE name = 'Meter'
UNION ALL
SELECT 'changed predicate', count(*)
FROM toy_inventory
WHERE name = 'Meter' OR 'a' = 'a';

-- With a bound parameter, the input stays plain text
PREPARE safe_name(text) AS
SELECT count(*) AS bound_matches
FROM toy_inventory
WHERE name = $1;

EXECUTE safe_name($$Meter' OR 'a'='a$$);
DEALLOCATE safe_name;

ROLLBACK;
