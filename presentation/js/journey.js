/* Chapter "Journey": one device through one day, driven by the rules model. */
(function () {
  const { $, $$, reduced } = UI, { Lab, hhmm } = LabSim, root = $("#journey");
  const lab = new Lab(570), rid = () => lab.resource("EE-205").id;
  const run = (who, action, data) => { const r = lab.act(lab.person(who), action, data); if (!r.ok) console.error("journey step refused", action, r.message); };

  run("admin", "register", { login: "dana", name: "Dana", role: "staff" });
  run("admin", "register", { login: "mira", name: "Mira", role: "student" });
  run("dana", "add", { code: "EE-205", name: "Signal generator", kind: "device", lab: lab.resource("LAB-01").id });
  run("admin", "grant", { person: lab.person("mira").id, lab: lab.resource("LAB-01").id });

  const STEPS = [
    ["Reserve", 580, "Mira reserves EE-205 for 10:00.", () => run("mira", "book", { person: lab.person("mira").id, resource: rid(), from: 600, to: 660 })],
    ["Check out", 602, "Dana hands the device to Mira.", () => run("dana", "issue", { id: 1 })],
    ["Return", 652, "Mira brings it back.", () => run("dana", "return", { id: 1 })],
    ["Fault", 655, "A connector is loose. Nobody can book it now.", () => run("dana", "fault", { resource: rid(), problem: "loose connector" })],
    ["Repair", 660, "Dana takes it to the repair bench.", () => run("dana", "assign", { id: 1, person: lab.person("dana").id })],
    ["Fixed", 730, "It works again and goes home.", () => run("dana", "resolve", { id: 1 })],
  ].map(([name, at, line, act]) => { lab.now = at; act(); const { state, location } = lab.inventory().find(r => r.code === "EE-205"); return { name, at, line, state, location }; });

  // The bench: three slabs, one device, one person.
  const X = { "Room 310": 200, "Mira": 600, "Repair bench": 1000 }, svg = $("svg", root);
  const slab = x => `<path d="M${x - 150} 226 l34 -26 h232 l34 26 v16 h-300z" fill="#c2cddd"/><path d="M${x - 150} 226 l34 -26 h232 l34 26z" fill="#fbfcfe"/>`;
  svg.innerHTML = `
    ${slab(200)}${slab(600)}${slab(1000)}
    <g fill="#aebcd2"><path d="M84 36h232v9H84zM84 108h232v9H84z"/><path d="M84 36h9v166h-9zM307 36h9v166h-9z"/></g>
    <g fill="#c3cee0"><rect x="106" y="64" width="58" height="44" rx="6"/><rect x="176" y="76" width="36" height="32" rx="6"/><rect x="236" y="58" width="54" height="50" rx="6" fill="#9fb2dc"/></g>
    <g><circle cx="600" cy="58" r="25" fill="#294fd0"/><path d="M546 200v-62a40 40 0 0 1 40-40h28a40 40 0 0 1 40 40v62z" fill="#294fd0"/></g>
    <g fill="none" stroke="#7f93b8" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"><path d="M1104 202V98l-58-50"/></g><path class="lamp" d="M1062 34l-34 40-22-20 34-38z" fill="#7f93b8"/><path class="beam" d="M1010 62 L940 200 H1080 L1030 78z" fill="#fff" opacity=".0"/>
    <path class="trail" d="" fill="none" stroke="#294fd0" stroke-width="3" stroke-dasharray="2 9" stroke-linecap="round"/>
    <g class="unit"><ellipse cx="0" cy="8" rx="66" ry="7" fill="#1a346a" opacity=".16"/>
      <path d="M-46 -74v-12a6 6 0 0 1 6-6h80a6 6 0 0 1 6 6v12" fill="none" stroke="#294fd0" stroke-width="8"/>
      <rect x="-62" y="-78" width="124" height="82" rx="10" fill="#ebe5da" stroke="#cfc7b8"/><rect x="-54" y="-69" width="68" height="50" rx="4" fill="#071330"/>
      <path class="wave" d="M-50 -44q8 -26 16 0t16 0 16 0 12 -8" fill="none" stroke="#7fb0ff" stroke-width="2.5"/>
      <circle cx="32" cy="-58" r="9" fill="#c3cfdf"/><circle cx="50" cy="-58" r="6" fill="#c3cfdf"/><rect class="led" x="24" y="-38" width="30" height="9" rx="3" fill="#294fd0"/>
      <text x="-20" y="-5" font-family="DIN Alternate, Bahnschrift, sans-serif" font-weight="700" font-size="12" fill="#10234f" text-anchor="middle">EE-205</text></g>`;
  const unit = $(".unit", svg), spot = p => [X[p] + (p === "Mira" ? 92 : p === "Room 310" ? 0 : -30), 214];
  let at = "Room 310", anim = 0;
  function travel(place) {
    const a = spot(at), b = spot(place); cancelAnimationFrame(anim);
    const lift = Math.min(150, Math.abs(b[0] - a[0]) * .3), trail = $(".trail", svg), done = place === at || reduced;
    trail.setAttribute("d", place === at ? "" : `M${a[0]} ${a[1] - 40} Q${(a[0] + b[0]) / 2} ${a[1] - 40 - lift * 2} ${b[0]} ${b[1] - 40}`); at = place;
    const set = t => { const e = t * t * (3 - 2 * t); unit.setAttribute("transform", `translate(${a[0] + (b[0] - a[0]) * e} ${a[1] + (b[1] - a[1]) * e - Math.sin(Math.PI * e) * lift})`); };
    if (done) return set(1);
    const t0 = performance.now(), dur = 850; const tick = now => { const t = Math.min(1, (now - t0) / dur); set(t); if (t < 1) anim = requestAnimationFrame(tick); }; anim = requestAnimationFrame(tick);
  }

  $(".steps", root).innerHTML = STEPS.map(s => `<button>${s.name}</button>`).join("");
  const buttons = $$(".steps button", root);
  function show(n) {
    const s = STEPS[n]; UI.press($(".steps", root), buttons[n]);
    travel(s.location); svg.dataset.state = s.state; $(".places", root).dataset.at = s.location;
    $(".now-line", root).innerHTML = `<b>${hhmm(s.at)}</b> ${s.line}`;
  }
  buttons.forEach((b, n) => b.onclick = () => show(n));
  show(0);
  window.LabStory = lab;
})();
