/**
 * The Official Self-Worth Index™ — global Cloudflare D1 leaderboard modal.
 *
 * Ranks every Benevolence Casino Corporation guest by either:
 *  - Live Self-Worth (current credit balance right now), or
 *  - All-Time Worth (peak lifetime credits including redeemed Grand Prizes).
 *
 * Rendered as a modal so players can inspect their existential standing from
 * the Floor OR mid-session at Blackjack / Video Poker / Tournament without
 * resetting their shoe or WebSocket connection.
 */
import { useEffect, useRef, useState } from 'react';
import {
  fetchLeaderboard,
  LeaderboardEntry,
  LeaderboardMode,
  LeaderboardResponse,
} from '../net/leaderboard';
import { fmt, GOAL_CREDITS } from './persist';
import { getSelfWorthTier, getWorthRankVerdict, TOTAL_REWARDS } from './progression';
import { sfx } from './sfx';

function formatRelativeTime(ts: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString();
}

function primaryCredits(entry: LeaderboardEntry, mode: LeaderboardMode): number {
  return mode === 'alltime' ? entry.allTimeWorth : entry.currentCredits;
}

function secondaryCredits(entry: LeaderboardEntry, mode: LeaderboardMode): number {
  return mode === 'alltime' ? entry.currentCredits : entry.allTimeWorth;
}

function renderStars(rewardsClaimed: number): string {
  const filled = Math.max(0, Math.min(TOTAL_REWARDS, rewardsClaimed));
  return '★'.repeat(filled) + '☆'.repeat(TOTAL_REWARDS - filled);
}

export default function LeaderboardModal({
  playerId,
  screenName,
  bankroll,
  allTimeWorth,
  rewardsClaimed,
  optIn,
  onSyncNow,
  onEnableOptIn,
  onStandingUpdate,
  onClose,
}: {
  playerId: string;
  screenName: string;
  bankroll: number;
  allTimeWorth: number;
  rewardsClaimed: number;
  optIn: boolean;
  onSyncNow: () => Promise<void>;
  onEnableOptIn: () => void;
  onStandingUpdate: (standing: { rank: number; totalPlayers: number } | null) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<LeaderboardMode>('current');
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Keep latest callbacks in refs so parent re-renders (e.g. rank badge updates)
  // never cancel an in-flight leaderboard fetch.
  const onSyncNowRef = useRef(onSyncNow);
  onSyncNowRef.current = onSyncNow;
  const onStandingUpdateRef = useRef(onStandingUpdate);
  onStandingUpdateRef.current = onStandingUpdate;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        if (optIn) {
          // Best-effort flush of any unsynced local balance before reading the board.
          await onSyncNowRef.current().catch(() => {});
        }
        if (!active || controller.signal.aborted) return;
        const snap = await fetchLeaderboard(mode, optIn ? playerId : undefined, controller.signal);
        if (!active || controller.signal.aborted) return;
        setData(snap);
        if (mode === 'current') {
          onStandingUpdateRef.current(
            snap.me ? { rank: snap.me.rank, totalPlayers: snap.totalPlayers } : null,
          );
        }
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to reach BCC Worthometers.');
      } finally {
        if (active && !controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [mode, refreshNonce, optIn, playerId]);

  const entries = data?.entries ?? [];
  const podium = entries.slice(0, 3);
  const me = data?.me ?? null;
  const totalPlayers = data?.totalPlayers ?? 0;
  const now = data?.generatedAt ?? Date.now();
  const meOutsideTop = me !== null && !entries.some((e) => e.playerId === me.entry.playerId);

  const myVerdict = me ? getWorthRankVerdict(me.rank, totalPlayers) : null;
  const gapToNext =
    me && me.nextAbove
      ? Math.max(
          0,
          Math.round(
            ((mode === 'alltime' ? me.nextAbove.allTimeWorth : me.nextAbove.currentCredits) -
              primaryCredits(me.entry, mode)) *
              10,
          ) / 10,
        )
      : null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card leaderboard-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lb-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <div className="modal-kicker">
              BENEVOLENCE CASINO CORP · CERTIFIED HUMAN VALUE REGISTRY
            </div>
            <h2 id="lb-modal-title" className="modal-title">
              🏆 THE OFFICIAL SELF-WORTH INDEX™
            </h2>
            <p className="lb-subtitle">
              “Scientifically ranking every guest’s intrinsic value as a human being, measured
              exclusively in fictional credits.”
            </p>
          </div>
          <div className="lb-header-actions">
            <button
              type="button"
              className="btn btn-ghost btn-small"
              title="Recalibrate Worthometers"
              disabled={loading}
              onClick={() => {
                sfx.click();
                setRefreshNonce((n) => n + 1);
              }}
            >
              ↻
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={onClose}
              aria-label="Close leaderboard"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Dual-Mode Tabs */}
        <div className="lb-tabs" role="tablist" aria-label="Leaderboard ranking mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'current'}
            className={`lb-tab${mode === 'current' ? ' lb-tab-active' : ''}`}
            onClick={() => {
              if (mode === 'current') return;
              sfx.click();
              setMode('current');
            }}
          >
            <span className="lb-tab-title">💰 LIVE SELF-WORTH</span>
            <span className="lb-tab-sub">Current Credits · Who Matters Most Right Now</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'alltime'}
            className={`lb-tab${mode === 'alltime' ? ' lb-tab-active' : ''}`}
            onClick={() => {
              if (mode === 'alltime') return;
              sfx.click();
              setMode('alltime');
            }}
          >
            <span className="lb-tab-title">👑 ALL-TIME WORTH</span>
            <span className="lb-tab-sub">Peak Credits + Redeemed Grand Prizes</span>
          </button>
        </div>

        {/* Your Existential Standing Hero Card */}
        {!optIn ? (
          <div className="lb-standing-card lb-standing-incognito">
            <div className="lb-standing-left">
              <div className="lb-standing-kicker">🕵️ INCOGNITO HUMILITY MODE</div>
              <div className="lb-standing-headline">
                {screenName || 'Valued Guest'} is hiding from public judgment.
              </div>
              <p className="lb-standing-quip">
                Your <b>{fmt(bankroll)} CR</b> ({fmt(allTimeWorth)} CR all-time) is currently
                shielded from the Board’s public Worth Index. Opt back in anytime to claim your
                rightful place in the hierarchy!
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => {
                sfx.chip();
                onEnableOptIn();
              }}
            >
              PUBLISH MY SELF-WORTH
            </button>
          </div>
        ) : me && myVerdict ? (
          <div className="lb-standing-card">
            <div className="lb-standing-rank-box">
              <div className="lb-standing-rank">#{me.rank}</div>
              <div className="lb-standing-of">of {totalPlayers.toLocaleString()}</div>
            </div>
            <div className="lb-standing-body">
              <div className="lb-standing-verdict">
                <span>{myVerdict.badge}</span>
                <b>{myVerdict.title}</b>
                <span className="lb-standing-name">· {me.entry.screenName}</span>
              </div>
              <div className="lb-standing-quip">{myVerdict.quip}</div>
              <div className="lb-standing-gap">
                {me.rank === 1 ? (
                  <>
                    👑 <b>You are currently the most valuable human at BCC!</b> Defend your
                    existential supremacy.
                  </>
                ) : me.nextAbove && gapToNext !== null ? (
                  gapToNext > 0 ? (
                    <>
                      Only <b>{fmt(gapToNext)} CR</b> behind{' '}
                      <b>
                        #{me.nextAbove.rank} ({me.nextAbove.screenName})
                      </b>{' '}
                      to become a measurably better person!
                    </>
                  ) : (
                    <>
                      Dead even on credits with{' '}
                      <b>
                        #{me.nextAbove.rank} ({me.nextAbove.screenName})
                      </b>{' '}
                      — win one hand to seize moral superiority!
                    </>
                  )
                ) : null}
              </div>
            </div>
            <div className="lb-standing-nums">
              <div className="lb-standing-primary">{fmt(primaryCredits(me.entry, mode))} CR</div>
              <div className="lb-standing-secondary">
                {mode === 'current'
                  ? `All-Time: ${fmt(me.entry.allTimeWorth)} CR`
                  : `Live: ${fmt(me.entry.currentCredits)} CR`}
              </div>
            </div>
          </div>
        ) : null}

        {mode === 'current' && rewardsClaimed > 0 && bankroll < GOAL_CREDITS && (
          <div className="lb-redeem-note">
            🌴 Redeemed a Grand Prize and reset to 500 CR? Your <b>{fmt(allTimeWorth)} CR</b>{' '}
            lifetime legacy (and your freshly pressed Resort apron) lives forever on the{' '}
            <button
              type="button"
              className="lb-inline-link"
              onClick={() => {
                sfx.click();
                setMode('alltime');
              }}
            >
              All-Time Worth
            </button>{' '}
            tab!
          </div>
        )}

        {/* Loading / Error / Empty / Podium + Table */}
        {loading && !data ? (
          <div className="lb-state-box">
            <div className="lb-state-icon">📡</div>
            <div className="lb-state-title">Calibrating Biometric Worthometers…</div>
            <p className="lb-state-sub">
              Querying the Benevolence Casino Corporation central ledger.
            </p>
          </div>
        ) : error ? (
          <div className="lb-state-box lb-state-error">
            <div className="lb-state-icon">📉</div>
            <div className="lb-state-title">Worthometers Overwhelmed by Corporate Guilt</div>
            <p className="lb-state-sub">{error}</p>
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => {
                sfx.click();
                setRefreshNonce((n) => n + 1);
              }}
            >
              RETRY CALIBRATION
            </button>
          </div>
        ) : entries.length === 0 ? (
          <div className="lb-state-box">
            <div className="lb-state-icon">👑</div>
            <div className="lb-state-title">The Worth Ledger Awaits Its First Icon</div>
            <p className="lb-state-sub">
              Play a hand or publish your self-worth to become the #1 Human Being by default!
            </p>
          </div>
        ) : (
          <>
            {/* Top 3 Podium */}
            <div className="lb-podium">
              {podium.map((entry, idx) => {
                const rank = idx + 1;
                const isMe = entry.playerId === playerId;
                const tier = getSelfWorthTier(
                  entry.currentCredits,
                  GOAL_CREDITS,
                  entry.rewardsClaimed,
                );
                const medal = rank === 1 ? '👑' : rank === 2 ? '🥈' : '🥉';
                return (
                  <div
                    key={entry.playerId}
                    className={`lb-podium-card lb-podium-${rank}${isMe ? ' lb-podium-me' : ''}`}
                  >
                    <div className="lb-podium-rank">
                      <span>{medal}</span> #{rank}
                    </div>
                    <div className="lb-podium-name">
                      {entry.screenName}
                      {isMe && <span className="lb-you-pill">YOU</span>}
                    </div>
                    <div className="lb-podium-tier">
                      {tier.badge} {tier.label}
                    </div>
                    <div className="lb-podium-credits">{fmt(primaryCredits(entry, mode))} CR</div>
                    <div className="lb-podium-meta">
                      <span className="lb-stars" title={`${entry.rewardsClaimed}/${TOTAL_REWARDS} Grand Prizes`}>
                        {renderStars(entry.rewardsClaimed)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Full Top-50 Ledger Table */}
            <div className="lb-table-wrap">
              <table className="lb-table">
                <thead>
                  <tr>
                    <th className="lb-col-rank">Rank</th>
                    <th>Guest</th>
                    <th className="lb-col-tier">Self-Worth Tier</th>
                    <th className="lb-col-prizes">Prizes</th>
                    <th className="lb-col-credits">
                      {mode === 'alltime' ? 'All-Time Worth' : 'Live Credits'}
                    </th>
                    <th className="lb-col-seen">Active</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry, idx) => {
                    const rank = idx + 1;
                    const isMe = entry.playerId === playerId;
                    const tier = getSelfWorthTier(
                      entry.currentCredits,
                      GOAL_CREDITS,
                      entry.rewardsClaimed,
                    );
                    return (
                      <tr key={entry.playerId} className={isMe ? 'lb-row-me' : undefined}>
                        <td className="lb-col-rank">
                          <span className={`lb-rank-badge lb-rank-${rank <= 3 ? rank : 'other'}`}>
                            #{rank}
                          </span>
                        </td>
                        <td className="lb-col-name">
                          <span className="lb-guest-name">{entry.screenName}</span>
                          {isMe && <span className="lb-you-pill">YOU</span>}
                        </td>
                        <td className="lb-col-tier">
                          <span className="lb-tier-chip">
                            {tier.badge} {tier.label}
                          </span>
                        </td>
                        <td
                          className="lb-col-prizes"
                          title={`${entry.rewardsClaimed} of ${TOTAL_REWARDS} Grand Prizes claimed`}
                        >
                          <span className="lb-stars">{renderStars(entry.rewardsClaimed)}</span>
                        </td>
                        <td className="lb-col-credits">
                          <div className="lb-credits-main">
                            {fmt(primaryCredits(entry, mode))} CR
                          </div>
                          <div className="lb-credits-sub">
                            {mode === 'current'
                              ? `All-Time ${fmt(secondaryCredits(entry, mode))}`
                              : `Live ${fmt(secondaryCredits(entry, mode))}`}
                          </div>
                        </td>
                        <td className="lb-col-seen">{formatRelativeTime(entry.updatedAt, now)}</td>
                      </tr>
                    );
                  })}

                  {meOutsideTop && me && (
                    <>
                      <tr className="lb-row-ellipsis">
                        <td colSpan={6}>· · ·</td>
                      </tr>
                      <tr className="lb-row-me">
                        <td className="lb-col-rank">
                          <span className="lb-rank-badge lb-rank-other">#{me.rank}</span>
                        </td>
                        <td className="lb-col-name">
                          <span className="lb-guest-name">{me.entry.screenName}</span>
                          <span className="lb-you-pill">YOU</span>
                        </td>
                        <td className="lb-col-tier">
                          {(() => {
                            const t = getSelfWorthTier(
                              me.entry.currentCredits,
                              GOAL_CREDITS,
                              me.entry.rewardsClaimed,
                            );
                            return (
                              <span className="lb-tier-chip">
                                {t.badge} {t.label}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="lb-col-prizes">
                          <span className="lb-stars">{renderStars(me.entry.rewardsClaimed)}</span>
                        </td>
                        <td className="lb-col-credits">
                          <div className="lb-credits-main">
                            {fmt(primaryCredits(me.entry, mode))} CR
                          </div>
                          <div className="lb-credits-sub">
                            {mode === 'current'
                              ? `All-Time ${fmt(secondaryCredits(me.entry, mode))}`
                              : `Live ${fmt(secondaryCredits(me.entry, mode))}`}
                          </div>
                        </td>
                        <td className="lb-col-seen">
                          {formatRelativeTime(me.entry.updatedAt, now)}
                        </td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="lb-footer">
          <span className="lb-footer-note">
            {totalPlayers > 0
              ? `${totalPlayers.toLocaleString()} certified ${totalPlayers === 1 ? 'human' : 'humans'} appraised · Powered by Cloudflare D1`
              : 'BCC Legal Disclaimer: Fictional credits do not actually measure human worth (probably).'}
          </span>
          <button type="button" className="btn btn-primary btn-small" onClick={onClose}>
            BACK TO VALIDATING MYSELF
          </button>
        </div>
      </div>
    </div>
  );
}
