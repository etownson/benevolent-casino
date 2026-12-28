/**
 * Benevolent Casino Corp — app shell.
 * Owns the bankroll, the universal rebate meter, settings and persistence.
 * Every credit is fictional; every rule is verified by simulation.
 */
import { useEffect, useRef, useState } from 'react';
import { makeRebateState, deserializeRebate, recordPlay, PlayRecorded, RebateState } from './core/rebate';
import { DEFAULT_SETTINGS, Settings, START_BANKROLL, fmt, loadPersisted, savePersisted } from './ui/persist';
import { setMuted, sfx } from './ui/sfx';
import Floor from './ui/Floor';
import BlackjackTable from './ui/BlackjackTable';
import VideoPoker from './ui/VideoPoker';
import Tournament from './ui/Tournament';
import RebateMeter from './ui/RebateMeter';
import HotkeyLegend from './ui/HotkeyLegend';

type Screen = 'floor' | 'blackjack' | 'videopoker' | 'tournament';

export default function App() {
  const initial = useRef(loadPersisted());
  const [screen, setScreen] = useState<Screen>('floor');
  const [bankroll, setBankroll] = useState(initial.current.bankroll);
  const [settings, setSettings] = useState<Settings>(initial.current.settings);
  const [showSettings, setShowSettings] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const rebateRef = useRef<RebateState>(deserializeRebate(initial.current.rebate));
  const [rebateTick, setRebateTick] = useState(0);

  // Deep link (?t=CODE): land straight in the tournament as a guest, then
  // strip the param so a later visit to the Floor doesn't re-join.
  const [inviteRoom, setInviteRoom] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('t');
    if (!t) return;
    const code = t.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 5);
    params.delete('t');
    const qs = params.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash,
    );
    if (code.length === 5) {
      setInviteRoom(code);
      setScreen('tournament');
    }
  }, []);

  // mute flag follows the sound setting
  useEffect(() => {
    setMuted(!settings.sound);
  }, [settings.sound]);

  // persist on every change
  useEffect(() => {
    savePersisted({
      bankroll,
      rebate: JSON.stringify(rebateRef.current),
      settings,
    });
  }, [bankroll, settings, screen, rebateTick]);

  function adjust(delta: number) {
    setBankroll((b) => Math.max(0, Math.round((b + delta) * 10) / 10));
  }

  function record(net: number): PlayRecorded {
    const rec = recordPlay(rebateRef.current, net);
    setRebateTick((t) => t + 1);
    return rec;
  }

  function updateSettings(patch: Partial<Settings>) {
    setSettings((s) => {
      const next = { ...s, ...patch };
      if (patch.sound !== undefined) setMuted(!next.sound);
      return next;
    });
    sfx.click();
  }

  // The hotkey legend runs on a capture-phase window listener so it wins over
  // the per-machine hooks: ? toggles it anywhere; while it is open every other
  // keydown is swallowed (Esc closes it).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      ) {
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        e.stopPropagation();
        sfx.click();
        setShowLegend((v) => !v);
        return;
      }
      if (showLegend) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          sfx.click();
          setShowLegend(false);
        }
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [showLegend]);

  const machineProps = {
    bankroll,
    adjust,
    recordPlay: record,
    rebate: rebateRef.current,
    settings,
    onExit: () => {
      sfx.click();
      setScreen('floor');
    },
  };

  return (
    <div className="app">
      <header className="app-bar">
        {screen !== 'floor' && screen !== 'tournament' && (
          <>
            <RebateMeter rebate={rebateRef.current} />
            <div className="app-bankroll">{fmt(bankroll)} CR</div>
          </>
        )}
        {screen === 'floor' && <div className="machine-name">THE FLOOR</div>}
        <button
          className="btn btn-ghost"
          title="Hotkeys (?)"
          onClick={() => {
            sfx.click();
            setShowLegend(true);
          }}
        >
          ⌨
        </button>
        <button
          className="btn btn-ghost"
          style={{ marginLeft: 'auto' }}
          onClick={() => setShowSettings((v) => !v)}
        >
          ⚙
        </button>
        {showSettings && (
          <div className="settings-pop">
              <label>
                <input
                  type="checkbox"
                  checked={settings.sound}
                  onChange={(e) => updateSettings({ sound: e.target.checked })}
                />
                sound
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={settings.turbo}
                  onChange={(e) => updateSettings({ turbo: e.target.checked })}
                />
                turbo pacing
              </label>
              <label title="Easter egg">
                <input
                  type="checkbox"
                  checked={settings.advisor}
                  onChange={(e) => updateSettings({ advisor: e.target.checked })}
                />
                strategy advisor ★
              </label>
              <label title="Easter egg">
                <input
                  type="checkbox"
                  checked={settings.countMirror}
                  onChange={(e) => updateSettings({ countMirror: e.target.checked })}
                />
                Hi-Lo count mirror
              </label>
              <button
                className="btn btn-ghost btn-small"
                onClick={() => {
                  const fresh = makeRebateState();
                  rebateRef.current = fresh;
                  setRebateTick((t) => t + 1);
                  sfx.click();
                }}
              >
                reset rebate meter
              </button>
              <button
                className="btn btn-ghost btn-small"
                onClick={() => {
                  setBankroll(START_BANKROLL);
                  sfx.win();
                }}
              >
                refill to {START_BANKROLL}
              </button>
            </div>
        )}
      </header>

      {screen === 'floor' && (
        <Floor
          bankroll={bankroll}
          rebate={rebateRef.current}
          onEnterBlackjack={() => {
            sfx.chip();
            setScreen('blackjack');
          }}
          onEnterVideoPoker={() => {
            sfx.chip();
            setScreen('videopoker');
          }}
          onEnterTournament={() => {
            sfx.chip();
            setScreen('tournament');
          }}
          onRefill={() => {
            sfx.win();
            setBankroll((b) => b + 500);
          }}
        />
      )}
      {screen === 'blackjack' && <BlackjackTable {...machineProps} />}
      {screen === 'videopoker' && <VideoPoker {...machineProps} />}
      {screen === 'tournament' && (
        <Tournament
          initialRoom={inviteRoom ?? undefined}
          onExit={() => {
            sfx.click();
            setScreen('floor');
          }}
        />
      )}

      {showLegend && <HotkeyLegend onClose={() => setShowLegend(false)} />}

      <footer className="app-footer">
        fictional credits · no real wagering · edge verified by exact combinatorics and
        1,000,000-hand simulations (see sim/verify.ts)
      </footer>
    </div>
  );
}