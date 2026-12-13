// OsPie — "Servers by OS" donut card (extracted from FleetPanels for the
// Round-3 split; now sits next to Quick Actions, 50/50 in the recent-runs
// row). Data from GET /.
//
// Item 1 (Round 3): counts come from the REAL per-server OS field —
// availableServersDetailed[{name, site, platform, allowedCommands}] (C1).
// Normalization (case-insensitive: win|windows → Windows, linux|bash →
// Linux, missing/anything else → Other) lives in the shared schema mirror
// (normalisePlatform) since Round-3; only when availableServersDetailed is
// absent (pre-C1 backend) does it fall back to the legacy flat
// availableServers + hostname regex.
//
// react-apexcharts v2 gotcha: the wrapper deep-merges { chart: { type, height,
// width }, series } ON TOP of the `options` prop, and its top-level `type`
// prop defaults to 'line'. So `options.chart.type` is silently clobbered — a
// donut/pie configured only inside options renders as a line chart, and
// ApexCharts v8 rejects the flat number series that shape needs → blank SVG.
// Fix: ALWAYS pass `type` as a top-level prop (also done in ChartHost) and
// key the chart by the data shape so type/series changes remount cleanly.
import { useEffect, useState } from 'react';
import ReactApexChart from 'react-apexcharts';
import { discover } from '../lib/api';
import { apexOptions } from '../lib/theme';
import { normalisePlatform } from '../lib/schema';

// STYLE.md §4 gray donut palette (a third shade covers a rare "Other" OS).
const OS_COLORS = ['#495057', '#ced4da', '#adb5bd'];

// Legacy fallback only: guess from the hostname (pre-C1 backends).
const osOf = name => (/win/i.test(name) ? 'Windows' : /lin/i.test(name) ? 'Linux' : 'Other');

export default function OsPie() {
  const [state, setState] = useState({ loading: true, error: null, data: null });

  useEffect(() => {
    let alive = true;
    const load = () => {
      discover()
        .then(d => alive && setState({ loading: false, error: null, data: d }))
        .catch(e => alive && setState(prev => ({ loading: false, error: String(e?.message || e), data: prev.data })));
    };
    load();
    window.addEventListener('dashboard:refresh', load);
    return () => {
      alive = false;
      window.removeEventListener('dashboard:refresh', load);
    };
  }, []);

  const { loading, error, data } = state;
  if (loading && !data) return <div className="dash-card h-100"><div className="text-secondary small p-3">Loading fleet data…</div></div>;
  if (error && !data) return <div className="alert alert-danger m-0" role="alert">Fleet data unavailable: {error}</div>;

  const detailed = Array.isArray(data.availableServersDetailed) && data.availableServersDetailed.length ? data.availableServersDetailed : null;
  const fromField = Boolean(detailed);
  const os = { Windows: 0, Linux: 0, Other: 0 };
  if (fromField) {
    detailed.forEach(s => { os[normalisePlatform(s.platform)] += 1; });
  } else {
    (data.availableServers || []).forEach(n => { os[osOf(n)] += 1; });
  }
  const total = Object.values(os).reduce((a, b) => a + b, 0);
  const osTotal = Math.max(1, total);
  const osEntries = Object.entries(os).filter(([, n]) => n > 0);

  return (
    <div className="dash-card h-100">
      <div className="dash-card-head">
        <span className="dash-card-title">Servers by OS</span>
        <span className="dash-card-meta">
          {total} servers · {fromField ? 'from server OS field' : 'detected from server naming'}
          {error ? ' · refresh failed, showing last known' : ''}
        </span>
      </div>
      <div className="px-3 pb-3 w-100">
        {osEntries.length ? (
          <>
            <ReactApexChart
              height={170}
              key={`os-pie:${osTotal}:${fromField}`}
              type="pie"
              options={{
                ...apexOptions({ type: 'pie', height: 170, colors: OS_COLORS }),
                stroke: { width: 0 },
                legend: { show: false },
                labels: osEntries.map(([name]) => name),
                // Filled pie (donut hole closed): slice labels "name + %".
                dataLabels: {
                  enabled: true,
                  fontSize: '11px',
                  color: '#ffffff',
                  formatter: (val, opts) =>
                    `${(opts.w.config.labels || [])[opts.seriesIndex] || ''} ${Math.round(val)}%`
                },
                plotOptions: { pie: { donut: { size: '100%' } } }
              }}
              series={osEntries.map(([name]) => os[name])}
              width="100%"
            />
            <div className="d-flex gap-3 justify-content-center flex-wrap mt-1" style={{ fontSize: 11 }}>
              {osEntries.map(([name, n], i) => (
                <span key={name} className="d-inline-flex align-items-center gap-1" style={{ color: '#495057' }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: OS_COLORS[i] }} aria-hidden="true" />
                  {name} {n} · {Math.round((n / osTotal) * 100)}%
                </span>
              ))}
            </div>
          </>
        ) : (
          <div className="text-secondary small">No servers reported by discovery.</div>
        )}
      </div>
    </div>
  );
}
