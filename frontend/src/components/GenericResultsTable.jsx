// GenericResultsTable — schema-driven results table (wireframe 02 successor
// to the hardcoded ServerTable columns). Read-only: rows arrive via props;
// no fetches inside. The caller MAY pre-filter rows by command, and this
// component filters too (R4 item 8, belt-and-braces): in PINNED mode only
// rows whose `command` matches the pin are rendered — a caller that already
// filtered passes the same set through unchanged (idempotent).
//
// Row shape: { command, platform, host, serverId?, site, status: bool,
//              error: string|null, metrics: object, updatedAt? }
//
// Two modes, chosen by `pinnedCommand` (frozen contract — concurrent agents
// import this exact signature):
//   ALL    (pinnedCommand null/empty): Command | Server | Site | OS | Status
//          | [Updated] | expand-toggle. No command-specific metric columns;
//          the chevron expands a full-width row with a two-column key/value
//          mini-table of EVERY field of that row's command — including
//          R4-a `hidden` fields, which carry a muted `hidden` badge (data
//          stays discoverable) — each value rendered through the type-aware
//          formatters (metrics.js) with a small type badge.
//   PINNED (pinnedCommand set): Server | Site | OS | Status | <one column per
//          VISIBLE (non-hidden) declared field of that command, in declaration
//          order> | [Updated] | expand-toggle. R4-a: `hidden: true` fields are
//          excluded from the pinned column set; when every declared field is
//          hidden the existing single defensive "Values" column applies.
//          Rows whose command differs render defensively:
//          their metric cells collapse to a single "Values" cell whose
//          expansion shows that row's own command fields.
//
// Cell rendering is defensive against missing/odd metrics: every value is
// coerced against its declared type (coerceValue — idempotent when the
// caller already coerced) and formatted via formatFieldValue. Categorical
// values within the declared enum render as chips; out-of-enum values get a
// subtle warning outline. Unknown types render raw with a neutral badge.
import { Fragment, useState } from 'react';
import { coerceValue, fieldType, fieldEnum, fieldHidden, fieldsFor, enumsFor } from '../lib/schema';
import { formatFieldValue, isNumericChartType, filterRowsByCommand } from '../lib/metrics';

const toTime = t => (t ? new Date(t).toLocaleTimeString('en-GB', { hour12: false }) : '');

const WARN_OUTLINE = { outline: '1px dashed #997404', outlineOffset: 2, borderRadius: 4 };

/** Small type chip: declared type → colored badge; unknown → neutral 'raw'. */
function TypeBadge({ f }) {
  return (
    <span className={`badge rounded-pill align-baseline ${f.typeClass}`} title={`declared type: ${f.typeLabel}`}>
      {f.typeLabel}
    </span>
  );
}

/** Value cell: plain text, yes/no style badges, or categorical chip. */
function ValueCell({ f, className = '' }) {
  if (f.badge === 'chip') {
    return <span className={`chip ${className}`} style={f.warn ? WARN_OUTLINE : undefined} title={f.warn ? 'value outside the declared enum' : undefined}>{f.text}</span>;
  }
  if (f.badge) {
    const tone = f.tone === 'fail' ? 'text-danger' : f.tone === 'warn' ? 'text-warning' : '';
    return <span className={`badge rounded-pill ${f.badge} ${className}`} style={f.warn ? WARN_OUTLINE : undefined} title={f.warn ? 'value outside the declared enum' : undefined}>{f.text}</span>;
  }
  return <span className={className} style={f.warn ? WARN_OUTLINE : undefined}>{f.text}</span>;
}

/** Every field of `command`'s schema (or the row's own command) →
 *  { name, f, hidden } — `hidden` (R4-a) is true for `hidden: true` fields,
 *  which ALL-mode breakdowns still display, with a muted badge. */
function metricEntries(row, commandCharts, command) {
  const fields = fieldsFor(commandCharts, command);
  const enums = enumsFor(commandCharts, command);
  const metrics = (row && row.metrics && typeof row.metrics === 'object') ? row.metrics : {};
  return Object.entries(metrics).map(([name, raw]) => {
    const type = fieldType(fields, name);
    return { name, hidden: fieldHidden(fields, name), f: formatFieldValue(coerceValue(raw, type), type, fieldEnum(fields, name, enums)) };
  });
}

/** Muted badge marking an R4-a `hidden` field in the ALL-mode breakdown
 *  (hidden fields are view-excluded: no pinned column, no chart picker —
 *  but their values stay discoverable here). */
function HiddenBadge() {
  return (
    <span
      className="badge rounded-pill align-baseline"
      style={{ background: '#e9ecef', color: '#adb5bd' }}
      title="Hidden field — excluded from pinned columns and the chart field picker"
    >
      hidden
    </span>
  );
}

/** Two-column key/value mini-table of a row's metrics (expansion payload). */
function MetricBreakdown({ row, commandCharts, command }) {
  const entries = metricEntries(row, commandCharts, command);
  return (
    <table className="table table-sm mb-0" aria-label={`Metrics breakdown for ${row.host || row.serverId || 'row'}`}>
      <caption className="grt-breakdown-caption text-secondary small pt-2 pb-1 text-start">
        Metrics — {command || row.command || '—'} ({entries.length} field{entries.length === 1 ? '' : 's'})
      </caption>
      <thead>
        <tr>
          <th scope="col">Field</th>
          <th scope="col">Value</th>
        </tr>
      </thead>
      <tbody>
        {entries.length === 0 ? (
          <tr><td colSpan={2} className="text-secondary small">No fields returned{(row && !row.status) ? ' (row failed)' : ''}.</td></tr>
        ) : entries.map(e => (
          <tr key={e.name} className={e.hidden ? 'grt-hidden-row' : ''} style={e.hidden ? { opacity: 0.65 } : undefined}>
            <th scope="row" className="text-nowrap grt-metric-key">
              {e.name} <TypeBadge f={e.f} />{e.hidden && <HiddenBadge />}
            </th>
            <td><ValueCell f={e.f} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function GenericResultsTable({
  rows = [],
  commandCharts = {},
  pinnedCommand = null,
  showUpdated = true,
  emptyText = 'No results yet — rows appear here as the stream delivers them.'
}) {
  const [open, setOpen] = useState({});
  const pinned = pinnedCommand ? String(pinnedCommand) : '';

  // R4 item 8 (belt-and-braces): PINNED mode renders only rows of the pinned
  // command, even if the caller passed the unfiltered set (idempotent when
  // the caller already filtered). ALL mode renders every row.
  const visibleRows = pinned ? filterRowsByCommand(rows, pinned) : rows;

  if (!visibleRows.length) {
    return <div className="p-3 text-secondary small">{emptyText}</div>;
  }

  const pinnedFields = pinned ? fieldsFor(commandCharts, pinned) : null;
  const pinnedEnums = pinned ? enumsFor(commandCharts, pinned) : null;
  // R4-a: hidden fields never become PINNED columns; a command whose declared
  // fields are ALL hidden falls through to the single "Values" column.
  const pinnedFieldNames = pinnedFields
    ? Object.keys(pinnedFields).filter(name => !fieldHidden(pinnedFields, name))
    : [];

  // Pinned columns, or a single defensive "Values" column when the pinned
  // command has no declared schema (or the row's command differs).
  const pinnedCols = pinnedFieldNames.length
    ? pinnedFieldNames
    : pinned ? ['Values'] : [];
  const colCount = (pinned ? 4 : 5) + pinnedCols.length + (showUpdated ? 1 : 0) + 1;

  const statusCell = r => (
    <td>
      {r.status
        ? <span className="badge badge-ok rounded-pill">OK</span>
        : <span className="badge badge-fail rounded-pill">FAIL</span>}
      {!r.status && r.error && (
        <div className="small text-truncate text-danger" title={r.error}>{r.error}</div>
      )}
    </td>
  );

  return (
    <div className="table-responsive">
      <table
        className="table table-hover align-middle server-table"
        aria-label={pinned ? `Run results for command ${pinned}, by server` : 'Run results by server'}
      >
        <caption className="visually-hidden">
          {pinned ? `Run results for command ${pinned}` : 'Run results, all commands'}
        </caption>
        <thead>
          <tr>
            {!pinned && <th scope="col">Command</th>}
            <th scope="col">Server</th>
            <th scope="col">Site</th>
            <th scope="col">OS</th>
            <th scope="col">Status</th>
            {pinnedCols.map(name => {
              const type = name === 'Values' ? '' : fieldType(pinnedFields, name);
              return (
                <th
                  key={name}
                  scope="col"
                  className={isNumericChartType(type) ? 'text-end' : ''}
                >
                  {name}
                </th>
              );
            })}
            {showUpdated && <th scope="col">Updated</th>}
            <th scope="col"><span className="visually-hidden">Expand metrics</span></th>
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((r, i) => {
            const name = r.serverId || r.host || '—';
            const key = `grt-r/${r.site || ''}/${name}/${r.command || ''}/${i}`;
            const isOpen = !!open[key];
            const matchesPinned = !pinned || r.command === pinned;
            // Which schema renders this row's cells: the pinned command's when
            // the row matches, otherwise the row's own command (defensive).
            const cellFields = matchesPinned
              ? (pinnedFields || fieldsFor(commandCharts, r.command))
              : fieldsFor(commandCharts, r.command);
            const cellEnums = matchesPinned
              ? (pinnedEnums || enumsFor(commandCharts, r.command))
              : enumsFor(commandCharts, r.command);

            let metricCells;
            if (pinned) {
              if (pinnedFieldNames.length && !matchesPinned) {
                // Edge case (callers filter): the row's command differs —
                // collapse all pinned field columns into one "Values" cell;
                // the row's own metrics show in the expansion.
                const n = metricEntries(r, commandCharts, r.command).length;
                metricCells = (
                  <td colSpan={pinnedFieldNames.length} className="text-secondary small">
                    Values — {n} field(s) for {r.command || 'unknown'}<span className="visually-hidden"> (see expanded row below)</span>
                  </td>
                );
              } else {
                metricCells = pinnedFieldNames.length
                  ? pinnedFieldNames.map(nm => {
                      const type = fieldType(cellFields, nm);
                      const f = formatFieldValue(coerceValue(r?.metrics?.[nm], type), type, fieldEnum(cellFields, nm, cellEnums));
                      return (
                        <td key={nm} className={isNumericChartType(type) ? 'text-end' : ''}>
                          <ValueCell f={f} />
                        </td>
                      );
                    })
                  : <td>{metricEntries(r, commandCharts, r.command).length} field(s)</td>;
              }
            } else {
              metricCells = null;
            }

            return (
              <Fragment key={key}>
                <tr>
                  {!pinned && <td className="font-monospace small">{r.command || '—'}</td>}
                  <td className="font-monospace">{name}</td>
                  <td>{r.site || '—'}</td>
                  <td className="text-capitalize">{r.platform || '—'}</td>
                  {statusCell(r)}
                  {metricCells}
                  {showUpdated && <td className="font-monospace text-secondary">{toTime(r.updatedAt) || '—'}</td>}
                  <td className="text-end">
                    <button
                      type="button"
                      className="btn btn-outline-secondary btn-sm"
                      style={{ padding: '0 6px' }}
                      aria-expanded={isOpen}
                      aria-controls={key}
                      onClick={() => setOpen(o => ({ ...o, [key]: !o[key] }))}
                    >
                      <span aria-hidden="true" className={isOpen ? 'rotate-90' : ''}>▸</span>
                      <span className="visually-hidden">
                        {isOpen ? 'Collapse' : 'Expand'} metrics for {name}
                      </span>
                    </button>
                  </td>
                </tr>
                {isOpen && (
                  <tr id={key} className="grt-expand-row">
                    <td colSpan={colCount} className="p-2 bg-light">
                      <MetricBreakdown row={r} commandCharts={commandCharts} command={r.command} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
