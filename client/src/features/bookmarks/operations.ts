import type { BookmarkOperation } from '../../contracts/generated';
import type { Bookmark, BookmarkMap } from './types';

/** What the server's Offset does: counted from the stored position, never before the start. */
function moved(record: Bookmark, offset: number): Bookmark {
 return { ...record, timestamp: Math.max(0, Number(record.timestamp) + offset) };
}
function fieldsOf(op: BookmarkOperation): Record<string, unknown> {
 return typeof op.Fields === 'object' && op.Fields !== null && !Array.isArray(op.Fields) ? op.Fields : {};
}
/**
 * The records after the server applied these operations to them. Follows BookmarkDocumentService.Apply: change the two
 * together. The server takes an operation only when the record it needs is there; here it is left out.
 */
export function applyBookmarkOperations(stored: BookmarkMap, operations: readonly BookmarkOperation[]): BookmarkMap {
 let records: BookmarkMap = { ...stored };
 const now = new Date().toISOString();
 for (const op of operations) {
  if (op.Kind === 'delete-all') { records = {}; continue; }
  if (!op.Id) continue;
  if (op.Kind === 'create') { records[op.Id] = { itemId: '', timestamp: 0, ...fieldsOf(op), updatedAt: now }; continue; }
  const copies = op.Kind === 'copy' || op.Kind === 'replace', sourceId = copies ? op.SourceId : op.Id;
  const source = sourceId ? records[sourceId] : undefined;
  if (!sourceId || !source) continue;
  if (op.Kind === 'delete' || op.Kind === 'replace') delete records[sourceId];
  if (copies) records[op.Id] = { ...moved(source, op.Offset ?? 0), createdAt: source.createdAt || now, syncedFrom: source.itemId, ...fieldsOf(op), updatedAt: now };
  else if (op.Kind === 'edit') records[op.Id] = { ...source, ...fieldsOf(op), updatedAt: now };
  else if (op.Kind === 'offset') records[op.Id] = { ...moved(source, op.Offset ?? 0), syncedFrom: '', updatedAt: now };
  // Filled in by another device meanwhile: that one stands.
  else if (op.Kind === 'backfill' && source.episodeNumber == null) records[op.Id] = { ...source, ...fieldsOf(op) };
 }
 return records;
}
