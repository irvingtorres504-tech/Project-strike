import { useEffect } from 'react';
import { Box3, DirectionalLight, HemisphereLight, MeshBasicMaterial, OrthographicCamera, Scene, Vector3, WebGLRenderer, type Mesh, type MeshStandardMaterial } from 'three';
import { create } from 'zustand';
import { WEAPON_ORDER, WEAPONS, type WeaponId } from '@strike/shared';
import { createWeapon } from '../render/weapons.ts';
import { cx } from './kit.tsx';

/** Side views rendered from the actual weapon models, so the interface always matches the game. */
const useThumbs = create<{ line: Partial<Record<WeaponId, string>>; full: Partial<Record<WeaponId, string>> }>(() => ({ line: {}, full: {} }));
let started = false;

function make(): void {
  if (started) return;
  started = true;
  try {
    const gl = new WebGLRenderer({ alpha: true, antialias: true });
    const line: Partial<Record<WeaponId, string>> = {}, full: Partial<Record<WeaponId, string>> = {};
    const scene = new Scene(), sun = new DirectionalLight('#fff4e0', 7), white = new MeshBasicMaterial({ color: '#fff' });
    sun.position.set(3, 4, -1);
    scene.add(sun, new HemisphereLight('#dfeaf2', '#6a665e', 5));
    for (const id of WEAPON_ORDER) {
      const m = createWeapon(id);
      // Own copies: reflections made for the game's renderer cannot be used by this one.
      m.root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const c = (mesh.material as MeshStandardMaterial).clone();
        c.envMap = null; c.metalness = 0; mesh.material = c;
      });
      scene.add(m.root);
      const b = new Box3().setFromObject(m.root), s = b.getSize(new Vector3()), c = b.getCenter(new Vector3());
      const pad = 0.012, w = s.z + pad * 2, h = s.y + pad * 2, width = 460;
      gl.setSize(width, Math.round((width * h) / w), false);
      const cam = new OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0.1, 10);
      cam.position.set(4, c.y, c.z); cam.lookAt(0, c.y, c.z);
      gl.render(scene, cam); full[id] = gl.domElement.toDataURL('image/png');
      scene.overrideMaterial = white;
      gl.render(scene, cam); line[id] = gl.domElement.toDataURL('image/png');
      scene.overrideMaterial = null;
      scene.remove(m.root);
    }
    gl.dispose(); gl.forceContextLoss();
    useThumbs.setState({ line, full });
  } catch (err) { console.warn('[ui] weapon pictures are unavailable', err); }
}

export function WeaponArt({ id, full, className }: { id: WeaponId; full?: boolean; className?: string }) {
  const src = useThumbs((s) => (full ? s.full : s.line)[id]);
  useEffect(() => { const t = setTimeout(make, 60); return () => clearTimeout(t); }, []);
  return src ? <img src={src} alt={WEAPONS[id].name} className={cx('object-contain', className)} draggable={false} /> : <span className={className} aria-label={WEAPONS[id].name} />;
}
