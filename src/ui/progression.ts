/**
 * Benevolence Casino Corporation (BCC) — progression, self-worth tiers,
 * periodic prize teases, humorous resort endings, and the final Benevolence Family finale.
 */

export const START_BANKROLL = 500;
/** Calibrated for ~2 hours of persistent +EV play across Blackjack, Video Poker, and Tournaments. */
export const GOAL_CREDITS = 7500;
/** Number of unlockable reward themes before the final Benevolence Family ending. */
export const TOTAL_REWARDS = 5;

export interface SelfWorthTier {
  label: string;
  subtitle: string;
  badge: string;
  /** 0..1 progress from START_BANKROLL toward GOAL_CREDITS. */
  progress: number;
}

export function getSelfWorthTier(
  bankroll: number,
  goalCredits: number,
  rewardsClaimed: number,
): SelfWorthTier {
  if (rewardsClaimed >= TOTAL_REWARDS) {
    return {
      label: 'BENEVOLENCE FAMILY™',
      subtitle: 'Eternal Resident of the Resort',
      badge: '👑',
      progress: 1,
    };
  }
  const span = Math.max(1, goalCredits - START_BANKROLL);
  const progress = Math.max(0, Math.min(1, (bankroll - START_BANKROLL) / span));
  if (bankroll >= goalCredits) {
    return {
      label: 'ULTIMATE SELF-WORTH',
      subtitle: 'PRIZE REDEMPTION UNLOCKED!',
      badge: '🌟',
      progress: 1,
    };
  }
  if (progress >= 0.85) {
    return {
      label: 'Mythic Worth Vessel',
      subtitle: 'One hot streak from immortality',
      badge: '💎',
      progress,
    };
  }
  if (progress >= 0.65) {
    return {
      label: 'Radiant Achiever',
      subtitle: 'BCC Executives are weeping with pride',
      badge: '✨',
      progress,
    };
  }
  if (progress >= 0.45) {
    return {
      label: 'Certified Somebody',
      subtitle: 'Your balance radiates moral authority',
      badge: '🏅',
      progress,
    };
  }
  if (progress >= 0.25) {
    return {
      label: 'Promising Asset',
      subtitle: 'Starting to matter in the eyes of the Board',
      badge: '📈',
      progress,
    };
  }
  if (progress >= 0.1) {
    return {
      label: 'Budding Worthling',
      subtitle: 'Every credit makes you a better human',
      badge: '🌱',
      progress,
    };
  }
  return {
    label: 'Entry-Level Human',
    subtitle: 'Accumulate credits to validate your existence',
    badge: '🪙',
    progress,
  };
}

export interface PrizeHype {
  tierNumber: number;
  headline: string;
  shortLabel: string;
  nextPromise: string;
}

const PRIZE_HYPES: PrizeHype[] = [
  {
    tierNumber: 1,
    headline: 'THE HUGE, ENORMOUS, AWESOME PRIZE™',
    shortLabel: 'HUGE AWESOME PRIZE',
    nextPromise: 'Wait until you see Prize #2 — BCC legally promises it is EVEN HUGER!',
  },
  {
    tierNumber: 2,
    headline: 'THE EVEN HUGER, DOUBLE-ENORMOUS PRIZE™',
    shortLabel: 'EVEN HUGER PRIZE #2',
    nextPromise: 'Prize #3 is already being craned into the vault — it is MONUMENTALLY HUGER!',
  },
  {
    tierNumber: 3,
    headline: 'THE COLOSSALLY TITANIC MEGA-PRIZE™',
    shortLabel: 'TITANIC PRIZE #3',
    nextPromise: 'Our Chief Generosity Officer fainted designing Prize #4 — GALACTICALLY HUGER!',
  },
  {
    tierNumber: 4,
    headline: 'THE GALACTICALLY UNCONTAINABLE ULTRA-PRIZE™',
    shortLabel: 'GALACTIC PRIZE #4',
    nextPromise:
      'Only ONE prize remains! Prize #5 is the ULTIMATE TRANSCENDENT OMEGA-PRIZE OF PURE SELF-WORTH — HUGER THAN REALITY ITSELF!',
  },
  {
    tierNumber: 5,
    headline: 'THE TRANSCENDENT OMEGA-PRIZE OF PURE SELF-WORTH™',
    shortLabel: 'FINAL OMEGA-PRIZE #5',
    nextPromise: 'You have achieved total corporate enlightenment.',
  },
];

export function getPrizeHype(rewardsClaimed: number): PrizeHype {
  const idx = Math.max(0, Math.min(PRIZE_HYPES.length - 1, rewardsClaimed));
  return PRIZE_HYPES[idx];
}

export interface ResortPitch {
  title: string;
  brochure: string;
  revealHeadline: string;
  revealBody: string[];
  consolationNote: string;
}

export const RESORT_PITCHES: ResortPitch[] = [
  {
    title: 'A "FREE" 7-DAY LUXURY STAY AT THE BENEVOLENCE RESORT™',
    brochure:
      'Sun-drenched cabanas! Ocean-breeze terraces! Unlimited opportunities to experience our world-famous Benevolence Hospitality Immersion!',
    revealHeadline: 'CONGRATULATIONS, UNPAID HOSPITALITY VOLUNTEER!',
    revealBody: [
      'Your "FREE" week at the Benevolence Resort™ has been booked in Wing C (next to the industrial laundry boilers)!',
      'To help you truly feel the joy of giving back, your complimentary itinerary includes 14-hour daily shifts fluffing VIP pillows, hand-polishing 400 marble cherubs, and cheerfully serving shrimp cocktails to our Board of Directors while wearing a tasteful gold-sequined bib.',
      'Room & board are 100% complimentary (cot provided; shrimp is strictly for look-don’t-touch).',
    ],
    consolationNote:
      'Because BCC felt slightly guilty about the fine print (again!), we slipped an official NEW CASINO THEME into your apron pocket!',
  },
  {
    title: 'A "FREE" VIP SPA & WELLNESS WEEK AT MOUNT BENEVOLENCE™',
    brochure:
      'Rejuvenate your soul at our mountaintop wellness sanctuary with artisanal hot stones and pure glacial air!',
    revealHeadline: 'WELCOME TO THE STONE-HEATING BRIGADE!',
    revealBody: [
      'What a magnificent display of personal worth! Your wellness retreat starts at 4:30 AM sharp by hauling 90-pound artisanal basalt boulders up four flights of marble stairs for our paying Platinum guests.',
      'In the afternoons, you’ll radiate benevolence by fanning napping Vice Presidents with giant palm fronds and whispering their credit balances to them so they sleep peacefully.',
      'Hydration breaks are scheduled every third Thursday!',
    ],
    consolationNote:
      'To soothe your blistered palms, BCC’s Guilt Remediation Committee has ALSO awarded you a gleaming NEW CASINO THEME!',
  },
  {
    title: 'A "FREE" CARIBBEAN YACHT WEEK ABOARD THE S.S. GENEROSITY™',
    brochure:
      'Sail crystal-blue waters aboard our 300-foot mega-yacht with sunset dining and endless ocean horizons!',
    revealHeadline: 'AHOY, JUNIOR BARNACLE CONCIERGE!',
    revealBody: [
      'You’ve earned an unforgettable week on the open seas — specifically dangling from a harness along the hull with a brass toothbrush, spreading benevolence to every single barnacle on the starboard bow!',
      'At sunset, you’ll have the rare honor of peeling chilled grapes for the Executive Shuffleboard League while complimenting their posture.',
      'Life jacket rental is generously waived for high-worth guests like you!',
    ],
    consolationNote:
      'Before you set sail, BCC couldn’t bear to send you empty-handed — you ALSO unlocked a dazzling NEW CASINO THEME!',
  },
  {
    title: 'A "FREE" PRIVATE ISLAND SABBATICAL AT PARADISE COVE™',
    brochure:
      'Powder-white beaches, golden hammocks, and total tranquility on BCC’s private island jewel!',
    revealHeadline: 'YOUR SAND-RAKING ORIENTATION BEGINS NOW!',
    revealBody: [
      'Your private island week is confirmed! Every grain of powder-white sand must be combed into concentric BCC corporate logos by 6:00 AM before the Executive Helicopters land.',
      'Spend balmy afternoons hand-polishing coconuts and personally clapping whenever a VIP strolls past. Nothing builds true self-worth like serving others for zero wages!',
    ],
    consolationNote:
      'Our Conscience Department stepped in with a parting gift: you ALSO unlocked a stunning NEW CASINO THEME!',
  },
  {
    title: 'A "FREE" ROYAL PENTHOUSE WEEK AT THE GRAND BENEVOLENCE PALACE™',
    brochure:
      'Marble colonnades, golden chandeliers, and red-carpet treatment fit for the ultimate champion!',
    revealHeadline: 'YOU ARE THE RED CARPET!',
    revealBody: [
      'For seven glorious days, you will enjoy exclusive access to our Royal Penthouse — by polishing all 14,000 crystals on the chandelier and gracefully bowing whenever an Executive glances in your direction!',
      'Wait… hold everything. Our Director of Devotion just walked in and tore up your visitor pass. Something MUCH bigger is happening…',
    ],
    consolationNote:
      'You unlocked the 5th and FINAL CASINO THEME — and triggered an Urgent Executive Dispatch!',
  },
];

export function getResortPitch(rewardsClaimed: number): ResortPitch {
  const idx = Math.max(0, Math.min(RESORT_PITCHES.length - 1, rewardsClaimed));
  return RESORT_PITCHES[idx];
}

export interface WorthRankVerdict {
  badge: string;
  title: string;
  quip: string;
}

/** Humorous BCC corporate appraisal of a player's leaderboard standing. */
export function getWorthRankVerdict(rank: number, totalPlayers: number): WorthRankVerdict {
  const safeRank = Math.max(1, Math.floor(rank));
  const safeTotal = Math.max(safeRank, Math.floor(totalPlayers));
  if (safeRank === 1) {
    return {
      badge: '👑',
      title: 'SUPREME HUMAN BEING',
      quip: 'The Board of Directors weeps openly at your perfection.',
    };
  }
  if (safeRank === 2) {
    return {
      badge: '🥈',
      title: 'NEARLY ADEQUATE',
      quip: 'One lucky shoe away from being the favorite child.',
    };
  }
  if (safeRank === 3) {
    return {
      badge: '🥉',
      title: 'RESPECTABLE ASSET',
      quip: 'Bronze-tier dignity! Your name is whispered near the buffet.',
    };
  }
  if (safeRank <= 10) {
    return {
      badge: '💎',
      title: 'BOARDROOM FAVORITE',
      quip: 'VIP shrimp-viewing privileges preliminarily approved.',
    };
  }
  const pct = safeRank / safeTotal;
  if (pct <= 0.25) {
    return {
      badge: '✨',
      title: 'ABOVE-AVERAGE PERSON',
      quip: 'Statistically superior to most casino guests.',
    };
  }
  if (pct <= 0.65) {
    return {
      badge: '📈',
      title: 'WORK IN PROGRESS',
      quip: 'Acceptable human value. More Blackjack recommended.',
    };
  }
  return {
    badge: '🪙',
    title: 'FINANCIALLY HUMBLE',
    quip: 'Don’t despair — our guilt-driven +EV tables exist to fix you.',
  };
}

export const FLOOR_MARQUEE_TEASES = [
  'REMINDER: Your credit balance is a scientifically verified measure of your true self-worth!',
  'NEW! TOO BUSY TO PLAY YOUR OWN GAMES? LET BENEVOLENCE AI™ PLAY FOR YOU WHILE YOU WATCH!',
  'THE OFFICIAL SELF-WORTH INDEX™ IS LIVE: Compare your exact human value against every guest in real time!',
  'BCC GUARANTEE: Every machine pays OVER 100% with smart play — our guilt is your gain!',
  'AI WRITES YOUR EMAILS & PAINTS YOUR ART — NOW BCC AI™ EVEN HARVESTS YOUR CASINO SELF-WORTH!',
  'WHO NEEDS THERAPY WHEN YOU CAN REACH 7,500 CR AND CLAIM THE HUGE ENORMOUS AWESOME PRIZE?!',
  'PRESS L FOR THE SELF-WORTH INDEX™ — Nothing validates existence like outranking strangers in fictional credits!',
  'BLACKJACK PAYS 3:1 ON NATURALS · 2:1 ON ANY 21 · PLAYER WINS ALL 21 PUSHES!',
  'JACKS OR BETTER BOOSTED: TWO PAIR 3× · TRIPS 4× · STRAIGHT 5× · FLUSH 9× · FULL HOUSE 12×!',
  'ASK YOURSELF: Are you playing fast enough to earn BCC’s HUGE ENORMOUS AWESOME PRIZE?',
  'TOURNAMENTS NOW AWARD REAL BANKROLL CREDITS — WINNER TAKES THE POT, RUNNER-UP GETS 50%!',
];

export function buildTeaseAnnouncement(
  screenName: string,
  bankroll: number,
  goalCredits: number,
  rewardsClaimed: number,
  milestonePct?: number,
): string {
  const name = screenName || 'Valued Guest';
  const remaining = Math.max(0, Math.ceil(goalCredits - bankroll));
  const hype = getPrizeHype(rewardsClaimed);

  if (rewardsClaimed >= TOTAL_REWARDS) {
    return `👑 Executive Memo to ${name}: Your permanent suite at the "Resort" is being freshly monogrammed. Feel free to keep padding your legendary worth (${Math.floor(bankroll).toLocaleString()} CR)!`;
  }

  if (remaining <= 0) {
    return `🌟 URGENT PA FOR ${name.toUpperCase()}: You have reached ULTIMATE SELF-WORTH! Claim ${hype.headline} immediately!`;
  }

  if (milestonePct === 90) {
    return `🔥 SO CLOSE, ${name}! Only ${remaining.toLocaleString()} CR from ${hype.shortLabel}! Our Executive Concierge is already fluffing something incredible!`;
  }
  if (milestonePct === 75) {
    return `💎 75% TO ULTIMATE PERSONAL WORTH, ${name}! Just ${remaining.toLocaleString()} CR left to unlock ${hype.headline}!`;
  }
  if (milestonePct === 50) {
    return `✨ HALFWAY THERE, ${name}! Your self-worth readings just doubled! Only ${remaining.toLocaleString()} CR until ${hype.shortLabel}!`;
  }
  if (milestonePct === 25) {
    return `📣 BCC WORTH ALERT: ${name} is 25% of the way to ${hype.shortLabel}! Keep playing smart — that HUGE prize has your name on it!`;
  }

  const pool = [
    `📣 PA for ${name}: Just ${remaining.toLocaleString()} CR more to prove your Ultimate Personal Worth and claim ${hype.shortLabel}!`,
    `💛 BCC Wellness Tip: ${name}, your current balance (${Math.floor(bankroll).toLocaleString()} CR) says you’re awesome — imagine who you’ll be at ${goalCredits.toLocaleString()} CR!`,
    `🎁 Whisper from the BCC Vault: We peeked at ${hype.shortLabel} for ${name}. Trust us — only ${remaining.toLocaleString()} CR to go!`,
    `✨ Corporate Motivation: Good strategy gets ${name} to ${goalCredits.toLocaleString()} CR faster! Only ${remaining.toLocaleString()} CR separates you from greatness!`,
    `🏆 Remember, ${name}: You can also play 2-Player Tournaments for huge credit payouts straight to your bankroll!`,
  ];
  return pool[Math.floor(Math.random() * pool.length)];
}
