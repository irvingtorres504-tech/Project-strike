/// <reference lib="webworker" />
import type { Mat } from '@strike/shared';
import { bake, type BakeInput } from './bake.ts';
import { generateTexture } from './texgen.ts';

export type Job = { kind: 'bake'; input: BakeInput } | { kind: 'texture'; mat: Mat; size: number };

self.onmessage = (e: MessageEvent<{ id: number; job: Job }>) => {
  const { id, job } = e.data;
  if (job.kind === 'bake') {
    const light = bake(job.input);
    self.postMessage({ id, result: light }, { transfer: [light.buffer] });
  } else {
    const t = generateTexture(job.mat, job.size);
    self.postMessage({ id, result: t }, { transfer: [t.albedo.buffer, t.normal.buffer] });
  }
};
