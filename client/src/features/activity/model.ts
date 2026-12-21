import {object, string, number, optionalString, optionalNumber, optionalBoolean, array, record} from '../shared/wire';
export function readItem(value: unknown) {
 const v = object(value), tags = v.ImageTags == null ? {} : object(v.ImageTags);
 return {Id: string(v.Id), Name: string(v.Name), SeriesName: optionalString(v.SeriesName), SeriesId: optionalString(v.SeriesId),
 SeasonNumber: optionalNumber(v.SeasonNumber), EpisodeNumber: optionalNumber(v.EpisodeNumber), RunTimeTicks: optionalNumber(v.RunTimeTicks),
 HasThumbImage: optionalBoolean(v.HasThumbImage), HasPrimaryImage: optionalBoolean(v.HasPrimaryImage), SeriesHasThumbImage: optionalBoolean(v.SeriesHasThumbImage), SeriesHasPrimaryImage: optionalBoolean(v.SeriesHasPrimaryImage),
 ImageTags: {Thumb: optionalString(tags.Thumb), Primary: optionalString(tags.Primary)}, ParentThumbImageTag: optionalString(v.ParentThumbImageTag), ParentThumbItemId: optionalString(v.ParentThumbItemId), SeriesPrimaryImageTag: optionalString(v.SeriesPrimaryImageTag)};
}
export function readEntry(value: unknown) {const v=object(value); return {ActivityType: string(v.ActivityType), UserId: string(v.UserId), UserName: string(v.UserName), UserHasPrimaryImage: optionalBoolean(v.UserHasPrimaryImage), Timestamp: number(v.Timestamp), Item: readItem(v.Item), Rating: optionalNumber(v.Rating), Content: optionalString(v.Content), Completed: optionalBoolean(v.Completed), Progress: optionalNumber(v.Progress)};}
export function readFeed(value: unknown) {return array(object(value).items, readEntry);}
/** A live session's item is Jellyfin's own (ParentIndexNumber / IndexNumber), unlike a logged entry's (SeasonNumber / EpisodeNumber). */
export function readSessionItem(value: unknown) {const v = object(value); return {...readItem(v), SeasonNumber: optionalNumber(v.ParentIndexNumber), EpisodeNumber: optionalNumber(v.IndexNumber)};}
/** A descriptive field (client, device, play method): shown when it is text, left out otherwise, never a reason to drop the list. */
const label = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined;
export function readSessions(value: unknown) {return array(value, object).filter(v => v.NowPlayingItem != null).map(v => {const ps = v.PlayState == null ? {} : object(v.PlayState); const tx = record(v.TranscodingInfo) ? v.TranscodingInfo : null; return {UserId: string(v.UserId), UserName: string(v.UserName), UserHasPrimaryImage: optionalBoolean(v.UserHasPrimaryImage), Client: label(v.Client), DeviceName: label(v.DeviceName), NowPlayingItem: readSessionItem(v.NowPlayingItem), PlayState: {IsPaused: optionalBoolean(ps.IsPaused), PositionTicks: optionalNumber(ps.PositionTicks), PlayMethod: label(ps.PlayMethod)}, TranscodingInfo: tx ? {IsVideoDirect: typeof tx.IsVideoDirect === 'boolean' ? tx.IsVideoDirect : undefined} : null};});}
export type ActivityItem = ReturnType<typeof readItem>;
export type Entry = ReturnType<typeof readEntry>;
export type Stream = ReturnType<typeof readSessions>[number];
