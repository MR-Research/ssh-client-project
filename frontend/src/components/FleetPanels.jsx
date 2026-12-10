// FleetPanels — "Servers by Site" progress list + "Servers by OS" pie
// (STYLE.md §4 donut segments #495057 / #ced4da). Data from GET /.
//
// react-apexcharts v2 gotcha: the wrapper deep-merges { chart: { type, height,
// width }, series } ON TOP of the `options` prop, and its top-level `type`
// prop defaults to 'line'. So `options.chart.type` is silently clobbered — a
// donut/pie configured only inside options renders as a line chart, and
// ApexCharts v8 rejects the flat number series that shape needs → blank SVG.
// Fix: ALWAYS pass `type` as a top-level prop (also done in ChartHost).
import { useEffect, useState } from 'react';
import ReactApexChart from 'react-apexcharts';
import { discover } from '../lib/api';
import { apexOptions } from '../lib/theme';

// STYLE.md §4 gray donut palette (a third shade covers a rare "Other" OS). 
const OS_COLORS = ['#495057', '#ced4da', '#adb5bd'];

const osOf = name => (/win/i.test(name) ? 'Windows' : /lin/i.test(name) ? 'Linux' : 'Other');

export default function FleetPanels() {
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
  if (loading && !data) return <div className="text-secondary small p-3">Loading fleet data…</div>;
  if (error && !data) return <div className="alert alert-danger m-0" role="alert">Fleet data unavailable: {error}</div>;

  const sites = (data.siteIdentifiers || []).map(s => ({
    name: s.name, id: s.id, count: (s.servers || []).length
  }));
  const total = sites.reduce((a, s) => a + s.count, 0);
  const max = Math.max(1, ...sites.map(s => s.count));
  const os = { Windows: 0, Linux: 0, Other: 0 };
  (data.availableServers || []).forEach(n => { os[osOf(n)] += 1; });
  const osTotal = Math.max(1, Object.values(os).reduce((a, b) => a + b, 0));
  const osEntries = Object.entries(os).filter(([, n]) => n > 0);

  return (
    <div className="d-flex flex-column gap-3 h-100">
      <div className="dash-card">
        <div className="dash-card-head">
          <span className="dash-card-title">Servers by Site</span>
          <span className="dash-card-meta">{total} servers{error ? ' · refresh failed, showing last known' : ''}</span>
        </div>
        <div className="px-3 pb-3">
          {sites.map(s => (
            <div key={s.id} className="mb-2">
              <div className="d-flex align-items-baseline" style={{ fontSize: 12 }}>
                <span className="flex-grow-1 text-truncate" style={{ color: '#495057' }}>{s.name}</span>
                <span className="fw-bold" style={{ color: '#343a40' }}>{s.count}</span>
              </div>
              <div className="prog-track" role="progressbar" aria-valuenow={s.count} aria-valuemin={0} aria-valuemax={max} aria-label={`${s.name}: ${s.count} servers`}>
                <div className="prog-fill" style={{ width: `${(s.count / max) * 100}%` }} />
              </div>
            </div>
          ))}
          <div className="d-flex align-items-baseline border-top pt-2 mt-2" style={{ borderColor: '#dee2e6', fontSize: 12 }}>
            <span className="flex-grow-1 fw-bold" style={{ color: '#343a40' }}>Total</span>
            <span className="fw-bold" style={{ color: '#343a40' }}>{total}</span>
          </div>
        </div>
      </div>

      <div className="dash-card flex-grow-1">
        <div className="dash-card-head">
          <span className="dash-card-title">Servers by OS</span>
          <span className="dash-card-meta">{total} servers · detected from server naming</span>
        </div>
        <div className="px-3 pb-3 w-100">
          {osEntries.length ? (
            <>
              <ReactApexChart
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
              <div className="d-flex gap-3 justify-content-center flex-wrap mt-1" style={{ fontSize: 11 }}>                {osEntries.map(([name, n], i) => (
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
    </div>
  );
}
