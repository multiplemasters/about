import { NecklaceSim } from '../src/physics.js';

function run(opts, label) {
  const s = new NecklaceSim(opts);
  const t0 = performance.now();
  let worst = 0;
  for (let f = 0; f < 60 * 12; f++) { s.advance(1 / 60); worst = Math.max(worst, s.stats().maxErr); }
  const st = s.stats();
  const org = [0,0,0], B = new Array(9);
  s.pose(org, B);
  console.log(label, 'ms/12s sim:', (performance.now() - t0).toFixed(0), 'worstStretch%', (worst*100).toFixed(2), 'final', (st.maxErr*100).toFixed(3), 'ke', st.ke.toExponential(2), 'locket y', org[1].toFixed(3), 'normal.z', B[8].toFixed(2));
  return s;
}
for (const [step, it] of [[1/2400,4]]) run({ step, iterations: it }, `step 1/${Math.round(1/step)} it${it}`);

function pull(label, dirFn, localPt) {
  const s = new NecklaceSim();
  for (let f = 0; f < 300; f++) s.advance(1 / 60);
  const org = [0, 0, 0], B = new Array(9);
  s.pose(org, B);
  const { idx, w } = s.locketWeights(localPt);
  const p0 = [org[0] + B[3] * localPt[1] + B[6] * localPt[2] + B[0] * localPt[0], org[1] + B[4] * localPt[1] + B[7] * localPt[2] + B[1] * localPt[0], org[2] + B[5] * localPt[1] + B[8] * localPt[2] + B[2] * localPt[0]];
  s.setGrab(idx, w, p0);
  let maxStretch = 0, maxD = 0;
  for (let f = 0; f < 240; f++) {
    const d = dirFn(f);
    s.moveGrab([p0[0] + d[0], p0[1] + d[1], p0[2] + d[2]]);
    s.advance(1 / 60);
    maxStretch = Math.max(maxStretch, s.stats().maxErr);
  }
  const T = s.T, reach = Math.hypot(s.pos[3 * T] + s.o.anchorX, s.pos[3 * T + 1] - s.o.anchorY, s.pos[3 * T + 2]) + Math.hypot(s.pos[3 * T] - s.o.anchorX, s.pos[3 * T + 1] - s.o.anchorY, s.pos[3 * T + 2]);
  console.log(label, 'maxStretch%', (maxStretch * 100).toFixed(2), 'finger gap', s.gap.toFixed(3), '|T-anchorL|+|T-anchorR|', reach.toFixed(3), 'chain', (s.M * s.o.segLen).toFixed(3), 'slide j', s.attachJ, 'u', s.attachU.toFixed(2));
  s.releaseGrab();
  for (let f = 0; f < 900; f++) s.advance(1 / 60);
  const st = s.stats();
  console.log('   after release: finite', st.finite, 'stretch%', (st.maxErr * 100).toFixed(3), 'ke', st.ke.toExponential(1));
}
pull('pull straight down  ', (f) => [0, -Math.min(f, 120) * 0.005, 0], [0, -0.01, 0.006]);
pull('pull far sideways   ', (f) => [Math.min(f, 120) * 0.005, 0, 0], [0.02, 0, 0.006]);
pull('pull toward camera  ', (f) => [0, 0, Math.min(f, 120) * 0.005], [0, 0, 0.006]);
pull('lift up / slack     ', (f) => [0, Math.min(f, 120) * 0.003, 0], [0, 0, 0.006]);
pull('whip (fast circle)  ', (f) => [0.06 * Math.sin(f * 0.25), 0.06 * Math.cos(f * 0.25) - 0.06, 0], [0, -0.02, 0.006]);
