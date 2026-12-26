// Errors of failed tests on their way from a worker process to the reporters. `node --test` does the same for its own
// child processes: message, stack, cause and own properties (code, failureType, actual, expected, operator, …) arrive
// as they were, so a reporter prints the same text whichever process ran the test.
import { serialize } from 'node:v8';
import { inspect } from 'node:util';

const SKIPPED = new Set(['name', 'message', 'stack', 'cause', 'errors']);
/** A value as it is when it can be sent, otherwise as text (functions, DOM nodes, proxies, getters that throw). */
function sendable(value) {
  if (value === null || typeof value !== 'object') return typeof value === 'function' || typeof value === 'symbol' ? inspect(value) : value;
  try { if (serialize(value).length < 1e6) return value; } catch { /* not cloneable */ }
  try { return inspect(value, { depth: 4 }); } catch { return '<not printable>'; }
}
const isError = value => value !== null && typeof value === 'object' && typeof value.message === 'string' && 'stack' in value;

export function packError(error, depth = 0) {
  if (!isError(error)) return { plain: sendable(error) };
  const own = {};
  for (const key of Object.keys(error)) if (!SKIPPED.has(key)) { try { own[key] = isError(error[key]) && depth < 8 ? { packed: packError(error[key], depth + 1) } : { value: sendable(error[key]) }; } catch { /* unreadable */ } }
  return {
    name: String(error.name), message: String(error.message), stack: typeof error.stack === 'string' ? error.stack : undefined, own,
    ...('cause' in error && depth < 8 ? { cause: packError(error.cause, depth + 1) } : {}),
    ...(Array.isArray(error.errors) && depth < 8 ? { errors: error.errors.slice(0, 50).map(inner => packError(inner, depth + 1)) } : {}),
  };
}

const CLASSES = { TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError };
export function unpackError(packed) {
  if ('plain' in packed) return packed.plain;
  const hidden = value => ({ configurable: true, writable: true, enumerable: false, value });
  const error = new (CLASSES[packed.name] ?? Error)(packed.message);
  Object.defineProperty(error, 'stack', hidden(packed.stack));
  if (error.name !== packed.name) Object.defineProperty(error, 'name', hidden(packed.name));
  if (packed.cause) Object.defineProperty(error, 'cause', hidden(unpackError(packed.cause)));
  if (packed.errors) Object.defineProperty(error, 'errors', hidden(packed.errors.map(unpackError)));
  for (const [key, entry] of Object.entries(packed.own)) error[key] = entry.packed ? unpackError(entry.packed) : entry.value;
  return error;
}
