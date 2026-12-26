/** Download statuses as tabs, colours and labels: one case-insensitive key per status (upstream 05e8b337). */

/** The selected tab when no status is picked. */
export const ALL_TAB = 'all';

/** Tab order of the known statuses; any other status follows them. */
const STATUS_ORDER: readonly string[] = ['downloading', 'queued', 'paused', 'importing', 'completed', 'warning', 'failed', 'unknown'];

/**
 * Canonical key of a download status, shared by tab counts, the selected tab and filtering. The arrs send camelCase
 * values and the server sends "Unknown" for a missing one, so a missing status and "unknown" are one tab.
 */
export function statusKey(status: string | null | undefined): string {
  const key = String(status || 'unknown').toLowerCase();
  // "all" is the All control's own id: an arr status spelled that way keeps a tab of its own.
  return key === ALL_TAB ? 'status-all' : key;
}

const own = (values: Readonly<Record<string, string>>, key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined;

/** The entry of a colour map that colours a status: its key, or "unknown" for a status (or an inherited name) not in it. */
function colorKey(colors: Readonly<Record<string, string>>, status: string | null | undefined): string {
  const key = statusKey(status);
  return own(colors, key) === undefined ? 'unknown' : key;
}

/**
 * CSS colour of a status; one without a colour of its own gets the "unknown" colour. The cards put it in a style
 * attribute, so the map must be the plugin's own (getStatusColors): the status only picks an entry and never reaches
 * the answer. The escape and CSS guards cannot prove an indexed lookup; the upper-case name marks a plugin-owned table.
 */
export function statusColor(STATUS_COLORS: Readonly<Record<string, string>>, status: string | null | undefined): string {
  return STATUS_COLORS[colorKey(STATUS_COLORS, status)] ?? '';
}

/** Label of a status, looked up as sent and then by lower case; one without a label is shown as sent. */
export function statusLabel(labels: Readonly<Record<string, string>>, status: string | null | undefined): string {
  const sent = String(status || 'unknown');
  return own(labels, sent) ?? own(labels, sent.toLowerCase()) ?? sent;
}

/** Sort order of two status keys in the tab row. */
export function compareStatus(a: string, b: string): number {
  const rank = (key: string): number => { const at = STATUS_ORDER.indexOf(key); return at === -1 ? STATUS_ORDER.length : at; };
  return rank(a) - rank(b);
}
