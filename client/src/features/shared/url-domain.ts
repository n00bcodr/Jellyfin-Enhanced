/**
 * Where to get a Seerr user's picture: Seerr's own path through the plugin (kept relative: hydrateAvatarImages downloads
 * only this form with the session). Null for one on another host, which would learn who looks at the page, and for any
 * other path the plugin refuses: the rule is SeerrAvatarPath's (Shared/Seerr/SeerrAvatarPath.cs).
 */
export function avatarSource(avatar: string | null | undefined): string | null {
 const path = avatar?.split(/[?#]/, 1)[0] ?? '';
 if (!avatar || !/^\/(?:avatar|avatarproxy|api\/v1\/avatar)\//i.test(path)) return null;
 try {
  const decoded = decodeURIComponent(path);
  // An encoded slash would move the borders between the path's parts.
  if (/\.\.|:\/\/|[\\@%\p{Cc}]/u.test(decoded) || decoded.split('/').length !== path.split('/').length) return null;
 } catch { return null; }
 return `/JellyfinEnhanced/proxy/avatar?path=${encodeURIComponent(avatar)}`;
}
/** Native external-link integration accepts navigable URLs, never executable schemes. */
export function safeExternalUrl(value: string, base: string): string {
 try {
  const url = new URL(value, base);
  return ['http:', 'https:', 'mailto:', 'tel:', 'ftp:', 'blob:'].includes(url.protocol) ? value : '#';
 } catch { return '#'; }
}
