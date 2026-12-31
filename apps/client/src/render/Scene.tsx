import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ACESFilmicToneMapping, Color, DirectionalLight, FogExp2, HemisphereLight, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Scene, Vector3, type Object3D,
} from 'three';
import type { MapId } from '@strike/shared';
import { game } from '../game/game.ts';
import { input } from '../game/input.ts';
import { setApp, useApp } from '../state/app.ts';
import { settings, useSettings, type Quality } from '../state/settings.ts';
import { Actors } from './actors.ts';
import { KIT_MATERIALS, setSkyReflection } from './kit.ts';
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
  const { scene, gl, camera } = useThree();
  const clock = useRef(0), was = useRef(false);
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
  useEffect(() => {
    // Build every shader while the map is still behind the menus, so the first grenade does not make the game stutter.
    actors.group.visible = true;
    void gl.compileAsync(scene, camera).catch(() => {});
  }, [gl, scene, camera, actors, world]);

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
    // Leaving a match and coming back never shows what was left behind.
    if (playing !== was.current) { was.current = playing; actors.reset(); }
    const fog = state.scene.fog as FogExp2 | null;
    if (playing) actors.update(dt, cam, world, gl.domElement.height, fog); else if (fog) { fog.color.set(world.def.sky.fog); fog.density = world.def.sky.fogDensity; }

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
