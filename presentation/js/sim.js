/* Browser model of the LabPass rules, used only by this presentation.
   Order of checks and messages follow service.py, app.py and sql/schema.sql.
   Nothing here talks to PostgreSQL. */
(function (root) {
  const hhmm = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  // Half-open intervals, the same test as tstzrange && tstzrange with '[)' bounds.
  const overlaps = (a, b) => a.from < b.to && b.from < a.to;

  class Refused extends Error {}

  const MISSING = "Record missing or already changed.";
  const DUPLICATE = "Duplicate entry or device already out.";
  const CONFLICT = "Time conflict. Someone already reserved this interval.";

  class Lab {
    constructor(now = 605) {
      this.now = now;
      this.rule = true; // the exclusion constraint; the playground can switch it off
      this.t = { people: [], resources: [], permissions: [], bookings: [], loans: [], repairs: [] };
      this.seq = {};
      this.insert("people", { login: "admin", name: "Lab manager", role: "admin" });
      const lab1 = this.insert("resources", { code: "LAB-01", name: "Electronics lab", kind: "lab", lab_id: null, room: "Room 310" });
      const lab2 = this.insert("resources", { code: "LAB-02", name: "Media studio", kind: "lab", lab_id: null, room: "Room 214" });
      for (const [code, name, lab] of [
        ["EE-401", "Digital oscilloscope", lab1], ["EE-402", "Bench multimeter", lab1],
        ["AV-211", "Mirrorless camera", lab2], ["AV-212", "Field recorder", lab2],
      ]) this.insert("resources", { code, name, kind: "device", lab_id: lab.id, room: null });
    }

    insert(table, row) {
      if (!["permissions", "loans"].includes(table)) {
        this.seq[table] = (this.seq[table] || 0) + 1;
        row = { id: this.seq[table], ...row };
      }
      this.t[table].push(row);
      return row;
    }

    find(table, test) {
      const row = this.t[table].find(test);
      if (!row) throw new Refused(MISSING);
      return row;
    }

    person(login) { return this.t.people.find(p => p.login === login); }
    resource(code) { return this.t.resources.find(r => r.code === code); }
    openRepair(rid) { return this.t.repairs.find(q => q.resource_id === rid && q.closed_at == null); }

    authorize(pid, rid) {
      const p = this.find("people", x => x.id === pid);
      const r = this.find("resources", x => x.id === rid);
      const lab = r.lab_id ?? r.id;
      const granted = this.t.permissions.some(g => g.person_id === pid && g.lab_id === lab);
      if (p.role === "student" && !granted) throw new Refused(MISSING);
    }

    /* Runs one action. Returns { ok, message }. A refusal writes nothing. */
    act(who, action, d = {}) {
      try {
        return { ok: true, message: this.run(who, action, d) };
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        return { ok: false, message: e.message };
      }
    }

    run(who, action, d) {
      const need = (ok, message) => { if (!ok) throw new Refused(message); };
      const staff = who.role !== "student";
      const t = this.t;

      if (action === "register") {
        need(who.role === "admin", "Admin access required.");
        need(!t.people.some(p => p.login === d.login), DUPLICATE);
        this.insert("people", { login: d.login, name: d.name, role: d.role });
        return "Account created.";
      }
      if (action === "grant") {
        need(who.role === "admin", "Admin access required.");
        need(!t.permissions.some(g => g.person_id === d.person && g.lab_id === d.lab), DUPLICATE);
        this.insert("permissions", { person_id: d.person, lab_id: d.lab });
        return "Lab access granted.";
      }
      if (action === "add") {
        need(staff, "Staff access required.");
        need(!t.resources.some(r => r.code === d.code), DUPLICATE);
        this.insert("resources", { code: d.code, name: d.name, kind: d.kind, lab_id: d.lab ?? null, room: d.room ?? null });
        return "Inventory updated.";
      }
      if (action === "book") {
        need(staff || d.person === who.id, "Reserve only for yourself.");
        this.authorize(d.person, d.resource);
        need(!this.openRepair(d.resource), "Unavailable during maintenance.");
        need(d.to > d.from && d.to > this.now, "Choose an increasing interval ending in the future.");
        const active = t.bookings.filter(b => b.resource_id === d.resource && ["reserved", "out"].includes(b.status));
        if (this.rule) need(!active.some(b => overlaps(b, d)), CONFLICT);
        this.insert("bookings", { resource_id: d.resource, person_id: d.person, from: d.from, to: d.to, status: "reserved" });
        return "Reservation confirmed.";
      }
      need(staff, "Staff access required.");
      if (action === "issue" || action === "return") {
        const b = this.find("bookings", x => x.id === d.id);
        this.find("resources", r => r.id === b.resource_id && r.kind === "device");
        if (action === "issue") {
          this.authorize(b.person_id, b.resource_id);
          need(b.status === "reserved" && b.from <= this.now && this.now < b.to, "A current reservation is required.");
          need(!this.openRepair(b.resource_id), "Repair pending.");
          need(!t.bookings.some(x => x.resource_id === b.resource_id && x.status === "out"), DUPLICATE);
          Object.assign(b, { status: "out" });
          this.insert("loans", { booking_id: b.id, issued_by: who.id, issued_at: this.now, received_by: null, returned_at: null });
          return "Device checked out.";
        }
        need(b.status === "out", "Device is not checked out.");
        Object.assign(b, { status: "returned" });
        Object.assign(this.find("loans", l => l.booking_id === b.id && l.returned_at == null), { received_by: who.id, returned_at: this.now });
        return "Device returned to its home lab.";
      }
      if (action === "fault") {
        need(!t.bookings.some(b => b.resource_id === d.resource && b.status === "out"), "Return the device before registering a fault.");
        need(!this.openRepair(d.resource), DUPLICATE);
        this.insert("repairs", { resource_id: d.resource, problem: d.problem, reporter: who.id, assigned_to: null, opened_at: this.now, started_at: null, closed_at: null });
        return "Repair request opened. Existing reservations stay on hold.";
      }
      if (action === "assign") {
        const q = this.find("repairs", x => x.id === d.id && x.started_at == null);
        this.find("people", p => p.id === d.person && p.role !== "student");
        Object.assign(q, { assigned_to: d.person, started_at: this.now });
        return "Technician assigned. Repair in progress.";
      }
      if (action === "resolve") {
        const q = this.find("repairs", x => x.id === d.id && x.started_at != null && x.closed_at == null && (x.assigned_to === who.id || who.role === "admin"));
        Object.assign(q, { closed_at: this.now });
        return "Repair resolved.";
      }
      throw new Refused("Unknown operation.");
    }

    // The inventory view from schema.sql.
    inventory() {
      const { people, resources, bookings } = this.t;
      return resources.map(r => {
        const home = r.room ?? resources.find(x => x.id === r.lab_id).room;
        const out = bookings.find(b => b.resource_id === r.id && b.status === "out");
        const q = this.openRepair(r.id);
        const held = bookings.some(b => b.resource_id === r.id && b.status === "reserved" && b.from <= this.now && this.now < b.to);
        return {
          ...r, home,
          location: q?.started_at != null ? "Repair bench" : out ? people.find(p => p.id === out.person_id).name : home,
          state: q?.started_at != null ? "In repair" : q ? "Fault" : out ? "On loan" : held ? "Reserved" : "Available",
        };
      });
    }
  }

  root.LabSim = { Lab, overlaps, hhmm, CONFLICT };
})(typeof window === "undefined" ? globalThis : window);
