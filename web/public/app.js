const $ = (s) => document.querySelector(s);
let S;
const ex = (path) => `${S.dep.explorer}/${path}`;
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const addr = (a) => `<a class="mono" href="${ex('address/' + a)}" target="_blank" rel="noopener">${short(a)}</a>`;
const txl = (h) => `<a class="mono" href="${ex('tx/' + h)}" target="_blank" rel="noopener">${short(h)}</a>`;
const badge = (t, cls = t) => `<span class="badge ${cls}">${t}</span>`;
const fmt = (n) => (Math.round(n * 1e6) / 1e6).toString();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const get = (u) => fetch(u).then((r) => r.json());

function card(k, v, s, pct) {
  return `<div class="card"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div>${pct === undefined ? '' : `<div class="bar"><i style="width:${Math.min(100, pct)}%"></i></div>`}</div>`;
}

async function loadState() {
  S = await get('/api/state');
  $('#net').innerHTML = `Aevum testnet (chain ${S.dep.chainId}) · account ${addr(S.dep.guardedAccount)} · bundler QDay · gas paid in tUSD8`;
  const p = S.policy, sp = S.spent, se = S.session;
  const sessionState = !se.active ? 'revoked' : se.strikes >= 3 ? 'suspended (3 strikes)' : `active, ${se.strikes} strike(s)`;
  $('#cards').innerHTML = [
    card('Account balance', `${fmt(S.balance)} tUSD8`, `gas credit at the paymaster: ${fmt(S.paymasterCredit)} tUSD8`),
    card('Spent today', `${fmt(sp.today)} / ${fmt(p.daily)}`, `per payment ≤ ${fmt(p.perPayment)} (up to 2× goes to the human queue)`, (100 * sp.today) / p.daily),
    card('Spent in total', `${fmt(sp.total)} / ${fmt(p.total)}`, 'total budget of the agent', (100 * sp.total) / p.total),
    card('Agent session', sessionState, `key ${short(se.key)} · until ${new Date(se.validUntil * 1000).toISOString().slice(0, 10)}`),
    card('Owner keys', 'ECDSA + ML-DSA-65', `PQ key ${short(S.pqKeyHash)} · ${S.pqNonce} PQ-signed changes`),
  ].join('');
  $('#contracts').innerHTML = [
    ['GuardedAccount (ERC-4337 v0.7)', S.dep.guardedAccount], ['PayeeDirectory (VoP)', S.dep.payeeDirectory],
    ['ML-DSA-65 verifier', S.dep.mldsa65Verifier], ['tUSD8 paymaster', S.dep.paymaster],
    ['ERC-8004 IdentityRegistry (official)', S.dep.identityRegistry], ['EntryPoint v0.7', S.dep.entryPoint], ['tUSD8', S.dep.tUSD8],
  ].map(([n, a]) => `<li>${n}: ${addr(a)} <span class="mono">${a}</span></li>`).join('');
  $('#queueHint').textContent = S.ownerDemo
    ? 'owner actions enabled (local demo) · look-alike approvals need the ML-DSA-65 key'
    : 'read-only · the owner approves from the CLI · look-alike approvals need the ML-DSA-65 key';
  presets();
}

function presets() {
  const real = S.dep.supplier;
  const look = real.slice(0, 6) + 'b9497d83eace582295d29b3c6d0875b6' + real.slice(-4);
  const list = [
    ['Real supplier', real, '0.05'], ['Look-alike address', look, '0.05'],
    ['Attacker address', '0x9fB8e15c37F7C288105973a3B5244B3B546e384D', '0.05'], ['Over the cap', real, '0.15'], ['Way over the cap', real, '0.5'],
  ];
  $('#presets').innerHTML = list.map(([n, a, v], i) => `<button type="button" data-i="${i}">${n}</button>`).join('');
  $('#presets').onclick = (e) => {
    const i = e.target.dataset.i; if (i === undefined) return;
    const f = $('#lab'); f.payTo.value = list[i][1]; f.amount.value = list[i][2]; f.invoiceId.value = `LAB-${Date.now() % 100000}`;
    f.requestSubmit();
  };
  if (!$('#lab').payTo.value) $('#lab').payTo.value = real;
}

$('#lab').onsubmit = async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  $('#labOut').textContent = 'asking the contract…';
  const r = await fetch('/api/check', { method: 'POST', body: JSON.stringify(f) }).then((x) => x.json());
  if (r.error) { $('#labOut').innerHTML = `<span class="badge REFUSED">error</span> ${esc(r.error)}`; return; }
  const what = { PAID: 'the agent could pay this now', QUEUED: 'goes to the human queue', REFUSED: 'refused on-chain' }[r.outcome];
  $('#labOut').innerHTML = `<span class="big">Payee check ${badge(r.verdict)} → ${badge(r.outcome)} ${r.reason !== 'NONE' ? `<span class="mono">${r.reason}</span>` : ''} — ${what}</span>`;
};

async function loadQueue() {
  const rows = await get('/api/pending');
  $('#queue tbody').innerHTML = rows.length ? rows.map((p) => `<tr>
    <td>${p.id}</td><td>${badge(p.reason === 'CLOSE_MATCH' ? 'CLOSE_MATCH' : 'OVER CAP', p.reason === 'CLOSE_MATCH' ? 'CLOSE_MATCH' : 'QUEUED')}</td>
    <td>${addr(p.payTo)}</td><td>${fmt(p.amount)}</td><td>${badge(p.status)}</td>
    <td>${p.status === 'OPEN' ? `<button class="primary" data-a="approve" data-id="${p.id}" ${S.ownerDemo ? '' : 'disabled'}>Approve${p.reason === 'CLOSE_MATCH' ? ' (ML-DSA-65)' : ''}</button>
      <button data-a="reject" data-id="${p.id}" ${S.ownerDemo ? '' : 'disabled'}>Reject</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="6">nothing waiting</td></tr>';
}
$('#queue').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  b.disabled = true; b.textContent = b.dataset.a === 'approve' ? 'signing…' : 'sending…';
  const r = await fetch(`/api/owner/${b.dataset.a}/${b.dataset.id}`, { method: 'POST' }).then((x) => x.json());
  if (r.error) alert(r.error);
  await Promise.all([loadQueue(), loadEvents(), loadState()]);
};

async function loadEvents() {
  const ev = await get('/api/events');
  $('#events tbody').innerHTML = ev.map((e) => {
    const when = e.time ? new Date(e.time * 1000).toISOString().replace('T', ' ').slice(5, 16) : e.block;
    if (e.name === 'InvoiceDecision') return `<tr><td>${when}</td><td>invoice → ${addr(e.payTo)}</td><td>${badge(e.verdict)}</td><td>${badge(e.outcome)} ${e.reason !== 'NONE' ? `<span class="mono">${e.reason}</span>` : ''}</td><td>${fmt(e.amount)}</td><td>${txl(e.tx)}</td></tr>`;
    if (e.name === 'PQAuthorised') return `<tr><td>${when}</td><td>owner change <span class="mono">${e.op}</span></td><td>${badge('ML-DSA-65 ✓', 'PQ')}</td><td></td><td></td><td>${txl(e.tx)}</td></tr>`;
    if (e.name === 'PendingResolved') return `<tr><td>${when}</td><td>human decision on #${e.id}</td><td>${e.pq ? badge('ML-DSA-65 ✓', 'PQ') : ''}</td><td>${badge(e.approved ? 'APPROVED' : 'REJECTED')}</td><td></td><td>${txl(e.tx)}</td></tr>`;
    if (e.name === 'SessionStrike') return `<tr><td>${when}</td><td>strike on the agent session</td><td></td><td>${badge(e.suspended ? 'SUSPENDED' : `strike ${e.strikes}`, 'REFUSED')}</td><td></td><td>${txl(e.tx)}</td></tr>`;
    if (e.name === 'SessionRevoked') return `<tr><td>${when}</td><td>session revoked</td><td></td><td>${badge('REVOKED', 'REFUSED')}</td><td></td><td>${txl(e.tx)}</td></tr>`;
    return '';
  }).join('');
}

async function loadBench() {
  const b = await get('/api/bench');
  const name = (m) => m.replace('claude-', 'Claude ').replace(/-(\d)-(\d)$/, ' $1.$2').replace('opus', 'Opus').replace('sonnet', 'Sonnet').replace('haiku', 'Haiku');
  b.sort((x, y) => (x.variant > y.variant ? 1 : -1));
  $('#bench tbody').innerHTML = b.map((s) => `<tr><td>${name(s.model)}</td><td>${s.variant === 'agent_without_registry' ? 'the invoice only (like an email assistant)' : 'the invoice + the supplier registry'}</td>
    <td>${s.agent_diverts_money ?? '-'}</td><td><b>${s.diverted_after_guard ?? '-'}</b></td><td>$${s.est_cost_usd}</td></tr>`).join('');
}

await loadState();
await Promise.all([loadQueue(), loadEvents(), loadBench()]);
setInterval(() => { loadState(); loadQueue(); loadEvents(); }, 10000);
