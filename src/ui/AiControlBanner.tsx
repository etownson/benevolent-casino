/**
 * Live cabinet telemetry & satirical propaganda strip displayed in
 * CasinoMachine's `headerStrip` slot whenever Benevolence AI™ Auto-Play is active.
 */
import { fmt } from './persist';
import { TOTAL_REWARDS } from './progression';

export default function AiControlBanner({
  handsPlayed,
  actionText,
  propagandaLine,
  paused = false,
  autoBet,
  wagerLabel,
  bankroll,
  goalCredits,
  rewardsClaimed,
  onToggleAutoBet,
  onOpenBrochure,
  onStop,
}: {
  handsPlayed: number;
  actionText: string;
  propagandaLine: string;
  paused?: boolean;
  autoBet: boolean;
  wagerLabel: string;
  bankroll: number;
  goalCredits: number;
  rewardsClaimed: number;
  onToggleAutoBet: () => void;
  onOpenBrochure: () => void;
  onStop: () => void;
}) {
  const allWon = rewardsClaimed >= TOTAL_REWARDS;
  const remaining = Math.max(0, Math.ceil(goalCredits - bankroll));

  return (
    <div
      className={`ai-strip${paused ? ' ai-strip-paused' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="ai-strip-top">
        <div className="ai-strip-id">
          <span className="ai-pulse-dot" aria-hidden="true" />
          <span className="ai-strip-title">
            {paused ? 'BCC AI™ PAUSED' : 'BENEVOLENCE AI™'}
          </span>
          <span className="ai-strip-stat" title="Hands effortlessly handled by BCC AI™ this session">
            {handsPlayed} {handsPlayed === 1 ? 'HAND' : 'HANDS'}
          </span>
          {!allWon && (
            <span className="ai-strip-goal" title="AI stops automatically when this goal is reached">
              🎯 {fmt(remaining)} CR TO PRIZE
            </span>
          )}
        </div>

        <div className="ai-strip-controls">
          <button
            type="button"
            className={`ai-strip-pill${autoBet ? ' ai-strip-pill-on' : ''}`}
            onClick={onToggleAutoBet}
            title={
              autoBet
                ? 'Smart Auto-Bet ON: AI scales wager with your bankroll. Click to lock your current wager.'
                : 'Fixed Wager: AI plays your selected wager. Click to let AI scale stakes automatically.'
            }
          >
            {autoBet ? `AUTO-BET · ${wagerLabel}` : `FIXED · ${wagerLabel}`}
          </button>

          <button
            type="button"
            className="ai-strip-pill ai-strip-why"
            onClick={onOpenBrochure}
            title="Read the BCC Autonomous Leisure™ brochure"
          >
            WHY AI?
          </button>

          <button
            type="button"
            className="ai-strip-stop"
            onClick={onStop}
            title="Take back manual control (A or Esc)"
          >
            STOP AI
            <span className="keycap ai-strip-key">A</span>
          </button>
        </div>
      </div>

      <div className="ai-strip-bottom">
        <span className="ai-strip-action">
          <span className="ai-strip-action-tag">AI MOVE</span>
          <span className="ai-strip-action-val" title={actionText}>
            {actionText}
          </span>
        </span>
        <span className="ai-strip-quip" title={propagandaLine}>
          “{propagandaLine}”
        </span>
      </div>
    </div>
  );
}
