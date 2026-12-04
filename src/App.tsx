import { useCallback, useEffect, useRef, useState } from 'react';
import { createGameEngine, GameEngineAPI } from './engine/gameEngine';
import { AtmospherePreset, HudSnapshot, KeyBindings, UpgradeState } from './game/types';
import { TitleOverlay } from './components/TitleOverlay';
import { GameHUD } from './components/GameHUD';
import { ControlsModal, MissionsUpgradesModal, PauseOutcomeModal } from './components/Modals';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngineAPI | null>(null);

  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [missionsOpen, setMissionsOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [uiVersion, setUiVersion] = useState(0);

  // Mount WebGLRenderer & 3D GameEngine ONCE inside isolated sibling mountRef
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = createGameEngine(container, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startGame();
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleAttachMinimap = useCallback((canvas: HTMLCanvasElement | null) => {
    engineRef.current?.setMinimapCanvas(canvas);
  }, []);

  const handleStart = useCallback(() => {
    engineRef.current?.startGame();
  }, []);

  const handleSetAtmosphere = useCallback((preset: AtmospherePreset) => {
    engineRef.current?.setAtmosphere(preset);
  }, []);

  const handleTriggerPower = useCallback(
    (slot: 'laser' | 'tendrils' | 'bioSlam' | 'devastator' | 'flight' | 'parry' | 'dodge' | 'hijack') => {
      engineRef.current?.triggerPower(slot);
    },
    [],
  );

  const handleRemap = useCallback((action: keyof KeyBindings, code: string) => {
    engineRef.current?.setKeybind(action, code);
    setUiVersion((v) => v + 1);
  }, []);

  const handleBuyUpgrade = useCallback((key: keyof UpgradeState) => {
    engineRef.current?.purchaseUpgrade(key);
    setUiVersion((v) => v + 1);
  }, []);

  const engine = engineRef.current;
  const saveData = engine ? engine.getSaveData() : null;
  const missions = engine ? engine.getMissions() : [];

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#07060d]" data-ui-rev={uiVersion}>
      {/* Isolated WebGL Viewport — never re-mounted by HUD updates */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full" />

      {hud && hud.phase === 'title' && (
        <TitleOverlay
          atmosphere={hud.atmosphere}
          bestScore={hud.bestScore}
          onStart={handleStart}
          onSetAtmosphere={handleSetAtmosphere}
          onOpenControls={() => setControlsOpen(true)}
        />
      )}

      {hud && hud.phase === 'playing' && (
        <GameHUD
          hud={hud}
          onAttachMinimap={handleAttachMinimap}
          onTriggerPower={handleTriggerPower}
          onCycleAtmosphere={handleSetAtmosphere}
          onCycleWeather={() => engineRef.current?.cycleWeather()}
          onToggleMute={() => engineRef.current?.toggleMute()}
          onToggleView={() => engineRef.current?.toggleFirstPerson()}
          onTogglePhoto={() => engineRef.current?.togglePhotoMode()}
          onOpenMissions={() => setMissionsOpen(true)}
          onOpenSettings={() => setControlsOpen(true)}
          onPause={() => engineRef.current?.togglePause()}
        />
      )}

      {hud && (
        <PauseOutcomeModal
          hud={hud}
          onResume={() => engineRef.current?.togglePause()}
          onRestart={() => engineRef.current?.restartRun()}
          onTitle={() => engineRef.current?.returnToTitle()}
        />
      )}

      {saveData && (
        <MissionsUpgradesModal
          open={missionsOpen}
          missions={missions}
          activeMissionId={hud?.activeMissionId ?? null}
          save={saveData}
          onSelectMission={(id) => engineRef.current?.selectMission(id)}
          onBuyUpgrade={handleBuyUpgrade}
          onClose={() => setMissionsOpen(false)}
        />
      )}

      {saveData && (
        <ControlsModal
          open={controlsOpen}
          keybinds={saveData.keybinds}
          onRemap={handleRemap}
          onClose={() => setControlsOpen(false)}
        />
      )}
    </div>
  );
}
