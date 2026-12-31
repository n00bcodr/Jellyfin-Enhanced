/**
 * @file The quality categories of the tag group editor (ui-panel-tag-editor.ts): toggle and order keys, the label and
 * the sample chip the preview (ui-panel-tag-preview.ts) draws for each.
 */
/** A quality category: toggle/order keys (as the panel always had them) and the preview's sample chip. */
export interface QualityCat {
    id: string; settingKey: string; pluginKey: string; orderKey: string; orderPluginKey: string; defaultOrder: number;
    labelKey: string; fallback?: boolean; sample: readonly [string, string, string] | null;
}
export const QUALITY_CATS: readonly QualityCat[] = [
    { id: 'showResolutionTagToggle', settingKey: 'showResolutionTag', pluginKey: 'ShowResolutionTag', orderKey: 'resolutionTagOrder', orderPluginKey: 'ResolutionTagOrder', defaultOrder: 1, labelKey: 'panel_settings_ui_quality_tags_resolution', sample: ['4K', '4K', 'resolution'] },
    { id: 'showSourceTagToggle', settingKey: 'showSourceTag', pluginKey: 'ShowSourceTag', orderKey: 'sourceTagOrder', orderPluginKey: 'SourceTagOrder', defaultOrder: 2, labelKey: 'panel_settings_ui_quality_tags_source', sample: null },
    { id: 'showDynamicRangeTagToggle', settingKey: 'showDynamicRangeTag', pluginKey: 'ShowDynamicRangeTag', orderKey: 'dynamicRangeTagOrder', orderPluginKey: 'DynamicRangeTagOrder', defaultOrder: 3, labelKey: 'panel_settings_ui_quality_tags_dynamic_range', sample: ['Dolby Vision', 'Dolby Vision', 'video-codec'] },
    { id: 'showSpecialFormatTagToggle', settingKey: 'showSpecialFormatTag', pluginKey: 'ShowSpecialFormatTag', orderKey: 'specialFormatTagOrder', orderPluginKey: 'SpecialFormatTagOrder', defaultOrder: 4, labelKey: 'panel_settings_ui_quality_tags_special_format', sample: null },
    { id: 'showVideoCodecTagToggle', settingKey: 'showVideoCodecTag', pluginKey: 'ShowVideoCodecTag', orderKey: 'videoCodecTagOrder', orderPluginKey: 'VideoCodecTagOrder', defaultOrder: 5, labelKey: 'panel_settings_ui_quality_tags_video_codec', sample: ['HEVC', 'HEVC', 'video-format'] },
    { id: 'showAudioInfoTagToggle', settingKey: 'showAudioInfoTag', pluginKey: 'ShowAudioInfoTag', orderKey: 'audioInfoTagOrder', orderPluginKey: 'AudioInfoTagOrder', defaultOrder: 6, labelKey: 'panel_settings_ui_quality_tags_audio_info', sample: ['ATMOS 7.1', 'ATMOS', 'audio-codec'] },
    { id: 'showEditionTagToggle', settingKey: 'showEditionTag', pluginKey: 'ShowEditionTag', orderKey: 'editionTagOrder', orderPluginKey: 'EditionTagOrder', defaultOrder: 7, labelKey: 'panel_settings_ui_quality_tags_edition', sample: null },
    { id: 'showRuntimeTagToggle', settingKey: 'showRuntimeTag', pluginKey: 'ShowRuntimeTag', orderKey: 'runtimeTagOrder', orderPluginKey: 'RuntimeTagOrder', defaultOrder: 8, labelKey: 'panel_settings_ui_quality_tags_runtime', fallback: false, sample: ['1h 52m', '1h 52m', 'other-quality'] },
    { id: 'showAspectRatioTagToggle', settingKey: 'showAspectRatioTag', pluginKey: 'ShowAspectRatioTag', orderKey: 'aspectRatioTagOrder', orderPluginKey: 'AspectRatioTagOrder', defaultOrder: 9, labelKey: 'panel_settings_ui_quality_tags_aspect_ratio', fallback: false, sample: ['2.39:1', '2.39:1', 'other-quality'] },
    { id: 'showFrameRateTagToggle', settingKey: 'showFrameRateTag', pluginKey: 'ShowFrameRateTag', orderKey: 'frameRateTagOrder', orderPluginKey: 'FrameRateTagOrder', defaultOrder: 10, labelKey: 'panel_settings_ui_quality_tags_frame_rate', fallback: false, sample: ['24p', '24p', 'other-quality'] },
    { id: 'showVersionsTagToggle', settingKey: 'showVersionsTag', pluginKey: 'ShowVersionsTag', orderKey: 'versionsTagOrder', orderPluginKey: 'VersionsTagOrder', defaultOrder: 11, labelKey: 'panel_settings_ui_quality_tags_versions', fallback: false, sample: ['2 versions', '×2', 'other-quality'] },
    { id: 'showBitrateTagToggle', settingKey: 'showBitrateTag', pluginKey: 'ShowBitrateTag', orderKey: 'bitrateTagOrder', orderPluginKey: 'BitrateTagOrder', defaultOrder: 12, labelKey: 'panel_settings_ui_quality_tags_bitrate', fallback: false, sample: ['12.3 Mbps', '12.3 Mbps', 'other-quality'] },
];
