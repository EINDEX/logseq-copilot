/**
 * Service-level behaviour against a stubbed Logseq HTTP API: connection
 * failures must surface as one readable error, and changeBlockMarker must
 * report API errors truthfully. Both graph flavours share these expectations.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import {
  logseqAuthTokenItem,
  logseqHostNameItem,
  logseqPortItem,
} from '@/utils/storage';
// tool.ts and the services import each other; load tool.ts first like the app does.
import './tool';
import LogseqService from './markdown/service';
import LogseqDBService from './db/service';
import {
  cannotConnectWithLogseq,
  LogseqError,
  LogseqVersionIsLower,
  TokenNotCurrect,
} from './error';
import { getBuiltinRule } from '@/utils/recall-builtin-rules';
import { storedHostPath } from '@/utils/recall-scope';

const unreachable = cannotConnectWithLogseq('127.0.0.1:12315').msg;

const flavours = [
  ['file', () => new LogseqService()],
  ['db', () => new LogseqDBService()],
] as const;

type Handler = (method: string, args: unknown[]) => unknown;

const stubApi = (handler: Handler) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: unknown, init: { body: string }) => {
      const { method, args } = JSON.parse(init.body);
      const out = handler(method, args);
      if (out instanceof Response) return out;
      return new Response(JSON.stringify(out ?? null), { status: 200 });
    }),
  );
};

beforeEach(async () => {
  fakeBrowser.reset();
  await logseqHostNameItem.setValue('127.0.0.1');
  await logseqPortItem.setValue(12315);
  await logseqAuthTokenItem.setValue('token');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(flavours)('connection failures (%s graph)', (_name, create) => {
  const offline = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

  test('getGraph rejects with the "cannot connect" message', async () => {
    offline();
    const err = await create().getGraph().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LogseqError);
    expect((err as Error).message).toBe(unreachable);
  });

  test('search / urlSearch / changeBlockMarker reject with the same message', async () => {
    offline();
    const service = create();
    for (const call of [
      () => service.search('x'),
      () => service.urlSearch(new URL('https://example.com/a')),
      () => service.changeBlockMarker('uuid', 'DONE'),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect((err as Error).message).toBe(unreachable);
    }
  });

  test('getVersion rejects instead of returning undefined', async () => {
    offline();
    const err = await create().getVersion().catch((e: unknown) => e);
    expect((err as Error).message).toBe(unreachable);
  });

  test('a rejected token is reported as such', async () => {
    stubApi(() => new Response('{}', { status: 401 }));
    const err = await create().getGraph().catch((e: unknown) => e);
    expect((err as Error).message).toBe(TokenNotCurrect.msg);
  });

  test('another HTTP error names the status', async () => {
    stubApi(() => new Response('boom', { status: 500 }));
    const err = await create().getGraph().catch((e: unknown) => e);
    expect((err as Error).message).toBe('Logseq returned HTTP 500.');
  });

  test('an invalid host is reported as "cannot connect"', async () => {
    await logseqHostNameItem.setValue('not a url');
    const err = await create().getGraph().catch((e: unknown) => e);
    expect((err as Error).message).toBe(cannotConnectWithLogseq('not a url:12315').msg);
  });

  test('search on a too-old Logseq throws the version error as an Error', async () => {
    stubApi((method) =>
      method.endsWith('getCurrentGraph')
        ? { name: 'g', path: '/g' }
        : { error: 'MethodNotExist' },
    );
    const err = await create().search('x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(LogseqVersionIsLower.msg);
  });
});

// DB graphs keep the task state in a property; see db/service.test.ts.
describe('changeBlockMarker (file graph)', () => {
  const create = () => new LogseqService();
  const block = (content: string, marker = 'TODO') => ({
    uuid: 'u1',
    content,
    marker,
    page: { id: 1 },
  });

  const api = (opts: { content: string; update?: unknown }) => {
    const updates: unknown[][] = [];
    stubApi((method, args) => {
      if (method.endsWith('getCurrentGraph')) return { name: 'g', path: '/g' };
      if (method === 'logseq.Editor.getBlock') return block(opts.content);
      if (method === 'logseq.Editor.getPage')
        return { id: 1, name: 'p', uuid: 'p1' };
      if (method === 'logseq.Editor.updateBlock') {
        updates.push(args);
        return opts.update ?? null;
      }
      return null;
    });
    return updates;
  };

  test('replaces the marker and reports success', async () => {
    const updates = api({ content: 'TODO write tests' });
    const result = await create().changeBlockMarker('u1', 'DONE');
    expect(result).toMatchObject({ status: 'success', marker: 'DONE' });
    expect(updates).toEqual([['u1', 'DONE write tests']]);
  });

  test('reports failed when the API answers with an error object', async () => {
    api({ content: 'TODO write tests', update: { error: 'boom' } });
    const result = await create().changeBlockMarker('u1', 'DONE');
    expect(result.status).toBe('failed');
    expect(result.msg).toBeTruthy();
  });

  test('refuses scheduled blocks without calling updateBlock', async () => {
    const updates = api({ content: 'TODO x\nSCHEDULED: <2024-01-01 Mon>' });
    const result = await create().changeBlockMarker('u1', 'DONE');
    expect(result.status).toBe('failed');
    expect(updates).toEqual([]);
  });
});

describe('search (file graph)', () => {
  const REF = '65f0c0de-0000-4000-8000-000000000001';
  const hit = (n: number) => ({ 'block/uuid': `u${n}` });
  const block = (uuid: string, content = `foo ${uuid}`) => ({
    uuid,
    content,
    page: { id: 1 },
    parent: { id: 1 },
  });

  const api = (opts: { hits: number; find?: unknown[] | Error }) => {
    const calls: string[] = [];
    stubApi((method, args) => {
      calls.push(method);
      if (method.endsWith('getCurrentGraph')) return { name: 'g', path: '/g' };
      if (method === 'logseq.App.search')
        return { blocks: Array.from({ length: opts.hits }, (_, i) => hit(i)), pages: [] };
      if (method === 'logseq.Editor.getBlock') {
        const uuid = args[0] as string;
        return uuid === REF ? block(REF, 'the referenced block') : block(uuid);
      }
      if (method === 'logseq.Editor.getPage') return { id: 1, name: 'p', originalName: 'P', uuid: 'p1' };
      if (method === 'logseq.DB.q') {
        if (opts.find instanceof Error) return new Response('boom', { status: 500 });
        return opts.find ?? [];
      }
      return null;
    });
    return calls;
  };

  test('below the API limit there is no full-text query', async () => {
    const calls = api({ hits: 3 });
    const { response } = await new LogseqService().search('foo');
    expect(response.blocks).toHaveLength(3);
    expect(calls).not.toContain('logseq.DB.q');
  });

  test('a full search API page is completed by a full-text query, without repeats', async () => {
    const extra = Array.from({ length: 60 }, (_, i) => ({
      ...block(`x${i}`),
      page: { id: 2, name: 'other', originalName: 'Other' },
    }));
    api({ hits: 10, find: [block('u3'), ...extra] });
    const { response } = await new LogseqService().search('foo');
    const uuids = response.blocks.map((b: any) => b.uuid);
    expect(uuids).toHaveLength(50);
    expect(new Set(uuids).size).toBe(50);
    expect(uuids.slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => `u${i}`));
    // Blocks from the query keep their page name and get rendered.
    expect(response.blocks[10].page.originalName).toBe('Other');
    expect(response.blocks[10].html).toBe('<p><mark>foo</mark> x0</p>');
  });

  test('a failing full-text query keeps the search API results', async () => {
    api({ hits: 10, find: new Error('boom') });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { response } = await new LogseqService().search('foo');
    expect(response.blocks).toHaveLength(10);
  });

  test('block refs are rendered with the referenced text', async () => {
    stubApi((method, args) => {
      if (method.endsWith('getCurrentGraph')) return { name: 'g', path: '/g' };
      if (method === 'logseq.App.search') return { blocks: [hit(1)], pages: [] };
      if (method === 'logseq.Editor.getBlock')
        return args[0] === REF ? block(REF, 'the referenced block') : block('u1', `see ((${REF}))`);
      if (method === 'logseq.Editor.getPage') return { id: 1, name: 'p', uuid: 'p1' };
      return null;
    });
    const { response } = await new LogseqService().search('foo');
    expect(response.blocks[0].html).toContain('>the referenced block</a>');
  });
});

describe.each(flavours)('urlSearch recall scope (%s graph)', (name, create) => {
  // A graph searched like Logseq does: by substring, case-insensitive.
  const graph = [
    ['page', 'notes on https://github.com/foo/bar/pull/123'],
    ['pulls', 'all PRs: https://github.com/foo/bar/pull'],
    ['pr9', 'see https://github.com/foo/bar/pull/9'],
    ['repo', '[repo](https://github.com/foo/bar)'],
    ['sibling', 'https://github.com/foo/barbaz'],
    ['host', 'I like https://github.com'],
  ] as const;
  const matching = (query: string) =>
    graph.filter(([, content]) => content.toLowerCase().includes(query.toLowerCase()));
  const block = (uuid: string) => ({
    uuid,
    content: graph.find(([id]) => id === uuid)![1],
    page: { id: 1, name: 'p', originalName: 'P' },
  });

  const searchService = () => {
    const service = create();
    const queries: string[] = [];
    service.client =
      name === 'file'
        ? ({
            getGraph: async () => ({ name: 'g', path: '/g' }),
            find: async (query: string) => {
              queries.push(query);
              return matching(query).map(([uuid]) => block(uuid));
            },
          } as any)
        : ({
            getGraph: async () => ({ name: 'logseq_db_g' }),
            search: async (query: string) => {
              queries.push(query);
              return { blocks: matching(query).map(([uuid]) => ({ uuid, 'page?': null })) };
            },
            getBlockViaUuid: async (uuid: string) => block(uuid),
            getPage: async () => ({ id: 1, name: 'p', originalName: 'P' }),
          } as any);
    return { service, queries };
  };

  const url = new URL('https://github.com/foo/bar/pull/123');

  test('without a scope depth only the page is searched', async () => {
    const { service, queries } = searchService();
    const res = await service.urlSearch(url);
    expect(res.response.blocks.map((b: any) => b.uuid)).toEqual(['page']);
    expect(res.count).toBe(1);
    expect(queries).toEqual(['github.com/foo/bar/pull/123']);
  });

  test('the page comes first, then each parent path up to the depth', async () => {
    const { service, queries } = searchService();
    const res = await service.urlSearch(url, { scopeDepth: 2 });
    expect(res.response.blocks.map((b: any) => b.uuid)).toEqual(['page', 'pulls', 'pr9', 'repo']);
    // The badge counts the page only.
    expect(res.count).toBe(1);
    expect(queries).toEqual([
      'github.com/foo/bar/pull/123',
      'github.com/foo/bar/pull',
      'github.com/foo/bar',
    ]);
  });

  test('never searches the bare host', async () => {
    const { service, queries } = searchService();
    const res = await service.urlSearch(url, { scopeDepth: 1 });
    expect(queries).not.toContain('github.com');
    expect(res.response.blocks.map((b: any) => b.uuid)).not.toContain('host');
  });
});

describe.each(flavours)('urlSearch video pages (%s graph, #59)', (name, create) => {
  // A graph with one clipped video and notes about other videos on the same
  // path. Search is by substring, case-insensitive, like Logseq's.
  const graph = [
    ['clip', '[A talk](https://www.youtube.com/watch?v=AAA)'],
    ['other1', '[Another](https://www.youtube.com/watch?v=CCC)'],
    ['other2', 'https://www.youtube.com/watch?v=DDD&t=30s'],
    ['other3', 'https://www.youtube.com/watch?v=EEE'],
  ] as const;
  const matching = (query: string) =>
    graph.filter(([, content]) => content.toLowerCase().includes(query.toLowerCase()));
  const block = (uuid: string) => ({
    uuid,
    content: graph.find(([id]) => id === uuid)![1],
    page: { id: 1, name: 'p', originalName: 'P' },
  });

  const searchService = () => {
    const service = create();
    service.client =
      name === 'file'
        ? ({
            getGraph: async () => ({ name: 'g', path: '/g' }),
            find: async (query: string) => matching(query).map(([uuid]) => block(uuid)),
          } as any)
        : ({
            getGraph: async () => ({ name: 'logseq_db_g' }),
            search: async (query: string) => ({
              blocks: matching(query).map(([uuid]) => ({ uuid, 'page?': null })),
            }),
            getBlockViaUuid: async (uuid: string) => block(uuid),
            getPage: async () => ({ id: 1, name: 'p', originalName: 'P' }),
          } as any);
    return service;
  };

  test('a video that was not clipped counts 0', async () => {
    const res = await searchService().urlSearch(
      new URL('https://www.youtube.com/watch?v=BBB'),
    );
    expect(res.count).toBe(0);
    expect(res.response.blocks).toEqual([]);
  });

  test('the clipped video counts 1', async () => {
    const res = await searchService().urlSearch(
      new URL('https://www.youtube.com/watch?v=AAA'),
    );
    expect(res.count).toBe(1);
    expect(res.response.blocks.map((b: any) => b.uuid)).toEqual(['clip']);
  });
});

describe.each(flavours)('urlSearch answers that do not name the page (%s graph)', (name, create) => {
  // A DB graph's search is fuzzy and semantic: for `youtube.com/watch?v=…`
  // it also answers blocks that only share a word ("watch", "YouTube").
  // These are such answers from a real graph, none of them about the page.
  const unrelated = [
    ['apple', '购买 Apple Watch'],
    ['tweet', 'https://twitter.com/wangwatchworld/status/1638723781970759680?s=12&t=hfGp_X_BMuU_C_l-hpX66w'],
    ['feist', '#[[Clip]] [(61) Feist - 1234 - YouTube](https://www.youtube.com/watch?v=ABYnqp-bxvg)'],
    ['react', '#Clip [(574) Every React 19 Feature Explained in 8 Minutes - YouTube](https://www.youtube.com/watch?v=2NPIYnY3ilo)'],
    ['lang', '[(20) The secrets of learning a new language - YouTube](https://www.youtube.com/watch?v=o_XVt5rdpFY)'],
    ['youtube', 'YouTube'],
  ] as const;

  const serviceAnswering = (graph: readonly (readonly [string, string])[]) => {
    const block = (uuid: string) => ({
      uuid,
      content: graph.find(([id]) => id === uuid)![1],
      page: { id: 1, name: 'p', originalName: 'P' },
    });
    // Every query answers every block, whatever it has.
    const service = create();
    service.client =
      name === 'file'
        ? ({
            getGraph: async () => ({ name: 'g', path: '/g' }),
            find: async () => graph.map(([uuid]) => block(uuid)),
          } as any)
        : ({
            getGraph: async () => ({ name: 'logseq_db_g' }),
            search: async () => ({
              blocks: graph.map(([uuid]) => ({ uuid, 'page?': null })),
            }),
            getBlockViaUuid: async (uuid: string) => block(uuid),
            getPage: async () => ({ id: 1, name: 'p', originalName: 'P' }),
          } as any);
    return service;
  };

  const youtube = getBuiltinRule('builtin:youtube-video')!.queryProcessing;
  const video = new URL('https://www.youtube.com/watch?v=XcOavg07fR0');

  test('a video page recalls none of them', async () => {
    const res = await serviceAnswering(unrelated).urlSearch(video, youtube);
    expect(res.response.blocks.map((b: any) => b.uuid)).toEqual([]);
    expect(res.count).toBe(0);
  });

  test('the notes that name the video are kept, in any of its forms', async () => {
    const own = [
      ['link', '[A talk](https://www.youtube.com/watch?v=XcOavg07fR0)'],
      ['bare', 'see youtube.com/watch?v=XcOavg07fR0&t=30s'],
      ['short', 'https://youtu.be/XcOavg07fR0'],
      ['shorts', 'https://www.youtube.com/shorts/XcOavg07fR0'],
      ['upper', 'HTTPS://WWW.YOUTUBE.COM/watch?v=XcOavg07fR0'],
    ] as const;
    const res = await serviceAnswering([...unrelated, ...own]).urlSearch(video, youtube);
    expect(res.response.blocks.map((b: any) => b.uuid).sort()).toEqual(
      own.map(([id]) => id).sort(),
    );
    expect(res.count).toBe(own.length);
  });

  test('a page without a query recalls only the notes that name its path', async () => {
    const own = [
      ['www', 'https://www.example.com/docs/intro'],
      ['nowww', '[Intro](https://example.com/docs/intro)'],
    ] as const;
    const res = await serviceAnswering([...unrelated, ...own]).urlSearch(
      new URL('https://www.example.com/docs/intro'),
    );
    expect(res.response.blocks.map((b: any) => b.uuid)).toEqual(own.map(([id]) => id));
  });

  test('a path with an unpaired parenthesis matches the form a clip writes', async () => {
    const page = new URL('https://en.wikipedia.org/wiki/Foo_(bar');
    const own = [['clip', `[Foo](https://${storedHostPath(page)})`]] as const;
    const res = await serviceAnswering([...unrelated, ...own]).urlSearch(page);
    expect(res.response.blocks.map((b: any) => b.uuid)).toEqual(['clip']);
  });
});
