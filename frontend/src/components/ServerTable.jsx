// DEPRECATED — replaced by GenericResultsTable.jsx (schema-driven, works for
// every command, not just get_server_stats). Kept only as a thin wrapper so
// existing imports (RunConsole) keep working: it delegates to
// GenericResultsTable in Mode ALL (pinnedCommand=null). New call sites should
// import GenericResultsTable directly and pass `commandCharts` so the
// expanded per-row metric view gets type-aware formatting.
//
// Row shape: { command, platform, host, serverId?, site, status, error,
//   metrics (coerced or raw — both are tolerated), updatedAt? }.
import GenericResultsTable from './GenericResultsTable.jsx';

export default function ServerTable({ rows = [], commandCharts = {}, showUpdated = true, emptyText }) {
  return (
    <GenericResultsTable
      rows={rows}
      commandCharts={commandCharts}
      pinnedCommand={null}
      showUpdated={showUpdated}
      emptyText={emptyText}
    />
  );
}
