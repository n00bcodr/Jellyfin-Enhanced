import type { Group } from '../layout/layout-rules';

/** The most tags a group's "Show up to" stepper offers before "All". */
const MAX_CAP = 10;

/** A group's cap rule: `capAll` groups may show every tag ("All" = 0), `capFixed` groups always show one. */
export interface CapPolicy { capFixed?: boolean; capAll?: boolean }

/** What every editor of the tag groups needs of a group: its enable setting, its name string and its cap rule. */
export interface GroupRule extends CapPolicy { settingKey: string; nameKey: string }
/** The one table of the tag groups' rules, for the settings panel, the administrator's page and the item editor. */
export const GROUP_RULES: Readonly<Record<Group, GroupRule>> = {
    awards: { settingKey: 'awardsTagsEnabled', nameKey: 'awards_label', capAll: true },
    status: { settingKey: 'statusTagsEnabled', nameKey: 'panel_settings_ui_tag_group_status', capFixed: true },
    quality: { settingKey: 'qualityTagsEnabled', nameKey: 'panel_settings_ui_tag_group_quality', capAll: true },
    rating: { settingKey: 'ratingTagsEnabled', nameKey: 'panel_settings_ui_tag_group_rating', capAll: true },
    ageRating: { settingKey: 'ageRatingTagsEnabled', nameKey: 'panel_settings_ui_tag_group_age_rating', capFixed: true },
    language: { settingKey: 'languageTagsEnabled', nameKey: 'panel_settings_ui_tag_group_language' },
    genre: { settingKey: 'genreTagsEnabled', nameKey: 'common_genre' },
    logos: { settingKey: 'logoTagsEnabled', nameKey: 'common_logos', capAll: true },
    custom: { settingKey: 'customTagsEnabled', nameKey: 'common_custom' },
};

/**
 * The next cap a stepper press gives: 1..10, with "All" (0) above 10 for
 * groups that allow it; null when the press does nothing.
 */
export function stepCap(cap: number, dir: number, meta: CapPolicy): number | null {
    if (meta.capFixed) return null;
    if (dir < 0) {
        if (cap === 0) return MAX_CAP;
        return cap > 1 ? cap - 1 : null;
    }
    if (cap === 0) return null;
    if (cap < MAX_CAP) return cap + 1;
    return meta.capAll ? 0 : null;
}

/** A stored cap clamped to what a group may hold (0 = all). */
export const clampCap = (cap: number): number => Math.max(0, Math.min(MAX_CAP, cap));
