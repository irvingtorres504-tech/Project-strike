import { useEffect } from 'react';
import { audio } from './audio/engine.ts';
import { GameCanvas } from './render/Scene.tsx';
import { useApp } from './state/app.ts';
import { Hud } from './ui/Hud.tsx';
import { Lobby } from './ui/Lobby.tsx';
import { CreateRoom, JoinRoom, MainMenu, RoomBrowser } from './ui/menu.tsx';
import { Overlays } from './ui/overlays.tsx';

export function App() {
  const screen = useApp((s) => s.screen), modal = useApp((s) => s.settingsOpen);
  // Browsers only allow sound after a gesture.
  useEffect(() => {
    const unlock = (): void => audio.unlock();
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);
  return (
    <>
      <GameCanvas />
      <div inert={modal} className="contents">
        {screen === 'menu' && <MainMenu />}
        {screen === 'browser' && <RoomBrowser />}
        {screen === 'create' && <CreateRoom />}
        {screen === 'join' && <JoinRoom />}
        {screen === 'lobby' && <Lobby />}
        {screen === 'playing' && <Hud />}
      </div>
      <Overlays />
    </>
  );
}
