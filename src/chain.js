import * as THREE from 'three';

// Instanced cable chain (alternating perpendicular oval links) driven by the sim.
export function createChain(sim, material) {
  const s = sim.o.segLen;
  const wire = 0.0011;
  const innerLen = s, innerWid = 0.0029;
  const a = innerLen / 2 + wire, rho = innerWid / 2 + wire, straight = a - rho;

  const pts = [];
  const N = 20;
  for (let i = 0; i < N; i++) { const t = (i / N) * Math.PI; pts.push(new THREE.Vector3(rho * Math.cos(t), straight + rho * Math.sin(t), 0)); }
  for (let i = 0; i < N; i++) { const t = Math.PI + (i / N) * Math.PI; pts.push(new THREE.Vector3(rho * Math.cos(t), -straight + rho * Math.sin(t), 0)); }
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  const geo = new THREE.TubeGeometry(curve, 72, wire, 8, true);

  const count = sim.M;
  const mesh = new THREE.InstancedMesh(geo, material, count);
  mesh.castShadow = true;
  mesh.frustumCulled = false;

  const ref = new THREE.Vector3(0, 0, 1);
  const m4 = new THREE.Matrix4();
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  const A = new THREE.Vector3(), Bv = new THREE.Vector3(), mid = new THREE.Vector3();

  function update() {
    const p = sim.pos;
    const r = ref.set(0, 0, 1);
    for (let i = 0; i < sim.M; i++) {
      A.set(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
      Bv.set(p[3 * i + 3], p[3 * i + 4], p[3 * i + 5]);
      Y.subVectors(Bv, A).normalize();
      // parallel-transport the link-plane normal along the chain
      r.addScaledVector(Y, -r.dot(Y));
      if (r.lengthSq() < 1e-8) r.set(1, 0, 0).addScaledVector(Y, -Y.x);
      r.normalize();
      if (i & 1) Z.crossVectors(Y, r).normalize(); else Z.copy(r);
      X.crossVectors(Y, Z).normalize();
      mid.addVectors(A, Bv).multiplyScalar(0.5);
      m4.makeBasis(X, Y, Z).setPosition(mid);
      mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  update();
  return { mesh, update };
}
