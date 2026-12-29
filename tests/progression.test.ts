/**
 * Progression, self-worth tiers, themes (2 starter + 5 unlockable), and resort endings.
 */
import { describe, expect, it } from 'vitest';
import {
  GOAL_CREDITS,
  RESORT_PITCHES,
  START_BANKROLL,
  TOTAL_REWARDS,
  buildTeaseAnnouncement,
  getPrizeHype,
  getSelfWorthTier,
} from '../src/ui/progression';
import { STARTER_THEMES, THEMES, UNLOCKABLE_THEMES, getTheme, isValidThemeId } from '../src/ui/themes';

describe('theme catalog', () => {
  it('provides 2 starter themes and 5 unlockable reward themes (7 total)', () => {
    expect(STARTER_THEMES).toHaveLength(2);
    expect(UNLOCKABLE_THEMES).toHaveLength(5);
    expect(THEMES).toHaveLength(7);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(7);
    for (const t of THEMES) {
      expect(isValidThemeId(t.id)).toBe(true);
      expect(getTheme(t.id).id).toBe(t.id);
    }
  });
});

describe('progression & self-worth tiers', () => {
  it('progresses cleanly from start bankroll to goal credits and final Benevolence Family status', () => {
    const start = getSelfWorthTier(START_BANKROLL, GOAL_CREDITS, 0);
    expect(start.progress).toBe(0);
    expect(start.label).toBe('Entry-Level Human');

    const mid = getSelfWorthTier(START_BANKROLL + (GOAL_CREDITS - START_BANKROLL) * 0.5, GOAL_CREDITS, 0);
    expect(mid.progress).toBeCloseTo(0.5, 4);

    const ready = getSelfWorthTier(GOAL_CREDITS, GOAL_CREDITS, 0);
    expect(ready.progress).toBe(1);
    expect(ready.label).toBe('ULTIMATE SELF-WORTH');

    const family = getSelfWorthTier(START_BANKROLL, GOAL_CREDITS, TOTAL_REWARDS);
    expect(family.label).toContain('BENEVOLENCE FAMILY');
  });

  it('provides 5 distinct humorous resort pitches and escalating prize hype', () => {
    expect(RESORT_PITCHES).toHaveLength(TOTAL_REWARDS);
    for (let i = 0; i < TOTAL_REWARDS; i++) {
      const hype = getPrizeHype(i);
      expect(hype.tierNumber).toBe(i + 1);
      expect(hype.headline.length).toBeGreaterThan(10);
    }
  });

  it('personalizes BCC PA tease announcements with screen name and remaining credits', () => {
    const msg = buildTeaseAnnouncement('AcePlayer', 4000, GOAL_CREDITS, 0, 50);
    expect(msg).toContain('AcePlayer');
    expect(msg).toContain('3,500');
  });
});
