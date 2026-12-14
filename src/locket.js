import * as THREE from 'three';
import { LOCKET_REST } from './physics.js';
import { CONFIG } from './config.js';

// Egg-shaped locket outline (narrower at the top), centred on the origin.
const RX = 0.0275, RY = 0.0345;
function egg(t, rx = RX, ry = RY) {
  const s = Math.sin(t);
  return [rx * Math.cos(t) * (1 - 0.1 * s), ry * s];
}
function eggShape(inset) {
  const sh = new THREE.Shape();
  const N = 128;
  for (let i = 0; i <= N; i++) {
    const [x, y] = egg((i / N) * Math.PI * 2, RX - inset, RY - inset * (RY / RX));
    i ? sh.lineTo(x, y) : sh.moveTo(x, y);
  }
  return sh;
}
function eggCurve(inset, z) {
  const pts = [];
  const N = 128;
  for (let i = 0; i < N; i++) { const [x, y] = egg((i / N) * Math.PI * 2, RX - inset, RY - inset * (RY / RX)); pts.push(new THREE.Vector3(x, y, z)); }
  return new THREE.CatmullRomCurve3(pts, true);
}
function eggPlane(inset) {
  const g = new THREE.ShapeGeometry(eggShape(inset), 64);
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * RX) + 0.5, pos.getY(i) / (2 * RY) + 0.5);
  return g;
}

export function createLocket(renderer) {
  const group = new THREE.Group();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const gold = new THREE.MeshStandardMaterial({ color: CONFIG.gold, metalness: 1, roughness: 0.2 });
  const goldSoft = new THREE.MeshStandardMaterial({ color: CONFIG.gold, metalness: 1, roughness: 0.38 });
  const goldDark = new THREE.MeshStandardMaterial({ color: 0x7a5a22, metalness: 1, roughness: 0.55 });

  // ---- body
  const depth = 0.0085, bev = 0.0018;
  const bodyGeo = new THREE.ExtrudeGeometry(eggShape(bev), {
    depth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 5, curveSegments: 96,
  });
  bodyGeo.translate(0, 0, -depth / 2);
  const body = new THREE.Mesh(bodyGeo, gold);
  const faceZ = depth / 2 + bev; // ±0.00605
  group.add(body);

  // seam where the two halves meet
  const seam = new THREE.Mesh(new THREE.TubeGeometry(eggCurve(-0.0001, 0), 160, 0.00042, 6, true), goldDark);
  group.add(seam);

  // bezels on both faces
  for (const sgn of [1, -1]) {
    const bez = new THREE.Mesh(new THREE.TubeGeometry(eggCurve(0.0034, sgn * (faceZ + 0.0001)), 160, 0.0007, 8, true), goldSoft);
    group.add(bez);
    const bez2 = new THREE.Mesh(new THREE.TubeGeometry(eggCurve(0.0016, sgn * (faceZ - 0.0002)), 160, 0.00035, 6, true), goldSoft);
    group.add(bez2);
  }

  // ---- front: photo
  // unlit so the picture keeps its true colours; a thin glass layer on top adds the reflections
  const photoMat = new THREE.MeshBasicMaterial({ color: 0xe6e2dc, toneMapped: false });
  const photo = new THREE.Mesh(eggPlane(0.0041), photoMat);
  photo.position.z = faceZ + 0.0002;
  group.add(photo);
  const glass = new THREE.Mesh(eggPlane(0.0041), new THREE.MeshStandardMaterial({
    color: 0xffffff, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.1, envMapIntensity: 1.4, depthWrite: false,
  }));
  glass.position.z = faceZ + 0.0004;
  group.add(glass);

  function fitCover(tex) {
    const img = tex.image;
    const ia = (img.width || img.videoWidth) / (img.height || img.videoHeight);
    const fa = RX / RY;
    tex.repeat.set(1, 1); tex.offset.set(0, 0);
    if (ia > fa) { tex.repeat.x = fa / ia; tex.offset.x = (1 - tex.repeat.x) / 2; }
    else { tex.repeat.y = ia / fa; tex.offset.y = (1 - tex.repeat.y) / 2; }
  }
  function setPhoto(tex) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    fitCover(tex);
    photoMat.map = tex;
    photoMat.needsUpdate = true;
    photoMat.color.set(0xffffff);
  }
  setPhoto(new THREE.CanvasTexture(placeholderPortrait()));
  new THREE.TextureLoader().load(globalThis.__LOCKET_PHOTO__ || CONFIG.photoUrl, setPhoto, undefined, () => {});

  // ---- back: engraved script
  const backMat = new THREE.MeshStandardMaterial({ color: CONFIG.gold, metalness: 1, roughness: 1 });
  const back = new THREE.Mesh(eggPlane(0.0044), backMat);
  back.rotation.y = Math.PI;
  back.position.z = -(faceZ + 0.0002);
  group.add(back);
  function drawBack() {
    const { map, rough } = engraving();
    for (const t of [map, rough]) { t.anisotropy = maxAniso; }
    map.colorSpace = THREE.SRGBColorSpace;
    backMat.map?.dispose(); backMat.roughnessMap?.dispose();
    backMat.map = map; backMat.roughnessMap = rough; backMat.roughness = 1;
    backMat.needsUpdate = true;
  }
  drawBack();
  if (document.fonts?.load) {
    Promise.race([document.fonts.load('80px "Great Vibes"'), new Promise((r) => setTimeout(r, 4000))])
      .then(() => document.fonts.ready).then(drawBack).catch(() => {});
  }

  // ---- bail ring + hinge + clasp
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0046, 0.00095, 12, 40), gold);
  ring.rotation.y = Math.PI / 2; // ring plane faces along x so the chain threads through it
  ring.position.set(0, LOCKET_REST.T[1], 0);
  group.add(ring);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.0034, 0.0042, 0.0042, 20), gold);
  collar.position.set(0, RY + 0.0008, 0);
  group.add(collar);
  for (let i = 0; i < 3; i++) {
    const h = new THREE.Mesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.0064, 12), goldSoft);
    h.position.set(-RX * 1.0 - 0.0004, -0.0125 + i * 0.0125, 0);
    group.add(h);
  }
  const clasp = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 14, 10), goldSoft);
  clasp.scale.set(1, 1.5, 1);
  clasp.position.set(RX + 0.0003, 0, 0);
  group.add(clasp);

  // shadow casters
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  photo.castShadow = false; back.castShadow = false; glass.castShadow = false;

  // invisible fat pick volume (finger friendly)
  const pick = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ visible: false }));
  pick.scale.set(RX * 1.35, RY * 1.25, 0.012);
  pick.position.y = 0.002;
  group.add(pick);

  return { group, pick, setPhoto };
}

// ------------------------------------------------------------------ textures
function placeholderPortrait() {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 800;
  const g = c.getContext('2d');
  const bg = g.createRadialGradient(320, 300, 40, 320, 400, 560);
  bg.addColorStop(0, '#e9d3ae'); bg.addColorStop(0.6, '#c7a577'); bg.addColorStop(1, '#6f5035');
  g.fillStyle = bg; g.fillRect(0, 0, 640, 800);
  g.fillStyle = 'rgba(70,44,26,0.82)';
  g.beginPath(); g.ellipse(320, 330, 118, 142, 0, 0, Math.PI * 2); g.fill(); // head
  g.beginPath(); g.moveTo(80, 820); g.bezierCurveTo(90, 600, 210, 520, 320, 520); g.bezierCurveTo(430, 520, 550, 600, 560, 820); g.closePath(); g.fill(); // shoulders
  g.fillStyle = 'rgba(255,245,225,0.55)';
  g.font = '500 34px Georgia, serif'; g.textAlign = 'center';
  g.fillText('your photo here', 320, 690);
  // vignette + grain
  const v = g.createRadialGradient(320, 400, 250, 320, 400, 560);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(30,15,5,0.55)');
  g.fillStyle = v; g.fillRect(0, 0, 640, 800);
  return c;
}

function engraving() {
  const W = 1024, H = Math.round(W * (RY / RX));
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const cm = mk(), cr = mk();
  const m = cm.getContext('2d'), r = cr.getContext('2d');
  m.fillStyle = '#c9c1b2'; m.fillRect(0, 0, W, H);          // albedo: bare gold (a touch darker so it doesn't blow out)
  r.fillStyle = 'rgb(0,78,0)'; r.fillRect(0, 0, W, H);       // roughness (green channel): polished 0.2
  const cx = W / 2, cy = H / 2;

  const ink = (fn, light = 'rgba(38,20,2,0.95)', rough = 'rgb(0,190,0)') => {
    m.save(); fn(m, light); m.restore();
    r.save(); fn(r, rough); r.restore();
  };
  // double hairline border
  for (const [k, w] of [[0.8, 3.5], [0.765, 1.6]]) {
    ink((c, col) => {
      c.strokeStyle = col; c.lineWidth = w; c.beginPath();
      for (let i = 0; i <= 160; i++) {
        const t = (i / 160) * Math.PI * 2;
        const x = cx + (W / 2) * k * Math.cos(t) * (1 - 0.1 * Math.sin(t)) , y = cy - (H / 2) * k * Math.sin(t);
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      c.closePath(); c.stroke();
    });
  }
  // script text
  const lines = CONFIG.backLines;
  const size = Math.min(150, 1.3 * W / Math.max(...lines.map((l) => l.length), 6) * 0.9);
  const lh = size * 1.05;
  const y0 = cy - ((lines.length - 1) * lh) / 2 - (CONFIG.backSubline ? size * 0.12 : 0);
  ink((c, col) => {
    c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `${size}px ${CONFIG.scriptFont}`;
    lines.forEach((l, i) => c.fillText(l, cx, y0 + i * lh));
  });
  // flourish + subline
  const fy = y0 + (lines.length - 1) * lh + size * 0.62;
  ink((c, col) => {
    c.strokeStyle = col; c.lineWidth = 2.5; c.lineCap = 'round';
    c.beginPath(); c.moveTo(cx - 150, fy); c.bezierCurveTo(cx - 80, fy - 26, cx - 40, fy + 26, cx, fy);
    c.bezierCurveTo(cx + 40, fy - 26, cx + 80, fy + 26, cx + 150, fy); c.stroke();
    c.beginPath(); c.arc(cx, fy, 5, 0, Math.PI * 2); c.fillStyle = col; c.fill();
  });
  if (CONFIG.backSubline) {
    ink((c, col) => {
      c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = `italic 46px Georgia, "Times New Roman", serif`;
      c.fillText(CONFIG.backSubline, cx, fy + 62);
    });
  }
  const map = new THREE.CanvasTexture(cm), rough = new THREE.CanvasTexture(cr);
  return { map, rough };
}
