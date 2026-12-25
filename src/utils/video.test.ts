import { describe, expect, test } from 'vitest';
import {
  canonicalVideoUrl,
  formatVideoTime,
  videoId,
  videoPageName,
  videoTimeUrl,
  videoTitle,
} from './video';

const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const BILIBILI = 'https://www.bilibili.com/video/BV1xx411c7mD';

describe('canonicalVideoUrl', () => {
  test.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'http://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=30s',
    'https://www.youtube.com/watch?list=PL1&index=2&v=dQw4w9WgXcQ&pp=x#comments',
    'https://youtu.be/dQw4w9WgXcQ?si=abc&t=10',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/live/dQw4w9WgXcQ?feature=share',
  ])('YouTube: %s', (href) => {
    expect(canonicalVideoUrl(href)).toBe(YOUTUBE);
  });

  test.each([
    ['https://www.bilibili.com/video/BV1xx411c7mD', BILIBILI],
    ['https://bilibili.com/video/BV1xx411c7mD/', BILIBILI],
    ['https://m.bilibili.com/video/BV1xx411c7mD?spm_id_from=333&t=12.5#reply1', BILIBILI],
    ['https://www.bilibili.com/video/BV1xx411c7mD?p=1', BILIBILI],
    ['https://www.bilibili.com/video/BV1xx411c7mD?p=x', BILIBILI],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?vd_source=a&p=2', `${BILIBILI}?p=2`],
    ['https://www.bilibili.com/video/av170001', 'https://www.bilibili.com/video/av170001'],
  ])('Bilibili: %s', (href, canonical) => {
    expect(canonicalVideoUrl(href)).toBe(canonical);
  });

  test.each([
    '',
    'not a url',
    'https://www.youtube.com/',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/watch?v=',
    'https://www.youtube.com/watch?v=a"b',
    'https://www.youtube.com/playlist?list=PL1',
    'https://www.bilibili.com/',
    'https://www.bilibili.com/video/online.html',
    'https://www.bilibili.com/video/popular',
    'https://example.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.example.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)',
    'ftp://www.youtube.com/watch?v=dQw4w9WgXcQ',
  ])('not a video: %s', (href) => {
    expect(canonicalVideoUrl(href)).toBeUndefined();
  });

  test('is its own canonical URL', () => {
    for (const url of [YOUTUBE, BILIBILI, `${BILIBILI}?p=3`]) {
      expect(canonicalVideoUrl(url)).toBe(url);
    }
  });
});

test('videoId', () => {
  expect(videoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  expect(videoId(`${BILIBILI}?p=2`)).toBe('BV1xx411c7mD');
  expect(videoId('https://example.com/')).toBeUndefined();
});

test('videoTimeUrl writes both sites the same way', () => {
  expect(videoTimeUrl(YOUTUBE, 195)).toBe(`${YOUTUBE}&t=195`);
  expect(videoTimeUrl(BILIBILI, 195.9)).toBe(`${BILIBILI}?t=195`);
  expect(videoTimeUrl(`${BILIBILI}?p=2`, 0)).toBe(`${BILIBILI}?p=2&t=0`);
  // The time is not part of the video.
  expect(canonicalVideoUrl(videoTimeUrl(`${BILIBILI}?p=2`, 7))).toBe(`${BILIBILI}?p=2`);
});

test.each([
  ['A talk - YouTube', YOUTUBE, 'A talk'],
  ['(3) A talk - YouTube', YOUTUBE, 'A talk'],
  ['(99+) A talk - YouTube', YOUTUBE, 'A talk'],
  ['(2024) A film - YouTube', YOUTUBE, '(2024) A film'],
  ['A - B - YouTube', YOUTUBE, 'A - B'],
  ['YouTube', YOUTUBE, YOUTUBE],
  ['(3) YouTube', YOUTUBE, YOUTUBE],
  ['', YOUTUBE, YOUTUBE],
  ['一个视频_哔哩哔哩_bilibili', BILIBILI, '一个视频'],
  ['(3) 一个视频_哔哩哔哩_bilibili', BILIBILI, '(3) 一个视频'],
  ['一个视频-哔哩哔哩', BILIBILI, '一个视频'],
  ['哔哩哔哩 (゜-゜)つロ 干杯~-bilibili', BILIBILI, BILIBILI],
])('videoTitle: %s', (documentTitle, url, title) => {
  expect(videoTitle(documentTitle, url)).toBe(title);
});

test.each([
  [0, '00:00'],
  [195, '03:15'],
  [195.9, '03:15'],
  [3599, '59:59'],
  [3723, '1:02:03'],
  [36000, '10:00:00'],
])('formatVideoTime: %s', (seconds, text) => {
  expect(formatVideoTime(seconds)).toBe(text);
});

describe('videoPageName', () => {
  test.each([
    ['A talk', 'A talk'],
    ['TCP/IP \\ basics', 'TCP-IP - basics'],
    ['#1 [Live] [[x]]  two\n lines', '1 (Live) ((x)) two lines'],
    ['C++ std::move', 'C++ std:move'],
  ])('%s', (title, name) => {
    expect(videoPageName(title, YOUTUBE)).toBe(name);
  });

  test('is made from the URL without a usable title', () => {
    for (const title of ['', '###', YOUTUBE]) {
      expect(videoPageName(title, YOUTUBE)).toBe('youtube.com-watch?v=dQw4w9WgXcQ');
    }
  });

  test('ends at 200 bytes, between characters', () => {
    const size = (text: string) => new TextEncoder().encode(text).length;
    expect(size(videoPageName('a'.repeat(300), YOUTUBE))).toBe(200);
    // 3 bytes each, then 4 bytes each.
    expect(videoPageName('视'.repeat(100), BILIBILI)).toBe('视'.repeat(66));
    expect(videoPageName(`a${'😀'.repeat(100)}`, BILIBILI)).toBe(`a${'😀'.repeat(49)}`);
  });
});
