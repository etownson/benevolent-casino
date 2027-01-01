/**
 * The hotkey legend — press ? (or click the ⌨ button) anywhere to flip it
 * open. Real cabinets don't need one (the buttons ARE the labels), but this
 * browser casino runs on keystrokes too. Modal: while it is open, App
 * swallows every keydown except ? and Escape.
 */

function Group({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <div className="hotkey-group">
      <div className="hotkey-group-title">{title}</div>
      {rows.map(([keys, desc]) => (
        <div className="hotkey-row" key={keys + desc}>
          <span className="hotkey-keys">
            {keys.split(' / ').map((k, i) => (
              <kbd key={k}>
                {i > 0 && <span className="hotkey-or"> / </span>}
                {k}
              </kbd>
            ))}
          </span>
          <span className="hotkey-desc">{desc}</span>
        </div>
      ))}
    </div>
  );
}

export default function HotkeyLegend({ onClose }: { onClose: () => void }) {
  return (
    <div className="plaque-overlay" onClick={onClose}>
      <div className="plaque hotkey-plaque" onClick={(e) => e.stopPropagation()}>
        <div className="plaque-title">HOTKEYS</div>
        <div className="hotkey-groups">
          <Group
            title="THE FLOOR"
            rows={[
              ['B', 'Sit down at Blackjack'],
              ['V', 'Sit down at Video Poker'],
              ['A', 'Launch Benevolence AI™ Auto-Play'],
              ['T', 'Two-player Tournament'],
              ['L', 'Open Self-Worth Leaderboard'],
            ]}
          />
          <Group
            title="BLACKJACK"
            rows={[
              ['Space / Enter', 'Deal · next hand'],
              ['H', 'Hit'],
              ['S', 'Stand'],
              ['D', 'Double'],
              ['P', 'Split'],
              ['R', 'Surrender'],
              ['Y / N', 'Insurance — yes / no'],
              ['1 – 5', 'Pick a chip (1 · 5 · 10 · 25 · 50)'],
              ['A', 'Toggle Benevolence AI™ Auto-Play'],
            ]}
          />
          <Group
            title="VIDEO POKER"
            rows={[
              ['Space / Enter', 'Deal · draw'],
              ['1 – 5', 'Set coins (betting) · toggle hold (draw)'],
              ['M', 'Max coins (5 coins for 800× royal!)'],
              ['A', 'Toggle Benevolence AI™ Auto-Play'],
            ]}
          />
          <Group
            title="TOURNAMENT"
            rows={[
              ['H / S / D / P', 'Hit · Stand · Double · Split'],
              ['1 – 5', 'Toggle hold on a card (Jacks or Better)'],
              ['Space / Enter', 'Confirm holds · READY for next hand'],
            ]}
          />
          <Group
            title="ANYWHERE"
            rows={[
              ['Esc', 'Back to the floor · close overlays'],
              ['?', 'This legend'],
            ]}
          />
        </div>
        <button className="plaque-close" onClick={onClose}>
          CLOSE
        </button>
      </div>
    </div>
  );
}