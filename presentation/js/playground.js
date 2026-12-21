/* Playground: one device, one request, one rule that can be switched off. */
(function () {
  const { $, $$ } = UI, { Lab, hhmm } = LabSim;
  const DAY = { from: 540, to: 840 }, DUR = 60, ROW = 52;
  const track = $(".track"), ask = $(".ask"), rule = $("#rule"), verdict = $("#verdict");
  const pct = m => (m - DAY.from) / (DAY.to - DAY.from) * 100;
  let lab, from;

  function reset() {
    lab = new Lab(DAY.from); from = 630;
    const admin = lab.person("admin"), room = lab.resource("LAB-01").id;
    lab.act(admin, "add", { code: "EE-205", name: "Signal generator", kind: "device", lab: room });
    for (const name of ["Lee", "Mira", "Omar"]) {
      const login = name.toLowerCase();
      lab.act(admin, "register", { login, name, role: "student" });
      lab.act(admin, "grant", { person: lab.person(login).id, lab: room });
    }
    book("lee", 600);
    say("Drag your request, then reserve."); paint();
  }
  function book(login, start) {
    const who = lab.person(login);
    lab.rule = rule.checked;
    return { name: who.name, ...lab.act(who, "book", { person: who.id, resource: lab.resource("EE-205").id, from: start, to: start + DUR }) };
  }
  function say(text, tone = "") { verdict.textContent = text; verdict.dataset.tone = tone; }

  // Bookings that overlap go to separate rows, so a double booking is visible.
  function paint() {
    const rows = [];
    $$(".slot", track).forEach(s => s.remove());
    for (const b of [...lab.t.bookings].sort((a, c) => a.from - c.from)) {
      let row = rows.findIndex(end => end <= b.from); if (row < 0) row = rows.length;
      rows[row] = b.to;
      const slot = document.createElement("div");
      slot.className = "slot"; slot.classList.toggle("clash", lab.t.bookings.some(o => o !== b && LabSim.overlaps(o, b)));
      slot.textContent = lab.t.people.find(p => p.id === b.person_id).name;
      slot.style.cssText = `left:${pct(b.from)}%;width:${pct(DAY.from + DUR)}%;top:${(row + 1) * ROW + 12}px`;
      track.append(slot);
    }
    track.style.height = (Math.max(1, rows.length) + 1) * ROW + 20 + "px";
    place(from);
  }
  function place(start) {
    from = Math.min(DAY.to - DUR, Math.max(DAY.from, start));
    ask.style.left = pct(from) + "%"; ask.style.width = pct(DAY.from + DUR) + "%";
    ask.textContent = `${hhmm(from)} – ${hhmm(from + DUR)}`;
    ask.setAttribute("aria-valuemin", DAY.from); ask.setAttribute("aria-valuemax", DAY.to - DUR);
    ask.setAttribute("aria-valuenow", from); ask.setAttribute("aria-valuetext", ask.textContent);
  }

  function send(logins) {
    const results = logins.map(login => book(login, from)), all = lab.t.bookings;
    const clash = all.some((b, i) => all.slice(i + 1).some(o => LabSim.overlaps(b, o)));
    if (clash) say("Double booking. Without the rule, every request is accepted.", "bad");
    else say(results.map(r => `${r.name}: ${r.message}`).join("\n"), results.some(r => r.ok) ? "good" : "bad");
    paint();
  }

  let drag = null;
  ask.onpointerdown = e => { drag = { x: e.clientX, from }; ask.setPointerCapture(e.pointerId); };
  ask.onpointermove = e => { if (drag) place(drag.from + Math.round((e.clientX - drag.x) / track.clientWidth * (DAY.to - DAY.from) / 15) * 15); };
  ask.onpointerup = ask.onpointercancel = () => { drag = null; };
  ask.onkeydown = e => { const d = { ArrowLeft: -15, ArrowRight: 15 }[e.key]; if (d) { e.preventDefault(); place(from + d); } };
  $("#one").onclick = () => send(["mira"]);
  $("#two").onclick = () => send(["mira", "omar"]);
  $("#reset").onclick = rule.onchange = reset;

  $(".hours").innerHTML = [9, 10, 11, 12, 13, 14].map(h => `<span style="left:${pct(h * 60)}%">${h}:00</span>`).join("");
  reset();
})();
