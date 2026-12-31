import { create } from 'zustand';
import { cleanName, type MapId, type RoomState, type RosterEntry } from '@strike/shared';
import { read } from './storage.ts';

export type Screen = 'menu' | 'browser' | 'create' | 'join' | 'lobby' | 'playing';
export type Overlay = 'none' | 'pause' | 'settings' | 'loadout' | 'team' | 'match';
export type Conn = 'connecting' | 'online' | 'lost' | 'outdated';

export interface AppState {
  screen: Screen;
  overlay: Overlay;
  conn: Conn;
  name: string;
  room: RoomState | null;
  myIdx: number;
  /** Room code carried by an invite link, until used. */
  invite: string;
  toast: { id: number; text: string; bad: boolean } | null;
  locked: boolean;
  world: { map: MapId | null; progress: number; label: string };
  settingsOpen: boolean;
  /** Open the room form as public: the player came from the list of public rooms. */
  createPublic: boolean;
  busy: boolean;
}

export const useApp = create<AppState>(() => ({
  screen: 'menu', overlay: 'none', conn: 'connecting',
  name: cleanName(read('local', 'strike.name'), ''),
  room: null, myIdx: -1,
  invite: (new URLSearchParams(location.search).get('room') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
  toast: null, locked: false,
  world: { map: null, progress: 0, label: '' },
  settingsOpen: false, createPublic: false, busy: false,
}));

export const app = useApp.getState;
export const setApp = useApp.setState;

let toastId = 0;
export function toast(text: string, bad = false): void {
  const id = ++toastId;
  setApp({ toast: { id, text, bad } });
  setTimeout(() => { if (app().toast?.id === id) setApp({ toast: null }); }, 4200);
}

export const rosterOf = (idx: number): RosterEntry | undefined => app().room?.players.find((p) => p.idx === idx);
export const nameOf = (idx: number): string => rosterOf(idx)?.name ?? 'Unknown';
export const me = (): RosterEntry | undefined => rosterOf(app().myIdx);
