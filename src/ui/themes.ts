/**
 * Theme registry — 2 starter themes + 5 unlockable reward themes.
 * Each theme drives full CSS custom properties via `[data-theme="..."]` for
 * backgrounds, felt textures, cabinet trims, accents, glow colors, and card backs.
 */

export type ThemeId =
  | 'gilded-sanctuary'
  | 'midnight-lounge'
  | 'imperial-ruby'
  | 'neon-mirage'
  | 'resort-oasis'
  | 'astral-treasury'
  | 'executive-suite';

export interface ThemeDef {
  id: ThemeId;
  name: string;
  tagline: string;
  starter: boolean;
  /** Preview swatch colors [bg, felt, accent, neon]. */
  swatches: [string, string, string, string];
  unlockBlurb: string;
}

export const THEMES: ThemeDef[] = [
  {
    id: 'gilded-sanctuary',
    name: 'Gilded Sanctuary',
    tagline: 'Emerald velvet, hammered 24k brass & warm mahogany',
    starter: true,
    swatches: ['#150f0a', '#0f5c3c', '#e6bd45', '#ff7b54'],
    unlockBlurb: 'Starter classic — BCC flagship parlor.',
  },
  {
    id: 'midnight-lounge',
    name: 'Midnight Lounge',
    tagline: 'Obsidian sapphire felt, brushed platinum & electric cyan',
    starter: true,
    swatches: ['#090d1a', '#102d54', '#7ce7ff', '#b388ff'],
    unlockBlurb: 'Starter lounge — after-hours VIP jazz club.',
  },
  {
    id: 'imperial-ruby',
    name: 'Imperial Ruby',
    tagline: 'Monte Carlo crimson velvet, lacquered burgundy & rose gold',
    starter: false,
    swatches: ['#1a080d', '#6e1427', '#f4b6c2', '#ffd166'],
    unlockBlurb: 'Grand salon opulence dipped in guilty corporate velvet.',
  },
  {
    id: 'neon-mirage',
    name: 'Neon Mirage 1988',
    tagline: 'Ultraviolet synth-grid felt, hot magenta & laser-teal chrome',
    starter: false,
    swatches: ['#0d0521', '#280f52', '#ff3ea5', '#00f5d4'],
    unlockBlurb: 'Retro-futuristic strip energy cranked to 11.',
  },
  {
    id: 'resort-oasis',
    name: 'The "Resort" Oasis',
    tagline: 'Turquoise lagoon felt, warm teakwood & coral sunset brass',
    starter: false,
    swatches: ['#061b1e', '#0d5e64', '#ff8c61', '#7ef9dc'],
    unlockBlurb: 'A soothing preview of the tropical paradise where you definitely will not mop floors.',
  },
  {
    id: 'astral-treasury',
    name: 'Astral Treasury',
    tagline: 'Starlit obsidian cosmos, aurora indigo & celestial gold',
    starter: false,
    swatches: ['#060714', '#1d1647', '#ffd166', '#6ee7ff'],
    unlockBlurb: 'For players whose credit balance has achieved orbital self-worth.',
  },
  {
    id: 'executive-suite',
    name: 'BCC Executive Suite',
    tagline: 'Radiant onyx, alabaster pearl & 24k gilded boardroom halo',
    starter: false,
    swatches: ['#181410', '#2b2418', '#ffe484', '#fff5d6'],
    unlockBlurb: 'The pinnacle aesthetic of the Benevolence Family inner sanctum.',
  },
];

export const STARTER_THEMES: ThemeId[] = THEMES.filter((t) => t.starter).map((t) => t.id);
export const UNLOCKABLE_THEMES: ThemeId[] = THEMES.filter((t) => !t.starter).map((t) => t.id);

export function getTheme(id: ThemeId): ThemeDef {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function isValidThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && THEMES.some((t) => t.id === v);
}
