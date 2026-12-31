import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ACESFilmicToneMapping, Color, DirectionalLight, FogExp2, Group, HemisphereLight, Mesh, MeshBasicMaterial, PCFShadowMap, PerspectiveCamera, PMREMGenerator, PointLight, Scene,
  SphereGeometry, Vector3, type Object3D,
} from 'three';
import { BombState, loadMap, type MapId, type Team } from '@strike/shared';
import { game } from '../game/game.ts';
import { input } from '../game/input.ts';
import { me, setApp, useApp } from '../state/app.ts';
import { settings, useSettings, type Quality } from '../state/settings.ts';
import { probe } from './bake.ts';
import { Character } from './character.ts';
import { Effects } from './effects.ts';
import { Kit, KIT_MATERIALS, setSkyReflection } from './kit.ts';
import { ViewModel } from './viewmodel.ts';
import { loadWorld, type World } from './world.ts';

const QUALITY: Record<Quality, { dpr: number; shadow: number; live: boolean }> = {
  low: { dpr: 0.75, shadow: 2048, live: false },
  medium: { dpr: 1, shadow: 2048, live: true },
  high: { dpr: 1.75, shadow: 4096, live: true },
};

/** Loads the map for the current screen and publishes it to the scene. */
function useWorld(id: MapId): World | null {
  const [world, setWorld] = useState<World | null>(null);
  useEffect(() => {
    let on = true;
    loadWorld(id).then((w) => { if (on) { setWorld(w); setApp({ world: { map: id, progress: 1, label: 'Ready' } }); } }, (err: unknown) => console.error('[world] could not be built', err));
    return () => { on = false; };
  }, [id]);
  return world?.id === id ? world : null;
}

/** The next frame draws the shadow map that low quality keeps. */
let bakeShadows = false;

function Sun({ world, quality }: { world: World; quality: Quality }) {
  const { scene, gl } = useThree();
  const light = useRef<DirectionalLight>(null), hemi = useRef<HemisphereLight>(null);
  const sky = world.def.sky;
  useEffect(() => {
    scene.fog = new FogExp2(sky.fog, sky.fogDensity);
    scene.background = new Color(sky.horizon);
    gl.toneMappingExposure = sky.exposure;
    return () => { scene.fog = null; };
  }, [scene, gl, sky]);
  useEffect(() => {
    const l = light.current!;
    const q = QUALITY[quality], span = Math.hypot(world.def.size.x, world.def.size.z) + 1;
    l.position.set(...sky.sun).normalize().multiplyScalar(90);
    l.target.position.set(0, 0, 0); l.target.updateMatrixWorld();
    const c = l.shadow.camera;
    c.left = c.bottom = -span; c.right = c.top = span; c.near = 10; c.far = 170; c.updateProjectionMatrix();
    l.shadow.mapSize.set(q.shadow, q.shadow);
    l.shadow.map?.dispose(); l.shadow.map = null;
    l.shadow.bias = -0.0004; l.shadow.normalBias = 0.05;
    // On low quality the static world casts shadows once and players do not.
    l.shadow.autoUpdate = q.live; l.shadow.needsUpdate = true;
    bakeShadows = !q.live;
  }, [world, quality, sky]);
  return (
    <>
      <directionalLight ref={light} castShadow color={sky.sunColor} intensity={sky.sunIntensity} />
      <hemisphereLight ref={hemi} args={[sky.ambient, sky.ground, sky.ambientIntensity * 1.35]} />
    </>
  );
}

const tmp = new Vector3();

/** Other players, bodies, the charge and every short-lived effect. */
class Actors {
  readonly group = new Group();
  readonly effects = new Effects();
  readonly view = new ViewModel();
  private readonly live = new Map<number, Character>();
  private readonly dead = new Map<number, Character>();
  private readonly spare: Character[] = [];
  private readonly bomb = new Group();
  private readonly bombLight = new PointLight('#ff3020', 0, 5, 1.6);
  private readonly bombLamp: Mesh;
  private readonly shields = new Map<number, Mesh>();
  private open = 1; private inSun = true; private probeAt = 0;

  constructor() {
    // The light stays in the scene even when dark: changing the number of lights rebuilds every shader.
    this.group.add(this.effects.group, this.bomb, this.bombLight);
    const k = new Kit()
      .box('poly', '#33372c', 0, 0.09, 0, 0.42, 0.16, 0.3).box('poly', '#1b1d18', 0, 0.175, 0.02, 0.36, 0.02, 0.22)
      .tube('metal', '#8f7434', -0.1, 0.2, 0.05, 0.035, 0.3, 'x').tube('metal', '#8f7434', -0.1, 0.2, -0.03, 0.035, 0.3, 'x')
      .box('metal', '#101214', 0.12, 0.195, 0, 0.11, 0.03, 0.16).box('poly', '#c9702a', 0, 0.09, 0.152, 0.3, 0.03, 0.006).box('poly', '#c9702a', 0, 0.09, -0.152, 0.3, 0.03, 0.006);
    for (let i = 0; i < 9; i++) k.box('poly', '#c8ccc6', 0.09 + (i % 3) * 0.03, 0.213, 0.005 + Math.floor(i / 3) * 0.028, 0.02, 0.008, 0.018);
    this.bombLamp = new Mesh(new SphereGeometry(0.018, 10, 8), new MeshBasicMaterial({ color: '#ff3322' }));
    this.bombLamp.position.set(0.12, 0.222, -0.05);
    this.bomb.add(k.build(true), this.bombLamp);
    this.bomb.visible = false;
  }

  private take(): Character {
    const c = this.spare.pop() ?? new Character();
    this.group.add(c.root);
    return c;
  }
  private drop(c: Character): void { this.group.remove(c.root); this.spare.push(c); }

  reset(): void {
    for (const c of [...this.live.values(), ...this.dead.values()]) this.drop(c);
    this.live.clear(); this.dead.clear(); this.effects.clear();
    for (const m of this.shields.values()) m.visible = false;
  }

  private readonly muzzle = (idx: number, out: Vector3): Vector3 => {
    const c = this.live.get(idx);
    if (c) return c.muzzle(out);
    // Our own shots start at the first-person barrel, projected out into the world.
    this.view.muzzleOffset(out);
    return out.applyQuaternion(this.camera!.quaternion).add(this.camera!.position);
  };
  private camera: PerspectiveCamera | null = null;

  update(dt: number, camera: PerspectiveCamera, world: World, height: number): void {
    this.camera = camera;
    const t = game.time;
    for (const [idx, r] of game.remotes) {
      let c = this.live.get(idx);
      if (!c) { c = this.take(); this.live.set(idx, c); }
      c.pose(r, dt, t);
      // Someone we are watching from inside their own head would block the view.
      c.root.visible = tmp.set(r.x, r.y + 1.3, r.z).distanceToSquared(camera.position) > 0.35;
      this.shield(idx, r.shielded, r.x, r.y, r.z);
    }
    for (const [idx, c] of this.live) if (!game.remotes.has(idx)) {
      this.live.delete(idx); this.shield(idx, false, 0, 0, 0);
      // Hand the standing model over to its corpse so the fall starts from the same pose.
      this.drop(c);
    }
    for (const k of game.corpses) {
      let c = this.dead.get(k.id);
      if (!c) { c = this.take(); this.dead.set(k.id, c); }
      c.fall(k, t);
      c.root.visible = tmp.set(k.x, k.y + 0.4, k.z).distanceToSquared(camera.position) > 0.6;
    }
    for (const [id, c] of this.dead) if (!game.corpses.some((k) => k.id === id && t - k.at < 17)) { this.dead.delete(id); this.drop(c); }

    const b = game.bomb, shown = b.state === BombState.Dropped || b.state === BombState.Planted || b.state === BombState.Defused;
    this.bomb.visible = shown;
    if (!shown) this.bombLight.intensity = 0;
    else {
      this.bomb.position.set(b.x, b.y, b.z); this.bombLight.position.set(b.x + 0.12, b.y + 0.4, b.z);
      const planted = b.state === BombState.Planted, rate = planted ? Math.max(0.1, Math.min(1, b.timer / 1680)) : 1.6;
      const blink = (t % rate) / rate < 0.35 && b.state !== BombState.Defused;
      (this.bombLamp.material as MeshBasicMaterial).color.set(b.state === BombState.Defused ? '#39e07a' : blink ? '#ff3a24' : '#3a0b08');
      this.bombLight.intensity = blink ? (planted ? 3 : 1) : 0;
    }

    const rays = loadMap(world.id).rays;
    for (const f of game.fx) {
      if (f.t === 'flash' && f.shooter === game.myIdx) this.view.fire(t, f.weapon);
      this.effects.handle(f, this.muzzle, (p) => { const h = rays.raycast(p, { x: 0, y: -1, z: 0 }, 20); return h ? p.y - h.t : 0; });
    }
    game.fx.length = 0;
    this.effects.update(dt, camera, height / (2 * Math.tan((camera.fov * Math.PI) / 360)));

    // Sample the light around the player a few times a second for the first-person weapon.
    const sky = world.def.sky;
    sunDir.set(...sky.sun).normalize();
    if (t > this.probeAt) { this.probeAt = t + 0.12; this.open = probe(world.id, game.cam); this.inSun = rays.raycast(game.cam, sunDir, 70) === null; }
    this.view.update(dt, t, game.view, (me()?.team ?? 'none') as Team, { x: input.dx, y: input.dy }, { open: this.open, sun: this.inSun, dir: sunDir, intensity: sky.sunIntensity, ambient: sky.ambientIntensity }, camera.quaternion, camera.aspect);
    input.dx = input.dy = 0;
  }

  /** Spawn protection bubble. */
  private shield(idx: number, on: boolean, x: number, y: number, z: number): void {
    let m = this.shields.get(idx);
    if (!on) { if (m) m.visible = false; return; }
    if (!m) {
      m = new Mesh(new SphereGeometry(1, 18, 12), new MeshBasicMaterial({ color: '#9fd8ff', transparent: true, opacity: 0.12, depthWrite: false }));
      m.scale.set(0.6, 1.05, 0.6); this.shields.set(idx, m); this.group.add(m);
    }
    m.visible = true; m.position.set(x, y + 0.95, z);
  }
}
const sunDir = new Vector3();
/** One set for the whole visit. Changing map empties it instead of building another. */
let cast: Actors | null = null;

/** Slow camera moves over the map behind the menus. */
function flyover(world: World, t: number, cam: PerspectiveCamera): void {
  const shots = world.def.flyover, LEN = 13, i = Math.floor(t / LEN) % shots.length, k = (t % LEN) / LEN, s = shots[i]!;
  cam.position.set(...s.from).lerp(tmp.set(...s.to), k * k * (3 - 2 * k) * 0.6 + k * 0.4);
  cam.fov = 52; cam.updateProjectionMatrix();
  cam.up.set(0, 1, 0); cam.lookAt(...s.look);
}

function Director({ world }: { world: World }) {
  const actors = useMemo(() => (cast ??= new Actors()), []);
  const { scene, gl } = useThree();
  const clock = useRef(0);
  useEffect(() => { actors.view.setMap(world.def); actors.reset(); }, [actors, world]);
  useEffect(() => {
    // Polished parts reflect this map's sky.
    const pm = new PMREMGenerator(gl), s = new Scene();
    s.add(world.group.children[0]!.clone());
    const env = pm.fromScene(s, 0.02);
    pm.dispose();
    setSkyReflection(env.texture);
    return () => { setSkyReflection(null); env.dispose(); };
  }, [gl, world]);
  useEffect(() => { scene.add(actors.group); return () => { scene.remove(actors.group); }; }, [scene, actors]);

  // A positive priority hands the render call to us: world first, then the weapon on top.
  useFrame((state, delta) => {
    const cam = state.camera as PerspectiveCamera, dt = Math.min(delta, 0.1);
    game.update(delta);
    const playing = useApp.getState().screen === 'playing' && game.mapId === world.id;
    if (playing) {
      const c = game.cam;
      cam.position.set(c.x, c.y, c.z);
      cam.rotation.set(c.pitch, c.yaw, c.roll, 'YXZ');
      if (Math.abs(cam.fov - c.fov) > 0.01) { cam.fov = c.fov; cam.updateProjectionMatrix(); }
    } else { clock.current += dt; flyover(world, clock.current, cam); }
    cam.updateMatrixWorld();
    actors.group.visible = playing;
    if (playing) actors.update(dt, cam, world, gl.domElement.height);

    // On low quality the shadow map is drawn once and kept, so it must hold only the map itself.
    const still: Object3D[] = [];
    if (bakeShadows) actors.group.traverse((o) => { if (o.castShadow) { o.castShadow = false; still.push(o); } });
    gl.autoClear = true;
    gl.render(state.scene, cam);
    if (bakeShadows) { for (const o of still) o.castShadow = true; bakeShadows = false; }
    if (playing && game.view.visible) {
      gl.autoClear = false;
      gl.clearDepth();
      gl.render(actors.view.scene, actors.view.camera);
      gl.autoClear = true;
    }
  }, 1);
  return null;
}

function Contents() {
  const map = useApp((s) => s.room?.map ?? 'industrial');
  const quality = useSettings((s) => s.quality);
  const world = useWorld(map);
  if (!world) return null;
  return (
    <>
      <primitive object={world.group} />
      <Sun world={world} quality={quality} />
      <Director world={world} />
    </>
  );
}

/** Shows what to do when the browser cannot start WebGL, instead of taking the menus down with it. */
class CanvasGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  override componentDidCatch(err: Error): void { console.error('[render] the 3D view could not start', err); }
  override render(): ReactNode { return this.state.failed ? <NoWebGL /> : this.props.children; }
}

export function GameCanvas() {
  const holder = useRef<HTMLDivElement>(null);
  const quality = useSettings((s) => s.quality);
  const [failed, setFailed] = useState(false);
  useEffect(() => input.attach(holder.current!), []);
  useEffect(() => { KIT_MATERIALS.glow.emissiveIntensity = 1; }, []);
  return (
    <div ref={holder} className="fixed inset-0 bg-ink" data-testid="game">
      {failed ? <NoWebGL /> : (
        <CanvasGuard><Canvas
          shadows={{ type: PCFShadowMap }}
          dpr={Math.min(QUALITY[quality].dpr, quality === 'high' ? window.devicePixelRatio : 1)}
          camera={{ fov: 60, near: 0.05, far: 260 }}
          gl={{ antialias: settings().quality !== 'low', powerPreference: 'high-performance', toneMapping: ACESFilmicToneMapping }}
          onCreated={({ gl }) => { gl.domElement.addEventListener('webglcontextlost', () => setFailed(true)); }}
        >
          <Contents />
        </Canvas></CanvasGuard>
      )}
    </div>
  );
}

function NoWebGL() {
  return (
    <div className="grid h-full place-items-center p-8 text-center text-bone">
      <p className="max-w-md">The 3D view could not start or was lost. Turn on hardware acceleration in your browser settings, then reload the page.</p>
    </div>
  );
}
