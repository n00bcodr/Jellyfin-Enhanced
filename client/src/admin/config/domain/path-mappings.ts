/**
 * A Sonarr/Radarr instance's Path Mappings (`PathMappings`, read by download progress and import pickup): one
 * "jellyfin_path|arr_path" per line, both sides absolute (/data/tv, D:\Media, \\server\share, \media\tv), with no control
 * character inside and no "." or ".." folder. These are the rules of the server's ArrPathMapping.Parse and
 * BridgePaths.IsAbsoluteSafe, applied to the line as it is saved.
 */

/** What .NET's Trim() strips around each side (char.IsWhiteSpace): JavaScript's \s without U+FEFF, plus U+0085. */
const SERVER_TRIM = /^(?:[^\S\uFEFF]|\u0085)+|(?:[^\S\uFEFF]|\u0085)+$/g;
/** C0 and C1 control characters and DEL. */
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F-\u009F]/;
/** After every "\" became "/", as on the server: "/…" (Unix, UNC or root-relative), or a drive letter, ":" and "/". */
const ABSOLUTE = /^(?:\/|[A-Za-z]:\/)/;

const withSlashes = (side: string): string => side.replace(/\\/g, '/');
const hasSegment = (side: string, segment: string): boolean => withSlashes(side).split('/').includes(segment);

/** Why the server would ignore this line, or null when it keeps it. */
function lineProblem(line: string): string | null {
    const parts = line.split('|');
    if (parts.length !== 2) return 'put exactly one | between the Jellyfin path and the Sonarr/Radarr path.';
    const sides = parts.map(part => part.replace(SERVER_TRIM, ''));
    if (sides.some(side => !side)) return 'both paths are needed, jellyfin_path|arr_path.';
    if (sides.some(side => !ABSOLUTE.test(withSlashes(side)))) return 'both paths must be absolute, such as /data/tv or D:\\Media.';
    if (sides.some(side => CONTROL_CHARACTER.test(side))) return 'a path may not contain control characters such as a tab.';
    if (sides.some(side => hasSegment(side, '..'))) return 'a path may not contain "..".';
    if (sides.some(side => hasSegment(side, '.'))) return 'a path may not contain "." as a folder name.';
    return null;
}

/** One message per line the server would ignore; a blank line is fine. */
export function pathMappingProblems(text: string): string[] {
    return text.split(/\r?\n/).flatMap((raw, index) => {
        const line = raw.trim();
        const problem = line && lineProblem(line);
        return problem ? [`Line ${index + 1} (${line}): ${problem}`] : [];
    });
}

/** The mappings as saved: each line trimmed, blank lines dropped. */
export function normalizePathMappings(text: string): string {
    return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n');
}
