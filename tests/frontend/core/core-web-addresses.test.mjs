// Where a link or a picture may lead when its address, or a part of it, came from somewhere else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addressOn } from '../../../client/src/core/http-url.ts';
import { isSafeTmdbImagePath, tmdbImage } from '../../../client/src/core/tmdb-image.ts';

test('an address counts for a site when it is on that site or below it, over the web', () => {
  for (const url of ['https://imdb.com/title/tt1/', 'http://www.imdb.com/title/tt1/?ref=a#b', 'https://m.imdb.com/']) assert.equal(addressOn('imdb.com', url), url);
  for (const url of ['https://notimdb.com/', 'https://imdb.com.elsewhere.test/', 'https://elsewhere.test/imdb.com', 'https://imdb.com@elsewhere.test/', 'javascript:alert(1)//imdb.com', '//imdb.com/', '', null, 7]) {
    assert.equal(addressOn('imdb.com', url), null, String(url));
  }
});

test('a picture of TMDB is one file of theirs: anything else is no picture', () => {
  assert.equal(tmdbImage('w500', '/aB3-_x.jpg'), 'https://image.tmdb.org/t/p/w500/aB3-_x.jpg');
  assert.equal(tmdbImage('original', '/a.svg'), 'https://image.tmdb.org/t/p/original/a.svg');
  for (const path of ['a.jpg', '/../a.jpg', '/a/b.jpg', '/a.jpg?x=1', '/a.jpg"onerror=', "/a.jpg');x:url('", '//elsewhere.test/a.jpg', '/a', '', null, undefined, 7]) {
    assert.equal(tmdbImage('w500', path), '', String(path));
    assert.equal(isSafeTmdbImagePath(path), false);
  }
});
