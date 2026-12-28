/** Shared props for the two machine components. */
import { PlayRecorded, RebateState } from '../core/rebate';
import { Settings } from './persist';

export interface MachineProps {
  bankroll: number;
  /** Apply a credit delta (bets negative, payouts positive). */
  adjust: (delta: number) => void;
  /** Feed one completed play (net) into the universal rebate meter. */
  recordPlay: (net: number) => PlayRecorded;
  rebate: RebateState;
  settings: Settings;
  onExit: () => void;
}
