import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CelestialForm,
  HudSnapshot,
  HudWidgetId,
  MobileButtonId,
  MobileControlsMode,
  MobileHudLayout,
  MobileMovementMode,
  QualityPreset,
} from '../game/types';
import {
  computeDefaultMobileHudLayout,
  declutterSpaceLabels,
  evaluateHudWakeTriggers,
  formatKeybindLabel,
  HudWakeTrackState,
  isHudWidgetVisible,
  sanitizeMobileHudLayout,
} from '../game/worldMath';
import {
  CREATION_ORDER,
  CreationKind,
  creationKindHint,
  creationKindLabel,
  creationKindShortLabel,
} from '../game/endgame';

interface GameHUDProps {
  hud: HudSnapshot;
  onAttachMinimap: (canvas: HTMLCanvasElement | null) => void;
  onCycleMinimapZoom: () => void;
  onTriggerPower: (
    slot:
      | 'laser'
      | 'superLaser'
      | 'tendrils'
      | 'bioSlam'
      | 'devastator'
      | 'flight'
      | 'parry'
      | 'dodge'
      | 'hijack'
      | 'telekinesis'
      | 'lockOn',
  ) => void;
  onTogglePhoto: () => void;
  onScreenshot: () => void;
  onHideHud: () => void;
  onToggleCamera: () => void;
  onOpenMissions: () => void;
  onOpenSettings: () => void;
  onCancelMiniTask: () => void;
  onPause: () => void;
  onMobileMove: (moveX: number, moveY: number) => void;
  onMobileLook: (dx: number, dy: number) => void;
  onMobileAction: (
    action: 'jump' | 'melee' | 'swing' | 'laser' | 'superLaser' | 'heal' | 'sneak' | 'sprint',
    active: boolean,
  ) => void;
  onSkipCutscene: () => void;
  onSkipDeathSequence: () => void;
  onToggleSpacePowerMode: () => void;
  onTriggerReality: () => void;
  onCycleCelestialForm: () => void;
  onToggleCreationMenu: () => void;
  onCastCreation: (kind: CreationKind) => void;
  onReturnToCity: () => void;
  onRestorePlanets: () => void;
  waypointsOpen: boolean;
  onToggleWaypoints: () => void;
  onTeleportWaypoint: (id: string) => void;
  onWarpToTargetStar: () => void;
  onReturnToOrbit: () => void;
  hudLayoutEditorOpen: boolean;
  onOpenHudLayoutEditor: () => void;
  onCloseHudLayoutEditor: () => void;
  onUpdateMobileHudLayout: (layout: MobileHudLayout) => void;
  onResetMobileHudLayout: () => void;
  onSetQuality: (quality: QualityPreset) => void;
  onSetMobileControlsMode: (mode: MobileControlsMode) => void;
  onCompleteMobileWizard: () => void;
}

const FORM_LABELS: Record<CelestialForm, string> = {
  base: 'CEL',
  shadow: 'SHADOW CEL',
  dark: 'DARK CEL',
  celestial: 'THE CELESTIAL CEL',
};

const FORM_CHIP_STYLES: Record<CelestialForm, string> = {
  base: 'border-[#c084fc]/55 bg-[#170d24]/92 text-[#e9d5ff] hover:border-[#e879f9]',
  shadow: 'border-[#e879f9]/70 bg-[#1b0a24]/92 text-[#f5d0fe] shadow-[0_0_20px_rgba(232,121,249,0.25)]',
  dark: 'border-[#ff244c]/70 bg-[#0a0407]/94 text-[#fda4af] shadow-[0_0_22px_rgba(255,36,76,0.3)]',
  celestial:
    'border-[#fde68a]/85 bg-[linear-gradient(105deg,#2a1d07,#4a3208_45%,#1b1204)] text-[#fef3c7] shadow-[0_0_28px_rgba(253,230,138,0.45)]',
};

const MOBILE_SLOT_LABELS: Record<MobileButtonId, string> = {
  movement: 'MOVE PAD / STICK',
  laser: 'LASER',
  superLaser: 'SUPER',
  flight: 'FLY',
  swing: 'SWING',
  melee: 'PUNCH',
  heal: 'PARRY / HEAL',
  tk: 'TK / LOCK',
  smash: 'SMASH',
  act: 'ACT',
  jump: 'JUMP / SWING / UP',
  sneak: 'DOWN',
};

type CelMobileTone =
  | 'laser'
  | 'super'
  | 'flight'
  | 'swing'
  | 'melee'
  | 'heal'
  | 'tk'
  | 'smash'
  | 'act'
  | 'jump'
  | 'sneak';

interface CelMobileActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  id: MobileButtonId;
  icon: string;
  tone: CelMobileTone;
  active?: boolean;
  slotStyle: React.CSSProperties;
}

/**
 * Custom properties driving the mobile control ghost/afterimage halo
 * (see the SPECTRAL GHOST EFFECT block in index.css).
 *
 * These are written once whenever the layout changes — never per frame — and
 * are inherited by every control inside the mobile layer, so the effect adds
 * zero React state and zero render churn while flying/fighting.
 */
function mobileGhostCssVars(
  ghostEffect: boolean,
  ghostIntensity: number,
): React.CSSProperties & Record<string, string> {
  const raw =
    typeof ghostIntensity === 'number' && Number.isFinite(ghostIntensity) ? ghostIntensity : 0.55;
  const t = ghostEffect ? Math.max(0, Math.min(1, raw)) : 0;
  const alpha = t * 0.74;
  return {
    '--cel-ghost-alpha': alpha.toFixed(3),
    '--cel-ghost-alpha-strong': Math.min(1, alpha * 1.55).toFixed(3),
    '--cel-ghost-blur': `${(4 + t * 11).toFixed(2)}px`,
    '--cel-ghost-scale': (1.015 + t * 0.085).toFixed(3),
    '--cel-ghost-drift': `${(0.8 + t * 2.6).toFixed(2)}px`,
  };
}

/** Round glass HUD action button backed by the SVG control sprite. */
function CelMobileActionButton({
  id,
  icon,
  tone,
  active = false,
  slotStyle,
  children,
  className = '',
  disabled,
  ...rest
}: CelMobileActionButtonProps) {
  const ariaLabel = (rest as { 'aria-label'?: string })['aria-label'];
  return (
    <button
      {...rest}
      type="button"
      data-mobile-slot={id}
      data-ui-interactive="true"
      aria-label={ariaLabel ?? String(children)}
      disabled={disabled}
      className={`cel-mobile-btn cel-mobile-btn--${tone} pointer-events-auto ${active ? 'is-active' : ''} ${disabled ? 'is-disabled' : ''} ${className}`}
      style={slotStyle}
    >
      <svg className="cel-mobile-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        <use href={`/assets/mobile/controls.svg#icon-${icon}`} />
      </svg>
      <span className="cel-mobile-label">{children}</span>
    </button>
  );
}

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  onAttachMinimap,
  onCycleMinimapZoom,
  onTriggerPower,
  onTogglePhoto,
  onScreenshot,
  onHideHud,
  onToggleCamera,
  onOpenMissions,
  onOpenSettings,
  onCancelMiniTask,
  onPause,
  onMobileMove,
  onMobileLook,
  onMobileAction,
  onSkipCutscene,
  onSkipDeathSequence,
  onToggleSpacePowerMode,
  onTriggerReality,
  onCycleCelestialForm,
  onToggleCreationMenu,
  onCastCreation,
  onReturnToCity,
  onRestorePlanets,
  waypointsOpen,
  onToggleWaypoints,
  onTeleportWaypoint,
  onWarpToTargetStar,
  onReturnToOrbit,
  hudLayoutEditorOpen,
  onOpenHudLayoutEditor,
  onCloseHudLayoutEditor,
  onUpdateMobileHudLayout,
  onResetMobileHudLayout,
  onSetQuality,
  onSetMobileControlsMode,
  onCompleteMobileWizard,
}) => {
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const ghostHpRef = useRef<number>(hud.hp);
  const [autoTouch, setAutoTouch] = useState(false);
  const [dpadState, setDpadState] = useState({ up: false, down: false, left: false, right: false });
  const [mobileSprintOn, setMobileSprintOn] = useState(false);
  const [realityMenuOpen, setRealityMenuOpen] = useState(false);
  const [mobileExtraPowersOpen, setMobileExtraPowersOpen] = useState(false);
  const smashExtraCloseTimerRef = useRef<number | null>(null);

  // Virtual joystick live knob visual state (offset from stick center in px)
  const [joyVisual, setJoyVisual] = useState<{
    active: boolean;
    dx: number;
    dy: number;
    floatCenterX?: number;
    floatCenterY?: number;
  }>({ active: false, dx: 0, dy: 0 });
  // Pointer-move writes go straight to the compositor. React state is only
  // used for press/release; refs keep the 10Hz HUD refresh in sync without
  // re-rendering the entire HUD at touch-screen sampling rate.
  const joyVisualRef = useRef(joyVisual);
  const joystickRootRef = useRef<HTMLDivElement | null>(null);
  const joystickKnobRef = useRef<HTMLDivElement | null>(null);
  const [joyBase, setJoyBase] = useState<{ x: number; y: number } | null>(null);
  const joyBaseRef = useRef<{ x: number; y: number } | null>(null);
  const joySessionRef = useRef<{
    pointerId: number;
    originX: number;
    originY: number;
    radius: number;
  } | null>(null);

  // Multi-touch drag-to-aim tracking for mobile LASER and SUPER buttons
  const laserAimRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const superAimRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const jumpPressActionRef = useRef<'jump' | 'swing'>('jump');
  const [smashMode, setSmashMode] = useState(0);
  const smashModeRef = useRef(0);
  const smashHoldStartRef = useRef(0);
  const smashHoldTimerRef = useRef<number | null>(null);
  const smashCycleTimerRef = useRef<number | null>(null);

  const clearSmashTimers = useCallback(() => {
    if (smashHoldTimerRef.current !== null) {
      window.clearTimeout(smashHoldTimerRef.current);
      smashHoldTimerRef.current = null;
    }
    if (smashCycleTimerRef.current !== null) {
      window.clearInterval(smashCycleTimerRef.current);
      smashCycleTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSmashTimers, [clearSmashTimers]);
  useEffect(() => {
    return () => {
      if (smashExtraCloseTimerRef.current !== null) {
        window.clearTimeout(smashExtraCloseTimerRef.current);
      }
    };
  }, []);

  // Brawl Stars HUD layout customizer draft state
  const [draftLayout, setDraftLayout] = useState<MobileHudLayout>(() =>
    sanitizeMobileHudLayout(hud.mobileHudLayout),
  );
  const [selectedSlot, setSelectedSlot] = useState<MobileButtonId>('movement');
  const dragSlotRef = useRef<{
    id: MobileButtonId;
    pointerId: number;
  } | null>(null);
  const wasEditorOpenRef = useRef(false);
  const latestLayoutRef = useRef(hud.mobileHudLayout);
  latestLayoutRef.current = hud.mobileHudLayout;

  useEffect(() => {
    if (hudLayoutEditorOpen && !wasEditorOpenRef.current) {
      setDraftLayout(sanitizeMobileHudLayout(latestLayoutRef.current));
    }
    wasEditorOpenRef.current = hudLayoutEditorOpen;
  }, [hudLayoutEditorOpen]);

  // Multi-touch look drag tracking
  const lookTouchRef = useRef<{ x: number; y: number; id: number } | null>(null);
  const dpadStateRef = useRef({ up: false, down: false, left: false, right: false });

  const setDpadDir = (dir: 'up' | 'down' | 'left' | 'right', active: boolean) => {
    const next = { ...dpadStateRef.current, [dir]: active };
    dpadStateRef.current = next;
    setDpadState(next);
    const mx = (next.right ? 1 : 0) - (next.left ? 1 : 0);
    const my = (next.down ? 1 : 0) - (next.up ? 1 : 0);
    onMobileMove(mx, my);
  };

  const attachMinimapCanvas = useCallback(
    (el: HTMLCanvasElement | null) => {
      minimapRef.current = el;
      onAttachMinimap(el);
    },
    [onAttachMinimap],
  );

  useEffect(() => {
    return () => onAttachMinimap(null);
  }, [onAttachMinimap]);

  useEffect(() => {
    const checkTouch = () => {
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const narrow = window.innerWidth < 860;
      setAutoTouch(coarse || narrow);
    };
    checkTouch();
    window.addEventListener('resize', checkTouch);
    return () => window.removeEventListener('resize', checkTouch);
  }, []);

  // Smooth trailing ghost HP bar calculation
  if (hud.hp > ghostHpRef.current) {
    ghostHpRef.current = hud.hp;
  } else {
    ghostHpRef.current += (hud.hp - ghostHpRef.current) * 0.25;
  }

  // GTA 6-style dynamic HUD wake timers (tracks gameplay triggers & schedules single expiry refresh)
  const HUD_WAKE_HOLD_MS = 3500;
  const [, setHudWakeTick] = useState(0);
  const wakeUntilRef = useRef<Record<HudWidgetId, number>>({
    vitals: 0,
    powers: 0,
    minimap: 0,
    mission: 0,
    heat: 0,
    spaceBar: 0,
    spaceLabels: 0,
    hints: 0,
    fps: 0,
  });
  const prevTrackRef = useRef<HudWakeTrackState | null>(null);

  const nowMs = Date.now();
  const wake = (id: HudWidgetId, holdMs: number = HUD_WAKE_HOLD_MS) => {
    wakeUntilRef.current[id] = Math.max(wakeUntilRef.current[id], nowMs + holdMs);
  };

  const currTrack: HudWakeTrackState = {
    hp: hud.hp,
    vehicleHp: hud.vehicleHp,
    isDriving: hud.isDriving,
    damageFlash: hud.damageFlash,
    speedMph: hud.speedMph,
    altitudeM: hud.altitudeM,
    spaceSpeedLabel: hud.spaceSpeedLabel,
    flightAccelTier: hud.flightAccelTier,
    playerX: hud.playerX,
    playerZ: hud.playerZ,
    notoriety: hud.notoriety,
    planetsDestroyed: hud.planetsDestroyed,
    darkCelActive: hud.darkCelActive,
    shadowCelActive: hud.shadowCelActive,
    combo: hud.combo,
    activeMissionId: hud.activeMissionId,
    missionsCompleted: hud.missionsCompleted,
    villainChapter: hud.villainArc.chapter,
    villainProgress: hud.villainArc.progress,
    chaosPoints: hud.chaosPoints,
    district: hud.district,
    interiorName: hud.interiorName,
    earthMode: hud.earthMode,
    inSpace: hud.inSpace,
    isFlying: hud.isFlying,
    isGliding: hud.isGliding,
    isWallRunning: hud.isWallRunning,
    isSwinging: hud.isSwinging,
    isHealing: hud.isHealing,
    spacePowerMode: hud.spacePowerMode,
    nearestPlanetName: hud.nearestPlanetName,
    nearestPlanetIntegrity: hud.nearestPlanetIntegrity,
    nearestPlanetSliced: hud.nearestPlanetSliced,
    landedPlanetId: hud.landedPlanetId,
    spaceHazardRate: hud.spaceHazardRate ?? 0,
    laserActive: hud.cooldowns.laserActive,
    superLaserActive: hud.superLaserActive,
    superLaserCharge: hud.superLaserCharge,
    chargePct: hud.chargePct,
    parryFlash: hud.parryFlash,
    telekinesisActive: hud.telekinesisActive,
    tendrilsCd: hud.cooldowns.tendrils,
    bioSlamCd: hud.cooldowns.bioSlam,
    devastatorCd: hud.cooldowns.devastator,
    superLaserCd: hud.cooldowns.superLaserCd,
    laserHeat: hud.cooldowns.laserHeat,
    hasActiveInput: Boolean(hud.hasActiveInput),
  };

  const prevT = prevTrackRef.current;
  if (!prevT) {
    // Brief initial orientation reveal on spawn, then smoothly auto-hides after 3.5s
    wake('vitals', 2600);
    wake('minimap', 2800);
    wake('spaceBar', 3200);
  } else {
    const triggered = evaluateHudWakeTriggers(prevT, currTrack);
    for (let i = 0; i < triggered.length; i++) {
      wake(triggered[i]);
    }
  }
  prevTrackRef.current = currTrack;

  let earliestPendingMs = Infinity;
  if (hud.autoHideHud) {
    for (const k of Object.keys(wakeUntilRef.current) as HudWidgetId[]) {
      const deadline = wakeUntilRef.current[k];
      if (!hud.hudAlwaysShow[k] && deadline > nowMs && deadline < earliestPendingMs) {
        earliestPendingMs = deadline;
      }
    }
  }

  useEffect(() => {
    if (!Number.isFinite(earliestPendingMs)) return;
    const delay = Math.max(40, earliestPendingMs - Date.now() + 35);
    const timer = window.setTimeout(() => setHudWakeTick((t) => t + 1), delay);
    return () => window.clearTimeout(timer);
  }, [earliestPendingMs]);

  // =========================================================================
  // DRAMATIC SLOW-MOTION "FALLEN" DEATH SEQUENCE OVERLAY (BORDERLESS)
  // =========================================================================
  if (hud.phase === 'dying') {
    const p = Math.max(0, Math.min(1, hud.deathProgress));
    const titleOpacity = Math.max(0, Math.min(1, (p - 0.14) / 0.35));
    const titleScale = 0.86 + Math.min(1, p * 1.1) * 0.18;
    return (
      <div
        data-fallen-splash="true"
        data-ui-interactive="true"
        onClick={onSkipDeathSequence}
        onTouchEnd={(e) => {
          e.preventDefault();
          onSkipDeathSequence();
        }}
        className="fixed inset-0 z-30 pointer-events-auto cursor-pointer flex flex-col items-center justify-center select-none"
        style={{
          background: `radial-gradient(circle at center, rgba(16,4,10,${0.18 + p * 0.35}) 0%, rgba(120,8,28,${0.48 + p * 0.36}) 100%)`,
        }}
      >
        <div
          className="w-full py-7 flex flex-col items-center justify-center"
          style={{
            opacity: titleOpacity,
            transform: `scale(${titleScale})`,
            transition: 'transform 120ms linear',
          }}
        >
          <h1
            className="font-display font-extrabold italic text-6xl sm:text-8xl text-[#ff244c] uppercase"
            style={{
              letterSpacing: `${0.16 + p * 0.14}em`,
              textShadow: '0 0 38px rgba(255,36,76,0.9), 0 6px 28px rgba(0,0,0,0.95)',
            }}
          >
            FALLEN
          </h1>
          <div className="mt-2 font-mono-hud text-xs sm:text-sm tracking-[0.26em] text-[#f5d0fe] uppercase hud-stroke">
            MISSION RESETTING AT CHECKPOINT
          </div>
          <div className="mt-4 font-mono-hud text-[10.5px] tracking-[0.2em] text-[#fde68a] uppercase hud-stroke">
            CLICK, TAP OR PRESS ANY KEY TO SKIP
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // LIVE 3D SHADOW CEL ABSORPTION / SINGULARITY FINALE CUTSCENE
  // =========================================================================
  if (hud.phase === 'cutscene' && hud.cutscene) {
    const progPct = Math.round(Math.max(0, Math.min(1, hud.cutscene.progress)) * 100);
    const isSingularity = hud.cutscene.variant === 'singularity_ending';
    const isBeingEnding = hud.cutscene.variant === 'being_ending';
    return (
      <div
        data-cutscene-overlay="true"
        data-cutscene-variant={hud.cutscene.variant ?? 'absorption'}
        className="fixed inset-0 z-30 pointer-events-none flex flex-col justify-between select-none"
      >
        {/* Top Letterbox Bar */}
        <div
          className={`w-full h-16 sm:h-20 bg-[#05020a]/95 border-b px-5 sm:px-8 flex items-center justify-between ${
            isBeingEnding ? 'border-[#fde68a]/55' : 'border-[#ff244c]/45'
          }`}
        >
          <div
            className={`font-mono-hud text-[10px] sm:text-xs tracking-[0.26em] uppercase ${
              isBeingEnding ? 'text-[#fde68a]' : 'text-[#ff8fa3]'
            }`}
          >
            {isBeingEnding
              ? 'THE EDGE OF THE UNIVERSE · FINAL ASCENSION'
              : isSingularity
                ? 'SINGULARITY EVENT HORIZON · FINALE'
                : 'ASCENSION SEQUENCE · LIVE 3D CINEMATIC'}
          </div>
          <button
            type="button"
            tabIndex={-1}
            data-skip-cutscene="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onSkipCutscene();
            }}
            className="pointer-events-auto cut-corner-sm bg-[#281022] hover:bg-[#ff244c] border border-[#ff5c7c]/70 px-4 py-1.5 font-mono-hud text-[11px] font-bold tracking-[0.16em] text-white uppercase cursor-pointer transition-colors"
          >
            SKIP CUTSCENE
          </button>
        </div>

        {/* Bottom Letterbox Bar with Narrative Subtitle & Progress */}
        <div className="w-full bg-[#05020a]/95 border-t border-[#ff244c]/45 px-6 sm:px-10 py-4 sm:py-5 flex flex-col items-center text-center">
          <div
            className="font-display font-extrabold italic text-2xl sm:text-4xl tracking-[0.14em] text-white uppercase"
            style={{ textShadow: '0 0 26px rgba(255,36,76,0.75)' }}
          >
            {hud.cutscene.title}
          </div>
          <div className="mt-1 font-mono-hud text-xs sm:text-sm tracking-[0.14em] text-[#f5d0fe] max-w-2xl">
            {hud.cutscene.subtitle}
          </div>
          <div className="mt-3 w-full max-w-md h-1.5 bg-white/10 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#a855f7] via-[#ff244c] to-[#fde68a] transition-all duration-100"
              style={{ width: `${progPct}%` }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (hud.photoMode) {
    return (
      <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-6">
        <div className="flex justify-between items-center">
          <div className="villain-panel cut-corner-sm px-4 py-2 font-display font-bold tracking-[0.18em] text-sm text-[#e9d5ff]">
            PHOTO STUDIO · DRAG TO ORBIT · SCROLL TO ZOOM
          </div>
          <button
            type="button"
            tabIndex={-1}
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onTogglePhoto();
            }}
            className="pointer-events-auto cut-corner-sm bg-[#ff244c] text-white font-display font-bold tracking-[0.14em] px-4 py-2 text-sm cursor-pointer"
          >
            EXIT PHOTO [{formatKeybindLabel(hud.keybinds.photoMode)}]
          </button>
        </div>
      </div>
    );
  }

  const showMobileControls =
    hud.mobileControlsMode === 'on' || (hud.mobileControlsMode === 'auto' && autoTouch);

  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const ghostPct = Math.max(hpPct, Math.min(100, (ghostHpRef.current / Math.max(1, hud.maxHp)) * 100));
  const criticalHp = hpPct < 28;
  const vehHpPct =
    hud.vehicleMaxHp > 0
      ? Math.max(0, Math.min(100, (hud.vehicleHp / hud.vehicleMaxHp) * 100))
      : 0;

  const useSpacePowerLabels = hud.inSpace && hud.spacePowerMode === 'space';
  const superLaserLocked = !hud.superLaserUnlocked;

  const powerSlots: Array<{
    id: 'laser' | 'superLaser' | 'tendrils' | 'bioSlam' | 'devastator' | 'flight' | 'parry' | 'telekinesis';
    key: string;
    label: string;
    active: boolean;
    cd: number;
    cdMax: number;
    heat?: number;
    overheated?: boolean;
    accent: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'laser',
      key: formatKeybindLabel(hud.keybinds.laserEyes),
      label: useSpacePowerLabels ? 'CARVE/SLICE' : 'LASER EYES',
      active: hud.cooldowns.laserActive,
      cd: 0,
      cdMax: 1,
      heat: hud.cooldowns.laserHeat,
      overheated: hud.cooldowns.laserOverheated,
      accent: '#ff244c',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M2 12C4.5 7.5 8.5 6 12 6C15.5 6 19.5 7.5 22 12C19.5 16.5 15.5 18 12 18C8.5 18 4.5 16.5 2 12Z" stroke="#ff5c7c" strokeWidth="1.8" fill="rgba(255,36,76,0.22)" />
          <circle cx="12" cy="12" r="3" fill="#ffffff" stroke="#ff244c" strokeWidth="1.6" />
          <path d="M12 2V4.5M12 19.5V22M3 4L6 7M21 4L18 7" stroke="#ff8fa3" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      id: 'superLaser',
      key: formatKeybindLabel(hud.keybinds.superLaser),
      label: superLaserLocked
        ? 'LOCKED'
        : useSpacePowerLabels
          ? 'SPLIT WORLD'
          : hud.superLaserActive
            ? 'HYPER-BEAM'
            : 'SUPER BEAM',
      active: hud.superLaserActive || hud.superLaserCharge > 0.05,
      cd: hud.cooldowns.superLaserCd,
      cdMax: hud.cooldowns.superLaserMaxCd,
      accent: superLaserLocked ? '#64748b' : '#38bdf8',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <circle cx="8" cy="12" r="4.5" fill="#e0f2fe" stroke="#38bdf8" strokeWidth="1.8" />
          <path d="M12 9.5H22M12 12H23M12 14.5H22" stroke="#7dd3fc" strokeWidth="2" strokeLinecap="round" />
          <path d="M8 4V6.5M8 17.5V20M3 7L5 9M3 17L5 15" stroke="#c084fc" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      id: 'tendrils',
      key: formatKeybindLabel(hud.keybinds.tendrils),
      label: useSpacePowerLabels ? 'BLACK HOLE' : 'WHIP',
      active: false,
      cd: hud.cooldowns.tendrils,
      cdMax: hud.cooldowns.tendrilsMax,
      accent: '#f43f5e',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M12 12C15 8 19 6 21 4M12 12C9 7 6 5 3 5M12 12C16 15 19 18 21 20M12 12C8 16 5 18 3 20" stroke="#fb7185" strokeWidth="2" strokeLinecap="round" />
          <circle cx="12" cy="12" r="3.2" fill="#f43f5e" />
        </svg>
      ),
    },
    {
      id: 'bioSlam',
      key: formatKeybindLabel(hud.keybinds.bioSlam),
      label: useSpacePowerLabels ? 'COSMIC NOVA' : 'SMASH',
      active: false,
      cd: hud.cooldowns.bioSlam,
      cdMax: hud.cooldowns.bioSlamMax,
      accent: '#a855f7',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <circle cx="12" cy="15" r="7" stroke="#c084fc" strokeWidth="1.8" strokeDasharray="3 2" />
          <path d="M12 3V14M8.5 10.5L12 14.5L15.5 10.5" stroke="#e9d5ff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      id: 'devastator',
      key: formatKeybindLabel(hud.keybinds.devastator),
      label: useSpacePowerLabels ? 'ROGUE MOON' : 'THORNS',
      active: false,
      cd: hud.cooldowns.devastator,
      cdMax: hud.cooldowns.devastatorMax,
      accent: '#e11d48',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M12 2L14.8 14H9.2L12 2Z" fill="#ff244c" />
          <path d="M5 7L10 16H6L5 7Z" fill="#c084fc" />
          <path d="M19 7L18 16H14L19 7Z" fill="#c084fc" />
          <rect x="4" y="18" width="16" height="2.5" rx="1" fill="#f43f5e" />
        </svg>
      ),
    },
    {
      id: 'flight',
      key: formatKeybindLabel(hud.keybinds.flight),
      label: hud.inSpace ? 'COSMIC FLY' : hud.isFlying ? 'FLYING' : 'FLIGHT',
      active: hud.isFlying,
      cd: 0,
      cdMax: 1,
      accent: '#38bdf8',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M12 3L16 14L12 11.8L8 14L12 3Z" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1.3" />
          <path d="M6 18L12 15L18 18" stroke="#7dd3fc" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      id: 'parry',
      key: formatKeybindLabel(hud.keybinds.parry),
      label: hud.isHealing ? 'HEALING' : useSpacePowerLabels ? 'GRAV LOCK' : 'PARRY/HEAL',
      active: hud.parryFlash > 0.1 || hud.isHealing,
      cd: 0,
      cdMax: 1,
      accent: hud.isHealing ? '#34d399' : '#22d3ee',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path
            d="M12 3L19 6.5V12.5C19 16.8 15.8 20 12 21.5C8.2 20 5 16.8 5 12.5V6.5L12 3Z"
            stroke={hud.isHealing ? '#34d399' : '#38bdf8'}
            strokeWidth="1.9"
            fill={hud.isHealing ? 'rgba(52,211,153,0.28)' : 'rgba(56,189,248,0.18)'}
          />
        </svg>
      ),
    },
    ...(hud.darkCelActive || hud.shadowCelActive || hud.telekinesisActive
      ? [
          {
            id: 'telekinesis' as const,
            key: formatKeybindLabel(hud.keybinds.telekinesis),
            label: hud.telekinesisActive ? 'HURL' : 'TELEKINESIS',
            active: hud.telekinesisActive,
            cd: 0,
            cdMax: 1,
            accent: '#f43f5e',
            icon: (
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
                <circle cx="12" cy="12" r="7.5" stroke="#f43f5e" strokeWidth="1.8" strokeDasharray="3 2" />
                <circle cx="12" cy="12" r="3" fill="#e879f9" />
                <path d="M12 2V5M12 19V22M2 12H5M19 12H22" stroke="#fda4af" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            ),
          },
        ]
      : []),
  ];

  // Touch Right-Half Camera Drag Look Handlers
  const handleLookStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (lookTouchRef.current) return;
    const t = e.changedTouches[0];
    if (!t) return;
    lookTouchRef.current = { x: t.clientX, y: t.clientY, id: t.identifier };
  };

  const handleLookMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const ref = lookTouchRef.current;
    if (!ref) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier !== ref.id) continue;
      const dx = t.clientX - ref.x;
      const dy = t.clientY - ref.y;
      ref.x = t.clientX;
      ref.y = t.clientY;
      onMobileLook(dx * 1.45, dy * 1.2);
      break;
    }
  };

  const handleLookEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const ref = lookTouchRef.current;
    if (!ref) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === ref.id) {
        lookTouchRef.current = null;
        break;
      }
    }
  };

  const jumpLbl = formatKeybindLabel(hud.keybinds.jump);
  const laserLbl = formatKeybindLabel(hud.keybinds.laserEyes);
  const superLbl = formatKeybindLabel(hud.keybinds.superLaser);
  const hijackLbl = formatKeybindLabel(hud.keybinds.hijack);
  const parryLbl = formatKeybindLabel(hud.keybinds.parry);
  const tkLbl = formatKeybindLabel(hud.keybinds.telekinesis);
  // Reality is the Being-of-the-End reward AND an ascended-form authority.
  const realityUnlocked = hud.totalCreationUnlocked;
  const realityLocked = hud.celestialForm === 'base' || !realityUnlocked;

  // Mobile HUD panel scale — mirrors the layout editor's ALL SCALE slider so the
  // top-left info cards grow and shrink together with the controls.
  const mobileLayoutScale = (() => {
    const raw = sanitizeMobileHudLayout(hud.mobileHudLayout).globalScale;
    return Math.max(0.9, Math.min(1.2, raw));
  })();
  // If the movement stick has been dragged into the top-left quadrant, collapse
  // the mobile vitals card so the two never fight for the same space.
  const mobileTopLeftCrowded = (() => {
    if (!showMobileControls) return false;
    const mv = sanitizeMobileHudLayout(hud.mobileHudLayout).slots.movement;
    return mv.xPct < 52 && mv.yPct < 48;
  })();
  const mobilePortrait =
    showMobileControls &&
    typeof window !== 'undefined' &&
    window.innerHeight > window.innerWidth;

  /** Cel vitality + vehicle armor card, shared by the desktop and mobile HUD. */
  /** One-tap form switch. Base Cel is always one press away. */
  const renderFormChip = (variant: 'desktop' | 'mobile') => {
    const locked = !hud.celestialUnlocked && hud.celestialForm !== 'celestial';
    return (
      <button
        type="button"
        tabIndex={-1}
        data-form-cycle="true"
        data-form-current={hud.celestialForm}
        data-ui-interactive="true"
        onClick={(e) => {
          e.currentTarget.blur();
          onCycleCelestialForm();
        }}
        className={`pointer-events-auto cut-corner-sm border px-2.5 py-1 text-left transition-colors cursor-pointer ${FORM_CHIP_STYLES[hud.celestialForm]} ${
          variant === 'mobile' ? 'w-[154px]' : 'w-full'
        }`}
        title={`Cycle form [${hud.keybinds.formCycle}]`}
      >
        <span className="block font-mono-hud text-[8px] tracking-[0.2em] uppercase opacity-70">
          CELESTIAL FORM
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="font-display font-extrabold italic text-[11px] tracking-[0.1em] uppercase truncate">
            {FORM_LABELS[hud.celestialForm]}
          </span>
          <span className="font-mono-hud text-[8px] font-bold tracking-[0.12em] uppercase opacity-80 shrink-0">
            [{formatKeybindLabel(hud.keybinds.formCycle)}]
          </span>
        </span>
        {hud.celestialForm === 'base' && (
          <span className="block font-mono-hud text-[7.5px] tracking-[0.1em] uppercase text-[#a79bb8] mt-0.5">
            NORMAL CEL · {locked ? 'ASCEND TO UNLOCK' : 'POWERS OFF'}
          </span>
        )}
      </button>
    );
  };

  /** Reality + Total Creation live under the bottom-left Celestial Form now. */
  const renderRealityDock = () => {
    if (!hud.inSpace && !hud.cosmicAscended) return null;
    return (
      <div data-reality-panel="true" data-reality-dock="true" className="flex w-full flex-col gap-1">
        <button
          type="button"
          tabIndex={-1}
          data-reality-dock-toggle="true"
          data-ui-interactive="true"
          onClick={(e) => {
            e.currentTarget.blur();
            setRealityMenuOpen((open) => !open);
          }}
          className={`pointer-events-auto cut-corner-sm border px-2.5 py-1 flex items-center justify-between transition-colors cursor-pointer ${
            realityLocked
              ? 'bg-[#0d0812] border-white/15 text-white/45'
              : 'bg-[#160b24] border-[#fde68a]/45 text-[#fef3c7] hover:border-[#fde68a]'
          }`}
        >
          <span className="font-mono-hud text-[8px] font-bold tracking-[0.18em] uppercase">
            REALITY / CREATION
          </span>
          <span className="font-mono-hud text-[9px] font-bold">{realityMenuOpen ? '▲' : '▼'}</span>
        </button>
        {realityMenuOpen && (
          <div className="flex flex-col gap-1">
            <button
              type="button"
              tabIndex={-1}
              data-reality-button="true"
              data-reality-locked={realityLocked ? 'true' : 'false'}
              data-ui-interactive="true"
              onClick={(e) => {
                e.currentTarget.blur();
                onTriggerReality();
              }}
              className={`pointer-events-auto cut-corner-sm px-2.5 py-1 border text-left transition-colors cursor-pointer ${
                realityLocked
                  ? 'bg-[#0d0812] border-white/15 text-white/35'
                  : hud.realityCooldown <= 0.05
                    ? 'bg-[#f8fafc] hover:bg-white border-white text-[#05020a] shadow-[0_0_22px_rgba(255,255,255,0.5)]'
                    : 'bg-[#120a1e] border-white/30 text-white/55'
              }`}
            >
              <span className="block font-display font-extrabold italic text-[12px] tracking-[0.14em] uppercase">
                REALITY
              </span>
              <span className="block font-mono-hud text-[7.5px] font-bold tracking-[0.14em] uppercase">
                {realityLocked
                  ? !realityUnlocked
                    ? 'DEFEAT THE BEING OF THE END'
                    : `[${formatKeybindLabel(hud.keybinds.formCycle)}] ASCEND TO UNLOCK`
                  : hud.realityCooldown <= 0.05
                    ? `[${formatKeybindLabel(hud.keybinds.reality)}] UNMAKE EVERYTHING`
                    : `RECHARGING ${hud.realityCooldown.toFixed(1)}S`}
              </span>
              <span className="mt-1 block h-1 w-full bg-black/25 overflow-hidden">
                <span
                  className="block h-full bg-[#ff244c] transition-all duration-100"
                  style={{
                    width: `${
                      hud.realityCooldown <= 0.05
                        ? 100
                        : Math.max(0, 100 - (hud.realityCooldown / Math.max(0.01, hud.realityMaxCooldown)) * 100)
                    }%`,
                  }}
                />
              </span>
            </button>
            {hud.totalCreationUnlocked && (
              <button
                type="button"
                tabIndex={-1}
                data-total-creation-button="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleCreationMenu();
                }}
                className="pointer-events-auto cut-corner-sm px-2.5 py-1 border border-[#fde68a]/70 bg-[#1a1030] hover:bg-[#2a1a4d] text-[#fef3c7] cursor-pointer text-left"
              >
                <span className="block font-display font-extrabold italic text-[12px] tracking-[0.14em] uppercase">
                  TOTAL CREATION
                </span>
                <span className="block font-mono-hud text-[7.5px] font-bold tracking-[0.14em] uppercase">
                  [{formatKeybindLabel(hud.keybinds.creation)}] OPEN
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderCelVitals = (variant: 'desktop' | 'mobile') => {
    const compact = variant === 'mobile' && mobileTopLeftCrowded;
    return (
      <>
        {/* Prototype 2 Temporary Vehicle Armor Bar */}
        {hud.isDriving && hud.vehicleMaxHp > 0 && (
          <div
            data-vehicle-armor="true"
            className={`bg-[#0a1624]/92 border border-[#38bdf8]/65 cut-corner-sm px-3 ${compact ? 'py-1.5' : 'py-2'}`}
          >
            <div className="flex items-baseline justify-between mb-1">
              <span className="font-mono-hud text-[9px] sm:text-[10px] tracking-[0.14em] text-[#7dd3fc] uppercase truncate">
                {hud.vehicleLabel} ARMOR
              </span>
              <span className="font-mono-hud text-[11px] font-bold text-white shrink-0">
                {hud.vehicleHp}/{hud.vehicleMaxHp}
              </span>
            </div>
            <div className="h-2 w-full bg-black/80 overflow-hidden">
              <div
                className={`h-full transition-all duration-100 ${
                  vehHpPct < 28 ? 'bg-[#ff244c]' : vehHpPct < 55 ? 'bg-[#f59e0b]' : 'bg-[#38bdf8]'
                }`}
                style={{ width: `${vehHpPct}%` }}
              />
            </div>
            {hud.isPilotingHeli && !compact && (
              <div className="mt-1.5 flex items-center justify-between font-mono-hud text-[9px] tracking-wider uppercase">
                <span className="text-[#cbd5e1]">LMB ROCKETS</span>
                <span className={hud.heliBigMissileCd > 0.05 ? 'text-[#f59e0b]' : 'text-[#38bdf8] font-bold'}>
                  {hud.heliBigMissileCd > 0.05
                    ? `BIG MISSILE ${hud.heliBigMissileCd.toFixed(1)}s`
                    : 'RMB BIG MISSILE READY'}
                </span>
              </div>
            )}
          </div>
        )}

        <div
          className={`villain-panel cut-corner px-3 xl:px-4 ${compact ? 'py-1.5' : 'py-2 xl:py-3'}`}
          data-hud-speed={hud.speedMph}
          data-hud-flying={hud.isFlying ? 'true' : 'false'}
        >
          <div
            className={
              variant === 'mobile'
                ? 'flex flex-col items-start gap-0.5 mb-1'
                : 'flex items-baseline justify-between mb-1'
            }
          >
            <span className="font-mono-hud text-[9px] sm:text-[10px] tracking-[0.18em] text-[#ff8fa3] uppercase">
              VITALITY
            </span>
            <span className="font-mono-hud text-xs xl:text-sm font-bold text-white whitespace-nowrap">
              {hud.hp} <span className="text-[#9488ab] text-[10px] xl:text-xs">/ {hud.maxHp}</span>
            </span>
          </div>
          <div className={`relative w-full bg-black/75 overflow-hidden ${compact ? 'h-1.5 mb-1' : 'h-2 xl:h-2.5 mb-2'}`}>
            <div
              className="absolute inset-y-0 left-0 bg-[#fb7185]/55 transition-all duration-300"
              style={{ width: `${ghostPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-[#ff244c] transition-all duration-100"
              style={{ width: `${hpPct}%` }}
            />
          </div>

          {/* Speedometer & Altitude / Cosmic Velocity (Bio-Surge removed) */}
          <div className="flex items-baseline justify-between pt-1.5 border-t border-white/10">
            {hud.inSpace ? (
              <>
                <div>
                  <span className="font-display font-extrabold text-base xl:text-xl leading-none text-[#7dd3fc] font-mono-hud">
                    {hud.spaceSpeedLabel || `${hud.speedMph} MPH`}
                  </span>
                </div>
                {!compact && (
                  <div className="text-right">
                    <span className="font-mono-hud text-[9px] xl:text-[10px] tracking-wider text-[#c4b5fd] uppercase">
                      ORBITAL
                    </span>
                  </div>
                )}
              </>
            ) : (
              <>
                <div>
                  <span className="font-display font-extrabold text-lg xl:text-2xl leading-none text-white font-mono-hud">
                    {hud.speedMph}
                  </span>
                  <span className="ml-1 font-mono-hud text-[9px] xl:text-[10px] tracking-wider text-[#9d91b5]">
                    MPH
                  </span>
                </div>
                {!compact && (
                  <div className="text-right">
                    <span className="font-display font-bold text-base xl:text-xl leading-none text-[#c4b5fd] font-mono-hud">
                      {hud.altitudeM}
                    </span>
                    <span className="ml-1 font-mono-hud text-[9px] xl:text-[10px] tracking-wider text-[#9d91b5]">
                      ALT M
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </>
    );
  };

  const hpPctNum = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const activeHeldOrMoving = Boolean(hud.hasActiveInput) || hud.speedMph > 1;
  const showVitalsHud = isHudWidgetVisible({
    widget: 'vitals',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: wakeUntilRef.current.vitals,
    persistentActive:
      hpPctNum < 45 ||
      hud.isHealing ||
      hud.spaceChoking ||
      Boolean(hud.boss) ||
      activeHeldOrMoving ||
      hud.chargePct > 0.03,
  });
  const showPowersHud = isHudWidgetVisible({
    widget: 'powers',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: wakeUntilRef.current.powers,
    persistentActive:
      hud.cooldowns.laserActive ||
      hud.superLaserActive ||
      hud.superLaserCharge > 0.03 ||
      hud.chargePct > 0.04 ||
      hud.telekinesisActive ||
      hud.isHealing,
  });
  const showMinimapHud = isHudWidgetVisible({
    widget: 'minimap',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: wakeUntilRef.current.minimap,
    persistentActive:
      hud.notoriety > 0 ||
      Boolean(hud.miniTask) ||
      Boolean(hud.interiorName) ||
      hud.earthMode === 'procedural_earth' ||
      (!hud.inSpace && activeHeldOrMoving),
  });
  const showMissionHud = isHudWidgetVisible({
    widget: 'mission',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: wakeUntilRef.current.mission,
    persistentActive: Boolean(hud.miniTask),
  });
  const showHeatHud = isHudWidgetVisible({
    widget: 'heat',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: wakeUntilRef.current.heat,
    persistentActive: hud.notoriety > 0 || hud.combo > 1,
  });
  const showFpsBadge = isHudWidgetVisible({
    widget: 'fps',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: 0,
    persistentActive: false,
  });
  const showSpaceBarHud = isHudWidgetVisible({
    widget: 'spaceBar',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: wakeUntilRef.current.spaceBar,
    persistentActive:
      waypointsOpen ||
      hud.spaceReentryCooldown > 0.1 ||
      hud.spaceChoking ||
      (hud.inSpace && activeHeldOrMoving),
  });
  const showAllSpaceLabels = isHudWidgetVisible({
    widget: 'spaceLabels',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: 0,
    persistentActive: false,
  });
  const showHintsHud = isHudWidgetVisible({
    widget: 'hints',
    autoHideHud: hud.autoHideHud,
    alwaysShow: hud.hudAlwaysShow,
    nowMs,
    wokeUntilMs: 0,
    persistentActive: false,
  });
  const showTopLeftStatusCard = showHeatHud || showFpsBadge;

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none">
      {hud.insideGasRing && (
        <div
          data-gas-ring-sky="true"
          className="fixed inset-0 z-0 pointer-events-none overflow-hidden mix-blend-screen"
          style={{ opacity: 0.18 + hud.insideGasRing.intensity * 0.38 }}
        >
          <div className="absolute left-1/2 top-[18%] h-[46vh] w-[155vw] -translate-x-1/2 -rotate-[13deg] rounded-[50%] border-[22px] border-[#eadfc5]/48 shadow-[0_0_48px_rgba(255,238,196,0.25)]" />
          <div className="absolute left-1/2 top-[22%] h-[55vh] w-[175vw] -translate-x-1/2 -rotate-[13deg] rounded-[50%] border-[7px] border-[#bfae8e]/55" />
          <div className="absolute left-1/2 top-[26%] h-[61vh] w-[188vw] -translate-x-1/2 -rotate-[13deg] rounded-[50%] border-[2px] border-[#f8efcf]/28" />
          <div className="absolute left-1/2 top-[13%] h-[38vh] w-[132vw] -translate-x-1/2 -rotate-[13deg] rounded-[50%] border-[30px] border-[#b8a383]/20 blur-[2px]" />
        </div>
      )}
      {hud.sunGlare?.visible && (
        <div
          data-sun-glare="true"
          className="fixed inset-0 z-0 pointer-events-none overflow-hidden mix-blend-screen"
          style={{ opacity: Math.min(1, hud.sunGlare.intensity) }}
        >
          <div
            className="cel-sun-flare absolute -translate-x-1/2 -translate-y-1/2"
            style={{
              left: `${hud.sunGlare.x * 100}%`,
              top: `${hud.sunGlare.y * 100}%`,
              width: 'min(42vw, 560px)',
              height: 'min(42vw, 560px)',
            }}
          />
          <div
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#fff6d6]/55 bg-[radial-gradient(circle,rgba(255,250,225,0.24),rgba(255,214,117,0.09)_55%,transparent_72%)]"
            style={{
              left: `${hud.sunGlare.x * 100}%`,
              top: `${hud.sunGlare.y * 100}%`,
              width: '72px',
              height: '72px',
              boxShadow: '0 0 42px rgba(255,238,184,0.5)',
            }}
          />
          {[0.22, 0.42, 0.66, 0.86].map((t, i) => {
            const cx = hud.sunGlare!.x + (0.5 - hud.sunGlare!.x) * t;
            const cy = hud.sunGlare!.y + (0.5 - hud.sunGlare!.y) * t;
            const size = [12, 5, 18, 7][i];
            return (
              <div
                key={t}
                className="absolute rounded-full border border-[#ffe9a8]/45 bg-[#fff3c4]/14"
                style={{
                  left: `${cx * 100}%`,
                  top: `${cy * 100}%`,
                  width: `${size}px`,
                  height: `${size}px`,
                  transform: 'translate(-50%, -50%)',
                  boxShadow: '0 0 18px rgba(255,226,150,0.3)',
                }}
              />
            );
          })}
        </div>
      )}
      {/* The old white reality-crack overlay is intentionally gone: the tear
          shader feed is forced to 0 and no DOM sheet is drawn here. */}
      {hud.edgeArenaActive && (
        <div
          data-edge-arena="true"
          className="fixed top-1.5 left-1/2 z-30 -translate-x-1/2 pointer-events-none flex flex-col items-center"
        >
          <div className="bg-[#05020a]/92 border border-[#fde68a]/60 px-4 sm:px-7 py-1.5 cut-corner-sm shadow-[0_0_38px_rgba(253,230,138,0.28)]">
            <div className="font-display font-extrabold italic text-sm sm:text-lg tracking-[0.28em] text-[#fef3c7] uppercase text-center">
              {hud.edgeArenaName}
            </div>
            <div className="font-mono-hud text-[7.5px] sm:text-[9px] tracking-[0.3em] text-[#fbbf24]/90 uppercase text-center">
              THE BEING OF THE END · FINAL HORIZON
            </div>
          </div>
        </div>
      )}
      {hud.whiteHoleActive && !hud.edgeArenaActive && (
        <div
          data-white-hole-prompt="true"
          className="fixed top-1.5 left-1/2 z-30 -translate-x-1/2 pointer-events-none flex flex-col items-center gap-1"
        >
          <div className="bg-[#f8fafc]/95 border-2 border-white px-4 py-1.5 cut-corner-sm shadow-[0_0_42px_rgba(255,255,255,0.75)] animate-pulse">
            <div className="font-display font-extrabold italic text-sm sm:text-base tracking-[0.24em] text-[#05020a] uppercase text-center">
              VIOLENT WHITE HOLE
            </div>
            <div className="font-mono-hud text-[8px] sm:text-[10px] font-bold tracking-[0.18em] text-[#7c2d12] uppercase text-center">
              DO NOT ENTER · WARP [{formatKeybindLabel(hud.keybinds.warp)}] TO BE LAUNCHED BEYOND CREATION
            </div>
          </div>
        </div>
      )}
      {(hud.transitionVeil ?? 0) > 0.01 && (
        <div
          data-space-transition="true"
          className="cel-transition-veil fixed inset-0 z-30 pointer-events-none"
          style={{ opacity: Math.min(1, (hud.transitionVeil ?? 0) * 1.35) }}
        >
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_55%,rgba(255,255,255,0.18)_0%,rgba(125,211,252,0.22)_28%,rgba(8,15,32,0.78)_66%,rgba(3,5,12,0.98)_100%)]" />
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="font-display font-extrabold italic text-xl sm:text-3xl tracking-[0.22em] text-white/92 hud-stroke uppercase text-center px-6">
              {hud.transitionLabel || 'ATMOSPHERIC TRANSIT'}
            </div>
          </div>
        </div>
      )}
      {/* Reality/Creation moved into the bottom-left Celestial Form dock. */}
      {hud.creationMenuOpen && (
        <div
          data-creation-wheel="true"
          className="fixed inset-0 z-40 pointer-events-auto bg-[#04020a]/68 backdrop-blur-[2px] flex items-center justify-center px-4"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close Total Creation"
            className="absolute inset-0 cursor-default"
            onClick={() => onToggleCreationMenu()}
          />
          <div className="relative w-[min(720px,calc(100vw-2rem))] bg-[#07040f]/96 border border-[#fde68a]/55 cut-corner p-4 sm:p-6 shadow-[0_26px_90px_rgba(253,230,138,0.22)]">
            <div className="flex items-baseline justify-between border-b border-white/10 pb-2 mb-4">
              <div>
                <div className="font-display font-extrabold italic text-xl sm:text-3xl tracking-[0.18em] text-[#fef3c7] uppercase">
                  TOTAL CREATION
                </div>
                <div className="font-mono-hud text-[8px] sm:text-[10px] tracking-[0.24em] text-[#e9d5ff]/80 uppercase">
                  THE CELESTIAL CEL · SOVEREIGN OF EVERY UNIVERSE
                </div>
              </div>
              <div className="font-mono-hud text-[8px] sm:text-[10px] text-white/55 uppercase">
                PRESS 1–4 · [{formatKeybindLabel(hud.keybinds.creation)}] TO CLOSE
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {CREATION_ORDER.map((kind, index) => {
                const selected = hud.creationSelection === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    tabIndex={-1}
                    data-creation-kind={kind}
                    data-selected={selected ? 'true' : 'false'}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onCastCreation(kind);
                    }}
                    className={`cut-corner-sm border p-3 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#fef3c7] border-white text-[#05020a]'
                        : 'bg-[#100a1c] hover:bg-[#1c1230] border-[#fde68a]/35 text-[#f5e9c8]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display font-extrabold italic text-sm sm:text-base tracking-[0.12em] uppercase">
                        {creationKindLabel(kind)}
                      </span>
                      <span className="font-mono-hud text-[9px] font-bold opacity-70">[{index + 1}]</span>
                    </div>
                    <div className={`mt-1 font-mono-hud text-[8px] sm:text-[9px] leading-relaxed uppercase ${selected ? 'text-[#3b1d0a]' : 'text-white/60'}`}>
                      {creationKindHint(kind)}
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex items-center justify-between font-mono-hud text-[8px] sm:text-[9px] tracking-[0.16em] uppercase">
              <span className="text-[#fde68a]/80">SELECTED · {creationKindShortLabel(hud.creationSelection)}</span>
              <span className="text-white/45">
                {hud.creationCooldown > 0.05 ? `RECHARGING ${hud.creationCooldown.toFixed(1)}S` : 'CREATION READY'}
              </span>
            </div>
          </div>
        </div>
      )}
      {(hud.damageFlash > 0.02 || criticalHp) && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            boxShadow: `inset 0 0 ${criticalHp ? 110 : 75}px rgba(255, 24, 68, ${Math.max(
              hud.damageFlash * 0.65,
              criticalHp ? 0.36 : 0,
            )})`,
          }}
        />
      )}
      {hud.parryFlash > 0.02 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            boxShadow: `inset 0 0 85px rgba(56, 189, 248, ${hud.parryFlash * 0.55})`,
          }}
        />
      )}
      {hud.isHealing && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            boxShadow: 'inset 0 0 92px rgba(52, 211, 153, 0.38)',
          }}
        />
      )}
      {hud.spaceChoking && (
        <div
          className="fixed inset-0 pointer-events-none animate-pulse"
          style={{
            boxShadow: 'inset 0 0 115px rgba(255, 36, 76, 0.42)',
          }}
        />
      )}

      {/* Full-Screen Android Touch Look Surface (behind HUD buttons so D-pad + look work simultaneously!) */}
      {showMobileControls && (
        <div
          data-mobile-look-zone="true"
          onTouchStart={handleLookStart}
          onTouchMove={handleLookMove}
          onTouchEnd={handleLookEnd}
          onTouchCancel={handleLookEnd}
          className="fixed inset-0 pointer-events-auto"
          style={{ touchAction: 'none' }}
        />
      )}

      {/* ===================================================================
          TOP-LEFT CLUSTER: Heat Stars, Status Badges & Conquest Goal (NO Score!)
          =================================================================== */}
      <div className="fixed z-20 top-2.5 left-3 sm:top-3 lg:top-4 sm:left-4 flex flex-col gap-1 sm:gap-1.5 lg:gap-2 max-w-[164px] sm:max-w-[196px] lg:max-w-[266px]">
        <div
          data-hud-widget="heat"
          data-hud-hidden={showTopLeftStatusCard ? 'false' : 'true'}
          className={`villain-panel cut-corner px-2.5 sm:px-3 lg:px-3.5 py-1.5 lg:py-2 transition-opacity duration-500 ${
            showTopLeftStatusCard ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Status Row: Form / Difficulty / Combo */}
          {showHeatHud && (hud.darkCelActive || hud.shadowCelActive || hud.difficulty === 'insane' || hud.combo > 1 || hud.inSpace) && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5 pb-1.5 border-b border-white/10">
              <div className="flex items-center gap-1.5">
                {hud.celestialForm === 'shadow' && (
                  <span
                    data-shadow-cel-badge="true"
                    className="bg-gradient-to-r from-[#1e1b4b] via-[#6d28d9] to-[#0f172a] border border-[#c4b5fd]/70 px-1.5 py-0.5 font-mono-hud text-[9px] font-bold tracking-[0.14em] text-[#ede9fe] uppercase shadow-[0_0_12px_rgba(139,92,246,0.5)]"
                  >
                    SHADOW CEL
                  </span>
                )}
                {hud.darkCelActive && (
                  <span
                    data-dark-cel-badge="true"
                    className="bg-gradient-to-r from-[#050505] via-[#3f0713] to-[#7f1d1d] border border-[#7f1d1d] px-1.5 py-0.5 font-mono-hud text-[9px] font-bold tracking-[0.14em] text-[#ffb3c1] uppercase shadow-[0_0_14px_rgba(127,29,29,0.65)]"
                  >
                    DARK CEL
                  </span>
                )}
                {hud.difficulty === 'insane' && (
                  <span className="bg-[#ff244c] px-1.5 py-0.5 font-mono-hud text-[8.5px] font-bold tracking-wider text-white uppercase">
                    INSANE
                  </span>
                )}
                {hud.inSpace && !hud.darkCelActive && !hud.shadowCelActive && (
                  <span className="bg-[#0284c7] px-1.5 py-0.5 font-mono-hud text-[8.5px] font-bold tracking-wider text-white uppercase">
                    COSMOS
                  </span>
                )}
              </div>
              {hud.combo > 1 && (
                <div className="font-display font-extrabold italic text-base leading-none text-[#ff3b5c]">
                  {hud.combo}x COMBO
                </div>
              )}
            </div>
          )}

          {/* Live FPS (Shown when Auto-Hide OFF or FPS Counter Pinned) */}
          {showFpsBadge && (
            <div className={`flex items-center justify-between gap-2 ${showHeatHud ? 'mb-1 pb-1 border-b border-white/10' : ''}`}>
              <span className="font-mono-hud text-[8.5px] tracking-[0.16em] text-[#9d91b5] uppercase">
                PERF
              </span>
              <span
                data-fps-badge="true"
                className={`font-mono-hud text-[9.5px] font-bold tracking-wider ${
                  hud.fps >= 50
                    ? 'text-[#34d399]'
                    : hud.fps >= 30
                      ? 'text-[#fbbf24]'
                      : 'text-[#ff5c7c]'
                }`}
              >
                {hud.fps} FPS
              </span>
            </div>
          )}

          {showHeatHud && (hud.inSpace ? (
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-hud text-[9px] sm:text-[10px] tracking-[0.16em] text-[#7dd3fc] uppercase">
                WORLDS BROKEN
              </span>
              <span className="font-display font-extrabold text-lg leading-none text-white font-mono-hud">
                {hud.planetsDestroyed}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-hud text-[9px] sm:text-[10px] tracking-[0.18em] text-[#b8a9d1] uppercase">
                HEAT
              </span>
              <div className="flex items-center gap-0.5 sm:gap-1" aria-label={`Notoriety ${hud.notoriety} of 5`}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <svg key={star} viewBox="0 0 20 20" className="w-3.5 h-3.5 sm:w-4 sm:h-4">
                    <polygon
                      points="10,1.5 12.6,7 18.6,7.6 14,11.6 15.4,17.5 10,14.3 4.6,17.5 6,11.6 1.4,7.6 7.4,7"
                      fill={star <= hud.notoriety ? '#ff2b57' : 'rgba(255,255,255,0.12)'}
                      stroke={star <= hud.notoriety ? '#ff8fa3' : 'rgba(255,255,255,0.22)'}
                      strokeWidth="1"
                    />
                  </svg>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Active Conquest Objective Strip (Shown in City) */}
        {!hud.inSpace && (
          <button
            type="button"
            tabIndex={-1}
            data-hud-widget="mission"
            data-hud-hidden={showMissionHud ? 'false' : 'true'}
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenMissions();
            }}
            className={`cel-btn villain-panel-crimson cut-corner-sm px-3 py-1.5 sm:px-3.5 sm:py-2 text-left hover:border-[#ff5c7c] cursor-pointer transition-opacity duration-500 ${
              showMissionHud ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-hud text-[9px] sm:text-[10px] tracking-[0.16em] text-[#ff8fa3] uppercase">
                CONQUEST {hud.missionsCompleted}/{hud.totalMissions}
              </span>
              <span className="font-mono-hud text-[9px] sm:text-[10px] text-[#e9d5ff]" title="Cel Chaos (CC)">
                {hud.chaosPoints.toLocaleString()} CC
              </span>
            </div>
            <div className="font-display font-bold text-sm sm:text-base tracking-[0.06em] text-white leading-tight mt-0.5 truncate">
              {hud.activeMissionTitle}
            </div>
          </button>
        )}

        {/* Active Side Quest / Scenario Live Tracker */}
        {hud.miniTask && !hud.inSpace && (
          <div className="pointer-events-auto bg-[#0c1829]/92 border border-[#22d3ee]/70 cut-corner-sm px-3 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-hud text-[9px] sm:text-[10px] tracking-[0.14em] text-[#67e8f9] uppercase">
                SIDE QUEST · {hud.miniTask.scoreMetric}
              </span>
              <span className="font-mono-hud text-xs font-bold text-[#fde68a]">
                {hud.miniTask.timeRemaining.toFixed(1)}s
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-0.5">
              <div className="font-display font-bold text-xs sm:text-sm tracking-[0.06em] text-white truncate">
                {hud.miniTask.title}
              </div>
              <button
                type="button"
                tabIndex={-1}
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onCancelMiniTask();
                }}
                className="font-mono-hud text-[9px] font-bold text-[#fda4af] hover:text-white uppercase cursor-pointer"
              >
                ABORT
              </button>
            </div>
          </div>
        )}

        {/* Dark Cel 45-Chapter Villain Arc Compact Tracker */}
        {hud.villainArc.active && (
          <button
            type="button"
            tabIndex={-1}
            data-villain-arc-hud="true"
            data-hud-widget="mission"
            data-hud-hidden={showMissionHud ? 'false' : 'true'}
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenMissions();
            }}
            className={`bg-[#1b081c]/92 border border-[#c084fc]/65 cut-corner-sm px-3 py-1.5 text-left hover:border-[#ff5c7c] transition-opacity duration-500 cursor-pointer ${
              showMissionHud ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-hud text-[8.5px] sm:text-[9.5px] tracking-[0.14em] text-[#ff8fa3] uppercase">
                VILLAIN ARC · CH.{hud.villainArc.chapter}/{hud.villainArc.totalChapters}
              </span>
              <span className="font-mono-hud text-[9px] font-bold text-[#fde68a]">
                {hud.villainArc.progress}/{hud.villainArc.target}
              </span>
            </div>
            <div className="font-display font-bold text-xs sm:text-sm tracking-[0.06em] text-white leading-tight truncate">
              {hud.villainArc.title}
            </div>
          </button>
        )}

        {/* Mobile vitals: kept inside the top-left flex stack, so it always sits
            below the heat card and above every piece of info text. If the stick
            has been dragged into the top-left corner the card hops to the
            top-right instead of fighting it for space. */}
        {showMobileControls && (
          <div
            data-hud-widget="vitals"
            data-hud-vitals-variant="mobile"
            data-hud-vitals-anchor={mobileTopLeftCrowded ? 'top-right' : 'top-left'}
            data-hud-hidden={showVitalsHud ? 'false' : 'true'}
            className={`order-first transition-opacity duration-500 ${
              mobileTopLeftCrowded ? 'fixed right-3 top-[78px] w-[150px] z-20' : 'w-[154px]'
            } ${showVitalsHud ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
            style={{ zoom: mobileLayoutScale }}
          >
            {renderCelVitals('mobile')}
          </div>
        )}
        {showMobileControls && <div className="order-first pointer-events-auto">{renderFormChip('mobile')}</div>}

        {/* Mobile info text: flows directly beneath the vitals card. */}
        {showMobileControls && hud.bannerText && (
          <div
            data-hud-toast="true"
            data-hud-toast-variant="mobile"
            className="cel-mobile-toast cel-toast-in w-full max-w-[min(62vw,220px)] pointer-events-none"
          >
            <div className="villain-panel-crimson cut-corner-sm px-2.5 py-1.5 font-mono-hud font-bold tracking-[0.08em] text-[10px] leading-snug text-white uppercase shadow-[0_6px_18px_rgba(0,0,0,0.6)] whitespace-normal break-words">
              {hud.bannerText}
            </div>
          </div>
        )}
      </div>

      {/* ===================================================================
          TOP-CENTER BOSS BAR OR SPACE COSMOS PLANET TELEMETRY BAR
          =================================================================== */}
      {hud.boss && (!hud.inSpace || hud.singularityArenaActive || hud.edgeArenaActive) && (
        <div
          data-boss-bar="true"
          className={`fixed z-20 left-1/2 -translate-x-1/2 w-[min(320px,46vw)] sm:w-[min(410px,40vw)] villain-panel-crimson cut-corner px-2.5 sm:px-4 py-1.5 sm:py-2.5 ${
            hud.edgeArenaActive ? 'top-[74px] sm:top-[86px]' : 'top-2.5 sm:top-4'
          }`}
        >
          <div className="flex items-baseline justify-between gap-2 mb-1">
            <span className="font-display font-extrabold italic text-xs sm:text-lg tracking-[0.12em] text-white uppercase truncate">
              {hud.boss.name}
            </span>
            <span className="font-mono-hud text-[9.5px] sm:text-xs text-[#ff8fa3] shrink-0">
              {hud.boss.hp} / {hud.boss.maxHp}
            </span>
          </div>
          {hud.boss.maxShieldHp > 0 && hud.boss.shieldHp > 0 && (
            <div className="h-1.5 w-full bg-black/70 mb-1 overflow-hidden">
              <div
                className="h-full bg-[#38bdf8] transition-all duration-100"
                style={{ width: `${(hud.boss.shieldHp / hud.boss.maxShieldHp) * 100}%` }}
              />
            </div>
          )}
          <div className="h-2 sm:h-2.5 w-full bg-black/75 overflow-hidden">
            <div
              className="h-full bg-[#ff244c] transition-all duration-100"
              style={{ width: `${(hud.boss.hp / Math.max(1, hud.boss.maxHp)) * 100}%` }}
            />
          </div>
          <div className="mt-1 font-mono-hud text-[8.5px] sm:text-[10px] tracking-[0.12em] text-[#f5d0fe] uppercase truncate">
            {hud.boss.phaseHint}
          </div>
          {hud.spaceReentryCooldown > 0.1 && (
            <div
              data-space-reentry-lock="true"
              className="mt-1.5 font-mono-hud text-[9.5px] font-bold tracking-[0.14em] text-[#7dd3fc] uppercase"
            >
              ORBITAL SAFE-LOCK · {Math.ceil(hud.spaceReentryCooldown)}S BEFORE EARTH RE-ENTRY
            </div>
          )}
          {hud.spaceChoking && (
            <div
              data-space-choking-banner="true"
              className="mt-1.5 bg-[#3b0a1a]/95 border border-[#ff244c] px-2.5 py-1 font-mono-hud text-[9.5px] font-bold tracking-[0.12em] text-[#fda4af] uppercase animate-pulse"
            >
              VACUUM SUFFOCATION (-1 HP/S) — ASCEND TO SHADOW OR DARK CEL TO BREATHE
            </div>
          )}
        </div>
      )}

      {hud.inSpace && hud.landedPlanetId && (
        <div
          data-landed-planet-hud="true"
          data-hud-widget="spaceBar"
          data-hud-hidden={showSpaceBarHud ? 'false' : 'true'}
          className={`fixed z-20 top-1.5 sm:top-2.5 left-[calc(50%-18px)] lg:left-1/2 -translate-x-1/2 w-fit max-w-[calc(100vw-384px)] lg:max-w-[min(760px,calc(100vw-410px))] bg-[#081224]/92 border border-[#38bdf8]/65 cut-corner-sm px-2.5 sm:px-3.5 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.65)] transition-opacity duration-500 ${
            showSpaceBarHud ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="hidden md:inline font-mono-hud text-[9px] tracking-[0.16em] text-[#7dd3fc] uppercase shrink-0">
                SURFACE
              </span>
              <span className="font-display font-extrabold italic text-xs sm:text-sm tracking-[0.08em] text-white uppercase truncate">
                {hud.landedPlanetName}
              </span>
            </div>
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                tabIndex={-1}
                data-return-orbit="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onReturnToOrbit();
                }}
                className="cut-corner-sm bg-[#0284c7] hover:bg-[#0ea5e9] px-2 py-0.5 lg:px-2.5 lg:py-1 font-mono-hud text-[8px] lg:text-[9.5px] font-bold text-white uppercase cursor-pointer whitespace-nowrap"
              >
                <span className="lg:hidden">ORBIT</span>
                <span className="hidden lg:inline">RETURN TO ORBIT</span>
              </button>
              <button
                type="button"
                tabIndex={-1}
                data-return-city="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onReturnToCity();
                }}
                className="cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] px-2 py-0.5 lg:px-2.5 lg:py-1 font-mono-hud text-[8px] lg:text-[9.5px] font-bold text-white uppercase cursor-pointer whitespace-nowrap"
              >
                CITY
              </button>
            </div>
          </div>
        </div>
      )}

      {hud.inSpace && !hud.landedPlanetId && !hud.singularityArenaActive && !hud.edgeArenaActive && (
        <div
          data-hud-widget="spaceBar"
          data-hud-hidden={showSpaceBarHud ? 'false' : 'true'}
          data-space-hud-portrait={mobilePortrait ? 'true' : 'false'}
          className={`fixed z-20 w-fit max-w-[calc(100vw-1rem)] flex flex-col gap-1.5 pointer-events-none transition-opacity duration-500 ${
            mobilePortrait
              ? 'left-2 top-24 translate-x-0 items-start max-w-[min(62vw,260px)]'
              : 'top-1.5 sm:top-2.5 left-[calc(50%-18px)] lg:left-1/2 -translate-x-1/2 items-center max-w-[calc(100vw-384px)] lg:max-w-[min(860px,calc(100vw-410px))]'
          } ${showSpaceBarHud ? 'opacity-100' : 'opacity-0'}`}
        >
          <div
            data-space-hud="true"
            className={`relative w-fit max-w-full overflow-hidden bg-[#070a18]/90 border border-[#38bdf8]/55 cut-corner-sm px-2 sm:px-3 pt-1 pb-1.5 ${
              showSpaceBarHud ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <div className={`flex items-center justify-between gap-2 sm:gap-3 ${mobilePortrait ? 'flex-wrap' : ''}`}>
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-wrap">
                <span className="font-display font-extrabold italic text-xs sm:text-sm tracking-[0.08em] text-white uppercase truncate">
                  {hud.nearestPlanetName || 'DEEP VOID'}
                </span>
                {hud.nearestPlanetName && (
                  <span className="font-mono-hud text-[8.5px] sm:text-[9.5px] font-bold text-[#7dd3fc] shrink-0">
                    {Math.round(hud.nearestPlanetIntegrity)}%
                  </span>
                )}
                {hud.nearestPlanetSliced && (
                  <span className="bg-[#ff244c] px-1 py-px font-mono-hud text-[7.5px] font-bold text-white uppercase shrink-0">
                    SLICED
                  </span>
                )}
                {hud.gasInteriorName && (
                  <span
                    data-gas-interior="true"
                    className="bg-[#3a2208] border border-[#fbbf24]/80 px-1.5 py-px font-mono-hud text-[7.5px] sm:text-[8.5px] font-bold tracking-[0.08em] text-[#fde68a] uppercase shrink-0 animate-pulse"
                  >
                    INSIDE {hud.gasInteriorName} CLOUDS · NO GROUND
                  </span>
                )}
                {hud.spaceReentryCooldown > 0.1 && (
                  <span
                    data-space-reentry-lock="true"
                    className="bg-[#082f49] border border-[#38bdf8]/60 px-1.5 py-px font-mono-hud text-[7.5px] sm:text-[8.5px] font-bold tracking-[0.08em] text-[#7dd3fc] uppercase shrink-0"
                  >
                    LOCK {Math.ceil(hud.spaceReentryCooldown)}S
                  </span>
                )}
                {hud.spaceChoking && (
                  <span
                    data-space-choking-banner="true"
                    className={`px-1.5 py-px font-mono-hud text-[7.5px] sm:text-[8.5px] font-bold tracking-[0.08em] uppercase shrink-0 border ${
                      hud.spaceHazardKind === 'sun'
                        ? 'bg-[#451a03] border-[#fb923c] text-[#fed7aa] animate-pulse'
                        : hud.spaceHazardKind === 'blackhole'
                          ? 'bg-[#3b0724] border-[#e879f9] text-[#f5d0fe] animate-pulse'
                          : 'bg-[#3b0a1a] border-[#ff244c] text-[#fda4af] animate-pulse'
                    }`}
                  >
                    {hud.spaceHazardKind === 'sun'
                      ? `SUN -${hud.spaceHazardRate ?? 3}/S`
                      : hud.spaceHazardKind === 'blackhole'
                        ? `HORIZON -${hud.spaceHazardRate ?? 3}/S`
                        : `VACUUM -${hud.spaceHazardRate ?? 1}/S`}
                  </span>
                )}
              </div>

              <div className={`flex items-center gap-1 sm:gap-1.5 shrink-0 ${mobilePortrait ? 'flex-wrap' : ''}`}>
                <button
                  type="button"
                  tabIndex={-1}
                  data-toggle-space-powers="true"
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onToggleSpacePowerMode();
                  }}
                  className={`cut-corner-sm px-1.5 py-0.5 lg:px-2 lg:py-0.5 font-mono-hud text-[7.5px] lg:text-[9px] font-bold uppercase cursor-pointer whitespace-nowrap ${
                    hud.spacePowerMode === 'earth'
                      ? 'bg-[#a855f7] text-white border border-white/40'
                      : 'bg-[#16223d] hover:bg-[#233763] border border-[#38bdf8]/50 text-[#e0f2fe]'
                  }`}
                >
                  <span className="lg:hidden">{hud.spacePowerMode === 'space' ? 'SPACE' : 'EARTH'}</span>
                  <span className="hidden lg:inline">
                    {hud.spacePowerMode === 'space' ? 'SPACE' : 'EARTH'} [B]
                  </span>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  data-waypoints-toggle="true"
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onToggleWaypoints();
                  }}
                  className={`cut-corner-sm px-1.5 py-0.5 lg:px-2 lg:py-0.5 font-mono-hud text-[7.5px] lg:text-[9px] font-bold uppercase cursor-pointer whitespace-nowrap ${
                    waypointsOpen
                      ? 'bg-[#38bdf8] text-[#07060d]'
                      : 'bg-[#16223d] hover:bg-[#233763] border border-[#38bdf8]/50 text-[#7dd3fc]'
                  }`}
                >
                  <span className="lg:hidden">MAP</span>
                  <span className="hidden lg:inline">WAYPOINTS</span>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  data-warp-star="true"
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onWarpToTargetStar();
                  }}
                  className="cut-corner-sm bg-[#2b1a4a] hover:bg-[#422673] border border-[#c084fc]/55 px-1.5 py-0.5 lg:px-2 lg:py-0.5 font-mono-hud text-[7.5px] lg:text-[9px] font-bold text-[#e9d5ff] uppercase cursor-pointer whitespace-nowrap"
                >
                  <span className="lg:hidden">WARP</span>
                  <span className="hidden lg:inline">WARP [{formatKeybindLabel(hud.keybinds.warp)}]</span>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  data-restore-planets="true"
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onRestorePlanets();
                  }}
                  className="cut-corner-sm bg-[#16223d] hover:bg-[#233763] border border-[#38bdf8]/50 px-1.5 py-0.5 lg:px-2 lg:py-0.5 font-mono-hud text-[7.5px] lg:text-[9px] font-bold text-[#bae6fd] uppercase cursor-pointer whitespace-nowrap"
                >
                  <span className="lg:hidden">RST</span>
                  <span className="hidden lg:inline">RESTORE</span>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  data-return-city="true"
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onReturnToCity();
                  }}
                  className="cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] px-1.5 py-0.5 lg:px-2 lg:py-0.5 font-mono-hud text-[7.5px] lg:text-[9px] font-bold text-white uppercase cursor-pointer whitespace-nowrap"
                >
                  CITY
                </button>
              </div>
            </div>

            {hud.nearestPlanetName && (
              <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-black/75">
                <div
                  className={`h-full transition-all duration-150 ${
                    hud.nearestPlanetSliced || hud.nearestPlanetIntegrity < 45
                      ? 'bg-[#ff244c]'
                      : 'bg-[#38bdf8]'
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, hud.nearestPlanetIntegrity))}%` }}
                />
              </div>
            )}
          </div>

          {waypointsOpen && hud.spaceWaypoints.length > 0 && (
            <div
              data-waypoints-drawer="true"
              className="w-[min(620px,calc(100vw-40px))] max-h-[54vh] overflow-y-auto bg-[#070a18]/96 border border-[#38bdf8]/65 cut-corner p-3 pointer-events-auto shadow-[0_14px_40px_rgba(0,0,0,0.85)]"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-2">
                <span className="font-mono-hud text-[10px] font-bold tracking-[0.18em] text-[#7dd3fc] uppercase">
                  COSMIC QUICK TELEPORT WAYPOINTS ({hud.spaceWaypoints.length})
                </span>
                <button
                  type="button"
                  tabIndex={-1}
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onToggleWaypoints();
                  }}
                  className="cut-corner-sm bg-[#ff244c] px-2.5 py-0.5 font-mono-hud text-[9px] font-bold text-white uppercase cursor-pointer"
                >
                  CLOSE
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {hud.spaceWaypoints.map((wp) => {
                  const isHole = wp.category === 'blackhole';
                  const isGalaxy = wp.category === 'galaxy' || wp.category === 'star';
                  const isEdge = wp.category === 'edge';
                  return (
                    <button
                      key={wp.id}
                      type="button"
                      tabIndex={-1}
                      data-waypoint-id={wp.id}
                      data-ui-interactive="true"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onTeleportWaypoint(wp.id);
                        onToggleWaypoints();
                      }}
                      className={`cut-corner-sm px-2.5 py-1.5 text-left cursor-pointer border transition-colors ${
                        isEdge
                          ? 'bg-[#2a1d07] hover:bg-[#46310b] border-[#fde68a]/80 text-[#fef3c7] shadow-[0_0_22px_rgba(253,230,138,0.25)]'
                          : isHole
                            ? 'bg-[#220718] hover:bg-[#380b27] border-[#ff244c]/55 text-[#fda4af]'
                            : isGalaxy
                              ? 'bg-[#1a1030] hover:bg-[#2a1a4d] border-[#c084fc]/50 text-[#e9d5ff]'
                              : 'bg-[#0e1930] hover:bg-[#182c54] border-[#38bdf8]/40 text-[#e0f2fe]'
                      }`}
                    >
                      <div className="font-mono-hud text-[9.5px] font-bold uppercase truncate">
                        {wp.name}
                      </div>
                      <div className="font-mono-hud text-[8px] text-white/65 uppercase truncate">
                        {wp.category} · {wp.distance >= 1000 ? `${(wp.distance / 1000).toFixed(1)}km` : `${Math.round(wp.distance)}m`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3D Projected Celestial Body Labels in Space Mode (Smart Screen-Space Decluttered + Auto-Hide Aim Focus) */}
      {hud.inSpace &&
        hud.graphics.showBodyLabels &&
        (() => {
          const decluttered = declutterSpaceLabels(
            hud.spaceLabels,
            typeof window !== 'undefined' ? window.innerWidth : 1280,
            typeof window !== 'undefined' ? window.innerHeight : 720,
            showMobileControls,
          );
          const visibleLabels = showAllSpaceLabels
            ? decluttered
            : decluttered
                .filter((lbl) => Math.hypot(lbl.x - 0.5, lbl.y - 0.5) < 0.24)
                .sort((a, b) => Math.hypot(a.x - 0.5, a.y - 0.5) - Math.hypot(b.x - 0.5, b.y - 0.5))
                .slice(0, 2);
          return visibleLabels;
        })().map((lbl) => {
          const isEarth = lbl.id === 'earth';
          const isHole = lbl.category === 'blackhole';
          const isSun = lbl.category === 'star';
          const isGalaxy = lbl.category === 'galaxy';
          return (
            <div
              key={lbl.id}
              data-planet-label={lbl.id}
              className="fixed z-0 -translate-x-1/2 -translate-y-full pointer-events-none flex flex-col items-center"
              style={{ left: `${lbl.x * 100}%`, top: `${lbl.y * 100}%` }}
            >
              <div
                className={`px-1.5 py-0.5 lg:px-2 font-mono-hud text-[8px] lg:text-[9.5px] font-bold tracking-[0.1em] uppercase whitespace-nowrap border ${
                  isEarth
                    ? 'bg-[#082238]/90 border-[#38bdf8] text-[#7dd3fc]'
                    : isHole
                      ? 'bg-[#1c0618]/90 border-[#ff244c] text-[#fda4af]'
                      : isSun
                        ? 'bg-[#2c1504]/90 border-[#fbbf24] text-[#fde68a]'
                        : isGalaxy
                          ? 'bg-[#1a1030]/92 border-[#c084fc] text-[#e9d5ff]'
                          : 'bg-[#090814]/86 border-white/30 text-white'
                }`}
              >
                {lbl.name}
                {isEarth ? ' · RE-ENTER' : ''}
                {lbl.sliced ? ' · SLICED' : lbl.integrity < 99 ? ` · ${lbl.integrity}%` : ''}
                {' · '}
                {lbl.distance >= 1000 ? `${(lbl.distance / 1000).toFixed(1)}km` : `${lbl.distance}m`}
              </div>
              <div
                className={`w-px h-2 lg:h-3 ${
                  isEarth
                    ? 'bg-[#38bdf8]'
                    : isHole
                      ? 'bg-[#ff244c]'
                      : isSun
                        ? 'bg-[#fbbf24]'
                        : isGalaxy
                          ? 'bg-[#c084fc]'
                          : 'bg-white/45'
                }`}
              />
            </div>
          );
        })}

      {/* ===================================================================
          TOP-RIGHT CLUSTER: Decluttered 3-Button Bar (Missions, Settings, Pause) + Radar
          =================================================================== */}
      <div className="fixed top-3 right-3 sm:top-4 sm:right-4 flex flex-col items-end gap-2">
        <div
          className={`flex items-center gap-1.5 pointer-events-auto transition-opacity duration-500 ${
            !hud.autoHideHud || showMinimapHud || showMissionHud
              ? 'opacity-100'
              : 'opacity-30 hover:opacity-100 focus-within:opacity-100'
          }`}
        >
          {showMobileControls && (
            <button
              type="button"
              tabIndex={-1}
              title="Customize Mobile HUD Layout"
              aria-label="Edit Mobile HUD Layout"
              data-open-hud-editor-hud="true"
              data-ui-interactive="true"
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenHudLayoutEditor();
              }}
              className="villain-panel cut-corner-sm px-2 h-9 flex items-center justify-center font-mono-hud text-[9px] font-bold text-[#7dd3fc] hover:border-[#38bdf8] cursor-pointer"
            >
              LAYOUT
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            title="Conquest Missions, Daily Bounties & Upgrades"
            aria-label="Missions and Upgrades"
            data-missions-btn="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenMissions();
            }}
            className="relative villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#e9d5ff] hover:border-[#ff3b5c] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 2L15 8L22 9L17 14L18 21L12 17.5L6 21L7 14L2 9L9 8L12 2Z" />
            </svg>
            {(hud.dailyBounties?.tasks.filter((t) => !t.claimed && t.progress >= t.target).length ?? 0) > 0 && (
              <span
                data-bounty-ready-badge="true"
                className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 bg-[#f59e0b] text-[#07060d] font-mono-hud text-[9px] font-extrabold leading-[15px] text-center shadow-[0_0_8px_rgba(245,158,11,0.7)]"
              >
                {hud.dailyBounties.tasks.filter((t) => !t.claimed && t.progress >= t.target).length}
              </span>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Switch Camera Perspective"
            aria-label="Switch Camera Perspective"
            data-camera-btn="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleCamera();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#e9d5ff] hover:border-[#38bdf8] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 8H7L9 5H15L17 8H20V19H4V8Z" />
              <circle cx="12" cy="13" r="3.4" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Save a clean screenshot (no GUI) to Downloads"
            aria-label="Save Screenshot"
            data-screenshot-btn="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onScreenshot();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#a7f3d0] hover:border-[#34d399] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 8H7L9 5H15L17 8H20V19H4V8Z" />
              <circle cx="12" cy="13" r="3.4" />
              <path d="M17 2.5V6M15.2 4.2H18.8" strokeLinecap="round" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Temporarily hide the entire GUI"
            aria-label="Hide GUI"
            data-hide-hud-btn="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onHideHud();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#c4b5fd] hover:border-[#a78bfa] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
              <circle cx="12" cy="12" r="3" />
              <path d="M4 20L20 4" strokeLinecap="round" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Pause [P / Esc]"
            aria-label="Pause Game"
            data-pause-btn="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-white hover:border-[#ff3b5c] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          </button>
        </div>

        {/* Circular GTA Radar Minimap (Always mounted across City, Procedural Earth, Deep Space & Landed Planets) */}
        <div
          data-hud-widget="minimap"
          data-hud-hidden={showMinimapHud ? 'false' : 'true'}
          className={`transition-opacity duration-500 ${
            showMinimapHud ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="relative flex flex-col items-center">
            <div
              className={`rounded-full p-1 bg-[#0a0814]/90 border shadow-[0_10px_28px_rgba(0,0,0,0.65)] ${
                hud.inSpace || hud.earthMode === 'procedural_earth'
                  ? 'border-[#38bdf8]/55'
                  : 'border-[#c084fc]/35'
              }`}
            >
              <canvas
                ref={attachMinimapCanvas}
                data-minimap-canvas="true"
                data-ui-interactive="true"
                role="button"
                tabIndex={-1}
                aria-label="Cycle map zoom level"
                title="Tap map to cycle zoom levels"
                width={132}
                height={132}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onCycleMinimapZoom();
                }}
                className="block rounded-full w-[92px] h-[92px] sm:w-[126px] sm:h-[126px] cursor-zoom-in pointer-events-auto"
              />
            </div>
            <div
              className={`mt-1 villain-panel cut-corner-sm px-2.5 py-0.5 font-mono-hud text-[9px] sm:text-[10px] font-bold tracking-[0.18em] uppercase ${
                hud.inSpace || hud.earthMode === 'procedural_earth' ? 'text-[#7dd3fc]' : 'text-[#e9d5ff]'
              }`}
            >
              {hud.inSpace
                ? hud.edgeArenaActive
                  ? 'THE EDGE OF THE UNIVERSE'
                  : hud.landedPlanetId
                    ? hud.landedPlanetName || 'PLANET SURFACE'
                    : hud.district
                : hud.earthMode === 'procedural_earth'
                  ? 'PROCEDURAL EARTH'
                  : hud.district}
            </div>
            {!hud.inSpace && hud.earthMode === 'procedural_earth' && (
              <button
                type="button"
                tabIndex={-1}
                data-procedural-quick-return="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onReturnToCity();
                }}
                className={`mt-1 cut-corner-sm bg-[#ff244c]/90 hover:bg-[#ff3d61] px-2.5 py-0.5 font-mono-hud text-[9px] font-bold tracking-[0.14em] text-white uppercase cursor-pointer ${
                  showMinimapHud ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                WAYPOINT: HORIZON CITY
              </button>
            )}
            {!hud.inSpace && hud.interiorName && (
              <div
                data-interior-badge="true"
                className="mt-1 bg-[#1e1036]/95 border border-[#fbbf24]/80 cut-corner-sm px-2.5 py-0.5 font-mono-hud text-[9px] sm:text-[10px] font-bold tracking-[0.12em] text-[#fde68a] uppercase shadow-[0_0_16px_rgba(251,191,36,0.3)]"
              >
                INSIDE · {hud.interiorName}
              </div>
            )}
            {hud.totalCreationUnlocked && (
              <div
                data-celestial-cel-badge="true"
                className="mt-1 bg-[#fef3c7] border border-white cut-corner-sm px-2.5 py-0.5 font-display font-extrabold italic text-[9px] sm:text-[11px] tracking-[0.16em] text-[#05020a] uppercase shadow-[0_0_26px_rgba(255,255,255,0.45)]"
              >
                THE CELESTIAL CEL · TOTAL CREATION
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ===================================================================
          CENTER RETICLE (Exact 50%, 50%), LOCK-ON & OBJECTIVE WAYPOINT
          =================================================================== */}
      <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
        <svg viewBox="0 0 36 36" className="w-9 h-9">
          <circle
            cx="18"
            cy="18"
            r={hud.cooldowns.laserActive || hud.superLaserActive ? 12 : 7}
            fill="none"
            stroke={
              hud.superLaserActive
                ? '#38bdf8'
                : hud.cooldowns.laserActive
                  ? '#ff244c'
                  : 'rgba(255,255,255,0.65)'
            }
            strokeWidth={hud.cooldowns.laserActive || hud.superLaserActive ? 2.2 : 1.3}
          />
          <circle
            cx="18"
            cy="18"
            r="2"
            fill={hud.superLaserActive ? '#7dd3fc' : hud.cooldowns.laserActive ? '#ffffff' : '#ff5c7c'}
          />
          <path
            d="M18 3V8M18 28V33M3 18H8M28 18H33"
            stroke={hud.superLaserActive ? '#38bdf8' : hud.cooldowns.laserActive ? '#ff5c7c' : 'rgba(255,255,255,0.55)'}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Super Laser Kamehameha Charge Meter */}
      {hud.superLaserCharge > 0.02 && (
        <div
          data-super-laser-bar="true"
          className="fixed left-1/2 bottom-[100px] -translate-x-1/2 w-[236px] villain-panel cut-corner-sm px-3 py-1.5 pointer-events-none flex flex-col items-center gap-1 border border-[#38bdf8]/75"
        >
          <div className="w-full flex items-center justify-between font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#7dd3fc] uppercase">
            <span>{hud.superLaserActive ? 'HYPER-BEAM ACTIVE' : 'CHARGING SUPER LASER'}</span>
            <span className="text-white">{Math.round(hud.superLaserCharge * 100)}%</span>
          </div>
          <div className="w-full h-2 bg-black/85 border border-[#38bdf8]/70 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#2563eb] via-[#38bdf8] to-white"
              style={{ width: `${Math.round(hud.superLaserCharge * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Prototype 2 Charged Super-Jump Meter */}
      {hud.chargePct > 0.04 && hud.superLaserCharge <= 0.02 && (
        <div
          data-charge-bar="true"
          className="fixed left-1/2 bottom-[100px] -translate-x-1/2 w-[212px] villain-panel cut-corner-sm px-3 py-1.5 pointer-events-none flex flex-col items-center gap-1"
        >
          <div className="w-full flex items-center justify-between font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#e9d5ff] uppercase">
            <span>SUPER-JUMP</span>
            <span className="text-white">{Math.round(hud.chargePct * 100)}%</span>
          </div>
          <div className="w-full h-2 bg-black/85 border border-[#c084fc]/70 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#a855f7] via-[#d8b4fe] to-white"
              style={{ width: `${Math.round(hud.chargePct * 100)}%` }}
            />
          </div>
        </div>
      )}

      {hud.lockOn.active && (
        <div
          className="fixed -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
          style={{ left: `${hud.lockOn.x * 100}%`, top: `${hud.lockOn.y * 100}%` }}
        >
          <svg viewBox="0 0 48 48" className="w-12 h-12">
            <path
              d="M6 16V6H16M32 6H42V16M42 32V42H32M16 42H6V32"
              fill="none"
              stroke={hud.lockOn.telegraph === 'parry_blue' ? '#38bdf8' : '#ff244c'}
              strokeWidth="2.8"
            />
          </svg>
          <div className="font-mono-hud text-[10px] font-bold tracking-wider text-white bg-[#0d0918]/90 px-2 py-0.5 border border-[#ff244c]/60">
            {hud.lockOn.label} · {hud.lockOn.hpPct}%
          </div>
        </div>
      )}

      {hud.objective.active &&
        (hud.objective.isOffEarth || hud.earthMode === 'procedural_earth' || hud.objective.distance > 18) &&
        (() => {
          const isBlue = Boolean(hud.objective.isOffEarth || hud.earthMode === 'procedural_earth');
          const distLabel =
            hud.objective.distance >= 1000
              ? `${(hud.objective.distance / 1000).toFixed(1)}KM`
              : `${hud.objective.distance}M`;
          return (
            <div
              data-objective-waypoint="true"
              data-waypoint-color={isBlue ? 'blue' : 'orange'}
              className="fixed -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
              style={{ left: `${hud.objective.x * 100}%`, top: `${hud.objective.y * 100}%` }}
            >
              <div
                className={`w-3.5 h-3.5 rotate-45 border border-white ${
                  isBlue
                    ? 'bg-[#38bdf8] shadow-[0_0_14px_rgba(56,189,248,0.95)]'
                    : 'bg-[#f59e0b] shadow-[0_0_12px_rgba(245,158,11,0.8)]'
                }`}
              />
              {isBlue && hud.objective.label && (
                <div className="mt-1 bg-[#081b2e]/92 border border-[#38bdf8]/75 px-1.5 py-0.5 font-mono-hud text-[9px] font-bold tracking-wider text-[#7dd3fc] whitespace-nowrap">
                  {hud.objective.label} · {distLabel}
                </div>
              )}
              {!isBlue && (
                <div className="mt-1 font-mono-hud text-[10px] font-bold tracking-wider text-[#fde68a] hud-stroke whitespace-nowrap">
                  {hud.objective.label ? `${hud.objective.label} · ` : ''}
                  {distLabel}
                </div>
              )}
            </div>
          );
        })()}

      {/* Top-Left Non-Blocking Notification Toast (desktop — mobile flows it
          under the vitals card inside the top-left stack) */}
      {!showMobileControls && hud.bannerText && (
        <div
          data-hud-toast="true"
          className="fixed left-3 sm:left-4 top-[178px] sm:top-[206px] max-w-[min(46vw,270px)] pointer-events-none z-20 cel-toast-in"
        >
          <div className="villain-panel-crimson cut-corner-sm px-3 py-1.5 font-mono-hud font-bold tracking-[0.08em] text-[10.5px] sm:text-xs text-white uppercase shadow-[0_6px_18px_rgba(0,0,0,0.6)] whitespace-normal break-words">
            {hud.bannerText}
          </div>
        </div>
      )}

      {/* Contextual Action Warning / Telekinesis Lock / Interact Prompt */}
      {(hud.promptText || hud.isHealing || hud.telekinesisActive) && (
        <div
          data-hud-context-notice="true"
          className="cel-mobile-context fixed left-3 sm:left-4 top-[236px] sm:top-[258px] z-20 flex flex-col items-start gap-1.5 pointer-events-none max-w-[min(78vw,340px)] whitespace-normal"
        >
          {hud.isHealing && (
            <div
              data-healing-banner="true"
              className="bg-[#052e16]/94 border border-[#34d399] cut-corner-sm px-4 py-1.5 font-mono-hud text-[11px] sm:text-xs font-bold tracking-[0.14em] text-[#6ee7b7] uppercase text-center"
            >
              HEALING SANCTUARY (+22 HP/S) · <span className="text-[#fb7185]">2X INCOMING DAMAGE!</span>
            </div>
          )}
          {hud.telekinesisActive && (
            <div
              data-telekinesis-banner="true"
              className="bg-[#2c091c]/94 border border-[#f43f5e] cut-corner-sm px-4 py-1.5 font-mono-hud text-[11px] sm:text-xs font-bold tracking-[0.14em] text-[#fda4af] uppercase text-center"
            >
              TELEKINESIS LOCK: {hud.telekinesisLabel} · [{tkLbl}] OR LMB TO HURL
            </div>
          )}
          {hud.promptText && (
            <div className="villain-panel cut-corner-sm px-3.5 sm:px-4 py-1 font-mono-hud text-[11px] sm:text-xs font-bold tracking-[0.12em] text-[#38bdf8] uppercase text-left whitespace-normal break-words">
              {hud.promptText}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          BOTTOM-LEFT CLUSTER: Prototype 2 Vehicle Armor + Cel Vitals
          =================================================================== */}
      {/* Desktop: Cel vitals sit bottom-left. Mobile renders them in the
          top-left stack instead so the movement stick can never cover them. */}
      {!showMobileControls && (
      <div
        data-hud-widget="vitals"
        data-hud-hidden={showVitalsHud ? 'false' : 'true'}
        className={`fixed z-20 left-3 sm:left-4 flex flex-col gap-1.5 transition-opacity duration-500 ${
          showVitalsHud ? 'opacity-100' : 'opacity-0 pointer-events-none'
        } bottom-4 w-[196px] xl:w-[248px]`}
      >
        {renderCelVitals('desktop')}
        <div className="pointer-events-auto">{renderFormChip('desktop')}</div>
        <div className="pointer-events-auto">{renderRealityDock()}</div>
      </div>
      )}

      {/* ===================================================================
          SUPER BEAM LOCKED CALLOUT (progression gate: Shadow Cel victory,
          then a one-time 15,000 CC unlock in Settings → Upgrades)
          =================================================================== */}
      {superLaserLocked && !hud.isDriving && !hud.isPilotingHeli && (
        <button
          type="button"
          data-superlaser-lock-hint="true"
          data-ui-interactive="true"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenSettings();
          }}
          className={`fixed left-1/2 -translate-x-1/2 z-20 pointer-events-auto cut-corner-sm px-3 py-1.5 font-mono-hud text-[9px] sm:text-[10px] font-bold tracking-[0.1em] uppercase cursor-pointer border ${
            hud.superLaserEligible
              ? 'bg-[#0a233b]/94 border-[#38bdf8]/80 text-[#bae6fd] shadow-[0_0_18px_rgba(56,189,248,0.35)] hover:border-[#7dd3fc]'
              : 'bg-[#120820]/94 border-[#a78bfa]/60 text-[#ddd6fe] hover:border-[#c4b5fd]'
          } ${showMobileControls ? 'bottom-2.5 max-[400px]:max-w-[calc(100vw-24px)] max-[400px]:text-[8.5px] max-[400px]:px-2' : 'bottom-[86px]'}`}
        >
          <span className="text-[#fca5a5]">🔒</span>{' '}
          {hud.superLaserEligible
            ? `SUPER BEAM LOCKED — UNLOCK ${hud.superLaserUnlockCost.toLocaleString()} CC · SETTINGS → UPGRADES`
            : 'SUPER BEAM LOCKED — DEFEAT SHADOW CEL'}
        </button>
      )}

      {/* ===================================================================
          BOTTOM-CENTER SUPERPOWER DOCK (Hidden on narrow mobile touch mode; locked in vehicles)
          =================================================================== */}
      {!showMobileControls && (
        <div
          data-hud-widget="powers"
          data-hud-hidden={showPowersHud ? 'false' : 'true'}
          data-powers-vehicle-locked={hud.isDriving || hud.isPilotingHeli ? 'true' : 'false'}
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 flex items-end gap-1.5 xl:gap-2 transition-opacity duration-500 ${
            hud.isDriving || hud.isPilotingHeli
              ? 'pointer-events-none opacity-30 grayscale'
              : showPowersHud
                ? 'pointer-events-auto opacity-100'
                : 'pointer-events-none opacity-0'
          }`}
        >
          {powerSlots.map((slot) => {
            const onCd = slot.cd > 0.05;
            const cdPct = onCd ? Math.min(100, (slot.cd / Math.max(0.01, slot.cdMax)) * 100) : 0;
            return (
              <button
                key={slot.id}
                type="button"
                tabIndex={-1}
                data-ui-interactive="true"
                data-power-slot={slot.id}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onTriggerPower(slot.id);
                }}
                className={`cel-btn relative w-[54px] h-[54px] lg:w-[60px] lg:h-[60px] xl:w-[66px] xl:h-[66px] cut-corner-sm flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  slot.id === 'superLaser' && superLaserLocked
                    ? 'villain-panel border-2 border-[#64748b]/70 opacity-90'
                    : slot.active
                    ? slot.id === 'superLaser'
                      ? 'bg-[#0a233b] border-2 border-[#38bdf8] shadow-[0_0_22px_rgba(56,189,248,0.65)]'
                      : 'bg-[#360b1d] border-2 border-[#ff244c] shadow-[0_0_22px_rgba(255,36,76,0.55)]'
                    : 'villain-panel hover:border-[#c084fc]/60'
                }`}
              >
                {onCd && (
                  <div
                    className="absolute inset-x-0 bottom-0 bg-black/75 pointer-events-none"
                    style={{ height: `${cdPct}%` }}
                  />
                )}

                {slot.id === 'laser' && (
                  <div className="absolute inset-x-1.5 bottom-1 h-1 bg-black/80 overflow-hidden">
                    <div
                      className={`h-full ${slot.overheated ? 'bg-[#f59e0b]' : 'bg-[#ff244c]'}`}
                      style={{ width: `${slot.heat ?? 0}%` }}
                    />
                  </div>
                )}

                <span className="absolute top-0.5 left-1 xl:top-1 xl:left-1.5 font-mono-hud text-[8.5px] xl:text-[9.5px] font-bold text-[#d8b4fe] max-w-[46px] truncate">
                  {slot.key}
                </span>

                <div className={`relative z-10 scale-90 xl:scale-100 ${slot.id === 'superLaser' && superLaserLocked ? 'opacity-40 grayscale' : ''}`}>{slot.icon}</div>

                {slot.id === 'superLaser' && superLaserLocked && (
                  <span className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-0.5 bg-[#080510]/72 pointer-events-none">
                    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none">
                      <rect x="5" y="10" width="14" height="10" rx="2" stroke="#cbd5e1" strokeWidth="1.7" />
                      <path d="M8 10V7.6A4 4 0 0 1 16 7.6V10" stroke="#cbd5e1" strokeWidth="1.7" />
                    </svg>
                    <span className="font-mono-hud text-[6px] font-bold tracking-[0.14em] text-[#e2e8f0]">LOCK</span>
                  </span>
                )}

                <span className="relative z-10 font-mono-hud text-[7px] lg:text-[7.5px] xl:text-[8.5px] font-bold tracking-tight text-white/90 whitespace-nowrap">
                  {onCd ? `${slot.cd.toFixed(1)}s` : slot.label}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* ===================================================================
          CUSTOMIZABLE MOBILE CONTROLS: D-PAD / LOCKED STICK / FLOATING STICK
          =================================================================== */}
      {showMobileControls && !hudLayoutEditorOpen && (() => {
        const layout = sanitizeMobileHudLayout(hud.mobileHudLayout);
        const gScale = layout.globalScale;
        // Keep every action button at least 44 CSS px in diameter, even when a
        // layout slot/global scale shrinks it. Also clamp centres so a larger
        // target can never clip half-way off a narrow phone screen.
        const baseBtnSize = Math.max(
          48,
          Math.min(60, (typeof window !== 'undefined' ? window.innerWidth : 420) * 0.082),
        );
        const minTouchScale = 44 / baseBtnSize;
        const edgePad = Math.ceil((baseBtnSize * Math.max(1, minTouchScale)) / 2) + 3;
        const slotStyle = (id: MobileButtonId): React.CSSProperties => {
          const s = layout.slots[id];
          const effectiveScale = Math.max(s.scale * gScale, minTouchScale);
          return {
            left: `clamp(${edgePad}px, ${s.xPct}%, calc(100% - ${edgePad}px))`,
            top: `clamp(${edgePad}px, ${s.yPct}%, calc(100% - ${edgePad}px))`,
            transform: `translate(-50%, -50%) scale(${effectiveScale})`,
            touchAction: 'none',
          };
        };

        const updateJoystickFromPoint = (clientX: number, clientY: number) => {
          const ses = joySessionRef.current;
          if (!ses) return;
          const dxRaw = clientX - ses.originX;
          const dyRaw = clientY - ses.originY;
          const dist = Math.hypot(dxRaw, dyRaw);
          const maxR = ses.radius;
          const clamped = dist > maxR ? maxR / dist : 1;
          const dx = dxRaw * clamped;
          const dy = dyRaw * clamped;
          const nx = Math.max(-1, Math.min(1, dx / maxR));
          const ny = Math.max(-1, Math.min(1, dy / maxR));
          const mag = Math.hypot(nx, ny);
          onMobileMove(nx, ny);
          if (mag > 0.88 && !mobileSprintOn) {
            onMobileAction('sprint', true);
          } else if (mag <= 0.88 && !mobileSprintOn) {
            onMobileAction('sprint', false);
          }
          if (layout.freeJoystick) {
            joyBaseRef.current = { x: clientX, y: clientY };
            joyVisualRef.current = { ...joyVisualRef.current, active: true, dx: 0, dy: 0 };
            const root = joystickRootRef.current;
            if (root && layout.movementMode === 'joystick_unlocked') {
              root.style.left = `${clientX}px`;
              root.style.top = `${clientY}px`;
            }
            if (joystickKnobRef.current) {
              joystickKnobRef.current.style.transform =
                layout.movementMode === 'joystick_unlocked' && joyVisualRef.current.active
                  ? 'translate(-50%, -50%)'
                  : 'translate(0px, 0px)';
            }
          } else {
            joyVisualRef.current = { ...joyVisualRef.current, active: true, dx, dy };
            if (joystickKnobRef.current) {
              joystickKnobRef.current.style.transform =
                layout.movementMode === 'joystick_unlocked' && joyVisualRef.current.active
                  ? `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`
                  : `translate(${dx}px, ${dy}px)`;
            }
          }
        };

        const spawnJoystickAt = (clientX: number, clientY: number, pointerId: number) => {
          const stickEl = document.querySelector('[data-mobile-joystick]') as HTMLElement | null;
          const rect = stickEl?.getBoundingClientRect();
          joyBaseRef.current = { x: clientX, y: clientY };
          setJoyBase({ x: clientX, y: clientY });
          joySessionRef.current = {
            pointerId,
            originX: clientX,
            originY: clientY,
            radius: Math.max(8, (rect?.width ?? 118) / 2 - 20),
          };
          joyVisualRef.current = { active: true, dx: 0, dy: 0 };
          setJoyVisual({ active: true, dx: 0, dy: 0 });
          onMobileMove(0, 0);
        };

        const endJoystick = () => {
          joySessionRef.current = null;
          joyVisualRef.current = { active: false, dx: 0, dy: 0 };
          setJoyVisual({ active: false, dx: 0, dy: 0 });
          if (joystickKnobRef.current) joystickKnobRef.current.style.transform = 'translate(0px, 0px)';
          onMobileMove(0, 0);
          if (!mobileSprintOn) onMobileAction('sprint', false);
        };

        const mobileJumpLabel = hud.isFlying ? 'UP' : hud.isGrounded ? 'JUMP' : 'SWING';
        const renderedJoyBase = joyBaseRef.current ?? joyBase;
        const renderedJoyVisual = joyVisualRef.current;

        return (
          <div
            data-mobile-controls="true"
            data-cel-ghost={layout.ghostEffect ? 'on' : 'off'}
            className="fixed inset-0 pointer-events-none z-10"
            style={mobileGhostCssVars(layout.ghostEffect, layout.ghostIntensity)}
          >
            {/* Unlocked stick spawn surface: any left-side touch relocates the base there. */}
            {layout.movementMode === 'joystick_unlocked' && (
              <div
                data-mobile-joystick-spawn="true"
                data-ui-interactive="true"
                aria-label="Unlocked movement joystick area"
                className="fixed left-0 top-14 bottom-0 w-[48vw] pointer-events-auto"
                style={{ touchAction: 'none' }}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  spawnJoystickAt(e.clientX, e.clientY, e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (joySessionRef.current?.pointerId !== e.pointerId) return;
                  updateJoystickFromPoint(e.clientX, e.clientY);
                }}
                onPointerUp={(e) => {
                  if (joySessionRef.current?.pointerId === e.pointerId) endJoystick();
                }}
                onPointerCancel={(e) => {
                  if (joySessionRef.current?.pointerId === e.pointerId) endJoystick();
                }}
              />
            )}

            {/* Movement Slot: Minecraft D-Pad OR Analog Virtual Joystick (Locked / Unlocked) */}
            {/* Movement: round D-pad OR analog floating stick */}
            {layout.movementMode === 'dpad' ? (
              <div
                data-minecraft-dpad="true"
                data-ui-interactive="true"
                className="cel-mobile-dpad fixed pointer-events-auto"
                style={slotStyle('movement')}
              >
                <div className="cel-mobile-dpad-ring" />
                <button
                  type="button"
                  aria-label="Move Forward"
                  data-ui-interactive="true"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDpadDir('up', true);
                  }}
                  onPointerUp={() => setDpadDir('up', false)}
                  onPointerCancel={() => setDpadDir('up', false)}
                  className={`cel-mobile-pad-btn cel-mobile-pad-btn--up ${
                    dpadState.up ? 'is-active' : ''
                  }`}
                >
                  <svg viewBox="0 0 64 64" aria-hidden="true"><use href="/assets/mobile/controls.svg#icon-jump" /></svg>
                </button>
                <button
                  type="button"
                  aria-label="Strafe Left"
                  data-ui-interactive="true"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDpadDir('left', true);
                  }}
                  onPointerUp={() => setDpadDir('left', false)}
                  onPointerCancel={() => setDpadDir('left', false)}
                  className={`cel-mobile-pad-btn cel-mobile-pad-btn--left ${
                    dpadState.left ? 'is-active' : ''
                  }`}
                >
                  <svg viewBox="0 0 64 64" aria-hidden="true"><use href="/assets/mobile/controls.svg#icon-move" /></svg>
                </button>
                <button
                  type="button"
                  aria-label="Toggle Sprint"
                  data-ui-interactive="true"
                  onClick={() => {
                    const next = !mobileSprintOn;
                    setMobileSprintOn(next);
                    onMobileAction('sprint', next);
                  }}
                  className={`cel-mobile-pad-btn cel-mobile-pad-btn--run ${
                    mobileSprintOn ? 'is-active' : ''
                  }`}
                >
                  <svg viewBox="0 0 64 64" aria-hidden="true"><use href="/assets/mobile/controls.svg#icon-sprint" /></svg>
                  <span>RUN</span>
                </button>
                <button
                  type="button"
                  aria-label="Strafe Right"
                  data-ui-interactive="true"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDpadDir('right', true);
                  }}
                  onPointerUp={() => setDpadDir('right', false)}
                  onPointerCancel={() => setDpadDir('right', false)}
                  className={`cel-mobile-pad-btn cel-mobile-pad-btn--right ${
                    dpadState.right ? 'is-active' : ''
                  }`}
                >
                  <svg viewBox="0 0 64 64" aria-hidden="true"><use href="/assets/mobile/controls.svg#icon-move" /></svg>
                </button>
                <button
                  type="button"
                  aria-label="Move Backward"
                  data-ui-interactive="true"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDpadDir('down', true);
                  }}
                  onPointerUp={() => setDpadDir('down', false)}
                  onPointerCancel={() => setDpadDir('down', false)}
                  className={`cel-mobile-pad-btn cel-mobile-pad-btn--down ${
                    dpadState.down ? 'is-active' : ''
                  }`}
                >
                  <svg viewBox="0 0 64 64" aria-hidden="true"><use href="/assets/mobile/controls.svg#icon-sneak" /></svg>
                </button>
              </div>
            ) : (
              <div
                ref={joystickRootRef}
                data-mobile-joystick="true"
                data-joystick-mode={layout.movementMode}
                data-ui-interactive="true"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const knob = e.currentTarget.querySelector('.cel-mobile-stick-knob');
                  const knobRect = knob ? knob.getBoundingClientRect() : null;
                  const centerX =
                    layout.movementMode === 'joystick_unlocked'
                      ? e.clientX
                      : rect.left + rect.width / 2;
                  const centerY =
                    layout.movementMode === 'joystick_unlocked'
                      ? e.clientY
                      : rect.top + rect.height / 2;
                  joySessionRef.current = {
                    pointerId: e.pointerId,
                    originX: centerX,
                    originY: centerY,
                    // Let the knob's midpoint reach the base rim instead of stopping short.
                    radius: Math.max(8, rect.width / 2 - (knobRect?.width ?? 40) / 2),
                  };
                  joyVisualRef.current = {
                    active: true,
                    dx: 0,
                    dy: 0,
                    floatCenterX:
                      layout.movementMode === 'joystick_unlocked' ? e.clientX - rect.left : rect.width / 2,
                    floatCenterY:
                      layout.movementMode === 'joystick_unlocked' ? e.clientY - rect.top : rect.height / 2,
                  };
                  setJoyVisual(joyVisualRef.current);
                  updateJoystickFromPoint(e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (joySessionRef.current?.pointerId !== e.pointerId) return;
                  updateJoystickFromPoint(e.clientX, e.clientY);
                }}
                onPointerUp={(e) => {
                  if (joySessionRef.current?.pointerId === e.pointerId) endJoystick();
                }}
                onPointerCancel={endJoystick}
                className="cel-mobile-stick fixed pointer-events-auto"
                style={
                  layout.movementMode === 'joystick_unlocked' && renderedJoyBase
                    ? {
                        ...slotStyle('movement'),
                        left: `${renderedJoyBase.x}px`,
                        top: `${renderedJoyBase.y}px`,
                      }
                    : slotStyle('movement')
                }
              >
                <svg className="cel-mobile-stick-guide" viewBox="0 0 64 64" aria-hidden="true">
                  <use href="/assets/mobile/controls.svg#icon-move" />
                </svg>
                <div
                  ref={joystickKnobRef}
                  className={`cel-mobile-stick-knob ${renderedJoyVisual.active ? 'is-active' : ''}`}
                  style={{
                    position: layout.movementMode === 'joystick_unlocked' && renderedJoyVisual.active ? 'absolute' : 'relative',
                    left:
                      layout.movementMode === 'joystick_unlocked' && renderedJoyVisual.active && renderedJoyVisual.floatCenterX !== undefined
                        ? `${renderedJoyVisual.floatCenterX}px`
                        : undefined,
                    top:
                      layout.movementMode === 'joystick_unlocked' && renderedJoyVisual.active && renderedJoyVisual.floatCenterY !== undefined
                        ? `${renderedJoyVisual.floatCenterY}px`
                        : undefined,
                    // Floating (unlocked) knob is absolutely placed, so it needs the
                    // -50% centring offset. The idle/locked knob is flex-centred by
                    // CSS and must only move by the drag delta.
                    transform:
                      layout.movementMode === 'joystick_unlocked' && renderedJoyVisual.active
                        ? `translate(calc(-50% + ${renderedJoyVisual.dx}px), calc(-50% + ${renderedJoyVisual.dy}px))`
                        : `translate(${renderedJoyVisual.dx}px, ${renderedJoyVisual.dy}px)`,
                  }}
                />
              </div>
            )}

            {/* Round SVG action cluster arranged for thumb reach */}
            <CelMobileActionButton
              id="laser"
              icon="laser"
              tone="laser"
              disabled={hud.isDriving}
              slotStyle={slotStyle('laser')}
              onPointerDown={(e) => {
                if (hud.isDriving) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                laserAimRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
                onMobileAction('laser', true);
              }}
              onPointerMove={(e) => {
                const ref = laserAimRef.current;
                if (!ref || ref.pointerId !== e.pointerId) return;
                const dx = e.clientX - ref.x;
                const dy = e.clientY - ref.y;
                ref.x = e.clientX;
                ref.y = e.clientY;
                onMobileLook(dx * 1.45, dy * 1.2);
              }}
              onPointerUp={(e) => {
                if (laserAimRef.current?.pointerId === e.pointerId) {
                  laserAimRef.current = null;
                  onMobileAction('laser', false);
                }
              }}
              onPointerCancel={(e) => {
                if (laserAimRef.current?.pointerId === e.pointerId) {
                  laserAimRef.current = null;
                  onMobileAction('laser', false);
                }
              }}
            >
              LASER
            </CelMobileActionButton>

            <CelMobileActionButton
              id="superLaser"
              icon="super"
              tone="super"
              disabled={hud.isDriving}
              slotStyle={slotStyle('superLaser')}
              onPointerDown={(e) => {
                if (hud.isDriving) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                superAimRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
                onMobileAction('superLaser', true);
              }}
              onPointerMove={(e) => {
                const ref = superAimRef.current;
                if (!ref || ref.pointerId !== e.pointerId) return;
                const dx = e.clientX - ref.x;
                const dy = e.clientY - ref.y;
                ref.x = e.clientX;
                ref.y = e.clientY;
                onMobileLook(dx * 1.45, dy * 1.2);
              }}
              onPointerUp={(e) => {
                if (superAimRef.current?.pointerId === e.pointerId) {
                  superAimRef.current = null;
                  onMobileAction('superLaser', false);
                }
              }}
              onPointerCancel={(e) => {
                if (superAimRef.current?.pointerId === e.pointerId) {
                  superAimRef.current = null;
                  onMobileAction('superLaser', false);
                }
              }}
            >
              {superLaserLocked ? 'LOCKED' : 'SUPER'}
            </CelMobileActionButton>

            <CelMobileActionButton
              id="flight"
              icon="flight"
              tone="flight"
              active={hud.isFlying}
              disabled={hud.isDriving}
              slotStyle={slotStyle('flight')}
              onPointerDown={(e) => {
                if (hud.isDriving) return;
                e.preventDefault();
                onTriggerPower('flight');
              }}
            >
              FLY
            </CelMobileActionButton>

            {/* Dedicated Swing removed: the contextual JUMP button becomes SWING only while airborne. */}

            <CelMobileActionButton
              id="melee"
              icon="melee"
              tone="melee"
              active={hud.isHealing}
              disabled={hud.isDriving && !hud.isPilotingHeli}
              slotStyle={slotStyle('melee')}
              onPointerDown={(e) => {
                if (hud.isDriving && !hud.isPilotingHeli) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                onMobileAction('melee', true);
              }}
              onPointerUp={() => onMobileAction('melee', false)}
              onPointerCancel={() => onMobileAction('melee', false)}
            >
              {hud.isPilotingHeli ? 'ROCKET' : 'PUNCH'}
            </CelMobileActionButton>

            <CelMobileActionButton
              id="heal"
              icon="parry"
              tone="heal"
              active={hud.isHealing}
              disabled={hud.isDriving}
              slotStyle={slotStyle('heal')}
              onPointerDown={(e) => {
                if (hud.isDriving) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                onMobileAction('heal', true);
              }}
              onPointerUp={() => onMobileAction('heal', false)}
              onPointerCancel={() => onMobileAction('heal', false)}
            >
              {hud.isHealing ? 'HEAL' : 'PARRY'}
            </CelMobileActionButton>

            <CelMobileActionButton
              id="tk"
              icon="tk"
              tone="tk"
              active={hud.telekinesisActive}
              disabled={hud.isDriving && (hud.darkCelActive || hud.shadowCelActive)}
              slotStyle={slotStyle('tk')}
              onPointerDown={(e) => {
                if (hud.isDriving && (hud.darkCelActive || hud.shadowCelActive)) return;
                e.preventDefault();
                onTriggerPower(hud.darkCelActive || hud.shadowCelActive || hud.telekinesisActive ? 'telekinesis' : 'lockOn');
              }}
            >
              {hud.darkCelActive || hud.shadowCelActive || hud.telekinesisActive ? 'TK' : 'LOCK'}
            </CelMobileActionButton>

            <CelMobileActionButton
              id="smash"
              icon="smash"
              tone="smash"
              disabled={hud.isDriving}
              slotStyle={slotStyle('smash')}
              aria-label="Tap to use Smash, Spikes, or Tendrils. Hold to cycle powers."
              onPointerDown={(e) => {
                if (hud.isDriving) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                clearSmashTimers();
                if (smashExtraCloseTimerRef.current !== null) {
                  window.clearTimeout(smashExtraCloseTimerRef.current);
                  smashExtraCloseTimerRef.current = null;
                }
                smashHoldStartRef.current = performance.now();
                smashHoldTimerRef.current = window.setTimeout(() => {
                  if (realityUnlocked && (hud.inSpace || hud.cosmicAscended)) {
                    setMobileExtraPowersOpen(true);
                    smashExtraCloseTimerRef.current = window.setTimeout(() => {
                      setMobileExtraPowersOpen(false);
                      smashExtraCloseTimerRef.current = null;
                    }, 3600);
                  }
                  const cycle = () => {
                    smashModeRef.current = (smashModeRef.current + 1) % 3;
                    setSmashMode(smashModeRef.current);
                  };
                  cycle();
                  smashCycleTimerRef.current = window.setInterval(cycle, 620);
                }, 520);
              }}
              onPointerUp={() => {
                const heldMs = performance.now() - smashHoldStartRef.current;
                clearSmashTimers();
                if (heldMs < 520) {
                  const mode = smashModeRef.current;
                  onTriggerPower(mode === 0 ? 'bioSlam' : mode === 1 ? 'devastator' : 'tendrils');
                }
              }}
              onPointerCancel={clearSmashTimers}
            >
              {smashMode === 0 ? 'SMASH' : smashMode === 1 ? 'SPIKES' : 'TENDRILS'}
            </CelMobileActionButton>

            {realityUnlocked && mobileExtraPowersOpen && (hud.inSpace || hud.cosmicAscended) && (
              <div
                data-mobile-extra-powers="true"
                className="fixed right-[5vw] bottom-[36%] z-30 flex flex-col items-end gap-1.5 pointer-events-auto"
              >
                <button
                  type="button"
                  tabIndex={-1}
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setMobileExtraPowersOpen(false);
                    onTriggerReality();
                  }}
                  className="cut-corner-sm border border-white/55 bg-[#f8fafc] px-3 py-2 font-display font-extrabold italic text-sm tracking-[0.14em] text-[#05020a] cursor-pointer shadow-[0_0_22px_rgba(255,255,255,0.45)]"
                >
                  REALITY
                </button>
                {hud.totalCreationUnlocked && (
                  <button
                    type="button"
                    tabIndex={-1}
                    data-ui-interactive="true"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setMobileExtraPowersOpen(false);
                      onToggleCreationMenu();
                    }}
                    className="cut-corner-sm border border-[#fde68a]/80 bg-[#1a1030] px-3 py-2 font-display font-extrabold italic text-sm tracking-[0.14em] text-[#fef3c7] cursor-pointer"
                  >
                    TOTAL CREATION
                  </button>
                )}
              </div>
            )}

            <CelMobileActionButton
              id="act"
              icon="act"
              tone="act"
              slotStyle={slotStyle('act')}
              onPointerDown={(e) => {
                e.preventDefault();
                onTriggerPower('hijack');
              }}
            >
              ACT
            </CelMobileActionButton>

            <CelMobileActionButton
              id="jump"
              icon="jump"
              tone="jump"
              aria-label="Jump, Swing, or Fly Up"
              slotStyle={slotStyle('jump')}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                const act: 'jump' | 'swing' = !hud.isFlying && !hud.isGrounded ? 'swing' : 'jump';
                jumpPressActionRef.current = act;
                onMobileAction(act, true);
              }}
              onPointerUp={() => onMobileAction(jumpPressActionRef.current, false)}
              onPointerCancel={() => onMobileAction(jumpPressActionRef.current, false)}
            >
              {mobileJumpLabel}
            </CelMobileActionButton>

            {(hud.isFlying || hud.isPilotingHeli || hud.isDriving || hud.inSpace) && (
              <CelMobileActionButton
                id="sneak"
                icon="sneak"
                tone="swing"
                aria-label="Descend or Fly Down"
                slotStyle={slotStyle('sneak')}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  onMobileAction('sneak', true);
                }}
                onPointerUp={() => onMobileAction('sneak', false)}
                onPointerCancel={() => onMobileAction('sneak', false)}
              >
                DOWN
              </CelMobileActionButton>
            )}
          </div>
        );
      })()}

      {/* ===================================================================
          FIRST-TIME MOBILE SETUP WIZARD (LIVE FPS + CONTROLS ARRANGEMENT)
          =================================================================== */}
      {showMobileControls && !hud.mobileWizardCompleted && !hudLayoutEditorOpen && hud.phase === 'playing' && (() => {
        const layout = sanitizeMobileHudLayout(hud.mobileHudLayout);
        const qualities: Array<{ id: Exclude<QualityPreset, 'custom'>; label: string }> = [
          { id: 'low', label: 'LOW' },
          { id: 'medium', label: 'MED' },
          { id: 'high', label: 'HIGH' },
          { id: 'ultra', label: 'ULTRA' },
          { id: 'max', label: 'MAX' },
        ];
        const moveModes: Array<{ id: MobileMovementMode; label: string }> = [
          { id: 'dpad', label: 'D-PAD' },
          { id: 'joystick_locked', label: 'LOCKED STICK' },
          { id: 'joystick_unlocked', label: 'UNLOCKED STICK' },
        ];
        return (
          <div
            data-mobile-wizard="true"
            data-ui-interactive="true"
            className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-3 pointer-events-auto"
          >
            <div className="villain-panel cut-corner w-full max-w-xl max-h-[92vh] overflow-y-auto p-4 sm:p-5 space-y-3 shadow-[0_0_48px_rgba(56,189,248,0.28)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <div>
                  <div className="font-mono-hud text-[9.5px] tracking-[0.2em] text-[#7dd3fc] uppercase">
                    MOBILE QUICK CALIBRATION
                  </div>
                  <h2 className="font-display font-extrabold italic text-xl sm:text-2xl tracking-[0.08em] text-white">
                    GRAPHICS &amp; CONTROL SETUP
                  </h2>
                </div>
                <div className="villain-panel-crimson cut-corner-sm px-3 py-1.5 text-right">
                  <div
                    data-wizard-fps="true"
                    className={`font-mono-hud text-sm font-extrabold ${
                      hud.fps >= 50 ? 'text-[#34d399]' : hud.fps >= 30 ? 'text-[#fbbf24]' : 'text-[#ff5c7c]'
                    }`}
                  >
                    LIVE: {hud.fps} FPS
                  </div>
                  <div className="font-mono-hud text-[8.5px] text-[#d8c9f0] uppercase">
                    {hud.quality.toUpperCase()} PRESET
                  </div>
                </div>
              </div>

              <div>
                <div className="font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#e9d5ff] uppercase mb-1.5">
                  1. PICK GRAPHICS PRESET (WATCH LIVE FPS)
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {qualities.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      data-wizard-quality={q.id}
                      data-ui-interactive="true"
                      onClick={() => onSetQuality(q.id)}
                      className={`cel-btn cut-corner-sm py-2 font-mono-hud text-[10.5px] font-bold uppercase cursor-pointer ${
                        hud.quality === q.id
                          ? 'bg-[#38bdf8] text-[#07060d]'
                          : 'bg-[#1a1430] text-[#d8c9f0] border border-white/15'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#c4b5fd] uppercase mb-1.5">
                  2. PICK MOVEMENT STYLE &amp; LAYOUT
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {moveModes.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      data-wizard-movement={m.id}
                      data-ui-interactive="true"
                      onClick={() => onUpdateMobileHudLayout({ ...layout, movementMode: m.id })}
                      className={`cel-btn cut-corner-sm py-2 px-1 font-mono-hud text-[10px] font-bold uppercase cursor-pointer ${
                        layout.movementMode === m.id
                          ? 'bg-[#a855f7] text-white border border-white/40'
                          : 'bg-[#1a1430] text-[#d8c9f0] border border-white/15'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {layout.movementMode === 'joystick_unlocked' && (
                  <button
                    type="button"
                    data-wizard-free-joystick="true"
                    data-ui-interactive="true"
                    onClick={() =>
                      onUpdateMobileHudLayout({ ...layout, freeJoystick: !layout.freeJoystick })
                    }
                    className={`mt-1.5 w-full cut-corner-sm py-1.5 font-mono-hud text-[9.5px] font-bold uppercase cursor-pointer border ${
                      layout.freeJoystick
                        ? 'bg-[#0c2238] text-[#7dd3fc] border-[#38bdf8]/65'
                        : 'bg-[#1a1430] text-[#9d91b5] border-white/15'
                    }`}
                  >
                    FREE JOYSTICK FOLLOW: {layout.freeJoystick ? 'ON' : 'OFF (DEFAULT)'}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                <button
                  type="button"
                  data-wizard-customize="true"
                  data-ui-interactive="true"
                  onClick={() => {
                    onCompleteMobileWizard();
                    onSetMobileControlsMode('on');
                    onOpenHudLayoutEditor();
                  }}
                  className="cel-btn cut-corner-sm bg-[#21193a] hover:bg-[#312454] border border-[#c084fc]/50 px-3.5 py-2 font-mono-hud text-[10.5px] font-bold text-[#e9d5ff] uppercase cursor-pointer"
                >
                  CUSTOMIZE BUTTONS
                </button>
                <button
                  type="button"
                  data-mobile-wizard-done="true"
                  data-ui-interactive="true"
                  onClick={onCompleteMobileWizard}
                  className="cel-btn cut-corner bg-[#ff244c] hover:bg-[#ff3d61] px-6 py-2 font-display font-extrabold italic text-lg tracking-[0.14em] text-white uppercase cursor-pointer shadow-[0_0_20px_rgba(255,36,76,0.45)]"
                >
                  START PLAYING
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ===================================================================
          MOBILE HUD LAYOUT CUSTOMIZER OVERLAY
          =================================================================== */}
      {hudLayoutEditorOpen && (
        <div
          data-hud-layout-editor="true"
          data-cel-ghost={draftLayout.ghostEffect ? 'on' : 'off'}
          data-ui-interactive="true"
          onPointerMove={(e) => {
            const drag = dragSlotRef.current;
            if (!drag || drag.pointerId !== e.pointerId) return;
            const xPct = Math.max(4, Math.min(96, (e.clientX / Math.max(1, window.innerWidth)) * 100));
            const yPct = Math.max(14, Math.min(95, (e.clientY / Math.max(1, window.innerHeight)) * 100));
            setDraftLayout((prev) => ({
              ...prev,
              slots: {
                ...prev.slots,
                [drag.id]: { ...prev.slots[drag.id], xPct, yPct },
              },
            }));
          }}
          onPointerUp={(e) => {
            if (dragSlotRef.current?.pointerId === e.pointerId) {
              dragSlotRef.current = null;
            }
          }}
          onPointerCancel={() => {
            dragSlotRef.current = null;
          }}
          className="fixed inset-0 z-50 bg-[#05040c]/92 pointer-events-auto select-none"
          style={{
            touchAction: 'none',
            // Live preview of the draft spectral ghost so the toggle/slider
            // visibly react against the real control chrome.
            ...mobileGhostCssVars(draftLayout.ghostEffect, draftLayout.ghostIntensity),
          }}
        >
          {/* Editor Top Control Toolbar */}
          <div className="mx-auto mt-2 w-[min(96vw,880px)] villain-panel cut-corner-sm p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.14em] text-[#7dd3fc] uppercase mr-1">
                STICK:
              </span>
              {(
                [
                  { id: 'dpad', label: 'D-PAD' },
                  { id: 'joystick_locked', label: 'LOCKED STICK' },
                  { id: 'joystick_unlocked', label: 'UNLOCKED STICK' },
                ] as Array<{ id: MobileMovementMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-layout-movement={m.id}
                  data-ui-interactive="true"
                  onClick={() => setDraftLayout((prev) => ({ ...prev, movementMode: m.id }))}
                  className={`cut-corner-sm px-2.5 py-1 font-mono-hud text-[10px] font-bold uppercase cursor-pointer ${
                    draftLayout.movementMode === m.id
                      ? 'bg-[#38bdf8] text-[#07060d]'
                      : 'bg-[#1a1430] text-[#d8c9f0] border border-white/15'
                  }`}
                >
                  {m.label}
                </button>
              ))}
              {draftLayout.movementMode === 'joystick_unlocked' && (
                <button
                  type="button"
                  data-layout-free-joystick="true"
                  data-ui-interactive="true"
                  onClick={() =>
                    setDraftLayout((prev) => ({ ...prev, freeJoystick: !prev.freeJoystick }))
                  }
                  className={`cut-corner-sm px-2.5 py-1 font-mono-hud text-[10px] font-bold uppercase cursor-pointer border ${
                    draftLayout.freeJoystick
                      ? 'bg-[#0c2238] text-[#7dd3fc] border-[#38bdf8]/65'
                      : 'bg-[#1a1430] text-[#9d91b5] border-white/15'
                  }`}
                >
                  FREE FOLLOW: {draftLayout.freeJoystick ? 'ON' : 'OFF'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 font-mono-hud text-[10px] text-[#e9d5ff]">
                <span>ALL SCALE {Math.round(draftLayout.globalScale * 100)}%</span>
                <input
                  type="range"
                  min={65}
                  max={145}
                  step={5}
                  value={Math.round(draftLayout.globalScale * 100)}
                  onChange={(e) =>
                    setDraftLayout((prev) => ({ ...prev, globalScale: Number(e.target.value) / 100 }))
                  }
                  className="w-20 accent-[#38bdf8] cursor-pointer"
                />
              </label>

              <button
                type="button"
                data-layout-ghost-toggle="true"
                data-ui-interactive="true"
                aria-pressed={draftLayout.ghostEffect}
                onClick={() =>
                  setDraftLayout((prev) => ({ ...prev, ghostEffect: !prev.ghostEffect }))
                }
                className={`cut-corner-sm px-3 py-1.5 font-mono-hud text-[10.5px] font-bold uppercase cursor-pointer border ${
                  draftLayout.ghostEffect
                    ? 'bg-[#1d1030] text-[#f5d0fe] border-[#e879f9]/70 shadow-[0_0_14px_rgba(232,121,249,0.3)]'
                    : 'bg-[#1a1430] text-[#9d91b5] border-white/15'
                }`}
              >
                GHOST EFFECT: {draftLayout.ghostEffect ? 'ON' : 'OFF'}
              </button>

              {draftLayout.ghostEffect && (
                <label className="flex items-center gap-2 font-mono-hud text-[10px] text-[#f5d0fe]">
                  <span>GHOST {Math.round(draftLayout.ghostIntensity * 100)}%</span>
                  <input
                    type="range"
                    data-ghost-intensity-slider="true"
                    aria-label="Ghost effect intensity"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(draftLayout.ghostIntensity * 100)}
                    onChange={(e) =>
                      setDraftLayout((prev) => ({
                        ...prev,
                        ghostIntensity: Number(e.target.value) / 100,
                      }))
                    }
                    className="w-20 accent-[#e879f9] cursor-pointer"
                  />
                </label>
              )}

              <label className="flex items-center gap-2 font-mono-hud text-[10px] text-[#fde68a]">
                <span>
                  {MOBILE_SLOT_LABELS[selectedSlot]} {Math.round(draftLayout.slots[selectedSlot].scale * 100)}%
                </span>
                <input
                  type="range"
                  data-slot-scale-slider="true"
                  min={65}
                  max={150}
                  step={5}
                  value={Math.round(draftLayout.slots[selectedSlot].scale * 100)}
                  onChange={(e) => {
                    const nextScale = Number(e.target.value) / 100;
                    setDraftLayout((prev) => ({
                      ...prev,
                      slots: {
                        ...prev.slots,
                        [selectedSlot]: { ...prev.slots[selectedSlot], scale: nextScale },
                      },
                    }));
                  }}
                  className="w-20 accent-[#a855f7] cursor-pointer"
                />
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-layout-reset="true"
                data-ui-interactive="true"
                onClick={() => {
                  const def = computeDefaultMobileHudLayout();
                  setDraftLayout(def);
                  onResetMobileHudLayout();
                }}
                className="cut-corner-sm bg-[#21193a] hover:bg-[#312454] border border-white/15 px-3 py-1.5 font-mono-hud text-[10px] font-bold text-[#fda4af] uppercase cursor-pointer"
              >
                RESET DEFAULT
              </button>
              <button
                type="button"
                data-layout-cancel="true"
                data-ui-interactive="true"
                onClick={onCloseHudLayoutEditor}
                className="cut-corner-sm bg-[#1c1530] hover:bg-[#2c214a] border border-white/15 px-3 py-1.5 font-mono-hud text-[10px] font-bold text-white uppercase cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                data-layout-save="true"
                data-ui-interactive="true"
                onClick={() => {
                  onUpdateMobileHudLayout(draftLayout);
                  onCloseHudLayoutEditor();
                }}
                className="cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] px-3.5 py-1.5 font-mono-hud text-[10px] font-bold text-white uppercase cursor-pointer"
              >
                SAVE &amp; CLOSE
              </button>
            </div>
          </div>

          <div className="mt-2 text-center font-mono-hud text-[10px] tracking-[0.16em] text-[#c4b5fd] uppercase">
            DRAG ANY BUTTON OR STICK ANYWHERE · TAP TO SELECT &amp; RESIZE
          </div>

          {/* Draggable Ghost Control Slots */}
          {(Object.keys(draftLayout.slots) as MobileButtonId[]).filter((slotId) => slotId !== 'swing').map((slotId) => {
            const slot = draftLayout.slots[slotId];
            const isSel = selectedSlot === slotId;
            const isMove = slotId === 'movement';
            return (
              <div
                key={slotId}
                data-editor-slot={slotId}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSelectedSlot(slotId);
                  dragSlotRef.current = { id: slotId, pointerId: e.pointerId };
                }}
                style={{
                  left: `${slot.xPct}%`,
                  top: `${slot.yPct}%`,
                  transform: `translate(-50%, -50%) scale(${slot.scale * draftLayout.globalScale})`,
                  touchAction: 'none',
                }}
                className={`cel-ghost-preview fixed cursor-grab active:cursor-grabbing flex flex-col items-center justify-center font-mono-hud font-bold text-center ${
                  isMove
                    ? 'w-[124px] h-[124px] sm:w-[138px] sm:h-[138px] rounded-full text-[10px] sm:text-[11px]'
                    : slotId === 'jump'
                      ? 'w-11 h-12 sm:w-12 sm:h-14 text-[8.5px]'
                      : 'w-11 h-10 sm:w-12 sm:h-11 text-[8.5px]'
                } ${
                  isSel
                    ? 'bg-[#a855f7]/80 border-2 border-[#fde68a] text-white shadow-[0_0_20px_rgba(253,230,138,0.65)]'
                    : 'bg-[#171129]/85 border border-[#38bdf8]/65 text-[#e9d5ff]'
                }`}
              >
                <span>{MOBILE_SLOT_LABELS[slotId]}</span>
                {isMove && (
                  <span className="text-[8.5px] text-[#7dd3fc] mt-1 uppercase">
                    {draftLayout.movementMode.replace('_', ' ')}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ===================================================================
          BOTTOM-RIGHT COMPACT MODE & LIVE REBOUND KEY HINTS (ZERO DOCK OVERLAP)
          =================================================================== */}
      {!showMobileControls && (showHintsHud || hud.isSonicBoom) && (
        <div
          data-hud-hints="true"
          data-hud-widget="hints"
          data-hud-hidden={showHintsHud ? 'false' : 'true'}
          className={`fixed right-4 hidden xl:flex flex-col items-end gap-1.5 ${
            hud.inSpace || hud.darkCelActive || hud.shadowCelActive ? 'bottom-[86px] 2xl:bottom-4' : 'bottom-4'
          }`}
        >
          {hud.isSonicBoom && (
            <div className="bg-[#ff244c] cut-corner-sm px-3 py-1 font-display font-extrabold italic text-sm tracking-[0.2em] text-white">
              SUPERSONIC SLIPSTREAM
            </div>
          )}
          {showHintsHud && (
            <div className="villain-panel cut-corner-sm px-3 py-1.5 font-mono-hud text-[9.5px] leading-relaxed tracking-[0.1em] text-[#cfc5e3] text-right max-w-[330px]">
              {useSpacePowerLabels ? (
                <>
                  <div>LMB PUNCH · {laserLbl} CARVE · HOLD {superLbl} SPLIT · {tkLbl} TK</div>
                  <div>
                    1 HOLE · 2 NOVA · 3 MOON · {formatKeybindLabel(hud.keybinds.warp)} WARP · B EARTH POWERS
                  </div>
                </>
              ) : (
                <>
                  <div>
                    HOLD {jumpLbl} JUMP · HOLD {parryLbl} HEAL · {hud.darkCelActive || hud.shadowCelActive ? `${tkLbl} TK · ` : ''}RMB SWING
                  </div>
                  <div>
                    {laserLbl} LASER · HOLD {superLbl} BEAM · {hijackLbl} ACT/HIJACK{hud.inSpace ? ` · ${formatKeybindLabel(hud.keybinds.warp)} WARP · B SPACE POWERS` : ''}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

