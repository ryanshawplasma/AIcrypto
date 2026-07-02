/**
 * USDViewerPage.tsx
 * Parses .usda / .usd files and renders them in Three.js.
 * Left: collapsible prim tree   |   Centre: 3D scene   |   Bottom: attribute panel
 */
import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// ─── Types ─────────────────────────────────────────────────────────────────

interface PrimNode {
  path: string;
  name: string;
  type: string;
  active: boolean;
  translate: [number, number, number];
  rotate: [number, number, number];
  scale: [number, number, number];
  geometry: Record<string, unknown>;
  material: Record<string, unknown>;
  custom_attrs: Record<string, unknown>;
  children: PrimNode[];
}

interface SceneData {
  up_axis: string;
  meters_per_unit: number;
  prims: PrimNode[];
  prim_count: number;
  parser: string;
  source_file: string;
  source_path: string;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const col = (c: unknown, def: number[] = [1, 1, 1]): THREE.Color => {
  if (Array.isArray(c) && c.length >= 3) return new THREE.Color(c[0], c[1], c[2]);
  return new THREE.Color(def[0], def[1], def[2]);
};

const num = (v: unknown, def = 0): number =>
  typeof v === "number" ? v : def;

const TYPE_COLORS: Record<string, number> = {
  Xform: 0x4488ff,
  Scope: 0x88aaff,
  Sphere: 0x00eeff,
  Cylinder: 0xaa88ff,
  Cone: 0xff44aa,
  Cube: 0xffaa00,
  Mesh: 0x88ff44,
  DomeLight: 0xffffaa,
  SphereLight: 0xffffcc,
  DistantLight: 0xffffff,
  Material: 0xffccaa,
  Shader: 0xccaaff,
};

const typeColor = (type: string): number => TYPE_COLORS[type] ?? 0xaaaaaa;

// Build a Three.js Object3D for a single prim (no children)
function buildMesh(prim: PrimNode): THREE.Object3D | null {
  const { type, geometry, material } = prim;
  const mat_color = col(material.color);
  const emissive  = col(material.emissive, [0, 0, 0]);
  const roughness = num(material.roughness, 0.4);
  const metalness = num(material.metalness, 0.0);
  const opacity   = num(material.opacity, 1.0);

  const mat = new THREE.MeshStandardMaterial({
    color: mat_color,
    emissive,
    emissiveIntensity: num(material.emissive_intensity, emissive.r + emissive.g + emissive.b > 0 ? 1.2 : 0),
    roughness,
    metalness,
    transparent: opacity < 1,
    opacity,
  });

  let geo: THREE.BufferGeometry | null = null;

  switch (type) {
    case "Sphere":
      geo = new THREE.SphereGeometry(num(geometry.radius, 1), 24, 16);
      break;
    case "Cylinder":
      geo = new THREE.CylinderGeometry(
        num(geometry.radius, 1),
        num(geometry.radius, 1),
        num(geometry.height, 2),
        24
      );
      break;
    case "Cone":
      geo = new THREE.ConeGeometry(num(geometry.radius, 1), num(geometry.height, 2), 24);
      break;
    case "Cube":
      { const s = num(geometry.size, 1);
        geo = new THREE.BoxGeometry(s, s, s); }
      break;
    case "Mesh":
      if (Array.isArray(geometry.points) && geometry.points.length >= 3) {
        const pts = geometry.points as number[][];
        const verts = new Float32Array(pts.flatMap((p) => [p[0], p[1], p[2]]));
        geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
        geo.computeVertexNormals();
      }
      break;
    case "DomeLight":
    case "SphereLight":
    case "DistantLight":
    case "RectLight":
      // Represent lights as a wireframe sphere
      { const lightGeo = new THREE.SphereGeometry(3, 8, 6);
        const wf = new THREE.Mesh(
          lightGeo,
          new THREE.MeshBasicMaterial({ color: typeColor(type), wireframe: true })
        );
        return wf; }
    case "Xform":
    case "Scope":
    case "Material":
    case "Shader":
      // Container — just return an empty group
      return null;
  }

  if (!geo) {
    // Unknown type — tiny placeholder cube
    geo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    mat.color.setHex(typeColor(type));
    mat.wireframe = true;
  }

  return new THREE.Mesh(geo, mat);
}

// Recursively build the scene graph from parsed prims
function buildSceneGraph(prims: PrimNode[], scale: number): THREE.Group {
  const root = new THREE.Group();

  function buildNode(prim: PrimNode, parent: THREE.Group) {
    const group = new THREE.Group();
    group.name = prim.path;

    const [tx, ty, tz] = prim.translate;
    const [rx, ry, rz] = prim.rotate;
    const [sx, sy, sz] = prim.scale;

    group.position.set(tx * scale, ty * scale, tz * scale);
    group.rotation.set(
      (rx * Math.PI) / 180,
      (ry * Math.PI) / 180,
      (rz * Math.PI) / 180
    );
    group.scale.set(sx || 1, sy || 1, sz || 1);
    group.visible = prim.active;

    const mesh = buildMesh(prim);
    if (mesh) group.add(mesh);

    for (const child of prim.children) {
      buildNode(child, group);
    }

    parent.add(group);
  }

  for (const prim of prims) buildNode(prim, root);
  return root;
}

// ─── Prim Tree Component ─────────────────────────────────────────────────────

interface PrimRowProps {
  prim: PrimNode;
  depth: number;
  selected: string | null;
  onSelect: (p: PrimNode) => void;
}

function PrimRow({ prim, depth, selected, onSelect }: PrimRowProps) {
  const [open, setOpen] = useState(depth < 2);
  const hasChildren = prim.children.length > 0;
  const isSelected = selected === prim.path;

  return (
    <div>
      <div
        onClick={() => onSelect(prim)}
        style={{
          display: "flex",
          alignItems: "center",
          paddingLeft: `${depth * 14 + 4}px`,
          paddingTop: 2,
          paddingBottom: 2,
          cursor: "pointer",
          background: isSelected ? "rgba(0,238,255,0.15)" : "transparent",
          borderLeft: isSelected ? "2px solid #00eeff" : "2px solid transparent",
        }}
      >
        {hasChildren && (
          <span
            onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
            style={{ marginRight: 4, color: "#888", fontSize: 10, width: 10 }}
          >
            {open ? "▾" : "▸"}
          </span>
        )}
        {!hasChildren && <span style={{ marginRight: 4, width: 10 }} />}
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: `#${typeColor(prim.type).toString(16).padStart(6, "0")}`,
            marginRight: 6,
            flexShrink: 0,
          }}
        />
        <span style={{ color: "#e0e8ff", fontSize: 11, fontFamily: "monospace" }}>
          {prim.name}
        </span>
        <span style={{ color: "#556", fontSize: 10, marginLeft: 6 }}>{prim.type}</span>
      </div>
      {open && hasChildren &&
        prim.children.map((c) => (
          <PrimRow
            key={c.path}
            prim={c}
            depth={depth + 1}
            selected={selected}
            onSelect={onSelect}
          />
        ))
      }
    </div>
  );
}

// ─── Attribute Panel ─────────────────────────────────────────────────────────

function AttrPanel({ prim }: { prim: PrimNode | null }) {
  if (!prim) {
    return (
      <div style={{ padding: "12px 16px", color: "#445", fontSize: 12 }}>
        Select a prim to inspect its attributes.
      </div>
    );
  }
  const rows: Array<[string, string]> = [
    ["Path", prim.path],
    ["Type", prim.type],
    ["Active", String(prim.active)],
    ["Translate", prim.translate.map((v) => v.toFixed(2)).join(", ")],
    ["Rotate", prim.rotate.map((v) => v.toFixed(2)).join(", ")],
    ["Scale", prim.scale.map((v) => v.toFixed(3)).join(", ")],
  ];

  const geoKeys = Object.keys(prim.geometry);
  for (const k of geoKeys) {
    const v = prim.geometry[k];
    rows.push([`geo:${k}`, Array.isArray(v) ? JSON.stringify(v) : String(v)]);
  }

  const matKeys = Object.keys(prim.material);
  for (const k of matKeys) {
    const v = prim.material[k];
    rows.push([`mat:${k}`, Array.isArray(v) ? v.map((n: number) => n.toFixed(3)).join(", ") : String(v)]);
  }

  for (const [k, v] of Object.entries(prim.custom_attrs)) {
    rows.push([k, String(v)]);
  }

  return (
    <div style={{ padding: "8px 12px", overflow: "auto", height: "100%" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 11, fontFamily: "monospace" }}>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} style={{ borderBottom: "1px solid #1a1e2a" }}>
              <td style={{ color: "#7a8aaa", padding: "2px 8px 2px 0", whiteSpace: "nowrap", verticalAlign: "top" }}>{k}</td>
              <td style={{ color: "#b8c8e8", padding: "2px 0", wordBreak: "break-all" }}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export function USDViewerPage() {
  const canvasRef    = useRef<HTMLCanvasElement>(null);
  const sceneRef     = useRef<THREE.Scene | null>(null);
  const rendererRef  = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef    = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef  = useRef<OrbitControls | null>(null);
  const animRef      = useRef<number>(0);
  const sceneGrpRef  = useRef<THREE.Group | null>(null);

  const [sceneData, setSceneData]     = useState<SceneData | null>(null);
  const [selected, setSelected]       = useState<PrimNode | null>(null);
  const [loading, setLoading]         = useState(false);
  const [error, setError]             = useState<string | null>(null);
  const [activeFile, setActiveFile]   = useState<string>("base_scene");

  // ── Three.js bootstrap ──────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = true;
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050810);
    scene.fog = new THREE.FogExp2(0x050810, 0.0015);
    sceneRef.current = scene;

    // Grid
    const grid = new THREE.GridHelper(2000, 80, 0x111133, 0x111133);
    scene.add(grid);

    // Ambient + Dir light (default; real scene may add more)
    scene.add(new THREE.AmbientLight(0x222244, 1));
    const dir = new THREE.DirectionalLight(0x8899ff, 2);
    dir.position.set(200, 400, 150);
    scene.add(dir);

    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 20000);
    camera.position.set(0, 300, 700);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance   = 5;
    controls.maxDistance   = 8000;
    controlsRef.current = controls;

    const resize = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const animate = () => {
      animRef.current = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animRef.current);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
    };
  }, []);

  // ── Load scene data from API ─────────────────────────────────────────────
  const loadScene = useCallback(async (fileKey: string) => {
    setLoading(true);
    setError(null);
    setSelected(null);
    try {
      const res  = await fetch(`/api/aether/scene?file=${fileKey}`);
      const data = await res.json() as SceneData;
      if (!res.ok) throw new Error((data as { error?: string }).error ?? "Failed");
      setSceneData(data);
      injectScene(data);
      setActiveFile(fileKey);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // ── Handle file upload ───────────────────────────────────────────────────
  const onUpload = useCallback(async (file: File) => {
    setLoading(true);
    setError(null);
    setSelected(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const res  = await fetch("/api/aether/read", { method: "POST", body: form });
      const data = await res.json() as SceneData;
      if (!res.ok) throw new Error((data as { error?: string }).error ?? "Failed");
      setSceneData(data);
      injectScene(data);
      setActiveFile(file.name);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // ── Inject parsed data into Three.js scene ───────────────────────────────
  const injectScene = (data: SceneData) => {
    const scene = sceneRef.current;
    if (!scene) return;

    // Remove old scene group
    if (sceneGrpRef.current) {
      scene.remove(sceneGrpRef.current);
      sceneGrpRef.current.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    }

    // USD units → Three units: USD default is cm (0.01 m/unit)
    const worldScale = data.meters_per_unit * 100;  // keep scene in cm-space

    const grp = buildSceneGraph(data.prims, worldScale === 0 ? 1 : worldScale);
    scene.add(grp);
    sceneGrpRef.current = grp;

    // Auto-fit camera
    const box = new THREE.Box3().setFromObject(grp);
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      const size   = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      const cam    = cameraRef.current!;
      const ctrl   = controlsRef.current!;
      cam.position.set(center.x, center.y + maxDim * 0.6, center.z + maxDim * 1.4);
      ctrl.target.copy(center);
      ctrl.update();
    }
  };

  // ── Highlight selected prim in scene ─────────────────────────────────────
  const prevHighlight = useRef<THREE.Material | null>(null);
  const prevMesh      = useRef<THREE.Mesh | null>(null);

  const handleSelect = (prim: PrimNode) => {
    setSelected(prim);

    // Restore previous
    if (prevMesh.current && prevHighlight.current) {
      prevMesh.current.material = prevHighlight.current;
    }

    // Find in scene
    const scene = sceneRef.current;
    if (!scene) return;
    scene.traverse((o) => {
      if (o.name === prim.path && o instanceof THREE.Group) {
        o.children.forEach((c) => {
          if (c instanceof THREE.Mesh) {
            prevHighlight.current = c.material as THREE.Material;
            prevMesh.current = c;
            const hl = (c.material as THREE.MeshStandardMaterial).clone();
            hl.emissive    = new THREE.Color(0x00eeff);
            hl.emissiveIntensity = 1.5;
            c.material = hl;
          }
        });
      }
    });
  };

  // Load base_scene on mount
  useEffect(() => { loadScene("base_scene"); }, [loadScene]);

  // ─── Layout ───────────────────────────────────────────────────────────────
  const TREE_W   = 240;
  const ATTR_H   = 160;
  const HDR_H    = 48;

  return (
    <div style={{
      display: "flex", flexDirection: "column", height: "100vh", width: "100vw",
      background: "#06080f", color: "#c8d8f0", fontFamily: "monospace", overflow: "hidden",
    }}>
      {/* ── Header ── */}
      <div style={{
        height: HDR_H, display: "flex", alignItems: "center", gap: 10,
        padding: "0 16px", borderBottom: "1px solid #1a2040",
        background: "#070a14",
      }}>
        <button
          onClick={() => history.back()}
          style={{ padding: "4px 10px", background: "#0e1428", border: "1px solid #2a3860",
                   color: "#8899cc", borderRadius: 4, cursor: "pointer", fontSize: 11 }}
        >← Back</button>

        <span style={{ color: "#00eeff", fontSize: 13, fontWeight: 700, marginLeft: 4 }}>
          ◈ USD Viewer
        </span>

        <div style={{ display: "flex", gap: 6, marginLeft: 12 }}>
          {(["base_scene", "market_viz", "smoke_test"] as const).map((k) => (
            <button
              key={k}
              onClick={() => loadScene(k)}
              style={{
                padding: "3px 10px", fontSize: 11, cursor: "pointer", borderRadius: 4,
                background: activeFile === k ? "#00eeff22" : "#0e1428",
                border: `1px solid ${activeFile === k ? "#00eeff88" : "#2a3860"}`,
                color: activeFile === k ? "#00eeff" : "#7799bb",
              }}
            >{k}</button>
          ))}
        </div>

        {/* Upload */}
        <label style={{
          padding: "3px 10px", fontSize: 11, cursor: "pointer", borderRadius: 4,
          background: "#0e1428", border: "1px solid #2a3860", color: "#aac0e0",
          marginLeft: 4,
        }}>
          ↑ Upload .usda
          <input
            type="file"
            accept=".usda,.usd,.usdc"
            style={{ display: "none" }}
            onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])}
          />
        </label>

        {sceneData && (
          <span style={{ color: "#556688", fontSize: 11, marginLeft: 8 }}>
            {sceneData.source_file} · {sceneData.prim_count} prims · {sceneData.parser} parser
          </span>
        )}

        {loading && <span style={{ color: "#ffaa44", fontSize: 11 }}>Parsing…</span>}
        {error   && <span style={{ color: "#ff4466", fontSize: 11 }}>⚠ {error}</span>}
      </div>

      {/* ── Body ── */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        {/* Prim Tree */}
        <div style={{
          width: TREE_W, flexShrink: 0, borderRight: "1px solid #1a2040",
          overflowY: "auto", background: "#070a14",
        }}>
          <div style={{ padding: "8px 10px", color: "#445566", fontSize: 10, borderBottom: "1px solid #1a2040" }}>
            PRIM HIERARCHY
          </div>
          {sceneData?.prims.map((p) => (
            <PrimRow
              key={p.path}
              prim={p}
              depth={0}
              selected={selected?.path ?? null}
              onSelect={handleSelect}
            />
          ))}
          {!sceneData && !loading && (
            <div style={{ padding: 16, color: "#334", fontSize: 11 }}>
              No scene loaded.
            </div>
          )}
        </div>

        {/* Centre + Bottom */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {/* 3D Canvas */}
          <div style={{ flex: 1, position: "relative", overflow: "hidden" }}>
            <canvas
              ref={canvasRef}
              style={{ width: "100%", height: "100%", display: "block" }}
            />

            {/* Corner HUD */}
            <div style={{
              position: "absolute", bottom: 12, right: 12,
              color: "#334466", fontSize: 10, textAlign: "right", pointerEvents: "none",
            }}>
              Scroll to zoom · Drag to orbit · Right-drag to pan
            </div>

            {sceneData && (
              <div style={{
                position: "absolute", top: 10, right: 12,
                background: "rgba(6,8,15,0.8)", border: "1px solid #1a2040",
                borderRadius: 6, padding: "6px 12px", fontSize: 10, color: "#7799bb",
              }}>
                Up: {sceneData.up_axis} · {sceneData.meters_per_unit} m/unit
              </div>
            )}
          </div>

          {/* Attribute Panel */}
          <div style={{
            height: ATTR_H, borderTop: "1px solid #1a2040",
            background: "#070a14", overflow: "hidden",
          }}>
            <div style={{ padding: "5px 12px", color: "#445566", fontSize: 10, borderBottom: "1px solid #1a2040" }}>
              ATTRIBUTES {selected ? `— ${selected.path}` : ""}
            </div>
            <AttrPanel prim={selected} />
          </div>
        </div>
      </div>
    </div>
  );
}
