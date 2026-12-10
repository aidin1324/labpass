import csv
import io
import os
import secrets
from datetime import datetime, timedelta
from pathlib import Path

import psycopg
from flask import (
    Flask,
    Response,
    abort,
    flash,
    redirect,
    render_template,
    request,
    session,
)
from psycopg.rows import dict_row
from werkzeug.security import check_password_hash, generate_password_hash

from service import TZ, act, when

app = Flask(__name__)
app.config.update(
    SECRET_KEY=secrets.token_hex(32),
    SESSION_COOKIE_NAME="lp",
    SESSION_COOKIE_SAMESITE="Strict",
    MAX_CONTENT_LENGTH=16384,
    TRUSTED_HOSTS=["127.0.0.1", "localhost"],
)

PAGES = ("Inventory", "Reservations", "Repairs", "People", "Reports")

REPORT_QUERIES = {
    "usage": "SELECT * FROM usage_log ORDER BY id",
    "inventory": "SELECT * FROM utilization ORDER BY code",
    "maintenance": "SELECT * FROM maintenance ORDER BY id",
    "waitlist": "SELECT * FROM waitlist_demand ORDER BY demand_rank, code",
}


def connect():
    if os.environ.get("PGDATABASE", "") not in {"labpass", "labpass_test"}:
        raise RuntimeError("Run via ./db.sh")
    return psycopg.connect(row_factory=dict_row)


def bootstrap():
    with connect() as conn:
        has_admin = conn.execute("SELECT 1 FROM people WHERE role = 'admin'").fetchone()
        if not has_admin:
            password = secrets.token_urlsafe(16)
            Path(".state/admin").write_text(password)
            conn.execute(
                "INSERT INTO people (login, name, role, password_hash) VALUES ('admin', 'Lab manager', 'admin', %s)",
                (generate_password_hash(password),),
            )


def _parse_interval(args):
    now = datetime.now(TZ).replace(second=0, microsecond=0)
    try:
        start_at = when(args["start"])
        end_at = when(args["end"])
        if start_at >= end_at:
            raise ValueError
        return start_at, end_at
    except (KeyError, ValueError):
        if "start" in args:
            flash("Choose a valid interval. Showing the current hour.", "bad")
        return now, now + timedelta(hours=1)


def _safe_csv_cell(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


@app.before_request
def protect():
    session.setdefault("csrf", secrets.token_hex(24))
    if request.method == "POST" and request.form.get("csrf") != session["csrf"]:
        abort(403)


@app.after_request
def security_headers(response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
    return response


@app.get("/")
def index():
    with connect() as conn:
        user = conn.execute(
            "SELECT id, login, name, role FROM people WHERE id = %s",
            (session.get("id"),),
        ).fetchone()
        if not user:
            return render_template("login.html")

        is_staff = user["role"] != "student"
        allowed_pages = [p for p in PAGES if is_staff or p in ("Inventory", "Reservations")]
        page = request.args.get("page", "Inventory")
        if page not in allowed_pages:
            abort(403)

        start_at, end_at = _parse_interval(request.args)
        search = request.args.get("q", "").strip()

        items = conn.execute(
            """
            SELECT
                i.*,
                (
                    i.state NOT IN ('Fault', 'In repair')
                    AND NOT EXISTS (
                        SELECT 1 FROM bookings
                        WHERE resource_id = i.id
                          AND status IN ('reserved', 'out')
                          AND slot && tstzrange(%s, %s, '[)')
                    )
                ) AS free
            FROM inventory i
            WHERE (
                %s
                OR EXISTS (
                    SELECT 1 FROM permissions
                    WHERE person_id = %s
                      AND lab_id = coalesce(i.lab_id, i.id)
                )
            )
              AND strpos(lower(i.code || ' ' || i.name), lower(%s)) > 0
            ORDER BY i.kind, i.code
            """,
            (start_at, end_at, is_staff, user["id"], search),
        ).fetchall()

        people = conn.execute(
            "SELECT id, login, name, role FROM people WHERE %s OR id = %s ORDER BY id DESC",
            (is_staff, user["id"]),
        ).fetchall()

        history = conn.execute(
            "SELECT * FROM usage_log WHERE %s OR person_id = %s ORDER BY id DESC",
            (is_staff, user["id"]),
        ).fetchall()

        waitlist_rows = (
            conn.execute(
                """
                SELECT
                    w.id, r.code, r.name, p.name AS person_name,
                    lower(w.slot) AS begins, upper(w.slot) AS ends,
                    w.status, w.created_at
                FROM waitlist w
                JOIN resources r ON r.id = w.resource_id
                JOIN people p ON p.id = w.person_id
                WHERE %s OR w.person_id = %s
                ORDER BY w.id DESC
                """,
                (is_staff, user["id"]),
            ).fetchall()
            if page == "Reservations"
            else []
        )

        audit_events = (
            conn.execute(
                """
                SELECT
                    e.id, e.booking_id, r.code, p.name AS borrower,
                    e.old_status, e.new_status, e.changed_at
                FROM booking_events e
                JOIN bookings b ON b.id = e.booking_id
                JOIN resources r ON r.id = b.resource_id
                JOIN people p ON p.id = b.person_id
                WHERE %s OR b.person_id = %s
                ORDER BY e.id DESC
                LIMIT 25
                """,
                (is_staff, user["id"]),
            ).fetchall()
            if page == "Reservations"
            else []
        )

        labs = conn.execute(
            "SELECT * FROM resources WHERE kind = 'lab' ORDER BY code"
        ).fetchall()

        repairs = (
            conn.execute("SELECT * FROM maintenance ORDER BY id DESC").fetchall()
            if is_staff
            else []
        )

        rights = (
            conn.execute(
                """
                SELECT p.name, p.id, r.code, r.id AS lab
                FROM permissions s
                JOIN people p ON p.id = s.person_id
                JOIN resources r ON r.id = s.lab_id
                ORDER BY p.name
                """
            ).fetchall()
            if is_staff
            else []
        )

        report = (
            conn.execute("SELECT * FROM utilization ORDER BY code").fetchall()
            if page == "Reports"
            else []
        )

        waitlist_report = (
            conn.execute("SELECT * FROM waitlist_demand ORDER BY demand_rank, code").fetchall()
            if page == "Reports"
            else []
        )

        return render_template(
            "main.html",
            pages=allowed_pages,
            page=page,
            user=user,
            staff=is_staff,
            items=items,
            people=people,
            term=search,
            history=history,
            waitlist=waitlist_rows,
            audit_events=audit_events,
            start=start_at.isoformat(timespec="minutes")[:16],
            end=end_at.isoformat(timespec="minutes")[:16],
            labs=labs,
            repairs=repairs,
            rights=rights,
            report=report,
            waitlist_report=waitlist_report,
        )


@app.post("/do/<action>")
def submit(action):
    page = request.form.get("page", "Inventory")
    if page not in PAGES:
        abort(400)

    try:
        with connect() as conn:
            if action == "logout":
                session.clear()
                return redirect("/")

            if action == "login":
                account = conn.execute(
                    "SELECT * FROM people WHERE login = %s",
                    (request.form["login"].lower(),),
                ).fetchone()
                if account and check_password_hash(
                    account["password_hash"], request.form["password"]
                ):
                    session.clear()
                    session["id"] = account["id"]
                else:
                    flash("Invalid login or password.", "bad")
                return redirect("/")

            user = conn.execute(
                "SELECT id, role FROM people WHERE id = %s",
                (session.get("id"),),
            ).fetchone()
            if not user:
                abort(403)

            message = act(conn, user, action, request.form)

        flash(message, "good")
        if action in ("book", "wait"):
            page = "Reservations"
    except psycopg.errors.ExclusionViolation:
        flash("Time conflict. Someone already reserved this interval.", "bad")
    except psycopg.errors.UniqueViolation:
        flash("Duplicate entry, already waitlisted, or device already out.", "bad")
    except (psycopg.IntegrityError, psycopg.DataError, KeyError):
        flash("Check references and field lengths. No change saved.", "bad")
    except ValueError as err:
        flash(str(err), "bad")

    return redirect("/?page=" + page)


@app.get("/report/<name>")
def export(name):
    if name not in REPORT_QUERIES:
        abort(404)

    with connect() as conn:
        is_staff = conn.execute(
            "SELECT 1 FROM people WHERE id = %s AND role <> 'student'",
            (session.get("id"),),
        ).fetchone()
        if not is_staff:
            abort(403)

        cur = conn.execute(REPORT_QUERIES[name])
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([col.name for col in cur.description])
        for row in cur:
            writer.writerow([_safe_csv_cell(v) for v in row.values()])

        return Response(
            buf.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": f"attachment; filename={name}.csv"},
        )


if __name__ == "__main__":
    bootstrap()
    app.run(host="127.0.0.1", port=5181)
