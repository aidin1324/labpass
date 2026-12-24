/* Chapters "Model" and "SQL": five questions traced over the eight tables, and short queries on sample rows. */
(function () {
  const { $, $$, sql, table, press } = UI;

  // --- Model ---------------------------------------------------------------
  const TABLES = {
    people: [["id", "PK"], ["login"], ["role"]],
    permissions: [["person_id", "PK, FK"], ["lab_id", "PK, FK"]],
    resources: [["id", "PK"], ["code"], ["lab_id", "FK"]],
    waitlist: [["id", "PK"], ["resource_id", "FK"], ["person_id", "FK"], ["slot"]],
    loans: [["booking_id", "PK, FK"], ["issued_by", "FK"], ["received_by", "FK"]],
    bookings: [["id", "PK"], ["resource_id", "FK"], ["person_id", "FK"], ["slot"]],
    booking_events: [["id", "PK"], ["booking_id", "FK"], ["old_status"], ["new_status"]],
    repairs: [["id", "PK"], ["resource_id", "FK"], ["assigned_to", "FK"]],
  };
  const ASKS = [
    ["Who may enter?", ["people-permissions", "resources-permissions"], "One row links one person to one lab (2NF composite key)."],
    ["Who booked it?", ["people-bookings", "resources-bookings", "bookings-booking_events"], "Overlapping slots are refused by GiST; a trigger logs every status change to booking_events."],
    ["Who is waiting?", ["resources-waitlist", "people-waitlist"], "Cancelling a booking promotes the earliest eligible waitlist row in the same transaction."],
    ["Who has it now?", ["bookings-loans", "people-loans"], "One booking has at most one loan (PK = booking_id)."],
    ["Is it broken?", ["resources-repairs", "people-repairs"], "A device can have only one open repair (partial unique index)."],
  ];
  const model = $("#model"), er = $(".er", model), art = $("svg", er);
  er.insertAdjacentHTML("beforeend", Object.entries(TABLES).map(([t, cols]) => `<article data-t="${t}"><h3>${t}</h3><ul>${cols.map(c => `<li>${c[0]}<span>${c[1] ?? ""}</span></li>`).join("")}</ul></article>`).join(""));

  function wires() {
    if (getComputedStyle(art).display === "none") return;
    const o = er.getBoundingClientRect(), b = {};
    for (const a of $$("article", er)) {
      const r = a.getBoundingClientRect();
      b[a.dataset.t] = { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, w: r.width };
    }
    const { people: p, permissions: m, resources: s, waitlist: w, loans: l, bookings: k, booking_events: e, repairs: q } = b;
    const x = (c, f) => c.l + c.w * f, R = 10;
    const floor = Math.max(p.b, s.b, w.b), lane = n => floor + (k.t - floor) * n / 5;
    const bend = (x1, y1, y, x2, y2) => {
      const d = Math.sign(x2 - x1);
      return `M${x1} ${y1}V${y - R}Q${x1} ${y} ${x1 + d * R} ${y}H${x2 - d * R}Q${x2} ${y} ${x2} ${y + R}V${y2}`;
    };
    const topMid = m.t + 54, botMid = k.t + 54;
    const paths = {
      "people-permissions": `M${p.r} ${topMid}H${m.l}`,
      "resources-permissions": `M${s.l} ${topMid}H${m.r}`,
      "resources-waitlist": `M${s.r} ${topMid}H${w.l}`,
      "people-waitlist": bend(x(p, .9), p.b, lane(1), x(w, .3), w.b),
      "people-loans": `M${x(p, .25)} ${p.b}V${l.t}`,
      "people-bookings": bend(x(p, .6), p.b, lane(4), x(k, .3), k.t),
      "people-repairs": bend(x(p, .75), p.b, lane(2), x(q, .25), q.t),
      "resources-bookings": bend(x(s, .4), s.b, lane(3), x(k, .7), k.t),
      "resources-repairs": bend(x(s, .8), s.b, lane(4), x(q, .6), q.t),
      "bookings-loans": `M${k.l} ${botMid}H${l.r}`,
      "bookings-booking_events": `M${k.r} ${botMid}H${e.l}`,
    };
    const on = new Set(ASKS[asked]?.[1]);
    art.innerHTML = Object.entries(paths).map(([id, d]) => `<path d="${d}" class="${on.has(id) ? "on" : ""}"/>`).join("")
      + [...on].map(id => `<path d="${paths[id]}" class="flow"/>`).join("");
  }
  let asked = -1;
  const asks = $(".asks", model);
  asks.innerHTML = ASKS.map(a => `<button aria-pressed="false">${a[0]}</button>`).join("");
  function ask(i) {
    asked = i; const [, edges, text] = ASKS[i], on = new Set(edges.flatMap(e => e.split("-")));
    press(asks, $$("button", asks)[i]); er.classList.add("asked");
    $$("article", er).forEach(a => a.classList.toggle("on", on.has(a.dataset.t)));
    $(".trace", model).textContent = text; wires();
  }
  $$("button", asks).forEach((b, i) => b.onclick = () => ask(i));
  new ResizeObserver(wires).observe(er); ask(1);

  // --- SQL -----------------------------------------------------------------
  const lab = LabStory, id = code => lab.resource(code).id;
  const run = (action, data) => { const r = lab.act(lab.person("dana"), action, data); if (!r.ok) console.error("sample refused", action, r.message); };
  const loan = (who, code, from) => {
    run("book", { person: lab.person(who).id, resource: id(code), from, to: from + 30 }); const booking = lab.t.bookings.at(-1).id;
    lab.now = from; run("issue", { id: booking }); run("return", { id: booking });
  };
  loan("mira", "EE-205", 780); loan("mira", "EE-401", 780); loan("mira", "EE-401", 840); loan("dana", "EE-401", 870); loan("dana", "AV-211", 870);
  run("fault", { resource: id("EE-402"), problem: "dead display" }); run("fault", { resource: id("AV-212"), problem: "no audio" });

  const { bookings, resources, people, repairs } = lab.t, codeOf = b => resources.find(r => r.id === b.resource_id).code;
  const popCounts = [...new Set(bookings.map(codeOf))]
    .map(c => [c, bookings.filter(b => codeOf(b) === c).length])
    .sort((a, b) => b[1] - a[1]);
  let rankNum = 0, prevCount = null;
  const popRanked = popCounts.map(([c, n]) => {
    if (n !== prevCount) { rankNum++; prevCount = n; }
    return [c, n, rankNum];
  });
  const QUERIES = [
    ["Who used what?", "SELECT r.code, p.name AS borrower,\n  lower(b.slot) AS starts, b.status\nFROM bookings b\nJOIN resources r ON r.id = b.resource_id\nJOIN people p ON p.id = b.person_id;", "JOIN",
      ["code", "borrower", "starts", "status"], bookings.map(b => [codeOf(b), people.find(p => p.id === b.person_id).name, LabSim.hhmm(b.from), b.status])],
    ["What is popular?", "SELECT r.code, count(*) AS times_booked,\n  dense_rank() OVER (ORDER BY count(*) DESC) AS rank\nFROM bookings b\nJOIN resources r ON r.id = b.resource_id\nGROUP BY r.code\nORDER BY rank, r.code;", "dense_rank()",
      ["code", "times_booked", "rank"], popRanked],
    ["What never broke?", "SELECT code FROM resources r\nWHERE NOT EXISTS (\n  SELECT 1 FROM repairs q\n  WHERE q.resource_id = r.id\n);", "NOT EXISTS",
      ["code"], resources.filter(r => !repairs.some(q => q.resource_id === r.id)).map(r => [r.code])],
  ];
  const root = $("#sql"), list = $(".asks", root);
  list.innerHTML = QUERIES.map(q => `<button aria-pressed="false">${q[0]}</button>`).join("");
  function pick(i) {
    const [, code, mark, cols, rows] = QUERIES[i]; press(list, $$("button", list)[i]);
    $(".sql", root).innerHTML = sql(code, mark); $(".result", root).innerHTML = table(cols, rows);
  }
  $$("button", list).forEach((b, i) => b.onclick = () => pick(i));
  pick(1);
})();
