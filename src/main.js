import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { NecklaceSim } from './physics.js';
import { createChain } from './chain.js';
import { createLocket } from './locket.js';
import { CONFIG } from './config.js';

export function mountLocket(container, { overlay, onFirstInteract } = {}) {
  const isTouch = matchMedia('(pointer: coarse)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);
  const canvas = renderer.domElement;
  canvas.style.touchAction = 'none';
  canvas.style.display = 'block';
  canvas.style.width = '100%'; canvas.style.height = '100%';

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.75;

  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 6);
  const LOOK = new THREE.Vector3(0, 0.02, 0);

  // lights
  const key = new THREE.SpotLight(0xfff0dc, 110, 0, 0.3, 0.7, 1.6);
  key.position.set(0.3, 0.6, 2.4);
  key.target.position.set(0, 0, -0.1);
  key.castShadow = true;
  key.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
  key.shadow.camera.near = 1.5; key.shadow.camera.far = 3.5;
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.002; key.shadow.radius = 5;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xbcd0ff, 0.6);
  rim.position.set(-0.6, 0.3, 0.4);
  scene.add(rim);

  // wall that only catches shadows (page background shows through)
  const sim = new NecklaceSim();
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.ShadowMaterial({ opacity: 0.38, color: 0x000000 }));
  wall.position.z = sim.o.wallZ;
  wall.receiveShadow = true;
  scene.add(wall);

  // chain + locket
  const chainMat = new THREE.MeshStandardMaterial({ color: CONFIG.chainGold, metalness: 1, roughness: 0.3 });
  const chain = createChain(sim, chainMat);
  scene.add(chain.mesh);
  const locket = createLocket(renderer);
  scene.add(locket.group);
  // little pins where the chain goes out of frame
  const pinGeo = new THREE.SphereGeometry(0.0042, 16, 12);
  for (const sx of [-1, 1]) {
    const pin = new THREE.Mesh(pinGeo, chainMat);
    pin.position.set(sx * sim.o.anchorX, sim.o.anchorY, 0);
    scene.add(pin);
  }

  // ---------------------------------------------------------------- layout
  function resize() {
    const w = container.clientWidth || innerWidth, h = container.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const needH = 0.31, needW = 0.17;
    const dist = Math.max(needH / 2 / t, needW / 2 / (t * camera.aspect));
    camera.position.set(0, LOOK.y, dist);
    camera.lookAt(LOOK);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (overlay) { overlay.width = w * renderer.getPixelRatio(); overlay.height = h * renderer.getPixelRatio(); }
  }
  new ResizeObserver(resize).observe(container);
  resize();

  // ---------------------------------------------------------------- interaction
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const org = [0, 0, 0], B = new Array(9).fill(0);
  const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
  const plane = new THREE.Plane();
  const hitPt = new THREE.Vector3();
  let press = null; // {id, x0, y0, t0, pick, active, planeHit}
  let interacted = false;

  function setRay(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return r;
  }
  function pickAt(e) {
    setRay(e);
    // locket (fat pick volume first, so fingers can't miss)
    const hit = ray.intersectObject(locket.pick, false)[0];
    if (hit) {
      const fine = ray.intersectObject(locket.group, true).find((h) => h.object !== locket.pick);
      const pt = (fine || hit).point;
      const local = locket.group.worldToLocal(pt.clone());
      // the group's origin is the body centre, matching the sim's rest frame
      const { idx, w } = sim.locketWeights([local.x, local.y, THREE.MathUtils.clamp(local.z, -0.007, 0.007)]);
      return { idx, w, point: pt, kind: 'locket' };
    }
    // chain: nearest segment to the ray, tolerance ~ finger size in world units at that depth
    const pxToWorld = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z) / canvas.clientHeight;
    const tol = (isTouch ? 22 : 12) * pxToWorld;
    const c = sim.pickChain([ray.ray.origin.x, ray.ray.origin.y, ray.ray.origin.z], [ray.ray.direction.x, ray.ray.direction.y, ray.ray.direction.z], () => tol);
    if (c) {
      // never grab the anchored ends
      return { idx: c.idx, w: c.w, point: new THREE.Vector3(...c.point), kind: 'chain' };
    }
    return null;
  }
  function targetFor(e, p) {
    setRay(e);
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(tmpV).clone().negate(), p.point);
    return ray.ray.intersectPlane(plane, hitPt) ? hitPt.toArray() : null;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (press || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const p = pickAt(e);
    if (!p) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    press = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), ts0: e.timeStamp, pick: p, active: false, maxMove: 0 };
    canvas.style.cursor = 'grabbing';
    if (!interacted) { interacted = true; onFirstInteract?.(); }
  });

  function activate() {
    if (!press || press.active) return;
    press.active = true;
    // grab starts from the point that was touched, held at its current depth
    const p = press.pick;
    const cur = new THREE.Vector3();
    const g = p.idx.reduce((a, i, k) => { for (let c = 0; c < 3; c++) a[c] += p.w[k] * sim.pos[3 * i + c]; return a; }, [0, 0, 0]);
    cur.fromArray(g);
    press.pick.point = cur;
    sim.setGrab(p.idx, p.w, g);
  }

  canvas.addEventListener('pointermove', (e) => {
    if (!press) {
      if (e.pointerType === 'mouse') canvas.style.cursor = pickAt(e) ? 'grab' : 'default';
      return;
    }
    if (e.pointerId !== press.id) return;
    press.x = e.clientX; press.y = e.clientY;
    press.maxMove = Math.max(press.maxMove, Math.hypot(e.clientX - press.x0, e.clientY - press.y0));
    if (!press.active && Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > 6) activate();
    if (press.active) {
      const t = targetFor(e, press.pick);
      if (t) sim.moveGrab(t);
    }
  });

  let lastBuzz = 0;
  function endPress(e, cancel) {
    if (!press || e.pointerId !== press.id) return;
    // judged on the events' own timestamps, so a busy main thread can't turn a tap into a hold
    const isTap = !cancel && press.maxMove < 8 && e.timeStamp - press.ts0 < 300;
    if (isTap) {
      // a tap: knock it, the way a fingertip would, straight into the screen
      setRay(e);
      const d = ray.ray.direction;
      const sp = 1.1;
      sim.poke(press.pick.idx, press.pick.w, [d.x * sp, d.y * sp, d.z * sp]);
      if (navigator.vibrate) navigator.vibrate(6);
    }
    sim.releaseGrab();
    press = null;
    canvas.style.cursor = 'default';
  }
  canvas.addEventListener('pointerup', (e) => endPress(e, false));
  canvas.addEventListener('pointercancel', (e) => endPress(e, true));
  // a press-and-hold becomes a grab even if the finger stays still
  setInterval(() => { if (press && !press.active && performance.now() - press.t0 > 140) activate(); }, 30);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------------------------------------------------------------- tether overlay
  const octx = overlay ? overlay.getContext('2d') : null;
  function drawTether() {
    if (!octx) return;
    const W = overlay.width, H = overlay.height;
    octx.clearRect(0, 0, W, H);
    if (!press || !press.active || !sim.grab) return;
    const gp = sim.grabPoint();
    tmpV.set(gp[0], gp[1], gp[2]).project(camera);
    const dpr = renderer.getPixelRatio();
    const r = canvas.getBoundingClientRect();
    const x1 = (tmpV.x * 0.5 + 0.5) * W, y1 = (-tmpV.y * 0.5 + 0.5) * H;
    const x2 = (press.x - r.left) * dpr, y2 = (press.y - r.top) * dpr;
    const d = Math.hypot(x2 - x1, y2 - y1) / dpr;
    const a = Math.min(1, d / 80);
    octx.lineCap = 'round';
    octx.strokeStyle = `rgba(255,236,200,${0.55 * a})`;
    octx.lineWidth = 1.6 * dpr;
    octx.setLineDash([3 * dpr, 5 * dpr]);
    octx.beginPath(); octx.moveTo(x1, y1); octx.lineTo(x2, y2); octx.stroke();
    octx.setLineDash([]);
    octx.fillStyle = `rgba(255,236,200,${0.18 + 0.3 * a})`;
    octx.beginPath(); octx.arc(x2, y2, 15 * dpr, 0, Math.PI * 2); octx.fill();
    octx.strokeStyle = `rgba(255,236,200,${0.5})`; octx.lineWidth = 1.2 * dpr;
    octx.beginPath(); octx.arc(x2, y2, 15 * dpr, 0, Math.PI * 2); octx.stroke();
    // buzz when the chain says no
    if (d > 70 && navigator.vibrate && performance.now() - lastBuzz > 140) { navigator.vibrate(5); lastBuzz = performance.now(); }
  }

  // ---------------------------------------------------------------- loop
  let last = performance.now(), running = true;
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 1 / 20); last = now;
    sim.advance(dt);
    sim.pose(org, B);
    locket.group.position.set(org[0], org[1], org[2]);
    locket.group.matrix.makeBasis(tmpV.set(B[0], B[1], B[2]), new THREE.Vector3(B[3], B[4], B[5]), new THREE.Vector3(B[6], B[7], B[8]));
    tmpQ.setFromRotationMatrix(locket.group.matrix);
    locket.group.quaternion.copy(tmpQ);
    locket.group.updateMatrix();
    chain.update();
    renderer.render(scene, camera);
    drawTether();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) running = false;
    else if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
  });
  requestAnimationFrame(frame);

  return { sim, scene, camera, renderer, locket, reset: () => sim.reset() };
}
