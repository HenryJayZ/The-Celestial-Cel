import {
  BossMechanicPhase,
  CelestialForm,
  CityDistrictId,
  DailyBountyCategory,
  DailyBountyState,
  DailyBountyTask,
  DEFAULT_KEYBINDS,
  DifficultyMode,
  DistrictId,
  EarthZoneMode,
  EnemyKind,
  GraphicsSettings,
  HudAlwaysShowMap,
  HudWidgetId,
  MissionDef,
  MobileButtonId,
  MobileControlsMode,
  MobileHudLayout,
  QualityPreset,
  SaveData,
  ScreenOrientationMode,
  SpacePlanetLabel,
  UpgradeState,
  VillainMissionDef,
} from './types';

export const HUD_WIDGET_IDS: HudWidgetId[] = [
  'vitals',
  'powers',
  'minimap',
  'mission',
  'heat',
  'spaceBar',
  'spaceLabels',
  'hints',
  'fps',
];

export const DEFAULT_HUD_ALWAYS_SHOW: HudAlwaysShowMap = {
  vitals: false,
  powers: false,
  minimap: false,
  mission: false,
  heat: false,
  spaceBar: false,
  spaceLabels: false,
  hints: false,
  fps: false,
};

export function sanitizeHudAlwaysShow(
  raw?: Partial<Record<HudWidgetId, unknown>> | null,
): HudAlwaysShowMap {
  const out: HudAlwaysShowMap = { ...DEFAULT_HUD_ALWAYS_SHOW };
  if (!raw || typeof raw !== 'object') return out;
  for (const id of HUD_WIDGET_IDS) {
    if (typeof raw[id] === 'boolean') {
      out[id] = raw[id];
    }
  }
  return out;
}

export function isHudWidgetVisible(params: {
  widget: HudWidgetId;
  autoHideHud: boolean;
  alwaysShow: HudAlwaysShowMap;
  nowMs: number;
  wokeUntilMs: number;
  persistentActive?: boolean;
}): boolean {
  if (!params.autoHideHud) return true;
  if (params.alwaysShow[params.widget]) return true;
  if (params.persistentActive) return true;
  return params.nowMs < params.wokeUntilMs;
}

export interface RoadSurface {
  y: number;
  pitchX: number; // slope rotation around X (for North/South roads)
  pitchZ: number; // slope rotation around Z (for East/West roads)
  onBridge: boolean;
  onLand: boolean;
  surfaceType: 'asphalt' | 'bridge' | 'sand' | 'grass' | 'water';
}

export interface BridgeSpec {
  id: string;
  axis: 'x' | 'z';
  halfWidth: number;
  startCoord: number;   // foot of ramp A (y = 0)
  deckStart: number;    // start of flat deck (y = deckY)
  deckEnd: number;      // end of flat deck (y = deckY)
  endCoord: number;     // foot of ramp B (y = 0)
  deckY: number;
  centerCross: number;  // coordinate on perpendicular axis
}

export const BRIDGES: BridgeSpec[] = [
  {
    id: 'east_vice_causeway',
    axis: 'x',
    halfWidth: 14,
    startCoord: 220,
    deckStart: 270,
    deckEnd: 330,
    endCoord: 380,
    deckY: 16,
    centerCross: 0,
  },
  {
    id: 'west_oakwood_arch',
    axis: 'x',
    halfWidth: 14,
    startCoord: -380,
    deckStart: -330,
    deckEnd: -270,
    endCoord: -220,
    deckY: 16,
    centerCross: 0,
  },
  {
    id: 'south_harbor_suspension',
    axis: 'z',
    halfWidth: 15,
    startCoord: 220,
    deckStart: 274,
    deckEnd: 326,
    endCoord: 380,
    deckY: 22,
    centerCross: 0,
  },
  {
    id: 'north_oldtown_bridge',
    axis: 'z',
    halfWidth: 14,
    startCoord: -380,
    deckStart: -330,
    deckEnd: -270,
    endCoord: -220,
    deckY: 16,
    centerCross: 0,
  },
];

export const ISLAND_BOUNDS = {
  midtown: { minX: -248, maxX: 248, minZ: -248, maxZ: 248 },
  vice: { minX: 350, maxX: 670, minZ: -225, maxZ: 225 },
  oakwood: { minX: -670, maxX: -350, minZ: -225, maxZ: 225 },
  harbor: { minX: -230, maxX: 230, minZ: 350, maxZ: 620 },
  oldtown: { minX: -240, maxX: 240, minZ: -670, maxZ: -350 },
} as const;

export const OCEAN_SURFACE_Y = -3.8;

/**
 * Deterministic PRNG (Mulberry32) for repeatable city layout & tests.
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Smoothstep cosine ramp height & derivative for seamless bridge approaches.
 * Returns { y, dyDc } where dyDc = d(height)/d(coordAlongBridge).
 */
export function evalBridgeProfile(spec: BridgeSpec, c: number): { y: number; dyDc: number } | null {
  if (c < spec.startCoord || c > spec.endCoord) return null;

  if (c >= spec.deckStart && c <= spec.deckEnd) {
    return { y: spec.deckY, dyDc: 0 };
  }

  if (c < spec.deckStart) {
    const len = spec.deckStart - spec.startCoord;
    const u = (c - spec.startCoord) / len; // 0..1
    const y = spec.deckY * 0.5 * (1 - Math.cos(Math.PI * u));
    const dyDc = (spec.deckY * 0.5 * Math.PI * Math.sin(Math.PI * u)) / len;
    return { y, dyDc };
  }

  const len = spec.endCoord - spec.deckEnd;
  const u = (c - spec.deckEnd) / len; // 0..1
  const y = spec.deckY * 0.5 * (1 + Math.cos(Math.PI * u));
  const dyDc = -(spec.deckY * 0.5 * Math.PI * Math.sin(Math.PI * u)) / len;
  return { y, dyDc };
}

/**
 * Organic rolling terrain height evaluator for non-square GTA III / Vice City geography:
 * - Rolling verdant hills in Oakwood Parklands & Midtown Coastal Headlands
 * - Smoothly flattens to y = 0 along all paved avenues, intersections, and building lots
 */
export function getTerrainHeight(x: number, z: number): number {
  // Smoothly flatten near Midtown avenues & downtown core
  if (
    x >= ISLAND_BOUNDS.midtown.minX && x <= ISLAND_BOUNDS.midtown.maxX &&
    z >= ISLAND_BOUNDS.midtown.minZ && z <= ISLAND_BOUNDS.midtown.maxZ
  ) {
    // Organic rolling Celestial Park hills in Midtown outer corners away from main roads
    const roadDistX = Math.min(Math.abs(x), Math.abs(x - 120), Math.abs(x + 120));
    const roadDistZ = Math.min(Math.abs(z), Math.abs(z - 120), Math.abs(z + 120));
    const clearOfRoads = Math.max(0, Math.min(1, (Math.min(roadDistX, roadDistZ) - 18) / 24));
    // Park headland mounds near north-west & north-east waterfront
    const parkMask = z < -155 ? Math.min(1, (-155 - z) / 38) : 0;
    const hill = (Math.sin(x * 0.038) * Math.cos(z * 0.042) * 0.5 + 0.5) * 6.5;
    return hill * clearOfRoads * parkMask;
  }

  // Oakwood Hills rolling suburban terrain (smoothly flattened along main roads X=-420, -560 & Z=0)
  if (
    x >= ISLAND_BOUNDS.oakwood.minX && x <= ISLAND_BOUNDS.oakwood.maxX &&
    z >= ISLAND_BOUNDS.oakwood.minZ && z <= ISLAND_BOUNDS.oakwood.maxZ
  ) {
    const roadDistX = Math.min(Math.abs(x + 420), Math.abs(x + 560));
    const roadDistZ = Math.abs(z);
    const roadBlend = Math.max(0, Math.min(1, (Math.min(roadDistX, roadDistZ) - 16) / 28));
    const edgeDist = Math.min(
      x - ISLAND_BOUNDS.oakwood.minX,
      ISLAND_BOUNDS.oakwood.maxX - x,
      z - ISLAND_BOUNDS.oakwood.minZ,
      ISLAND_BOUNDS.oakwood.maxZ - z,
    );
    const coastBlend = Math.max(0, Math.min(1, edgeDist / 26));
    const rawHill =
      1.6 +
      (Math.sin(x * 0.024 + 0.8) * Math.cos(z * 0.026) * 0.5 + 0.5) * 6.8 +
      (Math.sin((x + z) * 0.045) * 0.5 + 0.5) * 2.1;
    return rawHill * roadBlend * coastBlend;
  }

  return 0;
}

/**
 * Unified road & terrain height/slope evaluator used by vehicles, pedestrians,
 * bridges, and player physics so vehicles sit flush on every bridge ramp and hill.
 */
export function getRoadSurface(x: number, z: number): RoadSurface {
  // Check bridges first — bridges sit cleanly above water and meet island roads at y = 0.
  for (let i = 0; i < BRIDGES.length; i++) {
    const b = BRIDGES[i];
    const cross = b.axis === 'x' ? z - b.centerCross : x - b.centerCross;
    if (Math.abs(cross) <= b.halfWidth) {
      const coord = b.axis === 'x' ? x : z;
      const prof = evalBridgeProfile(b, coord);
      if (prof) {
        const slopeAngle = Math.atan(prof.dyDc);
        return {
          y: prof.y,
          pitchX: b.axis === 'z' ? -slopeAngle : 0,
          pitchZ: b.axis === 'x' ? slopeAngle : 0,
          onBridge: true,
          onLand: true,
          surfaceType: 'bridge',
        };
      }
    }
  }

  // Island ground planes + sculpted hills
  if (
    x >= ISLAND_BOUNDS.midtown.minX && x <= ISLAND_BOUNDS.midtown.maxX &&
    z >= ISLAND_BOUNDS.midtown.minZ && z <= ISLAND_BOUNDS.midtown.maxZ
  ) {
    const y = getTerrainHeight(x, z);
    return {
      y,
      pitchX: 0,
      pitchZ: 0,
      onBridge: false,
      onLand: true,
      surfaceType: y > 0.25 ? 'grass' : 'asphalt',
    };
  }

  if (
    x >= ISLAND_BOUNDS.vice.minX && x <= ISLAND_BOUNDS.vice.maxX &&
    z >= ISLAND_BOUNDS.vice.minZ && z <= ISLAND_BOUNDS.vice.maxZ
  ) {
    // Organic sinuous sandy coastline curving east of x = 612..624
    const beachStart = 616 + Math.sin(z * 0.022) * 8;
    if (x > beachStart) {
      const u = Math.min(1, (x - beachStart) / 54);
      const y = -u * 3.4;
      return {
        y,
        pitchX: 0,
        pitchZ: -Math.atan(3.4 / 54),
        onBridge: false,
        onLand: true,
        surfaceType: 'sand',
      };
    }
    return { y: 0, pitchX: 0, pitchZ: 0, onBridge: false, onLand: true, surfaceType: 'asphalt' };
  }

  if (
    x >= ISLAND_BOUNDS.oakwood.minX && x <= ISLAND_BOUNDS.oakwood.maxX &&
    z >= ISLAND_BOUNDS.oakwood.minZ && z <= ISLAND_BOUNDS.oakwood.maxZ
  ) {
    const y = getTerrainHeight(x, z);
    return { y, pitchX: 0, pitchZ: 0, onBridge: false, onLand: true, surfaceType: 'grass' };
  }

  if (
    x >= ISLAND_BOUNDS.harbor.minX && x <= ISLAND_BOUNDS.harbor.maxX &&
    z >= ISLAND_BOUNDS.harbor.minZ && z <= ISLAND_BOUNDS.harbor.maxZ
  ) {
    return { y: 0, pitchX: 0, pitchZ: 0, onBridge: false, onLand: true, surfaceType: 'asphalt' };
  }

  if (
    x >= ISLAND_BOUNDS.oldtown.minX && x <= ISLAND_BOUNDS.oldtown.maxX &&
    z >= ISLAND_BOUNDS.oldtown.minZ && z <= ISLAND_BOUNDS.oldtown.maxZ
  ) {
    const inFields = x < -176 || x > 176 || z < -612;
    return {
      y: 0,
      pitchX: 0,
      pitchZ: 0,
      onBridge: false,
      onLand: true,
      surfaceType: inFields ? 'grass' : 'asphalt',
    };
  }

  return {
    y: OCEAN_SURFACE_Y,
    pitchX: 0,
    pitchZ: 0,
    onBridge: false,
    onLand: false,
    surfaceType: 'water',
  };
}

export function getDistrictAt(x: number, z: number): DistrictId {
  if (
    x >= ISLAND_BOUNDS.vice.minX - 45 && x <= ISLAND_BOUNDS.vice.maxX + 45 &&
    z >= ISLAND_BOUNDS.vice.minZ - 35 && z <= ISLAND_BOUNDS.vice.maxZ + 35
  ) {
    return 'SOLARIS STRIP';
  }
  if (
    x >= ISLAND_BOUNDS.oakwood.minX - 45 && x <= ISLAND_BOUNDS.oakwood.maxX + 45 &&
    z >= ISLAND_BOUNDS.oakwood.minZ - 35 && z <= ISLAND_BOUNDS.oakwood.maxZ + 35
  ) {
    return 'VERDANT HILLS';
  }
  if (
    x >= ISLAND_BOUNDS.harbor.minX - 35 && x <= ISLAND_BOUNDS.harbor.maxX + 35 &&
    z >= ISLAND_BOUNDS.harbor.minZ - 45 && z <= ISLAND_BOUNDS.harbor.maxZ + 45
  ) {
    return 'IRONPORT DOCKS';
  }
  if (
    x >= ISLAND_BOUNDS.oldtown.minX - 35 && x <= ISLAND_BOUNDS.oldtown.maxX + 35 &&
    z >= ISLAND_BOUNDS.oldtown.minZ - 35 && z <= ISLAND_BOUNDS.oldtown.maxZ + 45
  ) {
    return 'LANTERN WARD';
  }
  if (
    x >= ISLAND_BOUNDS.midtown.minX - 30 && x <= ISLAND_BOUNDS.midtown.maxX + 30 &&
    z >= ISLAND_BOUNDS.midtown.minZ - 30 && z <= ISLAND_BOUNDS.midtown.maxZ + 30
  ) {
    return 'APEX CORE';
  }
  return 'OCEAN';
}

const CORE_MISSIONS: MissionDef[] = [
  {
    id: 'midtown_titan',
    chapter: 1,
    title: 'CH.1 · BREAK THE AEGIS TITAN',
    district: 'APEX CORE',
    briefing: 'Hero Division deployed the Titan Breaker mech on Apex Plaza. Melt its front shield with Laser Eyes [E] or flank behind it to shatter its reactor.',
    storyLog: 'Act I: After breaking containment beneath Horizon Grand Citadel, Cel claims Apex Boulevard. Director Vance scrambles Aegis Titan-09 to wall off the central avenues.',
    weaknessHint: 'FRONT SHIELD · Melt with Laser Eyes [E] or Flank / Smash [2]',
    bossKind: 'boss_titan',
    bossName: 'AEGIS TITAN-09',
    spawnX: 0,
    spawnZ: -95,
    rewardScore: 4500,
    completed: false,
  },
  {
    id: 'vice_valkyrie',
    chapter: 2,
    title: 'CH.2 · BURN THE SOLARIS VALKYRIE',
    district: 'SOLARIS STRIP',
    briefing: 'Strike Gunship Valkyrie patrols the Solaris Boardwalk. Fly up [R] and slice its twin turbines with Laser Eyes [E] or Whip [1].',
    storyLog: 'Act I: Word of Apex Core\'s collapse reaches the coastal syndicates. The aerial Valkyrie Harpy locks down Solaris Strip to keep Cel off the eastern towers.',
    weaknessHint: 'AERIAL GUNSHIP · Ground with Laser Eyes [E] or Whip [1]',
    bossKind: 'boss_valkyrie',
    bossName: 'VALKYRIE HARPY',
    spawnX: 490,
    spawnZ: 0,
    rewardScore: 5500,
    completed: false,
  },
  {
    id: 'oakwood_behemoth',
    chapter: 3,
    title: 'CH.3 · CRUSH APEX BEHEMOTH',
    district: 'VERDANT HILLS',
    briefing: 'The Vanguard Juggernaut locked down Verdant Hills. Parry [F] its blue charge telegraph or unleash Smash [2] to stagger its armor.',
    storyLog: 'Act I: Evacuation sirens wail over Verdant Ridge as Vanguard deploys its living siege engine—the armored Behemoth—to hold the western bridgehead.',
    weaknessHint: 'HEAVY ARMOR · Parry [F] blue charge or stagger with Smash [2]',
    bossKind: 'boss_behemoth',
    bossName: 'VANGUARD BEHEMOTH',
    spawnX: -485,
    spawnZ: 0,
    rewardScore: 6000,
    completed: false,
  },
  {
    id: 'harbor_eclipse',
    chapter: 4,
    title: 'CH.4 · CONQUER IRONPORT REACTOR',
    district: 'IRONPORT DOCKS',
    briefing: 'Eclipse Core shields the Ironport Terminal. Destroy its 3 outer energy pylons with Laser Eyes [E] to expose the core and seize the docks.',
    storyLog: 'Act I: The city\'s emergency grid reroutes through Ironport Terminal. Shattering Eclipse Vortex\'s outer pylons cuts the Coalition\'s supply line permanently.',
    weaknessHint: 'PYLON SHIELD · Destroy all 3 orbiting Pylons first',
    bossKind: 'boss_eclipse',
    bossName: 'ECLIPSE VORTEX',
    spawnX: 0,
    spawnZ: 485,
    rewardScore: 8000,
    completed: false,
  },
  {
    id: 'oldtown_oni',
    chapter: 5,
    title: 'CH.5 · SLAY THE CRIMSON ONI',
    district: 'LANTERN WARD',
    briefing: 'Ancient guardian Crimson Shogun Oni awakens at Crimson Lotus Sanctuary. Its Mirror Armor deflects Laser Eyes—break it with Melee, Smash [2], Whip [1], or Parry [F]!',
    storyLog: 'Act I: Crossing the North Bridge into historic Lantern Ward, Cel disturbs the Crimson Shogun—a towering cyber-oni forged to counter optic heat weapons.',
    weaknessHint: 'MIRROR ARMOR (LASER IMMUNE) · Use Melee, Smash [2], Whip [1] or Parry [F]',
    bossKind: 'boss_oni',
    bossName: 'CRIMSON SHOGUN ONI',
    spawnX: 50,
    spawnZ: -522,
    rewardScore: 9000,
    completed: false,
  },
  {
    id: 'harbor_leviathan',
    chapter: 6,
    title: 'CH.6 · GROUND SKY LEVIATHAN',
    district: 'IRONPORT DOCKS',
    briefing: 'Bio-mechanical Sky Leviathan Rex circles the Ironport cranes! Its razor scales resist melee—shred its wings with Laser Eyes [E] and Whip [1].',
    storyLog: 'Act I: Desperate to stop Cel\'s ascension, Blackwatch unseals Project Leviathan from the deep-water drydock—a winged apex dragon dominating the skyline.',
    weaknessHint: 'RAZOR SCALES (MELEE RESIST) · Melt with Laser Eyes [E] & Whip [1]',
    bossKind: 'boss_leviathan',
    bossName: 'SKY LEVIATHAN REX',
    spawnX: 95,
    spawnZ: 515,
    rewardScore: 10500,
    completed: false,
  },
  {
    id: 'vice_phantom',
    chapter: 7,
    title: 'CH.7 · SHATTER NEON SERAPH',
    district: 'SOLARIS STRIP',
    briefing: 'Four-armed Neon Wraith Seraph phases through normal strikes & beams! Detonate Smash [2], Thorns [3], or a Perfect Parry [F] to collapse its phase cloak.',
    storyLog: 'Act I: In the neon haze of Solaris Strip North, the Syndicate\'s quantum assassin materializes between dimensions to hunt Cel at Mach speeds.',
    weaknessHint: 'PHASE CLOAK · Shatter with Smash [2], Thorns [3], or Parry [F]',
    bossKind: 'boss_phantom',
    bossName: 'NEON WRAITH SERAPH',
    spawnX: 530,
    spawnZ: -110,
    rewardScore: 12000,
    completed: false,
  },
  {
    id: 'midtown_overlord',
    chapter: 8,
    title: 'CH.8 · DETHRONE ARCHON ZERO',
    district: 'APEX CORE',
    briefing: 'Supreme Sovereign Archon Zero descends over Apex Core! Destroy its 4 golden pylons, then adapt to its rotating shield immunities to shatter the first Coalition cycle.',
    storyLog: 'Act I Climax: Archon Zero—the city\'s hidden celestial warden—unveils its four-halo core over Apex Core, triggering the global Five-Island War.',
    weaknessHint: '4 PYLONS + ADAPTIVE SHIELD · Watch phase banner & switch powers!',
    bossKind: 'boss_overlord',
    bossName: 'ARCHON ZERO',
    spawnX: 0,
    spawnZ: -185,
    rewardScore: 14000,
    completed: false,
  },
];

interface ExtraConquestSpec {
  id: string;
  title: string;
  district: Exclude<DistrictId, 'OCEAN' | 'STRATOSPHERE' | 'DEEP SPACE'>;
  bossKind: Extract<MissionDef['bossKind'], `boss_${string}`>;
  bossName: string;
  spawnX: number;
  spawnZ: number;
  actLabel: string;
  storyBeat: string;
}

const EXTRA_CONQUEST_SPECS: ExtraConquestSpec[] = [
  // Act I Finale (Ch 9-10)
  { id: 'c09_oldtown_titan', title: 'BREACH NORTH GATE TITAN', district: 'LANTERN WARD', bossKind: 'boss_titan', bossName: 'BASTION TITAN-12', spawnX: 0, spawnZ: -450, actLabel: 'Act I', storyBeat: 'Blackwatch barricades the Lantern Bridgehead behind a reinforced Bastion Titan to seal Cel out of the northern arcades.' },
  { id: 'c10_oakwood_valkyrie', title: 'INTERCEPT RIDGE VALKYRIE', district: 'VERDANT HILLS', bossKind: 'boss_valkyrie', bossName: 'SOLAR HARPY PRIME', spawnX: -480, spawnZ: -110, actLabel: 'Act I Finale', storyBeat: 'Solar Harpy Prime sweeps the Verdant skyline with orbital spotlights—bring it down to close Act I.' },

  // Act II: Syndicate Reckoning (Ch 11-20)
  { id: 'c11_vice_oni', title: 'DUEL THE NEON RONIN', district: 'SOLARIS STRIP', bossKind: 'boss_oni', bossName: 'CHROME SHOGUN MK-II', spawnX: 465, spawnZ: 105, actLabel: 'Act II', storyBeat: 'The Solaris Syndicate hires Chrome Shogun Mk-II, coated in reflective titanium mirrors impervious to optic beams.' },
  { id: 'c12_midtown_behemoth', title: 'WRECK APEX AVE SIEGE', district: 'APEX CORE', bossKind: 'boss_behemoth', bossName: 'IRONCLAD JUGGERNAUT', spawnX: 115, spawnZ: 45, actLabel: 'Act II', storyBeat: 'An Ironclad Juggernaut stomps down East Apex Avenue crushing traffic in its path to bait Cel into an ambush.' },
  { id: 'c13_oldtown_leviathan', title: 'HUNT THE SANCTUARY DRAGON', district: 'LANTERN WARD', bossKind: 'boss_leviathan', bossName: 'JADE LEVIATHAN', spawnX: -85, spawnZ: -510, actLabel: 'Act II', storyBeat: 'Drawn by the ancient ley lines beneath Lantern Ward, the Jade Leviathan coils above the western shophouse roofs.' },
  { id: 'c14_harbor_phantom', title: 'EXORCISE DOCKYARD WRAITH', district: 'IRONPORT DOCKS', bossKind: 'boss_phantom', bossName: 'SPECTER SERAPH-04', spawnX: -95, spawnZ: 470, actLabel: 'Act II', storyBeat: 'Containers vanish in purple lightning along West Pier as Specter Seraph-04 stalks Cel from between dimensions.' },
  { id: 'c15_oakwood_eclipse', title: 'SHATTER HILLSIDE RELAY', district: 'VERDANT HILLS', bossKind: 'boss_eclipse', bossName: 'SOLARIS VORTEX', spawnX: -540, spawnZ: 115, actLabel: 'Act II', storyBeat: 'Coalition engineers erect a tri-pylon relay atop Verdant South to jam Cel\'s energy field.' },
  { id: 'c16_vice_titan', title: 'COLLAPSE BOARDWALK WALL', district: 'SOLARIS STRIP', bossKind: 'boss_titan', bossName: 'CASINO AEGIS-X', spawnX: 550, spawnZ: -25, actLabel: 'Act II', storyBeat: 'Casino Aegis-X plants its blast shield across the beachfront promenade to protect the Syndicate vault convoy.' },
  { id: 'c17_midtown_phantom', title: 'AMBUSH AT GLASS SPIRE', district: 'APEX CORE', bossKind: 'boss_phantom', bossName: 'MIRAGE SERAPH', spawnX: -115, spawnZ: -85, actLabel: 'Act II', storyBeat: 'Mirage Seraph weaves through Apex Core\'s glass corridors, forcing shockwave counters to expose its physical form.' },
  { id: 'c18_oldtown_behemoth', title: 'SMASH NIGHT MARKET BRUTE', district: 'LANTERN WARD', bossKind: 'boss_behemoth', bossName: 'PAGODA GOLIATH', spawnX: 115, spawnZ: -480, actLabel: 'Act II', storyBeat: 'Pagoda Goliath storms East Lantern Ward with seismic gauntlets—parry its blue bull-rush to topple the giant.' },
  { id: 'c19_harbor_valkyrie', title: 'DOWN THE PORT GUNSHIP', district: 'IRONPORT DOCKS', bossKind: 'boss_valkyrie', bossName: 'TEMPEST VALKYRIE', spawnX: 85, spawnZ: 430, actLabel: 'Act II', storyBeat: 'Tempest Valkyrie rains missile salvos over the Ironport cranes while coordinating naval radar sweeps.' },
  { id: 'c20_vice_overlord', title: 'USURP THE SOLARIS ARCHON', district: 'SOLARIS STRIP', bossKind: 'boss_overlord', bossName: 'ARCHON SYNDICATE', spawnX: 500, spawnZ: 120, actLabel: 'Act II Finale', storyBeat: 'The Syndicate activates its captured Archon chassis over Solaris Strip South—shatter all four golden pylons to end Act II!' },

  // Act III: Five-Island Siege (Ch 21-30)
  { id: 'c21_midtown_oni', title: 'SUNDER APEX SHOGUN', district: 'APEX CORE', bossKind: 'boss_oni', bossName: 'OBSIDIAN ONI', spawnX: -105, spawnZ: 95, actLabel: 'Act III', storyBeat: 'Act III begins as five coalition warlords invade simultaneously—starting with the laser-proof Obsidian Oni.' },
  { id: 'c22_oakwood_leviathan', title: 'CLIP THE RIDGE WYVERN', district: 'VERDANT HILLS', bossKind: 'boss_leviathan', bossName: 'APEX SKY DRAKE', spawnX: -430, spawnZ: -130, actLabel: 'Act III', storyBeat: 'Apex Sky Drake dives over Verdant Hills, daring Cel into an aerial Laser Eyes dogfight.' },
  { id: 'c23_harbor_titan', title: 'CRACK DRYDOCK TITAN', district: 'IRONPORT DOCKS', bossKind: 'boss_titan', bossName: 'IRON HULL TITAN', spawnX: -105, spawnZ: 540, actLabel: 'Act III', storyBeat: 'Iron Hull Titan fortifies the southern tanker berths with naval-grade directional plating.' },
  { id: 'c24_oldtown_phantom', title: 'BANISH LANTERN PHANTOM', district: 'LANTERN WARD', bossKind: 'boss_phantom', bossName: 'KITSUNE WRAITH', spawnX: -110, spawnZ: -555, actLabel: 'Act III', storyBeat: 'Beneath Lantern Ward\'s glowing paper lanterns, Kitsune Wraith flickers across rooftops at supersonic speed.' },
  { id: 'c25_vice_behemoth', title: 'LEVEL PALM BOULEVARD', district: 'SOLARIS STRIP', bossKind: 'boss_behemoth', bossName: 'NEON COLOSSUS', spawnX: 430, spawnZ: -110, actLabel: 'Act III', storyBeat: 'Neon Colossus tears up Palm Boulevard throwing vehicles—counter its blue charge to split its armor.' },
  { id: 'c26_midtown_eclipse', title: 'BLACKOUT CORE REACTOR', district: 'APEX CORE', bossKind: 'boss_eclipse', bossName: 'HYPERION VORTEX', spawnX: 115, spawnZ: -115, actLabel: 'Act III', storyBeat: 'Hyperion Vortex deploys three plasma pylons in Northeast Apex Core to drain the district power grid.' },
  { id: 'c27_oldtown_valkyrie', title: 'PURGE NORTH SKIES', district: 'LANTERN WARD', bossKind: 'boss_valkyrie', bossName: 'CRIMSON HARPY-9', spawnX: 105, spawnZ: -560, actLabel: 'Act III', storyBeat: 'Crimson Harpy-9 sweeps over the Crimson Lotus Sanctuary roof with twin rotary autocannons.' },
  { id: 'c28_oakwood_oni', title: 'BREAK THE HILL WARLORD', district: 'VERDANT HILLS', bossKind: 'boss_oni', bossName: 'SHOGUN VANGUARD', spawnX: -545, spawnZ: -55, actLabel: 'Act III', storyBeat: 'Shogun Vanguard patrols the Verdant cul-de-sacs with twin thermal katanas and mirror-plated pauldrons.' },
  { id: 'c29_harbor_behemoth', title: 'SINK THE DOCK BREAKER', district: 'IRONPORT DOCKS', bossKind: 'boss_behemoth', bossName: 'KRAKEN JUGGERNAUT', spawnX: 105, spawnZ: 545, actLabel: 'Act III', storyBeat: 'Kraken Juggernaut anchors the east cargo yard, smashing containers to bury Cel in rubble.' },
  { id: 'c30_oldtown_overlord', title: 'OVERTHROW SANCTUARY ARCHON', district: 'LANTERN WARD', bossKind: 'boss_overlord', bossName: 'ARCHON IMPERIAL', spawnX: 45, spawnZ: -550, actLabel: 'Act III Finale', storyBeat: 'Archon Imperial descends directly above Crimson Lotus Plaza—conquer its adaptive shields to claim the North!' },

  // Act IV: Blackwatch Extinction (Ch 31-40)
  { id: 'c31_vice_leviathan', title: 'SCORCH COASTAL DRAGON', district: 'SOLARIS STRIP', bossKind: 'boss_leviathan', bossName: 'SOLAR LEVIATHAN', spawnX: 560, spawnZ: 70, actLabel: 'Act IV', storyBeat: 'Act IV unleashes Blackwatch\'s forbidden black-site monsters—Solar Leviathan ignites the Solaris coastline.' },
  { id: 'c32_midtown_valkyrie', title: 'SHRED APEX INTERCEPTOR', district: 'APEX CORE', bossKind: 'boss_valkyrie', bossName: 'VALKYRIE APEX-0', spawnX: -95, spawnZ: -165, actLabel: 'Act IV', storyBeat: 'Valkyrie Apex-0 locks down Apex Core\'s skyscraper canyons with high-altitude precision salvos.' },
  { id: 'c33_oakwood_phantom', title: 'SEVER HILLSIDE SPECTER', district: 'VERDANT HILLS', bossKind: 'boss_phantom', bossName: 'ECLIPSE WRAITH', spawnX: -460, spawnZ: 120, actLabel: 'Act IV', storyBeat: 'Eclipse Wraith turns Verdant Park into a distortion field—slam the earth to force it back into reality.' },
  { id: 'c34_harbor_oni', title: 'CONQUER IRON SHOGUN', district: 'IRONPORT DOCKS', bossKind: 'boss_oni', bossName: 'DREADNOUGHT ONI', spawnX: -10, spawnZ: 560, actLabel: 'Act IV', storyBeat: 'Dreadnought Oni guards the deep-sea terminal with heavy reflective shields forged from battleship hulls.' },
  { id: 'c35_oldtown_eclipse', title: 'DISMANTLE NORTH NEXUS', district: 'LANTERN WARD', bossKind: 'boss_eclipse', bossName: 'LOTUS VORTEX', spawnX: -115, spawnZ: -445, actLabel: 'Act IV', storyBeat: 'Lotus Vortex weaves three synchronized pylons across Lantern Ward\'s western arcade crossroads.' },
  { id: 'c36_vice_phantom', title: 'ERASE SYNTH SERAPH', district: 'SOLARIS STRIP', bossKind: 'boss_phantom', bossName: 'HYPER SERAPH-X', spawnX: 470, spawnZ: -145, actLabel: 'Act IV', storyBeat: 'Hyper Seraph-X darts between Solaris Strip billboards, striking faster than radar can track.' },
  { id: 'c37_midtown_leviathan', title: 'SLAY SKYLINE WYRM', district: 'APEX CORE', bossKind: 'boss_leviathan', bossName: 'CELESTIAL WYRM', spawnX: 95, spawnZ: -155, actLabel: 'Act IV', storyBeat: 'Celestial Wyrm coils around Apex Core\'s tallest glass towers—take flight and burn its armored wings.' },
  { id: 'c38_oakwood_titan', title: 'ANNIHILATE RIDGE TITAN', district: 'VERDANT HILLS', bossKind: 'boss_titan', bossName: 'OMEGA AEGIS-19', spawnX: -520, spawnZ: -10, actLabel: 'Act IV', storyBeat: 'Omega Aegis-19 leads Blackwatch\'s last armored battalion across Verdant Boulevard.' },
  { id: 'c39_harbor_leviathan', title: 'DROWN ABYSSAL REX', district: 'IRONPORT DOCKS', bossKind: 'boss_leviathan', bossName: 'ABYSSAL LEVIATHAN', spawnX: -90, spawnZ: 420, actLabel: 'Act IV', storyBeat: 'Abyssal Leviathan rises from the Ironport channel with twin plasma breath cannons.' },
  { id: 'c40_harbor_overlord', title: 'EXECUTION AT THE DOCKS', district: 'IRONPORT DOCKS', bossKind: 'boss_overlord', bossName: 'ARCHON DREADNOUGHT', spawnX: 0, spawnZ: 515, actLabel: 'Act IV Finale', storyBeat: 'Archon Dreadnought deploys over Ironport Central to stop Cel\'s final march—topple it to unlock Act V!' },

  // Act V: Celestial Ascension (Ch 41-55)
  { id: 'c41_oldtown_oni_omega', title: 'FALL OF THE BLOOD SHOGUN', district: 'LANTERN WARD', bossKind: 'boss_oni', bossName: 'BLOOD SHOGUN OMEGA', spawnX: 0, spawnZ: -545, actLabel: 'Act V', storyBeat: 'Only the apex immortals remain. Blood Shogun Omega challenges Cel to hand-to-hand combat in Lantern Ward.' },
  { id: 'c42_vice_eclipse_omega', title: 'MELT THE NEON SINGULARITY', district: 'SOLARIS STRIP', bossKind: 'boss_eclipse', bossName: 'SINGULARITY VORTEX', spawnX: 525, spawnZ: 15, actLabel: 'Act V', storyBeat: 'Singularity Vortex bends Solaris Strip\'s skyline light around three overcharged gravity pylons.' },
  { id: 'c43_oakwood_behemoth_omega', title: 'SHATTER TITANIC BEHEMOTH', district: 'VERDANT HILLS', bossKind: 'boss_behemoth', bossName: 'CATACLYSM BEHEMOTH', spawnX: -485, spawnZ: 60, actLabel: 'Act V', storyBeat: 'Cataclysm Behemoth fractures Verdant Hills\' roads with every step—perfect parries are your deadliest weapon.' },
  { id: 'c44_midtown_phantom_omega', title: 'DESTROY VOID SERAPH', district: 'APEX CORE', bossKind: 'boss_phantom', bossName: 'VOID SERAPH PRIME', spawnX: -115, spawnZ: 15, actLabel: 'Act V', storyBeat: 'Void Seraph Prime haunts West Apex Core, phasing instantly until shattered by Smash or Thorns.' },
  { id: 'c45_harbor_valkyrie_omega', title: 'BURN THE SKY EMPRESS', district: 'IRONPORT DOCKS', bossKind: 'boss_valkyrie', bossName: 'VALKYRIE EMPRESS', spawnX: 110, spawnZ: 465, actLabel: 'Act V', storyBeat: 'Valkyrie Empress commands the entire remaining fleet from above the eastern Ironport piers.' },
  { id: 'c46_oldtown_leviathan_omega', title: 'CONQUER ELDER DRAGON', district: 'LANTERN WARD', bossKind: 'boss_leviathan', bossName: 'ELDER SKY LEVIATHAN', spawnX: 120, spawnZ: -440, actLabel: 'Act V', storyBeat: 'The Elder Sky Leviathan unleashes crimson lightning over Lantern Ward\'s eastern fields—melt it from the clouds!' },
  { id: 'c47_vice_oni_omega', title: 'BREAK THE MIRROR SOVEREIGN', district: 'SOLARIS STRIP', bossKind: 'boss_oni', bossName: 'MIRROR SOVEREIGN ONI', spawnX: 445, spawnZ: 145, actLabel: 'Act V', storyBeat: 'Mirror Sovereign Oni reflects all laser heat into blazing shockwaves—crush it up close with raw supervillain might.' },
  { id: 'c48_oakwood_overlord', title: 'JUDGMENT ON VERDANT RIDGE', district: 'VERDANT HILLS', bossKind: 'boss_overlord', bossName: 'ARCHON SENTINEL', spawnX: -485, spawnZ: -95, actLabel: 'Act V', storyBeat: 'Archon Sentinel awakens on Verdant Ridge as a shield between Cel and total planetary rule.' },
  { id: 'c49_vice_overlord_omega', title: 'FALL OF THE GOLDEN ARCHON', district: 'SOLARIS STRIP', bossKind: 'boss_overlord', bossName: 'ARCHON SOLARIS', spawnX: 545, spawnZ: -125, actLabel: 'Act V', storyBeat: 'Archon Solaris blazes across Solaris Strip North—only a master of all powers can break its rotating immunities.' },
  { id: 'c50_citadel_siege', title: 'SIEGE OF HORIZON CITADEL', district: 'APEX CORE', bossKind: 'boss_titan', bossName: 'CITADEL WARDEN PRIME', spawnX: 68, spawnZ: -68, actLabel: 'Act V', storyBeat: 'Enter the multi-floor Horizon Grand Citadel atrium and crush Warden Prime guarding the upper vault stairs!' },
  { id: 'c51_outskirts_behemoth', title: 'TITAN OF THE OUTER RING', district: 'VERDANT HILLS', bossKind: 'boss_behemoth', bossName: 'VERDANT COLOSSUS EX', spawnX: -610, spawnZ: -160, actLabel: 'Act V', storyBeat: 'Deep in the Verdant outskirts, a prototype armored Colossus awakens among the hilltop villas.' },
  { id: 'c52_solaris_atrium_wraith', title: 'PHANTOM OF THE GRAND MALL', district: 'SOLARIS STRIP', bossKind: 'boss_phantom', bossName: 'ATRIUM WRAITH OMEGA', spawnX: 465, spawnZ: -68, actLabel: 'Act V', storyBeat: 'Storm the explorable Solaris Grand Atrium and banish the quantum phantom haunting its upper balconies!' },
  { id: 'c53_ironport_eclipse_ex', title: 'MELTDOWN AT OUTER PIER', district: 'IRONPORT DOCKS', bossKind: 'boss_eclipse', bossName: 'ABYSSAL CORE-X', spawnX: 175, spawnZ: 565, actLabel: 'Act V', storyBeat: 'An experimental tri-pylon reactor goes supercritical on the far outer cargo docks of Ironport.' },
  { id: 'c54_lantern_overlord_ex', title: 'CROWN OF THE NORTH ARCHON', district: 'LANTERN WARD', bossKind: 'boss_overlord', bossName: 'ARCHON CELESTIA', spawnX: -165, spawnZ: -600, actLabel: 'Act V', storyBeat: 'The penultimate celestial warden stands at the far outskirts of Lantern Ward—shatter its four halos to summon your mirror!' },
  { id: 'c55_midtown_celestial_god', title: 'MIRROR OF THE CELESTIAL', district: 'APEX CORE', bossKind: 'boss_shadow_cel', bossName: 'SHADOW CEL — MIRROR APEX', spawnX: 0, spawnZ: -140, actLabel: 'Act V — Grand Finale', storyBeat: 'Chapter 55 Grand Finale: A dark mirror clone with double your power awaits at Horizon Plaza. Defeat and absorb her to ascend into SHADOW CEL!' },
];

const BOSS_WEAKNESS_INTEL: Record<ExtraConquestSpec['bossKind'], { hint: string; briefing: string }> = {
  boss_titan: {
    hint: 'FRONT SHIELD · Melt with Laser Eyes [E] or Flank / Smash [2]',
    briefing: 'Armored Titan mech blocks frontal strikes. Melt its directional shield with Laser Eyes [E] or flank behind it.',
  },
  boss_valkyrie: {
    hint: 'AERIAL GUNSHIP · Ground with Laser Eyes [E] or Whip [1]',
    briefing: 'High-speed aerial strike gunship. Take flight [R] and shred its twin turbines with Laser Eyes [E] or Whip [1].',
  },
  boss_behemoth: {
    hint: 'HEAVY ARMOR · Parry [F] blue charge or stagger with Smash [2]',
    briefing: 'Colossal siege juggernaut. Time a Perfect Parry [F] on its blue charge or trigger Smash [2] to stagger its plating.',
  },
  boss_eclipse: {
    hint: 'PYLON SHIELD · Destroy all 3 orbiting Pylons first',
    briefing: 'Shielded plasma vortex. Shatter its 3 orbiting energy pylons with Laser Eyes [E] to expose the core.',
  },
  boss_oni: {
    hint: 'MIRROR ARMOR (LASER IMMUNE) · Use Melee, Smash [2], Whip [1] or Parry [F]',
    briefing: 'Mirror-plated cyber-oni completely reflects Laser Eyes! Break its guard with Melee, Smash [2], Whip [1], or Parry [F].',
  },
  boss_leviathan: {
    hint: 'RAZOR SCALES (MELEE RESIST) · Melt with Laser Eyes [E] & Whip [1]',
    briefing: 'Winged bio-mechanical dragon resists close melee. Burn its scales out of the sky with Laser Eyes [E] & Whip [1].',
  },
  boss_phantom: {
    hint: 'PHASE CLOAK · Shatter with Smash [2], Thorns [3], or Parry [F]',
    briefing: 'Four-armed quantum assassin phases through normal hits. Shatter its cloak with Smash [2], Thorns [3], or Parry [F].',
  },
  boss_overlord: {
    hint: '4 PYLONS + ADAPTIVE SHIELD · Watch phase banner & switch powers!',
    briefing: 'Apex Celestial Archon protected by 4 golden pylons and rotating power immunities. Destroy pylons then adapt to each phase!',
  },
  boss_shadow_cel: {
    hint: 'EQUAL-STRENGTH CLONE · Perfect Parry [F], Dodge [CTRL], & Clash with Super Beam [ALT]!',
    briefing: 'An exact dark mirror of Cel wielding twin crimson lasers, supersonic dashes, and seismic smashes. Reckless spam gets punished — parry, dodge, and counter!',
  },
  boss_singularity: {
    hint: 'EVENT HORIZON SOVEREIGN · Dodge gravity rifts [CTRL] & unleash Cosmic Hyper-Beam [ALT]!',
    briefing: 'Ruler of Cel’s Singularity event horizon. Overwhelm its gravitational shields with Dark Cel lasers, Hyper-Beam clashes, and Cosmic Smash.',
  },
};

export const MISSIONS: MissionDef[] = [
  ...CORE_MISSIONS,
  ...EXTRA_CONQUEST_SPECS.map((spec, idx): MissionDef => {
    const chapter = 9 + idx;
    const intel = BOSS_WEAKNESS_INTEL[spec.bossKind];
    return {
      id: spec.id,
      chapter,
      title: `CH.${chapter} · ${spec.title}`,
      district: spec.district,
      briefing: intel.briefing,
      storyLog: `${spec.actLabel}: ${spec.storyBeat}`,
      weaknessHint: intel.hint,
      bossKind: spec.bossKind,
      bossName: spec.bossName,
      spawnX: spec.spawnX,
      spawnZ: spec.spawnZ,
      rewardScore: 5500 + chapter * 950 + (chapter % 10 === 0 ? 6000 : 0),
      completed: false,
    };
  }),
];

export interface DamageInput {
  baseDamage: number;
  attackKind:
    | 'melee'
    | 'laser_eyes'
    | 'super_laser'
    | 'tendrils'
    | 'bio_slam'
    | 'devastator'
    | 'thrown_car'
    | 'parry_counter'
    | 'heli_missile';
  targetKind: EnemyKind;
  bossPhase: BossMechanicPhase;
  isFlanking: boolean;
  activePylons: number;
  upgrades: UpgradeState;
}

export interface DamageOutput {
  hpDamage: number;
  shieldDamage: number;
  staggerApplied: boolean;
  feedbackHint: string;
}

/**
 * Pure combat & boss-mechanic resolution so every boss requires tactical villain counterplay.
 */
export function computeAttackDamage(input: DamageInput): DamageOutput {
  let mult = 1;
  if (input.attackKind === 'laser_eyes' || input.attackKind === 'super_laser') {
    mult += input.upgrades.laserPower * 0.28;
  } else if (input.attackKind === 'bio_slam' || input.attackKind === 'devastator' || input.attackKind === 'tendrils') {
    mult += input.upgrades.bioDevastation * 0.25;
  }
  const scaled = Math.round(input.baseDamage * mult);

  // Shadow Cel & Singularity: elite bosses requiring tactics, Super Beams, or counters
  if (input.targetKind === 'boss_shadow_cel' || input.targetKind === 'boss_singularity') {
    if (input.bossPhase === 'staggered') {
      return {
        hpDamage: Math.round(scaled * 1.75),
        shieldDamage: Math.round(scaled * 1.2),
        staggerApplied: false,
        feedbackHint: input.targetKind === 'boss_singularity' ? 'EVENT HORIZON BREACHED — CRITICAL!' : 'MIRROR GUARD BROKEN — CRITICAL!',
      };
    }
    if (input.attackKind === 'parry_counter') {
      return {
        hpDamage: Math.round(scaled * 1.45),
        shieldDamage: Math.round(scaled * 2.2),
        staggerApplied: true,
        feedbackHint: input.targetKind === 'boss_singularity' ? 'GRAVITY WELL COUNTERED!' : 'PERFECT COUNTER ON SHADOW CEL!',
      };
    }
    if (input.attackKind === 'super_laser' || input.attackKind === 'bio_slam' || input.attackKind === 'devastator') {
      return {
        hpDamage: Math.round(scaled * 1.25),
        shieldDamage: Math.round(scaled * 1.65),
        staggerApplied: input.attackKind === 'super_laser' || input.attackKind === 'bio_slam',
        feedbackHint: input.attackKind === 'super_laser' ? 'HYPER-BEAM OVERPOWERED!' : 'EVENT SHIELD SHATTERED!',
      };
    }
    if (input.bossPhase === 'shielded' && !input.isFlanking) {
      return {
        hpDamage: Math.round(scaled * 0.22),
        shieldDamage: Math.round(scaled * 0.65),
        staggerApplied: false,
        feedbackHint: 'SHIELD DEFLECTED — PARRY [F], FLANK, OR SUPER LASER [ALT]!',
      };
    }
    return {
      hpDamage: Math.round(scaled * (input.isFlanking ? 1.2 : 0.85)),
      shieldDamage: Math.round(scaled * 0.8),
      staggerApplied: false,
      feedbackHint: input.isFlanking ? 'BLINDSIDE STRIKE!' : '',
    };
  }

  // Eclipse Vortex & Archon Zero require shattering outer pylons before direct HP damage
  if (
    (input.targetKind === 'boss_eclipse' || input.targetKind === 'boss_overlord') &&
    input.bossPhase === 'pylon_shield' &&
    input.activePylons > 0
  ) {
    return {
      hpDamage: Math.round(scaled * 0.08),
      shieldDamage: Math.round(scaled * 0.35),
      staggerApplied: false,
      feedbackHint: `SHATTER ${input.activePylons} OUTER PYLON${input.activePylons > 1 ? 'S' : ''} WITH LASER EYES`,
    };
  }

  // Mirror Armor (Crimson Shogun Oni / Archon Adaptive): reflects Laser Eyes completely!
  if (input.bossPhase === 'laser_immune') {
    if (input.attackKind === 'laser_eyes') {
      return {
        hpDamage: 0,
        shieldDamage: 0,
        staggerApplied: false,
        feedbackHint: 'MIRROR ARMOR REFLECTED LASERS — USE MELEE / SMASH [2] / PARRY [F]!',
      };
    }
    const heavyBreaker =
      input.attackKind === 'bio_slam' ||
      input.attackKind === 'devastator' ||
      input.attackKind === 'parry_counter' ||
      input.attackKind === 'thrown_car';
    return {
      hpDamage: Math.round(scaled * (heavyBreaker ? 1.35 : 1.05)),
      shieldDamage: Math.round(scaled * (heavyBreaker ? 1.75 : 1.1)),
      staggerApplied: heavyBreaker,
      feedbackHint: heavyBreaker ? 'MIRROR ARMOR CRACKED!' : '',
    };
  }

  // Razor Sky Scales (Sky Leviathan Rex / Archon Adaptive): shrugs off close melee, weak to Laser Eyes & Tendrils
  if (input.bossPhase === 'melee_immune') {
    if (input.attackKind === 'melee') {
      return {
        hpDamage: Math.round(scaled * 0.1),
        shieldDamage: 0,
        staggerApplied: false,
        feedbackHint: 'SCALES RESIST MELEE — MELT WITH LASER EYES [E] OR WHIP [1]!',
      };
    }
    const skyBreaker = input.attackKind === 'laser_eyes' || input.attackKind === 'tendrils' || input.attackKind === 'devastator';
    return {
      hpDamage: Math.round(scaled * (skyBreaker ? 1.4 : 0.95)),
      shieldDamage: Math.round(scaled * (skyBreaker ? 1.8 : 0.8)),
      staggerApplied: input.attackKind === 'tendrils' || input.attackKind === 'devastator',
      feedbackHint: skyBreaker ? 'WING SCALES PIERCED!' : '',
    };
  }

  // Quantum Phase Cloak (Neon Wraith Seraph / Archon Adaptive): requires shockwave/parry to shatter cloak
  if (input.bossPhase === 'phase_shield') {
    const phaseBreaker =
      input.attackKind === 'bio_slam' ||
      input.attackKind === 'devastator' ||
      input.attackKind === 'parry_counter';
    if (phaseBreaker) {
      return {
        hpDamage: Math.round(scaled * 1.45),
        shieldDamage: Math.round(scaled * 2.4),
        staggerApplied: true,
        feedbackHint: 'PHASE CLOAK SHATTERED!',
      };
    }
    return {
      hpDamage: Math.round(scaled * 0.12),
      shieldDamage: Math.round(scaled * 0.25),
      staggerApplied: false,
      feedbackHint: 'PHASE CLOAKED — BREAK WITH SMASH [2], THORNS [3] OR PARRY [F]!',
    };
  }

  // Heavy Gunship Missile / Mega-Warhead: shreds boss shields and triggers heavy stagger
  if (input.attackKind === 'heli_missile') {
    const shieldMul = input.bossPhase === 'shielded' ? 2.4 : 1.5;
    return {
      hpDamage: Math.round(scaled * 1.35),
      shieldDamage: Math.round(scaled * shieldMul),
      staggerApplied: true,
      feedbackHint: 'HEAVY ORDNANCE IMPACT!',
    };
  }

  // Titan Breaker front directional shield: Laser Eyes melts shield fast, flanking or Bio-Slam bypasses
  if (input.targetKind === 'boss_titan' && input.bossPhase === 'shielded') {
    if (input.isFlanking || input.attackKind === 'bio_slam' || input.attackKind === 'devastator' || input.attackKind === 'thrown_car') {
      return {
        hpDamage: Math.round(scaled * 1.15),
        shieldDamage: Math.round(scaled * 1.4),
        staggerApplied: input.attackKind === 'bio_slam' || input.attackKind === 'thrown_car',
        feedbackHint: 'SHIELD BYPASSED!',
      };
    }
    if (input.attackKind === 'laser_eyes') {
      return {
        hpDamage: Math.round(scaled * 0.35),
        shieldDamage: Math.round(scaled * 2.1),
        staggerApplied: false,
        feedbackHint: 'MELTING TITAN SHIELD',
      };
    }
    return {
      hpDamage: Math.round(scaled * 0.15),
      shieldDamage: Math.round(scaled * 0.4),
      staggerApplied: false,
      feedbackHint: 'SHIELDED — USE LASER EYES [E] OR FLANK!',
    };
  }

  // Valkyrie Harpy airborne gunship takes bonus damage from Laser Eyes, Tendrils & aerial attacks
  if (input.targetKind === 'boss_valkyrie' && input.bossPhase === 'airborne') {
    const antiAir = input.attackKind === 'laser_eyes' || input.attackKind === 'tendrils' || input.attackKind === 'thrown_car';
    return {
      hpDamage: Math.round(scaled * (antiAir ? 1.35 : 0.7)),
      shieldDamage: antiAir ? Math.round(scaled * 1.2) : 0,
      staggerApplied: input.attackKind === 'tendrils' || input.attackKind === 'thrown_car',
      feedbackHint: antiAir ? 'TURBINE CRITICAL!' : 'LASER EYES [E] OR WHIP [1] TO GROUND',
    };
  }

  // Behemoth rewards parries, bio-slams, and devastator
  if (input.targetKind === 'boss_behemoth') {
    if (input.bossPhase === 'staggered') {
      return {
        hpDamage: Math.round(scaled * 1.65),
        shieldDamage: 0,
        staggerApplied: false,
        feedbackHint: 'STAGGER CRITICAL!',
      };
    }
    if (input.attackKind === 'parry_counter' || input.attackKind === 'bio_slam' || input.attackKind === 'devastator') {
      return {
        hpDamage: Math.round(scaled * 1.2),
        shieldDamage: Math.round(scaled * 1.5),
        staggerApplied: true,
        feedbackHint: 'BEHEMOTH STAGGERED!',
      };
    }
  }

  if (input.bossPhase === 'staggered') {
    return {
      hpDamage: Math.round(scaled * 1.55),
      shieldDamage: 0,
      staggerApplied: false,
      feedbackHint: 'STAGGER CRITICAL!',
    };
  }

  return {
    hpDamage: scaled,
    shieldDamage: Math.round(scaled * 0.6),
    staggerApplied: input.attackKind === 'parry_counter' || input.attackKind === 'devastator',
    feedbackHint: '',
  };
}

export function computeNotorietyStars(chaosHeat: number): number {
  const safeHeat = Number.isFinite(chaosHeat) ? Math.max(0, chaosHeat) : 0;
  if (safeHeat >= 210) return 5;
  if (safeHeat >= 145) return 4;
  if (safeHeat >= 92) return 3;
  if (safeHeat >= 48) return 2;
  if (safeHeat >= 18) return 1;
  return 0;
}

/**
 * Performing an Act of Service (rescuing/calming citizens, completing public service tasks,
 * or neutralizing threats peacefully) drops wanted heat by at least one star tier.
 */
export function applyActOfService(chaosHeat: number): { nextHeat: number; starsDropped: number } {
  const safeHeat = Number.isFinite(chaosHeat) ? Math.max(0, chaosHeat) : 0;
  const beforeStars = computeNotorietyStars(safeHeat);
  if (beforeStars <= 0) return { nextHeat: 0, starsDropped: 0 };
  const tierThresholds = [0, 0, 14, 42, 84, 138];
  const targetHeat = Math.min(Math.max(0, safeHeat - 48), tierThresholds[beforeStars] ?? 0);
  const afterStars = computeNotorietyStars(targetHeat);
  return {
    nextHeat: targetHeat,
    starsDropped: Math.max(0, beforeStars - afterStars),
  };
}

export function getGraphicsPresetDefaults(preset: Exclude<QualityPreset, 'custom'>): GraphicsSettings {
  if (preset === 'low') {
    return {
      resolutionScale: 0.65,
      fov: 66,
      renderDistance: 480,
      textureRenderDistance: 420,
      bloomIntensity: 0,
      ambientOcclusion: 'off',
      shadowQuality: 'off',
      waterQuality: 'standard',
      destructionPhysics: 'physics',
      crowdDensity: 0.45,
      showOrbitLines: true,
      showBodyLabels: true,
      adaptivePerformance: true,
      hapticsIntensity: 0.7,
    };
  }
  if (preset === 'medium') {
    return {
      resolutionScale: 0.8,
      fov: 68,
      renderDistance: 720,
      textureRenderDistance: 760,
      bloomIntensity: 0.16,
      ambientOcclusion: 'off',
      shadowQuality: 'low',
      waterQuality: 'standard',
      destructionPhysics: 'physics',
      crowdDensity: 0.7,
      showOrbitLines: true,
      showBodyLabels: true,
      adaptivePerformance: true,
      hapticsIntensity: 0.8,
    };
  }
  if (preset === 'ultra') {
    return {
      resolutionScale: 1.0,
      fov: 70,
      renderDistance: 1350,
      textureRenderDistance: 1600,
      bloomIntensity: 0.34,
      ambientOcclusion: 'high',
      shadowQuality: 'high',
      waterQuality: 'high',
      destructionPhysics: 'physics',
      crowdDensity: 1.0,
      showOrbitLines: true,
      showBodyLabels: true,
      adaptivePerformance: true,
      hapticsIntensity: 0.9,
    };
  }
  if (preset === 'max') {
    return {
      resolutionScale: 1.0,
      fov: 72,
      renderDistance: 4200,
      textureRenderDistance: 10000,
      bloomIntensity: 0.38,
      ambientOcclusion: 'high',
      shadowQuality: 'high',
      waterQuality: 'ultra',
      destructionPhysics: 'physics',
      crowdDensity: 1.0,
      showOrbitLines: true,
      showBodyLabels: true,
      adaptivePerformance: true,
      hapticsIntensity: 1.0,
    };
  }
  return {
    resolutionScale: 0.9,
    fov: 68,
    renderDistance: 960,
    textureRenderDistance: 1150,
    bloomIntensity: 0.24,
    ambientOcclusion: 'off',
    shadowQuality: 'medium',
    waterQuality: 'high',
    destructionPhysics: 'physics',
    crowdDensity: 0.85,
    showOrbitLines: true,
      showBodyLabels: true,
    adaptivePerformance: true,
    hapticsIntensity: 0.85,
  };
}

/**
 * Phone/tablet balanced preset. Mobile GPUs are usually fill-rate and memory
 * bandwidth limited, so spend the budget on stable geometry/controls instead
 * of MSAA, bloom, huge textures and an oversized crowd.
 */
export function getMobileBalancedGraphics(): GraphicsSettings {
  return {
    ...getGraphicsPresetDefaults('medium'),
    resolutionScale: 0.75,
    renderDistance: 640,
    textureRenderDistance: 640,
    bloomIntensity: 0,
    ambientOcclusion: 'off',
    shadowQuality: 'low',
    waterQuality: 'standard',
    crowdDensity: 0.55,
    adaptivePerformance: true,
  };
}

export function sanitizeGraphicsSettings(
  partial: Partial<GraphicsSettings> | undefined,
  fallback: GraphicsSettings = getGraphicsPresetDefaults('high')
): GraphicsSettings {
  const clamp = (val: unknown, min: number, max: number, def: number): number =>
    typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : def;
  const ao =
    partial?.ambientOcclusion === 'off' ||
    partial?.ambientOcclusion === 'low' ||
    partial?.ambientOcclusion === 'high'
      ? partial.ambientOcclusion
      : fallback.ambientOcclusion;
  const sq =
    partial?.shadowQuality === 'off' ||
    partial?.shadowQuality === 'low' ||
    partial?.shadowQuality === 'medium' ||
    partial?.shadowQuality === 'high'
      ? partial.shadowQuality
      : fallback.shadowQuality;
  const wq =
    partial?.waterQuality === 'standard' ||
    partial?.waterQuality === 'high' ||
    partial?.waterQuality === 'ultra'
      ? partial.waterQuality
      : fallback.waterQuality;
  const dp =
    partial?.destructionPhysics === 'optimized' || partial?.destructionPhysics === 'physics'
      ? partial.destructionPhysics
      : fallback.destructionPhysics;
  return {
    resolutionScale: Math.round(clamp(partial?.resolutionScale, 0.5, 1.25, fallback.resolutionScale) * 100) / 100,
    fov: Math.round(clamp(partial?.fov, 22, 144, fallback.fov)),
    renderDistance: Math.round(clamp(partial?.renderDistance, 320, 100000, fallback.renderDistance)),
    textureRenderDistance: Math.round(clamp(partial?.textureRenderDistance, 200, 10000, fallback.textureRenderDistance)),
    bloomIntensity: Math.round(clamp(partial?.bloomIntensity, 0, 0.85, fallback.bloomIntensity) * 100) / 100,
    ambientOcclusion: ao,
    shadowQuality: sq,
    waterQuality: wq,
    destructionPhysics: dp,
    crowdDensity: Math.round(clamp(partial?.crowdDensity, 0, 1.0, fallback.crowdDensity) * 100) / 100,
    showOrbitLines: typeof partial?.showOrbitLines === 'boolean' ? partial.showOrbitLines : fallback.showOrbitLines,
    showBodyLabels:
      typeof partial?.showBodyLabels === 'boolean' ? partial.showBodyLabels : fallback.showBodyLabels,
    adaptivePerformance:
      typeof partial?.adaptivePerformance === 'boolean' ? partial.adaptivePerformance : fallback.adaptivePerformance,
    hapticsIntensity: Math.round(clamp(partial?.hapticsIntensity, 0, 1, fallback.hapticsIntensity) * 100) / 100,
  };
}

export function formatKeybindLabel(code: string): string {
  if (!code) return 'NONE';
  if (code === 'Mouse0') return 'LMB';
  if (code === 'Mouse1') return 'MMB';
  if (code === 'Mouse2') return 'RMB';
  if (code === 'Mouse3') return 'MOUSE 4';
  if (code === 'Mouse4') return 'MOUSE 5';
  if (code.startsWith('Mouse')) {
    const idx = Number.parseInt(code.slice(5), 10);
    return Number.isFinite(idx) ? `MOUSE ${idx + 1}` : code.toUpperCase();
  }
  if (code === 'AltLeft' || code === 'AltRight') return 'ALT';
  if (code === 'ShiftLeft') return 'L-SHIFT';
  if (code === 'ShiftRight') return 'R-SHIFT';
  if (code === 'ControlLeft') return 'L-CTRL';
  if (code === 'ControlRight') return 'R-CTRL';
  if (code === 'Space') return 'SPACE';
  if (code === 'Enter') return 'ENTER';
  if (code === 'Tab') return 'TAB';
  return code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace(/^Arrow/, '')
    .toUpperCase();
}

export const BASE_UPGRADE_CAP = 7;
export const UPGRADE_CAP_STEP = 7;
export const LIMIT_BREAK_COST = 150000;

/**
 * One-time Cel Chaos price for the Super Beam (hold Alt).
 *
 * Progression gate: the beam is unusable in normal play until Shadow Cel has
 * been defeated (`save.shadowCelUnlocked`). Earning that victory only makes it
 * *purchasable*; this purchase arms it permanently.
 *
 * 15,000 CC is intentionally a milestone purchase: the Shadow Cel victory grants
 * +100,000 CC, so it is affordable from that reward alone while still costing a
 * meaningful slice of a fresh villain-run bank.
 */
export const SUPER_LASER_UNLOCK_COST = 15000;

export type SuperLaserUnlockState = 'locked' | 'purchasable' | 'owned';

export function getSuperLaserUnlockState(
  save: Pick<SaveData, 'shadowCelUnlocked' | 'superLaserUnlocked'>,
): SuperLaserUnlockState {
  if (save.superLaserUnlocked) return 'owned';
  return save.shadowCelUnlocked ? 'purchasable' : 'locked';
}

/**
 * Pure purchase transaction for the Super Beam unlock. Mutates the save only on
 * success; callers persist + emit HUD afterwards.
 */
export function purchaseSuperLaserUnlock(save: SaveData): {
  ok: boolean;
  cost: number;
  reason: 'owned' | 'locked' | 'insufficient' | 'purchased';
} {
  if (save.superLaserUnlocked) return { ok: false, cost: 0, reason: 'owned' };
  if (!save.shadowCelUnlocked) {
    return { ok: false, cost: SUPER_LASER_UNLOCK_COST, reason: 'locked' };
  }
  if (!Number.isFinite(save.chaosPoints) || save.chaosPoints < SUPER_LASER_UNLOCK_COST) {
    return { ok: false, cost: SUPER_LASER_UNLOCK_COST, reason: 'insufficient' };
  }
  save.chaosPoints -= SUPER_LASER_UNLOCK_COST;
  save.superLaserUnlocked = true;
  return { ok: true, cost: SUPER_LASER_UNLOCK_COST, reason: 'purchased' };
}

export function getUpgradeCost(currentLevel: number): number {
  const safeLvl = Math.max(0, Math.floor(Number.isFinite(currentLevel) ? currentLevel : 0));
  if (safeLvl < 7) {
    return 600 + safeLvl * 900;
  }
  // Smooth infinite tier scaling past tier 7
  return 6900 + (safeLvl - 6) * 2400;
}

/**
 * Exact Super Laser health drain: 1.1% of max HP per second while firing.
 */
export function computeSuperLaserHealthDrain(maxHp: number, dt: number): number {
  const safeMax = Number.isFinite(maxHp) ? Math.max(0, maxHp) : 0;
  const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  return safeMax * 0.011 * safeDt;
}

const SAVE_KEY = 'amazing_cel_villain_save_v1';

export function getDifficultyMultipliers(mode: DifficultyMode): {
  enemyHpMult: number;
  enemyShieldMult: number;
  enemyDamageMult: number;
  enemyCadenceMult: number;
  scoreMult: number;
} {
  if (mode === 'insane') {
    return {
      enemyHpMult: 2.2,
      enemyShieldMult: 1.8,
      enemyDamageMult: 1.95,
      enemyCadenceMult: 1.55,
      scoreMult: 1.75,
    };
  }
  return {
    enemyHpMult: 1.0,
    enemyShieldMult: 1.0,
    enemyDamageMult: 1.0,
    enemyCadenceMult: 1.0,
    scoreMult: 1.0,
  };
}

export const SECRET_CHEAT_CODE = 'HENRYJAYZ';

/**
 * Pure rolling ring-buffer recognizer for the persistent "HENRYJAYZ" cheat unlock code.
 */
export function advanceCheatCodeBuffer(
  currentBuffer: string,
  keyChar: string,
): { nextBuffer: string; matched: boolean } {
  const clean = keyChar.length === 1 && /[a-zA-Z]/.test(keyChar) ? keyChar.toUpperCase() : '';
  if (!clean) return { nextBuffer: currentBuffer, matched: false };
  const nextBuffer = (currentBuffer + clean).slice(-SECRET_CHEAT_CODE.length);
  return {
    nextBuffer,
    matched: nextBuffer === SECRET_CHEAT_CODE,
  };
}

/**
 * Progressive flight speed curve: the longer Cel flies continuously, the faster she accelerates.
 * Shadow Cel out-flies base Cel; Dark Cel breaks atmospheric sound barriers rapidly and reaches
 * cosmic warp velocities in space.
 */
export function computeProgressiveFlightSpeed(params: {
  holdSec: number;
  sprintHoldSec?: number;
  sprinting: boolean;
  isDarkCel: boolean;
  isShadowCel?: boolean;
  /** The Celestial Cel form: the fastest, most stable cosmic flight. */
  isCelestial?: boolean;
  inSpace: boolean;
  thrustLevel: number;
  superSpeedCheat?: boolean;
}): { speed: number; tier: number } {
  const hold = Number.isFinite(params.holdSec) ? Math.max(0, Math.min(24, params.holdSec)) : 0;
  const rawSprintHold = params.sprintHoldSec === undefined ? hold : params.sprintHoldSec;
  const sprintHold = params.sprinting && Number.isFinite(rawSprintHold)
    ? Math.max(0, Math.min(30, rawSprintHold))
    : 0;
  const thrustMult = 1 + Math.max(0, params.thrustLevel) * 0.2;
  const cheatMult = params.superSpeedCheat ? 1.85 : 1.0;
  const isCelestial = Boolean(params.isCelestial);
  const isDark = params.isDarkCel || isCelestial;
  const isShadow = !isDark && Boolean(params.isShadowCel);
  const cosmicTierMul = isCelestial ? 1.35 : 1;

  if (params.inSpace) {
    // Space cosmic flight: sustained sprint continuously ramps speed for interstellar & galactic traversal
    const base = isDark
      ? (params.sprinting ? 560 : 210)
      : isShadow
        ? (params.sprinting ? 430 : 176)
        : params.sprinting ? 310 : 120;
    const ramp =
      1 +
      Math.pow(hold / 3.2, 1.65) * (isDark ? 14 : isShadow ? 9.8 : 6.2) +
      (params.sprinting ? Math.pow(sprintHold / 2.2, 1.95) * (isDark ? 26 : isShadow ? 19 : 14) : 0);
    const maxCap = isDark
      ? (params.sprinting ? 48000 : 8200)
      : isShadow
        ? (params.sprinting ? 28000 : 4600)
        : (params.sprinting ? 18500 : 2600);
    const speed = Math.min(maxCap * cosmicTierMul, base * ramp * thrustMult * cheatMult * cosmicTierMul);
    const tier = Math.max(hold, sprintHold) > 5.0 ? 3 : Math.max(hold, sprintHold) > 2.0 ? 2 : hold > 0.6 ? 1 : 0;
    return { speed, tier };
  }

  // Earth atmospheric flight: grounded pacing compared to cosmic hyper-cruise
  const base = isDark
    ? (params.sprinting ? 64 : 36)
    : isShadow
      ? (params.sprinting ? 54 : 31)
      : params.sprinting ? 44 : 26;
  const ramp = 1 + Math.pow(hold / 4.8, 1.28) * (isDark ? 3.5 : isShadow ? 2.65 : 1.9);
  const maxCap = isDark ? 410 : isShadow ? 290 : 165;
  const speed = Math.min(maxCap * cosmicTierMul, base * ramp * thrustMult * cheatMult * cosmicTierMul);
  const tier = hold > 5.0 ? 3 : hold > 2.2 ? 2 : hold > 0.8 ? 1 : 0;
  return { speed, tier };
}

/**
 * Pure physics check for high-speed Shift-flight smashing directly through buildings.
 * Scales structural damage, exit velocity retention, and shockwave power smoothly with speed.
 */
export function computeFlightBuildingSmash(
  speed: number,
  isBoosting: boolean,
  isDarkCel: boolean,
  isShadowCel = false,
  isCelestial = false,
): { canSmash: boolean; damage: number; speedRetain: number; shockwaveRadius: number } {
  const safeSpd = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  const ascendedDark = isDarkCel || isCelestial;
  const threshold = ascendedDark ? 26 : isShadowCel ? 31 : 36;
  if (!isBoosting || safeSpd < threshold) {
    return { canSmash: false, damage: 0, speedRetain: 0, shockwaveRadius: 0 };
  }
  const excess = safeSpd - threshold;
  const damage = Math.round(
    (ascendedDark ? 340 : isShadowCel ? 252 : 190) + excess * (ascendedDark ? 14 : isShadowCel ? 11.5 : 9),
  );
  const speedRetain = Math.max(
    0.42,
    Math.min(0.94, (ascendedDark ? 0.78 : isShadowCel ? 0.68 : 0.56) + excess * 0.0045),
  );
  const shockwaveRadius = Math.min(
    28,
    8.5 + excess * 0.18 + (ascendedDark ? 4.5 : isShadowCel ? 2.4 : 0),
  );
  return { canSmash: true, damage, speedRetain, shockwaveRadius };
}

export interface CelestialFormStats {
  label: string;
  /** Global outgoing damage multiplier applied to every power. */
  damageMult: number;
  /** Flat bonus to Cel's maximum HP. */
  hpBonus: number;
  /** Atmospheric flight multiplier (for HUD/UI reference). */
  flightMult: number;
  /** Hyper-beam damage/power multiplier. */
  beamMult: number;
  /** Super-laser charge rate multiplier. */
  beamChargeMult: number;
  /** Laser heat generation multiplier (lower = better). */
  laserHeatMult: number;
  /** Flight-smash structural damage multiplier. */
  smashMult: number;
  /** Cosmic vacuum / star / black-hole hazard immunity. */
  hazardImmune: boolean;
  /** Flight, telekinesis and post-ascension powers are unlocked. */
  powersUnlocked: boolean;
}

/**
 * Single source of truth for Cel's three form identities.
 * Ordering is deliberately strict: Dark > Shadow > base across every stat.
 */
export const CELESTIAL_FORM_STATS: Record<CelestialForm, CelestialFormStats> = {
  base: {
    label: 'CEL',
    damageMult: 1,
    hpBonus: 0,
    flightMult: 1,
    beamMult: 1,
    beamChargeMult: 1,
    laserHeatMult: 1,
    smashMult: 1,
    hazardImmune: false,
    powersUnlocked: false,
  },
  shadow: {
    label: 'SHADOW CEL',
    damageMult: 1.85,
    hpBonus: 150,
    flightMult: 1.55,
    beamMult: 1.65,
    beamChargeMult: 1.35,
    laserHeatMult: 0.68,
    smashMult: 1.55,
    hazardImmune: true,
    powersUnlocked: true,
  },
  dark: {
    label: 'DARK CEL',
    damageMult: 3.2,
    hpBonus: 520,
    flightMult: 2.35,
    beamMult: 2.4,
    beamChargeMult: 1.75,
    laserHeatMult: 0.2,
    smashMult: 2.3,
    hazardImmune: true,
    powersUnlocked: true,
  },
  celestial: {
    // The earned final identity. It is deliberately a choice, never forced:
    // pressing the form key returns to base Cel at any time.
    label: 'THE CELESTIAL CEL',
    damageMult: 4.4,
    hpBonus: 1400,
    flightMult: 3.1,
    beamMult: 3.2,
    beamChargeMult: 2.3,
    laserHeatMult: 0.08,
    smashMult: 3.1,
    hazardImmune: true,
    powersUnlocked: true,
  },
};

export function getCelestialFormStats(form: CelestialForm): CelestialFormStats {
  return CELESTIAL_FORM_STATS[form] ?? CELESTIAL_FORM_STATS.base;
}

export function computeDefaultMobileHudLayout(): MobileHudLayout {
  return {
    movementMode: 'joystick_unlocked',
    globalScale: 1.0,
    freeJoystick: false,
    ghostEffect: true,
    ghostIntensity: 0.55,
    slots: {
      movement: { xPct: 17, yPct: 68, scale: 1.0 },
      laser: { xPct: 82, yPct: 18, scale: 0.94 },
      superLaser: { xPct: 81, yPct: 33, scale: 0.92 },
      flight: { xPct: 73, yPct: 47, scale: 0.9 },
      swing: { xPct: 93, yPct: 68, scale: 0.84 },
      melee: { xPct: 73, yPct: 68, scale: 0.92 },
      heal: { xPct: 74, yPct: 25, scale: 0.78 },
      tk: { xPct: 27, yPct: 88, scale: 0.8 },
      smash: { xPct: 83, yPct: 79, scale: 0.86 },
      act: { xPct: 95, yPct: 13, scale: 0.68 },
      jump: { xPct: 84, yPct: 61, scale: 1.0 },
      sneak: { xPct: 65, yPct: 80, scale: 0.72 },
    },
  };
}

export function sanitizeMobileHudLayout(partial?: Partial<MobileHudLayout> | null): MobileHudLayout {
  const def = computeDefaultMobileHudLayout();
  if (!partial || typeof partial !== 'object') return def;
  const movementMode =
    partial.movementMode === 'joystick_locked' || partial.movementMode === 'joystick_unlocked'
      ? partial.movementMode
      : 'dpad';
  const globalScale =
    typeof partial.globalScale === 'number' && Number.isFinite(partial.globalScale)
      ? Math.max(0.65, Math.min(1.45, partial.globalScale))
      : def.globalScale;
  const slots = { ...def.slots };
  const keys = Object.keys(def.slots) as MobileButtonId[];
  for (const k of keys) {
    const raw = partial.slots?.[k];
    if (raw && typeof raw === 'object') {
      slots[k] = {
        xPct: typeof raw.xPct === 'number' && Number.isFinite(raw.xPct) ? Math.max(4, Math.min(96, raw.xPct)) : def.slots[k].xPct,
        yPct: typeof raw.yPct === 'number' && Number.isFinite(raw.yPct) ? Math.max(4, Math.min(95, raw.yPct)) : def.slots[k].yPct,
        scale: typeof raw.scale === 'number' && Number.isFinite(raw.scale) ? Math.max(0.65, Math.min(1.5, raw.scale)) : def.slots[k].scale,
      };
    }
  }
  // Legacy layouts (pre-ghost builds) fall back to the default ON-at-0.55 look,
  // so old saves and global settings keep loading without a migration step.
  const ghostEffect =
    typeof partial.ghostEffect === 'boolean' ? partial.ghostEffect : def.ghostEffect;
  const ghostIntensity =
    typeof partial.ghostIntensity === 'number' && Number.isFinite(partial.ghostIntensity)
      ? Math.max(0, Math.min(1, partial.ghostIntensity))
      : def.ghostIntensity;
  return {
    movementMode,
    globalScale,
    freeJoystick: typeof partial.freeJoystick === 'boolean' ? partial.freeJoystick : def.freeJoystick,
    ghostEffect,
    ghostIntensity,
    slots,
  };
}

/**
 * Dynamic terrain streaming chunk radius driven directly by user renderDistance
 * so raising renderDistance visibly expands loaded Earth & Planetary chunks to horizons!
 */
export function computeChunkGridRadius(renderDistance: number): number {
  const safe = Number.isFinite(renderDistance) ? Math.max(320, renderDistance) : 960;
  // 120m chunks -> radius 3 (~840m diameter) up to radius 9 (~2280m diameter) smoothly
  return Math.max(3, Math.min(9, Math.ceil(safe / 420)));
}

/**
 * Pure 2D OBB non-penetration solver for cops/enemies against traffic/parked cars.
 * Returns nudged world position outside the vehicle bounding box when inside.
 */
export function resolveCopVehicleSeparation(
  cx: number,
  cz: number,
  vx: number,
  vz: number,
  vYaw: number,
  halfW: number,
  halfL: number,
  actorRadius = 0.65,
): { x: number; z: number; collided: boolean } {
  const dx = cx - vx;
  const dz = cz - vz;
  const c = Math.cos(-vYaw);
  const s = Math.sin(-vYaw);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const limX = halfW + actorRadius;
  const limZ = halfL + actorRadius;
  if (Math.abs(lx) >= limX || Math.abs(lz) >= limZ) {
    return { x: cx, z: cz, collided: false };
  }
  const penX = limX - Math.abs(lx);
  const penZ = limZ - Math.abs(lz);
  let pushLx = lx;
  let pushLz = lz;
  if (penX < penZ) {
    pushLx = (lx >= 0 ? 1 : -1) * limX;
  } else {
    pushLz = (lz >= 0 ? 1 : -1) * limZ;
  }
  const cInv = Math.cos(vYaw);
  const sInv = Math.sin(vYaw);
  return {
    x: vx + (pushLx * cInv - pushLz * sInv),
    z: vz + (pushLx * sInv + pushLz * cInv),
    collided: true,
  };
}

const VILLAIN_PLANET_TARGETS = [
  { id: 'moon', name: 'THE MOON' },
  { id: 'mercury', name: 'MERCURY' },
  { id: 'mars', name: 'MARS' },
  { id: 'venus', name: 'VENUS' },
  { id: 'io', name: 'IO' },
  { id: 'europa', name: 'EUROPA' },
  { id: 'jupiter', name: 'JUPITER' },
  { id: 'saturn', name: 'SATURN' },
  { id: 'titan', name: 'TITAN' },
  { id: 'uranus', name: 'URANUS' },
  { id: 'neptune', name: 'NEPTUNE' },
  { id: 'pluto', name: 'PLUTO' },
  { id: 'valkyrie', name: 'VALKYRIE' },
  { id: 'pyros', name: 'PYROS' },
  { id: 'cryo_prime', name: 'CRYO-PRIME' },
  { id: 'kestrel', name: 'KESTREL' },
  { id: 'elysium_9', name: 'ELYSIUM-9' },
  { id: 'kepler_186f', name: 'KEPLER-186f' },
  { id: 'trappist_1e', name: 'TRAPPIST-1e' },
  { id: 'proxima_b', name: 'PROXIMA b' },
] as const;

export const SHADOW_CEL_MISSIONS: VillainMissionDef[] = Array.from({ length: 45 }, (_, idx): VillainMissionDef => {
  const ch = idx + 1;
  if (ch === 45) {
    return {
      id: 'vm_45_singularity',
      chapter: 45,
      title: 'CH.45 · INTO THE SINGULARITY',
      objective: "Enter CEL'S SINGULARITY black hole in Space and defeat SINGULARITY inside the Event Horizon.",
      briefing: "Fly into Space, travel to CEL'S SINGULARITY, and breach the Event Horizon. Within the timeless void waits the entity whose power balances the cosmos—SINGULARITY.",
      kind: 'singularity_boss',
      targetCount: 1,
      targetPlanetId: 'singularity',
      rewardCp: 100000,
    };
  }
  const mod = ch % 5;
  const planet = VILLAIN_PLANET_TARGETS[idx % VILLAIN_PLANET_TARGETS.length];
  if (mod === 1) {
    const cnt = Math.min(4, 1 + Math.floor(ch / 14));
    return {
      id: `vm_${String(ch).padStart(2, '0')}`,
      chapter: ch,
      title: `CH.${ch} · ECLIPSE ${planet.name}`,
      objective: ch <= 15
        ? `Slice ${planet.name} cleanly in half with your Cosmic Beam.`
        : `Carve and slice ${cnt} worlds in Deep Space (target ${planet.name}).`,
      briefing: `Dark Cel expands her reign beyond Earth. Sweep your plasma beam smoothly across ${planet.name} to split it cleanly into two halves.`,
      kind: 'slice_planets',
      targetCount: ch <= 15 ? 1 : cnt,
      targetPlanetId: ch <= 15 ? planet.id : undefined,
      rewardCp: 3200 + ch * 450,
    };
  }
  if (mod === 2) {
    const cnt = Math.min(4, 1 + Math.floor(ch / 12));
    return {
      id: `vm_${String(ch).padStart(2, '0')}`,
      chapter: ch,
      title: `CH.${ch} · GRAVITIC COLLAPSE`,
      objective: ch <= 20
        ? `Obliterate ${planet.name} past cut-implosion.`
        : `Destroy ${cnt} celestial worlds across the galaxies.`,
      briefing: `Cut through a world's crust until its exposed core destabilizes and implodes under its own gravity.`,
      kind: 'destroy_planets',
      targetCount: ch <= 20 ? 1 : cnt,
      targetPlanetId: ch <= 20 ? planet.id : undefined,
      rewardCp: 3500 + ch * 500,
    };
  }
  if (mod === 3) {
    const bCnt = 4 + Math.floor(ch * 0.45);
    return {
      id: `vm_${String(ch).padStart(2, '0')}`,
      chapter: ch,
      title: `CH.${ch} · SHATTERED SKYLINE`,
      objective: `Topple ${bCnt} buildings across Earth using L-ALT Hyper Beam or Supersonic Flight.`,
      briefing: `Demonstrate absolute Dark Cel dominance over the metropolis and Horizon Earth sectors—reduce towers to dust.`,
      kind: 'destroy_buildings',
      targetCount: bCnt,
      rewardCp: 2800 + ch * 400,
    };
  }
  if (mod === 4) {
    return {
      id: `vm_${String(ch).padStart(2, '0')}`,
      chapter: ch,
      title: `CH.${ch} · CONQUER ${planet.name}`,
      objective: `Descend onto ${planet.name} in Space to claim its infinite surface.`,
      briefing: `Approach ${planet.name} gently to enter its atmosphere and step onto alien mountains and storms.`,
      kind: 'land_planets',
      targetCount: 1,
      targetPlanetId: planet.id,
      rewardCp: 3000 + ch * 420,
    };
  }
  const eCnt = 5 + Math.floor(ch * 0.4);
  return {
    id: `vm_${String(ch).padStart(2, '0')}`,
    chapter: ch,
    title: `CH.${ch} · DARK PURGE`,
    objective: `Eliminate ${eCnt} coalition forces or enforcers with Dark Cel powers.`,
    briefing: `No coalition squad can withstand your Void Whip, Cosmic Smash, or Hyper Beam. Sweep every resistance pocket aside.`,
    kind: 'defeat_enemies',
    targetCount: eCnt,
    rewardCp: 3400 + ch * 460,
  };
});

const DAILY_BOUNTY_DISTRICTS: readonly CityDistrictId[] = [
  'APEX CORE',
  'LANTERN WARD',
  'SOLARIS STRIP',
  'VERDANT HILLS',
  'IRONPORT DOCKS',
];

function hashDateSeed(dateKey: string): number {
  let h = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getDailyBountyDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateDailyBounties(dateKey: string): DailyBountyTask[] {
  const safeKey = typeof dateKey === 'string' && dateKey.trim().length > 0 ? dateKey.trim() : getDailyBountyDateKey();
  let seed = hashDateSeed(safeKey);
  const nextRand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Pick 3 distinct Horizon City districts deterministically for this calendar day
  const pool = [...DAILY_BOUNTY_DISTRICTS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  const categories: DailyBountyCategory[] = ['buildings', 'vehicles', 'props'];
  // Rotate task order by day hash while covering all 3 demolition styles
  const shift = Math.floor(nextRand() * 3);
  const tasks: DailyBountyTask[] = [];
  for (let i = 0; i < 3; i++) {
    const district = pool[i];
    const cat = categories[(i + shift) % 3];
    const roll = nextRand();
    if (cat === 'buildings') {
      const target = 3 + Math.floor(roll * 4); // 3..6 buildings
      const rewardCp = 12000 + target * 3500;
      tasks.push({
        id: `bounty_${safeKey}_${i}`,
        district,
        category: 'buildings',
        title: `LEVEL ${target} STRUCTURES IN ${district}`,
        description: `Collapse ${target} buildings anywhere inside ${district} using Hyper Beam, Smash, or Supersonic Flight.`,
        target,
        progress: 0,
        rewardCp,
        claimed: false,
      });
    } else if (cat === 'vehicles') {
      const target = 5 + Math.floor(roll * 5); // 5..9 vehicles
      const rewardCp = 10000 + target * 2200;
      tasks.push({
        id: `bounty_${safeKey}_${i}`,
        district,
        category: 'vehicles',
        title: `WRECK ${target} VEHICLES IN ${district}`,
        description: `Detonate ${target} civilian, armored, or police vehicles patrolling ${district}.`,
        target,
        progress: 0,
        rewardCp,
        claimed: false,
      });
    } else {
      const target = 8 + Math.floor(roll * 7); // 8..14 street props/structures
      const rewardCp = 9500 + target * 1100;
      tasks.push({
        id: `bounty_${safeKey}_${i}`,
        district,
        category: 'props',
        title: `SHATTER ${target} STREET FIXTURES IN ${district}`,
        description: `Smash ${target} hydrants, carts, glass facades, interior furniture, or cores across ${district}.`,
        target,
        progress: 0,
        rewardCp,
        claimed: false,
      });
    }
  }
  return tasks;
}

export function syncDailyBountiesForDate(
  current: DailyBountyState | undefined,
  dateKey: string = getDailyBountyDateKey(),
): DailyBountyState {
  const safeKey = typeof dateKey === 'string' && dateKey.trim().length > 0 ? dateKey.trim() : getDailyBountyDateKey();
  if (current && current.dateKey === safeKey && Array.isArray(current.tasks) && current.tasks.length === 3) {
    const valid = current.tasks.every(
      (t) =>
        t &&
        typeof t.id === 'string' &&
        DAILY_BOUNTY_DISTRICTS.includes(t.district) &&
        (t.category === 'buildings' || t.category === 'vehicles' || t.category === 'props') &&
        Number.isFinite(t.target) &&
        t.target >= 1,
    );
    if (valid) {
      return {
        dateKey: safeKey,
        tasks: current.tasks.map((t) => ({
          ...t,
          progress: Math.max(0, Math.min(t.target, Math.floor(Number.isFinite(t.progress) ? t.progress : 0))),
          claimed: Boolean(t.claimed),
        })),
      };
    }
  }
  return {
    dateKey: safeKey,
    tasks: generateDailyBounties(safeKey),
  };
}

export function advanceDailyBounties(
  state: DailyBountyState,
  district: DistrictId,
  category: DailyBountyCategory,
  delta = 1,
): { state: DailyBountyState; newlyCompleted: DailyBountyTask[] } {
  const safeDelta = Number.isFinite(delta) ? Math.max(0, Math.floor(delta)) : 0;
  if (safeDelta <= 0) return { state, newlyCompleted: [] };
  const newlyCompleted: DailyBountyTask[] = [];
  let changed = false;
  const tasks = state.tasks.map((task) => {
    if (task.claimed || task.district !== district || task.category !== category) {
      return task;
    }
    if (task.progress >= task.target) {
      return task;
    }
    changed = true;
    const nextProgress = Math.min(task.target, task.progress + safeDelta);
    const updated = { ...task, progress: nextProgress };
    if (nextProgress >= task.target) {
      newlyCompleted.push(updated);
    }
    return updated;
  });
  return {
    state: changed ? { ...state, tasks } : state,
    newlyCompleted,
  };
}

export function claimDailyBountyReward(
  state: DailyBountyState,
  bountyId: string,
): { state: DailyBountyState; claimedTask: DailyBountyTask | null; rewardCp: number } {
  let claimedTask: DailyBountyTask | null = null;
  let rewardCp = 0;
  const tasks = state.tasks.map((task) => {
    if (task.id === bountyId && !task.claimed && task.progress >= task.target) {
      claimedTask = { ...task, claimed: true };
      rewardCp = Math.max(0, Math.round(task.rewardCp));
      return claimedTask;
    }
    return task;
  });
  return {
    state: claimedTask ? { ...state, tasks } : state,
    claimedTask,
    rewardCp,
  };
}

export function createDefaultSave(dateKey: string = getDailyBountyDateKey()): SaveData {
  return {
    bestScore: 0,
    chaosPoints: 800,
    upgrades: {
      laserPower: 0,
      flightThrust: 0,
      armorPlating: 0,
      bioDevastation: 0,
    },
    upgradeCap: BASE_UPGRADE_CAP,
    completedMissions: [],
    keybinds: { ...DEFAULT_KEYBINDS },
    atmosphere: 'dusk',
    quality: 'high',
    graphics: getGraphicsPresetDefaults('high'),
    mobileControlsMode: 'auto',
    mobileHudLayout: computeDefaultMobileHudLayout(),
    screenOrientation: 'auto',
    mobileWizardCompleted: false,
    mobilePerfMigration: 0,
    difficulty: 'normal',
    cheatUnlocked: false,
    darkCelUnlocked: false,
    darkCelActive: false,
    celestialForm: 'base',
    shadowCelUnlocked: false,
    shadowCelActive: false,
    superLaserUnlocked: false,
    celestialUnlocked: false,
    cosmicAscended: false,
    beingEndUnlocked: false,
    totalCreationUnlocked: false,
    allowInfiniteTerrain: false,
    autoHideHud: false,
    autoHideHudPcMigration: false,
    hudAlwaysShow: { ...DEFAULT_HUD_ALWAYS_SHOW },
    villainArcChapter: 1,
    villainArcProgress: 0,
    villainCompletedMissions: [],
    dailyBounties: syncDailyBountiesForDate(undefined, dateKey),
    miniTaskBestTimes: {},
    miniTaskBestScores: {},
  };
}

export function sanitizeLoadedSave(parsed?: Partial<SaveData> | null): SaveData {
  const base = createDefaultSave();
  if (!parsed || typeof parsed !== 'object') return base;
  const validQuality: QualityPreset =
    parsed.quality === 'low' ||
    parsed.quality === 'medium' ||
    parsed.quality === 'high' ||
    parsed.quality === 'ultra' ||
    parsed.quality === 'max' ||
    parsed.quality === 'custom'
      ? parsed.quality
      : base.quality;
  const presetFallback = getGraphicsPresetDefaults(validQuality === 'custom' ? 'high' : validQuality);
  const validMobile: MobileControlsMode =
    parsed.mobileControlsMode === 'auto' ||
    parsed.mobileControlsMode === 'on' ||
    parsed.mobileControlsMode === 'off'
      ? parsed.mobileControlsMode
      : 'auto';
  const validOrientation: ScreenOrientationMode =
    parsed.screenOrientation === 'landscape' ||
    parsed.screenOrientation === 'portrait' ||
    parsed.screenOrientation === 'auto'
      ? parsed.screenOrientation
      : 'auto';
  const validDifficulty: DifficultyMode = parsed.difficulty === 'insane' ? 'insane' : 'normal';
  const parsedCap =
    typeof parsed.upgradeCap === 'number' && Number.isFinite(parsed.upgradeCap)
      ? Math.max(BASE_UPGRADE_CAP, Math.floor(parsed.upgradeCap))
      : BASE_UPGRADE_CAP;
  const vChap =
    typeof parsed.villainArcChapter === 'number' && Number.isFinite(parsed.villainArcChapter)
      ? Math.max(1, Math.min(45, Math.floor(parsed.villainArcChapter)))
      : 1;
  const vProg =
    typeof parsed.villainArcProgress === 'number' && Number.isFinite(parsed.villainArcProgress)
      ? Math.max(0, Math.floor(parsed.villainArcProgress))
      : 0;
  // --- Celestial form migration -------------------------------------------------
  // Order of authority: explicit `celestialForm`, then legacy dark/shadow booleans,
  // then base. A form can never be active without its unlock flag.
  const legacyDarkUnlocked = Boolean(parsed.darkCelUnlocked);
  const legacyShadowUnlocked = Boolean(parsed.shadowCelUnlocked);
  const darkUnlocked = Boolean(legacyDarkUnlocked || parsed.celestialForm === 'dark');
  const shadowUnlocked = Boolean(
    legacyShadowUnlocked ||
      darkUnlocked ||
      parsed.celestialForm === 'shadow',
  );
  // The Celestial Cel is only earned by defeating The Being of the End.
  const celestialUnlocked = Boolean(parsed.celestialUnlocked || parsed.totalCreationUnlocked);
  let celestialForm: CelestialForm = 'base';
  if (
    parsed.celestialForm === 'base' ||
    parsed.celestialForm === 'shadow' ||
    parsed.celestialForm === 'dark' ||
    parsed.celestialForm === 'celestial'
  ) {
    celestialForm = parsed.celestialForm;
  } else if (legacyDarkUnlocked && parsed.darkCelActive) {
    celestialForm = 'dark';
  } else if (legacyShadowUnlocked && parsed.shadowCelActive) {
    celestialForm = 'shadow';
  }
  if (celestialForm === 'celestial' && !celestialUnlocked) {
    celestialForm = darkUnlocked ? 'dark' : shadowUnlocked ? 'shadow' : 'base';
  } else if (celestialForm === 'dark' && !darkUnlocked) {
    celestialForm = shadowUnlocked ? 'shadow' : 'base';
  } else if (celestialForm === 'shadow' && !shadowUnlocked) {
    celestialForm = darkUnlocked ? 'dark' : 'base';
  }
  const darkCelActive = celestialForm === 'dark';
  const shadowCelActive = celestialForm === 'shadow';
  return {
    bestScore: typeof parsed.bestScore === 'number' && Number.isFinite(parsed.bestScore) ? parsed.bestScore : base.bestScore,
    chaosPoints: typeof parsed.chaosPoints === 'number' && Number.isFinite(parsed.chaosPoints) ? parsed.chaosPoints : base.chaosPoints,
    upgrades: { ...base.upgrades, ...(parsed.upgrades ?? {}) },
    upgradeCap: parsedCap,
    completedMissions: Array.isArray(parsed.completedMissions) ? parsed.completedMissions : [],
    keybinds: {
      ...DEFAULT_KEYBINDS,
      ...(parsed.keybinds ?? {}),
      warp: typeof parsed.keybinds?.warp === 'string' && parsed.keybinds.warp.length > 0 ? parsed.keybinds.warp : DEFAULT_KEYBINDS.warp,
      reality: typeof parsed.keybinds?.reality === 'string' && parsed.keybinds.reality.length > 0 ? parsed.keybinds.reality : DEFAULT_KEYBINDS.reality,
      creation: typeof parsed.keybinds?.creation === 'string' && parsed.keybinds.creation.length > 0 ? parsed.keybinds.creation : DEFAULT_KEYBINDS.creation,
      formCycle: typeof parsed.keybinds?.formCycle === 'string' && parsed.keybinds.formCycle.length > 0 ? parsed.keybinds.formCycle : DEFAULT_KEYBINDS.formCycle,
      lookBehind: typeof parsed.keybinds?.lookBehind === 'string' && parsed.keybinds.lookBehind.length > 0 ? parsed.keybinds.lookBehind : DEFAULT_KEYBINDS.lookBehind,
      vehLookLeft: typeof parsed.keybinds?.vehLookLeft === 'string' && parsed.keybinds.vehLookLeft.length > 0 ? parsed.keybinds.vehLookLeft : DEFAULT_KEYBINDS.vehLookLeft,
      vehLookRight: typeof parsed.keybinds?.vehLookRight === 'string' && parsed.keybinds.vehLookRight.length > 0 ? parsed.keybinds.vehLookRight : DEFAULT_KEYBINDS.vehLookRight,
    },
    atmosphere: parsed.atmosphere ?? 'dusk',
    quality: validQuality,
    graphics: sanitizeGraphicsSettings(parsed.graphics, presetFallback),
    mobileControlsMode: validMobile,
    mobileHudLayout: sanitizeMobileHudLayout(parsed.mobileHudLayout),
    screenOrientation: validOrientation,
    mobileWizardCompleted: Boolean(parsed.mobileWizardCompleted),
    mobilePerfMigration:
      typeof parsed.mobilePerfMigration === 'number' && Number.isFinite(parsed.mobilePerfMigration)
        ? parsed.mobilePerfMigration
        : 0,
    difficulty: validDifficulty,
    cheatUnlocked: Boolean(parsed.cheatUnlocked),
    darkCelUnlocked: darkUnlocked,
    darkCelActive,
    celestialForm,
    shadowCelUnlocked: shadowUnlocked,
    shadowCelActive,
    // Unlock can never outlive the Shadow Cel victory it depends on, so a
    // hand-edited or stale save cannot skip the progression gate.
    superLaserUnlocked: Boolean(parsed.superLaserUnlocked) && shadowUnlocked,
    celestialUnlocked,
    cosmicAscended: Boolean(parsed.cosmicAscended),
    beingEndUnlocked: Boolean(parsed.beingEndUnlocked),
    totalCreationUnlocked: Boolean(parsed.totalCreationUnlocked),
    allowInfiniteTerrain: Boolean(parsed.allowInfiniteTerrain),
    autoHideHud: typeof parsed.autoHideHud === 'boolean' ? parsed.autoHideHud : false,
    autoHideHudPcMigration: Boolean(parsed.autoHideHudPcMigration),
    hudAlwaysShow: sanitizeHudAlwaysShow(parsed.hudAlwaysShow),
    villainArcChapter: vChap,
    villainArcProgress: vProg,
    villainCompletedMissions: Array.isArray(parsed.villainCompletedMissions)
      ? parsed.villainCompletedMissions
      : [],
    dailyBounties: syncDailyBountiesForDate(parsed.dailyBounties, getDailyBountyDateKey()),
    miniTaskBestTimes:
      parsed.miniTaskBestTimes && typeof parsed.miniTaskBestTimes === 'object'
        ? { ...parsed.miniTaskBestTimes }
        : {},
    miniTaskBestScores:
      parsed.miniTaskBestScores && typeof parsed.miniTaskBestScores === 'object'
        ? { ...parsed.miniTaskBestScores }
        : {},
  };
}

export function computeSaveProgressScore(s: SaveData): number {
  const upgSum =
    (s.upgrades?.laserPower ?? 0) +
    (s.upgrades?.flightThrust ?? 0) +
    (s.upgrades?.armorPlating ?? 0) +
    (s.upgrades?.bioDevastation ?? 0);
  const completedCount = Array.isArray(s.completedMissions) ? s.completedMissions.length : 0;
  const villainDone = Array.isArray(s.villainCompletedMissions) ? s.villainCompletedMissions.length : 0;
  const miniCount = s.miniTaskBestScores ? Object.keys(s.miniTaskBestScores).length : 0;
  const bountyClaimed = s.dailyBounties?.tasks ? s.dailyBounties.tasks.filter((t) => t.claimed).length : 0;
  return (
    completedCount * 1000 +
    villainDone * 1200 +
    bountyClaimed * 250 +
    Math.max(0, (s.villainArcChapter ?? 1) - 1) * 500 +
    (s.villainArcProgress ?? 0) * 50 +
    (s.shadowCelUnlocked ? 3000 : 0) +
    (s.superLaserUnlocked ? 4000 : 0) +
    (s.darkCelUnlocked ? 5000 : 0) +
    (s.cosmicAscended ? 12000 : 0) +
    (s.beingEndUnlocked ? 25000 : 0) +
    (s.totalCreationUnlocked ? 50000 : 0) +
    (s.cheatUnlocked ? 2500 : 0) +
    upgSum * 200 +
    Math.max(0, (s.upgradeCap ?? BASE_UPGRADE_CAP) - BASE_UPGRADE_CAP) * 100 +
    miniCount * 300 +
    Math.min(4000, Math.max(0, s.chaosPoints ?? 0) * 0.01) +
    Math.min(2000, Math.max(0, s.bestScore ?? 0) * 0.001)
  );
}

export function isBetterSaveCandidate(candidate: SaveData, current: SaveData): boolean {
  return computeSaveProgressScore(candidate) > computeSaveProgressScore(current) + 0.001;
}

const SAVE_IDB_NAME = 'cel_chronicles_db';
const SAVE_IDB_STORE = 'saves';
const SAVE_IDB_KEY = 'primary';
let storagePersistRequested = false;

function requestDurableStorage(): void {
  if (storagePersistRequested || typeof navigator === 'undefined') return;
  storagePersistRequested = true;
  try {
    void navigator.storage?.persist?.();
  } catch {
    // Ignore in unsupported contexts
  }
}

function openSaveIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(SAVE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SAVE_IDB_STORE)) {
          db.createObjectStore(SAVE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeSaveIdb(data: SaveData): Promise<void> {
  const db = await openSaveIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SAVE_IDB_STORE, 'readwrite');
      tx.objectStore(SAVE_IDB_STORE).put(JSON.stringify(data), SAVE_IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function readSaveIdb(): Promise<SaveData | null> {
  const db = await openSaveIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SAVE_IDB_STORE, 'readonly');
      const req = tx.objectStore(SAVE_IDB_STORE).get(SAVE_IDB_KEY);
      req.onsuccess = () => {
        const val = req.result;
        db.close();
        if (typeof val === 'string' && val.length > 0) {
          resolve(sanitizeLoadedSave(JSON.parse(val) as Partial<SaveData>));
        } else if (val && typeof val === 'object') {
          resolve(sanitizeLoadedSave(val as Partial<SaveData>));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export function loadSaveData(): SaveData {
  if (typeof window === 'undefined' || !window.localStorage) return createDefaultSave();
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return createDefaultSave();
    return sanitizeLoadedSave(JSON.parse(raw) as Partial<SaveData>);
  } catch {
    return createDefaultSave();
  }
}

export function persistSaveData(data: SaveData): void {
  if (typeof window === 'undefined') return;
  requestDurableStorage();
  try {
    window.localStorage?.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors in sandboxed iframes
  }
  void writeSaveIdb(data);
}

export async function hydratePersistentSave(onRestored: (restored: SaveData) => void): Promise<void> {
  if (typeof window === 'undefined') return;
  requestDurableStorage();
  const hasLocal = Boolean(window.localStorage?.getItem(SAVE_KEY));
  const localSave = loadSaveData();
  const idbSave = await readSaveIdb();
  if (!idbSave) {
    if (hasLocal) {
      void writeSaveIdb(localSave);
    }
    return;
  }
  if (!hasLocal || isBetterSaveCandidate(idbSave, localSave)) {
    try {
      window.localStorage?.setItem(SAVE_KEY, JSON.stringify(idbSave));
    } catch {
      // Ignore storage quota errors
    }
    onRestored(idbSave);
  }
}

export async function clearAllPersistentSave(): Promise<SaveData> {
  const fresh = createDefaultSave();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.removeItem(SAVE_KEY);
    } catch {
      // Ignore
    }
    const db = await openSaveIdb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(SAVE_IDB_STORE, 'readwrite');
          tx.objectStore(SAVE_IDB_STORE).delete(SAVE_IDB_KEY);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      });
    }
  }
  return fresh;
}

/**
 * In deep space, camera frustum & draw range scale by 100x user renderDistance
 * (up to 10,000,000m when renderDistance is maxed at 100,000m).
 */
export function computeSpaceRenderDistance(renderDistance: number): number {
  const safe = Number.isFinite(renderDistance) ? Math.max(320, Math.min(100000, renderDistance)) : 960;
  return Math.max(250000, Math.round(safe * 100));
}

/**
 * Inverse-square relativistic black-hole tidal acceleration.
 * Capped well below powered boost/Dark Cel thrust so every black hole and star
 * remains cleanly escapable at sonic/boost velocities.
 */
export function computeBlackHoleGravitationalPull(
  distance: number,
  mass: number,
  schwarzschildR: number,
): number {
  if (!Number.isFinite(distance) || distance < 0 || !Number.isFinite(mass) || mass <= 0) {
    return 0;
  }
  const safeRs = Number.isFinite(schwarzschildR) ? Math.max(10, schwarzschildR) : 80;
  if (distance > safeRs * 32 + 5000) return 0;
  const effDist = Math.max(distance, safeRs * 1.02, 1);
  const accel = (34 * mass) / (effDist * effDist);
  return Math.min(92, Number.isFinite(accel) ? accel : 0);
}

/**
 * Scales laser carving resistance & sweep length physically by planet radius and mass
 * so giant planets require sustained sweeping beams rather than shattering in 2 seconds.
 */
export function computePlanetCutResistance(
  radius: number,
  mass: number,
): { requiredSweepDistance: number; damageDampFactor: number } {
  const safeR = Number.isFinite(radius) ? Math.max(10, radius) : 40;
  const safeM = Number.isFinite(mass) ? Math.max(100, mass) : 1000;
  const requiredSweepDistance = safeR * (2.15 + Math.log10(1 + safeR / 30) * 0.9);
  const damageDampFactor = Math.max(
    0.12,
    Math.min(1.0, Math.pow(34 / safeR, 0.58) * Math.pow(1200 / safeM, 0.14)),
  );
  return { requiredSweepDistance, damageDampFactor };
}

export type ProceduralEarthBiome =
  | 'ocean'
  | 'beach'
  | 'plains'
  | 'forest'
  | 'desert'
  | 'mountains'
  | 'city';

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return (a * (1 - ux) + b * ux) * (1 - uz) + (c * (1 - ux) + d * ux) * uz;
}

function fbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return norm > 0 ? (sum / norm) * 2 - 1 : 0;
}

function peClamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function peSmoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  const t = peClamp01(span === 0 ? (x < edge0 ? 0 : 1) : (x - edge0) / span);
  return t * t * (3 - 2 * t);
}

function peLerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Baseline waterline shared by the infinite Earth terrain and the ocean shader. */
export const PROCEDURAL_EARTH_SEA_LEVEL = 0;

/**
 * Spacing of the settlement lattice. One seeded town candidate per 1.44 km cell
 * keeps settlements rare: most of the infinite world stays wilderness, so a
 * town always reads as a real destination rather than a tiled city strip.
 */
export const PROCEDURAL_SETTLEMENT_CELL = 1440;

export interface ProceduralSettlementInfo {
  key: string;
  cellX: number;
  cellZ: number;
  centerX: number;
  centerZ: number;
  /** Paved core radius (metres). Outskirts grade out to ~radius * 1.35. */
  radius: number;
  /** Distance between street centre-lines (metres). */
  streetSpacing: number;
  phaseX: number;
  phaseZ: number;
  /** Flattened town elevation, sampled once from the natural terrain at the centre. */
  plateauHeight: number;
  seed: number;
}

export interface ProceduralCityLot {
  occupied: boolean;
  park: boolean;
  centerX: number;
  centerZ: number;
  distanceFromCenter: number;
  downtown: number;
  height: number;
  width: number;
  depth: number;
  yaw: number;
  style: 'glass' | 'brick' | 'deco' | 'shed';
  crown: boolean;
  setback: boolean;
}

export interface ProceduralEarthTerrain {
  x: number;
  z: number;
  biome: ProceduralEarthBiome;
  height: number;
  /** Continental field, roughly -1..1, drives every height transition. */
  elevation: number;
  moisture: number;
  temperature: number;
  ridge: number;
  /** 0..1 paved-core density of the nearest settlement (0 = wilderness). */
  cityMask: number;
  isRoad: boolean;
  settlement: ProceduralSettlementInfo | null;
  distanceToCityCenter: number;
}

export interface ProceduralVegetation {
  treeDensity: number;
  coniferBias: number;
  palmBias: number;
  bushDensity: number;
  rockDensity: number;
  /** 0.75..1.35 size multiplier so forests never look cloned. */
  scaleBias: number;
}

export interface ProceduralTreeSite {
  cellX: number;
  cellZ: number;
  x: number;
  z: number;
  roll: number;
  speciesRoll: number;
  scaleRoll: number;
  yaw: number;
}

const settlementCache = new Map<string, ProceduralSettlementInfo | null>();

/** Cheap per-cell hash used only while rolling settlement candidates. */
function settlementHash(cellX: number, cellZ: number, salt: number): number {
  return hash2D(cellX * 31.7 + salt * 7.31, cellZ * 17.9 - salt * 3.17);
}

/**
 * Confirms a settlement is genuinely habitable: it must sit on gentle land,
 * above the waterline and below the alpine tree-line. Towns are *not* painted
 * on top of mountains or oceans.
 */
function settlementFits(info: ProceduralSettlementInfo): boolean {
  const centre = evalProceduralBaseTerrain(info.centerX, info.centerZ);
  return (
    centre.height > 2.6 &&
    centre.height < 34 &&
    centre.continent < 0.62 &&
    Math.hypot(info.centerX, info.centerZ) > 260
  );
}

export function getProceduralSettlement(
  cellX: number,
  cellZ: number,
): ProceduralSettlementInfo | null {
  const key = `${cellX},${cellZ}`;
  const cached = settlementCache.get(key);
  if (cached !== undefined) return cached;

  let info: ProceduralSettlementInfo | null = null;
  const roll = hash2D(cellX * 12.3 + 4.7, cellZ * 21.9 - 9.1);
  if (roll < 0.46) {
    const streetSpacing = 52 + settlementHash(cellX, cellZ, 4) * 14;
    const candidate: ProceduralSettlementInfo = {
      key: `${cellX}_${cellZ}`,
      cellX,
      cellZ,
      centerX: (cellX + 0.18 + settlementHash(cellX, cellZ, 1) * 0.64) * PROCEDURAL_SETTLEMENT_CELL,
      centerZ: (cellZ + 0.18 + settlementHash(cellX, cellZ, 2) * 0.64) * PROCEDURAL_SETTLEMENT_CELL,
      radius: 165 + settlementHash(cellX, cellZ, 3) * 115,
      streetSpacing,
      phaseX: settlementHash(cellX, cellZ, 5) * streetSpacing,
      phaseZ: settlementHash(cellX, cellZ, 6) * streetSpacing,
      plateauHeight: 0,
      seed: Math.floor(settlementHash(cellX, cellZ, 7) * 100000),
    };
    if (settlementFits(candidate)) {
      candidate.plateauHeight = evalProceduralBaseTerrain(candidate.centerX, candidate.centerZ).height;
      info = candidate;
    }
  }

  if (settlementCache.size > 4096) settlementCache.clear();
  settlementCache.set(key, info);
  return info;
}

/** Collects every real settlement touching an axis-aligned world-space box. */
export function getProceduralSettlementsInRange(
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): ProceduralSettlementInfo[] {
  const pad = 420;
  const out: ProceduralSettlementInfo[] = [];
  const c0x = Math.floor((minX - pad) / PROCEDURAL_SETTLEMENT_CELL);
  const c1x = Math.floor((maxX + pad) / PROCEDURAL_SETTLEMENT_CELL);
  const c0z = Math.floor((minZ - pad) / PROCEDURAL_SETTLEMENT_CELL);
  const c1z = Math.floor((maxZ + pad) / PROCEDURAL_SETTLEMENT_CELL);
  for (let cx = c0x; cx <= c1x; cx++) {
    for (let cz = c0z; cz <= c1z; cz++) {
      const info = getProceduralSettlement(cx, cz);
      if (info) out.push(info);
    }
  }
  return out;
}

/** Nearest settlement (with its graded outskirts) covering a world point. */
export function sampleProceduralSettlement(
  x: number,
  z: number,
): { info: ProceduralSettlementInfo; distance: number } | null {
  const sx = Number.isFinite(x) ? x : 0;
  const sz = Number.isFinite(z) ? z : 0;
  const pad = 400;
  const c0x = Math.floor((sx - pad) / PROCEDURAL_SETTLEMENT_CELL);
  const c1x = Math.floor((sx + pad) / PROCEDURAL_SETTLEMENT_CELL);
  const c0z = Math.floor((sz - pad) / PROCEDURAL_SETTLEMENT_CELL);
  const c1z = Math.floor((sz + pad) / PROCEDURAL_SETTLEMENT_CELL);
  let best: ProceduralSettlementInfo | null = null;
  let bestDist = Infinity;
  for (let cx = c0x; cx <= c1x; cx++) {
    for (let cz = c0z; cz <= c1z; cz++) {
      const info = getProceduralSettlement(cx, cz);
      if (!info) continue;
      const d = Math.hypot(sx - info.centerX, sz - info.centerZ);
      if (d < info.radius * 1.4 && d < bestDist) {
        best = info;
        bestDist = d;
      }
    }
  }
  return best ? { info: best, distance: bestDist } : null;
}

interface ProceduralBaseTerrain {
  height: number;
  continent: number;
  moisture: number;
  temperature: number;
  ridge: number;
}

/**
 * Continuous natural Earth height field (no per-biome height branches).
 * Ocean floor, shelf, beach, lowland hills and alpine ridges all come from the
 * same continental field, so biome borders never produce height cliffs.
 */
function evalProceduralBaseTerrain(x: number, z: number): ProceduralBaseTerrain {
  const sx = Number.isFinite(x) ? x : 0;
  const sz = Number.isFinite(z) ? z : 0;
  const dist0 = Math.hypot(sx, sz);

  // Landing corridor: smoothly lift the continent toward land near (0,0)
  // instead of punching a flat disc — the spawn stays a natural coastal meadow.
  const hubWeight = peSmoothstep(560, 120, dist0);
  let continent = fbm2D(sx * 0.00105 + 4.2, sz * 0.00105 - 7.1, 3) * 1.12;
  continent = peLerp(continent, Math.max(continent, 0.19), hubWeight);

  const ridge = 1 - Math.abs(fbm2D(sx * 0.0032 - 11.3, sz * 0.0032 + 5.7, 3));
  const detail = fbm2D(sx * 0.0135, sz * 0.0135, 2);
  const moisture = fbm2D(sx * 0.0015 + 31.4, sz * 0.0015 - 18.9, 3) * 1.12;

  const shelf = peSmoothstep(0.1, 0.62, -continent);
  const oceanFloor = -1.5 - 24 * shelf;
  const coastBlend = peSmoothstep(-0.15, -0.02, continent);
  const inland = peSmoothstep(-0.02, 0.13, continent);
  const upland = peSmoothstep(0.2, 0.64, continent);
  const highland = peSmoothstep(0.54, 0.94, continent);
  const landBase = 1 + 5.6 * inland + 18 * upland + 26 * highland;

  let height = peLerp(oceanFloor, landBase, coastBlend);
  const landMask = peSmoothstep(-0.12, 0.04, continent);
  height += detail * (0.9 + 3.2 * upland + 8 * highland) * landMask;
  height += Math.pow(ridge, 1.7) * 100 * peSmoothstep(0.52, 0.88, continent);

  const temperature =
    fbm2D(sx * 0.0007 - 52.7, sz * 0.0007 + 12.3, 2) - Math.max(0, height) * 0.0085;

  return { height, continent, moisture, temperature, ridge };
}

function classifyProceduralBiome(base: ProceduralBaseTerrain): ProceduralEarthBiome {
  const h = base.height;
  if (h <= 0.3) return 'ocean';
  if (h < 2.7 && base.continent < 0.14) return 'beach';
  if (h > 50 || (base.continent > 0.55 && h > 28)) return 'mountains';
  if (base.moisture < -0.3 && h < 26 && base.temperature > -0.35) return 'desert';
  if (base.moisture > 0.03) return 'forest';
  return 'plains';
}

/**
 * Full procedural Earth sample: continuous terrain height, natural biome and
 * the rare seeded settlement field (paved core, streets, graded outskirts).
 */
export function evalProceduralEarthTerrain(x: number, z: number): ProceduralEarthTerrain {
  const sx = Number.isFinite(x) ? x : 0;
  const sz = Number.isFinite(z) ? z : 0;
  const base = evalProceduralBaseTerrain(sx, sz);

  let height = base.height;
  let biome = classifyProceduralBiome(base);
  let cityMask = 0;
  let isRoad = false;
  let settlement: ProceduralSettlementInfo | null = null;
  let distanceToCityCenter = Infinity;

  if (base.height > 1.1) {
    const near = sampleProceduralSettlement(sx, sz);
    if (near) {
      const info = near.info;
      const distance = near.distance;
      settlement = info;
      distanceToCityCenter = distance;
      // Outskirts grade gently up into the town plateau over ~50% of the radius,
      // so a settlement never appears as a mesa dropped on the landscape.
      const urban = peSmoothstep(info.radius * 1.35, info.radius * 0.82, distance);
      height = peLerp(height, info.plateauHeight, urban * 0.97);
      cityMask = peSmoothstep(info.radius * 1.02, info.radius * 0.46, distance);
      if (urban > 0.42) biome = 'city';
      if (cityMask > 0.6) {
        const spacing = info.streetSpacing;
        const relX = sx - info.centerX + info.phaseX;
        const relZ = sz - info.centerZ + info.phaseZ;
        const dx = Math.abs(relX - Math.round(relX / spacing) * spacing);
        const dz = Math.abs(relZ - Math.round(relZ / spacing) * spacing);
        const half = 4.9;
        isRoad = dx <= half || dz <= half;
      }
    }
  }

  if (!Number.isFinite(height)) height = 0;

  return {
    x: sx,
    z: sz,
    biome,
    height,
    elevation: base.continent,
    moisture: base.moisture,
    temperature: base.temperature,
    ridge: base.ridge,
    cityMask,
    isRoad,
    settlement,
    distanceToCityCenter,
  };
}

/**
 * Legacy lightweight biome sampler (kept API-compatible for physics tests and
 * callers that only need the classic six fields).
 */
export function evalProceduralEarthBiome(
  x: number,
  z: number,
): {
  biome: ProceduralEarthBiome;
  height: number;
  elevation: number;
  moisture: number;
  cityMask: number;
  isRoad: boolean;
} {
  const t = evalProceduralEarthTerrain(x, z);
  return {
    biome: t.biome,
    height: t.height,
    elevation: t.elevation,
    moisture: t.moisture,
    cityMask: t.cityMask,
    isRoad: t.isRoad,
  };
}

/**
 * Per-biome vegetation budget. Densities ramp continuously with moisture so
 * forest edges dissolve into scrub instead of drawing a hard tree line.
 */
export function evalProceduralVegetation(t: ProceduralEarthTerrain): ProceduralVegetation {
  const cluster = fbm2D(t.x * 0.0055 + 71.3, t.z * 0.0055 - 33.1, 2) * 0.5 + 0.5;
  const wet = peSmoothstep(0.02, 0.34, t.moisture);
  const h = t.height;
  // Friendly landing clearing: no canopy spawned in Cel's face on arrival.
  if (Math.hypot(t.x, t.z) < 30) {
    return { treeDensity: 0, coniferBias: 0.2, palmBias: 0, bushDensity: 0, rockDensity: 0, scaleBias: 1 };
  }

  switch (t.biome) {
    case 'ocean':
      return { treeDensity: 0, coniferBias: 0, palmBias: 0, bushDensity: 0, rockDensity: 0, scaleBias: 1 };
    case 'beach':
      return {
        treeDensity: 0.012 + cluster * 0.028,
        coniferBias: 0,
        palmBias: 1,
        bushDensity: 0.03 + cluster * 0.04,
        rockDensity: 0.01,
        scaleBias: 0.8 + cluster * 0.35,
      };
    case 'desert':
      return {
        treeDensity: 0.006 + cluster * 0.012,
        coniferBias: 0,
        palmBias: 0.85,
        bushDensity: 0.012 + cluster * 0.02,
        rockDensity: 0.03 + cluster * 0.05,
        scaleBias: 0.75 + cluster * 0.3,
      };
    case 'mountains':
      return {
        treeDensity: peSmoothstep(80, 32, h) * (0.14 + wet * 0.12),
        coniferBias: 0.92,
        palmBias: 0,
        bushDensity: peSmoothstep(74, 40, h) * 0.07,
        rockDensity: 0.12 + t.ridge * 0.1,
        scaleBias: 0.85 + cluster * 0.4,
      };
    case 'city': {
      // Paved core stays clear except for real parks & vacant-plot greenery.
      if (t.cityMask > 0.62) {
        if (!t.isRoad && t.settlement) {
          const block = proceduralCityBlockIndex(t.settlement, t.x, t.z);
          const lot = evalProceduralCityLot(t.settlement, block.blockX, block.blockZ);
          if (lot.park) {
            return {
              treeDensity: 0.34,
              coniferBias: 0.2,
              palmBias: 0.05,
              bushDensity: 0.28,
              rockDensity: 0,
              scaleBias: 0.85,
            };
          }
          if (!lot.occupied) {
            return {
              treeDensity: 0.1,
              coniferBias: 0.2,
              palmBias: 0,
              bushDensity: 0.12,
              rockDensity: 0,
              scaleBias: 0.8,
            };
          }
        }
        return { treeDensity: 0, coniferBias: 0.2, palmBias: 0, bushDensity: 0, rockDensity: 0, scaleBias: 1 };
      }
      const verge = peSmoothstep(0.05, 0.6, t.cityMask);
      return {
        treeDensity: 0.04 + cluster * 0.09 + wet * 0.05,
        coniferBias: 0.28,
        palmBias: 0.06,
        bushDensity: 0.05 + cluster * 0.08,
        rockDensity: 0.005,
        scaleBias: 0.85 + cluster * 0.3 * (1 - verge),
      };
    }
    case 'forest':
      return {
        treeDensity: Math.min(0.82, 0.34 + wet * 0.34 + cluster * 0.14),
        coniferBias: 0.26 + peSmoothstep(16, 54, h) * 0.56,
        palmBias: 0,
        bushDensity: 0.3 + wet * 0.28,
        rockDensity: 0.008,
        scaleBias: 0.82 + cluster * 0.5,
      };
    default:
      return {
        treeDensity: Math.min(0.4, 0.01 + cluster * cluster * 0.1 + wet * 0.22),
        coniferBias: 0.24 + peSmoothstep(20, 60, h) * 0.5,
        palmBias: 0.02,
        bushDensity: 0.05 + cluster * 0.09,
        rockDensity: 0.008,
        scaleBias: 0.85 + cluster * 0.35,
      };
  }
}

/**
 * Deterministic tree-lattice site. The same cell index always resolves to the
 * same world position, so trees never re-randomise while chunks stream in/out.
 */
export function evalProceduralTreeSite(
  cellX: number,
  cellZ: number,
  cellSize: number,
): ProceduralTreeSite {
  const size = Number.isFinite(cellSize) && cellSize > 0.5 ? cellSize : 8;
  const jx = hash2D(cellX * 2.13 + 0.7, cellZ * 3.71 - 1.3);
  const jz = hash2D(cellX * 5.17 - 2.9, cellZ * 1.37 + 4.1);
  return {
    cellX,
    cellZ,
    x: cellX * size + (0.05 + jx * 0.9) * size,
    z: cellZ * size + (0.05 + jz * 0.9) * size,
    roll: hash2D(cellX * 7.7 + 11.3, cellZ * 11.9 - 5.1),
    speciesRoll: hash2D(cellX * 13.1 - 7.7, cellZ * 3.3 + 9.9),
    scaleRoll: hash2D(cellX * 3.9 + 21.1, cellZ * 7.3 - 13.7),
    yaw: hash2D(cellX * 9.3 - 3.1, cellZ * 5.9 + 17.3) * Math.PI * 2,
  };
}

/** Block lattice index containing a world point (streets are on integer lines). */
export function proceduralCityBlockIndex(
  info: ProceduralSettlementInfo,
  x: number,
  z: number,
): { blockX: number; blockZ: number } {
  const spacing = info.streetSpacing;
  const originX = info.centerX - info.phaseX;
  const originZ = info.centerZ - info.phaseZ;
  return {
    blockX: Math.floor((x - originX) / spacing),
    blockZ: Math.floor((z - originZ) / spacing),
  };
}

/**
 * Seeded contents of one city block: either an occupied lot (with believable
 * downtown→edge height falloff) or a park / vacant lot. Outskirts blocks use
 * small farmstead sheds instead of towers.
 */
export function evalProceduralCityLot(
  info: ProceduralSettlementInfo,
  blockX: number,
  blockZ: number,
): ProceduralCityLot {
  const spacing = info.streetSpacing;
  const centerX = info.centerX - info.phaseX + (blockX + 0.5) * spacing;
  const centerZ = info.centerZ - info.phaseZ + (blockZ + 0.5) * spacing;
  const dist = Math.hypot(centerX - info.centerX, centerZ - info.centerZ);
  const downtown = peClamp01(1 - dist / Math.max(1, info.radius * 0.86));

  const h0 = hash2D(blockX * 4.7 + info.seed * 0.013, blockZ * 8.3 - info.seed * 0.007);
  const h1 = hash2D(blockX * 9.1 - info.seed * 0.021, blockZ * 2.9 + info.seed * 0.011);
  const h2 = hash2D(blockX * 6.3 + info.seed * 0.005, blockZ * 12.7 - info.seed * 0.017);
  const h3 = hash2D(blockX * 3.1 - info.seed * 0.009, blockZ * 7.7 + info.seed * 0.019);
  const h4 = hash2D(blockX * 11.3 + info.seed * 0.003, blockZ * 5.1 - info.seed * 0.015);

  const base: ProceduralCityLot = {
    occupied: false,
    park: false,
    centerX,
    centerZ,
    distanceFromCenter: dist,
    downtown,
    height: 0,
    width: 0,
    depth: 0,
    yaw: 0,
    style: 'brick',
    crown: false,
    setback: false,
  };

  if (dist > info.radius * 0.98) return base;

  const outskirts = dist > info.radius * 0.7;
  const occupied = h0 > (outskirts ? 0.72 : 0.14);
  if (!occupied) {
    base.park = !outskirts && h1 > 0.35;
    return base;
  }

  if (outskirts) {
    Object.assign(base, {
      occupied: true,
      style: 'shed' as const,
      height: 3.2 + h1 * 4.2,
      width: 7 + h2 * 8,
      depth: 6 + h3 * 7,
      yaw: (h4 - 0.5) * 0.5,
      crown: false,
      setback: false,
    });
    return base;
  }

  const tower = 7 + Math.pow(downtown, 1.5) * 46;
  const height = tower * (0.62 + h1 * 0.72);
  Object.assign(base, {
    occupied: true,
    style: downtown > 0.6 && h4 > 0.45 ? ('glass' as const) : downtown > 0.28 ? (h4 > 0.5 ? ('deco' as const) : ('brick' as const)) : ('brick' as const),
    height,
    width: spacing * (0.5 + h2 * 0.18),
    depth: spacing * (0.48 + h3 * 0.18),
    yaw: (h4 - 0.5) * 0.24,
    crown: height > 32,
    setback: height > 42,
  });
  return base;
}

/**
 * Determines whether a Story Mission, Daily Bounty, Side Quest, or Space Villain chapter
 * has become impossible because Earth or its required target celestial body was destroyed.
 */
export function isMissionImpossibleDueToDestroyedPlanets(
  destroyedBodyIds: readonly string[],
  targetPlanetId?: string,
): boolean {
  if (!Array.isArray(destroyedBodyIds) || destroyedBodyIds.length === 0) return false;
  if (destroyedBodyIds.includes('earth') && (!targetPlanetId || targetPlanetId === 'earth')) {
    return true;
  }
  if (targetPlanetId && destroyedBodyIds.includes(targetPlanetId)) {
    return true;
  }
  return false;
}

/**
 * Clamps a cloth cape vertex inside Cel's local bodyTilt frame so it remains strictly
 * in the rear hemisphere behind the torso and within finite collar tether bounds.
 */
export function clampCapeLocalVertex(
  lx: number,
  ly: number,
  lz: number,
  anchorX: number,
  anchorY: number,
  anchorZ: number,
  maxDist: number,
  minBackZ = -0.14,
): { x: number; y: number; z: number } {
  const safeAx = Number.isFinite(anchorX) ? anchorX : 0;
  const safeAy = Number.isFinite(anchorY) ? anchorY : 1.52;
  const safeAz = Number.isFinite(anchorZ) ? anchorZ : -0.17;
  const safeMax = Number.isFinite(maxDist) ? Math.max(0.05, maxDist) : 1.25;
  const safeBackZ = Number.isFinite(minBackZ) ? minBackZ : -0.14;

  let x = Number.isFinite(lx) ? lx : safeAx;
  let y = Number.isFinite(ly) ? ly : safeAy - 0.2;
  let z = Number.isFinite(lz) ? lz : safeBackZ - 0.04;

  if (z > safeBackZ) {
    z = safeBackZ;
  }

  const dx = x - safeAx;
  const dy = y - safeAy;
  const dz = z - safeAz;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > safeMax * safeMax) {
    const dist = Math.sqrt(distSq) || 1;
    const scale = safeMax / dist;
    x = safeAx + dx * scale;
    y = safeAy + dy * scale;
    z = Math.min(safeBackZ, safeAz + dz * scale);
  }
  return { x, y, z };
}

/**
 * Declutters overlapping 3D-projected space body tags, enforces HUD safe margins,
 * nudges nearby pills vertically, and drops lowest-priority overflow labels cleanly.
 */
export function declutterSpaceLabels(
  labels: readonly SpacePlanetLabel[],
  viewportWidth = 1280,
  viewportHeight = 720,
  isMobile = false,
): SpacePlanetLabel[] {
  if (!Array.isArray(labels) || labels.length === 0) return [];
  const safeW = Number.isFinite(viewportWidth) ? Math.max(320, viewportWidth) : 1280;
  const safeH = Number.isFinite(viewportHeight) ? Math.max(240, viewportHeight) : 720;
  const compact = isMobile || safeH < 520 || safeW < 780;

  const topSafeY = compact ? 0.16 : 0.19;
  const bottomSafeY = compact ? 0.72 : 0.84;
  const minX = compact ? 0.12 : 0.08;
  const maxX = compact ? 0.88 : 0.92;
  const maxVisible = compact ? 5 : 9;

  const priorityOf = (l: SpacePlanetLabel): number => {
    let score = 0;
    if (l.id === 'earth') score += 100000;
    if (l.sliced || l.integrity < 99) score += 40000;
    if (l.category === 'star' || l.category === 'blackhole' || l.category === 'galaxy') score += 22000;
    if (l.isLandable) score += 9000;
    const dist = Number.isFinite(l.distance) ? Math.max(100, l.distance) : 999999;
    score += 180000 / dist;
    return score;
  };

  const candidates = labels
    .filter((l) =>
      Number.isFinite(l.x) &&
      Number.isFinite(l.y) &&
      l.x >= 0.03 &&
      l.x <= 0.97 &&
      l.y >= 0.04 &&
      l.y <= 0.96,
    )
    .sort((a, b) => priorityOf(b) - priorityOf(a));

  const placed: Array<{ label: SpacePlanetLabel; left: number; right: number; top: number; bottom: number }> = [];
  const out: SpacePlanetLabel[] = [];
  const charNormW = (compact ? 6.6 : 7.4) / safeW;
  const padNormW = (compact ? 22 : 28) / safeW;
  const boxH = Math.max(0.042, (compact ? 26 : 30) / safeH);

  for (const item of candidates) {
    if (out.length >= maxVisible) break;
    const boxW = Math.min(0.32, Math.max(0.095, (item.name.length + 7) * charNormW + padNormW));
    const clampedX = Math.max(minX + boxW * 0.42, Math.min(maxX - boxW * 0.42, item.x));
    const baseY = Math.max(topSafeY + boxH * 0.5, Math.min(bottomSafeY - boxH * 0.5, item.y));

    const offsets = [0, -boxH * 1.15, boxH * 1.15, -boxH * 2.25, boxH * 2.25];
    let chosenY: number | null = null;
    for (const dy of offsets) {
      const testY = baseY + dy;
      if (testY - boxH * 0.5 < topSafeY || testY + boxH * 0.5 > bottomSafeY) continue;
      const left = clampedX - boxW * 0.5;
      const right = clampedX + boxW * 0.5;
      const top = testY - boxH * 0.5;
      const bottom = testY + boxH * 0.5;
      let collides = false;
      for (const p of placed) {
        if (left < p.right && right > p.left && top < p.bottom && bottom > p.top) {
          collides = true;
          break;
        }
      }
      if (!collides) {
        chosenY = testY;
        placed.push({ label: item, left, right, top, bottom });
        break;
      }
    }

    if (chosenY !== null) {
      out.push({
        ...item,
        x: clampedX,
        y: chosenY,
      });
    }
  }
  return out;
}

/**
 * Computes solar proximity bloom glare & exposure scaling strictly gated on active user Bloom.
 */
export function computeStarProximityGlare(
  distToSurface: number,
  starRadius: number,
  bloomIntensity: number,
): { glareFactor: number; bloomStrengthBoost: number; exposureBoost: number } {
  if (!Number.isFinite(bloomIntensity) || bloomIntensity <= 0.01) {
    return { glareFactor: 0, bloomStrengthBoost: 0, exposureBoost: 0 };
  }
  const safeDist = Number.isFinite(distToSurface) ? Math.max(0, distToSurface) : 1e9;
  const safeR = Number.isFinite(starRadius) ? Math.max(60, starRadius) : 600;
  const reach = safeR * 8.5 + 1200;
  if (safeDist >= reach) {
    return { glareFactor: 0, bloomStrengthBoost: 0, exposureBoost: 0 };
  }
  const prox = Math.max(0, Math.min(1, 1 - safeDist / reach));
  const curve = Math.pow(prox, 1.45);
  const bloomScale = Math.max(0.2, Math.min(1.6, bloomIntensity / 0.34));
  return {
    glareFactor: curve * 3.4 * bloomScale,
    bloomStrengthBoost: curve * 0.92 * bloomScale,
    exposureBoost: curve * 0.34 * Math.min(1.25, bloomScale),
  };
}

// Legacy compact solar systems (NASA_VISUAL_ORBIT_SCALE 5.4): the restored
// spacing keeps every authored orbit inside one streamed sector.
export const COSMIC_SECTOR_SIZE = 48000;

export type CosmicSystemArchetype =
  | 'binary_tatooine'
  | 'trinary'
  | 'trappist_chain'
  | 'lava_carbon_55cancri'
  | 'hot_jupiter_kelt9b'
  | 'pulsar_psr1257'
  | 'superionic_ice'
  | 'rogue_planet'
  | 'spiral_galaxy';

export interface InfiniteCosmicBodySeed {
  id: string;
  name: string;
  category: 'star' | 'planet' | 'gas' | 'moon' | 'blackhole' | 'galaxy';
  texKind:
    | 'sun'
    | 'mercury'
    | 'venus'
    | 'mars'
    | 'jupiter'
    | 'saturn'
    | 'uranus'
    | 'neptune'
    | 'moon'
    | 'io'
    | 'europa'
    | 'titan'
    | 'pluto'
    | 'pyros'
    | 'cryo'
    | 'blackhole'
    | 'pulsar'
    | 'galaxy';
  radius: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  orbitRadius: number;
  orbitSpeed: number;
  orbitPhase: number;
  ringColor?: string;
  starColor?: string;
  starCoronaColor?: string;
  isLandable: boolean;
  mass: number;
  hasTwinStarPartner?: boolean;
}

export interface InfiniteCosmicSector {
  key: string;
  sx: number;
  sy: number;
  sz: number;
  archetype: CosmicSystemArchetype;
  systemName: string;
  centerX: number;
  centerY: number;
  centerZ: number;
  bodies: InfiniteCosmicBodySeed[];
}

function hashSector3(sx: number, sy: number, sz: number, salt: number): number {
  const n = Math.sin(sx * 127.1 + sy * 311.7 + sz * 74.7 + salt * 19.31) * 43758.5453123;
  return n - Math.floor(n);
}

const EXO_PREFIXES = [
  'KEPLER', 'TRAPPIST', 'PROXIMA', 'GLIESE', 'CANCRI', 'KELT', 'WASP', 'PSR',
  'CYGNUS', 'VEGA', 'ALTAIR', 'DENEB', 'ARCTURUS', 'ANDROMEDA', 'ORION', 'CARINA',
];

/**
 * Deterministic infinite 3D cosmic sector generator seeded by NASA exoplanet & galactic classes
 * (binary Tatooine suns, trinary stars, 55 Cancri e magma-diamond super-Earths, pulsars,
 * TRAPPIST-1 resonant chains, KELT-9b ultra-hot Jupiters, rogue worlds, and spiral galaxies).
 */
export function generateInfiniteCosmicSector(sx: number, sy: number, sz: number): InfiniteCosmicSector {
  const ix = Math.round(Number.isFinite(sx) ? sx : 0);
  const iy = Math.round(Number.isFinite(sy) ? sy : 0);
  const iz = Math.round(Number.isFinite(sz) ? sz : 0);
  const key = `${ix},${iy},${iz}`;
  const centerX = ix * COSMIC_SECTOR_SIZE + (hashSector3(ix, iy, iz, 1) - 0.5) * 9000;
  const centerY = iy * COSMIC_SECTOR_SIZE + (hashSector3(ix, iy, iz, 2) - 0.5) * 6000;
  const centerZ = iz * COSMIC_SECTOR_SIZE + (hashSector3(ix, iy, iz, 3) - 0.5) * 9000;

  // Keep the inner handcrafted Sol/Sirius/Andromeda neighborhood around origin unobstructed
  if (Math.abs(ix) <= 1 && Math.abs(iy) <= 1 && Math.abs(iz) <= 1) {
    return {
      key,
      sx: ix,
      sy: iy,
      sz: iz,
      archetype: 'trappist_chain',
      systemName: 'CORE SECTOR',
      centerX: ix * COSMIC_SECTOR_SIZE,
      centerY: iy * COSMIC_SECTOR_SIZE,
      centerZ: iz * COSMIC_SECTOR_SIZE,
      bodies: [],
    };
  }

  const rType = hashSector3(ix, iy, iz, 4);
  const archetypes: CosmicSystemArchetype[] = [
    'binary_tatooine',
    'trinary',
    'trappist_chain',
    'lava_carbon_55cancri',
    'hot_jupiter_kelt9b',
    'pulsar_psr1257',
    'superionic_ice',
    'rogue_planet',
    'spiral_galaxy',
  ];
  const archetype = archetypes[Math.min(archetypes.length - 1, Math.floor(rType * archetypes.length))];
  const prefix = EXO_PREFIXES[Math.floor(hashSector3(ix, iy, iz, 5) * EXO_PREFIXES.length)];
  const catalogNum = 100 + Math.floor(hashSector3(ix, iy, iz, 6) * 8900);
  const systemName = `${prefix}-${catalogNum}`;
  const bodies: InfiniteCosmicBodySeed[] = [];

  if (archetype === 'spiral_galaxy') {
    bodies.push({
      id: `sec_${key}_gal`,
      name: `${systemName} GALAXY`,
      category: 'galaxy',
      texKind: 'galaxy',
      radius: 1900 + Math.round(hashSector3(ix, iy, iz, 7) * 900),
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#a78bfa',
      starCoronaColor: '#38bdf8',
      isLandable: false,
      mass: 220000,
    });
    bodies.push({
      id: `sec_${key}_sat`,
      name: `${systemName} CORE WORLD`,
      category: 'planet',
      texKind: 'titan',
      radius: 115,
      offsetX: 4600,
      offsetY: 180,
      offsetZ: -1900,
      orbitRadius: 4980,
      orbitSpeed: 0.015,
      orbitPhase: hashSector3(ix, iy, iz, 8) * Math.PI * 2,
      isLandable: true,
      mass: 4200,
    });
  } else if (archetype === 'binary_tatooine') {
    bodies.push({
      id: `sec_${key}_starA`,
      name: `${systemName} A (BINARY)`,
      category: 'star',
      texKind: 'sun',
      radius: 620,
      offsetX: -880,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#ffd27d',
      starCoronaColor: '#ff7b29',
      isLandable: false,
      mass: 160000,
      hasTwinStarPartner: true,
    });
    bodies.push({
      id: `sec_${key}_starB`,
      name: `${systemName} B (RED DWARF)`,
      category: 'star',
      texKind: 'sun',
      radius: 410,
      offsetX: 880,
      offsetY: 40,
      offsetZ: 240,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#ff6b4a',
      starCoronaColor: '#ff2e1f',
      isLandable: false,
      mass: 95000,
    });
    bodies.push({
      id: `sec_${key}_p1`,
      name: `${systemName}-b (CIRCUMBINARY)`,
      category: 'planet',
      texKind: 'mars',
      radius: 130,
      offsetX: 4400,
      offsetY: -80,
      offsetZ: 1200,
      orbitRadius: 4560,
      orbitSpeed: 0.018,
      orbitPhase: hashSector3(ix, iy, iz, 9) * Math.PI * 2,
      isLandable: true,
      mass: 4600,
    });
    bodies.push({
      id: `sec_${key}_p2`,
      name: `${systemName}-c (RING GIANT)`,
      category: 'gas',
      texKind: 'saturn',
      radius: 260,
      offsetX: -6200,
      offsetY: 160,
      offsetZ: 3800,
      orbitRadius: 7270,
      orbitSpeed: 0.011,
      orbitPhase: hashSector3(ix, iy, iz, 10) * Math.PI * 2,
      ringColor: '#f5c27a',
      isLandable: true,
      mass: 18500,
    });
  } else if (archetype === 'trinary') {
    bodies.push({
      id: `sec_${key}_star1`,
      name: `${systemName} ALPHA`,
      category: 'star',
      texKind: 'sun',
      radius: 560,
      offsetX: -1100,
      offsetY: 0,
      offsetZ: -450,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#fff1c1',
      starCoronaColor: '#ffb74d',
      isLandable: false,
      mass: 140000,
    });
    bodies.push({
      id: `sec_${key}_star2`,
      name: `${systemName} BETA`,
      category: 'star',
      texKind: 'sun',
      radius: 420,
      offsetX: 980,
      offsetY: 120,
      offsetZ: -520,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#ff9654',
      starCoronaColor: '#ff5232',
      isLandable: false,
      mass: 90000,
    });
    bodies.push({
      id: `sec_${key}_star3`,
      name: `${systemName} PROXIMA`,
      category: 'star',
      texKind: 'sun',
      radius: 300,
      offsetX: 120,
      offsetY: -180,
      offsetZ: 1550,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#8fd3ff',
      starCoronaColor: '#38bdf8',
      isLandable: false,
      mass: 68000,
    });
    bodies.push({
      id: `sec_${key}_p1`,
      name: `${systemName}-e (TRI-SUN WORLD)`,
      category: 'planet',
      texKind: 'venus',
      radius: 140,
      offsetX: 5200,
      offsetY: 90,
      offsetZ: 2800,
      orbitRadius: 5900,
      orbitSpeed: 0.015,
      orbitPhase: hashSector3(ix, iy, iz, 11) * Math.PI * 2,
      isLandable: true,
      mass: 5200,
    });
  } else if (archetype === 'pulsar_psr1257') {
    bodies.push({
      id: `sec_${key}_pulsar`,
      name: `PSR ${catalogNum} (PULSAR)`,
      category: 'star',
      texKind: 'pulsar',
      radius: 260,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#a5f3fc',
      starCoronaColor: '#a855f7',
      isLandable: false,
      mass: 185000,
    });
    bodies.push({
      id: `sec_${key}_p1`,
      name: `PSR ${catalogNum}-b (DIAMOND WORLD)`,
      category: 'planet',
      texKind: 'cryo',
      radius: 125,
      offsetX: 3400,
      offsetY: 0,
      offsetZ: 1400,
      orbitRadius: 3670,
      orbitSpeed: 0.025,
      orbitPhase: hashSector3(ix, iy, iz, 12) * Math.PI * 2,
      ringColor: '#38bdf8',
      isLandable: true,
      mass: 6400,
    });
    bodies.push({
      id: `sec_${key}_p2`,
      name: `PSR ${catalogNum}-c (DRAUGR)`,
      category: 'planet',
      texKind: 'europa',
      radius: 105,
      offsetX: -4800,
      offsetY: -120,
      offsetZ: 2200,
      orbitRadius: 5280,
      orbitSpeed: 0.016,
      orbitPhase: hashSector3(ix, iy, iz, 13) * Math.PI * 2,
      isLandable: true,
      mass: 3900,
    });
  } else if (archetype === 'lava_carbon_55cancri') {
    bodies.push({
      id: `sec_${key}_star`,
      name: `${systemName} PRIME`,
      category: 'star',
      texKind: 'sun',
      radius: 660,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#ffe082',
      starCoronaColor: '#ff7043',
      isLandable: false,
      mass: 175000,
    });
    bodies.push({
      id: `sec_${key}_lava`,
      name: `${systemName} e (MAGMA OCEAN)`,
      category: 'planet',
      texKind: 'pyros',
      radius: 145,
      offsetX: 2500,
      offsetY: 40,
      offsetZ: 800,
      orbitRadius: 2625,
      orbitSpeed: 0.032,
      orbitPhase: hashSector3(ix, iy, iz, 14) * Math.PI * 2,
      isLandable: true,
      mass: 7200,
    });
    bodies.push({
      id: `sec_${key}_io`,
      name: `${systemName} f (SULFUR WORLD)`,
      category: 'planet',
      texKind: 'io',
      radius: 118,
      offsetX: -4300,
      offsetY: -60,
      offsetZ: -1700,
      orbitRadius: 4620,
      orbitSpeed: 0.017,
      orbitPhase: hashSector3(ix, iy, iz, 15) * Math.PI * 2,
      isLandable: true,
      mass: 4100,
    });
  } else if (archetype === 'hot_jupiter_kelt9b') {
    bodies.push({
      id: `sec_${key}_star`,
      name: `${systemName} BLUE HYPERGIANT`,
      category: 'star',
      texKind: 'sun',
      radius: 780,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#b3e5fc',
      starCoronaColor: '#38bdf8',
      isLandable: false,
      mass: 210000,
    });
    bodies.push({
      id: `sec_${key}_jup`,
      name: `${systemName} b (ULTRA-HOT JUPITER)`,
      category: 'gas',
      texKind: 'jupiter',
      radius: 340,
      offsetX: 3800,
      offsetY: 0,
      offsetZ: -1200,
      orbitRadius: 3985,
      orbitSpeed: 0.021,
      orbitPhase: hashSector3(ix, iy, iz, 16) * Math.PI * 2,
      isLandable: true,
      mass: 24000,
    });
    bodies.push({
      id: `sec_${key}_titan`,
      name: `${systemName} MOON HAWAII-IX`,
      category: 'moon',
      texKind: 'titan',
      radius: 82,
      offsetX: 4650,
      offsetY: 110,
      offsetZ: -1850,
      orbitRadius: 5000,
      orbitSpeed: 0.028,
      orbitPhase: hashSector3(ix, iy, iz, 17) * Math.PI * 2,
      isLandable: true,
      mass: 1650,
    });
  } else if (archetype === 'trappist_chain') {
    bodies.push({
      id: `sec_${key}_star`,
      name: `${systemName} RED DWARF`,
      category: 'star',
      texKind: 'sun',
      radius: 440,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#ff7043',
      starCoronaColor: '#d84315',
      isLandable: false,
      mass: 110000,
    });
    bodies.push({
      id: `sec_${key}_1e`,
      name: `${systemName}-e (OCEAN EARTH)`,
      category: 'planet',
      texKind: 'neptune',
      radius: 132,
      offsetX: 2300,
      offsetY: 0,
      offsetZ: 600,
      orbitRadius: 2380,
      orbitSpeed: 0.024,
      orbitPhase: 0.4,
      isLandable: true,
      mass: 4800,
    });
    bodies.push({
      id: `sec_${key}_1f`,
      name: `${systemName}-f (AMBER DUSK)`,
      category: 'planet',
      texKind: 'mars',
      radius: 120,
      offsetX: -3600,
      offsetY: 80,
      offsetZ: 1400,
      orbitRadius: 3860,
      orbitSpeed: 0.017,
      orbitPhase: 2.3,
      isLandable: true,
      mass: 4200,
    });
    bodies.push({
      id: `sec_${key}_1g`,
      name: `${systemName}-g (GLACIER SUPER-EARTH)`,
      category: 'planet',
      texKind: 'uranus',
      radius: 152,
      offsetX: 1600,
      offsetY: -70,
      offsetZ: -5100,
      orbitRadius: 5345,
      orbitSpeed: 0.012,
      orbitPhase: 4.1,
      ringColor: '#7dd3fc',
      isLandable: true,
      mass: 6100,
    });
  } else if (archetype === 'superionic_ice') {
    bodies.push({
      id: `sec_${key}_star`,
      name: `${systemName} GOLDEN SUBGIANT`,
      category: 'star',
      texKind: 'sun',
      radius: 580,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      starColor: '#ffd54f',
      starCoronaColor: '#ff8f00',
      isLandable: false,
      mass: 152000,
    });
    bodies.push({
      id: `sec_${key}_gj`,
      name: `${systemName} b (BURNING ICE GIANT)`,
      category: 'gas',
      texKind: 'neptune',
      radius: 265,
      offsetX: 3900,
      offsetY: 60,
      offsetZ: 1100,
      orbitRadius: 4052,
      orbitSpeed: 0.019,
      orbitPhase: 1.5,
      ringColor: '#38bdf8',
      isLandable: true,
      mass: 16500,
    });
    bodies.push({
      id: `sec_${key}_pl`,
      name: `${systemName} c (FROZEN SHARD)`,
      category: 'planet',
      texKind: 'pluto',
      radius: 95,
      offsetX: -5600,
      offsetY: -90,
      offsetZ: -1900,
      orbitRadius: 5915,
      orbitSpeed: 0.011,
      orbitPhase: 3.9,
      isLandable: true,
      mass: 2400,
    });
  } else {
    // rogue_planet
    bodies.push({
      id: `sec_${key}_rogue`,
      name: `ROGUE ${systemName}`,
      category: 'planet',
      texKind: 'cryo',
      radius: 210,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      orbitRadius: 0,
      orbitSpeed: 0,
      orbitPhase: 0,
      ringColor: '#a855f7',
      isLandable: true,
      mass: 9200,
    });
    bodies.push({
      id: `sec_${key}_moon`,
      name: `${systemName} CAPTURED MOON`,
      category: 'moon',
      texKind: 'moon',
      radius: 74,
      offsetX: 1150,
      offsetY: 140,
      offsetZ: -640,
      orbitRadius: 1320,
      orbitSpeed: 0.03,
      orbitPhase: 0.8,
      isLandable: true,
      mass: 1400,
    });
  }

  return {
    key,
    sx: ix,
    sy: iy,
    sz: iz,
    archetype,
    systemName,
    centerX,
    centerY,
    centerZ,
    bodies,
  };
}

export interface CosmicHazardDrainInput {
  isInsideSun: boolean;
  isInsideBlackHole: boolean;
  /** True only for the Dark Cel form. */
  isDarkCel: boolean;
  /** True for the Shadow Cel form (same cosmic survival, lower power). */
  isShadowCel?: boolean;
  /** True for the final Celestial Cel form. */
  isCelestial?: boolean;
  godMode: boolean;
}

/**
 * Computes cosmic HP drain per second:
 * - Normal Cel inside a Star or Black Hole takes 3 HP/s (Shadow/Dark forms take 1 HP per 10s = 0.1 HP/s).
 * - Outside stars/black holes in deep space vacuum: Normal Cel takes 1 HP/s, ascended forms take 0 HP/s.
 */
export function computeCosmicHazardDrainPerSec(input: CosmicHazardDrainInput): number {
  if (input.godMode) return 0;
  const ascended = input.isDarkCel || Boolean(input.isShadowCel) || Boolean(input.isCelestial);
  if (input.isInsideSun || input.isInsideBlackHole) {
    return ascended ? 0.1 : 3.0;
  }
  return ascended ? 0 : 1.0;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/**
 * Computes smooth planetary daylight illumination factor in [0, 1] from the entry normal
 * (planet center -> entry point) and direction toward the local host star.
 * Sunlit hemisphere approaches 1.0, terminator creates a sleek dusk gradient, dark hemisphere approaches 0.0.
 */
export function computePlanetaryDaylightFactor(entryNormal: Vec3Like, toSunDir: Vec3Like): number {
  const nLenSq = entryNormal.x * entryNormal.x + entryNormal.y * entryNormal.y + entryNormal.z * entryNormal.z;
  const sLenSq = toSunDir.x * toSunDir.x + toSunDir.y * toSunDir.y + toSunDir.z * toSunDir.z;
  if (!Number.isFinite(nLenSq) || !Number.isFinite(sLenSq) || nLenSq < 1e-8 || sLenSq < 1e-8) {
    return 1.0;
  }
  const nLen = Math.sqrt(nLenSq);
  const sLen = Math.sqrt(sLenSq);
  const dot =
    (entryNormal.x * toSunDir.x + entryNormal.y * toSunDir.y + entryNormal.z * toSunDir.z) /
    (nLen * sLen);
  if (!Number.isFinite(dot)) return 1.0;
  const t = Math.max(0, Math.min(1, (dot + 0.22) / 0.5));
  return t * t * (3 - 2 * t);
}

export interface HudWakeTrackState {
  hp: number;
  vehicleHp: number;
  isDriving: boolean;
  damageFlash: number;
  speedMph: number;
  altitudeM: number;
  spaceSpeedLabel: string;
  flightAccelTier: number;
  playerX: number;
  playerZ: number;
  notoriety: number;
  planetsDestroyed: number;
  darkCelActive: boolean;
  shadowCelActive: boolean;
  combo: number;
  activeMissionId: string | null;
  missionsCompleted: number;
  villainChapter: number;
  villainProgress: number;
  chaosPoints: number;
  district: string;
  interiorName: string | null;
  earthMode: string;
  inSpace: boolean;
  isFlying: boolean;
  isGliding: boolean;
  isWallRunning: boolean;
  isSwinging: boolean;
  isHealing: boolean;
  spacePowerMode: string;
  nearestPlanetName: string;
  nearestPlanetIntegrity: number;
  nearestPlanetSliced: boolean;
  landedPlanetId: string | null;
  spaceHazardRate: number;
  laserActive: boolean;
  superLaserActive: boolean;
  superLaserCharge: number;
  chargePct: number;
  parryFlash: number;
  telekinesisActive: boolean;
  tendrilsCd: number;
  bioSlamCd: number;
  devastatorCd: number;
  superLaserCd: number;
  laserHeat: number;
  hasActiveInput: boolean;
}

/**
 * Pure detector returning all HUD widget IDs that should wake immediately on state,
 * motion, or held-key input changes so the HUD updates live while holding keys.
 */
export function evaluateHudWakeTriggers(
  prev: HudWakeTrackState,
  curr: HudWakeTrackState,
): HudWidgetId[] {
  const wakeSet = new Set<HudWidgetId>();

  const movedDist = Math.hypot(curr.playerX - prev.playerX, curr.playerZ - prev.playerZ);
  if (
    curr.hp !== prev.hp ||
    curr.vehicleHp !== prev.vehicleHp ||
    curr.isDriving !== prev.isDriving ||
    curr.damageFlash > 0.05 ||
    Math.abs(curr.speedMph - prev.speedMph) >= 1 ||
    Math.abs(curr.altitudeM - prev.altitudeM) >= 1 ||
    curr.spaceSpeedLabel !== prev.spaceSpeedLabel ||
    curr.isFlying !== prev.isFlying ||
    curr.isGliding !== prev.isGliding ||
    curr.isWallRunning !== prev.isWallRunning ||
    curr.isSwinging !== prev.isSwinging ||
    curr.chargePct > 0.04 ||
    curr.superLaserCharge > 0.02 ||
    curr.hasActiveInput
  ) {
    wakeSet.add('vitals');
  }

  if (
    curr.notoriety !== prev.notoriety ||
    curr.planetsDestroyed !== prev.planetsDestroyed ||
    curr.darkCelActive !== prev.darkCelActive ||
    curr.shadowCelActive !== prev.shadowCelActive ||
    (curr.combo > 1 && curr.combo !== prev.combo)
  ) {
    wakeSet.add('heat');
  }

  if (
    curr.activeMissionId !== prev.activeMissionId ||
    curr.missionsCompleted !== prev.missionsCompleted ||
    curr.villainChapter !== prev.villainChapter ||
    curr.villainProgress !== prev.villainProgress ||
    curr.chaosPoints !== prev.chaosPoints
  ) {
    wakeSet.add('mission');
  }

  if (
    curr.district !== prev.district ||
    curr.interiorName !== prev.interiorName ||
    curr.earthMode !== prev.earthMode ||
    curr.isDriving !== prev.isDriving ||
    curr.inSpace !== prev.inSpace ||
    movedDist > 0.25 ||
    (curr.hasActiveInput && !curr.inSpace)
  ) {
    wakeSet.add('minimap');
  }

  if (
    curr.laserActive ||
    curr.superLaserActive ||
    curr.superLaserCharge > 0.03 ||
    curr.chargePct > 0.04 ||
    curr.parryFlash > 0.05 ||
    curr.telekinesisActive ||
    curr.tendrilsCd > 0.05 ||
    curr.bioSlamCd > 0.05 ||
    curr.devastatorCd > 0.05 ||
    curr.superLaserCd > 0.05 ||
    curr.laserHeat > 10 ||
    curr.isFlying !== prev.isFlying ||
    curr.isGliding !== prev.isGliding ||
    curr.isWallRunning !== prev.isWallRunning ||
    curr.isHealing ||
    curr.spacePowerMode !== prev.spacePowerMode
  ) {
    wakeSet.add('powers');
  }

  if (
    curr.inSpace !== prev.inSpace ||
    curr.nearestPlanetName !== prev.nearestPlanetName ||
    curr.nearestPlanetIntegrity !== prev.nearestPlanetIntegrity ||
    curr.nearestPlanetSliced !== prev.nearestPlanetSliced ||
    curr.landedPlanetId !== prev.landedPlanetId ||
    curr.spacePowerMode !== prev.spacePowerMode ||
    curr.spaceSpeedLabel !== prev.spaceSpeedLabel ||
    curr.flightAccelTier !== prev.flightAccelTier ||
    curr.spaceHazardRate !== prev.spaceHazardRate ||
    (curr.inSpace && curr.hasActiveInput)
  ) {
    wakeSet.add('spaceBar');
  }

  return Array.from(wakeSet);
}

/**
 * Computes world-space billboard corona/flare sprite scale and opacity for stars
 * so stars (especially Sol) stay vividly luminous even from outer planets or other galaxies,
 * without blinding close-range photosphere detail.
 */
export function computeDistantStarBillboardScale(
  distToCenter: number,
  starRadius: number,
  isPrimarySun = false,
  bloomIntensity = 0.34,
): { spriteScale: number; opacity: number } {
  const safeR = Number.isFinite(starRadius) ? Math.max(40, starRadius) : 600;
  const safeDist = Number.isFinite(distToCenter) ? Math.max(safeR, distToCenter) : safeR * 10;
  const bloomBoost = Number.isFinite(bloomIntensity)
    ? Math.max(0, Math.min(0.45, bloomIntensity * 0.55))
    : 0;

  const baseNearScale = safeR * (isPrimarySun ? 2.55 : 2.35);
  const angularFactor = (isPrimarySun ? 0.088 : 0.052) * (1 + bloomBoost);
  const angularScale = safeDist * angularFactor;
  const maxScale = Math.max(baseNearScale, safeDist * (isPrimarySun ? 0.16 : 0.11));
  const spriteScale = Math.min(maxScale, Math.max(baseNearScale, angularScale));

  const farRatio = Math.max(0, Math.min(1, (safeDist - safeR * 1.8) / (safeR * 5.2)));
  const smoothFar = farRatio * farRatio * (3 - 2 * farRatio);
  const minOp = isPrimarySun ? 0.68 : 0.54;
  const maxOp = isPrimarySun ? 1.0 : 0.98;
  const opacity = minOp + (maxOp - minOp) * smoothFar;

  return { spriteScale, opacity };
}

/**
 * Parses custom distance textbox entries (e.g. "15000", "15,000", "25km", "2.5k")
 * and clamps into [min, max], returning fallback when empty or non-numeric.
 */
export function parseGraphicsDistanceInput(
  raw: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof raw !== 'string') return fallback;
  let cleaned = raw.trim().toLowerCase().replace(/[\s,]+/g, '');
  if (!cleaned) return fallback;
  let mult = 1;
  if (cleaned.endsWith('km')) {
    mult = 1000;
    cleaned = cleaned.slice(0, -2);
  } else if (cleaned.endsWith('k')) {
    mult = 1000;
    cleaned = cleaned.slice(0, -1);
  } else if (cleaned.endsWith('m')) {
    cleaned = cleaned.slice(0, -1);
  }
  if (!cleaned || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) {
    return fallback;
  }
  const num = Number(cleaned) * mult;
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.round(Math.max(min, Math.min(max, num)));
}

/**
 * Super Alt hyper-beam drains 77 Cel Chaos coins every 177ms (~435.03 CC/s).
 * Carries fractional ticks across fast frames so 60Hz/120Hz drain totals match identically.
 */
export function computeSuperLaserCcCost(
  currentCc: number,
  dt: number,
  fracCarry = 0,
): { deducted: number; nextCc: number; nextFrac: number; depleted: boolean } {
  const safeCc = Number.isFinite(currentCc) ? Math.max(0, Math.floor(currentCc)) : 0;
  if (safeCc <= 0) {
    return { deducted: 0, nextCc: 0, nextFrac: 0, depleted: true };
  }
  const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  const safeCarry = Number.isFinite(fracCarry) ? Math.max(0, fracCarry) : 0;
  const rawCost = safeDt * 1000 * (77 / 177) + safeCarry;
  const wholeCost = Math.floor(rawCost);
  const deducted = Math.min(safeCc, wholeCost);
  const nextCc = Math.max(0, safeCc - deducted);
  const nextFrac = nextCc <= 0 ? 0 : rawCost - wholeCost;
  return {
    deducted,
    nextCc,
    nextFrac,
    depleted: nextCc <= 0,
  };
}

/**
 * Computes GTA Vice City vehicle look-side/behind angle (+90° left, -90° right, 180° Q+E behind)
 * and normal on-foot/flight CapsLock look-behind angle (180° behind).
 */
export function computeCameraLookOffsetRad(params: {
  inVehicle: boolean;
  leftHeld: boolean;
  rightHeld: boolean;
  lookBehindHeld: boolean;
}): number {
  const { inVehicle, leftHeld, rightHeld, lookBehindHeld } = params;
  if (inVehicle) {
    if (leftHeld && rightHeld) return Math.PI;
    if (leftHeld) return Math.PI * 0.5;
    if (rightHeld) return -Math.PI * 0.5;
    if (lookBehindHeld) return Math.PI;
    return 0;
  }
  return lookBehindHeld ? Math.PI : 0;
}

export interface SimpleBox3D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  tag?: string;
}

/**
 * Minimum-translation AABB depenetration + velocity tangent slide for vehicles
 * so a slight angled wall bump smoothly slides past instead of wedging permanently at t = 0.
 */
export function resolveVehicleBoxDepenetration(
  posX: number,
  posZ: number,
  stepDx: number,
  stepDz: number,
  carBottomY: number,
  carTopY: number,
  carRadius: number,
  boxes: readonly SimpleBox3D[],
): { x: number; z: number; stepDx: number; stepDz: number; pushed: boolean } {
  let x = posX;
  let z = posZ;
  let dx = stepDx;
  let dz = stepDz;
  let pushed = false;
  const r = Math.max(0.5, carRadius);

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.tag === 'glass') continue;
    if (b.maxY <= carBottomY + 0.12 || b.minY >= carTopY) continue;
    const minX = b.minX - r;
    const maxX = b.maxX + r;
    const minZ = b.minZ - r;
    const maxZ = b.maxZ + r;
    if (x <= minX || x >= maxX || z <= minZ || z >= maxZ) continue;

    const penLeft = x - minX;
    const penRight = maxX - x;
    const penFront = z - minZ;
    const penBack = maxZ - z;

    const minPen = Math.min(penLeft, penRight, penFront, penBack);
    let nx = 0;
    let nz = 0;
    if (minPen === penLeft) {
      x = minX - 0.03;
      nx = -1;
    } else if (minPen === penRight) {
      x = maxX + 0.03;
      nx = 1;
    } else if (minPen === penFront) {
      z = minZ - 0.03;
      nz = -1;
    } else {
      z = maxZ + 0.03;
      nz = 1;
    }
    pushed = true;

    const intoWall = dx * nx + dz * nz;
    if (intoWall < 0) {
      dx -= intoWall * nx;
      dz -= intoWall * nz;
    }
  }

  return { x, z, stepDx: dx, stepDz: dz, pushed };
}

/**
 * Water sinking physics for driven/abandoned cars and helicopters over ocean water.
 */
export function stepVehicleOverWater(params: {
  y: number;
  vy: number;
  speed: number;
  isOnLand: boolean;
  oceanY: number;
  dt: number;
  isHeli: boolean;
  submerged?: boolean;
}): {
  y: number;
  vy: number;
  speed: number;
  inWater: boolean;
  shouldEject: boolean;
  submerged: boolean;
  pitchRad: number;
} {
  const { y, vy, speed, isOnLand, oceanY, dt, isHeli, submerged = false } = params;
  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0.016));
  if (isOnLand) {
    return { y, vy, speed, inWater: false, shouldEject: false, submerged, pitchRad: 0 };
  }

  if (isHeli) {
    const enterThreshold = oceanY + 1.65;
    if (y > enterThreshold && !submerged) {
      return { y, vy, speed, inWater: false, shouldEject: false, submerged, pitchRad: 0 };
    }
    const nextVy = Math.min(vy, -5.2);
    const nextY = Math.max(oceanY - 9.5, y + nextVy * safeDt);
    const nextSpeed = speed * Math.exp(-3.6 * safeDt);
    const shouldEject = nextY <= oceanY - 0.25;
    return {
      y: nextY,
      vy: nextVy,
      speed: nextSpeed,
      inWater: true,
      shouldEject,
      submerged: submerged || shouldEject,
      pitchRad: 0.22,
    };
  }

  if (y > oceanY + 1.0 && !submerged) {
    return { y, vy, speed, inWater: false, shouldEject: false, submerged, pitchRad: 0 };
  }

  const sinkRate = submerged ? -2.8 : -3.8;
  const nextY = Math.max(oceanY - 11.0, y + sinkRate * safeDt);
  const nextSpeed = speed * Math.exp(-3.4 * safeDt);
  const shouldEject = nextY <= oceanY - 0.85;
  return {
    y: nextY,
    vy: sinkRate,
    speed: nextSpeed,
    inWater: true,
    shouldEject,
    submerged: submerged || shouldEject,
    pitchRad: 0.34,
  };
}

/**
 * Pure policy: street cops & interceptors drop aggro immediately when player notoriety returns to 0 stars.
 */
export function shouldEnemyStayAggro(params: {
  aggroed: boolean;
  notoriety: number;
  isBoss: boolean;
  hasMissionId: boolean;
}): boolean {
  if (!params.aggroed) return false;
  if (params.isBoss || params.hasMissionId) return true;
  return params.notoriety > 0;
}

export interface PostShadowObjectiveBody {
  id: string;
  name: string;
  category: string;
  x: number;
  y: number;
  z: number;
  sliced: boolean;
  shattered: boolean;
  isLandable: boolean;
}

export interface PostShadowObjectiveInput {
  earthMode: EarthZoneMode;
  inSpace: boolean;
  landedPlanetId: string | null;
  singularityArenaActive: boolean;
  playerX: number;
  playerZ: number;
  activeEarthMission: { title: string; spawnX: number; spawnZ: number } | null;
  villainArcActive: boolean;
  villainChapterDef: VillainMissionDef | null;
  spaceBodies: readonly PostShadowObjectiveBody[];
  nearestHostilePos: { x: number; y: number; z: number; name?: string } | null;
  nearestIntactBuildingPos: { x: number; y: number; z: number } | null;
  singularityBossPos: { x: number; y: number; z: number } | null;
}

export interface ResolvedObjectiveTarget {
  active: boolean;
  x: number;
  y: number;
  z: number;
  label: string;
  isOffEarth: boolean;
  spaceBodyId?: string;
}

/**
 * Resolves unified objective waypoints across all 4 zones (Horizon City, Procedural Earth,
 * Deep Space, and Landed Planets), including post-Shadow-Cel Villain Arc multi-stage routes.
 * Any objective outside Horizon City sets isOffEarth = true so the HUD renders a Blue waypoint.
 */
export function resolvePostShadowCelObjective(
  input: PostShadowObjectiveInput,
): ResolvedObjectiveTarget {
  const {
    earthMode,
    inSpace,
    landedPlanetId,
    singularityArenaActive,
    playerX,
    playerZ,
    activeEarthMission,
    villainArcActive,
    villainChapterDef,
    spaceBodies,
    nearestHostilePos,
    nearestIntactBuildingPos,
    singularityBossPos,
  } = input;

  if (activeEarthMission) {
    if (inSpace) {
      const earth = spaceBodies.find((b) => b.id === 'earth');
      return {
        active: true,
        x: earth?.x ?? 0,
        y: earth?.y ?? 0,
        z: earth?.z ?? 0,
        label: `RETURN TO EARTH · ${activeEarthMission.title}`,
        isOffEarth: true,
        spaceBodyId: 'earth',
      };
    }
    if (earthMode === 'procedural_earth') {
      return {
        active: true,
        x: 0,
        y: 65,
        z: 0,
        label: `HORIZON CITY · ${activeEarthMission.title}`,
        isOffEarth: true,
      };
    }
    return {
      active: true,
      x: activeEarthMission.spawnX,
      y: 12,
      z: activeEarthMission.spawnZ,
      label: activeEarthMission.title,
      isOffEarth: false,
    };
  }

  if (!villainArcActive || !villainChapterDef) {
    return { active: false, x: 0, y: 0, z: 0, label: '', isOffEarth: false };
  }

  const pickSpaceTarget = (): PostShadowObjectiveBody | undefined => {
    if (villainChapterDef.kind === 'singularity_boss') {
      return (
        spaceBodies.find((b) => b.id === 'singularity') ??
        spaceBodies.find((b) => b.category === 'blackhole')
      );
    }
    if (villainChapterDef.targetPlanetId) {
      const exact = spaceBodies.find((b) => b.id === villainChapterDef.targetPlanetId && !b.shattered);
      if (exact) {
        if (villainChapterDef.kind !== 'slice_planets' || !exact.sliced) {
          return exact;
        }
      }
    }
    let best: PostShadowObjectiveBody | undefined;
    let bestScore = Infinity;
    for (const b of spaceBodies) {
      if (b.shattered || b.id === 'earth') continue;
      if (b.category === 'star' || b.category === 'blackhole' || b.category === 'galaxy') continue;
      if (villainChapterDef.kind === 'slice_planets' && b.sliced) continue;
      if (villainChapterDef.kind === 'land_planets' && !b.isLandable) continue;
      const d = Math.hypot(b.x - playerX, b.z - playerZ);
      if (d < bestScore) {
        bestScore = d;
        best = b;
      }
    }
    return best;
  };

  if (villainChapterDef.kind === 'singularity_boss') {
    if (singularityArenaActive) {
      return {
        active: true,
        x: singularityBossPos?.x ?? 0,
        y: singularityBossPos?.y ?? 14,
        z: singularityBossPos?.z ?? 0,
        label: 'SINGULARITY · DEFEAT ENTITY',
        isOffEarth: true,
      };
    }
    if (!inSpace) {
      return {
        active: true,
        x: playerX,
        y: 620,
        z: playerZ,
        label: "FLY TO SPACE · CEL'S SINGULARITY",
        isOffEarth: true,
      };
    }
    if (landedPlanetId) {
      return {
        active: true,
        x: playerX,
        y: 260,
        z: playerZ,
        label: "ASCEND TO ORBIT -> CEL'S SINGULARITY",
        isOffEarth: true,
      };
    }
    const bh = pickSpaceTarget();
    return {
      active: true,
      x: bh?.x ?? 0,
      y: bh?.y ?? 2000,
      z: bh?.z ?? -16000,
      label: `ENTER ${bh?.name ?? "CEL'S SINGULARITY"}`,
      isOffEarth: true,
      spaceBodyId: bh?.id,
    };
  }

  if (
    villainChapterDef.kind === 'slice_planets' ||
    villainChapterDef.kind === 'destroy_planets' ||
    villainChapterDef.kind === 'land_planets'
  ) {
    const targetBody = pickSpaceTarget();
    const targetName = targetBody?.name ?? (villainChapterDef.targetPlanetId ? villainChapterDef.targetPlanetId.toUpperCase() : 'SPACE WORLD');
    if (!inSpace) {
      return {
        active: true,
        x: playerX,
        y: 620,
        z: playerZ,
        label: `FLY TO SPACE · ${targetName}`,
        isOffEarth: true,
      };
    }
    if (landedPlanetId) {
      if (villainChapterDef.kind === 'land_planets' && landedPlanetId === targetBody?.id) {
        return {
          active: true,
          x: playerX,
          y: 24,
          z: playerZ,
          label: `EXPLORE ${targetName}`,
          isOffEarth: true,
          spaceBodyId: targetBody.id,
        };
      }
      return {
        active: true,
        x: playerX,
        y: 260,
        z: playerZ,
        label: `ASCEND TO ORBIT -> ${targetName}`,
        isOffEarth: true,
      };
    }
    if (targetBody) {
      return {
        active: true,
        x: targetBody.x,
        y: targetBody.y,
        z: targetBody.z,
        label: `${targetBody.name} · ${villainChapterDef.title}`,
        isOffEarth: true,
        spaceBodyId: targetBody.id,
      };
    }
    return {
      active: true,
      x: 0,
      y: 0,
      z: -4200,
      label: villainChapterDef.title,
      isOffEarth: true,
    };
  }

  // Earth-focused Villain Arc chapters (destroy_buildings, defeat_enemies, super_beam_kills)
  if (inSpace) {
    if (landedPlanetId) {
      return {
        active: true,
        x: playerX,
        y: 260,
        z: playerZ,
        label: `ASCEND TO ORBIT -> EARTH`,
        isOffEarth: true,
      };
    }
    const earth = spaceBodies.find((b) => b.id === 'earth');
    return {
      active: true,
      x: earth?.x ?? 0,
      y: earth?.y ?? 0,
      z: earth?.z ?? 0,
      label: `RETURN TO EARTH · ${villainChapterDef.title}`,
      isOffEarth: true,
      spaceBodyId: 'earth',
    };
  }

  if (earthMode === 'procedural_earth') {
    return {
      active: true,
      x: 0,
      y: 65,
      z: 0,
      label: `HORIZON CITY · ${villainChapterDef.title}`,
      isOffEarth: true,
    };
  }

  if (villainChapterDef.kind === 'destroy_buildings') {
    return {
      active: true,
      x: nearestIntactBuildingPos?.x ?? 0,
      y: nearestIntactBuildingPos?.y ?? 24,
      z: nearestIntactBuildingPos?.z ?? 0,
      label: `TOPPLE TOWER · ${villainChapterDef.title}`,
      isOffEarth: false,
    };
  }

  if (nearestHostilePos) {
    return {
      active: true,
      x: nearestHostilePos.x,
      y: nearestHostilePos.y,
      z: nearestHostilePos.z,
      label: `${nearestHostilePos.name ?? 'COALITION'} · ${villainChapterDef.title}`,
      isOffEarth: false,
    };
  }

  return {
    active: true,
    x: 0,
    y: 12,
    z: 0,
    label: `APEX CORE · ${villainChapterDef.title}`,
    isOffEarth: false,
  };
}

