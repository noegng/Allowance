import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScanner } from '../scanner.mjs';

// Fake chain: logs at given blocks, head configurable, counts calls.
function fakeChain({ head, logBlocks, delay = 0 }) {
  const calls = { getLogs: [], getHead: 0, getBlockTime: 0 };
  const chain = {
    head,
    calls,
    getHead: async () => { calls.getHead++; return chain.head; },
    getLogs: async (from, to) => {
      calls.getLogs.push([from, to]);
      if (delay) await new Promise((r) => setTimeout(r, delay));
      return logBlocks.filter((b) => b >= from && b <= to).map((b) => ({ blockNumber: b, transactionHash: `0xtx${b}`, index: 0 }));
    },
    getBlockTime: async (b) => { calls.getBlockTime++; return 1_000_000 + b; },
  };
  return chain;
}
const decode = (l) => ({ name: 'InvoiceDecision', block: l.blockNumber, tx: l.transactionHash });

function memStore(initial = null) {
  const s = { data: initial, saves: 0 };
  return { s, load: () => s.data, save: (d) => { s.saves++; s.data = structuredClone(d); } };
}

test('scans every page from fromBlock to head, newest event first, with block times', async () => {
  const c = fakeChain({ head: 3500, logBlocks: [100, 1500, 3400] });
  const sc = createScanner({ fromBlock: 1, pageSize: 1000, ...c, decode });
  await sc.refresh();
  assert.deepEqual(sc.recent().map((e) => e.block), [3400, 1500, 100]);
  assert.equal(sc.recent()[0].time, 1_003_400);
  const covered = c.calls.getLogs.sort((a, b) => a[0] - b[0]);
  assert.deepEqual(covered, [[1, 1000], [1001, 2000], [2001, 3000], [3001, 3500]]);
});

test('concurrent refresh calls share one scan (no duplicate events)', async () => {
  const c = fakeChain({ head: 5000, logBlocks: [10, 4000], delay: 5 });
  const sc = createScanner({ fromBlock: 1, pageSize: 1000, ...c, decode });
  await Promise.all([sc.refresh(), sc.refresh(), sc.refresh()]);
  assert.equal(c.calls.getLogs.length, 5);
  assert.equal(sc.recent().length, 2);
});

test('recent() answers immediately with what is cached while a scan is running', async () => {
  const c = fakeChain({ head: 2000, logBlocks: [5], delay: 20 });
  const sc = createScanner({ fromBlock: 1, pageSize: 1000, ...c, decode });
  const p = sc.refresh();
  assert.deepEqual(sc.recent(), []);
  await p;
  assert.equal(sc.recent().length, 1);
});

test('a later refresh only scans new blocks', async () => {
  const c = fakeChain({ head: 2000, logBlocks: [5, 2500] });
  const sc = createScanner({ fromBlock: 1, pageSize: 1000, ...c, decode });
  await sc.refresh();
  c.calls.getLogs.length = 0;
  c.head = 2600;
  await sc.refresh();
  assert.deepEqual(c.calls.getLogs, [[2001, 2600]]);
  assert.deepEqual(sc.recent().map((e) => e.block), [2500, 5]);
});

test('progress is saved and a new scanner resumes from it (no rescan after restart)', async () => {
  const store = memStore();
  const c1 = fakeChain({ head: 3000, logBlocks: [42] });
  await createScanner({ fromBlock: 1, pageSize: 1000, ...c1, decode, ...store }).refresh();
  assert.ok(store.s.saves >= 1);

  const c2 = fakeChain({ head: 3100, logBlocks: [42, 3050] });
  const sc2 = createScanner({ fromBlock: 1, pageSize: 1000, ...c2, decode, ...store });
  assert.equal(sc2.recent().length, 1, 'cached events are served before any scan');
  await sc2.refresh();
  assert.deepEqual(c2.calls.getLogs, [[3001, 3100]]);
  assert.deepEqual(sc2.recent().map((e) => e.block), [3050, 42]);
});

test('a cache made for another account or deploy block is ignored', async () => {
  const store = memStore({ key: 'other', scanned: 9999, events: [{ block: 1, tx: '0xold', logIndex: 0 }] });
  const c = fakeChain({ head: 1000, logBlocks: [] });
  const sc = createScanner({ key: 'mine', fromBlock: 1, pageSize: 1000, ...c, decode, ...store });
  assert.deepEqual(sc.recent(), []);
  await sc.refresh();
  assert.deepEqual(c.calls.getLogs, [[1, 1000]]);
});

test('a failed page does not advance past it; the next refresh retries it', async () => {
  const c = fakeChain({ head: 3000, logBlocks: [500, 2500] });
  const real = c.getLogs;
  let fail = true;
  c.getLogs = async (from, to) => { if (from === 1001 && fail) throw new Error('rpc down'); return real(from, to); };
  const sc = createScanner({ fromBlock: 1, pageSize: 1000, ...c, decode });
  await assert.rejects(sc.refresh(), /rpc down/);
  assert.deepEqual(sc.recent().map((e) => e.block), [500], 'only pages before the failure are committed');
  fail = false;
  await sc.refresh();
  assert.deepEqual(sc.recent().map((e) => e.block), [2500, 500]);
});

test('undecodable logs are skipped', async () => {
  const c = fakeChain({ head: 100, logBlocks: [1, 2] });
  const sc = createScanner({ fromBlock: 1, pageSize: 1000, ...c, decode: (l) => (l.blockNumber === 1 ? null : decode(l)) });
  await sc.refresh();
  assert.deepEqual(sc.recent().map((e) => e.block), [2]);
});

test('progress is saved only when something changed', async () => {
  const store = memStore();
  const c = fakeChain({ head: 2000, logBlocks: [5] });
  const sc = createScanner({ fromBlock: 1, pageSize: 1000, ...c, decode, ...store });
  await sc.refresh();
  const after = store.s.saves;
  await sc.refresh();
  await sc.refresh();
  assert.equal(store.s.saves, after, 'no new blocks: no write');
  c.head = 2100;
  await sc.refresh();
  assert.equal(store.s.saves, after + 1);
});

test('a failing save is reported once, not on every refresh', async () => {
  const errors = [];
  const orig = console.error; console.error = (...a) => errors.push(a.join(' '));
  try {
    const c = fakeChain({ head: 1000, logBlocks: [] });
    const sc = createScanner({ fromBlock: 1, pageSize: 100, ...c, decode, save: () => { throw new Error('EROFS'); } });
    await sc.refresh();
    c.head = 2000;
    await sc.refresh();
  } finally { console.error = orig; }
  assert.equal(errors.length, 1);
  assert.match(errors[0], /EROFS/);
});
