import { useState } from 'react';
import { app, setApp } from '../state/app.ts';
import { useSettings, type Quality } from '../state/settings.ts';
import { Controls } from './Controls.tsx';
import { Button, Choice, cx, Dialog, Slider, Tabs, Toggle } from './kit.tsx';

const COLORS = [['#7dffb0', 'Green'], ['#ffffff', 'White'], ['#4be3ff', 'Cyan'], ['#ffe14b', 'Yellow'], ['#ff5bd0', 'Pink'], ['#ff4b3e', 'Red']] as const;
const pct = (v: number): string => `${Math.round(v * 100)}%`;

type Tab = 'general' | 'controls' | 'crosshair';
let first: Tab = 'general';

/** Open the settings from anywhere, on the tab that is wanted. */
export function openSettings(tab: Tab = 'general'): void {
  first = tab;
  setApp(app().screen === 'playing' ? { overlay: 'settings' } : { settingsOpen: true });
}

function General() {
  const s = useSettings();
  return (
    <div className="grid gap-x-14 gap-y-8 md:grid-cols-2">
      <div className="space-y-8">
        <section className="space-y-3">
          <h3 className="mb-4 text-xl">Mouse</h3>
          <Slider label="Sensitivity" value={s.sensitivity} min={0.1} max={4} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => s.set({ sensitivity: v })} />
          <Slider label="Aiming sensitivity" value={s.zoomSensitivity} min={0.2} max={2} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => s.set({ zoomSensitivity: v })} />
          <Toggle label="Invert vertical look" value={s.invertY} onChange={(v) => s.set({ invertY: v })} />
        </section>
        <section className="space-y-3">
          <h3 className="mb-4 text-xl">Sound</h3>
          <Slider label="Master volume" value={s.master} min={0} max={1} step={0.01} format={pct} onChange={(v) => s.set({ master: v })} />
          <Slider label="Effects" value={s.effects} min={0} max={1} step={0.01} format={pct} onChange={(v) => s.set({ effects: v })} />
          <Slider label="Ambience" value={s.ambience} min={0} max={1} step={0.01} format={pct} onChange={(v) => s.set({ ambience: v })} />
        </section>
      </div>
      <section className="space-y-3">
        <h3 className="mb-4 text-xl">Picture</h3>
        <Choice<Quality> label="Quality" value={s.quality} onChange={(quality) => s.set({ quality })} options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]} />
        <p className="text-sm text-mute">Low renders fewer pixels and drops player shadows. Try it if the game stutters. Edge smoothing and texture detail change after you reload the page.</p>
        <Slider label="Field of view" value={s.fov} min={70} max={110} step={1} format={(v) => `${v}°`} onChange={(v) => s.set({ fov: v })} />
        <Toggle label="Camera bob while running" value={s.viewBob} onChange={(v) => s.set({ viewBob: v })} />
        <Toggle label="Show frame rate and ping" value={s.showStats} onChange={(v) => s.set({ showStats: v })} />
      </section>
    </div>
  );
}

function Preview() {
  const s = useSettings();
  const arm = (x: number, y: number, w: number, h: number) => <rect key={`${x},${y}`} x={x} y={y} width={w} height={h} fill={s.crosshairColor} stroke="#000" strokeOpacity={0.6} strokeWidth={0.6} />;
  const g = s.crosshairGap + 3, l = s.crosshairSize;
  return (
    <svg viewBox="-60 -36 120 72" className="w-full bg-[linear-gradient(#8fa3ad_50%,#a08d69_50%)]" role="img" aria-label="Crosshair preview">
      {[arm(-1, -g - l, 2, l), arm(-1, g, 2, l), arm(-g - l, -1, l, 2), arm(g, -1, l, 2)]}
      {s.crosshairDot && arm(-1, -1, 2, 2)}
    </svg>
  );
}

function Crosshair() {
  const s = useSettings();
  return (
    <div className="grid items-start gap-x-12 gap-y-6 md:grid-cols-2">
      <Preview />
      <section className="space-y-4">
        <div className="flex gap-2" role="radiogroup" aria-label="Crosshair colour">
          {COLORS.map(([c, n]) => (
            <button key={c} type="button" role="radio" aria-checked={s.crosshairColor === c} aria-label={n} title={n} onClick={() => s.set({ crosshairColor: c })}
              className={cx('h-9 flex-1 rounded-sm border-2', s.crosshairColor === c ? 'border-bone' : 'border-transparent')} style={{ background: c }} />
          ))}
        </div>
        <Slider label="Length" value={s.crosshairSize} min={2} max={14} step={1} format={(v) => `${v}`} onChange={(v) => s.set({ crosshairSize: v })} />
        <Slider label="Gap" value={s.crosshairGap} min={0} max={12} step={1} format={(v) => `${v}`} onChange={(v) => s.set({ crosshairGap: v })} />
        <Toggle label="Centre dot" value={s.crosshairDot} onChange={(v) => s.set({ crosshairDot: v })} />
      </section>
    </div>
  );
}

const TABS: { value: Tab; label: string }[] = [{ value: 'general', label: 'General' }, { value: 'controls', label: 'Controls' }, { value: 'crosshair', label: 'Crosshair' }];

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState(first), [hold, setHold] = useState(false);
  const reset = useSettings((s) => s.reset);
  return (
    <Dialog title="Settings" onClose={onClose} size="lg" hold={hold}
      head={<Tabs label="Settings" value={tab} onChange={setTab} options={TABS} />}
      foot={<>{tab === 'controls' ? <span /> : <Button look="quiet" onClick={reset}>Restore defaults</Button>}<Button look="primary" onClick={onClose}>Done</Button></>}>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="min-h-[28.6rem]">
        {tab === 'general' ? <General /> : tab === 'controls' ? <Controls onHold={setHold} /> : <Crosshair />}
      </div>
    </Dialog>
  );
}
