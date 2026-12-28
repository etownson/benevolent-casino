/**
 * The casino floor — pick your machine. Two cabinets, one rebate meter,
 * free credits forever. The house edge is on the player's side; the only
 * risk is boredom.
 */
import { MachineProps } from './types';
import { fmt } from './persist';
import useHotkeys from './useHotkeys';

export default function Floor({
  bankroll,
  rebate,
  onEnterBlackjack,
  onEnterVideoPoker,
  onEnterTournament,
  onRefill,
}: {
  bankroll: number;
  rebate: MachineProps['rebate'];
  onEnterBlackjack: () => void;
  onEnterVideoPoker: () => void;
  onEnterTournament: () => void;
  onRefill: () => void;
}) {
  // The tournament needs the Worker's /ws endpoint; GitHub Pages has none,
  // so the cabinet only appears where a server can actually answer.
  const canTournament = !location.hostname.endsWith('github.io');

  useHotkeys({
    b: onEnterBlackjack,
    v: onEnterVideoPoker,
    ...(canTournament ? { t: onEnterTournament } : {}),
  });

  return (
    <div className="floor">
      <div className="floor-neon">
        <span className="neon-line">BENEVOLENT</span>
        <span className="neon-line neon-accent">CASINO CORP</span>
        <span className="neon-sub">the house plays fair · really · verified by mathematics</span>
      </div>

      <div className="machines">
        <button className="machine-cabinet bj-cabinet" onClick={onEnterBlackjack}>
          <span className="keycap cabinet-key">B</span>
          <div className="cabinet-screen">
            <div className="cabinet-title">BENEVOLENT BLACKJACK</div>
            <div className="cabinet-pays">BLACKJACK PAYS 2 TO 1</div>
            <div className="cabinet-cards">
              <span className="mini-card">A♠</span>
              <span className="mini-card mini-red">K♥</span>
            </div>
          </div>
          <div className="cabinet-plaque">2 decks · S17 · DAS · late surrender · deep penetration</div>
          <div className="cabinet-odds">player edge ≈ +1.5…2.5% with basic strategy</div>
        </button>

        <button className="machine-cabinet vp-cabinet-select" onClick={onEnterVideoPoker}>
          <span className="keycap cabinet-key">V</span>
          <div className="cabinet-screen">
            <div className="cabinet-title">JACKS OR BETTER</div>
            <div className="cabinet-pays">12/9 PAY TABLE</div>
            <div className="cabinet-cards">
              <span className="mini-card mini-red">J♥</span>
              <span className="mini-card">J♠</span>
            </div>
          </div>
          <div className="cabinet-plaque">full house 12 · flush 9 · royal 800/coin at max</div>
          <div className="cabinet-odds">return ≈ 106.24% with simple strategy</div>
        </button>

        {canTournament && (
          <button className="machine-cabinet mp-cabinet" onClick={onEnterTournament}>
            <span className="keycap cabinet-key">T</span>
            <div className="cabinet-screen">
              <div className="cabinet-title">TOURNAMENT</div>
              <div className="cabinet-pays">2 PLAYERS · SHARED DECK</div>
              <div className="cabinet-cards">
                <span className="mini-card">A♠</span>
                <span className="mini-card mini-red">K♥</span>
                <span className="mini-card">J♦</span>
              </div>
            </div>
            <div className="cabinet-plaque">blackjack + jacks or better · 40 hands per round</div>
            <div className="cabinet-odds">500 cr each · fixed 5 cr bets · most credits wins</div>
          </button>
        )}
      </div>

      <div className="floor-footer">
        <div className="bankroll-big">
          BANKROLL <b>{fmt(bankroll)}</b> CR
        </div>
        {bankroll <= 0 && (
          <button className="btn btn-primary" onClick={onRefill}>
            CLAIM 500 COMP CREDITS
          </button>
        )}
        <div className="rebate-summary">
          rebate: {rebate.blockPlays}/20 plays · lifetime refunded {fmt(rebate.lifetimeRefunded)} cr ·
          blocks completed {rebate.blocksCompleted}
        </div>
        <div className="hotkey-hint">
          <b>B</b>lackjack · <b>V</b>ideo poker
          {canTournament && (
            <>
              {' · '}
              <b>T</b>ournament
            </>
          )}{' '}
          · press <b>?</b> for all hotkeys
        </div>
      </div>
    </div>
  );
}