CREATE EXTENSION btree_gist;

CREATE TABLE people (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    login varchar(48) NOT NULL UNIQUE CHECK (login = lower(login) AND login <> ''),
    name varchar(90) NOT NULL CHECK (btrim(name) <> ''),
    role text NOT NULL CHECK (role IN ('student', 'staff', 'admin')),
    password_hash text NOT NULL
);

CREATE TABLE resources (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code varchar(32) NOT NULL UNIQUE CHECK (code = upper(code) AND code <> ''),
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    kind text NOT NULL CHECK (kind IN ('lab', 'device')),
    lab_id int REFERENCES resources,
    room varchar(50),
    CHECK (
        (kind = 'lab' AND lab_id IS NULL AND room IS NOT NULL AND btrim(room) <> '')
        OR (kind = 'device' AND lab_id IS NOT NULL AND room IS NULL)
    )
);

-- Keep devices attached to actual labs and prevent switching a lab into a device.
CREATE FUNCTION check_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.kind <> OLD.kind THEN
        RAISE EXCEPTION 'Resource type cannot change';
    END IF;
    IF NEW.lab_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM resources WHERE id = NEW.lab_id AND kind = 'lab'
    ) THEN
        RAISE EXCEPTION 'Device needs a lab' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER parent_guard
    BEFORE INSERT OR UPDATE ON resources
    FOR EACH ROW EXECUTE FUNCTION check_parent();

CREATE TABLE permissions (
    person_id int REFERENCES people,
    lab_id int REFERENCES resources,
    PRIMARY KEY (person_id, lab_id)
);

CREATE TABLE bookings (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resource_id int NOT NULL REFERENCES resources,
    person_id int NOT NULL REFERENCES people,
    -- Half-open interval [start, end) so back-to-back slots do not collide.
    slot tstzrange NOT NULL CHECK (
        NOT isempty(slot)
        AND lower_inc(slot)
        AND NOT upper_inc(slot)
        AND NOT lower_inf(slot)
        AND NOT upper_inf(slot)
    ),
    status text NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'out', 'returned', 'cancelled')),
    EXCLUDE USING gist (resource_id WITH =, slot WITH &&)
        WHERE (status IN ('reserved', 'out'))
);

CREATE UNIQUE INDEX one_checkout
    ON bookings (resource_id)
    WHERE status = 'out';

CREATE INDEX booking_history
    ON bookings (person_id, lower(slot) DESC);

-- Audit log populated automatically whenever a booking is created or changes status.
CREATE TABLE booking_events (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_id int NOT NULL REFERENCES bookings ON DELETE CASCADE,
    old_status text CHECK (old_status IS NULL OR old_status IN ('reserved', 'out', 'returned', 'cancelled')),
    new_status text NOT NULL CHECK (new_status IN ('reserved', 'out', 'returned', 'cancelled')),
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX booking_events_lookup
    ON booking_events (booking_id, id);

CREATE FUNCTION log_booking_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO booking_events (booking_id, old_status, new_status)
        VALUES (NEW.id, NULL, NEW.status);
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO booking_events (booking_id, old_status, new_status)
        VALUES (NEW.id, OLD.status, NEW.status);
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER booking_status_audit
    AFTER INSERT OR UPDATE OF status ON bookings
    FOR EACH ROW EXECUTE FUNCTION log_booking_status();

-- FIFO queue for busy slots; cancelling a booking promotes the first eligible entry.
CREATE TABLE waitlist (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resource_id int NOT NULL REFERENCES resources,
    person_id int NOT NULL REFERENCES people,
    slot tstzrange NOT NULL CHECK (
        NOT isempty(slot)
        AND lower_inc(slot)
        AND NOT upper_inc(slot)
        AND NOT lower_inf(slot)
        AND NOT upper_inf(slot)
    ),
    status text NOT NULL DEFAULT 'waiting'
        CHECK (status IN ('waiting', 'promoted', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX one_waitlist_entry
    ON waitlist (resource_id, person_id, slot)
    WHERE status = 'waiting';

CREATE INDEX waitlist_queue
    ON waitlist (resource_id, created_at, id)
    WHERE status = 'waiting';

CREATE TABLE loans (
    booking_id int PRIMARY KEY REFERENCES bookings,
    issued_by int NOT NULL REFERENCES people,
    issued_at timestamptz NOT NULL DEFAULT now(),
    received_by int REFERENCES people,
    returned_at timestamptz,
    CHECK ((returned_at IS NULL) = (received_by IS NULL)),
    CHECK (returned_at >= issued_at)
);

CREATE TABLE repairs (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resource_id int NOT NULL REFERENCES resources,
    problem varchar(250) NOT NULL CHECK (btrim(problem) <> ''),
    reporter int NOT NULL REFERENCES people,
    assigned_to int REFERENCES people,
    opened_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    closed_at timestamptz,
    CHECK ((started_at IS NULL) = (assigned_to IS NULL)),
    CHECK (closed_at IS NULL OR (started_at IS NOT NULL AND closed_at >= started_at))
);

CREATE UNIQUE INDEX one_open_repair
    ON repairs (resource_id)
    WHERE closed_at IS NULL;

CREATE VIEW inventory AS
SELECT
    r.*,
    coalesce(r.room, lab.room) AS home,
    CASE
        WHEN q.started_at IS NOT NULL THEN 'Repair bench'
        WHEN p.id IS NOT NULL THEN p.name
        ELSE coalesce(r.room, lab.room)
    END AS location,
    CASE
        WHEN q.started_at IS NOT NULL THEN 'In repair'
        WHEN q.id IS NOT NULL THEN 'Fault'
        WHEN b.id IS NOT NULL THEN 'On loan'
        WHEN EXISTS (
            SELECT 1 FROM bookings x
            WHERE x.resource_id = r.id
              AND x.status = 'reserved'
              AND x.slot @> now()
        ) THEN 'Reserved'
        ELSE 'Available'
    END AS state
FROM resources r
LEFT JOIN resources lab ON lab.id = r.lab_id
LEFT JOIN bookings b ON b.resource_id = r.id AND b.status = 'out'
LEFT JOIN people p ON p.id = b.person_id
LEFT JOIN repairs q ON q.resource_id = r.id AND q.closed_at IS NULL;

CREATE VIEW usage_log AS
SELECT
    b.id,
    r.code,
    r.name,
    r.kind,
    b.resource_id,
    b.person_id,
    p.name AS borrower,
    lower(slot) AS begins,
    upper(slot) AS ends,
    b.status,
    l.issued_at,
    l.returned_at,
    issuer.name AS issuer,
    receiver.name AS receiver
FROM bookings b
JOIN resources r ON r.id = b.resource_id
JOIN people p ON p.id = b.person_id
LEFT JOIN loans l ON l.booking_id = b.id
LEFT JOIN people issuer ON issuer.id = l.issued_by
LEFT JOIN people receiver ON receiver.id = l.received_by;

CREATE VIEW maintenance AS
SELECT
    q.*,
    r.code,
    r.name,
    p.name AS technician,
    CASE
        WHEN closed_at IS NOT NULL THEN 'Resolved'
        WHEN started_at IS NOT NULL THEN 'In progress'
        ELSE 'Open'
    END AS stage
FROM repairs q
JOIN resources r ON q.resource_id = r.id
LEFT JOIN people p ON q.assigned_to = p.id;

CREATE VIEW utilization AS
WITH totals AS (
    SELECT
        resource_id,
        count(*) FILTER (WHERE status = 'reserved') AS reservations,
        count(issued_at) AS checkouts,
        count(returned_at) AS returns
    FROM bookings b
    LEFT JOIN loans l ON l.booking_id = b.id
    GROUP BY resource_id
),
faults AS (
    SELECT
        resource_id,
        count(*) AS malfunctions,
        count(closed_at) AS fixed
    FROM repairs
    GROUP BY resource_id
)
SELECT
    r.code,
    r.name,
    r.state,
    coalesce(t.reservations, 0) AS reserved,
    coalesce(t.checkouts, 0) AS checkouts,
    coalesce(t.returns, 0) AS returns,
    coalesce(f.malfunctions, 0) AS faults,
    coalesce(f.fixed, 0) AS resolved
FROM inventory r
LEFT JOIN totals t ON t.resource_id = r.id
LEFT JOIN faults f ON f.resource_id = r.id;

CREATE VIEW waitlist_demand AS
SELECT
    r.code,
    r.name,
    count(w.id) AS total_requests,
    count(*) FILTER (WHERE w.status = 'waiting') AS waiting_now,
    count(*) FILTER (WHERE w.status = 'promoted') AS promoted,
    dense_rank() OVER (ORDER BY count(w.id) DESC) AS demand_rank
FROM resources r
JOIN waitlist w ON w.resource_id = r.id
GROUP BY r.id, r.code, r.name;
