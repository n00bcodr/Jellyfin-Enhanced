import type { Item, Group } from "./types";
import { statusKey } from './status';

/**
 * Compact episode list for a season-pack card: contiguous runs become ranges and gaps stay visible ("E01-E03, E05").
 * @param numbers Episode numbers in any order; repeats and non-numbers are dropped.
 */
export function formatEpisodeRanges(numbers: readonly (number|undefined)[]): string {
  const sorted = distinctEpisodes(numbers);
  const label = (episode: number) => `E${String(episode).padStart(2, "0")}`;
  const parts: string[] = [];
  let start: number|undefined, end: number|undefined;
  const close = () => {
    if (start === undefined || end === undefined) return;
    parts.push(start === end ? label(start) : `${label(start)}-${label(end)}`);
  };
  for (const episode of sorted) {
    if (end !== undefined && episode === end + 1) { end = episode; continue; }
    close();
    start = end = episode;
  }
  close();
  return parts.join(", ");
}

function distinctEpisodes(numbers: readonly (number|undefined)[]): number[] {
  return [...new Set(numbers.filter((n): n is number => Number.isFinite(n)))].sort((a, b) => a - b);
}

export function groupDownloads(downloads: Item[]) {
    const grouped: Group[] = [];
    const seasonPackMap = new Map<string,Item[]>(); // key: "title|season|progress" -> episodes[]

    for (const item of downloads) {
      // Only group sonarr items with season numbers
      if (item.source === "Sonarr" && item.seasonNumber != null) {
        // Group by show title + season + progress (same progress = likely season pack). The status is part of the key
        // so a pack never hides an episode in another state (a warning among completed rows).
        const key = JSON.stringify([item.source,item.instanceId ?? item.instanceName,item.title,item.seasonNumber,item.progress,statusKey(item.status)]);

        if (!seasonPackMap.has(key)) {
          seasonPackMap.set(key, []);
        }
        const bucket=seasonPackMap.get(key);
        if(bucket)bucket.push(item);
      } else {
        // Movies or items without season info - add directly
        grouped.push({ type: "single", item });
      }
    }

    // Process season groups
    for (const [, episodes] of seasonPackMap) {
      if (episodes.length >= 3) {
        // 3+ episodes with same progress = season pack, collapse them
        const first = episodes[0];
        if (!first) continue;
        const numbers = episodes.map((e) => e.episodeNumber);
        grouped.push({
          type: "seasonPack",
          item: first,
          episodes: episodes,
          episodeRange: formatEpisodeRanges(numbers),
          // Distinct episodes, the same numbers the range label lists (a queue can repeat one). Rows without numbers count as rows.
          episodeCount: distinctEpisodes(numbers).length || episodes.length,
        });
      } else {
        // Few episodes - show individually
        for (const ep of episodes) {
          grouped.push({ type: "single", item: ep });
        }
      }
    }

    return grouped;
  }
