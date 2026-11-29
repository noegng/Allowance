import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseUsd, formatUsd, initPlan, runInit, createKeys, loadKeys } from '../core.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'allowance-'));

test('parseUsd turns dollars into tUSD8 base units (6 decimals)', () => {
  assert.equal(parseUsd('0.10'), 100_000n);
  assert.equal(parseUsd('1'), 1_000_000n);
  assert.equal(parseUsd('0.000001'), 1n);
  assert.throws(() => parseUsd('-1'));
  assert.throws(() => parseUsd('abc'));
  assert.throws(() => parseUsd('0.0000001'));
  assert.equal(formatUsd(150_000n), '0.15');
});

test('initPlan: deploy, policy, one ALLOW_SUPPLIER per supplier, then the agent session', () => {
  const p = initPlan({ per: '0.10', daily: '0.50', total: '1', suppliers: ['0', '7'], agent: '0x00000000000000000000000000000000000000aa', validUntil: 123 });
  assert.deepEqual(p.map((s) => s.id), ['deploy', 'policy', 'supplier:0', 'supplier:7', 'session']);
  assert.deepEqual(p[1].args, ['100000', '500000', '1000000']);
  assert.deepEqual(p[2].args, ['0', 'true']);
  assert.deepEqual(p[4].args, ['0x00000000000000000000000000000000000000aa', '123']);
});

test('initPlan refuses limits that cannot work (per-invoice above daily, daily above total)', () => {
  assert.throws(() => initPlan({ per: '1', daily: '0.5', total: '2', suppliers: ['0'] }), /per-invoice/);
  assert.throws(() => initPlan({ per: '0.1', daily: '3', total: '2', suppliers: ['0'] }), /daily/);
  assert.throws(() => initPlan({ per: '0.1', daily: '1', total: '2', suppliers: [] }), /supplier/);
});

test('createKeys writes three keys readable by the owner only, and never overwrites', () => {
  const dir = join(tmp(), 'default');
  const k = createKeys(dir);
  for (const f of ['owner.json', 'owner-pq.json', 'agent.json']) {
    assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
  }
  assert.match(k.owner.address, /^0x[0-9a-fA-F]{40}$/);
  assert.match(k.pq.keyHash, /^0x[0-9a-f]{64}$/);
  assert.notEqual(k.owner.address, k.agent.address);
  assert.throws(() => createKeys(dir), /already/);
  assert.equal(loadKeys(dir).agent.address, k.agent.address);
});

function fakeChain({ gas = 10n ** 18n } = {}) {
  const calls = [];
  return {
    calls,
    balance: async () => gas,
    deploy: async () => { calls.push('deploy'); return { address: '0x00000000000000000000000000000000000000c0', hash: '0xd' }; },
    ownerOp: async (account, kind, args) => { calls.push(`${kind}:${args.join(',')}`); return { hash: '0x1', status: 1 }; },
  };
}

test('runInit runs every step once, in order, and records the account', async () => {
  const dir = join(tmp(), 'acct');
  const chain = fakeChain();
  const st = await runInit({ dir, chain, opts: { per: '0.10', daily: '0.50', total: '1', suppliers: ['0'] }, log: () => {} });
  assert.equal(st.account, '0x00000000000000000000000000000000000000c0');
  assert.equal(chain.calls[0], 'deploy');
  assert.equal(chain.calls[1], 'SET_POLICY:100000,500000,1000000');
  assert.equal(chain.calls[2], 'ALLOW_SUPPLIER:0,true');
  assert.match(chain.calls[3], /^OPEN_SESSION:0x[0-9a-fA-F]{40},\d+$/);
  const saved = JSON.parse(readFileSync(join(dir, 'account.json'), 'utf8'));
  assert.deepEqual(saved.done, ['deploy', 'policy', 'supplier:0', 'session']);
  assert.ok(!JSON.stringify(saved).includes(loadKeys(dir).owner.privateKey), 'no private key in account.json');
});

test('runInit resumes after a failure without redeploying or repeating steps', async () => {
  const dir = join(tmp(), 'acct');
  const chain = fakeChain();
  const boom = chain.ownerOp;
  let n = 0;
  chain.ownerOp = async (...a) => { if (++n === 2) throw new Error('rpc down'); return boom(...a); };
  await assert.rejects(runInit({ dir, chain, opts: { per: '0.1', daily: '0.5', total: '1', suppliers: ['0'] }, log: () => {} }), /rpc down/);
  chain.ownerOp = boom;
  await runInit({ dir, chain, opts: { per: '0.1', daily: '0.5', total: '1', suppliers: ['0'] }, log: () => {} });
  assert.equal(chain.calls.filter((c) => c === 'deploy').length, 1);
  assert.equal(chain.calls.filter((c) => c.startsWith('SET_POLICY')).length, 1);
  assert.equal(chain.calls.filter((c) => c.startsWith('OPEN_SESSION')).length, 1);
});

test('runInit waits for gas from the faucet before deploying, and says where to get it', async () => {
  const dir = join(tmp(), 'acct');
  const chain = fakeChain();
  let polls = 0;
  chain.balance = async () => (++polls < 3 ? 0n : 10n ** 18n);
  const lines = [];
  await runInit({ dir, chain, opts: { per: '0.1', daily: '0.5', total: '1', suppliers: ['0'] }, log: (l) => lines.push(l), pollMs: 1 });
  assert.ok(lines.some((l) => l.includes('faucet.qday.info')));
  assert.equal(chain.calls[0], 'deploy');
});

test('runInit with noWait stops before any transaction when there is no gas', async () => {
  const dir = join(tmp(), 'acct');
  const chain = fakeChain({ gas: 0n });
  await assert.rejects(runInit({ dir, chain, opts: { per: '0.1', daily: '0.5', total: '1', suppliers: ['0'] }, log: () => {}, noWait: true }), /tQDAY/);
  assert.equal(chain.calls.length, 0);
  assert.ok(existsSync(join(dir, 'owner.json')), 'keys kept so the user can fund that address and rerun');
});

test('pendingIds: the contract numbers queued payments from 1 to nextPending included', async () => {
  const { pendingIds } = await import('../core.mjs');
  assert.deepEqual(pendingIds(0n), []);
  assert.deepEqual(pendingIds(3n), [1n, 2n, 3n]);
});
