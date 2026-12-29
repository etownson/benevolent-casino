/**
 * First-time onboarding to Benevolence Casino Corporation (BCC).
 * Collects the player's screen name (retained for solo + tournament play),
 * introduces BCC's guilt-driven positive-EV premise, ties their credit balance
 * to their personal identity & self-worth, and stokes hype for BCC's HUGE
 * ENORMOUS AWESOME PRIZE.
 */
import { useState } from 'react';
import { GOAL_CREDITS, START_BANKROLL } from './progression';
import { fmt } from './persist';
import { sfx } from './sfx';
import { startMusic } from './music';

export default function OnboardingModal({
  initialName = '',
  isReplay = false,
  inviteRoom,
  onComplete,
}: {
  initialName?: string;
  isReplay?: boolean;
  inviteRoom?: string | null;
  onComplete: (screenName: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const chosen = trimmed || 'Lucky Worthling';
    startMusic();
    sfx.unlock();
    onComplete(chosen);
  }

  return (
    <div className="modal-overlay onboarding-overlay">
      <div className="modal-card onboarding-card">
        <div className="bcc-crest-wrap">
          <svg className="bcc-crest" viewBox="0 0 80 80" width="68" height="68" aria-hidden="true">
            <defs>
              <linearGradient id="bccGold" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#fff3b0" />
                <stop offset="50%" stopColor="#e5b83b" />
                <stop offset="100%" stopColor="#9c6e12" />
              </linearGradient>
            </defs>
            <circle cx="40" cy="40" r="36" fill="none" stroke="url(#bccGold)" strokeWidth="2.5" strokeDasharray="4 3" />
            <circle cx="40" cy="40" r="29" fill="rgba(229,184,59,0.14)" stroke="url(#bccGold)" strokeWidth="2" />
            <path d="M22 48 L27 28 L40 37 L53 28 L58 48 Z" fill="url(#bccGold)" />
            <circle cx="27" cy="25" r="3" fill="#fff6c7" />
            <circle cx="40" cy="22" r="3.5" fill="#fff6c7" />
            <circle cx="53" cy="25" r="3" fill="#fff6c7" />
            <text x="40" y="61" textAnchor="middle" fill="#ffe484" fontSize="11" fontWeight="900" letterSpacing="2">
              BCC
            </text>
          </svg>
        </div>

        <div className="onboarding-kicker">OFFICIAL CORPORATE ORIENTATION</div>
        <h1 className="onboarding-title">BENEVOLENCE CASINO CORP.</h1>
        <p className="onboarding-tagline">“We Took Too Much. Now We Can’t Stop Giving Back.”</p>

        <div className="onboarding-story">
          <p>
            For decades, traditional casinos drained wallets with ruthless house edges. Then our Board
            of Directors was struck by <b>catastrophic, sobbing corporate guilt</b> — so we flipped the
            mathematics completely in <b>YOUR</b> favor. Every Blackjack table and Video Poker cabinet
            here pays a genuine <b>positive expected return</b> when you play smart!
          </p>
          <p>
            At <b>BCC</b>, we believe one sacred truth: <b>your credit balance IS your identity and
            true self-worth.</b> Every winning hand elevates you as a human being. Reach{' '}
            <b className="gold-highlight">{fmt(GOAL_CREDITS)} CREDITS</b> to attain the{' '}
            <b>ULTIMATE LEVEL OF PERSONAL WORTH</b> and redeem BCC’s…
          </p>
        </div>

        <div className="onboarding-prize-box">
          <div className="onboarding-prize-sparkle">★ GRAND REDEMPTION ★</div>
          <div className="onboarding-prize-name">HUGE, ENORMOUS, AWESOME PRIZE™</div>
          <div className="onboarding-prize-sub">
            Play smart · Ride the +EV wave · Claim your destiny at {fmt(GOAL_CREDITS)} CR
          </div>
        </div>

        <form className="onboarding-form" onSubmit={submit}>
          <label className="onboarding-label">
            <span>INSCRIBE YOUR SCREEN NAME (SOLO &amp; TOURNAMENT LEDGER)</span>
            <input
              className="onboarding-input"
              type="text"
              value={name}
              maxLength={20}
              autoFocus
              placeholder="e.g. LadyLuck, HighRoller, Ace..."
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <div className="worth-id-preview">
            <span className="worth-id-badge">🪙</span>
            <div className="worth-id-info">
              <div className="worth-id-name">{trimmed || 'Your Name Here'}</div>
              <div className="worth-id-rank">
                {fmt(START_BANKROLL)} CR · Entry-Level Human → Goal: {fmt(GOAL_CREDITS)} CR
              </div>
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-big onboarding-submit">
            {isReplay
              ? 'RETURN TO THE FLOOR'
              : inviteRoom
                ? `ENTER TOURNAMENT ROOM ${inviteRoom} →`
                : `ACCEPT ${fmt(START_BANKROLL)} CR & PROVE MY WORTH →`}
          </button>
        </form>
      </div>
    </div>
  );
}
