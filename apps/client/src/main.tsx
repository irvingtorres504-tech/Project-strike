import { loadMap } from '@strike/shared';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { actions, socket } from './net/connection.ts';
import './styles.css';
import { audio } from './audio/engine.ts';
import { game } from './game/game.ts';
import { input } from './game/input.ts';
import { useApp } from './state/app.ts';
import { live, useHud } from './state/hud.ts';
import { useSettings } from './state/settings.ts';

// Only in the build made by the browser tests (npm run test:e2e), never in the one that ships.
if (import.meta.env.VITE_E2E === '1') Object.assign(window, { strike: { audio, loadMap, pick: actions.loadout, drop: () => socket.io.engine.close(), game, input, live, useApp, useHud, useSettings } });
socket.connect();
createRoot(document.getElementById('root')!).render(<App />);
