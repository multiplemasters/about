// Position-based-dynamics necklace: two chains anchored at the top, meeting at a
// bail, with a rigid 6-particle locket body hanging from it.
// Pure maths (no DOM / three.js) so it can be unit-tested in node.
//
// Units are metres, gravity is real (9.81 m/s^2).

export const LOCKET_REST = {
  // Particle positions in the locket's own frame (origin = centre of the body).
  // T is the bail ring centre, where both chain halves are attached.
  T: [0, 0.038, 0],
  B: [0, -0.032, 0],
  L: [-0.026, 0, 0],
  R: [0.026, 0, 0],
  F: [0, 0, 0.013],
  K: [0, 0, -0.013],
  mass: { T: 3, B: 7, L: 7, R: 7, F: 7, K: 7 },
  // chain-vs-locket collision ellipsoid
  ellipsoid: [0.0305, 0.0375, 0.0105],
};

const DEFAULTS = {
  anchorX: 0.11,
  anchorY: 0.25,
  segPerHalf: 27,
  segLen: 0.0105,
  chainMass: 1,
  gravity: 9.81,
  step: 1 / 2400, // physics sub-step (s)
  iterations: 4,
  chainDamp: 0.9, // 1/s
  locketDamp: 0.5, // 1/s
  twistDamp: 1.6, // 1/s, damps locket spin about its own centre
  slideFriction: 3, // 1/s, drag of the bail ring sliding along the chain
  align: 14, // rad/s^2, makes locket prefer showing front or back to viewer
  wallZ: -0.24,
  grabOmega: 38, // rad/s: stiffness of the finger-spring (critically damped)
  grabMaxAccel: 70, // m/s^2: a finger can only pull so hard
};

export class NecklaceSim {
  constructor(opts = {}) {
    const o = (this.o = { ...DEFAULTS, ...opts });
    const nSeg = o.segPerHalf;
    this.nSeg = nSeg;
    this.M = 2 * nSeg; // number of chain segments (one continuous chain, anchor to anchor)
    this.chainIdx = [];
    for (let i = 0; i <= this.M; i++) this.chainIdx.push(i);
    this.T = this.M + 1; // bail ring particle: slides along the chain
    const base = this.M + 2;
    // locket particle ids
    this.lk = { T: this.T, B: base, L: base + 1, R: base + 2, F: base + 3, K: base + 4 };
    this.lkOrder = ['T', 'B', 'L', 'R', 'F', 'K'];
    this.n = base + 5;
    const n = this.n;

    this.pos = new Float64Array(3 * n);
    this.vel = new Float64Array(3 * n);
    this.pp = new Float64Array(3 * n); // predicted
    this.inv = new Float64Array(n);

    // ---- constraints
    const ci = [], cj = [], cl = [];
    const add = (a, b, l) => { ci.push(a); cj.push(b); cl.push(l); };
    for (let i = 0; i < this.M; i++) add(i, i + 1, o.segLen);
    this.nChainCons = ci.length;
    const ids = this.lkOrder.map((k) => this.lk[k]);
    for (let a = 0; a < 6; a++)
      for (let b = a + 1; b < 6; b++) {
        const pa = LOCKET_REST[this.lkOrder[a]], pb = LOCKET_REST[this.lkOrder[b]];
        add(ids[a], ids[b], Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]));
      }
    this.ci = Int32Array.from(ci);
    this.cj = Int32Array.from(cj);
    this.cl = Float64Array.from(cl);

    // ---- masses
    for (let i = 0; i < n; i++) this.inv[i] = 1 / o.chainMass;
    this.inv[0] = 0;
    this.inv[this.M] = 0;
    for (const k of this.lkOrder) this.inv[this.lk[k]] = 1 / (LOCKET_REST.mass[k] * (o.locketMassScale ?? 1));
    this.locketMassSum = this.lkOrder.reduce((s, k) => s + LOCKET_REST.mass[k], 0);

    // rest-frame centroid of locket particles (to place the mesh origin)
    this.restMean = [0, 0, 0];
    for (const k of this.lkOrder) for (let c = 0; c < 3; c++) this.restMean[c] += LOCKET_REST[k][c] / 6;

    this.grab = null;
    this.costMs = 0;
    this.baseStep = o.step;
    this.gravityVec = [0, -o.gravity, 0]; // m/s^2, can be tilted (e.g. from a phone's accelerometer)
    this.gap = 0;
    this.acc = 0;
    this.time = 0;
    this.reset();
  }

  reset() {
    const o = this.o, p = this.pos, nSeg = this.nSeg;
    const L = nSeg * o.segLen;
    const chord = 0.955 * L;
    const ty = o.anchorY - Math.sqrt(Math.max(chord * chord - o.anchorX * o.anchorX, 1e-6));
    const sag = Math.sqrt((3 / 8) * L * (L - chord));
    const put = (i, x, y, z) => { p[3 * i] = x; p[3 * i + 1] = y; p[3 * i + 2] = z; };
    const aL = [-o.anchorX, o.anchorY], aR = [o.anchorX, o.anchorY], tp = [0, ty];
    for (let i = 0; i <= nSeg; i++) {
      const t = i / nSeg, s = 4 * t * (1 - t) * sag * 0.5;
      put(i, aL[0] + (tp[0] - aL[0]) * t, aL[1] + (tp[1] - aL[1]) * t - s, 0);
    }
    for (let k = 1; k <= nSeg; k++) {
      const t = 1 - k / nSeg, s = 4 * t * (1 - t) * sag * 0.5;
      put(nSeg + k, aR[0] + (tp[0] - aR[0]) * t, aR[1] + (tp[1] - aR[1]) * t - s, 0);
    }
    for (const k of this.lkOrder) {
      const r = LOCKET_REST[k];
      put(this.lk[k], r[0], r[1] + (ty - LOCKET_REST.T[1]), r[2]);
    }
    this.attachJ = nSeg; this.attachU = 0;
    this.aW = this.aW || new Float64Array(4); this.aIdx = this.aIdx || new Int32Array(4);
    this.vel.fill(0);
    // give it a lively spin so both faces are seen when the page loads
    const ids = this.lkOrder.map((k) => this.lk[k]);
    const spin = 13;
    for (const i of ids) {
      const rx = p[3 * i] - 0, rz = p[3 * i + 2];
      this.vel[3 * i] += spin * rz;
      this.vel[3 * i + 2] -= spin * rx;
    }
    this.grab = null;
  }

  // ---------------------------------------------------------------- pose
  // Fills origin[3] (mesh origin, world) and basis[9] (column-major x,y,z axes).
  pose(origin, basis, pos = this.pos) {
    const lk = this.lk;
    const g = (id, c) => pos[3 * id + c];
    let yx = g(lk.T, 0) - g(lk.B, 0), yy = g(lk.T, 1) - g(lk.B, 1), yz = g(lk.T, 2) - g(lk.B, 2);
    let l = Math.hypot(yx, yy, yz) || 1; yx /= l; yy /= l; yz /= l;
    let xx = g(lk.R, 0) - g(lk.L, 0), xy = g(lk.R, 1) - g(lk.L, 1), xz = g(lk.R, 2) - g(lk.L, 2);
    const d = xx * yx + xy * yy + xz * yz;
    xx -= d * yx; xy -= d * yy; xz -= d * yz;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    const zx = xy * yz - xz * yy, zy = xz * yx - xx * yz, zz = xx * yy - xy * yx;
    basis[0] = xx; basis[1] = xy; basis[2] = xz;
    basis[3] = yx; basis[4] = yy; basis[5] = yz;
    basis[6] = zx; basis[7] = zy; basis[8] = zz;
    // centroid of the 6 particles
    let cx = 0, cy = 0, cz = 0;
    for (const k of this.lkOrder) { const id = lk[k]; cx += g(id, 0) / 6; cy += g(id, 1) / 6; cz += g(id, 2) / 6; }
    const m = this.restMean; // origin = centroid - R * restMean
    origin[0] = cx - (xx * m[0] + yx * m[1] + zx * m[2]);
    origin[1] = cy - (xy * m[0] + yy * m[1] + zy * m[2]);
    origin[2] = cz - (xz * m[0] + yz * m[1] + zz * m[2]);
  }

  // Barycentric-ish weights over the 6 locket particles for a point given in locket-local coords.
  locketWeights(q) {
    // minimum-norm solution of  sum w = 1,  sum w*x_i = q   (4 equations, 6 unknowns)
    const pts = this.lkOrder.map((k) => LOCKET_REST[k]);
    const A = [pts.map(() => 1), pts.map((p) => p[0]), pts.map((p) => p[1]), pts.map((p) => p[2])];
    const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 6; k++) M[r][c] += A[r][k] * A[c][k];
    const b = [1, q[0], q[1], q[2]];
    const y = solve4(M, b);
    let w = pts.map((_, k) => A[0][k] * y[0] + A[1][k] * y[1] + A[2][k] * y[2] + A[3][k] * y[3]);
    w = w.map((v) => Math.max(v, 0));
    const s = w.reduce((a, c) => a + c, 0) || 1;
    return { idx: this.lkOrder.map((k) => this.lk[k]), w: w.map((v) => v / s) };
  }

  // Nearest point on the chain to a world-space ray. Returns {idx:[i,j], w:[a,b], dist, point}
  pickChain(ro, rd, maxDist) {
    let best = null;
    const p = this.pos;
    const segs = [];
    for (let i = 0; i < this.M; i++) segs.push([i, i + 1]);
    for (const [a, b] of segs) {
      const r = raySegment(ro, rd, p, a, b);
      if (r.dist < maxDist(r.along) && (!best || r.dist < best.dist)) best = { ...r, a, b };
    }
    if (!best) return null;
    return { idx: [best.a, best.b], w: [1 - best.t, best.t], dist: best.dist, along: best.along, point: best.point };
  }

  setGrab(idx, w, target) {
    this.grab = { idx, w, target: [...target], current: null };
  }
  moveGrab(target) { if (this.grab) this.grab.target = [...target]; }
  releaseGrab() { this.grab = null; this.gap = 0; }

  grabPoint(out = [0, 0, 0]) {
    const g = this.grab; if (!g) return null;
    out[0] = out[1] = out[2] = 0;
    for (let k = 0; k < g.idx.length; k++)
      for (let c = 0; c < 3; c++) out[c] += g.w[k] * this.pos[3 * g.idx[k] + c];
    return out;
  }

  // Instantaneous knock: the touched point is sent off at velocity v (m/s), the rest of the body
  // responds with its own inertia (so an off-centre hit also spins it).
  poke(idx, w, v) {
    let denom = 0;
    for (let k = 0; k < idx.length; k++) denom += this.inv[idx[k]] * w[k] * w[k];
    if (!denom) return;
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k], f = (this.inv[i] * w[k]) / denom;
      for (let c = 0; c < 3; c++) this.vel[3 * i + c] += v[c] * f;
    }
  }

  // ---------------------------------------------------------------- stepping
  advance(dt) {
    this.acc += Math.min(dt, 1 / 20);
    const h = this.o.step;
    let steps = 0;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    while (this.acc >= h && steps < 120) { this._step(h); this.acc -= h; steps++; }
    if (steps === 120) this.acc = 0;
    // slow device? trade a little chain stiffness for frame rate
    if (t0) {
      const ms = performance.now() - t0;
      this.costMs = this.costMs * 0.9 + ms * 0.1;
      if (this.costMs > 7 && this.o.step < 1 / 700) this.o.step *= 1.15;
      else if (this.costMs < 2.5 && this.o.step > this.baseStep) this.o.step = Math.max(this.baseStep, this.o.step / 1.1);
    }
  }

  _step(h) {
    const o = this.o, n = this.n, p = this.pos, v = this.vel, q = this.pp, inv = this.inv;
    this.time += h;
    const lkIds = this.lkOrder.map((k) => this.lk[k]);

    // --- locket "hangs facing the viewer" torque + spin damping (angular, about centroid)
    this._locketTorques(h, lkIds);

    if (this.grab) this._grabForce(h);

    this._slideFriction(h);

    // --- predict
    const isLocket = this._isLocket || (this._isLocket = new Uint8Array(n).map((_, i) => (lkIds.includes(i) ? 1 : 0)));
    const gv = this.gravityVec;
    const dChain = 1 - o.chainDamp * h, dLock = 1 - o.locketDamp * h;
    for (let i = 0; i < n; i++) {
      const i3 = 3 * i;
      if (inv[i] === 0) { q[i3] = p[i3]; q[i3 + 1] = p[i3 + 1]; q[i3 + 2] = p[i3 + 2]; continue; }
      const d = isLocket[i] ? dLock : dChain;
      v[i3] = v[i3] * d + gv[0] * h; v[i3 + 1] = v[i3 + 1] * d + gv[1] * h; v[i3 + 2] = v[i3 + 2] * d + gv[2] * h;
      q[i3] = p[i3] + v[i3] * h; q[i3 + 1] = p[i3 + 1] + v[i3 + 1] * h; q[i3 + 2] = p[i3 + 2] + v[i3 + 2] * h;
    }

    this._updateAttach(q);
    for (let it = 0; it < o.iterations; it++) {
      this._solveAttach(q);
      this._solveDistances(q, it & 1);
      if (it === o.iterations - 1) this._collide(q, p);
    }

    // --- integrate
    const ih = 1 / h;
    for (let i = 0; i < n; i++) {
      const i3 = 3 * i;
      v[i3] = (q[i3] - p[i3]) * ih; v[i3 + 1] = (q[i3 + 1] - p[i3 + 1]) * ih; v[i3 + 2] = (q[i3 + 2] - p[i3 + 2]) * ih;
      p[i3] = q[i3]; p[i3 + 1] = q[i3 + 1]; p[i3 + 2] = q[i3 + 2];
    }
  }

  _locketTorques(h, ids) {
    const p = this.pos, v = this.vel, o = this.o;
    const org = this._org || (this._org = [0, 0, 0]);
    const B = this._B || (this._B = new Array(9).fill(0));
    this.pose(org, B);
    // centroid & per-particle offsets
    let cx = 0, cy = 0, cz = 0, M = 0;
    for (const i of ids) { const m = 1 / this.inv[i]; cx += p[3 * i] * m; cy += p[3 * i + 1] * m; cz += p[3 * i + 2] * m; M += m; }
    cx /= M; cy /= M; cz /= M;
    // angular momentum / inertia (scalar approx.)
    let Lx = 0, Ly = 0, Lz = 0, I = 0;
    for (const i of ids) {
      const m = 1 / this.inv[i];
      const rx = p[3 * i] - cx, ry = p[3 * i + 1] - cy, rz = p[3 * i + 2] - cz;
      const vx = v[3 * i], vy = v[3 * i + 1], vz = v[3 * i + 2];
      Lx += m * (ry * vz - rz * vy); Ly += m * (rz * vx - rx * vz); Lz += m * (rx * vy - ry * vx);
      I += m * (rx * rx + ry * ry + rz * rz);
    }
    I *= 2 / 3;
    if (I < 1e-12) return;
    let wx = Lx / I, wy = Ly / I, wz = Lz / I;
    // alignment: potential well so the face normal prefers +/- world z
    const nx = B[6], ny = B[7], nz = B[8];
    const dotz = nz;
    // n x zhat = (ny, -nx, 0)
    let ax = o.align * dotz * ny, ay = o.align * dotz * -nx, az = 0;
    const damp = o.twistDamp;
    const kx = (ax - damp * wx) * h, ky = (ay - damp * wy) * h, kz = (az - damp * wz) * h;
    for (const i of ids) {
      const rx = p[3 * i] - cx, ry = p[3 * i + 1] - cy, rz = p[3 * i + 2] - cz;
      v[3 * i] += ky * rz - kz * ry;
      v[3 * i + 1] += kz * rx - kx * rz;
      v[3 * i + 2] += kx * ry - ky * rx;
    }
  }

  _grabForce(h) {
    const g = this.grab, inv = this.inv, v = this.vel, p = this.pos, o = this.o;
    let px = 0, py = 0, pz = 0, vx = 0, vy = 0, vz = 0, denom = 0;
    for (let k = 0; k < g.idx.length; k++) {
      const i = g.idx[k], w = g.w[k];
      px += w * p[3 * i]; py += w * p[3 * i + 1]; pz += w * p[3 * i + 2];
      vx += w * v[3 * i]; vy += w * v[3 * i + 1]; vz += w * v[3 * i + 2];
      denom += inv[i] * w * w;
    }
    if (denom === 0) return;
    const ex = g.target[0] - px, ey = g.target[1] - py, ez = g.target[2] - pz;
    const k = o.grabOmega * o.grabOmega, c = 2 * o.grabOmega;
    let ax = k * ex - c * vx, ay = k * ey - c * vy, az = k * ez - c * vz;
    const am = Math.hypot(ax, ay, az);
    if (am > o.grabMaxAccel) { const s = o.grabMaxAccel / am; ax *= s; ay *= s; az *= s; }
    this.gap = Math.hypot(ex, ey, ez);
    const f = h / denom;
    for (let k2 = 0; k2 < g.idx.length; k2++) {
      const i = g.idx[k2], m = inv[i] * g.w[k2] * f;
      v[3 * i] += m * ax; v[3 * i + 1] += m * ay; v[3 * i + 2] += m * az;
    }
  }

  _slideFriction(h) {
    const v = this.vel, p = this.pos, inv = this.inv, j = this.attachJ, T = this.T, t3 = 3 * T;
    const a3 = 3 * j, b3 = 3 * (j + 1);
    let tx = p[b3] - p[a3], ty = p[b3 + 1] - p[a3 + 1], tz = p[b3 + 2] - p[a3 + 2];
    const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
    this._attachWeights();
    const w = this.aW, id = this.aIdx;
    let rvx = v[t3], rvy = v[t3 + 1], rvz = v[t3 + 2];
    for (let k = 0; k < 4; k++) { const n3 = 3 * id[k]; rvx -= w[k] * v[n3]; rvy -= w[k] * v[n3 + 1]; rvz -= w[k] * v[n3 + 2]; }
    const vt = rvx * tx + rvy * ty + rvz * tz;
    const kf = Math.min(1, this.o.slideFriction * h) * vt;
    let d = inv[T];
    for (let k = 0; k < 4; k++) d += w[k] * w[k] * inv[id[k]];
    const s = kf / d;
    v[t3] -= inv[T] * s * tx; v[t3 + 1] -= inv[T] * s * ty; v[t3 + 2] -= inv[T] * s * tz;
    for (let k = 0; k < 4; k++) {
      const n3 = 3 * id[k], f = inv[id[k]] * w[k] * s;
      v[n3] += f * tx; v[n3 + 1] += f * ty; v[n3 + 2] += f * tz;
    }
  }

  // Where along the chain the bail ring currently sits (closest point on nearby segments).
  _updateAttach(q) {
    let bj = this.attachJ, bu = this.attachU, bd = Infinity;
    const T3 = 3 * this.T, tx = q[T3], ty = q[T3 + 1], tz = q[T3 + 2];
    const lo = Math.max(0, this.attachJ - 4), hi = Math.min(this.M - 1, this.attachJ + 4);
    for (let j = lo; j <= hi; j++) {
      const a3 = 3 * j, b3 = 3 * (j + 1);
      const ux = q[b3] - q[a3], uy = q[b3 + 1] - q[a3 + 1], uz = q[b3 + 2] - q[a3 + 2];
      const uu = ux * ux + uy * uy + uz * uz || 1e-12;
      let u = ((tx - q[a3]) * ux + (ty - q[a3 + 1]) * uy + (tz - q[a3 + 2]) * uz) / uu;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const dx = q[a3] + ux * u - tx, dy = q[a3 + 1] + uy * u - ty, dz = q[a3 + 2] + uz * u - tz;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bd - 1e-12) { bd = d; bj = j; bu = u; }
    }
    // refine on the smooth curve the ring is actually constrained to
    for (let it = 0; it < 3; it++) {
      const j = bj, u = bu, u2 = u * u;
      const w = [(1 - u) ** 3 / 6, (3 * u * u2 - 6 * u2 + 4) / 6, (-3 * u * u2 + 3 * u2 + 3 * u + 1) / 6, u * u2 / 6];
      const dw = [-((1 - u) ** 2) / 2, (9 * u2 - 12 * u) / 6, (-9 * u2 + 6 * u + 3) / 6, u2 / 2];
      const ids = [Math.max(0, j - 1), j, j + 1, Math.min(this.M, j + 2)];
      let rx = -tx, ry = -ty, rz = -tz, sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < 4; k++) {
        const n3 = 3 * ids[k];
        rx += w[k] * q[n3]; ry += w[k] * q[n3 + 1]; rz += w[k] * q[n3 + 2];
        sx += dw[k] * q[n3]; sy += dw[k] * q[n3 + 1]; sz += dw[k] * q[n3 + 2];
      }
      const ss = sx * sx + sy * sy + sz * sz;
      if (ss < 1e-14) break;
      let nu = u - (rx * sx + ry * sy + rz * sz) / ss;
      let nj = j;
      while (nu < 0 && nj > 0) { nj--; nu += 1; }
      while (nu > 1 && nj < this.M - 1) { nj++; nu -= 1; }
      bj = nj; bu = Math.min(1, Math.max(0, nu));
    }
    this.attachJ = bj; this.attachU = bu;
  }

  // Smooth (cubic B-spline) weights of the 4 chain nodes around the ring, so the load spreads
  // over a few links and the ring glides instead of snagging on single nodes.
  _attachWeights() {
    const u = this.attachU, j = this.attachJ, M = this.M;
    const u2 = u * u, u3 = u2 * u;
    const w = this.aW, id = this.aIdx;
    w[0] = (1 - u) ** 3 / 6;
    w[1] = (3 * u3 - 6 * u2 + 4) / 6;
    w[2] = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6;
    w[3] = u3 / 6;
    id[0] = Math.max(0, j - 1); id[1] = j; id[2] = j + 1; id[3] = Math.min(M, j + 2);
  }

  // keeps the ring threaded on the chain (but free to slide along it)
  _solveAttach(q) {
    const inv = this.inv, T = this.T, t3 = 3 * T;
    this._attachWeights();
    const w = this.aW, id = this.aIdx;
    const iT = inv[T];
    let denom = iT;
    for (let k = 0; k < 4; k++) denom += w[k] * w[k] * inv[id[k]];
    if (denom === 0) return;
    for (let c = 0; c < 3; c++) {
      let C = q[t3 + c];
      for (let k = 0; k < 4; k++) C -= w[k] * q[3 * id[k] + c];
      const l = C / denom;
      q[t3 + c] -= iT * l;
      for (let k = 0; k < 4; k++) q[3 * id[k] + c] += inv[id[k]] * w[k] * l;
    }
  }

  _solveDistances(q, reverse) {
    const { ci, cj, cl, inv } = this;
    const m = ci.length;
    for (let kk = 0; kk < m; kk++) {
      const k = reverse ? m - 1 - kk : kk;
      const i = ci[k], j = cj[k];
      const wi = inv[i], wj = inv[j], ws = wi + wj;
      if (ws === 0) continue;
      const i3 = 3 * i, j3 = 3 * j;
      const dx = q[j3] - q[i3], dy = q[j3 + 1] - q[i3 + 1], dz = q[j3 + 2] - q[i3 + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-12) continue;
      const c = (d - cl[k]) / (d * ws);
      q[i3] += wi * c * dx; q[i3 + 1] += wi * c * dy; q[i3 + 2] += wi * c * dz;
      q[j3] -= wj * c * dx; q[j3 + 1] -= wj * c * dy; q[j3 + 2] -= wj * c * dz;
    }
  }

  _collide(q, p) {
    const o = this.o, n = this.n;
    // back wall
    const wz = o.wallZ + 0.004;
    for (let i = 0; i < n; i++) if (this.inv[i] > 0 && q[3 * i + 2] < wz) q[3 * i + 2] = wz;
    // chain links vs locket body (ellipsoid), skipping links next to the bail
    const org = this._org2 || (this._org2 = [0, 0, 0]);
    const B = this._B2 || (this._B2 = new Array(9).fill(0));
    this.pose(org, B, q);
    const [ax, ay, az] = LOCKET_REST.ellipsoid;
    const skip = 4;
    const test = (i) => {
      const i3 = 3 * i;
      const dx = q[i3] - org[0], dy = q[i3 + 1] - org[1], dz = q[i3 + 2] - org[2];
      const lx = dx * B[0] + dy * B[1] + dz * B[2];
      const ly = dx * B[3] + dy * B[4] + dz * B[5];
      const lz = dx * B[6] + dy * B[7] + dz * B[8];
      const e = (lx / ax) ** 2 + (ly / ay) ** 2 + (lz / az) ** 2;
      if (e >= 1 || e < 1e-9) return;
      const s = 1 / Math.sqrt(e);
      const nx = lx * s, ny = ly * s, nz = lz * s;
      q[i3] = org[0] + nx * B[0] + ny * B[3] + nz * B[6];
      q[i3 + 1] = org[1] + nx * B[1] + ny * B[4] + nz * B[7];
      q[i3 + 2] = org[2] + nx * B[2] + ny * B[5] + nz * B[8];
    };
    const j0 = this.attachJ;
    for (let k = 1; k < this.M; k++) if (Math.abs(k - j0) > skip) test(k);
  }

  // total chain length per side and current stretch metrics (for tests)
  stats() {
    const p = this.pos;
    let maxErr = 0;
    for (let k = 0; k < this.ci.length; k++) {
      const i = this.ci[k], j = this.cj[k];
      const d = Math.hypot(p[3 * j] - p[3 * i], p[3 * j + 1] - p[3 * i + 1], p[3 * j + 2] - p[3 * i + 2]);
      maxErr = Math.max(maxErr, Math.abs(d - this.cl[k]) / this.cl[k]);
    }
    let ke = 0;
    for (let i = 0; i < this.n; i++) ke += 0.5 * (1 / (this.inv[i] || 1e-9)) * (this.vel[3 * i] ** 2 + this.vel[3 * i + 1] ** 2 + this.vel[3 * i + 2] ** 2);
    return { maxErr, ke, finite: this.pos.every(Number.isFinite) };
  }
}

// ---------------------------------------------------------------- helpers
function solve4(M, b) {
  const A = M.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 4; c++) {
    let piv = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    const d = A[c][c] || 1e-12;
    for (let k = c; k < 5; k++) A[c][k] /= d;
    for (let r = 0; r < 4; r++) if (r !== c) {
      const f = A[r][c];
      for (let k = c; k < 5; k++) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((r) => r[4]);
}

// closest approach between ray (ro,rd unit) and segment p[a]-p[b]
function raySegment(ro, rd, p, a, b) {
  const ax = p[3 * a], ay = p[3 * a + 1], az = p[3 * a + 2];
  const ux = p[3 * b] - ax, uy = p[3 * b + 1] - ay, uz = p[3 * b + 2] - az;
  const wx = ax - ro[0], wy = ay - ro[1], wz = az - ro[2];
  const uu = ux * ux + uy * uy + uz * uz;
  const ud = ux * rd[0] + uy * rd[1] + uz * rd[2];
  const wd = wx * rd[0] + wy * rd[1] + wz * rd[2];
  const wu = wx * ux + wy * uy + wz * uz;
  const den = uu - ud * ud;
  let t = den > 1e-12 ? (wu - wd * ud) / den : 0;
  t = Math.min(1, Math.max(0, t));
  const px = ax + ux * t, py = ay + uy * t, pz = az + uz * t;
  const rx = px - ro[0], ry = py - ro[1], rz = pz - ro[2];
  const along = rx * rd[0] + ry * rd[1] + rz * rd[2];
  const cx = rx - along * rd[0], cy = ry - along * rd[1], cz = rz - along * rd[2];
  return { t, dist: Math.hypot(cx, cy, cz), along, point: [px, py, pz] };
}
