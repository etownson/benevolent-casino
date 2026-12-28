/**
 * The brass paytable plaque — real machines advertise their odds. Click the
 * machine's plaque button to flip it over and read the rules. This is the
 * discoverability surface for the (generous) paytable: the house edge here is
 * public knowledge, written right on the glass.
 */
export interface PlaqueRow {
  label: string;
  value: string;
  highlight?: boolean;
}

export default function PaytablePlaque({
  title,
  rows,
  notes,
  onClose,
}: {
  title: string;
  rows: PlaqueRow[];
  notes: string[];
  onClose: () => void;
}) {
  return (
    <div className="plaque-overlay" onClick={onClose}>
      <div className="plaque" onClick={(e) => e.stopPropagation()}>
        <div className="plaque-title">{title}</div>
        <table className="plaque-table">
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className={r.highlight ? 'plaque-hot' : undefined}>
                <td>{r.label}</td>
                <td>{r.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="plaque-notes">
          {notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </div>
        <button className="plaque-close" onClick={onClose}>
          CLOSE
        </button>
      </div>
    </div>
  );
}