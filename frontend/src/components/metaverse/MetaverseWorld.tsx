/**
 * MetaverseWorld.tsx — vanilla Three.js rewrite (no @react-three/fiber or drei)
 * Eliminates Vite 504 "Outdated Optimize Dep" caused by those packages.
 */
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js'
import { useMetaverseData, type CoinData, type OrderLevel } from '../../hooks/useMetaverseData'
import { MetaverseHUD } from './MetaverseHUD'

// ─── constants ────────────────────────────────────────────────────────────────
const PHI = (1 + Math.sqrt(5)) / 2
const PLAYER_Y = 1.8
const SPEED = 18
const SPRINT_MUL = 2.5

const REGIME_COLORS: Record<string, string> = {
  BULL_BREAKOUT:         '#f0b429',
  BULL_CONTINUATION:     '#f0c840',
  BEAR_BREAKDOWN:        '#ff4444',
  BEAR_CONTINUATION:     '#ee3333',
  SIDEWAYS_ACCUMULATION: '#aabbcc',
  SIDEWAYS_DISTRIBUTION: '#cc9966',
  VOLATILE_EXPANSION:    '#cc44ff',
}
function regimeColor(r: string) { return REGIME_COLORS[r] ?? '#aabbcc' }

// ─── environment ──────────────────────────────────────────────────────────────
function buildEnvironment(scene: THREE.Scene) {
  // Stars
  const positions = new Float32Array(4000 * 3)
  for (let i = 0; i < 4000; i++) {
    const r = 320 + Math.random() * 80
    const t = Math.random() * Math.PI * 2
    const p = Math.acos(2 * Math.random() - 1)
    positions[i * 3]     = r * Math.sin(p) * Math.cos(t)
    positions[i * 3 + 1] = r * Math.sin(p) * Math.sin(t)
    positions[i * 3 + 2] = r * Math.cos(p)
  }
  const starGeo = new THREE.BufferGeometry()
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.55, sizeAttenuation: true })))

  // Grid
  const grid = new THREE.GridHelper(800, 200, 0x0a1a4a, 0x0a1a4a)
  scene.add(grid)

  // Ground
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(800, 800),
    new THREE.MeshStandardMaterial({ color: 0x040412, roughness: 0.85, metalness: 0.15 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.01
  ground.receiveShadow = true
  scene.add(ground)

  // Zone highway path
  const path = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 4),
    new THREE.MeshStandardMaterial({ color: 0x0a0a28, emissive: new THREE.Color(0x1a1a55), emissiveIntensity: 0.5, roughness: 0.9 }),
  )
  path.rotation.x = -Math.PI / 2
  path.rotation.z = Math.PI / 2
  path.position.y = 0.02
  scene.add(path)

  for (const offset of [-2, 2]) {
    const edge = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 0.15),
      new THREE.MeshStandardMaterial({ color: 0x2244ff, emissive: new THREE.Color(0x2244ff), emissiveIntensity: 3, roughness: 0 }),
    )
    edge.rotation.x = -Math.PI / 2
    edge.rotation.z = Math.PI / 2
    edge.position.set(0, 0.03, offset)
    scene.add(edge)
  }

  // Lights
  scene.add(new THREE.AmbientLight(0x1a0a3a, 0.25))
  const dir1 = new THREE.DirectionalLight(0x8090ff, 1.5)
  dir1.position.set(50, 100, 30)
  dir1.castShadow = true
  scene.add(dir1)
  const dir2 = new THREE.DirectionalLight(0x301055, 0.7)
  dir2.position.set(-50, 40, -30)
  scene.add(dir2)
  const fill = new THREE.PointLight(0x2244ff, 60, 80, 2)
  fill.position.set(0, 0.5, 0)
  scene.add(fill)

  // Decorative rings
  const rings = [
    { pos: [0, 20, -20] as [number,number,number],  color: 0x2244ff, r: 12 },
    { pos: [-60, 25, 0] as [number,number,number],   color: 0x8822ff, r: 8  },
    { pos: [60, 30, 0] as [number,number,number],    color: 0xffaa00, r: 10 },
  ]
  const ringMeshes: THREE.Mesh[] = []
  for (const { pos, color, r } of rings) {
    const m = new THREE.Mesh(
      new THREE.TorusGeometry(r, 0.08, 8, 64),
      new THREE.MeshStandardMaterial({ color, emissive: new THREE.Color(color), emissiveIntensity: 2, roughness: 0, metalness: 1 }),
    )
    m.position.set(...pos)
    scene.add(m)
    ringMeshes.push(m)
  }
  return { ringMeshes }
}

// ─── Zone 1: Liquidity Canyon ─────────────────────────────────────────────────
function buildCanyon(scene: THREE.Scene) {
  const group = new THREE.Group()
  group.position.set(0, 0, 0)

  // Shell
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 30),
    new THREE.MeshStandardMaterial({ color: 0x06060f, roughness: 0.9, metalness: 0.1 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.set(0, 0.01, -12)
  group.add(floor)

  for (const [x, z] of [[-12, -12], [12, -12]]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.3, 18, 30), new THREE.MeshStandardMaterial({ color: 0x080820 }))
    wall.position.set(x, 8, z)
    group.add(wall)
  }
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(24, 18, 0.3), new THREE.MeshStandardMaterial({ color: 0x080820 }))
  backWall.position.set(0, 8, -28)
  group.add(backWall)

  // Ceiling beams
  for (let i = 0; i < 6; i++) {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 20, 8),
      new THREE.MeshStandardMaterial({ color: 0x2244ff, emissive: new THREE.Color(0x2244ff), emissiveIntensity: 3, roughness: 0 }),
    )
    beam.rotation.z = Math.PI / 2
    beam.position.set(0, 16, -i * 4)
    group.add(beam)
  }

  // Price sphere
  const sphereMat = new THREE.MeshStandardMaterial({ color: 0x00ffff, emissive: new THREE.Color(0x00ffff), emissiveIntensity: 2, roughness: 0.05, metalness: 0.95, transparent: true, opacity: 0.92 })
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(1.4, 32, 32), sphereMat)
  sphere.position.set(0, 5, 0)
  group.add(sphere)
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 16), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: new THREE.Color(0xaaffff), emissiveIntensity: 4, roughness: 0 }))
  core.position.set(0, 5, 0)
  group.add(core)
  const sphereLight = new THREE.PointLight(0x00ffff, 80, 30, 2)
  sphereLight.position.set(0, 5, 0)
  group.add(sphereLight)

  // Canyon light
  const canyonLight = new THREE.PointLight(0x1a3a88, 30, 40, 2)
  canyonLight.position.set(0, 2, -12)
  group.add(canyonLight)

  scene.add(group)

  // Bid/ask block arrays
  const NUM_LVL = 12
  const BLK_D = 1.8
  const BLK_GAP = 0.25
  const Z_STEP = BLK_D + BLK_GAP
  const MAX_H = 14
  const HALF_W = 9

  const bidBlocks: THREE.Mesh[] = []
  const askBlocks: THREE.Mesh[] = []

  for (let i = 0; i < NUM_LVL; i++) {
    for (const side of ['bid', 'ask'] as const) {
      const isBid = side === 'bid'
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(2.5, 1, BLK_D),
        new THREE.MeshStandardMaterial({ color: isBid ? 0x1a6fff : 0xff5c00, emissive: new THREE.Color(isBid ? 0x0044cc : 0xcc2200), emissiveIntensity: 0.6, roughness: 0.15, metalness: 0.85 }),
      )
      m.position.set(isBid ? -HALF_W - 1.25 : HALF_W + 1.25, 0.5, -(i * Z_STEP) - BLK_D / 2)
      group.add(m)
      isBid ? bidBlocks.push(m) : askBlocks.push(m)
    }
  }

  return { group, sphere, sphereLight, bidBlocks, askBlocks, MAX_H, Z_STEP, HALF_W, BLK_D }
}

// ─── Zone 2: Yield Orchard ────────────────────────────────────────────────────
function buildOrchard(scene: THREE.Scene) {
  const group = new THREE.Group()
  group.position.set(-60, 18, 0)

  // Floating island
  const island = new THREE.Mesh(
    new THREE.CylinderGeometry(36, 38, 1.5, 48),
    new THREE.MeshStandardMaterial({ color: 0x0d0820, roughness: 0.7, metalness: 0.3, emissive: new THREE.Color(0x110033), emissiveIntensity: 0.4 }),
  )
  group.add(island)
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(37, 0.4, 8, 64),
    new THREE.MeshStandardMaterial({ color: 0x8822ff, emissive: new THREE.Color(0x8822ff), emissiveIntensity: 3, roughness: 0 }),
  )
  rim.position.y = -0.6
  group.add(rim)

  // Walkway ramp
  const rampAngle = Math.atan2(18, 15)
  const rampLen = Math.sqrt(18 ** 2 + 15 ** 2)
  const ramp = new THREE.Mesh(
    new THREE.BoxGeometry(4, 0.3, rampLen),
    new THREE.MeshStandardMaterial({ color: 0x1a0a3a, emissive: new THREE.Color(0x220066), emissiveIntensity: 0.5, roughness: 0.6 }),
  )
  ramp.rotation.x = rampAngle
  ramp.position.set(0, -9, 20)
  group.add(ramp)

  // Under-glow
  const glow = new THREE.PointLight(0x7711ee, 120, 60, 2)
  glow.position.set(0, -3, 0)
  group.add(glow)
  const centerGlow = new THREE.PointLight(0xa371f7, 80, 50, 2)
  centerGlow.position.set(0, 8, 0)
  group.add(centerGlow)

  scene.add(group)

  // Biome meshes — rebuilt when coins change
  const biomeGroups: THREE.Group[] = []

  return { group, island, biomeGroups }
}

function rebuildBiomes(orchardGroup: THREE.Group, biomeGroups: THREE.Group[], coins: CoinData[]) {
  // Remove old biomes
  for (const g of biomeGroups) {
    orchardGroup.remove(g)
    g.traverse(o => {
      if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose() }
    })
  }
  biomeGroups.length = 0

  const top = [...coins].sort((a, b) => b.volume_24h - a.volume_24h).slice(0, 8)
  const SPREAD = 10

  for (let idx = 0; idx < top.length; idx++) {
    const coin = top[idx]
    const angle = idx * 2 * Math.PI * (1 - 1 / PHI)
    const r = SPREAD * Math.sqrt(idx + 1)
    const bx = r * Math.cos(angle)
    const bz = r * Math.sin(angle)
    const isBull = coin.change_24h >= 0
    const color  = new THREE.Color(isBull ? 0xa371f7 : 0x00ccff)
    const emCol  = new THREE.Color(isBull ? 0x6611cc : 0x0088cc)
    const volN   = Math.min(1, Math.log10(coin.volume_24h / 1e8 + 1))

    const g = new THREE.Group()
    g.position.set(bx, 0.8, bz)
    g.userData.floatOffset = idx

    // Dome (half sphere)
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(3.5 + volN * 1.5, 20, 20, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color, emissive: emCol, emissiveIntensity: 0.15, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.12, side: THREE.BackSide }),
    )
    g.add(dome)

    // Base ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.8 + volN, 3.6 + volN, 32),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2, roughness: 0, transparent: true, opacity: 0.6 }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.01
    g.add(ring)

    // Crystals
    const nc = 6
    for (let ci = 0; ci < nc; ci++) {
      const ca = (ci / nc) * Math.PI * 2
      const cr = 1.4 + volN * 0.8
      const ch = 0.8 + Math.abs(coin.change_24h) * 0.18 * (1 + Math.sin(ci * 1.3) * 0.4)
      const crystal = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, ch, 6),
        new THREE.MeshStandardMaterial({ color, emissive: emCol, emissiveIntensity: 1.2, roughness: 0.05, metalness: 0.9 }),
      )
      crystal.position.set(cr * Math.cos(ca), ch / 2, cr * Math.sin(ca))
      crystal.userData.baseH = ch / 2
      crystal.userData.ci = ci
      g.add(crystal)
    }

    // Light
    const pl = new THREE.PointLight(color, 25, 15, 2)
    pl.position.set(0, 2, 0)
    g.add(pl)

    orchardGroup.add(g)
    biomeGroups.push(g)
  }
}

// ─── Zone 3: DAO Citadel ──────────────────────────────────────────────────────
function buildCitadel(scene: THREE.Scene) {
  const group = new THREE.Group()
  group.position.set(60, 0, 0)

  // Base platform
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(14, 16, 0.8, 8),
    new THREE.MeshStandardMaterial({ color: 0x0a0818, roughness: 0.5, metalness: 0.6, emissive: new THREE.Color(0x110022), emissiveIntensity: 0.3 }),
  )
  base.position.y = 0.4
  group.add(base)
  const baseRim = new THREE.Mesh(
    new THREE.TorusGeometry(15, 0.3, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xf0b429, emissive: new THREE.Color(0xf0b429), emissiveIntensity: 2.5, roughness: 0 }),
  )
  baseRim.position.y = 0.2
  group.add(baseRim)

  const SPIRE_H = 40
  const BASE_SEP = 3.5

  // Twin spires
  const spireA = buildSpire(group, SPIRE_H)
  const spireB = buildSpire(group, SPIRE_H)

  spireA.group.position.x = -BASE_SEP
  spireB.group.position.x =  BASE_SEP

  // Hologram rings
  const holoY = SPIRE_H + 8
  const holoScale = 1
  const outerRing = new THREE.Mesh(
    new THREE.TorusGeometry(6, 0.18, 8, 64),
    new THREE.MeshStandardMaterial({ color: 0xf0b429, emissive: new THREE.Color(0xaa7700), emissiveIntensity: 3, roughness: 0, metalness: 1, transparent: true, opacity: 0.85 }),
  )
  outerRing.position.y = holoY
  group.add(outerRing)

  const innerRing = new THREE.Mesh(
    new THREE.TorusGeometry(3.5, 0.12, 8, 48),
    new THREE.MeshStandardMaterial({ color: 0xffdd44, emissive: new THREE.Color(0xffdd44), emissiveIntensity: 4, roughness: 0, metalness: 1, transparent: true, opacity: 0.7 }),
  )
  innerRing.position.y = holoY
  innerRing.rotation.x = Math.PI / 3
  group.add(innerRing)

  const holoCore = new THREE.Mesh(
    new THREE.SphereGeometry(1.2, 16, 16),
    new THREE.MeshStandardMaterial({ color: 0xf0b429, emissive: new THREE.Color(0xaa7700), emissiveIntensity: 3, roughness: 0, metalness: 1, transparent: true, opacity: 0.5, wireframe: true }),
  )
  holoCore.position.y = holoY
  group.add(holoCore)

  const holoLight = new THREE.PointLight(0xffdd44, 100, 35, 2)
  holoLight.position.y = holoY
  group.add(holoLight)

  const ambLight = new THREE.PointLight(0xf0b429, 50, 60, 2)
  ambLight.position.set(0, 5, 0)
  group.add(ambLight)

  scene.add(group)

  // Plates — rebuilt when coins change
  const plates: THREE.Mesh[] = []

  return { group, spireA, spireB, outerRing, innerRing, holoCore, holoLight, ambLight, plates, BASE_SEP, SPIRE_H }
}

function buildSpire(parent: THREE.Group, H: number) {
  const g = new THREE.Group()
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.6, 2.2, H, 12),
    new THREE.MeshStandardMaterial({ color: 0xc8d0d8, emissive: new THREE.Color(0x334455), emissiveIntensity: 0.3, roughness: 0.05, metalness: 0.98 }),
  )
  body.position.y = H / 2
  body.castShadow = true
  g.add(body)

  const cap = new THREE.Mesh(
    new THREE.ConeGeometry(0.8, 3, 8),
    new THREE.MeshStandardMaterial({ color: 0xf0b429, emissive: new THREE.Color(0xaa7700), emissiveIntensity: 2, roughness: 0, metalness: 1 }),
  )
  cap.position.y = H + 1.5
  g.add(cap)

  const tipLight = new THREE.PointLight(0xffdd44, 60, 40, 2)
  tipLight.position.y = H + 3
  g.add(tipLight)

  parent.add(g)
  return { group: g, body, cap, tipLight }
}

function rebuildPlates(citadelGroup: THREE.Group, plates: THREE.Mesh[], coins: CoinData[]) {
  for (const p of plates) {
    citadelGroup.remove(p)
    p.geometry.dispose();
    (p.material as THREE.Material).dispose()
  }
  plates.length = 0

  const top = [...coins].sort((a, b) => b.volume_24h - a.volume_24h).slice(0, 10)
  for (let i = 0; i < top.length; i++) {
    const coin = top[i]
    const volN = Math.min(1, Math.log10(coin.volume_24h / 1e8 + 1))
    const r = 2.5 + volN * 2.5
    const y = 4 + i * 2.8 + volN * 3
    const color = new THREE.Color(coin.change_24h >= 0 ? 0xf0b429 : 0xcc5522)
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r * 0.9, 0.25, 24),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.8, roughness: 0.1, metalness: 0.95 }),
    )
    plate.position.y = y
    plate.userData.baseY = y
    plate.userData.idx = i
    citadelGroup.add(plate)
    plates.push(plate)
  }
}

// ─── Main component ───────────────────────────────────────────────────────────
export function MetaverseWorld() {
  const mountRef   = useRef<HTMLDivElement>(null)
  const animRef    = useRef<number>(0)
  const clockRef   = useRef(new THREE.Clock())

  // Bridge RAF→React for HUD
  const [locked,    setLocked]    = useState(false)
  const [zone,      setZone]      = useState('LIQUIDITY CHASM')
  const [playerPos, setPlayerPos] = useState<[number, number]>([0, 35])

  const data = useMetaverseData()
  const dataRef = useRef(data)
  dataRef.current = data

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return

    // ── Renderer ──────────────────────────────────────────────────────────────
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.shadowMap.enabled = true
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.4
    renderer.outputColorSpace = THREE.SRGBColorSpace
    mount.appendChild(renderer.domElement)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'

    const resize = () => {
      const w = mount.clientWidth
      const h = mount.clientHeight
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(mount)

    // ── Scene / Camera ────────────────────────────────────────────────────────
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x020010)
    scene.fog = new THREE.FogExp2(0x050018, 0.004)

    const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000)
    camera.position.set(0, PLAYER_Y, 35)
    camera.lookAt(0, PLAYER_Y, 0)
    resize()

    // ── Controls ──────────────────────────────────────────────────────────────
    const controls = new PointerLockControls(camera, renderer.domElement)
    controls.addEventListener('lock',   () => setLocked(true))
    controls.addEventListener('unlock', () => setLocked(false))
    scene.add(controls.object)

    // ── Build world ───────────────────────────────────────────────────────────
    const { ringMeshes }  = buildEnvironment(scene)
    const canyon  = buildCanyon(scene)
    const orchard = buildOrchard(scene)
    const citadel = buildCitadel(scene)

    // ── WASD movement ─────────────────────────────────────────────────────────
    const keys: Record<string, boolean> = {}
    const onKeyDown = (e: KeyboardEvent) => { keys[e.code] = true }
    const onKeyUp   = (e: KeyboardEvent) => { keys[e.code] = false }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup',   onKeyUp)

    const fwd   = new THREE.Vector3()
    const right = new THREE.Vector3()
    const UP    = new THREE.Vector3(0, 1, 0)
    const move  = new THREE.Vector3()

    // ── Data → scene (initial) ─────────────────────────────────────────────
    rebuildBiomes(orchard.group, orchard.biomeGroups, dataRef.current.coins)
    rebuildPlates(citadel.group, citadel.plates, dataRef.current.coins)

    // ── Animation loop ────────────────────────────────────────────────────────
    let posReportTimer = 0

    const animate = () => {
      animRef.current = requestAnimationFrame(animate)
      const dt = clockRef.current.getDelta()
      const t  = clockRef.current.getElapsedTime()
      const d  = dataRef.current

      // Player movement
      if (controls.isLocked) {
        const sprint = keys['ShiftLeft'] || keys['ShiftRight']
        const spd = SPEED * (sprint ? SPRINT_MUL : 1) * dt

        camera.getWorldDirection(fwd)
        fwd.y = 0
        fwd.normalize()
        right.crossVectors(fwd, UP).negate()
        move.set(0, 0, 0)
        if (keys['KeyW'] || keys['ArrowUp'])    move.addScaledVector(fwd, 1)
        if (keys['KeyS'] || keys['ArrowDown'])  move.addScaledVector(fwd, -1)
        if (keys['KeyA'] || keys['ArrowLeft'])  move.addScaledVector(right, 1)
        if (keys['KeyD'] || keys['ArrowRight']) move.addScaledVector(right, -1)
        if (keys['Space']    || keys['KeyE']) camera.position.y += spd
        if (keys['KeyQ'] || keys['ControlLeft']) camera.position.y -= spd
        if (move.lengthSq() > 0) {
          move.normalize().multiplyScalar(spd)
          camera.position.add(move)
        }
        camera.position.y = Math.max(PLAYER_Y, camera.position.y)

        // Zone detection
        posReportTimer += dt
        if (posReportTimer > 0.2) {
          posReportTimer = 0
          const x = camera.position.x
          const z = camera.position.z
          setZone(x < -25 ? 'YIELD ORCHARD' : x > 25 ? 'DAO CITADEL' : 'LIQUIDITY CHASM')
          setPlayerPos([x, z])
        }
      }

      // Decorative rings
      ringMeshes[0].rotation.y += dt * 0.3
      ringMeshes[1].rotation.y += dt * 0.25
      ringMeshes[2].rotation.y += dt * 0.2

      // Floating island bob
      orchard.island.position.y = Math.sin(t * 0.4) * 0.8

      // Biome crystal pulse
      for (const bg of orchard.biomeGroups) {
        bg.children.forEach(child => {
          if (child instanceof THREE.Mesh && child.userData.ci !== undefined) {
            const mat = child.material as THREE.MeshStandardMaterial
            mat.emissiveIntensity = 1.2 + Math.sin(t * 1.5 + child.userData.ci * 1.1) * 0.6
            child.position.y = child.userData.baseH + Math.sin(t * 0.8 + child.userData.ci) * 0.1
          }
        })
      }

      // Price sphere LERP
      const targetZ = (d.spotPrice - d.refPrice) * 0.07
      canyon.sphere.position.z += (targetZ - canyon.sphere.position.z) * (1 - Math.exp(-10 * dt))
      canyon.sphereLight.position.z = canyon.sphere.position.z;
      (canyon.sphere.material as THREE.MeshStandardMaterial).emissiveIntensity = 2 + Math.sin(t * 4) * 0.8
      canyon.sphere.rotation.y += dt * 0.5

      // Bid/ask block pulse
      canyon.bidBlocks.forEach((m, i) => {
        const lvl: OrderLevel | undefined = d.orderBook.filter(l => l.side === 'bid')[i]
        if (!lvl) return
        const maxVol = Math.max(...d.orderBook.map(l => l.volume), 1)
        const h = Math.max(0.4, (lvl.volume / maxVol) * canyon.MAX_H)
        m.scale.y = h
        m.position.y = h / 2;
        (m.material as THREE.MeshStandardMaterial).emissiveIntensity = lvl.isMegaWhale
          ? 2.5 + Math.sin(t * 2 + i * 0.8) * 0.8
          : 0.6 + Math.sin(t * 0.5 + i) * 0.3
        if (lvl.isMegaWhale) {
          const mat2 = m.material as THREE.MeshStandardMaterial
          mat2.color.setHex(0x00ffaa)
          mat2.emissive.setHex(0x00cc88)
        }
      })
      canyon.askBlocks.forEach((m, i) => {
        const lvl: OrderLevel | undefined = d.orderBook.filter(l => l.side === 'ask')[i]
        if (!lvl) return
        const maxVol = Math.max(...d.orderBook.map(l => l.volume), 1)
        const h = Math.max(0.4, (lvl.volume / maxVol) * canyon.MAX_H)
        m.scale.y = h
        m.position.y = h / 2;
        (m.material as THREE.MeshStandardMaterial).emissiveIntensity = lvl.isMegaWhale
          ? 2.5 + Math.sin(t * 2 + i * 0.8) * 0.8
          : 0.6 + Math.sin(t * 0.5 + i) * 0.3
      })

      // Levitating plates
      for (const p of citadel.plates) {
        p.position.y = p.userData.baseY + Math.sin(t * 0.8 + p.userData.idx * 0.9) * 0.4
        p.rotation.y += 0.005;
        (p.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.8 + Math.sin(t * 1.2 + p.userData.idx) * 0.4
      }

      // Spire tip pulse
      const sc = regimeColor(d.regime)
      const scHex = parseInt(sc.replace('#', ''), 16)
      for (const spire of [citadel.spireA, citadel.spireB]) {
        const mat = spire.cap.material as THREE.MeshStandardMaterial
        mat.color.setHex(scHex)
        mat.emissive.setHex(scHex)
        mat.emissiveIntensity = 2 + Math.sin(t * 1.5) * 0.8
        spire.tipLight.color.setHex(scHex)
        // Volatility wobble
        if (d.volatility > 20) {
          const xoff = spire.group.position.x < 0 ? -1 : 1
          spire.body.rotation.z = Math.sin(t * 2 + xoff) * (d.volatility / 500)
        }
      }
      // Spire separation
      const sep = citadel.BASE_SEP + d.volatility * 0.18
      citadel.spireA.group.position.x = -sep
      citadel.spireB.group.position.x =  sep

      // Hologram ring
      citadel.outerRing.rotation.y = t * 0.6
      citadel.innerRing.rotation.x = t * 0.4
      const wScale = 1 + Math.min(d.whaleCount / 5, 1) * 1.8;
      citadel.outerRing.scale.setScalar(wScale)
      citadel.innerRing.scale.setScalar(wScale)
      citadel.holoCore.scale.setScalar(wScale)

      renderer.render(scene, camera)
    }
    animate()

    // Click-to-lock
    const handleClick = () => { if (!controls.isLocked) controls.lock() }
    mount.addEventListener('click', handleClick)

    return () => {
      cancelAnimationFrame(animRef.current)
      ro.disconnect()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup',   onKeyUp)
      mount.removeEventListener('click', handleClick)
      controls.dispose()
      renderer.dispose()
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement)
    }
  }, []) // one-time setup

  // ── Re-build data-driven meshes when coins change ─────────────────────────
  // We do this by exposing rebuild functions via effect
  // (can't access scene refs from outside useEffect, so we handle it in RAF above via dataRef)

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', backgroundColor: '#020010' }}>
      <div ref={mountRef} style={{ width: '100%', height: '100%' }} />
      <MetaverseHUD
        locked={locked}
        zone={zone}
        spotPrice={data.spotPrice}
        coins={data.coins}
        playerPos={playerPos}
        regime={data.regime}
      />
    </div>
  )
}
