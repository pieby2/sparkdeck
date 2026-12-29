import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, watch: null } });
after(() => server.close());
const { solveGrid, tapGrid } = await server.ssrLoadModule('/src/engine/grid.ts');
const { SEED_CARDS, generateSparkFeed, makeLogicGridCard, verifyAndRepairCard } =
  await server.ssrLoadModule('/src/engine/contentEngine.ts');
const params = {
  selectedInterests: ['space'], customTopic: '', userElo: 1200,
  seenIds: new Set(), recentPrompts: [],
  settings: { provider: 'gemini', apiKey: '', useWikipediaForCustom: false },
};

test('all seed cards pass the browser verifier', () => {
  for (const c of SEED_CARDS) assert.ok(verifyAndRepairCard(c).passed, c.id);
});

test('hints solve every difficulty at par and recover after a detour', () => {
  for (const elo of [1000, 1200, 1300, 1500]) {
    const c = makeLogicGridCard('space', elo, 1);
    const size = c.gridSize;
    assert.equal(solveGrid(c.initialBoard, size).length, c.scrambleMoves);
    for (let board of [c.initialBoard, tapGrid(c.initialBoard, size, 0)]) {
      for (const move of solveGrid(board, size)) board = tapGrid(board, size, move);
      assert.ok(board.every(v => v === 1));
    }
    assert.equal(verifyAndRepairCard({ ...c, initialBoard: [] }).passed, false);
    assert.equal(verifyAndRepairCard({ ...c, scrambleMoves: 0 }).passed, false);
  }
});

test('reject malformed fields, unsafe links and injected order items', () => {
  const c = SEED_CARDS.find(x => x.format === 'order');
  for (const draft of [null, { ...c, sourceUrl: 'javascript:void(0)' },
    { ...c, items: ['a', 'b', 'c', '<script>'] }, { ...c, prompt: {} }]) {
    assert.equal(verifyAndRepairCard(draft).passed, false);
  }
});

test('invalid live batch falls back to seeds and keeps key out of URL', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ cards: Array(12).fill(null) }) }] } }],
  }));
  const { cards, trace } = await generateSparkFeed({
    ...params, settings: { ...params.settings, apiKey: 'test-key' },
  });
  const [url, init] = mock.mock.calls[0].arguments;
  assert.ok(!url.includes('test-key'));
  assert.equal(init.headers['x-goog-api-key'], 'test-key');
  assert.equal(trace.stage3Rejected, 12);
  assert.equal(trace.mode, 'instant');
  assert.equal(cards.length, 10);
  assert.ok(cards.some(c => c.origin === 'seed'));
});

test('review fills short feeds only after fresh cards', async () => {
  const seeds = SEED_CARDS.filter(c => c.domain === 'space');
  const seenIds = new Set(seeds.slice(1).map(c => c.id));
  const { cards } = await generateSparkFeed({ ...params, seenIds });
  assert.equal(cards.length, 10);
  assert.equal(new Set(cards.map(c => c.id)).size, 10);
  assert.ok(cards.some(c => c.id === seeds[0].id));
  const firstReview = cards.findIndex(c => seenIds.has(c.id));
  assert.ok(firstReview > 0 && cards.slice(firstReview).every(c => seenIds.has(c.id)));
});
