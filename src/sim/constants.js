// Shared gameplay constants. Pure data: used by the simulation (host) and clients.
export const TICK = 1 / 60;
export const GRAVITY = 24;
export const JUMP_V = 9.4;           // apex ~1.84 m: clears crates (1.5 m) and barriers
export const RUN_SPEED = 7.2;
export const PLAYER_R = 0.4;
export const PLAYER_H = 1.8;
export const EYE_H = 1.6;
export const CROUCH_H = 1.2;         // crouched hitbox height
export const CROUCH_EYE = 1.05;
export const CROUCH_SPEED = 0.5;
export const SPRINT_SPEED = 1.45;
export const HEAD_Y = 1.42;          // hits above feet+HEAD_Y count as headshots
export const STEP_H = 0.6;           // max auto step-up height
export const MANTLE_H = 1.0;         // while airborne, ledges up to this far above your feet are climbed automatically
export const RESPAWN_TIME = 3.5;
export const SPAWN_PROTECT = 2.0;
// Helicopter drop-in spawns: freefall for a moment, then a parachute you can steer (and shoot from).
export const FREEFALL_VY = -22;      // skydiving terminal velocity
export const CHUTE_VY = -4.5;
export const DROP_TOWARD_CENTER = 0.65; // drop point: this far from your base toward the map centre
export const REGEN_DELAY = 5;
export const REGEN_RATE = 14;         // hp per second
export const MAX_HP = 100;
export const DEFAULT_KILL_TARGET = 25;

export const TEAMS = [
  { name: 'Red',   color: 0xe5484d, css: '#e5484d' },
  { name: 'Blue',  color: 0x3e7bfa, css: '#3e7bfa' },
  { name: 'Green', color: 0x3fbf6a, css: '#3fbf6a' },
  { name: 'Gold',  color: 0xf2b533, css: '#f2b533' },
  // extra colours for free-for-all (every player is their own "team")
  { name: 'Purple', color: 0x9b59d6, css: '#9b59d6' }, { name: 'Cyan', color: 0x2fd0e0, css: '#2fd0e0' },
  { name: 'Orange', color: 0xf07a2a, css: '#f07a2a' }, { name: 'Pink', color: 0xf05aa8, css: '#f05aa8' },
  { name: 'Lime', color: 0x9be03c, css: '#9be03c' }, { name: 'Teal', color: 0x1fa58a, css: '#1fa58a' },
  { name: 'Silver', color: 0xb8c0cc, css: '#b8c0cc' }, { name: 'Crimson', color: 0xa3122e, css: '#a3122e' },
  { name: 'Navy', color: 0x3a4fb0, css: '#3a4fb0' }, { name: 'Olive', color: 0x8a8a2a, css: '#8a8a2a' },
  { name: 'Magenta', color: 0xd62ad6, css: '#d62ad6' }, { name: 'Brown', color: 0x9a6a3a, css: '#9a6a3a' },
];

// Bot difficulty: HP is intentionally above a human's 100 so bots are "kinda hard to kill".
export const BOT_LEVELS = {
  // (accuracy toned down across the board: ~1.6x aim error, half the headshots, slightly slower reactions)
  easy:   { hp: 100, reaction: 0.95, aimErr: 0.145, turn: 3,   jumpRate: 0.08, headChance: 0.02, grenades: 0.1 },
  normal: { hp: 125, reaction: 0.6,  aimErr: 0.08,  turn: 4.5, jumpRate: 0.25, headChance: 0.05 },
  hard:   { hp: 150, reaction: 0.4,  aimErr: 0.052, turn: 6.5, jumpRate: 0.45, headChance: 0.1 },
  insane: { hp: 180, reaction: 0.27, aimErr: 0.033, turn: 9,   jumpRate: 0.6,  headChance: 0.15 },
};

// Kill-streak rewards (streak = kills since last death).
export const STREAK_REWARDS = [
  // power-ups are only damage, health and speed; everything else is a gadget
  { streak: 3,  kind: 'uav',       label: 'RECON DRONE ONLINE' },
  { streak: 4,  kind: 'speed',     label: 'SPEED BOOST',  dur: 15 },
  { streak: 5,  kind: 'health',    label: 'HEALTH SURGE · +1 MEDKIT' },
  { streak: 6,  kind: 'drone',     label: 'ATTACK DRONE DEPLOYED' },
  { streak: 7,  kind: 'damage',    label: 'DAMAGE x1.5',  dur: 15 },
  { streak: 8,  kind: 'airstrike', label: 'FIGHTER JET AIRSTRIKE INBOUND' },
  { streak: 10, kind: 'health',    label: 'HEALTH SURGE · +1 MEDKIT' },
  { streak: 12, kind: 'nuke',      label: '☢ TACTICAL NUKE INCOMING' },
];

export const DUAL_WIELD_AT = 5;
export const MEDKIT_MAX = 3, MEDKIT_HEAL = 60, MEDKIT_TIME = 2.5;       // when any team is this close to winning, the top fragger dual-wields

export const COMMANDS = [
  { id: 'backup', label: 'Need backup!', icon: '🆘' },
  { id: 'nuke', label: 'I need a nuke!', icon: '☢️' },
  { id: 'spotted', label: 'Enemy spotted!', icon: '👁️' },
  { id: 'follow', label: 'Follow me!', icon: '➡️' },
  { id: 'hold', label: 'Hold this position', icon: '🛡️' },
  { id: 'omw', label: 'On my way!', icon: '🏃' },
  { id: 'medic', label: 'Need health!', icon: '➕' },
  { id: 'thanks', label: 'Thanks!', icon: '🙏' },
];
export const EMOTES = [
  { id: 'wave', label: 'Wave', icon: '👋' },
  { id: 'dance', label: 'Dance', icon: '💃' },
  { id: 'salute', label: 'Salute', icon: '🫡' },
  { id: 'lol', label: 'LOL', icon: '😂' },
  { id: 'gg', label: 'GG', icon: '👍' },
  { id: 'ez', label: 'Too easy', icon: '😎' },
  { id: 'facepalm', label: 'Facepalm', icon: '🤦' },
  { id: 'fire', label: 'On fire', icon: '🔥' },
];

export const BOT_NAMES = [
  'Viper', 'Havoc', 'Rook', 'Specter', 'Talon', 'Blitz', 'Onyx', 'Raptor', 'Jinx', 'Nomad',
  'Cobalt', 'Wraith', 'Fang', 'Ember', 'Glitch', 'Sable', 'Kestrel', 'Bishop', 'Volt', 'Mako',
  'Ghost', 'Rogue', 'Quill', 'Drift', 'Hex', 'Crux', 'Zephyr', 'Atlas', 'Bandit', 'Saber',
];
