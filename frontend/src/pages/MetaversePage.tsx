import { useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { useWebSocket } from "../hooks/useWebSocket";

const WS_URL = `ws://${window.location.host}/ws`;

// ─── Colour palette ───────────────────────────────────────────────────────────
const C = {
  bg:           0x03010d,
  canyonFloor:  0x08041a,
  bid:          0x00ff88,   // obsidian green
  ask:          0xff2244,   // crimson crystal
  bidWall:      0x001a0a,
  askWall:      0x1a0005,
  sphere:       0x55aaff,
  orb:          0x00ccff,
  crystalBull:  0x9900ff,   // neon violet
  crystalBear:  0x00ddee,   // neon cyan
  glass:        0x66ccff,
  mercury:      0xaabbcc,
  gold:         0xf5c518,
  holo:         0x00eeff,
  particle:     0x334466,
  walkway:      0x00ccdd,
  skyMist:      0x0a0520,
};

// ─── Zone world offsets (match USD scene) ────────────────────────────────────
const ZONE1 = new THREE.Vector3(0,    0,  0);    // Liquidity Chasm
const ZONE2 = new THREE.Vector3(-300, 80, 0);    // Yield Orchards  (floating)
const ZONE3 = new THREE.Vector3(300,  0,  0);    // DAO Citadel

// ─── Fibonacci golden angle ───────────────────────────────────────────────────
const PHI = (1 + Math.sqrt(5)) / 2;
function fibPos(i: number, spread: number): THREE.Vector3 {
  const angle  = i * 2 * Math.PI * (1 - 1 / PHI);
  const radius = spread * Math.sqrt(i + 1);
  return new THREE.Vector3(radius * Math.cos(angle), 0, radius * Math.sin(angle));
}

// ─── Build helpers ────────────────────────────────────────────────────────────

function emissiveMat(color: number, intensity = 1.5): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: new THREE.Color(color),
    emissiveIntensity: intensity,
    roughness: 0.05,
    metalness: 0.1,
  });
}

function metalMat(color: number, roughness = 0.06, metalness = 0.96): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function glassMat(color: number): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color,
    transparent: true,
    opacity: 0.18,
    roughness: 0,
    metalness: 0,
    transmission: 0.9,
    thickness: 1.5,
    side: THREE.DoubleSide,
  });
}

// ─── Coin data types ──────────────────────────────────────────────────────────
interface Coin {
  symbol: string;
  price?: number;
  volume_24h?: number;
  change_24h?: number;
  rank?: number;
}

interface Regime {
  regime?: string;
  volatility_pct?: number;
}

// ─── Scene builder ────────────────────────────────────────────────────────────

function buildScene(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement) {
  const scene  = new THREE.Scene();
  scene.background = new THREE.Color(C.bg);
  scene.fog        = new THREE.FogExp2(C.bg, 0.0012);

  const camera = new THREE.PerspectiveCamera(60, canvas.clientWidth / canvas.clientHeight, 0.5, 3000);
  camera.position.set(0, 60, 220);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping  = true;
  controls.dampingFactor  = 0.06;
  controls.minDistance    = 20;
  controls.maxDistance    = 1400;
  controls.maxPolarAngle  = Math.PI * 0.82;
  controls.target.set(0, 20, 0);

  // ── Lighting ─────────────────────────────────────────────────────────────────
  scene.add(new THREE.AmbientLight(0x050310, 1.2));

  const keyLight = new THREE.DirectionalLight(0xc0e8ff, 1.6);
  keyLight.position.set(-200, 300, 100);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x4a1a88, 0.7);
  fillLight.position.set(200, -80, -150);
  scene.add(fillLight);

  const neonBack = new THREE.DirectionalLight(0x00aacc, 0.5);
  neonBack.position.set(0, 50, -300);
  scene.add(neonBack);

  // ── World floor ──────────────────────────────────────────────────────────────
  const floorGeo  = new THREE.PlaneGeometry(1400, 800);
  const floorMat  = new THREE.MeshStandardMaterial({
    color: C.canyonFloor, roughness: 0.1, metalness: 0.9,
    emissive: new THREE.Color(0x050120), emissiveIntensity: 0.3,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // ── Ambient star particles ────────────────────────────────────────────────────
  {
    const count = 1200;
    const geo   = new THREE.BufferGeometry();
    const pos   = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3]     = (Math.random() - 0.5) * 1400;
      pos[i * 3 + 1] = Math.random() * 400 - 10;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 800;
    }
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: C.particle, size: 0.8, transparent: true, opacity: 0.6 }));
    scene.add(pts);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ZONE 1 — Liquidity Chasm
  // ═══════════════════════════════════════════════════════════════════════════
  const z1 = new THREE.Group();
  z1.position.copy(ZONE1);
  scene.add(z1);

  // Canyon floor slab
  const canyonFloor = new THREE.Mesh(
    new THREE.BoxGeometry(400, 0.5, 600),
    new THREE.MeshStandardMaterial({ color: 0x04020f, roughness: 0.08, metalness: 0.95,
      emissive: new THREE.Color(0x06003a), emissiveIntensity: 0.2 }),
  );
  canyonFloor.position.set(0, -0.25, 0);
  z1.add(canyonFloor);

  // Bid wall (left) & Ask wall (right) — dynamic, updated by WS
  const bidBlocks: THREE.Mesh[] = [];
  const askBlocks: THREE.Mesh[] = [];

  function buildWalls(coins: Coin[]) {
    // Clear old blocks
    bidBlocks.forEach((m) => z1.remove(m));
    askBlocks.forEach((m) => z1.remove(m));
    bidBlocks.length = 0;
    askBlocks.length = 0;

    const top = coins.slice(0, 20);
    top.forEach((coin, i) => {
      const vol    = Math.max(1e8, coin.volume_24h ?? 1e8);
      const chg    = coin.change_24h ?? 0;
      const depth  = 0.5 + 8 * Math.log10(vol / 1e8 + 1);
      const height = 3.5;
      const hz     = 0.75;
      const z      = (i - top.length / 2) * 2;

      // Bid block (left)
      const bidMat = new THREE.MeshStandardMaterial({
        color: chg >= 0 ? C.bid : 0x005533,
        emissive: new THREE.Color(chg >= 0 ? C.bid : 0x004422),
        emissiveIntensity: chg >= 0 ? 0.6 : 0.2,
        roughness: 0.08, metalness: 0.4,
      });
      const bidMesh = new THREE.Mesh(new THREE.BoxGeometry(depth, height, hz), bidMat);
      bidMesh.position.set(-(6 + depth / 2), height / 2, z);
      z1.add(bidMesh);
      bidBlocks.push(bidMesh);

      // Ask block (right)
      const askMat = new THREE.MeshStandardMaterial({
        color: chg < 0 ? C.ask : 0x550011,
        emissive: new THREE.Color(chg < 0 ? C.ask : 0x440009),
        emissiveIntensity: chg < 0 ? 0.6 : 0.2,
        roughness: 0.08, metalness: 0.4,
      });
      const askMesh = new THREE.Mesh(new THREE.BoxGeometry(depth, height, hz), askMat);
      askMesh.position.set((6 + depth / 2), height / 2, z);
      z1.add(askMesh);
      askBlocks.push(askMesh);
    });
  }

  // Glass trading platforms suspended in the chasm
  for (let i = 0; i < 5; i++) {
    const w = 6 + Math.random() * 8;
    const d = 3 + Math.random() * 4;
    const platform = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.18, d),
      glassMat(C.glass),
    );
    platform.position.set(
      (Math.random() - 0.5) * 8,
      2 + i * 6,
      (Math.random() - 0.5) * 60,
    );
    z1.add(platform);

    // Neon edge glow
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(platform.geometry),
      new THREE.LineBasicMaterial({ color: C.orb, transparent: true, opacity: 0.7 }),
    );
    platform.add(edges);
  }

  // Price sphere (LERP'd toward spot price on Z)
  const priceOrb = new THREE.Mesh(
    new THREE.SphereGeometry(1.4, 32, 32),
    emissiveMat(C.orb, 2.5),
  );
  priceOrb.position.set(0, 4.5, 0);
  z1.add(priceOrb);

  const orbLight = new THREE.PointLight(C.orb, 2, 50);
  orbLight.position.copy(priceOrb.position);
  z1.add(orbLight);

  // Zone 1 label light
  const z1Light = new THREE.PointLight(0x002255, 3, 200);
  z1Light.position.set(0, 30, 0);
  z1.add(z1Light);

  // ═══════════════════════════════════════════════════════════════════════════
  // ZONE 2 — DeFi Yield Orchards  (floating, X=-300 Y=+80)
  // ═══════════════════════════════════════════════════════════════════════════
  const z2 = new THREE.Group();
  z2.position.copy(ZONE2);
  scene.add(z2);

  // Zone glow
  const orchardLight = new THREE.PointLight(0x7700ff, 4, 180);
  orchardLight.position.set(0, 30, 0);
  z2.add(orchardLight);

  // Floating mist plane
  const mistGeo = new THREE.CircleGeometry(100, 32);
  const mistMat = new THREE.MeshBasicMaterial({
    color: 0x220044, transparent: true, opacity: 0.18, side: THREE.DoubleSide,
  });
  const mist = new THREE.Mesh(mistGeo, mistMat);
  mist.rotation.x = -Math.PI / 2;
  mist.position.y = -12;
  z2.add(mist);

  const biomeGroups: THREE.Group[] = [];

  function buildBiomes(coins: Coin[]) {
    biomeGroups.forEach((g) => z2.remove(g));
    biomeGroups.length = 0;

    const top = [...coins].sort((a, b) => (b.volume_24h ?? 0) - (a.volume_24h ?? 0)).slice(0, 8);
    top.forEach((coin, i) => {
      const vol     = Math.max(1e6, coin.volume_24h ?? 1e6);
      const chg     = coin.change_24h ?? 0;
      const sphereR = 12 + 7 * Math.log10(vol / 1e6 + 1);
      const localPos = fibPos(i, 40);

      const group = new THREE.Group();
      group.position.copy(localPos);
      z2.add(group);
      biomeGroups.push(group);

      // Glass sphere enclosure
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(sphereR, 32, 24),
        glassMat(C.glass),
      );
      group.add(sphere);

      // Fibonacci crystal cones inside
      const crystalColor = chg >= 0 ? C.crystalBull : C.crystalBear;
      const crystalMat   = emissiveMat(crystalColor, 1.8);
      const n = 8;
      for (let ci = 0; ci < n; ci++) {
        const angle   = ci * 2 * Math.PI * (1 - 1 / PHI);
        const cr      = sphereR * 0.38 * Math.sqrt((ci + 1) / n);
        const height  = Math.max(2, 2.5 + Math.abs(chg) * 1.3);
        const cone    = new THREE.Mesh(
          new THREE.ConeGeometry(0.7, height, 6),
          crystalMat,
        );
        cone.position.set(cr * Math.cos(angle), height / 2 - sphereR * 0.1, cr * Math.sin(angle));
        group.add(cone);
      }

      // Inner glow light
      const innerLight = new THREE.PointLight(crystalColor, 1.2, sphereR * 2.5);
      group.add(innerLight);

      // Symbol label (sphere is at localPos)
      // Walkway: torus ring connecting biomes
      if (i > 0) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(4, 0.4, 8, 32),
          new THREE.MeshStandardMaterial({
            color: C.walkway, emissive: new THREE.Color(C.walkway), emissiveIntensity: 0.8,
          }),
        );
        ring.position.set(sphereR + 4, 0, 0);
        group.add(ring);
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ZONE 3 — Liquid DAO Citadel  (X=+300)
  // ═══════════════════════════════════════════════════════════════════════════
  const z3 = new THREE.Group();
  z3.position.copy(ZONE3);
  scene.add(z3);

  const citadelLight = new THREE.PointLight(0xaabbcc, 5, 300);
  citadelLight.position.set(0, 130, 0);
  z3.add(citadelLight);

  // Wide base platform
  const towerBase = new THREE.Mesh(
    new THREE.CylinderGeometry(20, 22, 8, 32),
    metalMat(C.mercury),
  );
  towerBase.position.set(0, 4, 0);
  z3.add(towerBase);

  // Twin spires (mutable position driven by regime)
  const spireMatA = metalMat(C.mercury);
  const spireMatB = metalMat(C.mercury);
  const spireA = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6, 110, 24), spireMatA);
  const spireB = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6, 110, 24), spireMatB);
  spireA.position.set(-(9 + 5.5), 63, 0);
  spireB.position.set( (9 + 5.5), 63, 0);
  z3.add(spireA, spireB);

  // Spire tip lights
  const tipLightA = new THREE.PointLight(C.mercury, 2, 60);
  const tipLightB = new THREE.PointLight(C.mercury, 2, 60);
  tipLightA.position.set(-(9 + 5.5), 120, 0);
  tipLightB.position.set( (9 + 5.5), 120, 0);
  z3.add(tipLightA, tipLightB);

  // Levitating magnetic plates
  const plates: THREE.Mesh[] = [];
  for (let i = 0; i < 12; i++) {
    const r     = 24 * (0.35 + 0.65 * (i / 11));
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, 0.9, 32),
      metalMat(C.gold, 0.06, 0.99),
    );
    plate.position.set(0, 14 + i * 8.5, 0);
    plate.visible = i < 3;
    z3.add(plate);
    plates.push(plate);
  }

  // Hologram torus ring at base
  const holoRing = new THREE.Mesh(
    new THREE.TorusGeometry(30, 1.4, 14, 64),
    new THREE.MeshStandardMaterial({
      color: C.holo, emissive: new THREE.Color(C.holo), emissiveIntensity: 1.2,
      transparent: true, opacity: 0.85,
    }),
  );
  holoRing.position.set(0, 9, 0);
  z3.add(holoRing);

  // ── Zone label posts (ground spikes connecting floating zones) ───────────────
  function addZonePost(x: number, color: number) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.3, 80, 8),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25 }),
    );
    post.position.set(x, 40, 0);
    scene.add(post);
  }
  addZonePost(-300, C.crystalBull);
  addZonePost(300, C.gold);

  // ── Zone bridge energy beams (thin cylinders) ─────────────────────────────────
  {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 600, 6),
      new THREE.MeshBasicMaterial({ color: C.orb, transparent: true, opacity: 0.12 }),
    );
    beam.rotation.z = Math.PI / 2;
    beam.position.set(0, 5, 0);
    scene.add(beam);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Live data updaters
  // ═══════════════════════════════════════════════════════════════════════════

  let currentCoins: Coin[] = [];
  let priceOrbTargetZ = 0;

  function updateCoins(coins: Coin[]) {
    currentCoins = coins;
    buildWalls(coins);
    buildBiomes(coins);

    // Update plate visibility + gold colour
    const sorted = [...coins].sort((a, b) => (b.volume_24h ?? 0) - (a.volume_24h ?? 0));
    plates.forEach((plate, i) => {
      const coin = sorted[i];
      plate.visible = !!coin;
      if (coin) {
        const chg = coin.change_24h ?? 0;
        (plate.material as THREE.MeshStandardMaterial).color.set(chg >= 0 ? C.gold : C.mercury);
        (plate.material as THREE.MeshStandardMaterial).emissive.set(chg >= 0 ? C.gold : 0x334455);
        (plate.material as THREE.MeshStandardMaterial).emissiveIntensity = chg >= 0 ? 0.4 : 0.1;
      }
    });

    // Price orb Z tracks top coin price change
    const top = sorted[0];
    if (top) priceOrbTargetZ = (top.change_24h ?? 0) * 2;
  }

  function updateRegime(regime: Regime) {
    const r   = (regime.regime ?? "").toUpperCase();
    const vol = regime.volatility_pct ?? 10;
    const sep = Math.min(38, 9 + vol * 0.45);

    // Spire separation
    spireA.position.x = -(sep + 5.5);
    spireB.position.x =  (sep + 5.5);
    tipLightA.position.x = spireA.position.x;
    tipLightB.position.x = spireB.position.x;

    // Spire colour
    let color = C.mercury;
    let emissColor = 0x223344;
    let lightColor = 0x8899aa;
    if (r.includes("BULL")) { color = C.gold; emissColor = 0x886600; lightColor = 0xffcc00; }
    if (r.includes("BEAR")) { color = 0x1a1020; emissColor = 0x330044; lightColor = 0x440066; }

    [spireA, spireB, towerBase].forEach((m) => {
      (m.material as THREE.MeshStandardMaterial).color.set(color);
      (m.material as THREE.MeshStandardMaterial).emissive.set(emissColor);
      (m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.35;
    });
    citadelLight.color.set(lightColor);
    citadelLight.intensity = r.includes("BULL") ? 7 : r.includes("BEAR") ? 2 : 4;
    tipLightA.color.set(lightColor);
    tipLightB.color.set(lightColor);
  }

  // ── Animation loop ────────────────────────────────────────────────────────────
  let frameId = 0;
  const clock = new THREE.Clock();

  function animate() {
    frameId = requestAnimationFrame(animate);
    const t  = clock.getElapsedTime();
    const dt = clock.getDelta();

    controls.update();

    // Price orb: LERP toward target Z
    priceOrb.position.z += (priceOrbTargetZ - priceOrb.position.z) * Math.min(1, 4 * dt);
    orbLight.position.copy(priceOrb.position);
    priceOrb.material.emissiveIntensity = 2.0 + Math.sin(t * 3) * 0.6;

    // Canyon wall blocks: gentle Z pulse
    bidBlocks.forEach((b, i) => {
      b.position.x = b.position.x + Math.sin(t * 0.5 + i * 0.3) * 0.004;
    });
    askBlocks.forEach((b, i) => {
      b.position.x = b.position.x - Math.sin(t * 0.5 + i * 0.3) * 0.004;
    });

    // Biomes: slow rotation + vertical float
    biomeGroups.forEach((g, i) => {
      g.rotation.y = t * 0.1 * (i % 2 === 0 ? 1 : -1);
      g.position.y = Math.sin(t * 0.4 + i * 0.8) * 3;
    });

    // Orchard zone group gentle sway
    z2.position.y = ZONE2.y + Math.sin(t * 0.25) * 2;

    // Hologram ring pulse + rotation
    holoRing.rotation.y = t * 0.4;
    (holoRing.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.0 + Math.sin(t * 2.5) * 0.4;

    // Plates levitate with sine wave offset
    plates.forEach((plate, i) => {
      if (plate.visible) {
        const base = 14 + i * 8.5;
        plate.position.y = base + Math.sin(t * 0.8 + i * 0.5) * 1.8;
        plate.rotation.y = t * 0.2 * (i % 2 === 0 ? 1 : -1);
      }
    });

    renderer.render(scene, camera);
  }

  animate();

  // ── Resize handler ────────────────────────────────────────────────────────────
  function onResize() {
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  }
  window.addEventListener("resize", onResize);

  return {
    updateCoins,
    updateRegime,
    dispose: () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", onResize);
      controls.dispose();
      renderer.dispose();
    },
  };
}

// ─── React component ──────────────────────────────────────────────────────────

export function MetaversePage() {
  const navigate   = useNavigate();
  const canvasRef  = useRef<HTMLCanvasElement>(null);
  const sceneRef   = useRef<ReturnType<typeof buildScene> | null>(null);

  const { on, connected } = useWebSocket(WS_URL);

  const handleCoins = useCallback((coins: unknown) => {
    sceneRef.current?.updateCoins(coins as Coin[]);
  }, []);

  const handleRegime = useCallback((data: unknown) => {
    sceneRef.current?.updateRegime(data as Regime);
  }, []);

  // Boot Three.js scene
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    renderer.toneMapping       = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    sceneRef.current = buildScene(renderer, canvas);

    // Seed with REST data while WS connects
    fetch("/api/top100")
      .then((r) => r.json())
      .then((coins: Coin[]) => sceneRef.current?.updateCoins(coins))
      .catch(() => {});

    fetch("/api/regime")
      .then((r) => r.json())
      .then((d: Regime) => sceneRef.current?.updateRegime(d))
      .catch(() => {});

    return () => {
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  // WebSocket live data
  useEffect(() => {
    const offs = [
      on("price_update", handleCoins),
      on("regime_update", handleRegime),
    ];
    return () => offs.forEach((f) => f?.());
  }, [on, handleCoins, handleRegime]);

  return (
    <div style={{ position: "relative", width: "100vw", height: "100vh", overflow: "hidden", background: "#03010d" }}>
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100%", height: "100%" }}
      />

      {/* ── HUD overlay ─────────────────────────────────────────────────────── */}
      <div style={{
        position: "absolute", top: 0, left: 0, right: 0,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "14px 20px",
        background: "linear-gradient(to bottom, rgba(3,1,13,0.85) 0%, transparent 100%)",
        pointerEvents: "none",
      }}>
        {/* Left — brand */}
        <div style={{ pointerEvents: "auto" }}>
          <div style={{ fontFamily: "monospace", fontSize: 15, fontWeight: 700, letterSpacing: "0.12em", color: "#00ccff" }}>
            ◈ AETHER LEDGER · METAVERSE
          </div>
          <div style={{ fontFamily: "monospace", fontSize: 10, letterSpacing: "0.1em", color: "#334466", marginTop: 2 }}>
            LIQUIDITY CHASM  ·  YIELD ORCHARDS  ·  DAO CITADEL
          </div>
        </div>

        {/* Center — zone legend */}
        <div style={{ display: "flex", gap: 24, pointerEvents: "none" }}>
          {[
            { label: "LIQUIDITY CHASM",   color: "#00ccff",  pos: "X=0" },
            { label: "YIELD ORCHARDS",    color: "#9900ff",  pos: "X=−300  Y=+80" },
            { label: "DAO CITADEL",       color: "#f5c518",  pos: "X=+300" },
          ].map(({ label, color, pos }) => (
            <div key={label} style={{ textAlign: "center" }}>
              <div style={{ fontFamily: "monospace", fontSize: 9, fontWeight: 700, color, letterSpacing: "0.08em" }}>
                {label}
              </div>
              <div style={{ fontFamily: "monospace", fontSize: 8, color: "#334466", marginTop: 2 }}>{pos}</div>
            </div>
          ))}
        </div>

        {/* Right — status + back button */}
        <div style={{ display: "flex", alignItems: "center", gap: 14, pointerEvents: "auto" }}>
          <div style={{
            fontFamily: "monospace", fontSize: 9, letterSpacing: "0.08em",
            color: connected ? "#00ff88" : "#ff2244",
            padding: "3px 10px", borderRadius: 3,
            border: `1px solid ${connected ? "#00ff8844" : "#ff224444"}`,
            backgroundColor: connected ? "#00ff880a" : "#ff22440a",
          }}>
            {connected ? "⬡ LIVE" : "○ OFFLINE"}
          </div>
          <button
            onClick={() => navigate("/")}
            style={{
              fontFamily: "monospace", fontSize: 10, letterSpacing: "0.08em",
              color: "#778899", padding: "4px 14px", borderRadius: 3,
              border: "1px solid #334466", background: "rgba(0,0,0,0.5)", cursor: "pointer",
            }}
          >
            ← DASHBOARD
          </button>
        </div>
      </div>

      {/* ── Bottom HUD — controls hint ──────────────────────────────────────── */}
      <div style={{
        position: "absolute", bottom: 16, left: "50%", transform: "translateX(-50%)",
        fontFamily: "monospace", fontSize: 9, letterSpacing: "0.1em",
        color: "#223344", pointerEvents: "none", textAlign: "center",
      }}>
        DRAG TO ORBIT  ·  SCROLL TO ZOOM  ·  RIGHT-DRAG TO PAN
      </div>
    </div>
  );
}
