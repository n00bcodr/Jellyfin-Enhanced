// The films and series of the throwaway Jellyfin: real titles that anybody may share, so that whatever goes by a TMDB id has a
// right one. Of the works themselves there is only the name: each video is 20 seconds of a colour, the title and the time,
// made by the ffmpeg in Jellyfin's own image. Ids: Wikidata, those of the episodes TMDB; names and dates of the episodes: TVmaze. Pictures' sizes,
// languages and age ratings are chosen so that there is something to tell apart.
const FFMPEG = '/usr/lib/jellyfin-ffmpeg/ffmpeg';
const SECONDS = 20;

const films = [
  { title: 'Big Buck Bunny', year: 2008, tmdb: 10378, imdb: 'tt1254207', minutes: 10, rated: 'G', genres: ['Animation', 'Comedy'], studio: 'Blender Foundation',
    plot: 'A big, kind rabbit has enough of three rodents who spoil his morning.', size: '1920x1080', audio: ['eng'], colours: ['3f7d20', '132a13'] },
  { title: 'Sintel', year: 2010, tmdb: 45745, imdb: 'tt1727587', minutes: 15, rated: 'PG-13', genres: ['Animation', 'Fantasy'], studio: 'Blender Foundation',
    plot: 'A young woman searches the world for the small dragon that was taken from her.', size: '3840x2160', audio: ['eng'], subtitles: ['eng', 'deu', 'fra'], colours: ['9a3b1b', '2b0f0a'] },
  { title: 'Tears of Steel', year: 2012, tmdb: 133701, imdb: 'tt2285752', minutes: 12, rated: 'PG-13', genres: ['Science Fiction', 'Action'], studio: 'Blender Foundation',
    plot: 'In Amsterdam, fighters and scientists stage an old love story again to stop the robots.', size: '1280x720', audio: ['eng', 'deu', 'jpn'], subtitles: ['eng'], colours: ['33658a', '0d1b2a'] },
  { title: 'Cosmos Laundromat', year: 2015, tmdb: 358332, imdb: 'tt4957236', minutes: 12, rated: 'R', genres: ['Animation', 'Science Fiction'], studio: 'Blender Foundation',
    plot: 'On a lonely island a sheep that is tired of life meets a salesman who offers many of them.', size: '1920x1080', channels: 6, audio: ['eng'], subtitles: ['eng'], colours: ['7b2d8b', '1d0b26'] },
];

const series = [
  { title: 'Tales of Tomorrow', year: 1951, tmdb: 15487, imdb: 'tt0043238', tvdb: 77858, minutes: 30, rated: 'TV-PG', genres: ['Science Fiction', 'Mystery'], studio: 'ABC', status: 'Ended',
    plot: 'Science fiction stories, acted live in the first years of television.', size: '640x480', audio: ['eng'], colours: ['6c757d', '212529'],
    seasons: { 1: [['Verdict from Space', '1951-08-03', 539090], ['Blunder', '1951-08-10', 539088], ['A Child is Crying', '1951-08-17', 539089]],
      2: [['A Bird in Hand', '1952-08-22', 539133], ['Thanks', '1952-08-29', 539132], ['The Seeing Eye Surgeon', '1952-09-05', 539130]] } },
  { title: 'Pioneer One', year: 2010, tmdb: 33050, imdb: 'tt1748166', tvdb: 170551, minutes: 35, rated: 'TV-14', genres: ['Drama', 'Science Fiction'], studio: 'VODO', status: 'Ended',
    plot: 'Something falls from the sky over Montana, and the agents who find it do not believe what it says about itself.', size: '1280x720', audio: ['eng', 'rus'], subtitles: ['eng'], colours: ['b08900', '3d2c00'],
    seasons: { 1: [['Earthfall', '2010-06-16', 773844], ['The Man from Mars', '2010-12-15', 773843], ['Alone in the Night', '2011-03-28', 773845]] } },
];

const xml = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const nfo = (kind, fields) => `<?xml version="1.0" encoding="utf-8" standalone="yes"?>\n<${kind}>\n${fields.map(([name, value, attributes = '']) => `  <${name}${attributes}>${xml(value)}</${name}>\n`).join('')}</${kind}>\n`;
const ids = work => ['tmdb', 'imdb', 'tvdb'].filter(site => work[site]).map(site => ['uniqueid', work[site], ` type="${site}"${site === 'tmdb' ? ' default="true"' : ''}`]);
const about = work => [['title', work.title], ['plot', work.plot], ['year', work.year], ['runtime', work.minutes], ['mpaa', work.rated], ['studio', work.studio],
  ...work.genres.map(genre => ['genre', genre]), ...ids(work)];

const folderOf = work => `${work.title} (${work.year})`;
const episodes = series.flatMap(show => Object.entries(show.seasons).flatMap(([season, list]) => list.map(([title, date, tmdb], index) => {
  const number = `S${season.padStart(2, '0')}E${String(index + 1).padStart(2, '0')}`;
  return { show, title, date, tmdb, season, episode: index + 1, path: `Series/${folderOf(show)}/Season ${season.padStart(2, '0')}/${show.title} ${number}` };
})));

/** How many there are of each: the library is there when Jellyfin counts as many. */
export const counts = { Movie: films.length, Episode: episodes.length };

/** The texts about them, by their place in the media folder. */
export function texts() {
  return new Map([
    ...films.map(film => [`Films/${folderOf(film)}/${folderOf(film)}.nfo`, nfo('movie', about(film))]),
    ...series.map(show => [`Series/${folderOf(show)}/tvshow.nfo`, nfo('tvshow', [...about(show), ['status', show.status]])]),
    ...episodes.map(each => [`${each.path}.nfo`, nfo('episodedetails', [['title', each.title], ['season', each.season], ['episode', each.episode], ['aired', each.date], ['runtime', each.show.minutes], ...ids(each)])]),
    ...[...films, ...series].filter(work => work.subtitles).map(work => [`.subtitles/${folderOf(work)}.srt`,
      [[0, 6], [7, 13], [14, 19]].map(([from, to], index) => `${index + 1}\n00:00:${String(from).padStart(2, '0')},000 --> 00:00:${String(to).padStart(2, '0')},000\n${work.title}: line ${index + 1}\n`).join('\n')]),
  ]);
}

const drawn = (text, size, y, font = 'DejaVu Sans') => `drawtext=font=${font}:text='${text}':expansion=${text.startsWith('%') ? 'normal' : 'none'}:fontsize=h/${size}:fontcolor=white:x=(w-text_w)/2:y=h*${y}`;
const background = (work, size, more = '') => `gradients=s=${size}:r=24:n=2:speed=0.02:c0=0x${work.colours[0]}:c1=0x${work.colours[1]}${more}`;
/** A still picture: a poster with the title, one word below the other, or a background without a word. */
const picture = (work, to, size, words = []) => [FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', [background(work, size), ...words.map((word, index) => drawn(word, 11, (0.4 + 0.1 * index).toFixed(2)))].join(','), '-frames:v', '1', `/media/${to}`];

function video(work, to, title) {
  const subtitles = work.subtitles ?? [];
  return [FFMPEG, '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', [background(work, work.size, `:d=${SECONDS}`), drawn(title, 10, 0.35), drawn('%{pts\\:hms}', 14, 0.6, 'DejaVu Sans Mono')].join(','),
    ...work.audio.flatMap((_, index) => ['-f', 'lavfi', '-i', `sine=frequency=${220 + 110 * index}:duration=${SECONDS}`]),
    ...subtitles.flatMap(() => ['-i', `/media/.subtitles/${folderOf(work)}.srt`]),
    ...Array.from({ length: 1 + work.audio.length + subtitles.length }, (_, index) => ['-map', String(index)]).flat(),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-ac', String(work.channels ?? 2), '-af', 'volume=0.2', '-c:s', 'mov_text',
    ...work.audio.flatMap((language, index) => [`-metadata:s:a:${index}`, `language=${language}`]), ...subtitles.flatMap((language, index) => [`-metadata:s:s:${index}`, `language=${language}`]),
    '-movflags', '+faststart', `/media/${to}.mp4`];
}

/** The commands, to run inside Jellyfin's container, that make the videos and pictures. The longest first. */
export function commands() {
  return [
    ...films.toSorted((a, b) => parseInt(b.size) - parseInt(a.size)).map(film => video(film, `Films/${folderOf(film)}/${folderOf(film)}`, film.title)),
    ...episodes.map(({ show, path, title }) => video(show, path, title)),
    ...films.map(film => ['Films', film]).concat(series.map(show => ['Series', show])).flatMap(([library, work]) => [
      picture(work, `${library}/${folderOf(work)}/poster.jpg`, '600x900', work.title.split(' ')), picture(work, `${library}/${folderOf(work)}/fanart.jpg`, '1920x1080')]),
  ];
}
