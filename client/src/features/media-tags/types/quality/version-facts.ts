/**
 * @file Facts about one file of an item, its versions (media sources), for the quality rules (quality-rules.ts):
 * how many versions it has and the shown version's total bitrate. Series and seasons never show them.
 */
import type { JsonRecord } from '../../pipeline/dto';

type Listed = readonly (JsonRecord | null)[];

/**
 * How many versions an item has: its listed sources with an id, else the distinct source ids of
 * its streams (QualityTagRules.VersionCount).
 * */
export function versionCount(streams: Listed | null | undefined, sources: Listed | null | undefined): number {
    const listed = new Set((sources || []).map(s => s?.Id).filter(Boolean));
    return listed.size || new Set((streams || []).map(s => s?.SourceId).filter(Boolean)).size;
}

/** Total bitrate in Mbps with one decimal, or in kbps below 1 Mbps (TechnicalQualityRules.Bitrate). */
export function bitrateText(bitsPerSecond: unknown): string | null {
    const value = Number(bitsPerSecond);
    if (!Number.isFinite(value) || value < 1000) return null;
    return value >= 1000000 ? `${(value / 1000000).toFixed(1)} Mbps` : `${Math.round(value / 1000)} kbps`;
}

/** Facts about one file (version count, bitrate): series and seasons never show them (QualityTagRules.IsSingleItemFact). */
export const isSingleItemFact = (label: string): boolean => label.startsWith('versions:') || label.startsWith('bitrate:');
