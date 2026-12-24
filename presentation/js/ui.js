/* Shared helpers, chapter navigation and the about dialog. */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const WORDS = "SELECT|FROM|WHERE|JOIN|ON|AS|NOT|EXISTS|GROUP|ORDER|BY|DESC|OVER";
  // The marked clause is what the presenter points at.
  function sql(text, mark) {
    const paint = s => esc(s).replace(new RegExp(`\\b(${WORDS})\\b`, "g"), "<b>$1</b>");
    return paint(text).replace(paint(mark), m => `<mark>${m}</mark>`);
  }

  const show = v => v == null ? "—" : v;
  const table = (cols, rows) => `<div class="scroll"><table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(v => `<td>${esc(show(v))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

  function press(group, button) {
    for (const b of $$("button", group)) b.setAttribute("aria-pressed", b === button);
  }

  /* Run a callback when a section enters or leaves the screen. */
  const watch = (el, fn, margin = "0px") => new IntersectionObserver(es => fn(es.at(-1).isIntersecting), { rootMargin: margin }).observe(el);

  window.UI = { $, $$, esc, sql, table, press, watch, reduced };

  // Chapters
  const chapters = $$("main > section[data-name]"), bar = $(".bar"), list = $(".chapters ol");
  if (!list) return;
  list.innerHTML = chapters.map(c => `<li><a href="#${c.id}">${c.dataset.name}</a></li>`).join("");
  const links = $$("a", list);
  function track() {
    const y = innerHeight * .4;
    const current = Math.max(0, chapters.findLastIndex(c => c.getBoundingClientRect().top <= y));
    links.forEach((a, i) => i === current ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current"));
    const atTop = chapters.find(c => { const r = c.getBoundingClientRect(); return r.top <= 30 && r.bottom > 30; }) || chapters[current];
    bar.dataset.tone = atTop?.id === "opening" ? atTop.dataset.tone || "day" : atTop?.classList.contains("day") ? "day" : "night";
  }
  addEventListener("scroll", track, { passive: true });
  addEventListener("resize", track);
  addEventListener("hashchange", () => requestAnimationFrame(track));
  addEventListener("load", () => requestAnimationFrame(track));
  // Stops for the arrows and the clicker: the opening has two, before and after the flight.
  function go(dir) {
    const o = chapters[0], stops = [0, o.offsetTop + (o.offsetHeight - innerHeight) * .92, ...$$("main > section").slice(1).map(s => s.offsetTop)];
    const y = dir > 0 ? stops.find(s => s > scrollY + 8) : stops.findLast(s => s < scrollY - 8);
    if (y != null) scrollTo({ top: y, behavior: reduced ? "auto" : "smooth" });
  }
  $$(".step-ch").forEach(b => b.onclick = () => go(Number(b.dataset.go)));
  // PageUp and PageDown are what a presentation clicker sends.
  addEventListener("keydown", e => { if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); go(e.key === "PageDown" ? 1 : -1); } });
  UI.track = track; requestAnimationFrame(track);

  // About dialog
  const dialog = $("dialog.about");
  $(".sim-pill").onclick = () => dialog.showModal();
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
})();
