// Bannerfall Tactics — original class, terrain and campaign data.
// Everything here (names, numbers, maps) was invented for this game.

export const COLS = 11;
export const ROWS = 8;

// Terrain legend used by the level maps below.
//   .  meadow   easy going, no bonus
//   F  pinewood costs 2 movement, +2 defence, harder to hit
//   H  highland costs 2 movement, +1 defence, +10% hit, +1 max range for shooters
//   W  river    impassable
//   #  ruins    impassable stone
export const TERRAIN = {
  '.': { name: 'Meadow', cost: 1, def: 0, avoid: 0, passable: true },
  F: { name: 'Pinewood', cost: 2, def: 2, avoid: 15, passable: true },
  H: { name: 'Highland', cost: 2, def: 1, avoid: 5, passable: true },
  W: { name: 'River', cost: 99, def: 0, avoid: 0, passable: false },
  '#': { name: 'Ruins', cost: 99, def: 0, avoid: 0, passable: false },
};

// Unit classes. rng is [min, max] Manhattan distance for a normal attack.
// skill describes the one special move each hero class carries.
export const CLASSES = {
  knight: {
    label: 'Knight', hp: 32, mov: 5, atk: 11, def: 5, rng: [1, 1],
    color: '#3e6fb0', trim: '#d9e6f5', weapon: 'sword',
    skill: { id: 'charge', name: 'Banner Charge', cd: 2, blurb: 'Strike for +5 damage after moving 3+ tiles.' },
    blurb: 'Armoured front line. Holds ground and hits hard.',
  },
  archer: {
    label: 'Archer', hp: 23, mov: 5, atk: 10, def: 3, rng: [2, 3],
    color: '#4d8a4a', trim: '#e4f0d8', weapon: 'bow',
    skill: { id: 'pierce', name: 'Piercing Arrow', cd: 3, blurb: 'A shot that ignores all defence.' },
    blurb: 'Longbow skirmisher. Deadly from the highland.',
  },
  mage: {
    label: 'Mage', hp: 20, mov: 4, atk: 13, def: 2, rng: [1, 2],
    color: '#7a4fa3', trim: '#eadff7', weapon: 'staff',
    skill: { id: 'fireball', name: 'Ember Burst', cd: 3, blurb: 'Blast a tile and its neighbours for 8 damage.' },
    blurb: 'Glass cannon. Fragile, but melts armour.',
  },
  cleric: {
    label: 'Cleric', hp: 22, mov: 5, atk: 7, def: 3, rng: [1, 1],
    color: '#c8a13a', trim: '#fbf3da', weapon: 'mace',
    skill: { id: 'mend', name: 'Dawn Mend', cd: 2, blurb: 'Restore 16 HP to an ally within 2 tiles.' },
    blurb: 'Field healer. Keeps the banner standing.',
    heal: 10, healRng: [1, 2],
  },
  brigand: {
    label: 'Brigand', hp: 24, mov: 5, atk: 9, def: 3, rng: [1, 1],
    color: '#8a4a3a', trim: '#f0d9cf', weapon: 'axe',
    blurb: 'Roadside raider with a notched axe.',
  },
  spearman: {
    label: 'Spearman', hp: 27, mov: 4, atk: 10, def: 4, rng: [1, 1],
    color: '#6e6250', trim: '#e8e0cf', weapon: 'spear',
    blurb: 'Disciplined levy, spear and shield.',
  },
  crossbow: {
    label: 'Crossbow', hp: 21, mov: 4, atk: 10, def: 2, rng: [2, 3],
    color: '#5d5a7a', trim: '#dedcf0', weapon: 'crossbow',
    blurb: 'Slow to reload, quick to punish.',
  },
  hexer: {
    label: 'Hexer', hp: 19, mov: 4, atk: 12, def: 1, rng: [1, 2],
    color: '#4a3a5e', trim: '#d9cfee', weapon: 'orb',
    blurb: 'Throws curses that ignore good manners.',
  },
  brute: {
    label: 'Brute', hp: 38, mov: 4, atk: 13, def: 4, rng: [1, 1],
    color: '#7a3a3a', trim: '#f2d5d5', weapon: 'club',
    blurb: 'A walking siege engine with opinions.',
  },
  warlord: {
    label: 'Warlord', hp: 44, mov: 5, atk: 14, def: 6, rng: [1, 1],
    color: '#3a3a44', trim: '#e8c85a', weapon: 'greatsword', boss: true,
    blurb: 'The banner-thief himself. End this.',
  },
};

export const HERO_NAMES = { knight: 'Ser Brann', archer: 'Wren', mage: 'Odile', cleric: 'Pell' };

// Three hand-drawn battlefields. heroes/enemies list [class, x, y] spawns.
// Enemy stat bumps per level keep the pressure rising.
export const LEVELS = [
  {
    name: 'Chapter I — The Ford',
    objective: 'Rout the raiders at the river ford.',
    map: [
      '....F..F...',
      '.FF....H.F.',
      '....WW.....',
      '.H..WW..F..',
      '....WW.....',
      '..F....#...',
      '....H...FF.',
      '.F......H..',
    ],
    heroes: [['knight', 1, 3], ['archer', 0, 2], ['mage', 0, 5], ['cleric', 1, 5]],
    enemies: [
      ['brigand', 8, 2], ['brigand', 9, 4], ['spearman', 8, 5],
      ['crossbow', 10, 3], ['brigand', 7, 6], ['spearman', 9, 1],
    ],
    bump: { hp: 0, atk: 0 },
  },
  {
    name: 'Chapter II — Pinewood Ambush',
    objective: 'Break the ambush in the pines.',
    map: [
      '.FF..F..FF.',
      '.F...H...F.',
      '...F...F...',
      '.H..###..H.',
      '....#.#....',
      '.F..###..F.',
      '...F...F...',
      '.FF..H..FF.',
    ],
    heroes: [['knight', 4, 7], ['archer', 3, 7], ['mage', 6, 7], ['cleric', 5, 7]],
    enemies: [
      ['spearman', 4, 2], ['spearman', 6, 2], ['crossbow', 2, 1],
      ['hexer', 8, 1], ['brigand', 1, 4], ['brigand', 9, 4], ['brute', 5, 0],
    ],
    bump: { hp: 3, atk: 1 },
  },
  {
    name: 'Chapter III — The Fallen Banner',
    objective: 'Defeat the Warlord and reclaim the banner.',
    map: [
      '...H...H...',
      '.F...#...F.',
      '....#.#....',
      '.WW.....WW.',
      '.WW..H..WW.',
      '....#.#....',
      '.F...#...F.',
      '...H...H...',
    ],
    heroes: [['knight', 4, 7], ['archer', 3, 6], ['mage', 7, 6], ['cleric', 6, 7]],
    enemies: [
      ['warlord', 5, 1], ['brute', 3, 2], ['brute', 7, 2],
      ['hexer', 2, 0], ['crossbow', 8, 0], ['spearman', 4, 3], ['spearman', 6, 3],
    ],
    bump: { hp: 5, atk: 2 },
  },
];
