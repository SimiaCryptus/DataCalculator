/**
 * 3D Workbench Model — Data Calculator
 * A sleek anodized desktop relational calculator & reactive spreadsheet console
 * with sculpted tactile keycaps, a glowing formula-grid screen, and a floating
 * holographic dependency-graph constellation hovering above the display.
 */
export default function createModel(THREE, opts = {}) {
  const accent = opts.accent ?? 0x38bdf8;
  const group = new THREE.Group();
  group.name = 'DataCalculatorModel';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e2636,
    metalness: 0.62,
    roughness: 0.34,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xd4a454,
    metalness: 0.82,
    roughness: 0.24,
  });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x09131f,
    emissive: accent,
    emissiveIntensity: 0.28,
    metalness: 0.15,
    roughness: 0.14,
  });
  const keyMat = new THREE.MeshStandardMaterial({
    color: 0x2e394e,
    metalness: 0.3,
    roughness: 0.45,
  });
  const keyAccentMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.35,
    metalness: 0.35,
    roughness: 0.3,
  });
  const keyWarmMat = new THREE.MeshStandardMaterial({
    color: 0xe69f38,
    emissive: 0xe69f38,
    emissiveIntensity: 0.2,
    metalness: 0.35,
    roughness: 0.32,
  });

  // Sloped console chassis
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.16, 0.92), bodyMat);
  base.position.set(0, 0.08, 0.04);
  group.add(base);

  // Brass lower rail trim
  const rail = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.035, 0.96), trimMat);
  rail.position.set(0, 0.02, 0.04);
  group.add(rail);

  // Tilted upper deck (keyboard + screen)
  const deck = new THREE.Group();
  deck.position.set(0, 0.2, 0.02);
  deck.rotation.x = 0.28;
  group.add(deck);

  const deckPlate = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.12, 0.88), bodyMat);
  deck.add(deckPlate);

  // Recessed tilted display bezel & glowing screen
  const screenBezel = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.32), trimMat);
  screenBezel.position.set(0, 0.06, -0.22);
  deck.add(screenBezel);

  const screen = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.065, 0.26), screenMat);
  screen.position.set(0, 0.065, -0.22);
  deck.add(screen);

  // Miniature spreadsheet grid bars on the screen
  const cellBarMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    emissive: accent,
    emissiveIntensity: 0.85,
    roughness: 0.2,
  });
  const gridBars = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      const w = c === 0 ? 0.11 : 0.16;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.015, 0.042), cellBarMat);
      bar.position.set(-0.28 + c * 0.19, 0.102, -0.3 + r * 0.075);
      deck.add(bar);
      gridBars.push(bar);
    }
  }

  // Tactile 4x4 keycap matrix
  const keys = [];
  const keyGeo = new THREE.BoxGeometry(0.16, 0.055, 0.095);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const isEnter = row === 3 && col === 3;
      const isOp = col === 3 && row < 3;
      const mat = isEnter ? keyAccentMat : isOp ? keyWarmMat : keyMat;
      const key = new THREE.Mesh(keyGeo, mat);
      const baseY = 0.088;
      key.position.set(-0.285 + col * 0.19, baseY, 0.03 + row * 0.115);
      key.userData.baseY = baseY;
      key.userData.phase = row * 0.7 + col * 0.45;
      deck.add(key);
      keys.push(key);
    }
  }

  // Floating holographic dependency graph above the screen
  const graphGroup = new THREE.Group();
  graphGroup.position.set(0, 0.68, -0.18);
  group.add(graphGroup);

  const nodeGeo = new THREE.OctahedronGeometry(0.068, 0);
  const nodeMatA = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.7,
    metalness: 0.3,
    roughness: 0.2,
  });
  const nodeMatB = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.55,
    metalness: 0.4,
    roughness: 0.25,
  });

  const nodePositions = [
    new THREE.Vector3(-0.26, -0.05, 0.06),
    new THREE.Vector3(0.0, 0.16, -0.04),
    new THREE.Vector3(0.27, -0.02, 0.08),
    new THREE.Vector3(0.02, -0.14, 0.14),
  ];
  const graphNodes = nodePositions.map((pos, idx) => {
    const m = new THREE.Mesh(nodeGeo, idx === 1 ? nodeMatB : nodeMatA);
    m.position.copy(pos);
    graphGroup.add(m);
    return m;
  });

  const edgeMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    emissive: accent,
    emissiveIntensity: 0.35,
    metalness: 0.6,
    roughness: 0.25,
  });
  const edgePairs = [
    [0, 1],
    [2, 1],
    [0, 3],
    [3, 2],
    [3, 1],
  ];
  for (const [a, b] of edgePairs) {
    const start = nodePositions[a];
    const end = nodePositions[b];
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, len, 8), edgeMat);
    cyl.position.copy(start).addScaledVector(dir, 0.5);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    graphGroup.add(cyl);
  }

  // Subtle brass orbital ring around the dependency graph
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.012, 10, 40), trimMat);
  halo.rotation.x = Math.PI * 0.42;
  graphGroup.add(halo);

  return {
    group,
    animate(t, _dt, state = {}) {
      const speed = state.hovered || state.selected ? 1.9 : 0.75;
      graphGroup.position.y = 0.68 + Math.sin(t * 1.6) * 0.035;
      graphGroup.rotation.y = Math.sin(t * 0.5 * speed) * 0.35;
      halo.rotation.z = t * 0.55 * speed;

      for (let i = 0; i < graphNodes.length; i++) {
        graphNodes[i].rotation.y = t * (1.1 + i * 0.25);
        graphNodes[i].rotation.x = t * 0.7;
      }

      // Gentle keycap ripple when active
      const amp = state.hovered || state.selected ? 0.016 : 0.004;
      for (const key of keys) {
        const press = Math.max(0, Math.sin(t * 3.0 - key.userData.phase));
        key.position.y = key.userData.baseY - press * press * amp;
      }

      // Screen cell pulse
      for (let i = 0; i < gridBars.length; i++) {
        const s = 0.75 + 0.25 * Math.sin(t * 2.4 + i * 0.65);
        gridBars[i].scale.x = s;
      }
    },
  };
}
