/** Shared props for the machine components. */
import { PlayRecorded, RebateState } from '../core/rebate';
import { AiGame } from './aiAutoPlay';
import { Settings } from './persist';
import { WinTier } from './WinCelebration';

export interface MachineProps {
  bankroll: number;
  screenName: string;
  goalCredits: number;
  rewardsClaimed: number;
  /** True when player reached an unclaimed Awesome Prize milestone (or unseen Family Finale). */
  milestoneReached: boolean;
  /** True while an app-level modal (Settings, Leaderboard, Hotkeys, AI Briefing, Prize) is open. */
  overlayPaused: boolean;
  /** Whether the player has already viewed the comical BCC AI™ Autonomous Leisure briefing. */
  aiIntroSeen: boolean;
  /** One-shot flag set when launching a machine directly in AI mode from the Floor. */
  autoStartAi?: boolean;
  onAutoStartConsumed?: () => void;
  /** Open the comical BCC AI™ briefing modal (for first-time confirmation or "WHY AI?"). */
  onRequestAiIntro: (game: AiGame | 'info', onConfirm?: () => void) => void;
  /** Called when AI stops upon reaching the Awesome Prize milestone. */
  onAiMilestoneReached: (handsPlayedByAi: number) => void;
  /** Open the Grand Prize Ceremony (used when player requests AI while already at milestone). */
  onOpenPrize: () => void;
  /** Show a top-level BCC PA announcement toast. */
  showNotice: (text: string) => void;
  /** Apply a credit delta (bets negative, payouts positive). */
  adjust: (delta: number) => void;
  /** Feed one completed play (net) into the universal rebate meter. */
  recordPlay: (net: number) => PlayRecorded;
  /** Trigger non-blocking eye-candy celebration particles + callout. */
  celebrate: (tier: WinTier, title: string, amountText?: string) => void;
  rebate: RebateState;
  settings: Settings;
  onExit: () => void;
}
