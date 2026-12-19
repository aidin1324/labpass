/* The opening world: a lab instrument, a rail of hours and glass bookings.
   The scene only draws and animates. Rules live in sim.js, game flow in opening.js. */
(function () {
  const { M, boxMesh, knobMesh, mesh, program, texture } = GLKit;
  const HOUR = 1.1, RAIL_Z = 1.3, REST = .60, HOVER = 1.95, BH = .30, BD = .30, FOV = .52;
  const IVORY = [.925, .905, .865], NAVY = [.10, .16, .31], BLUE = [.16, .32, .80], PALE = [.86, .895, .94];
  const TINT = { other: [.62, .77, 1.0], you: [.27, .47, 1.0], hit: [1.0, .50, .44] };
  const SCREEN = { c: [-.45, 1.52, -.985], h: [.86, .56] };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const mix3 = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
  const smooth = t => t * t * (3 - 2 * t);
  const out = t => 1 - (1 - t) ** 3;

  function parts() {
    const p = [], O = [0, .3, -1.7];
    const box = (x, y, z, hx, hy, hz, r, col, gloss = .8, d = 0) => p.push({ c: [x + O[0], y + O[1], z + O[2]], h: [hx, hy, hz], r, col, gloss, d, s: 0 });
    const knob = (x, y, r, len, col, d) => p.push({ c: [x + O[0], y + O[1], .6 + O[2]], h: [r, r, len], r: 0, col, gloss: 1, d, s: 1 });
    box(0, .92, 0, 1.75, .90, .60, .15, IVORY);                                   // body
    box(-.45, 1.22, .62, .97, .67, .07, .07, NAVY, 1.2, .25);                     // bezel
    for (const x of [-1.35, 1.35]) { box(x, 1.96, 0, .10, .30, .17, .07, IVORY, .8, .35); box(x, -.02, .30, .20, .08, .22, .05, BLUE, 1, .15); }
    box(0, 2.22, 0, 1.52, .095, .13, .09, BLUE, 1.2, .45);                        // handle
    for (let i = 0; i < 6; i++) box(-1.22 + i * .31, .30, .61, .105, .055, .05, .03, i === 2 ? BLUE : PALE, .9, .30 + i * .03);
    knob(.98, 1.52, .20, .20, PALE, .40); knob(1.42, 1.52, .14, .16, PALE, .44);
    for (let i = 0; i < 6; i++) box(.90 + (i % 3) * .28, 1.08 - (i / 3 | 0) * .20, .61, .095, .055, .05, .03, i % 2 ? PALE : BLUE, .9, .42 + i * .03);
    knob(.98, .42, .12, .13, [.70, .74, .80], .5); knob(1.42, .42, .12, .13, [.70, .74, .80], .54);
    p.push({ c: [0, .1, -1.7], h: [2.5, .1, 1.05], r: .05, col: PALE, gloss: .7, d: -.2, s: 0 });         // plinth
    p.push({ c: [0, .15, RAIL_Z], h: [3.44, .15, .40], r: .05, col: [.80, .83, .88], gloss: .6, d: .2, s: 0 }); // rail
    for (const [x, z] of [[-5.4, -7.5], [4.9, -8.2]]) {                            // shelves in the haze
      for (const dx of [-1.6, 1.6]) p.push({ c: [x + dx, 2.4, z], h: [.07, 2.4, .5], r: .02, col: [.55, .62, .74], gloss: .3, d: -.5, s: 0 });
      for (const y of [1.0, 2.6, 4.2]) p.push({ c: [x, y, z], h: [1.7, .06, .55], r: .02, col: [.55, .62, .74], gloss: .3, d: -.5, s: 0 });
      for (const [dx, y, w, h] of [[-.8, 1.0, .5, .36], [.6, 1.0, .7, .28], [-.3, 2.6, .8, .42], [1.1, 2.6, .3, .5], [-.9, 4.2, .45, .3]])
        p.push({ c: [x + dx, y + .06 + h, z], h: [w, h, .4], r: .06, col: dx > 0 ? [.45, .55, .78] : [.80, .82, .85], gloss: .4, d: -.5, s: 0 });
    }
    return p;
  }

  function create(canvas, { reduced }) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) return null;
    const P = { main: program(gl, GLKit.VS, GLKit.FS), glass: program(gl, GLKit.VS, GLKit.GLASS), copy: program(gl, GLKit.COPY_VS, GLKit.COPY_FS), dust: program(gl, GLKit.DUST_VS, GLKit.DUST_FS) };
    const box = mesh(gl, boxMesh()), knob = mesh(gl, knobMesh()), empty = gl.createVertexArray();
    const solid = parts();
    const st = { p: 0, time: 0, intro: reduced ? 9 : 0, blocks: [], shards: [], req: null, glitch: 0, pulse: [0, -1, 0], shake: 0, mx: 0, my: 0, cx: 0, cy: 0, on: false, scale: 1, slow: 0 };
    let W = 0, H = 0, fbo = {}, cam = {}, last = 0, raf = 0, onFrame = () => {};

    const font = (px, face = "DIN Alternate") => `700 ${px}px "${face}", "Bahnschrift", "Avenir Next", sans-serif`;
    const railTex = texture(gl, 2048, 96, (c, w, h) => {
      const u = w / (6 + .24 / HOUR);
      c.fillStyle = "#1b2f63"; c.font = font(50); c.textBaseline = "middle";
      for (let m = 0; m <= 24; m++) {
        const x = (m / 4 + .12 / HOUR) * u, full = m % 4 === 0;
        c.fillRect(x - 1.5, 0, 3, full ? 26 : m % 2 ? 9 : 16);
        if (full) { c.textAlign = m === 0 ? "left" : m === 24 ? "right" : "center"; c.fillText(LabSim.hhmm(480 + m * 15), m === 0 ? 14 : m === 24 ? w - 14 : x, 62); }
      }
    });
    const plateTex = texture(gl, 512, 128, (c, w, h) => { c.fillStyle = "#20356f"; c.font = font(92); c.textBaseline = "middle"; c.fillText("EE-205", 8, h / 2 + 4); });
    const label = (name, from, dur, you) => {
      const w = Math.round(dur / 60 * 400);
      return texture(gl, w, 220, c => {
        c.fillStyle = you ? "#ffffff" : "#0d1f4d"; c.textAlign = "center"; c.textBaseline = "middle";
        c.font = font(84); c.fillText(name, w / 2, 78);
        c.font = font(dur < 45 ? 44 : 52); c.fillText(dur < 45 ? LabSim.hhmm(from) : `${LabSim.hhmm(from)} – ${LabSim.hhmm(from + dur)}`, w / 2, 156);
      });
    };
    const xOf = (from, dur) => (from + dur / 2 - 660) / 60 * HOUR;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), r = canvas.getBoundingClientRect();
      let s = dpr * st.scale; const cap = Math.sqrt(2.9e6 / Math.max(1, r.width * r.height)); s = Math.min(s, cap);
      const w = Math.max(2, Math.round(r.width * s)), h = Math.max(2, Math.round(r.height * s));
      if (w === W && h === H) return;
      W = canvas.width = w; H = canvas.height = h;
      for (const k of ["col", "dep"]) if (fbo[k]) gl.deleteRenderbuffer(fbo[k]);
      if (fbo.tex) { gl.deleteTexture(fbo.tex); gl.deleteFramebuffer(fbo.ms); gl.deleteFramebuffer(fbo.rs); }
      fbo = { ms: gl.createFramebuffer(), rs: gl.createFramebuffer(), col: gl.createRenderbuffer(), dep: gl.createRenderbuffer(), tex: gl.createTexture() };
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.ms);
      gl.bindRenderbuffer(gl.RENDERBUFFER, fbo.col); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, W, H); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, fbo.col);
      gl.bindRenderbuffer(gl.RENDERBUFFER, fbo.dep); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT24, W, H); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, fbo.dep);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.rs); gl.bindTexture(gl.TEXTURE_2D, fbo.tex);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(W, H))) + 1, gl.RGBA8, W, H);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fbo.tex, 0);
    }

    function camera() {
      const asp = W / H, tn = Math.tan(FOV / 2), e = smooth(clamp(st.p / .55));
      const D = Math.max(3.85 / (tn * asp), 8.2), S = SCREEN.c;
      const near = Math.min(SCREEN.h[1] * .95 / tn, SCREEN.h[0] * .95 / (tn * asp));
      const a = [st.cx * .55, 1.0 + D * .175 - st.cy * .3, 1.3 + D * .96], b = [S[0], S[1], S[2] + near];
      const eye = mix3(a, b, e), tgt = mix3([0, asp < 1 ? .75 : .55, 0], S, smooth(clamp(st.p / .42)));
      if (st.shake > 0) { eye[0] += Math.sin(st.time * 70) * st.shake * .05; eye[1] += Math.cos(st.time * 83) * st.shake * .04; }
      const view = M.look(eye, tgt);
      cam = { eye, view, vp: M.mul(M.persp(FOV, asp, .05, 60), view), D, tn, asp, e };
    }

    function step(dt) {
      st.time += dt; st.intro += dt;
      st.cx += (st.mx - st.cx) * (1 - Math.exp(-dt * 3)); st.cy += (st.my - st.cy) * (1 - Math.exp(-dt * 3));
      st.glitch = Math.max(0, st.glitch - dt * .9); st.shake = Math.max(0, st.shake - dt * 3.5);
      if (st.pulse[1] >= 0) { st.pulse[1] += dt; if (st.pulse[1] > 2.5) st.pulse[1] = -1; }
      const r = st.req;
      if (r) {
        const px = r.x; r.x += (r.tx - r.x) * (1 - Math.exp(-dt * 20)); r.v = mix(r.v, (r.x - px) / Math.max(dt, .001), .25); r.a = Math.min(1, r.a + dt * 3);
        if (r.fall) {
          r.ft += dt / .24; r.y = mix(HOVER, r.fall.stop, clamp(r.ft) ** 2);
          if (r.ft >= 1) { const done = r.fall.done; r.fall = null; done(); }
        } else r.y = HOVER + Math.sin(st.time * 1.8) * .035 + (1 - out(r.a)) * .7;
      }
      for (const b of st.blocks) { b.a = Math.min(1, b.a + dt * 4); b.flash = Math.max(0, b.flash - dt * 1.4); if (b.y > REST) { b.vy -= 26 * dt; b.y += b.vy * dt; if (b.y <= REST) { if (b.vy < -2.2) { b.vy *= -.22; b.y = REST + .001; if (b.land) { b.land(); b.land = null; } } else b.y = REST; } } if (b.gone) b.fade -= dt * 3; }
      st.blocks = st.blocks.filter(b => !b.gone || b.fade > 0);
      for (const s of st.shards) { s.life -= dt; s.v[1] -= 9 * dt; for (let i = 0; i < 3; i++) s.c[i] += s.v[i] * dt; if (s.c[1] < s.h[1]) { s.c[1] = s.h[1]; s.v[1] *= -.35; s.v[0] *= .7; s.v[2] *= .7; s.w *= .6; } s.rz += s.w * dt; s.rx += s.w * .7 * dt; }
      st.shards = st.shards.filter(s => s.life > 0);
    }

    const use = pr => { gl.useProgram(pr.p); return pr.u; };
    function drawMesh(u, shape, o, m) {
      gl.uniformMatrix4fv(u.uM, false, m || M.place(o.c, o.rz || 0, o.rx || 0)); gl.uniform3fv(u.uH, o.h); gl.uniform1f(u.uR, o.r ?? .05); gl.uniform1i(u.uShape, shape);
      const g = shape === 1 ? knob : box; gl.bindVertexArray(g.vao); gl.drawElements(gl.TRIANGLES, shape === 2 ? 0 : g.n, gl.UNSIGNED_SHORT, 0);
    }
    // A flat quad uses the +z face of the box mesh. Its vertices collapse to the corners.
    const FACE = box.n / 6;
    function drawQuad(u, c, h, rz = 0, rx = 0) {
      gl.uniformMatrix4fv(u.uM, false, M.place(c, rz, rx)); gl.uniform3f(u.uH, h[0], h[1], 1); gl.uniform1i(u.uShape, 2);
      gl.bindVertexArray(box.vao); gl.drawElements(gl.TRIANGLES, FACE, gl.UNSIGNED_SHORT, FACE * 5 * 2);
    }
    const partState = o => { const t = out(clamp((st.intro - .35 - o.d * 1.6) / 1.15)); return { t, c: o.d < 0 ? o.c : [o.c[0] * mix(1.5, 1, t), mix(o.c[1] * 1.5 + .7, o.c[1], t), o.c[2] + (1 - t) * (o.c[2] + 1.7) * 2.5] }; };
    const glassList = () => {
      const l = st.blocks.map(b => ({ c: [b.x, b.y, RAIL_Z], h: [b.dur / 120 * HOUR - .012, BH, BD], r: .07, tint: mix3(b.you ? TINT.you : TINT.other, TINT.hit, Math.min(1, b.flash)), a: b.a * b.fade, glow: b.flash * .25, body: b.you ? .62 : .30, tex: b.tex, dur: b.dur, rz: 0 }));
      const r = st.req; if (r) l.push({ c: [r.x, r.y, RAIL_Z], h: [r.dur / 120 * HOUR - .012, BH, BD], r: .07, tint: TINT.you, a: r.a * clamp(1 - st.p * 6), glow: 0, body: .62, tex: r.tex, dur: r.dur, rz: clamp(-r.v * .035, -.22, .22) });
      return l.filter(b => b.a > .01);
    };

    function render() {
      resize(); camera();
      const { eye, vp, view, D } = cam, inScreen = cam.e > .985, glass = inScreen ? [] : glassList();
      const hero = smooth(clamp((st.p - .45) / .25));
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.ms); gl.viewport(0, 0, W, H); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      let u = use(P.copy); gl.uniform1f(u.uSky, 1); gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE);
      u = use(P.main);
      gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform3fv(u.uEye, eye); gl.uniform1f(u.uT, st.time); gl.uniform1f(u.uFogN, D + 1.6); gl.uniform1f(u.uAlpha, 1); gl.uniform1i(u.uTex, 0);
      gl.uniform4f(u.uPulse, ...st.pulse, 0); gl.uniform4f(u.uSig, Math.min(1, st.glitch), 1 - .35 * hero, mix(1, .42, hero), hero); gl.uniform2f(u.uAsp, SCREEN.h[0] / SCREEN.h[1], 1);
      const sh = [], shh = [];
      const cast = (c, h, k) => { sh.push(c[0], c[2], h[0], h[2]); shh.push(c[1] - h[1], k); };
      cast([0, 1.3, -1.7], [1.75, 1.0, .6], .62 * partState(solid[0]).t); cast([0, .1, -1.7], [2.5, .1, 1.05], .45); cast([0, .15, RAIL_Z], [3.44, .15, .4], .5);
      for (const b of glass.slice(0, 9)) cast(b.c, b.h, .5 * b.a);
      gl.uniform4fv(u.uSh, sh); gl.uniform2fv(u.uShH, shh); gl.uniform1i(u.uShN, shh.length / 2);

      const opaque = mir => {
        gl.uniform1f(u.uMir, mir); gl.frontFace(mir < 0 ? gl.CW : gl.CCW);
        if (!inScreen) {
          gl.uniform1i(u.uMat, 0);
          for (const o of solid) { const s = partState(o); if (s.t <= 0) continue; gl.uniform3fv(u.uCol, o.col); gl.uniform1f(u.uGloss, o.gloss); gl.uniform1f(u.uHaze, 1 - s.t); drawMesh(u, o.s, { ...o, c: s.c }); }
          if (mir < 0) for (const b of glass) { gl.uniform3fv(u.uCol, mix3(b.tint, [.85, .9, 1], .45)); gl.uniform1f(u.uHaze, .25 + .75 * (1 - b.a)); gl.uniform1f(u.uGloss, .5); drawMesh(u, 0, b); }
        }
        const b = partState(solid[1]); gl.uniform1i(u.uMat, 1); gl.uniform1f(u.uHaze, 1 - b.t);
        if (b.t > .5) drawQuad(u, [b.c[0], b.c[1], b.c[2] + .075], SCREEN.h);
        gl.uniform1f(u.uHaze, 0);
      };
      if (!inScreen) {
        opaque(-1);
        gl.enable(gl.BLEND); gl.frontFace(gl.CCW); gl.uniform1f(u.uMir, 1); gl.uniform1i(u.uMat, 3); drawQuad(u, [0, 0, 0], [40, 40], 0, -Math.PI / 2); gl.disable(gl.BLEND);
      }
      opaque(1);
      if (!inScreen) {
        gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE); gl.uniform1i(u.uMat, 2); gl.uniform1f(u.uGloss, 0); gl.activeTexture(gl.TEXTURE0);
        const railIn = clamp((st.intro - 1.3) / .7), plateIn = clamp((st.intro - 1.6) / .6);
        gl.uniform1f(u.uAlpha, railIn); gl.bindTexture(gl.TEXTURE_2D, railTex); drawQuad(u, [0, .15, RAIL_Z + .402], [3.42, .13]);
        gl.uniform1f(u.uAlpha, plateIn); gl.bindTexture(gl.TEXTURE_2D, plateTex); drawQuad(u, [1.2, .98, -1.095], [.36, .09]);
        gl.uniform1f(u.uAlpha, 1);
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo.rs); gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fbo.tex);
      const anyGlass = glass.length || st.shards.length; if (anyGlass) gl.generateMipmap(gl.TEXTURE_2D);
      u = use(P.copy); gl.uniform1f(u.uSky, 0); gl.uniform1i(u.uScene, 0); gl.disable(gl.CULL_FACE); gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (inScreen) return;
      gl.enable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (anyGlass) {
        u = use(P.glass); gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniformMatrix4fv(u.uView, false, view); gl.uniform3fv(u.uEye, eye); gl.uniform2f(u.uRes, W, H); gl.uniform1i(u.uScene, 0); gl.uniform1f(u.uMir, 1); gl.uniform1f(u.uFrost, 1.2);
        const all = [...glass, ...st.shards.map(s => ({ ...s, tint: TINT.hit, a: clamp(s.life * 1.6), glow: .1, body: .3, r: .03 }))];
        for (const back of [1, 0]) { gl.cullFace(back ? gl.FRONT : gl.BACK); gl.uniform1i(u.uBack, back); gl.depthMask(!back); for (const b of all) { gl.uniform3fv(u.uTint, b.tint); gl.uniform1f(u.uAlpha, b.a); gl.uniform1f(u.uGlow, b.glow); gl.uniform1f(u.uBody, b.body); drawMesh(u, 0, b); } }
        gl.depthMask(true); gl.cullFace(gl.BACK);
        u = use(P.main); gl.uniform1i(u.uMat, 4); gl.uniform1f(u.uMir, 1);
        for (const b of glass) { gl.uniform1f(u.uAlpha, b.a); gl.bindTexture(gl.TEXTURE_2D, b.tex); drawQuad(u, [b.c[0], b.c[1], RAIL_Z + BD + .004], [b.dur / 120 * HOUR * .94, BH * .82], b.rz); }
      }
      gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST);
      u = use(P.dust); gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform1f(u.uT, st.time); gl.uniform1f(u.uPx, H / (2 * cam.tn)); gl.uniform1f(u.uAlpha, .8 * (1 - cam.e)); gl.bindVertexArray(empty); gl.drawArrays(gl.POINTS, 0, 130);
    }

    function frame(now) {
      raf = 0; if (!st.on) return;
      const ms = now - last; last = now;
      if (ms < 200) { // Drop resolution, never frames, on slow machines.
        st.slow = mix(st.slow, ms, .05);
        if (st.slow > 24 && st.scale > .5 && st.intro > 3) { st.scale = Math.max(.5, st.scale * .8); st.slow = 16; }
      }
      step(Math.min(ms / 1000, .05)); render(); onFrame(api); raf = requestAnimationFrame(frame);
    }

    const api = {
      run(on) { if (st.on === on) return; st.on = on; if (on) { last = performance.now(); raf = raf || requestAnimationFrame(frame); } },
      progress(p) { st.p = p; }, mouse(x, y) { if (!reduced) { st.mx = x; st.my = y; } }, onFrame(f) { onFrame = f; },
      get intro() { return st.intro; }, skipIntro() { st.intro = Math.max(st.intro, 3); },
      add(b, land) { st.blocks.push({ ...b, x: xOf(b.from, b.dur), y: 3.6, vy: 0, a: 0, fade: 1, flash: 0, land, tex: label(b.name, b.from, b.dur, b.you) }); },
      remove(id) { for (const b of st.blocks) if (b.id === id) b.gone = true; },
      request(r) { st.req = r && { ...r, x: xOf(r.from, r.dur), tx: xOf(r.from, r.dur), y: HOVER, v: 0, a: 0, ft: 0, tex: label(r.name, r.from, r.dur, true) }; },
      move(from) { const r = st.req; if (!r) return; r.from = from; r.tx = xOf(from, r.dur); gl.deleteTexture(r.tex); r.tex = label(r.name, from, r.dur, true); },
      drop(hitIds, done) {
        const r = st.req; r.x = r.tx; r.ft = 0;
        r.fall = { stop: hitIds.length ? REST + BH * 2 : REST, done: () => {
          if (hitIds.length) {
            for (const b of st.blocks) if (hitIds.includes(b.id)) b.flash = 1.2;
            st.glitch = 1.6; st.shake = reduced ? 0 : 1; st.pulse = [r.x, 0, 1];
            const n = Math.round(10 + r.dur / 4), L = r.dur / 60 * HOUR;
            for (let i = 0; i < n; i++) { const s = .045 + Math.random() * .085; st.shards.push({ c: [r.x + (Math.random() - .5) * L, r.y + (Math.random() - .5) * .5, RAIL_Z + (Math.random() - .5) * .5], h: [s * (1 + Math.random()), s, s * .8], v: [(Math.random() - .5) * 4.4, 1 + Math.random() * 3.4, Math.random() * 3 - .6], w: (Math.random() - .5) * 14, rz: Math.random() * 3, rx: Math.random() * 3, life: 1.3 + Math.random() * .6 }); }
          } else { st.pulse = [r.x, 0, 0]; st.blocks.push({ ...r, y: REST, vy: 0, a: 1, fade: 1, flash: 0, fall: null }); }
          st.req = null; done();
        } };
      },
      pxPerMinute() { return canvas.clientHeight / (2 * cam.tn * Math.abs(cam.eye[2] - RAIL_Z)) * HOUR / 60; },
      project(p) { const v = cam.vp; if (!v) return null; const w = v[3] * p[0] + v[7] * p[1] + v[11] * p[2] + v[15]; return [(v[0] * p[0] + v[4] * p[1] + v[8] * p[2] + v[12]) / w * .5 + .5, .5 - (v[1] * p[0] + v[5] * p[1] + v[9] * p[2] + v[13]) / w * .5]; },
    };
    return api;
  }

  window.LabScene = { create };
})();
