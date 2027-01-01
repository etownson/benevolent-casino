/**
 * Comical BCC AI™ Autonomous Leisure Briefing modal.
 * Celebrates all the ways AI is making modern life better — including bravely
 * relieving humans of the exhausting chore of playing their own video games —
 * and reassures the player that BCC AI™ will stop right at the Awesome Prize
 * milestone so they can take over the grand ceremony.
 */
import { AI_BRIEFING_BENEFITS, AiGame } from './aiAutoPlay';
import { getPrizeHype, TOTAL_REWARDS } from './progression';
import { fmt } from './persist';
import { sfx } from './sfx';

export type AiModalMode = 'floor' | AiGame | 'info';

export default function AiTakeoverModal({
  mode,
  screenName,
  bankroll,
  goalCredits,
  rewardsClaimed,
  onLaunchGame,
  onConfirmCurrent,
  onClose,
}: {
  mode: AiModalMode;
  screenName: string;
  bankroll: number;
  goalCredits: number;
  rewardsClaimed: number;
  onLaunchGame?: (game: AiGame) => void;
  onConfirmCurrent?: () => void;
  onClose: () => void;
}) {
  const displayName = screenName.trim() || 'Valued Guest';
  const allWon = rewardsClaimed >= TOTAL_REWARDS;
  const hype = getPrizeHype(rewardsClaimed);
  const remaining = Math.max(0, Math.ceil(goalCredits - bankroll));
  const broke = bankroll < 1;

  return (
    <div className="modal-overlay ai-modal-overlay" onClick={onClose}>
      <div
        className="modal-card ai-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ai-modal-header">
          <div className="ai-modal-badge">
            <span className="ai-pulse-dot" aria-hidden="true" />
            <span>★ BCC AUTONOMOUS LEISURE INITIATIVE™ ★</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            aria-label="Close AI briefing"
          >
            ✕
          </button>
        </div>

        <div className="ai-modal-hero">
          <div className="ai-modal-robot" aria-hidden="true">
            🤖
          </div>
          <h2 id="ai-modal-title" className="ai-modal-title">
            LET BENEVOLENCE AI™ PLAY FOR YOU!
          </h2>
          <p className="ai-modal-tagline">
            “AI already writes your emails, summarizes your books, and paints your art. Isn’t it
            finally time it relieved you of the grueling burden of playing your own games?”
          </p>
        </div>

        <div className="ai-benefits-grid">
          {AI_BRIEFING_BENEFITS.map((item) => (
            <div key={item.title} className="ai-benefit-card">
              <div className="ai-benefit-icon" aria-hidden="true">
                {item.icon}
              </div>
              <div>
                <div className="ai-benefit-title">{item.title}</div>
                <p className="ai-benefit-body">{item.body}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="ai-milestone-callout">
          <span className="ai-milestone-icon" aria-hidden="true">
            🎯
          </span>
          <div>
            {allWon ? (
              <>
                <b>BENEVOLENCE FAMILY™ ENDLESS WATCH MODE:</b> You’ve already conquered all 5 Grand
                Prizes, {displayName}! Sit back and let BCC AI™ pad your legendary credit worth for
                as long as you like.
              </>
            ) : (
              <>
                <b>AUTOMATIC MILESTONE HANDOFF:</b> BCC AI™ will play smoothly for {displayName}{' '}
                until you cross <b className="gold-highlight">{fmt(goalCredits)} CR</b> (
                {remaining > 0 ? `${fmt(remaining)} CR to go` : 'milestone reached!'}) for{' '}
                <b>{hype.shortLabel}</b>, then immediately stop so <b>YOU</b> take over the prize
                ceremony!
              </>
            )}
          </div>
        </div>

        <p className="ai-modal-fineprint">
          Corporate Wellness Notice: Watching software enjoy your free time more efficiently than you
          can may cause mild existential bliss. Reclaim manual control at any instant with{' '}
          <b>A</b>, <b>Esc</b>, or <b>STOP AI</b>.
        </p>

        {mode === 'floor' && onLaunchGame && (
          <div className="ai-modal-actions ai-modal-actions-dual">
            <button
              type="button"
              className="btn btn-primary btn-big ai-cta-btn"
              disabled={broke}
              onClick={() => onLaunchGame('blackjack')}
            >
              🤖 WATCH AI PLAY BLACKJACK →
            </button>
            <button
              type="button"
              className="btn btn-primary btn-big ai-cta-btn ai-cta-vp"
              disabled={broke}
              onClick={() => onLaunchGame('videopoker')}
            >
              🤖 WATCH AI PLAY VIDEO POKER →
            </button>
          </div>
        )}

        {(mode === 'blackjack' || mode === 'videopoker') && onConfirmCurrent && (
          <div className="ai-modal-actions">
            <button
              type="button"
              className="btn btn-primary btn-big ai-cta-btn"
              disabled={broke}
              autoFocus
              onClick={onConfirmCurrent}
            >
              {mode === 'blackjack'
                ? '🤖 HAND OVER BLACKJACK TO BCC AI™ →'
                : '🤖 HAND OVER VIDEO POKER TO BCC AI™ →'}
            </button>
          </div>
        )}

        {mode === 'info' && (
          <div className="ai-modal-actions">
            <button
              type="button"
              className="btn btn-primary btn-big ai-cta-btn"
              autoFocus
              onClick={() => {
                sfx.click();
                onClose();
              }}
            >
              BACK TO WATCHING BCC AI™ WORK →
            </button>
          </div>
        )}

        {mode !== 'info' && (
          <button
            type="button"
            className="btn btn-ghost btn-small ai-modal-decline"
            onClick={() => {
              sfx.click();
              onClose();
            }}
          >
            {broke
              ? 'Grab a free BCC Dignity Top-Up first (under 1 CR)'
              : 'No thanks — I insist on clicking my own buttons like a pioneer'}
          </button>
        )}
      </div>
    </div>
  );
}
