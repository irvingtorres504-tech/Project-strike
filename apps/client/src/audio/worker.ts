/// <reference lib="webworker" />
import { SOUNDS } from './synth.ts';

self.onmessage = (e: MessageEvent<string>) => {
  const data = SOUNDS[e.data]!();
  self.postMessage({ name: e.data, data }, { transfer: [data.buffer] });
};
