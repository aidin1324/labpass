# LabPass

A **Flask + PostgreSQL** web app for university lab reservations, equipment checkouts, waitlists, and repair tracking — built as the final project for the AUCA Databases course.

## What it does
- Tracks which students have access to which lab.
- Lets users book a lab room or a device for a time slot.
- Prevents double bookings directly in PostgreSQL (`EXCLUDE USING gist`).
- Lets users join a **FIFO waitlist** when a slot is busy — cancelling a booking automatically promotes the next eligible person in the same transaction.
- Records every booking status change automatically with a **PostgreSQL trigger** (`booking_events`).
- Tracks device checkouts, returns, and repairs, and exports CSV reports.

## Links
- [ER diagram](docs/model.svg) ([source](docs/model.dot))
- [SQL schema](sql/schema.sql)
- [SQL analysis queries](sql/analysis.sql)
- [Presentation](presentation/index.html) (open in any browser)
- [Defense notes](docs/defense.md)
- [Oracle University progress & certificate (19h 06m)](docs/oracle-university-certificate-19h06.pdf)

## Quick start
Needs macOS or Linux, Python 3.11+, and PostgreSQL (`btree_gist` included).

```sh
./Run.command
```

This creates `.venv`, initializes a local PostgreSQL cluster in `.state/`, loads 2 sample labs and 4 devices, prints the `admin` password, and opens `http://127.0.0.1:5181/`.

- Open SQL shell: `./db.sh psql -X`
- Stop PostgreSQL: `./db.sh stop`

## Roles
- **Student:** search allowed labs, reserve or join waitlist for self, cancel own pending requests, see own history.
- **Staff:** manage labs/devices, check out and return devices, handle repairs, download CSV reports.
- **Admin:** all staff actions + register users and grant/revoke lab access.

## Database design & normalization (3NF / BCNF)

![ER diagram](docs/model.svg)

Eight normalized tables in [sql/schema.sql](sql/schema.sql):
1. `people` — user accounts and roles (`student`, `staff`, `admin`).
2. `resources` — labs (with `room`) and devices (linked to their home lab via `lab_id`).
3. `permissions` — composite key `(person_id, lab_id)` granting lab access.
4. `bookings` — half-open time slots `tstzrange [start, end)` and status (`reserved`, `out`, `returned`, `cancelled`).
5. `booking_events` — immutable audit history populated automatically by a trigger whenever a booking is inserted or changes status.
6. `waitlist` — FIFO queue for busy slots; cancelling a booking promotes the earliest eligible waiting request in the same transaction.
7. `loans` — 1-to-1 handoff record (`booking_id` is PK), storing who issued and received a device.
8. `repairs` — fault reports and technician assignment.

Why it satisfies **3NF / BCNF**:
- **1NF:** every column is atomic (no repeating groups or comma-separated lists).
- **2NF:** in `permissions(person_id, lab_id)`, no non-key attribute depends on only part of the composite key.
- **3NF / BCNF:** no transitive dependencies — a device gets its room from its home lab (`resources.lab_id`), a loan gets its borrower and device from `bookings`, and live status/totals are computed by **5 SQL views** (`inventory`, `usage_log`, `maintenance`, `utilization`, `waitlist_demand`) instead of duplicated status columns.

Key PostgreSQL features used:
- **Exclusion constraint:** `EXCLUDE USING gist (resource_id WITH =, slot WITH &&) WHERE (status IN ('reserved', 'out'))` — allows back-to-back slots (`10:00–11:00` and `11:00–12:00`) while blocking overlaps even under concurrent requests.
- **Partial unique indexes:** `one_checkout`, `one_open_repair`, and `one_waitlist_entry`.
- **Triggers:** `parent_guard` (devices must belong to a lab) and `booking_status_audit` (logs every status transition to `booking_events`).
- **Transactions & row locks:** `FOR UPDATE` locks coordinate bookings, revocations, checkouts, and automatic waitlist promotion atomically.
- **Window functions & CTEs:** `dense_rank() OVER (...)` in `waitlist_demand` and `sql/analysis.sql`, plus separate CTEs in `utilization` to avoid join multiplication.

## Project files
- `sql/schema.sql` — 8 tables, constraints, 2 triggers, and 5 views.
- `service.py` — small transactional functions for each action (`create_booking`, `cancel_booking`, `join_waitlist`, `issue_device`, `return_device`, etc.).
- `app.py` — 3 Flask routes: `/` (pages), `/do/<action>` (forms), `/report/<name>` (CSV exports).
- `templates/` & `static/` — server-rendered HTML templates and CSS.
- `presentation/` — standalone browser presentation and booking-rules simulator.

## SQL checks & backup
```sh
./db.sh psql -X -v ON_ERROR_STOP=1 -f sql/analysis.sql
./db.sh psql -X -v ON_ERROR_STOP=1 -f sql/input_boundary.sql
./db.sh ./verify.sh
```

- `sql/analysis.sql` — window ranking, `waitlist_demand`, `booking_events` history, index vs. full scan (`EXPLAIN ANALYZE` on 50,000 rows), and `SAVEPOINT` rollback.
- `sql/input_boundary.sql` — shows why bound parameters prevent SQL injection.
- `verify.sh` — dumps the DB (`pg_dump -Fc`), restores into a fresh `labpass_verify` DB, checks MD5 hashes of all **8 tables**, and checks CSV export/import.

## Oracle University certificate
Completed **19h 06m** (1,146 minutes) of Oracle University training (24 courses, 158 videos) and earned **Oracle AI Database Certified Foundations Associate** (21 Dec 2026): [docs/oracle-university-certificate-19h06.pdf](docs/oracle-university-certificate-19h06.pdf).
