import { CanvasTexture, Matrix4, SRGBColorSpace, Vector3 } from 'three';
import type { Prop } from '@strike/shared';
import type { MeshBuilder } from './meshBuilder.ts';

type Sign = Extract<Prop, { kind: 'sign' }>;
const SIZE = 1024;

/** All painted text of a map, packed in rows into one texture and one draw call. */
export class SignAtlas {
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private x = 4;
  private y = 4;
  private row = 0;

  constructor() {
    this.canvas.width = this.canvas.height = SIZE;
    this.g = this.canvas.getContext('2d')!;
  }

  draw(b: MeshBuilder, p: Sign): void {
    const { g } = this, big = p.face === 'up';
    const px = big ? 236 : 92, pad = big ? 14 : 16;
    g.font = `700 ${px}px "Saira Condensed", "Arial Narrow", sans-serif`;
    const tw = Math.min(SIZE - 40, Math.ceil(g.measureText(p.text).width));
    const w = big ? 292 : tw + pad * 2 + (p.tone === 'hazard' ? 30 : 0), h = big ? 292 : px + pad;
    if (this.x + w > SIZE - 4) { this.x = 4; this.y += this.row + 6; this.row = 0; }
    const { x, y } = this;
    this.x += w + 6; this.row = Math.max(this.row, h);

    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    if (big) {
      g.strokeStyle = g.fillStyle = 'rgba(236,226,200,0.9)';
      g.lineWidth = 16; g.beginPath(); g.arc(x + w / 2, y + h / 2, w / 2 - 14, 0, 7); g.stroke();
    } else if (p.tone === 'hazard') {
      g.fillStyle = '#d99a21'; g.fillRect(x, y, w, h);
      g.fillStyle = '#16181a'; g.fillRect(x + 6, y + 6, w - 12, h - 12);
      g.fillStyle = '#d99a21'; g.fillRect(x + 6, y + 6, 16, h - 12);
    } else if (p.tone === 'dark') { g.fillStyle = '#1c2124'; g.fillRect(x, y, w, h); g.fillStyle = '#d9dcd6'; } else g.fillStyle = 'rgba(238,232,214,0.92)';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(p.text, x + w / 2 + (p.tone === 'hazard' && !big ? 11 : 0), y + h / 2 + px * 0.045, w - pad);
    // Wear: speckles of missing paint.
    g.globalCompositeOperation = 'destination-out';
    let s = x * 7 + y * 13 + 1;
    const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < (w * h) / 190; i++) { g.globalAlpha = rand() * 0.75; g.fillRect(x + rand() * w, y + rand() * h, 1 + rand() * 4, 1 + rand() * 3); }
    g.restore();

    const H = p.size, W = (H * w) / h;
    const u0 = x / SIZE, u1 = (x + w) / SIZE, v0 = 1 - (y + h) / SIZE, v1 = 1 - y / SIZE;
    const n = { n: [0, 0, -1], s: [0, 0, 1], e: [1, 0, 0], w: [-1, 0, 0], up: [0, 1, 0] }[p.face] as [number, number, number];
    const right = { n: [-1, 0, 0], s: [1, 0, 0], e: [0, 0, -1], w: [0, 0, 1], up: [1, 0, 0] }[p.face] as [number, number, number];
    const up = big ? [0, 0, -1] as const : [0, 1, 0] as const;
    const N = new Vector3(...n), U = new Vector3(...right).multiplyScalar(W), V = new Vector3(...up).multiplyScalar(H);
    const o = new Vector3(p.x, p.y, p.z).addScaledVector(N, 0.012).addScaledVector(U, -0.5).addScaledVector(V, -0.5);
    b.quad('signs', new Matrix4(), o, U, V, N, [u0, v0, u1, v1]);
  }

  texture(): CanvasTexture {
    const t = new CanvasTexture(this.canvas);
    t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
    return t;
  }
}
