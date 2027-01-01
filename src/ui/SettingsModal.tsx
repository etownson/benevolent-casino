/**
 * Settings modal — Audio volumes (SFX + Music), Theme selector (2 starter + 5
 * unlockable reward themes), Screen Name editor, and gameplay options.
 */
import { useEffect, useState } from 'react';
import { Settings, START_BANKROLL, StrategyAdvisorMode, fmt } from './persist';
import { getTheme, THEMES, ThemeId } from './themes';
import { TOTAL_REWARDS } from './progression';
import {
  getCurrentMusicTrack,
  nextMusicTrack,
  prevMusicTrack,
  subscribeMusicTrack,
} from './music';
import { sfx } from './sfx';

export default function SettingsModal({
  settings,
  screenName,
  bankroll,
  unlockedThemes,
  rewardsClaimed,
  onUpdateSettings,
  onUpdateName,
  onResetRebate,
  onTopUp,
  onShowIntro,
  onShowCertificate,
  onClose,
}: {
  settings: Settings;
  screenName: string;
  bankroll: number;
  unlockedThemes: ThemeId[];
  rewardsClaimed: number;
  onUpdateSettings: (patch: Partial<Settings>) => void;
  onUpdateName: (name: string) => void;
  onResetRebate: () => void;
  onTopUp: () => void;
  onShowIntro: () => void;
  onShowCertificate: () => void;
  onClose: () => void;
}) {
  const [nameDraft, setNameDraft] = useState(screenName);
  const [trackInfo, setTrackInfo] = useState(() => getCurrentMusicTrack());
  const unlockedSet = new Set(unlockedThemes);

  useEffect(() => {
    setTrackInfo(getCurrentMusicTrack());
    return subscribeMusicTrack(() => {
      setTrackInfo(getCurrentMusicTrack());
    });
  }, []);

  function saveName() {
    const clean = nameDraft.trim().slice(0, 20);
    if (clean && clean !== screenName) {
      onUpdateName(clean);
      sfx.click();
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div className="modal-kicker">BENEVOLENCE CONTROL PANEL</div>
            <h2 className="modal-title">SETTINGS &amp; THEMES</h2>
          </div>
          <button className="btn btn-ghost btn-small" onClick={onClose} aria-label="Close settings">
            ✕
          </button>
        </div>

        {/* Audio Section */}
        <section className="settings-section">
          <div className="settings-section-title">AUDIO MIXER</div>
          <div className="volume-row">
            <button
              type="button"
              className="btn btn-ghost btn-small volume-mute"
              title="Toggle SFX mute"
              onClick={() => {
                const next = settings.sfxVolume > 0 ? 0 : 0.75;
                onUpdateSettings({ sfxVolume: next });
                if (next > 0) setTimeout(() => sfx.chip(), 20);
              }}
            >
              {settings.sfxVolume > 0 ? '🔊' : '🔇'}
            </button>
            <div className="volume-control">
              <div className="volume-labels">
                <span>Sound Effects</span>
                <span>{Math.round(settings.sfxVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(settings.sfxVolume * 100)}
                onChange={(e) => {
                  const v = Number(e.target.value) / 100;
                  onUpdateSettings({ sfxVolume: v });
                }}
                onMouseUp={() => sfx.chip()}
                onTouchEnd={() => sfx.chip()}
              />
            </div>
          </div>

          <div className="volume-row">
            <button
              type="button"
              className="btn btn-ghost btn-small volume-mute"
              title="Toggle Music mute"
              onClick={() => {
                const next = settings.musicVolume > 0 ? 0 : 0.45;
                onUpdateSettings({ musicVolume: next });
              }}
            >
              {settings.musicVolume > 0 ? '🎵' : '🔇'}
            </button>
            <div className="volume-control">
              <div className="volume-labels">
                <span>Casino Lounge Music</span>
                <span>{Math.round(settings.musicVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(settings.musicVolume * 100)}
                onChange={(e) => {
                  const v = Number(e.target.value) / 100;
                  onUpdateSettings({ musicVolume: v });
                }}
              />
            </div>
          </div>

          <div className="music-playlist-bar">
            <div className="music-playlist-info">
              <div className="music-playlist-kicker">
                LOUNGE PLAYLIST · {trackInfo.index + 1}/{trackInfo.total}
              </div>
              <div className="music-playlist-title">
                <b>{trackInfo.track.title}</b>
                <span className="music-playlist-sub"> · {trackInfo.track.subtitle}</span>
              </div>
            </div>
            <div className="music-playlist-controls">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                title="Previous lounge track"
                aria-label="Previous lounge track"
                onClick={() => {
                  sfx.click();
                  prevMusicTrack();
                }}
              >
                ⏮
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                title="Next lounge track"
                aria-label="Next lounge track"
                onClick={() => {
                  sfx.click();
                  nextMusicTrack();
                }}
              >
                ⏭
              </button>
            </div>
          </div>
        </section>

        {/* Theme Selector */}
        <section className="settings-section">
          <div className="settings-section-title">
            CASINO THEME ({unlockedThemes.length}/{THEMES.length} UNLOCKED)
          </div>
          <div className="theme-grid">
            {THEMES.map((t) => {
              const unlocked = unlockedSet.has(t.id);
              const active = settings.theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={!unlocked}
                  className={`theme-card${active ? ' theme-card-active' : ''}${
                    !unlocked ? ' theme-card-locked' : ''
                  }`}
                  onClick={() => {
                    if (!unlocked) return;
                    onUpdateSettings({ theme: t.id });
                    sfx.chip();
                  }}
                >
                  <div className="theme-swatches">
                    {t.swatches.map((col, idx) => (
                      <span key={idx} className="theme-swatch" style={{ background: col }} />
                    ))}
                  </div>
                  <div className="theme-info">
                    <div className="theme-name">
                      {t.name}
                      {active && <span className="theme-active-pill">ACTIVE</span>}
                      {!unlocked && <span className="theme-lock-pill">🔒 PRIZE</span>}
                    </div>
                    <div className="theme-tagline">
                      {unlocked ? t.tagline : 'Reach goal credits to unlock as a Grand Prize!'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="settings-hint">
            Active: <b>{getTheme(settings.theme).name}</b> — changes backgrounds, felt, card backs, and
            cabinet trim everywhere.
          </div>
        </section>

        {/* Identity */}
        <section className="settings-section">
          <div className="settings-section-title">PLAYER IDENTITY &amp; PUBLIC WORTH</div>
          <div className="settings-name-row">
            <input
              type="text"
              className="settings-name-input"
              value={nameDraft}
              maxLength={20}
              placeholder="Screen name"
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveName();
              }}
            />
            <button
              type="button"
              className="btn btn-small"
              disabled={!nameDraft.trim() || nameDraft.trim() === screenName}
              onClick={saveName}
            >
              SAVE NAME
            </button>
          </div>
          <label className="settings-lb-optin">
            <input
              type="checkbox"
              checked={settings.leaderboardOptIn}
              onChange={(e) => {
                sfx.click();
                onUpdateSettings({ leaderboardOptIn: e.target.checked });
              }}
            />
            <span>
              <b>Publish my self-worth on the BCC Leaderboard</b>
              <small>
                Uncheck to remove your name from The Official Self-Worth Index™ and live in humble
                anonymity.
              </small>
            </span>
          </label>
        </section>

        {/* Gameplay & Extras */}
        <section className="settings-section">
          <div className="settings-section-title">GAMEPLAY &amp; EXTRAS</div>
          <div className="settings-toggles">
            <label>
              <input
                type="checkbox"
                checked={settings.turbo}
                onChange={(e) => onUpdateSettings({ turbo: e.target.checked })}
              />
              <span>Turbo pacing (snappier reveals)</span>
            </label>
            <label title="Displays Hi-Lo running & true count at Blackjack">
              <input
                type="checkbox"
                checked={settings.countMirror}
                onChange={(e) => onUpdateSettings({ countMirror: e.target.checked })}
              />
              <span>Hi-Lo count mirror</span>
            </label>
          </div>

          <div className="settings-advisor-block">
            <div className="settings-advisor-header">
              <span className="settings-advisor-label" id="settings-advisor-label">
                Strategy advisor ★
              </span>
              <div
                className="advisor-selector"
                role="radiogroup"
                aria-labelledby="settings-advisor-label"
              >
                {(
                  [
                    { id: 'off', label: 'Off' },
                    { id: 'basic', label: 'Basic Strategy' },
                    { id: 'benevolent', label: 'Benevolent Strategy' },
                  ] as const satisfies ReadonlyArray<{ id: StrategyAdvisorMode; label: string }>
                ).map((opt) => {
                  const active = settings.advisor === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`advisor-opt${active ? ' advisor-opt-active' : ''}`}
                      onClick={() => {
                        if (!active) {
                          sfx.click();
                          onUpdateSettings({ advisor: opt.id });
                        }
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="settings-advisor-desc">
              {settings.advisor === 'off'
                ? 'No strategy hints shown during play.'
                : settings.advisor === 'basic'
                  ? 'Classic casino charts (standard Blackjack basic strategy & 9/6 Jacks or Better simple holds).'
                  : 'Payout-optimal hints tailored to BCC’s 3:1 / 2:1 21 Blackjack and boosted Jacks or Better table.'}
            </div>
          </div>

          <div className="settings-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={onResetRebate}>
              Reset Rebate Meter
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={bankroll >= START_BANKROLL}
              title={
                bankroll >= START_BANKROLL
                  ? `Already at or above ${fmt(START_BANKROLL)} CR`
                  : `Restore balance to ${fmt(START_BANKROLL)} CR`
              }
              onClick={onTopUp}
            >
              Dignity Top-Up to {fmt(START_BANKROLL)} CR
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={onShowIntro}>
              Replay BCC Intro
            </button>
            {rewardsClaimed >= TOTAL_REWARDS && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={onShowCertificate}
              >
                👑 View Family Certificate
              </button>
            )}
          </div>
        </section>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            DONE
          </button>
        </div>
      </div>
    </div>
  );
}
