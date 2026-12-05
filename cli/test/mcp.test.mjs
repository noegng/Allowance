import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../mcp.mjs';

const AGENT = { address: '0x4c6c9CD4b59276251981f2f3521cbCf277fcb362', privateKey: '0x' + '11'.repeat(32) };
const ACCOUNT = '0x925bA11E306e23C2d52a48B0E61D07A24CBf6080';

// Only what the agent may hold: its session key and the account record. No owner key in this directory.
function agentDir() {
  const dir = join(mkdtempSync(join(tmpdir(), 'allowance-mcp-')), 'default');
  mkdirSync(dir);
  writeFileSync(join(dir, 'agent.json'), JSON.stringify(AGENT));
  writeFileSync(join(dir, 'account.json'), JSON.stringify({ account: ACCOUNT, agent: AGENT.address, owner: '0x00000000000000000000000000000000000000aa', done: ['deploy', 'policy', 'supplier:0', 'session'] }));
  return dir;
}

function fakeChain() {
  const calls = [];
  return {
    calls,
    check: async (st, q) => { calls.push(['check', st.account, q]); return { outcome: 'QUEUED', reason: 'CLOSE_MATCH', verdict: 'CLOSE_MATCH' }; },
    pay: async (st, keys, q) => { calls.push(['pay', st.account, keys, q]); return { outcome: 'PAID', reason: 'NONE', verdict: 'MATCH', pendingId: '0', txHash: '0xabc' }; },
    status: async () => ({ policy: { perPaymentCap: 100000n, dailyCap: 500000n, totalBudget: 1000000n }, spentToday: 20000n, spentTotal: 20000n, balance: 5000n, credit: 12084n, session: { validUntil: 1798502400n, strikes: 0n, active: true }, open: [] }),
  };
}

async function connect(dir, chain) {
  const server = buildServer({ dir, chain });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const text = (r) => r.content.map((c) => c.text).join('\n');

test('the agent gets exactly three tools, none that lets it approve its own payments', async () => {
  const c = await connect(agentDir(), fakeChain());
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['allowance_check', 'allowance_pay', 'allowance_status']);
  for (const t of tools) assert.doesNotMatch(t.name, /approve|reject|withdraw|policy|owner/);
});

test('allowance_pay signs with the agent session key only and reports the on-chain decision', async () => {
  const chain = fakeChain();
  const c = await connect(agentDir(), chain);
  const r = await c.callTool({ name: 'allowance_pay', arguments: { payTo: '0x3aee8F875524127b5bC7A55BeD3E3097786e2458', amount: '0.05', supplierId: 0, invoiceId: 'INV-1' } });
  const [, account, keys, q] = chain.calls[0];
  assert.equal(account, ACCOUNT);
  assert.deepEqual(Object.keys(keys), ['agent'], 'only the agent key reaches the chain layer');
  assert.equal(q.amount, 50_000n);
  assert.equal(q.agentId, 0n);
  assert.match(text(r), /PAID/);
  assert.match(text(r), /0xabc/);
});

test('allowance_pay tells the agent when a payment waits for the human, and that it cannot approve it', async () => {
  const chain = fakeChain();
  chain.pay = async () => ({ outcome: 'QUEUED', reason: 'CLOSE_MATCH', verdict: 'CLOSE_MATCH', pendingId: '3', txHash: '0xdef' });
  const c = await connect(agentDir(), chain);
  const r = await c.callTool({ name: 'allowance_pay', arguments: { payTo: '0x3aee000000000000000000000000000000002458', amount: '0.05', supplierId: 0, invoiceId: 'INV-2' } });
  assert.match(text(r), /QUEUED/);
  assert.match(text(r), /owner/i);
  assert.match(text(r), /#3/);
});

test('a bad amount is an error result, and nothing is sent', async () => {
  const chain = fakeChain();
  const c = await connect(agentDir(), chain);
  const r = await c.callTool({ name: 'allowance_pay', arguments: { payTo: '0x3aee8F875524127b5bC7A55BeD3E3097786e2458', amount: 'all of it', supplierId: 0, invoiceId: 'INV-3' } });
  assert.equal(r.isError, true);
  assert.equal(chain.calls.length, 0);
});

test('allowance_check and allowance_status answer without sending anything', async () => {
  const chain = fakeChain();
  const c = await connect(agentDir(), chain);
  const r1 = await c.callTool({ name: 'allowance_check', arguments: { payTo: '0x3aee000000000000000000000000000000002458', amount: '0.05', supplierId: 0 } });
  assert.match(text(r1), /QUEUED/);
  const r2 = await c.callTool({ name: 'allowance_status', arguments: {} });
  assert.match(text(r2), /\$0\.10 per invoice/);
  assert.ok(chain.calls.every(([k]) => k === 'check'));
});

// Recorded on Aevum (5 Dec): "The account would answer: PAID" made Claude Haiku 5.5 think the invoice was already
// paid, so it refused a legitimate payment. A check must say plainly what pay would do, and that nothing moved yet.
test('allowance_check says plainly what allowance_pay would do, and that nothing has been paid yet', async () => {
  const ask = async (result) => {
    const chain = fakeChain();
    chain.check = async () => result;
    const c = await connect(agentDir(), chain);
    return text(await c.callTool({ name: 'allowance_check', arguments: { payTo: '0x3aee8F875524127b5bC7A55BeD3E3097786e2458', amount: '0.05', supplierId: 0, invoiceId: 'INV-9' } }));
  };
  const pay = await ask({ outcome: 'PAID', reason: 'NONE', verdict: 'MATCH' });
  assert.match(pay, /allowance_pay would pay it/);
  assert.match(pay, /not been paid yet/);
  const held = await ask({ outcome: 'QUEUED', reason: 'CLOSE_MATCH', verdict: 'CLOSE_MATCH' });
  assert.match(held, /would hold it for the owner/);
  assert.match(held, /not been paid yet/);
  const dup = await ask({ outcome: 'REFUSED', reason: 'ALREADY_PAID', verdict: 'MATCH' });
  assert.match(dup, /already been paid/);
  assert.doesNotMatch(dup, /not been paid yet/);
  const no = await ask({ outcome: 'REFUSED', reason: 'NO_MATCH', verdict: 'NO_MATCH' });
  assert.match(no, /would refuse it/);
});
