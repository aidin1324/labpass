# LabPass — Easy Defense Guide

## 1. Explain the project in 30 seconds
LabPass is a Flask + PostgreSQL app for a university lab. It tracks who can enter a lab, who booked a room or device, who is waiting in line for a busy slot, who currently has a device, and whether a device is broken. All core rules live directly in PostgreSQL across **8 normalized tables**, **2 triggers**, and **5 views**.

## 2. Explain the 8 tables & normalization (3NF / BCNF)
1. `people` — accounts (`student`, `staff`, `admin`).
2. `resources` — labs (store `room`) and devices (point to their home lab via `lab_id`).
3. `permissions` — `(person_id, lab_id)` pairs for student lab access.
4. `bookings` — half-open `tstzrange [start, end)` + status (`reserved`, `out`, `returned`, `cancelled`).
5. `booking_events` — audit log written automatically by a trigger every time a booking is created or changes status.
6. `waitlist` — FIFO queue for busy slots (`waiting`, `promoted`, `cancelled`).
7. `loans` — created only when a device is checked out (`booking_id` is PK, so max 1 checkout per booking).
8. `repairs` — fault reports, technician assignment, and open/start/close timestamps.

**How to explain normalization in 2 sentences:**
- Every fact is stored once in the table whose key owns it — no repeating columns (**1NF**), no partial dependencies on the composite key in `permissions` (**2NF**), and no transitive dependencies (**3NF/BCNF**): a device looks up its room through its home lab, a loan looks up its borrower through `bookings`, and live status/counts come from **5 SQL views** (`inventory`, `usage_log`, `maintenance`, `utilization`, `waitlist_demand`).

## 3. Explain the code in 3 lines
- **`sql/schema.sql`** — 8 tables, GiST exclusion constraint, partial unique indexes, 2 triggers (`parent_guard`, `booking_status_audit`), and 5 views.
- **`service.py`** — one short function per action (`create_booking`, `cancel_booking`, `join_waitlist`, `issue_device`, `return_device`, etc.) inside a DB transaction with `FOR UPDATE` row locks.
- **`app.py`** — 3 routes: `/` shows the tab, `/do/<action>` runs a service function and shows PostgreSQL errors nicely, `/report/<name>` exports CSV (`inventory`, `usage`, `maintenance`, `waitlist`).

## 4. Live demo flow (3 minutes)
Start `./Run.command` and sign in as `admin` before projecting.

1. **People:** register `mira` (student), `bek` (student), and `dana` (staff); grant both students access to `LAB-01`.
2. **Inventory:** add `EE-205` (Signal generator) in `LAB-01`, reserve the current hour for Mira.
3. **Waitlist + Trigger:** check the same slot -> it shows **Join waitlist** -> add Bek to the waitlist. Go to **Reservations**, cancel Mira's booking -> Bek is **automatically promoted** to `reserved`, and **Status history** (populated by the trigger) shows `new -> reserved`, `reserved -> cancelled`, and `new -> reserved` for Bek!
4. **Checkout & Repair:** check out Bek's device -> show location = Bek -> return it -> report a fault -> assign `dana` -> resolve.
5. **Reports:** show `utilization` + `waitlist_demand` (ranked with `dense_rank()`), download CSV, open `docs/model.svg`.
6. **SQL proof:** run `./db.sh psql -X -v ON_ERROR_STOP=1 -f sql/input_boundary.sql` to show bound parameters stop SQL injection.

## 5. Short answers to common questions
- **How do you stop double bookings?**
  `bookings.slot` is a half-open range `[start, end)` with `EXCLUDE USING gist (resource_id WITH =, slot WITH &&) WHERE (status IN ('reserved', 'out'))`. Back-to-back slots (`10:00–11:00`, `11:00–12:00`) work, while overlaps fail even at the exact same millisecond.
- **How does waitlist promotion stay safe under concurrency?**
  `cancel_booking()` locks the resource row with `FOR UPDATE`, cancels the booking, locks waiting rows in FIFO order (`ORDER BY created_at, id FOR UPDATE`), checks lab access and remaining overlaps, inserts the new booking, and marks the waitlist row `promoted` — all in one transaction.
- **What does the trigger do?**
  `booking_status_audit` runs `AFTER INSERT OR UPDATE OF status ON bookings` and inserts `(booking_id, old_status, new_status)` into `booking_events`, so status history is guaranteed even if a booking changes via SQL directly.
- **Why separate `bookings` and `loans`?**
  A booking might be cancelled or never picked up. Keeping checkout fields in `loans` (PK = `booking_id`) avoids NULL columns on every booking and guarantees at most one checkout per booking.
- **Why use CTEs in `utilization`?**
  Joining `bookings` directly to `repairs` multiplies rows (e.g., 2 loans x 3 repairs = 6). Aggregating each table in its own CTE first keeps counts exact.
- **How do you verify backups?**
  `verify.sh` runs `pg_dump -Fc`, restores into a clean `labpass_verify` database, and verifies that all **8 tables** match by MD5 hash.
