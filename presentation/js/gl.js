/* Small WebGL2 toolkit for the opening scene: matrices, two meshes, shaders. No libraries. */
(function () {
  const M = {
    persp(fov, asp, n, f) {
      const t = 1 / Math.tan(fov / 2), d = 1 / (n - f);
      return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * d, -1, 0, 0, 2 * f * n * d, 0]);
    },
    look(e, c) {
      let z = [e[0] - c[0], e[1] - c[1], e[2] - c[2]], l = Math.hypot(...z); z = z.map(v => v / l);
      let x = [z[2], 0, -z[0]]; l = Math.hypot(...x) || 1; x = x.map(v => v / l);
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      const d = a => -(a[0] * e[0] + a[1] * e[1] + a[2] * e[2]);
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1]);
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return o;
    },
    // Translation with rotation about z, then x.
    place(p, rz = 0, rx = 0) {
      const c = Math.cos(rz), s = Math.sin(rz), a = Math.cos(rx), b = Math.sin(rx);
      return new Float32Array([c, s * a, s * b, 0, -s, c * a, c * b, 0, 0, -b, a, 0, p[0], p[1], p[2], 1]);
    },
  };

  /* Rounded box. Each coordinate is sign*(1+u): u runs 0..1 across the rounded corner,
     so the vertex shader can build any size and radius from one mesh. */
  function boxMesh(k = 4) {
    const line = [];
    for (let i = k; i >= 0; i--) line.push(-1 - i / k);
    for (let i = 0; i <= k; i++) line.push(1 + i / k);
    const v = [], ix = [], n = line.length;
    for (let axis = 0; axis < 3; axis++) for (const s of [-2, 2]) {
      const base = v.length / 3;
      for (const a of line) for (const b of line) {
        const p = [0, 0, 0]; p[axis] = s; p[(axis + 1) % 3] = a; p[(axis + 2) % 3] = b; v.push(...p);
      }
      for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) {
        const q = base + i * n + j;
        if (s > 0) ix.push(q, q + n, q + 1, q + 1, q + n, q + n + 1);
        else ix.push(q, q + 1, q + n, q + 1, q + n + 1, q + n);
      }
    }
    return { v, ix };
  }

  // Disc-capped cylinder along +z with a bevel. Radius 1, depth 1.
  function knobMesh(seg = 36) {
    const prof = [[1, 0, 1, 0], [1, .82, 1, 0], [.96, .95, .7, .7], [.86, 1, 0, 1], [0, 1, 0, 1]];
    const v = [], nr = [], ix = [];
    for (const [r, z, a, b] of prof) for (let i = 0; i <= seg; i++) {
      const t = i / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      v.push(r * c, r * s, z); nr.push(a * c, a * s, b);
    }
    for (let p = 0; p < prof.length - 1; p++) for (let i = 0; i < seg; i++) {
      const q = p * (seg + 1) + i;
      ix.push(q, q + 1, q + seg + 1, q + 1, q + seg + 2, q + seg + 1);
    }
    return { v, n: nr, ix };
  }

  const VS = `#version 300 es
layout(location=0) in vec3 v; layout(location=1) in vec3 nr;
uniform mat4 uVP,uM; uniform vec3 uH; uniform float uR,uMir; uniform int uShape;
out vec3 wp,wn; out vec2 uv;
void main(){
  vec3 p,n;
  if(uShape==0){ vec3 s=sign(v),u=abs(v)-1.; float r=min(uR,min(uH.x,min(uH.y,uH.z)));
    n=normalize(s*u); p=s*(uH-r)+n*r; }
  else if(uShape==1){ p=v*uH; n=normalize(nr/uH); }
  else { p=vec3(sign(v.xy)*uH.xy,0.); n=vec3(0,0,1); }
  uv=p.xy/uH.xy*.5+.5;
  vec4 w=uM*vec4(p,1.); w.y*=uMir; wn=mat3(uM)*n; wn.y*=uMir; wp=w.xyz; gl_Position=uVP*w;
}`;

  const LIGHT = `
uniform vec3 uEye; uniform float uT;
const vec3 HOR=vec3(.735,.795,.870), TOP=vec3(.900,.930,.965);
vec3 env(vec3 d){
  vec3 c=mix(HOR,TOP,smoothstep(0.,.8,d.y));
  if(d.y<0.) c=mix(HOR,vec3(.56,.63,.73),smoothstep(0.,-.6,d.y));
  c*=1.-.38*smoothstep(.16,0.,abs(d.y-.10));
  vec2 p=d.xz/max(d.y,.06);
  c+=1.15*step(0.,d.y)*smoothstep(.95,.7,abs(p.x+.7))*smoothstep(.6,.4,abs(p.y-.35));
  return c;
}`;

  const FS = `#version 300 es
precision highp float; in vec3 wp,wn; in vec2 uv; out vec4 o;
uniform vec3 uCol; uniform float uGloss,uFogN,uHaze,uAlpha,uMir; uniform int uMat,uShN;
uniform vec4 uSh[12]; uniform vec2 uShH[12]; uniform vec4 uPulse,uSig; uniform vec2 uAsp; uniform sampler2D uTex;
${LIGHT}
const vec3 L=vec3(-.420,.680,.601);
float shade(vec3 p){
  float s=1.;
  for(int i=0;i<uShN;i++){
    float h=uShH[i].x-p.y; if(h<-.02) continue; h=max(h,0.);
    vec2 d=abs(p.xz-uSh[i].xy+L.xz/L.y*h*.7); float b=.05+.42*h;
    s*=1.-uShH[i].y/(1.+h*.7)*smoothstep(b,-b,d.x-uSh[i].z)*smoothstep(b,-b,d.y-uSh[i].w);
  } return s;
}
float hash(float x){ return fract(sin(x*91.7)*4375.5); }
vec3 scope(vec2 q){
  vec3 c=vec3(.0275,.0745,.1882);
  vec2 g=abs(fract(q*8.+.5)-.5)/fwidth(q*8.); float ln=1.-min(min(g.x,g.y),1.);
  c+=vec3(.055,.11,.22)*ln*uSig.z;
  float gl=uSig.x, ph=q.x*9.-uT*1.5, k=uSig.w;
  float amp=mix(.27,.055,k), y0=mix(0.,-.42,k);
  float y=y0+amp*sin(ph)+gl*.22*(hash(floor(q.x*46.)+floor(uT*22.))-.5);
  float dy=amp*9.*cos(ph), d=abs(q.y-y)/sqrt(1.+dy*dy);
  vec3 ink=mix(vec3(.42,.65,1.),vec3(1.,.42,.34),gl);
  float w=mix(.0075,.0030,k);
  c+=ink*(smoothstep(w,w*.35,d)+ .22*exp(-d*mix(38.,60.,k)))*uSig.y;
  return c;
}
void main(){
  if(uMir<0. && wp.y>0.002) discard;
  vec3 n=normalize(wn), V=normalize(uEye-wp); float a=uAlpha; vec3 c;
  if(uMat==4){ vec4 t=texture(uTex,vec2(uv.x,1.-uv.y)); o=vec4(t.rgb/max(t.a,.001),t.a*a); return; }
  if(uMat==1){ c=scope((uv-.5)*uAsp); }
  else {
    if(!gl_FrontFacing) n=-n;
    float amb=.62+.38*(n.y*.5+.5), nl=max(dot(n,L),0.), sh=n.y>.5&&uMir>0.?shade(wp):1.;
    vec3 base=uCol;
    if(uMat==2){ vec4 t=texture(uTex,vec2(uv.x,1.-uv.y)); base=t.rgb/max(t.a,.001); a*=t.a; }
    c=base*(amb*vec3(.78,.81,.87)+nl*vec3(.40,.36,.30))*mix(vec3(.40,.48,.68),vec3(1.),sh);
    float F=.05+.95*pow(1.-max(dot(n,V),0.),5.);
    c+=env(reflect(-V,n))*F*uGloss*sh;
    if(uMat==3){
      c=mix(vec3(.80,.845,.905),vec3(.90,.925,.955),smoothstep(6.,-1.,wp.z))*mix(vec3(.50,.59,.76),vec3(1.),sh);
      float d=length(wp.xz-vec2(uPulse.x,1.3)), r=(d-uPulse.y*5.)*2.6;
      c=mix(c,uPulse.z>0.5?vec3(1.,.55,.47):vec3(.40,.58,1.),.75*exp(-r*r)*exp(-uPulse.y*3.)*step(0.,uPulse.y));
      a=mix(.80,.60,pow(1.-max(V.y,0.),4.));
    }
    if(uMat==0) c*=mix(.80,1.,smoothstep(0.,.5,abs(wp.y)));
  }
  float dist=length(wp-uEye), f=1.-exp(-max(dist-uFogN,0.)*.17); f=max(f,uHaze);
  if(uMat==3) a=mix(a,1.,f);
  if(uMir<0.) f=max(f,smoothstep(0.,1.5,-wp.y));
  vec3 dir=normalize(wp-uEye); if(uMat!=1||uHaze>0.||uMir<0.) c=mix(c,mix(HOR,TOP,smoothstep(-.02,.30,dir.y))*1.02,f);
  o=vec4(c,a);
}`;

  const GLASS = `#version 300 es
precision highp float; in vec3 wp,wn; in vec2 uv; out vec4 o;
uniform sampler2D uScene; uniform vec2 uRes; uniform vec3 uTint; uniform float uAlpha,uFrost,uGlow,uBody; uniform mat4 uView; uniform int uBack;
${LIGHT}
void main(){
  vec3 n=normalize(wn), V=normalize(uEye-wp);
  if(uBack==1){ n=-n; float e=pow(1.-max(dot(n,V),0.),2.5); o=vec4(mix(uTint,vec3(1.),.55),e*.40*uAlpha); return; }
  float nv=max(dot(n,V),0.), F=.04+.96*pow(1.-nv,4.);
  vec2 off=-(mat3(uView)*n).xy*.055, st=gl_FragCoord.xy/uRes; float lod=uFrost;
  vec3 c=vec3(textureLod(uScene,st+off*.90,lod).r,textureLod(uScene,st+off,lod).g,textureLod(uScene,st+off*1.10,lod).b);
  c*=mix(vec3(1.),uTint,.62+.38*pow(1.-nv,1.5));
  c=mix(c+uTint*.12,uTint*vec3(.62,.70,.95),uBody)+uTint*uGlow;
  c=mix(c,env(reflect(-V,n)),min(F*.95,.85));
  o=vec4(c,uAlpha);
}`;

  const COPY_VS = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); uv=p; gl_Position=vec4(p*2.-1.,0,1); }`;
  const COPY_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uScene; uniform float uSky;
void main(){ o=uSky>.5?vec4(mix(vec3(.735,.795,.870),vec3(.900,.930,.965),smoothstep(.48,.95,uv.y))*1.02,1.):vec4(texture(uScene,uv).rgb,1.); }`;

  const DUST_VS = `#version 300 es
uniform mat4 uVP; uniform float uT,uPx; out float a;
float h(float x){ return fract(sin(x*127.1)*43758.5); }
void main(){ float i=float(gl_VertexID); vec3 p=vec3(h(i)*14.-7.,mod(h(i+.3)*6.-uT*(.10+.16*h(i+.7)),6.),h(i+.5)*11.-6.);
  p.x+=.35*sin(uT*.4+i); gl_Position=uVP*vec4(p,1.); gl_PointSize=uPx*(.018+.03*h(i+.9))/gl_Position.w; a=smoothstep(0.,.6,p.y)*(.35+.5*h(i+.2)); }`;
  const DUST_FS = `#version 300 es
precision mediump float; in float a; out vec4 o; uniform float uAlpha;
void main(){ float d=length(gl_PointCoord-.5); o=vec4(1.,1.,1.,a*uAlpha*smoothstep(.5,.1,d)); }`;

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace("[0]", "")] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }

  function mesh(gl, m) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buf = (data, loc) => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0); };
    buf(m.v, 0); if (m.n) buf(m.n, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(m.ix), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, n: m.ix.length };
  }

  function texture(gl, w, h, draw) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const e = gl.getExtension("EXT_texture_filter_anisotropic"); if (e) gl.texParameterf(gl.TEXTURE_2D, e.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  window.GLKit = { M, boxMesh, knobMesh, mesh, program, texture, VS, FS, GLASS, COPY_VS, COPY_FS, DUST_VS, DUST_FS };
})();
