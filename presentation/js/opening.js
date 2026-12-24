/* The opening game. Fill the lab day with bookings that never overlap.
   Scroll flies the camera into the instrument screen, which becomes the title. */
(function () {
  const { $, $$, watch, reduced } = UI;
  const { overlaps, hhmm, CONFLICT } = LabSim;
  const root = $("#opening"), stage = $(".stage", root), hud = $(".hud", root), hero = $(".hero", root), callout = $(".callout", root);
  const DAY = { from: 480, to: 840 }, QUEUE = [60, 90, 30, 120], MIRA = { id: 0, name: "Mira", from: 600, to: 660, dur: 60 };
  const scene = LabScene.create($("canvas", root), { reduced });
  let booked, turn, req, busy = true, progress = 0, dead = false;

  if (!scene) { root.classList.add("flat"); root.dataset.tone = "night"; UI.track(); return; }

  const say = (text, tone = "", why = "") => { $(".msg", hud).textContent = text; hud.dataset.tone = tone; $(".why", hud).textContent = why; };
  const paint = () => {
    $("output", hud).textContent = req ? `${hhmm(req.from)} – ${hhmm(req.to)}` : "Day full";
    const hours = booked.reduce((s, b) => s + b.to - b.from, 0) / 60;
    $(".again", hud).hidden = busy || booked.length < 2;
    $(".score", hud).textContent = `${hours} of 6 hours booked`;
  };
  const fits = (from, dur) => from >= DAY.from && from + dur <= DAY.to && !booked.some(b => overlaps(b, { from, to: from + dur }));
  const anyGap = dur => { for (let f = DAY.from; f + dur <= DAY.to; f += 15) if (fits(f, dur)) return true; return false; };

  function next(from) {
    const dur = QUEUE[turn];
    if (!dur) { req = null; busy = true; say("Full day, zero overlaps.", "good"); button("Play again"); paint(); return; }
    const f = Math.min(from ?? 630, DAY.to - dur);
    req = { from: f, to: f + dur, dur }; scene.request({ ...req, name: "You" }); busy = false; dead = !anyGap(dur);
    if (dead) say(`No free gap of ${dur} minutes. Cancel a booking and its time opens again.`, "bad");
    button(dead ? "Cancel last" : "Reserve"); paint();
  }
  const button = text => { $(".go", hud).textContent = text; };

  function start() {
    for (const b of booked || []) scene.remove(b.id);
    booked = [MIRA]; turn = 0; busy = true; scene.request(null); req = { from: 630, to: 690, dur: 60 }; paint(); button("Reserve"); req = null;
    say("Mira booked EE-205 from 10:00 to 11:00. Find room for your request.");
    const wait = Math.max(0, 1.9 - scene.intro) * 1000;
    setTimeout(() => scene.add(MIRA, () => setTimeout(() => next(630), 250)), wait);
  }

  function move(d) {
    if (busy || !req) return;
    const from = Math.min(DAY.to - req.dur, Math.max(DAY.from, req.from + d));
    if (from === req.from) return;
    req.from = from; req.to = from + req.dur; scene.move(from); paint();
    if (!dead) { hud.dataset.tone = ""; $(".why", hud).textContent = ""; }
  }

  function act() {
    if (!req && booked.length > QUEUE.length) return start();
    if (busy) return;
    if (dead) {
      const last = booked.pop(); scene.remove(last.id); turn--; scene.request(null);
      say("Reservation cancelled. The constraint only guards reserved and checked-out bookings."); return next(last.from);
    }
    busy = true;
    const hits = booked.filter(b => overlaps(b, req)), b = { ...req, id: Date.now(), you: true };
    if (!hits.length) scene.request({ ...b, name: "You" });
    scene.drop(hits.map(h => h.id), () => {
      if (hits.length) {
        say(CONFLICT, "bad", "EXCLUDE USING gist (resource_id WITH =, slot WITH &&)");
        setTimeout(() => next(req.from), 750); return;
      }
      booked.push(b); turn++;
      const touch = booked.find(x => x.id !== b.id && (x.to === b.from || x.from === b.to));
      say(touch ? `Reservation confirmed. ${hhmm(touch.to === b.from ? b.from : b.to)} can end one booking and start the next.` : "Reservation confirmed.", "good", touch ? "tstzrange(start, end, '[)')" : "");
      setTimeout(() => next(b.to), 650);
    });
  }

  // Input: buttons, keys while the game is on screen, horizontal drag anywhere on the scene.
  $$("[data-move]", hud).forEach(b => b.onclick = () => move(Number(b.dataset.move)));
  $(".go", hud).onclick = act;
  $(".again", hud).onclick = () => { if (!busy) start(); };
  const playing = () => progress < .06 && root.getBoundingClientRect().bottom > innerHeight * .5 && !$("dialog[open]");
  addEventListener("keydown", e => {
    if (!playing() || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowLeft") move(-15); else if (e.key === "ArrowRight") move(15);
    else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) act(); else return;
    e.preventDefault();
  });
  const canvas = $("canvas", root); let drag = null;
  canvas.onpointerdown = e => { if (!playing() || busy || !req) return; drag = { x: e.clientX, from: req.from }; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = e => {
    scene.mouse(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1);
    if (drag && req) move(Math.round((drag.from + (e.clientX - drag.x) / scene.pxPerMinute() - req.from) / 15) * 15);
  };
  canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };

  function scroll() {
    const r = root.getBoundingClientRect(); progress = Math.min(1, Math.max(0, -r.top / (r.height - innerHeight)));
    if (progress > .02 && scene.intro < 1.9) scene.skipIntro();
    scene.progress(progress);
    const fade = (a, b) => Math.min(1, Math.max(0, (progress - a) / (b - a)));
    hud.style.opacity = callout.style.opacity = 1 - fade(.03, .12); hud.inert = progress > .1;
    const h = fade(.46, .62); hero.style.opacity = h; hero.style.transform = `translateY(${(1 - h) * 24}px)`; hero.inert = h < .5;
    root.dataset.tone = progress > .30 ? "night" : "day"; UI.track();
  }
  addEventListener("scroll", scroll, { passive: true }); addEventListener("resize", scroll);

  const digits = "0123456789", id = "EE-205"; let settled = false;
  scene.onFrame(s => {
    const p = s.project([-1.62, 2.12, -1.1]); if (!p) return;
    callout.hidden = s.intro < 1.2;
    callout.style.left = p[0] * stage.clientWidth + "px"; callout.style.top = Math.max(76, p[1] * stage.clientHeight) + "px";
    if (!settled && s.intro > 1.2) { // Digits spin, then lock to the inventory code.
      const k = Math.floor((s.intro - 1.2) * 9); settled = k >= id.length + 2;
      $("b", callout).textContent = settled ? id : [...id].map((c, i) => i < k - 2 || !digits.includes(c) ? c : digits[Math.random() * 10 | 0]).join("");
    }
  });
  watch(stage, on => scene.run(on && !document.hidden)); let visible = true;
  watch(stage, on => { visible = on; });
  document.addEventListener("visibilitychange", () => scene.run(visible && !document.hidden));
  scroll(); start();
})();
