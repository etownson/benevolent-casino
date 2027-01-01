/**
 * The Benevolence Casino Corporation grand floor.
 * Showcases the player's self-worth progression toward BCC's HUGE ENORMOUS
 * AWESOME PRIZE, rotating corporate prize teases, and the three glittering
 * cabinets (Blackjack, Jacks or Better, and 2-Player Tournament).
 */
import { useEffect, useState } from 'react';
import { MachineProps } from './types';
import { fmt, PlayerProfile, START_BANKROLL } from './persist';
import {
  FLOOR_MARQUEE_TEASES,
  getPrizeHype,
  getSelfWorthTier,
  getWorthRankVerdict,
  TOTAL_REWARDS,
} from './progression';
import { isLeaderboardAvailable } from '../net/leaderboard';
import { TOURNAMENT_WIN_PRIZE_PER_ROUND } from '../net/protocol';
import useHotkeys from './useHotkeys';

export default function Floor({
  bankroll,
  rebate,
  profile,
  lbSummary,
  leaderboardOptIn,
  onEnterBlackjack,
  onEnterVideoPoker,
  onEnterTournament,
  onOpenLeaderboard,
  onOpenAiAutoPlay,
  onRefill,
  onOpenPrize,
  onOpenCertificate,
  onOpenSettings,
}: {
  bankroll: number;
  rebate: MachineProps['rebate'];
  profile: PlayerProfile;
  lbSummary: { rank: number; totalPlayers: number } | null;
  leaderboardOptIn: boolean;
  onEnterBlackjack: () => void;
  onEnterVideoPoker: () => void;
  onEnterTournament: () => void;
  onOpenLeaderboard: () => void;
  onOpenAiAutoPlay: () => void;
  onRefill: () => void;
  onOpenPrize: () => void;
  onOpenCertificate: () => void;
  onOpenSettings: () => void;
}) {
  // Tournament (/ws) and Leaderboard (/api) need the Cloudflare Worker routes
  // on benevolent-casino.lamest.games (or local wrangler dev); raw *.github.io has none.
  const canTournament = !location.hostname.endsWith('github.io');
  const canLeaderboard = isLeaderboardAvailable();
  const [marqueeIdx, setMarqueeIdx] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setMarqueeIdx((i) => (i + 1) % FLOOR_MARQUEE_TEASES.length);
    }, 6500);
    return () => window.clearInterval(id);
  }, []);

  useHotkeys({
    b: onEnterBlackjack,
    v: onEnterVideoPoker,
    a: onOpenAiAutoPlay,
    ...(canTournament ? { t: onEnterTournament } : {}),
    ...(canLeaderboard ? { l: onOpenLeaderboard } : {}),
  });

  const tier = getSelfWorthTier(bankroll, profile.goalCredits, profile.rewardsClaimed);
  const hype = getPrizeHype(profile.rewardsClaimed);
  const allWon = profile.rewardsClaimed >= TOTAL_REWARDS;
  const readyToClaim = !allWon && bankroll >= profile.goalCredits;
  const remaining = Math.max(0, Math.ceil(profile.goalCredits - bankroll));
  const pct = Math.round(tier.progress * 100);
  const displayName = profile.screenName || 'Valued Guest';

  return (
    <div className="floor">
      {/* Grand Illuminated Marquee */}
      <div className="floor-marquee">
        <div className="marquee-bulbs" aria-hidden="true" />
        <div className="floor-neon">
          <div className="floor-eyebrow">WELCOME TO THE GUILT-FREE PALACE, {displayName.toUpperCase()}</div>
          <span className="neon-line">BENEVOLENCE</span>
          <span className="neon-line neon-accent">CASINO CORPORATION</span>
          <span className="neon-sub">
            where the math is on your side · positive expected returns verified by simulation
          </span>
        </div>
        <div className="marquee-ticker" key={marqueeIdx}>
          <span className="marquee-ticker-dot">✦</span>
          <span>{FLOOR_MARQUEE_TEASES[marqueeIdx]}</span>
          <span className="marquee-ticker-dot">✦</span>
        </div>
      </div>

      {/* Self-Worth & Grand Prize Progress Showcase */}
      <div className={`worth-showcase${readyToClaim ? ' worth-showcase-ready' : ''}`}>
        <div className="worth-showcase-top">
          <div className="worth-identity">
            <span className="worth-badge-lg">{tier.badge}</span>
            <div>
              <div className="worth-player-row">
                <span className="worth-player-name">{displayName}</span>
                <span className="worth-tier-pill">{tier.label}</span>
              </div>
              <div className="worth-tier-sub">{tier.subtitle}</div>
            </div>
          </div>

          <div className="worth-bankroll-block">
            <div className="worth-bankroll-label">SELF-WORTH BALANCE</div>
            <div className="worth-bankroll-num">{fmt(bankroll)} CR</div>
          </div>
        </div>

        {!allWon ? (
          <>
            <div className="worth-goal-header">
              <span>
                🎯 TARGET: <b>{hype.headline}</b>
              </span>
              <span className="worth-goal-nums">
                {fmt(bankroll)} / {fmt(profile.goalCredits)} CR ({pct}%)
              </span>
            </div>
            <div className="worth-progress-track">
              <div className="worth-progress-fill" style={{ width: `${pct}%` }} />
              <div className="worth-progress-shine" />
            </div>
            <div className="worth-showcase-bottom">
              <span className="worth-rewards-pips">
                PRIZES CLAIMED:{' '}
                {Array.from({ length: TOTAL_REWARDS }, (_, i) => (
                  <span
                    key={i}
                    className={`reward-pip${i < profile.rewardsClaimed ? ' reward-pip-won' : ''}`}
                    title={`Prize #${i + 1}`}
                  >
                    {i < profile.rewardsClaimed ? '★' : '☆'}
                  </span>
                ))}
                <span className="worth-rewards-count">
                  ({profile.rewardsClaimed}/{TOTAL_REWARDS})
                </span>
              </span>
              {readyToClaim ? (
                <button className="btn btn-primary worth-claim-btn" onClick={onOpenPrize}>
                  🎁 CLAIM {hype.shortLabel} NOW!
                </button>
              ) : (
                <span className="worth-remaining-note">
                  Only <b>{fmt(remaining)} CR</b> more to prove your Ultimate Personal Worth!
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="worth-family-banner">
            <div>
              <b>👑 OFFICIAL MEMBER OF THE BENEVOLENCE FAMILY™</b> · All 5 Grand Prizes &amp; all 7
              Casino Themes unlocked! Our Relocation Concierge will be in touch about the “Resort”.
            </div>
            <div className="worth-family-actions">
              <button className="btn btn-primary btn-small" onClick={onOpenCertificate}>
                VIEW CERTIFICATE
              </button>
              <button className="btn btn-ghost btn-small" onClick={onOpenSettings}>
                SWITCH THEME
              </button>
            </div>
          </div>
        )}

        {canLeaderboard && (
          <button
            type="button"
            className="floor-rank-strip"
            onClick={onOpenLeaderboard}
            title="Open The Official Self-Worth Index™ (L)"
          >
            <div className="floor-rank-left">
              <span className="floor-rank-trophy" aria-hidden="true">
                🏆
              </span>
              <span className="floor-rank-title">SELF-WORTH INDEX™</span>
              {!leaderboardOptIn ? (
                <span className="floor-rank-status">
                  🕵️ Incognito Humility Mode · View Global Standings
                </span>
              ) : lbSummary ? (
                (() => {
                  const verdict = getWorthRankVerdict(lbSummary.rank, lbSummary.totalPlayers);
                  return (
                    <span className="floor-rank-status">
                      <b>
                        #{lbSummary.rank} of {lbSummary.totalPlayers.toLocaleString()}
                      </b>{' '}
                      · {verdict.badge} {verdict.title}
                    </span>
                  );
                })()
              ) : (
                <span className="floor-rank-status">
                  Compare your scientifically measured human value against every guest
                </span>
              )}
            </div>
            <span className="floor-rank-cta">
              <span className="keycap floor-rank-key">L</span>
              OPEN LEDGER →
            </span>
          </button>
        )}

        <button
          type="button"
          className="floor-ai-strip"
          onClick={onOpenAiAutoPlay}
          title="Let Benevolence AI™ play Blackjack or Video Poker for you (A)"
        >
          <div className="floor-rank-left">
            <span className="floor-ai-icon" aria-hidden="true">
              🤖
            </span>
            <span className="floor-ai-title">BENEVOLENCE AI™ AUTO-PILOT</span>
            <span className="floor-rank-status">
              {readyToClaim
                ? 'Milestone reached! Claim your Awesome Prize first — AI refuses to steal your spotlight'
                : 'Too busy to play your own games? Let BCC AI™ play for you until the Awesome Prize unlocks!'}
            </span>
          </div>
          <span className="floor-ai-cta">
            <span className="keycap floor-rank-key">A</span>
            {readyToClaim ? 'CLAIM PRIZE →' : 'LET AI PLAY →'}
          </span>
        </button>
      </div>

      {/* Casino Cabinets */}
      <div className="machines">
        <button type="button" className="machine-cabinet bj-cabinet" onClick={onEnterBlackjack}>
          <span className="mini-candle" aria-hidden="true" />
          <span className="keycap cabinet-key">B</span>
          <div className="cabinet-topbox">
            <div className="cabinet-crown">★ SIGNATURE ELECTRONIC TABLE ★</div>
            <div className="cabinet-title">BENEVOLENT BLACKJACK</div>
          </div>
          <div className="cabinet-bezel">
            <div className="cabinet-screen">
              <div className="cabinet-pays">NATURAL 3:1 · ANY 21 PAYS 2:1</div>
              <div className="cabinet-subpays">PLAYER WINS PUSHES ON 21!</div>
              <div className="cabinet-cards">
                <span className="mini-card">A♠</span>
                <span className="mini-card mini-red">K♥</span>
              </div>
              <div className="mini-screen-led" aria-hidden="true">
                <span>SHOE 2D</span>
                <span>S17 · DAS</span>
                <span className="mini-led-hi">+15.3%</span>
              </div>
            </div>
          </div>
          <div className="mini-deck" aria-hidden="true">
            <span className="mini-deck-btn mini-btn-blue" />
            <span className="mini-deck-btn mini-btn-gold" />
            <span className="mini-deck-btn mini-btn-red" />
            <span className="mini-deck-btn mini-btn-deal" />
          </div>
          <div className="mini-cabinet-base">
            <div className="cabinet-plaque">2 decks · S17 · DAS · late surrender · deep penetration</div>
            <div className="cabinet-odds">player edge ≈ +15.3% with basic strategy</div>
            <div className="mini-coin-chute" aria-hidden="true">
              <span className="mini-tito-led" />
              <span className="mini-chute-lip" />
              <span className="mini-tito-arrows">▸▸</span>
            </div>
          </div>
        </button>

        <button type="button" className="machine-cabinet vp-cabinet-select" onClick={onEnterVideoPoker}>
          <span className="mini-candle" aria-hidden="true" />
          <span className="keycap cabinet-key">V</span>
          <div className="cabinet-topbox">
            <div className="cabinet-crown">★ SUPER-BOOSTED VIDEO POKER ★</div>
            <div className="cabinet-title">JACKS OR BETTER</div>
          </div>
          <div className="cabinet-bezel">
            <div className="cabinet-screen">
              <div className="cabinet-pays">2P 3× · TRIPS 4× · ST 5× · FL 9× · FH 12×</div>
              <div className="cabinet-subpays">ROYAL 800×/COIN AT MAX · 1/2/5 CR</div>
              <div className="cabinet-cards">
                <span className="mini-card mini-red">J♥</span>
                <span className="mini-card">J♠</span>
                <span className="mini-card mini-red">A♦</span>
              </div>
              <div className="mini-screen-led" aria-hidden="true">
                <span>1/2/5 CR</span>
                <span>MAX 5</span>
                <span className="mini-led-hi">127.7%</span>
              </div>
            </div>
          </div>
          <div className="mini-deck" aria-hidden="true">
            <span className="mini-deck-btn mini-btn-hold" />
            <span className="mini-deck-btn mini-btn-hold" />
            <span className="mini-deck-btn mini-btn-hold" />
            <span className="mini-deck-btn mini-btn-hold" />
            <span className="mini-deck-btn mini-btn-hold" />
            <span className="mini-deck-btn mini-btn-deal" />
          </div>
          <div className="mini-cabinet-base">
            <div className="cabinet-plaque">smooth low-variance wins · generous mid-tier payouts</div>
            <div className="cabinet-odds">return ≈ 127.7% with simple strategy</div>
            <div className="mini-coin-chute" aria-hidden="true">
              <span className="mini-tito-led" />
              <span className="mini-chute-lip" />
              <span className="mini-tito-arrows">▸▸</span>
            </div>
          </div>
        </button>

        {canTournament && (
          <button type="button" className="machine-cabinet mp-cabinet" onClick={onEnterTournament}>
            <span className="mini-candle mini-candle-link" aria-hidden="true" />
            <span className="keycap cabinet-key">T</span>
            <div className="cabinet-topbox">
              <div className="cabinet-crown">★ LINKED BANKROLL PRIZES ★</div>
              <div className="cabinet-title">2P TOURNAMENT</div>
            </div>
            <div className="cabinet-bezel">
              <div className="cabinet-screen">
                <div className="cabinet-pays">
                  WIN +{TOURNAMENT_WIN_PRIZE_PER_ROUND} CR/RD · 2ND +
                  {Math.round(TOURNAMENT_WIN_PRIZE_PER_ROUND * 0.5)} CR/RD
                </div>
                <div className="cabinet-subpays">DUPLICATE DECK · CREDITS TO BANKROLL</div>
                <div className="cabinet-cards">
                  <span className="mini-card">A♠</span>
                  <span className="mini-card mini-red">K♥</span>
                  <span className="mini-card">J♦</span>
                </div>
                <div className="mini-screen-led" aria-hidden="true">
                  <span>LINK 2P</span>
                  <span>40 H/RD</span>
                  <span className="mini-led-hi">LIVE</span>
                </div>
              </div>
            </div>
            <div className="mini-deck" aria-hidden="true">
              <span className="mini-deck-btn mini-btn-blue" />
              <span className="mini-deck-btn mini-btn-blue" />
              <span className="mini-deck-btn mini-btn-gold" />
              <span className="mini-deck-btn mini-btn-deal" />
            </div>
            <div className="mini-cabinet-base">
              <div className="cabinet-plaque">blackjack + jacks or better · 40 hands per round</div>
              <div className="cabinet-odds">both players earn bankroll rewards!</div>
              <div className="mini-coin-chute" aria-hidden="true">
                <span className="mini-tito-led" />
                <span className="mini-chute-lip" />
                <span className="mini-tito-arrows">▸▸</span>
              </div>
            </div>
          </button>
        )}
      </div>

      {/* Floor Footer */}
      <div className="floor-footer">
        {bankroll < 1 && (
          <button className="btn btn-primary btn-big" onClick={onRefill}>
            CLAIM {fmt(START_BANKROLL)} COMP DIGNITY CREDITS
          </button>
        )}
        <div className="rebate-summary">
          universal loss rebate: {rebate.blockPlays}/20 plays · lifetime refunded{' '}
          {fmt(rebate.lifetimeRefunded)} cr · blocks completed {rebate.blocksCompleted}
        </div>
        <div className="hotkey-hint">
          <b>B</b>lackjack · <b>V</b>ideo poker · <b>A</b>I auto-play
          {canTournament && (
            <>
              {' · '}
              <b>T</b>ournament
            </>
          )}
          {canLeaderboard && (
            <>
              {' · '}
              <b>L</b>eaderboard
            </>
          )}{' '}
          · press <b>?</b> for all hotkeys · click <b>⚙</b> for themes &amp; audio
        </div>
      </div>
    </div>
  );
}
