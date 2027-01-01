/**
 * Grand Prize Ceremony & Final Benevolence Family Ending.
 *
 * When a player accumulates `goalCredits`:
 *  - Stage 1 ('choose'): Over-the-top gilded ceremony offering either:
 *      (A) "FREE" 7-day stay at the Benevolence Resort™ (fake humorous ending!)
 *      (B) Direct purchase of a gleaming new Casino Theme
 *  - Stage 2A ('resort-reveal'): Comedic plot twist revealing the "free" resort
 *    week is unpaid hospitality labor serving other guests to "give back some
 *    benevolence" — PLUS BCC's Guilt Clause STILL awards a new unlockable theme!
 *  - Stage 2B ('pick-theme'): Pick which remaining locked theme to unlock (or
 *    auto-select when only 1 remains), with instant equip option.
 *  - Stage 3 ('receipt'): Shows itemized receipt returning credits to 500 CR,
 *    celebrates the unlocked theme, resets goal to the original amount, and
 *    hypes the NEXT reward as EVEN HUGER!
 *  - Final Stage ('family-finale'): Triggered once all 5 rewards are won —
 *    welcomes the player as an Official Member of the Benevolence Family™ and
 *    notifies them someone will be contacting them about living FULL-TIME at
 *    the "resort"!
 */
import { useState } from 'react';
import {
  getPrizeHype,
  getResortPitch,
  GOAL_CREDITS,
  START_BANKROLL,
  TOTAL_REWARDS,
} from './progression';
import { getTheme, ThemeId, UNLOCKABLE_THEMES } from './themes';
import { fmt } from './persist';
import { sfx } from './sfx';

type Stage = 'choose' | 'resort-reveal' | 'pick-theme' | 'receipt' | 'family-finale';

export default function PrizeCeremonyModal({
  mode,
  screenName,
  bankroll,
  goalCredits,
  rewardsClaimed,
  unlockedThemes,
  aiDeliveredHands = 0,
  onRedeem,
  onFinishFinale,
  onDismiss,
}: {
  mode: 'redeem' | 'family-finale';
  screenName: string;
  bankroll: number;
  goalCredits: number;
  rewardsClaimed: number;
  unlockedThemes: ThemeId[];
  /** Non-zero when BCC AI™ Auto-Play just carried the player to this milestone and handed over control. */
  aiDeliveredHands?: number;
  /** Called once the player locks in their choice (deducts credits to START_BANKROLL, unlocks theme, optionally equips it). */
  onRedeem: (themeId: ThemeId, equipNow: boolean, viaResort: boolean) => void;
  onFinishFinale: () => void;
  onDismiss: () => void;
}) {
  const lockedThemes = UNLOCKABLE_THEMES.filter((id) => !unlockedThemes.includes(id));
  const [stage, setStage] = useState<Stage>(mode === 'family-finale' ? 'family-finale' : 'choose');
  const [viaResort, setViaResort] = useState(false);
  const [selectedTheme, setSelectedTheme] = useState<ThemeId>(lockedThemes[0] ?? 'executive-suite');
  const [equipNow, setEquipNow] = useState(true);
  const [redeemedTheme, setRedeemedTheme] = useState<ThemeId | null>(null);
  const [redeemedFromBankroll] = useState(bankroll);
  const [rewardIndexAtOpen] = useState(rewardsClaimed);

  const hype = getPrizeHype(rewardIndexAtOpen);
  const nextHype = getPrizeHype(rewardIndexAtOpen + 1);
  const pitch = getResortPitch(rewardIndexAtOpen);
  const isFifthReward = rewardIndexAtOpen + 1 >= TOTAL_REWARDS;
  const displayName = screenName || 'Valued Guest';

  function pickResort() {
    setViaResort(true);
    sfx.megaWin();
    setStage('resort-reveal');
  }

  function pickThemeDirect() {
    setViaResort(false);
    sfx.chip();
    if (lockedThemes.length <= 1 && lockedThemes[0]) {
      finalizeChoice(lockedThemes[0], false);
    } else {
      setStage('pick-theme');
    }
  }

  function finalizeChoice(themeId: ThemeId, resortPath: boolean) {
    setRedeemedTheme(themeId);
    sfx.unlock();
    onRedeem(themeId, equipNow, resortPath);
    setStage('receipt');
  }

  function openFamilyFinale() {
    sfx.megaWin();
    setStage('family-finale');
  }

  const baseCost = Math.max(0, goalCredits - START_BANKROLL);
  const humilityTithe = Math.max(0, redeemedFromBankroll - goalCredits);

  return (
    <div className="modal-overlay prize-overlay">
      <div className="modal-card prize-modal">
        <div className="prize-rays-bg" aria-hidden="true" />

        {stage === 'choose' && (
          <div className="prize-stage">
            <div className="prize-marquee-badge">
              ★ PRIZE #{rewardIndexAtOpen + 1} OF {TOTAL_REWARDS} UNLOCKED ★
            </div>
            <h1 className="prize-hero-title">ULTIMATE SELF-WORTH ACHIEVED!</h1>
            <p className="prize-hero-sub">
              Stand tall, <b>{displayName}</b>! With{' '}
              <b className="gold-highlight">{fmt(bankroll)} CREDITS</b>, our biometric worthometers
              confirm you are officially an extraordinary human being!
            </p>
            <div className="prize-banner-strip">{hype.headline}</div>
            {aiDeliveredHands > 0 && (
              <div className="prize-ai-handoff">
                <span aria-hidden="true">🤖</span>
                <span>
                  <b>BENEVOLENCE AI™ HANDOFF COMPLETE:</b> Our AI effortlessly played{' '}
                  <b>
                    {aiDeliveredHands.toLocaleString()}{' '}
                    {aiDeliveredHands === 1 ? 'hand' : 'hands'}
                  </b>{' '}
                  so you didn’t have to — and politely stepped aside so <b>YOU</b> can take full
                  credit for claiming this prize!
                </span>
              </div>
            )}
            <p className="prize-choice-intro">
              Choose how to redeem your accumulated credits (either selection returns your balance to
              your <b>{fmt(START_BANKROLL)} CR</b> starter stake):
            </p>

            <div className="prize-choices">
              <button type="button" className="prize-option prize-option-resort" onClick={pickResort}>
                <div className="prize-option-tag">🌴 MOST POPULAR!</div>
                <div className="prize-option-title">{pitch.title}</div>
                <p className="prize-option-desc">{pitch.brochure}</p>
                <div className="prize-option-cost">
                  REDEEM CREDITS → RETURN TO {fmt(START_BANKROLL)} CR
                </div>
              </button>

              <button type="button" className="prize-option prize-option-theme" onClick={pickThemeDirect}>
                <div className="prize-option-tag">🎨 GUARANTEED TANGIBLE VALUE</div>
                <div className="prize-option-title">PURCHASE A BRAND-NEW CASINO THEME</div>
                <p className="prize-option-desc">
                  Skip the suspiciously generous travel brochure and permanently unlock one of{' '}
                  <b>{lockedThemes.length}</b> exclusive luxury themes for your tables, machines,
                  cards, and floor!
                </p>
                <div className="prize-option-cost">
                  REDEEM CREDITS → RETURN TO {fmt(START_BANKROLL)} CR
                </div>
              </button>
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-small prize-later"
              onClick={() => {
                sfx.click();
                onDismiss();
              }}
            >
              Hold on — let me admire my bankroll first (claim later from header)
            </button>
          </div>
        )}

        {stage === 'resort-reveal' && (
          <div className="prize-stage">
            <div className="prize-marquee-badge prize-badge-twist">
              📋 OFFICIAL RESORT ITINERARY CONFIRMED!
            </div>
            <h1 className="prize-hero-title">{pitch.revealHeadline}</h1>
            <div className="resort-letter">
              <div className="resort-letter-to">
                Dear Valued Benevolence Vessel <b>{displayName}</b>,
              </div>
              {pitch.revealBody.map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}
              <div className="resort-letter-sign">
                — With Legally Binding Warmth, The BCC Hospitality Committee
              </div>
            </div>

            <div className="consolation-box">
              <div className="consolation-icon">🎁</div>
              <div>
                <div className="consolation-title">BCC GUILT CLAUSE TRIGGERED!</div>
                <p>{pitch.consolationNote}</p>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-big"
              onClick={() => {
                if (lockedThemes.length <= 1 && lockedThemes[0]) {
                  finalizeChoice(lockedThemes[0], true);
                } else {
                  sfx.click();
                  setStage('pick-theme');
                }
              }}
            >
              {lockedThemes.length <= 1
                ? 'ACCEPT MY APRON & CLAIM FINAL THEME →'
                : 'CHOOSE MY CONSOLATION CASINO THEME →'}
            </button>
          </div>
        )}

        {stage === 'pick-theme' && (
          <div className="prize-stage">
            <div className="prize-marquee-badge">
              {viaResort ? '🎁 SELECT YOUR CONSOLATION THEME' : '🎨 SELECT YOUR NEW CASINO THEME'}
            </div>
            <h2 className="prize-hero-title">CHOOSE YOUR PRESTIGE AESTHETIC</h2>
            <p className="prize-hero-sub">
              Pick any locked theme below to permanently add it to your BCC collection:
            </p>

            <div className="prize-theme-grid">
              {lockedThemes.map((id) => {
                const t = getTheme(id);
                const isSel = selectedTheme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`theme-card${isSel ? ' theme-card-active' : ''}`}
                    onClick={() => {
                      sfx.click();
                      setSelectedTheme(id);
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
                        {isSel && <span className="theme-active-pill">SELECTED</span>}
                      </div>
                      <div className="theme-tagline">{t.tagline}</div>
                      <div className="theme-blurb">{t.unlockBlurb}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            <label className="equip-checkbox">
              <input
                type="checkbox"
                checked={equipNow}
                onChange={(e) => setEquipNow(e.target.checked)}
              />
              <span>Equip “{getTheme(selectedTheme).name}” immediately</span>
            </label>

            <div className="prize-pick-actions">
              {!viaResort && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    sfx.click();
                    setStage('choose');
                  }}
                >
                  ← Back
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary btn-big"
                onClick={() => finalizeChoice(selectedTheme, viaResort)}
              >
                UNLOCK “{getTheme(selectedTheme).name.toUpperCase()}” →
              </button>
            </div>
          </div>
        )}

        {stage === 'receipt' && redeemedTheme && (
          <div className="prize-stage">
            <div className="prize-marquee-badge">✨ REWARD UNLOCKED! ✨</div>
            <h1 className="prize-hero-title">{getTheme(redeemedTheme).name.toUpperCase()}</h1>
            <p className="prize-hero-sub">{getTheme(redeemedTheme).unlockBlurb}</p>

            <div className="receipt-card">
              <div className="receipt-header">BENEVOLENCE CASINO CORP — OFFICIAL RECEIPT</div>
              <div className="receipt-row">
                <span>Recipient</span>
                <b>{displayName}</b>
              </div>
              <div className="receipt-row">
                <span>Prize Claimed</span>
                <b>
                  {viaResort ? '"Free" Resort Week + ' : ''}
                  {getTheme(redeemedTheme).name}
                </b>
              </div>
              <div className="receipt-row">
                <span>Redemption Fee</span>
                <b>−{fmt(baseCost)} CR</b>
              </div>
              {humilityTithe > 0 && (
                <div className="receipt-row">
                  <span>Excess Wealth Humility Tithe</span>
                  <b>−{fmt(humilityTithe)} CR</b>
                </div>
              )}
              <div className="receipt-row receipt-total">
                <span>Fresh Start Balance</span>
                <b>{fmt(START_BANKROLL)} CR</b>
              </div>
            </div>

            {!isFifthReward ? (
              <>
                <div className="next-hype-box">
                  <div className="next-hype-kicker">
                    NEW GOAL SET: {fmt(GOAL_CREDITS)} CREDITS · PRIZE #{rewardIndexAtOpen + 2} OF{' '}
                    {TOTAL_REWARDS}
                  </div>
                  <div className="next-hype-title">{nextHype.headline}</div>
                  <p className="next-hype-text">{hype.nextPromise}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-big"
                  onClick={() => {
                    sfx.chip();
                    onDismiss();
                  }}
                >
                  BACK TO THE FLOOR — CHASE AN EVEN HUGER PRIZE! →
                </button>
              </>
            ) : (
              <>
                <div className="next-hype-box next-hype-urgent">
                  <div className="next-hype-kicker">
                    🚨 ALL 5 REWARDS COLLECTED — EXECUTIVE PRIORITY MESSAGE 🚨
                  </div>
                  <div className="next-hype-title">THE BOARD OF DIRECTORS NEEDS TO SPEAK WITH YOU</div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-big"
                  onClick={openFamilyFinale}
                >
                  OPEN URGENT EXECUTIVE DISPATCH →
                </button>
              </>
            )}
          </div>
        )}

        {stage === 'family-finale' && (
          <div className="prize-stage finale-stage">
            <div className="prize-marquee-badge finale-badge">
              👑 ALL 5 REWARDS CONQUERED · SUPREME DEVOTION 👑
            </div>
            <h1 className="prize-hero-title finale-title">
              WELCOME TO THE BENEVOLENCE FAMILY™
            </h1>

            <div className="family-certificate">
              <div className="cert-border">
                <div className="cert-seal">👑 BCC LIFETIME INDUCTEE 👑</div>
                <div className="cert-name">{displayName}</div>
                <div className="cert-subtitle">
                  OFFICIAL FULL-TIME MEMBER OF THE BENEVOLENCE FAMILY™
                </div>
                <div className="cert-body">
                  <p>
                    You have accumulated ultimate personal worth <b>FIVE SEPARATE TIMES</b> and
                    unlocked every single reward in the Benevolence Casino Corporation vault. Our
                    Chief Psychologist called it “the single most inspiring display of devotion since
                    the invention of complimentary buffets.”
                  </p>
                  <p>
                    Clearly, visiting for a week is no longer enough for someone of your magnificent
                    dedication. We are overjoyed to inform you that{' '}
                    <b>
                      someone from our Benevolence Relocation Team will be contacting you very
                      shortly about coming to live FULL-TIME at the “Resort”!
                    </b>
                  </p>
                  <p className="cert-fine-print">
                    No need to pack — your monogrammed gold-sequined bib, ergonomic marble-polishing
                    gloves, and permanent cot in Wing C are already prepared. Please keep your porch
                    light on for our completely unmarked, very luxurious gold-plated van!
                  </p>
                </div>
                <div className="cert-footer">
                  <span>ALL 7 THEMES UNLOCKED</span>
                  <span>·</span>
                  <span>DEVOTION LEVEL: ETERNAL</span>
                  <span>·</span>
                  <span>RESORT STATUS: PERMANENT</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-big"
              onClick={() => {
                sfx.unlock();
                onFinishFinale();
              }}
            >
              ACCEPT MY PLACE IN THE FAMILY &amp; KEEP PLAYING →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
