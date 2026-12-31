import { Group } from 'three';
import type { NadeId } from '@strike/shared';
import { Kit } from './kit.ts';

/** Grenades at real size with their centre at the origin, standing along +Y. */
const MODELS: Record<NadeId, () => Kit> = {
  // Round and ribbed.
  frag: () => {
    const k = new Kit().ball('poly', '#4f5b38', 0, -0.004, 0, 0.0305, 1, 1.14, 1).tube('metal', '#2b2f33', 0, 0.034, 0, 0.0115, 0.016, 'y').tube('metal', '#7d8388', 0, 0.045, 0, 0.0085, 0.01, 'y')
      .box('metal', '#6b7156', 0.017, 0.04, 0, 0.026, 0.004, 0.011, 0, 0, -0.35).box('metal', '#6b7156', 0.0325, 0.012, 0, 0.004, 0.05, 0.011, 0, 0, 0.08)
      .ring('metal', '#a9b1b6', -0.02, 0.043, 0, 0.0105, 0.0085, 0.002, 10).tube('poly', '#d5b13c', 0, 0.0245, 0, 0.0195, 0.005, 'y', 0.0165);
    for (const y of [-0.02, -0.004, 0.012]) k.tube('poly', '#38412a', 0, y, 0, 0.0318 - Math.abs(y + 0.004) * 0.17, 0.0026, 'y');
    return k;
  },
  // Slim steel can with vents, white cap band.
  flash: () => {
    const k = new Kit().tube('metal', '#8d969c', 0, -0.004, 0, 0.0195, 0.084, 'y').tube('metal', '#3a4045', 0, -0.047, 0, 0.0225, 0.01, 'y').tube('metal', '#3a4045', 0, 0.038, 0, 0.0225, 0.01, 'y')
      .tube('poly', '#dfe9f2', 0, 0.022, 0, 0.0202, 0.012, 'y').tube('metal', '#2b2f33', 0, 0.049, 0, 0.011, 0.014, 'y').box('metal', '#5b6369', 0.024, 0.012, 0, 0.004, 0.078, 0.011, 0, 0, 0.04).box('metal', '#5b6369', 0.012, 0.054, 0, 0.026, 0.004, 0.011)
      .ring('metal', '#a9b1b6', -0.017, 0.052, 0, 0.0105, 0.0085, 0.002, 10);
    for (let i = 0; i < 12; i++) { const a = ((i % 6) + (i < 6 ? 0 : 0.5)) * (Math.PI / 3); k.ball('metal', '#14171a', Math.cos(a) * 0.0188, i < 6 ? 0.002 : -0.024, Math.sin(a) * 0.0188, 0.0036); }
    return k;
  },
  // Fat grey-green can with an orange stripe.
  smoke: () => new Kit().tube('poly', '#5d675c', 0, -0.004, 0, 0.0275, 0.094, 'y').tube('metal', '#2f3530', 0, -0.052, 0, 0.029, 0.008, 'y').tube('metal', '#2f3530', 0, 0.044, 0, 0.029, 0.008, 'y')
    .tube('poly', '#d9722c', 0, 0.018, 0, 0.0281, 0.016, 'y').tube('poly', '#d8d4c4', 0, -0.024, 0, 0.0281, 0.006, 'y').tube('metal', '#2b2f33', 0, 0.056, 0, 0.012, 0.016, 'y')
    .box('metal', '#6b7156', 0.032, 0.014, 0, 0.004, 0.086, 0.012, 0, 0, 0.04).box('metal', '#6b7156', 0.016, 0.062, 0, 0.034, 0.004, 0.012).ring('metal', '#a9b1b6', -0.018, 0.058, 0, 0.0115, 0.0095, 0.002, 10),
};

const built = new Map<NadeId, Group>();
/** A copy that shares its geometry with every other one of its kind. */
export function createNade(kind: NadeId): Group {
  let g = built.get(kind);
  if (!g) { g = MODELS[kind]().build(); built.set(kind, g); }
  return g.clone(true);
}