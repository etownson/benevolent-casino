/**
 * Physical casino machine cabinet shell shared by Video Poker, Blackjack, and
 * 2-Player Tournament. Wraps each game in an authentic Vegas upright /
 * slant-top cabinet: illuminated tower candle beacon, riveted backlit top-box
 * marquee with speaker grilles, side LED light-pipe pillars, deeply recessed
 * CRT/LCD monitor bezel with digital LED meters, 3D angled physical button
 * deck with padded wrist bolster, and lower hardware belly trim (Players Club
 * card reader, chrome coin chute, and TITO bill acceptor).
 */
import { ReactNode } from 'react';
import { fmt } from './persist';

export interface MachineMeters {
  win?: number;
  winLabel?: string;
  bet?: number;
  betLabel?: string;
  credits?: number;
  creditsLabel?: string;
  rightSlot?: ReactNode;
}

export default function CasinoMachine({
  variant,
  title,
  subtitle,
  onExit,
  onOpenPlaque,
  plaqueLabel = 'PAYS',
  extraHeaderRight,
  headerStrip,
  winActive = false,
  aiActive = false,
  candleState,
  meters,
  screenName,
  machineSerial = 'BCC-01',
  deck,
  footnote,
  children,
}: {
  variant: 'vp' | 'bj' | 'mp';
  title: string;
  subtitle?: string;
  onExit: () => void;
  onOpenPlaque?: () => void;
  plaqueLabel?: string;
  extraHeaderRight?: ReactNode;
  headerStrip?: ReactNode;
  winActive?: boolean;
  aiActive?: boolean;
  candleState?: 'idle' | 'win' | 'alert' | 'offline' | 'ai';
  meters?: MachineMeters;
  screenName?: string;
  machineSerial?: string;
  deck: ReactNode;
  footnote?: ReactNode;
  children: ReactNode;
}) {
  const effectiveCandle = candleState ?? (winActive ? 'win' : aiActive ? 'ai' : 'idle');

  return (
    <div className={`machine-stage machine-stage-${variant}`}>
      <div
        className={`cm-chassis cm-variant-${variant}${winActive ? ' cm-win-active' : ''}${
          aiActive ? ' cm-ai-active' : ''
        }`}
      >
        {/* 1. Illuminated Tower Light / Casino Candle Beacon */}
        <div className="cm-candle-wrap" aria-hidden="true">
          <div className={`cm-candle cm-candle-${effectiveCandle}`}>
            <div className="cm-candle-cap" />
            <div className="cm-candle-lens-top" />
            <div className="cm-candle-band" />
            <div className="cm-candle-lens-bot" />
            <div className="cm-candle-base" />
          </div>
        </div>

        {/* 2. Sculpted Chrome/Brass Backlit Top-Box Marquee */}
        <div className="cm-topbox">
          <span className="cm-screw cm-screw-tl" aria-hidden="true" />
          <span className="cm-screw cm-screw-tr" aria-hidden="true" />
          <span className="cm-screw cm-screw-bl" aria-hidden="true" />
          <span className="cm-screw cm-screw-br" aria-hidden="true" />

          <div className="cm-topbox-controls">
            <button
              type="button"
              className="cab-bezel-btn cab-bezel-exit"
              onClick={onExit}
              title="Cash out to casino floor (Esc)"
            >
              <span className="cab-bezel-led" aria-hidden="true" />
              ← FLOOR
            </button>

            <div className="cm-speaker" aria-hidden="true" />

            <div className="cm-marquee-glass">
              <div className="cm-marquee-bulbs" aria-hidden="true" />
              <div className="cm-marquee-title">{title}</div>
              {subtitle && <div className="cm-marquee-sub">{subtitle}</div>}
            </div>

            <div className="cm-speaker" aria-hidden="true" />

            <div className="cm-topbox-right">
              {extraHeaderRight}
              {onOpenPlaque && (
                <button
                  type="button"
                  className="cab-bezel-btn cab-bezel-pays"
                  onClick={onOpenPlaque}
                  title="Inspect paytable & rules"
                >
                  {plaqueLabel}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Optional Header Strip (e.g. Linked Tournament Dual Scoreboard) */}
        {headerStrip && <div className="cm-header-strip">{headerStrip}</div>}

        {/* 3. Main Cabinet Body: Side LED Pillars + Recessed Monitor Bezel */}
        <div className="cm-body">
          <div className="cm-pillar cm-pillar-left" aria-hidden="true">
            <div className="cm-led-tube" />
            <div className="cm-pillar-trim" />
          </div>

          <div className="cm-bezel">
            <div className={`cm-monitor cm-monitor-${variant}`}>
              <div className="cm-monitor-inner">{children}</div>

              {meters && (
                <div className="cm-led-bar" aria-label="Machine credit meters">
                  <div className="cm-led-group">
                    {meters.win !== undefined && (
                      <div className={`cm-led-box${meters.win > 0 ? ' cm-led-box-hot' : ''}`}>
                        <span className="cm-led-label">{meters.winLabel ?? 'WIN'}</span>
                        <span className="cm-led-val">{fmt(meters.win)}</span>
                      </div>
                    )}
                    {meters.bet !== undefined && (
                      <div className="cm-led-box">
                        <span className="cm-led-label">{meters.betLabel ?? 'BET'}</span>
                        <span className="cm-led-val">{fmt(meters.bet)}</span>
                      </div>
                    )}
                    {meters.credits !== undefined && (
                      <div className="cm-led-box cm-led-box-credits">
                        <span className="cm-led-label">{meters.creditsLabel ?? 'CREDITS'}</span>
                        <span className="cm-led-val">{fmt(meters.credits)}</span>
                      </div>
                    )}
                  </div>
                  {meters.rightSlot && <div className="cm-led-right">{meters.rightSlot}</div>}
                </div>
              )}

              <div className="cm-glass-glare" aria-hidden="true" />
            </div>
          </div>

          <div className="cm-pillar cm-pillar-right" aria-hidden="true">
            <div className="cm-pillar-trim" />
            <div className="cm-led-tube" />
          </div>
        </div>

        {/* 4. 3D Angled Physical Button Deck Console + Padded Wrist Bolster */}
        <div className="cm-deck-shell">
          <div className="cm-deck-bevel" aria-hidden="true" />
          <div className="cm-deck">{deck}</div>
          <div className="cm-bolster" aria-hidden="true">
            <span className="cm-bolster-stitch" />
          </div>
        </div>

        {/* 5. Lower Hardware Belly Trim: Card Reader, Coin Chute, Bill Acceptor */}
        <div className="cm-belly" aria-hidden="true">
          <div className="cm-card-reader">
            <span className="cm-reader-led" />
            <span className="cm-reader-slot" />
            <span className="cm-reader-label">
              {screenName ? `VIP · ${screenName.toUpperCase()}` : 'BCC VIP CARD'}
            </span>
          </div>

          <div className="cm-coin-tray">
            <span className="cm-coin-tray-lip" />
            <span className="cm-serial-tag">{machineSerial}</span>
          </div>

          <div className="cm-bill-acceptor">
            <span className="cm-bill-arrows">▸▸</span>
            <span className="cm-bill-slot" />
            <span className="cm-bill-label">TITO · CREDITS</span>
          </div>
        </div>
      </div>

      {footnote && <div className="cm-floor-footnote">{footnote}</div>}
    </div>
  );
}
