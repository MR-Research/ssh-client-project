// ServerTable — the results table shared by the Run Console (live) and the
// Run Detail panel. Columns per wireframe 02: SERVER / SITE / OS / STATUS /
// CPU % / RAM % / UPTIME / UPDATED. Failed rows show a red FAIL badge plus the
// SSH error; unauthorized/failed leaves come through as _ssh_status=false.
// Rows are display rows: { command, platform, host, serverId?, site, status,
//   error, metrics (coerced), updatedAt? }.
import { rowCpu, rowRamUsedPct, rowUptimeMinutes, formatUptime } from '../lib/metrics';

const toTime = t => (t ? new Date(t).toLocaleTimeString('en-GB', { hour12: false }) : '');

export default function ServerTable({ rows = [], showUpdated = true }) {
  if (!rows.length) {
    return (
      <div className="p-3 text-secondary small">
        No results yet — rows appear here as the stream delivers them.
      </div>
    );
  }
  return (
    <div className="table-responsive">
      <table className="table table-hover align-middle server-table" aria-label="Run results by server">
        <thead>
          <tr>
            <th scope="col">Server</th>
            <th scope="col">Site</th>
            <th scope="col">OS</th>
            <th scope="col">Status</th>
            <th scope="col">CPU %</th>
            <th scope="col">RAM %</th>
            <th scope="col">Uptime</th>
            {showUpdated && <th scope="col">Updated</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const cpu = rowCpu(r);
            const ram = rowRamUsedPct(r);
            const up = rowUptimeMinutes(r);
            const name = r.serverId || r.host || '—';
            return (
              <tr key={`${r.site || ''}/${name}/${i}`}>
                <td className="font-monospace">{name}</td>
                <td>{r.site || '—'}</td>
                <td className="text-capitalize">{r.platform || '—'}</td>
                <td>
                  {r.status
                    ? <span className="badge badge-ok rounded-pill">OK</span>
                    : <span className="badge badge-fail rounded-pill">FAIL</span>}
                  {!r.status && r.error && (
                    <div className="small text-truncate text-danger" title={r.error}>{r.error}</div>
                  )}
                </td>
                <td>{cpu != null ? cpu.toFixed(1) : '—'}</td>
                <td>{ram != null ? ram.toFixed(1) : '—'}</td>
                <td>{formatUptime(up)}</td>
                {showUpdated && <td className="font-monospace text-secondary">{toTime(r.updatedAt)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
