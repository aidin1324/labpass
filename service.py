"""Transactional lab operations. Each call runs inside the caller's DB transaction."""

from datetime import datetime
from zoneinfo import ZoneInfo

from werkzeug.security import generate_password_hash

TZ = ZoneInfo("Asia/Bishkek")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def when(value):
    return datetime.strptime(value, "%Y-%m-%dT%H:%M").replace(tzinfo=TZ)


def _fetch_one(conn, sql, *args):
    row = conn.execute(sql, args).fetchone()
    require(row, "Record missing or already changed.")
    return row


def _field(data, key):
    text = data.get(key, "").strip()
    require(text, "Complete all fields.")
    return text


def _is_staff(user):
    return user["role"] in ("staff", "admin")


def _has_lab_access(conn, person_id, resource_id):
    return bool(
        conn.execute(
            """
            SELECT 1
            FROM people p
            JOIN resources r ON r.id = %s
            WHERE p.id = %s
              AND (
                  p.role IN ('staff', 'admin')
                  OR EXISTS (
                      SELECT 1 FROM permissions
                      WHERE person_id = p.id
                        AND lab_id = coalesce(r.lab_id, r.id)
                  )
              )
            """,
            (resource_id, person_id),
        ).fetchone()
    )


def _check_lab_access(conn, person_id, resource_id):
    require(_has_lab_access(conn, person_id, resource_id), "Lab access required.")


def register_user(conn, user, data):
    require(user["role"] == "admin", "Admin access required.")
    require(data["role"] in ("staff", "student"), "Invalid role.")
    require(len(data["password"]) >= 10, "Use at least 10 password characters.")

    conn.execute(
        "INSERT INTO people (login, name, role, password_hash) VALUES (%s, %s, %s, %s)",
        (
            _field(data, "login").lower(),
            _field(data, "name"),
            data["role"],
            generate_password_hash(data["password"]),
        ),
    )
    return "Account created."


def grant_access(conn, user, data):
    require(user["role"] == "admin", "Admin access required.")
    person_id = int(data["person"])
    lab_id = int(data["lab"])

    _fetch_one(conn, "SELECT id FROM people WHERE id = %s AND role = 'student' FOR UPDATE", person_id)
    _fetch_one(conn, "SELECT id FROM resources WHERE id = %s AND kind = 'lab'", lab_id)
    conn.execute("INSERT INTO permissions VALUES (%s, %s)", (person_id, lab_id))
    return "Lab access granted."


def revoke_access(conn, user, data):
    require(user["role"] == "admin", "Admin access required.")
    person_id = int(data["person"])
    lab_id = int(data["lab"])

    _fetch_one(conn, "SELECT id FROM people WHERE id = %s AND role = 'student' FOR UPDATE", person_id)
    _fetch_one(conn, "SELECT id FROM resources WHERE id = %s AND kind = 'lab'", lab_id)
    conn.execute(
        "DELETE FROM permissions WHERE person_id = %s AND lab_id = %s",
        (person_id, lab_id),
    )
    conn.execute(
        """
        UPDATE bookings b
        SET status = 'cancelled'
        FROM resources r
        WHERE b.resource_id = r.id
          AND coalesce(r.lab_id, r.id) = %s
          AND b.person_id = %s
          AND b.status = 'reserved'
          AND upper(slot) > now()
        """,
        (lab_id, person_id),
    )
    conn.execute(
        """
        UPDATE waitlist w
        SET status = 'cancelled'
        FROM resources r
        WHERE w.resource_id = r.id
          AND coalesce(r.lab_id, r.id) = %s
          AND w.person_id = %s
          AND w.status = 'waiting'
        """,
        (lab_id, person_id),
    )
    return "Access revoked. Pending reservations and waitlist entries cancelled."


def add_resource(conn, user, data):
    require(_is_staff(user), "Staff access required.")
    kind = _field(data, "kind")
    is_lab = kind == "lab"

    conn.execute(
        "INSERT INTO resources (code, name, kind, room, lab_id) VALUES (%s, %s, %s, %s, %s)",
        (
            _field(data, "code").upper(),
            _field(data, "name"),
            kind,
            _field(data, "room") if is_lab else None,
            None if is_lab else int(_field(data, "lab")),
        ),
    )
    return "Inventory updated."


def create_booking(conn, user, data):
    resource_id = int(data["resource"])
    person_id = int(data["person"])
    require(_is_staff(user) or person_id == user["id"], "Reserve only for yourself.")

    _fetch_one(conn, "SELECT id FROM people WHERE id = %s FOR UPDATE", person_id)
    _fetch_one(conn, "SELECT id FROM resources WHERE id = %s FOR UPDATE", resource_id)
    _check_lab_access(conn, person_id, resource_id)

    open_repair = conn.execute(
        "SELECT 1 FROM repairs WHERE resource_id = %s AND closed_at IS NULL",
        (resource_id,),
    ).fetchone()
    require(not open_repair, "Unavailable during maintenance.")

    start_at = when(_field(data, "start"))
    end_at = when(_field(data, "end"))
    require(
        end_at > start_at and end_at > datetime.now(TZ),
        "Choose an increasing interval ending in the future.",
    )

    conn.execute(
        "INSERT INTO bookings (resource_id, person_id, slot) VALUES (%s, %s, tstzrange(%s, %s, '[)'))",
        (resource_id, person_id, start_at, end_at),
    )
    return "Reservation confirmed."


def _promote_next_waitlist(conn, resource_id, freed_slot):
    """Promote the earliest eligible waiting request that fits after a cancellation."""
    open_repair = conn.execute(
        "SELECT 1 FROM repairs WHERE resource_id = %s AND closed_at IS NULL",
        (resource_id,),
    ).fetchone()
    if open_repair:
        return False

    candidates = conn.execute(
        """
        SELECT id, person_id, slot
        FROM waitlist
        WHERE resource_id = %s
          AND status = 'waiting'
          AND slot && %s
          AND upper(slot) > now()
        ORDER BY created_at ASC, id ASC
        FOR UPDATE
        """,
        (resource_id, freed_slot),
    ).fetchall()

    for entry in candidates:
        if not _has_lab_access(conn, entry["person_id"], resource_id):
            continue
        still_busy = conn.execute(
            """
            SELECT 1 FROM bookings
            WHERE resource_id = %s
              AND status IN ('reserved', 'out')
              AND slot && %s
            """,
            (resource_id, entry["slot"]),
        ).fetchone()
        if still_busy:
            continue

        conn.execute(
            "INSERT INTO bookings (resource_id, person_id, slot) VALUES (%s, %s, %s)",
            (resource_id, entry["person_id"], entry["slot"]),
        )
        conn.execute(
            "UPDATE waitlist SET status = 'promoted' WHERE id = %s",
            (entry["id"],),
        )
        return True
    return False


def cancel_booking(conn, user, data):
    booking_id = int(data["id"])
    row = _fetch_one(
        conn,
        "SELECT resource_id, slot FROM bookings WHERE id = %s AND status = 'reserved'",
        booking_id,
    )
    _fetch_one(conn, "SELECT id FROM resources WHERE id = %s FOR UPDATE", row["resource_id"])

    _fetch_one(
        conn,
        """
        UPDATE bookings
        SET status = 'cancelled'
        WHERE id = %s
          AND status = 'reserved'
          AND (person_id = %s OR %s)
        RETURNING id
        """,
        booking_id,
        user["id"],
        _is_staff(user),
    )
    if _promote_next_waitlist(conn, row["resource_id"], row["slot"]):
        return "Reservation cancelled. Next waitlisted request promoted."
    return "Reservation cancelled."


def join_waitlist(conn, user, data):
    resource_id = int(data["resource"])
    person_id = int(data["person"])
    require(_is_staff(user) or person_id == user["id"], "Join waitlist only for yourself.")

    _fetch_one(conn, "SELECT id FROM people WHERE id = %s FOR UPDATE", person_id)
    _fetch_one(conn, "SELECT id FROM resources WHERE id = %s FOR UPDATE", resource_id)
    _check_lab_access(conn, person_id, resource_id)

    open_repair = conn.execute(
        "SELECT 1 FROM repairs WHERE resource_id = %s AND closed_at IS NULL",
        (resource_id,),
    ).fetchone()
    require(not open_repair, "Unavailable during maintenance.")

    start_at = when(_field(data, "start"))
    end_at = when(_field(data, "end"))
    require(
        end_at > start_at and end_at > datetime.now(TZ),
        "Choose an increasing interval ending in the future.",
    )

    conn.execute(
        "INSERT INTO waitlist (resource_id, person_id, slot) VALUES (%s, %s, tstzrange(%s, %s, '[)'))",
        (resource_id, person_id, start_at, end_at),
    )
    return "Added to waitlist. You will be promoted if the slot opens."


def leave_waitlist(conn, user, data):
    _fetch_one(
        conn,
        """
        UPDATE waitlist
        SET status = 'cancelled'
        WHERE id = %s
          AND status = 'waiting'
          AND (person_id = %s OR %s)
        RETURNING id
        """,
        int(data["id"]),
        user["id"],
        _is_staff(user),
    )
    return "Waitlist request cancelled."


def _lock_device_booking(conn, booking_id):
    ids = _fetch_one(conn, "SELECT resource_id, person_id FROM bookings WHERE id = %s", booking_id)
    _fetch_one(conn, "SELECT id FROM people WHERE id = %s FOR UPDATE", ids["person_id"])
    resource = _fetch_one(
        conn,
        "SELECT * FROM resources WHERE id = %s AND kind = 'device' FOR UPDATE",
        ids["resource_id"],
    )
    booking = _fetch_one(
        conn,
        "SELECT *, slot @> now() AS current FROM bookings WHERE id = %s FOR UPDATE",
        booking_id,
    )
    return resource, booking


def issue_device(conn, user, data):
    require(_is_staff(user), "Staff access required.")
    booking_id = int(data["id"])
    resource, booking = _lock_device_booking(conn, booking_id)

    _check_lab_access(conn, booking["person_id"], resource["id"])
    require(
        booking["status"] == "reserved" and booking["current"],
        "A current reservation is required.",
    )
    open_repair = conn.execute(
        "SELECT 1 FROM repairs WHERE resource_id = %s AND closed_at IS NULL",
        (resource["id"],),
    ).fetchone()
    require(not open_repair, "Repair pending.")

    conn.execute("UPDATE bookings SET status = 'out' WHERE id = %s", (booking_id,))
    conn.execute(
        "INSERT INTO loans (booking_id, issued_by) VALUES (%s, %s)",
        (booking_id, user["id"]),
    )
    return "Device checked out."


def return_device(conn, user, data):
    require(_is_staff(user), "Staff access required.")
    booking_id = int(data["id"])
    _resource, booking = _lock_device_booking(conn, booking_id)

    require(booking["status"] == "out", "Device is not checked out.")
    conn.execute("UPDATE bookings SET status = 'returned' WHERE id = %s", (booking_id,))
    _fetch_one(
        conn,
        """
        UPDATE loans
        SET received_by = %s, returned_at = now()
        WHERE booking_id = %s AND returned_at IS NULL
        RETURNING booking_id
        """,
        user["id"],
        booking_id,
    )
    return "Device returned to its home lab."


def report_fault(conn, user, data):
    require(_is_staff(user), "Staff access required.")
    resource_id = int(data["resource"])
    _fetch_one(conn, "SELECT id FROM resources WHERE id = %s FOR UPDATE", resource_id)

    checked_out = conn.execute(
        "SELECT 1 FROM bookings WHERE resource_id = %s AND status = 'out'",
        (resource_id,),
    ).fetchone()
    require(not checked_out, "Return the device before registering a fault.")

    conn.execute(
        "INSERT INTO repairs (resource_id, problem, reporter) VALUES (%s, %s, %s)",
        (resource_id, _field(data, "problem"), user["id"]),
    )
    return "Repair request opened. Existing reservations stay on hold."


def assign_repair(conn, user, data):
    require(_is_staff(user), "Staff access required.")
    _fetch_one(
        conn,
        """
        UPDATE repairs
        SET assigned_to = p.id, started_at = now()
        FROM people p
        WHERE repairs.id = %s
          AND p.id = %s
          AND p.role IN ('staff', 'admin')
          AND started_at IS NULL
        RETURNING repairs.id
        """,
        int(data["id"]),
        int(data["person"]),
    )
    return "Technician assigned. Repair in progress."


def resolve_repair(conn, user, data):
    require(_is_staff(user), "Staff access required.")
    _fetch_one(
        conn,
        """
        UPDATE repairs
        SET closed_at = now()
        WHERE id = %s
          AND started_at IS NOT NULL
          AND closed_at IS NULL
          AND (assigned_to = %s OR %s)
        RETURNING id
        """,
        int(data["id"]),
        user["id"],
        user["role"] == "admin",
    )
    return "Repair resolved."


ACTIONS = {
    "register": register_user,
    "grant": grant_access,
    "revoke": revoke_access,
    "add": add_resource,
    "book": create_booking,
    "cancel": cancel_booking,
    "wait": join_waitlist,
    "unwait": leave_waitlist,
    "issue": issue_device,
    "return": return_device,
    "fault": report_fault,
    "assign": assign_repair,
    "resolve": resolve_repair,
}


def act(conn, user, action, data):
    handler = ACTIONS.get(action)
    if not handler:
        raise ValueError("Unknown operation.")
    return handler(conn, user, data)
