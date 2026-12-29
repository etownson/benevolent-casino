/** Shared props for the machine components. */
import { PlayRecorded, RebateState } from '../core/rebate';
import { Settings } from './persist';
import { WinTier } from './WinCelebration';

export interface MachineProps {
  bankroll: number;
  screenName: string;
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
