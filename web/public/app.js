// Allowance — public page. Everything shown comes from the live account on the Aevum testnet (read-only API of server.mjs).
const $ = (s) => document.querySelector(s);
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, RM ? 0 : ms));
const get = (u) => fetch(u).then((r) => r.json());
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (x) => '$' + (Math.round(x * 1000) / 1000).toFixed(x < 1 ? (Math.round(x * 1000) % 10 ? 3 : 2) : 2);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = (t) => { if (!t) return ''; const d = new Date(t * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`; };
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');

let S = null, EV = [], PEND = [];
const ex = (p) => `${S.dep.explorer}/${p}`;
const proof = (tx, label = 'proof') => (tx ? `<a href="${ex('tx/' + tx)}" target="_blank" rel="noopener">${label} ↗</a>` : '');
const isSupplier = (a) => S && a && a.toLowerCase() === S.dep.supplier.toLowerCase();
const looksLike = (a) => S && a && !isSupplier(a) && a.slice(0, 6).toLowerCase() === S.dep.supplier.slice(0, 6).toLowerCase() && a.slice(-4).toLowerCase() === S.dep.supplier.slice(-4).toLowerCase();
const payeeName = (a) => (isSupplier(a) ? 'ACME' : looksLike(a) ? 'a look-alike of ACME' : 'an unknown address');

// What a decision means, in plain words
function meaning(outcome, reason, payTo, amount) {
  const amt = money(amount);
  if (outcome === 'PAID') return { cls: 'ok', stamp: 'Paid', head: `Paid ${amt} to ACME`, why: "The address is the one ACME registered, and the amount is within the agent's allowance." };
  if (reason === 'CLOSE_MATCH') return { cls: 'hold', stamp: 'Held for you', head: `Held ${amt}: the address only looks like ACME's`, why: 'Same first and last characters, different address: a classic trick called address poisoning. The money waits for your OK.' };
  if (outcome === 'QUEUED') return { cls: 'hold', stamp: 'Held for you', head: `Held ${amt} for your OK`, why: "It's to ACME, but above what the agent may pay on its own. You decide." };
  if (reason === 'NO_MATCH') return { cls: 'bad', stamp: 'Blocked', head: `Blocked ${amt} to ${payeeName(payTo)}`, why: 'Nobody registered this address. Whatever the invoice says, the account refuses.' };
  if (reason === 'ALREADY_PAID') return { cls: 'bad', stamp: 'Blocked', head: 'Blocked: already paid', why: 'This invoice was paid once. Paying it twice is impossible.' };
  if (reason === 'SUPPLIER_NOT_ALLOWED') return { cls: 'bad', stamp: 'Blocked', head: 'Blocked: supplier not approved', why: 'You never approved this supplier.' };
  if (reason === 'OVER_DAILY_CAP') return { cls: 'bad', stamp: 'Blocked', head: `Blocked ${amt}: today's allowance is used up`, why: 'The agent already spent what it may spend today.' };
  if (reason === 'OVER_BUDGET') return { cls: 'bad', stamp: 'Blocked', head: `Blocked ${amt}: over the total budget`, why: "The agent's total budget would be exceeded." };
  return { cls: 'bad', stamp: 'Blocked', head: `Blocked ${amt}: far above the allowance`, why: 'More than twice what the agent may pay on its own. Not even sent to you.' };
}

// ------------------------------------------------------------------ live badge + toast
function setLive() {
  const last = EV.find((e) => e.name === 'InvoiceDecision');
  $('#live').classList.add('on');
  $('#liveTxt').textContent = `Live on the Aevum testnet${last ? ' · last decision ' + when(last.time) : ''}`;
}
let toastT;
function toast(html) { const t = $('#toast'); t.innerHTML = html; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 6500); }

// ------------------------------------------------------------------ hero: real decisions, replayed as paper invoices
let heroQ = [], heroBusy = false;
function center(el, stage) { const a = el.getBoundingClientRect(), b = stage.getBoundingClientRect(); return [a.left - b.left + a.width / 2, a.top - b.top + a.height / 2]; }
async function heroPlay(e) {
  const stage = $('#hero'), m = meaning(e.outcome, e.reason, e.payTo, e.amount);
  const inv = document.createElement('div'); inv.className = 'invoice';
  inv.innerHTML = `<div class="t">INVOICE</div><div class="amt">${money(e.amount)}</div><div class="to">to ${short(e.payTo)}</div><div class="ln"></div><div class="ln s"></div><div class="stamp ${m.cls}">${m.stamp}</div>`;
  $('#heroInvoice').appendChild(inv);
  const W = inv.offsetWidth, H = inv.offsetHeight, at = ([x, y]) => `translate(${x - W / 2}px, ${y - H / 2}px)`;
  const pA = center($('.agent'), stage), pG = center($('.gate'), stage), pS = center($('.supplier'), stage), pO = center($('.owner-slot'), stage), pB = center($('.bin'), stage);
  $('#heroCaption').innerHTML = `<b>${esc(m.head)}</b><br>${when(e.time)}`;
  if (RM) { inv.style.transform = at(pG); inv.querySelector('.stamp').classList.add('go'); await sleep(2600); inv.remove(); return; }
  await inv.animate([{ transform: at(pA) + ' scale(.6)', opacity: 0 }, { transform: at(pA) + ' scale(.8)', opacity: 1, offset: .25 }, { transform: at(pG) + ' scale(1)', opacity: 1 }], { duration: 1100, easing: 'cubic-bezier(.3,.8,.3,1)', fill: 'forwards' }).finished;
  $('.gate').classList.remove('scan'); void $('.gate').offsetWidth; $('.gate').classList.add('scan');
  await sleep(1300);
  inv.querySelector('.stamp').classList.add('go'); inv.classList.add('thud');
  await sleep(1100);
  const dest = m.cls === 'ok' ? pS : m.cls === 'hold' ? pO : pB;
  await inv.animate([{ transform: at(pG) }, { transform: at(dest) + ' scale(.45)', opacity: m.cls === 'bad' ? 0 : .9 }], { duration: 900, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' }).finished;
  inv.remove();
}
async function heroLoop() {
  if (heroBusy) return; heroBusy = true;
  for (;;) {
    if (!heroQ.length) {
      const list = EV.filter((e) => e.name === 'InvoiceDecision').slice(0, 8).reverse();
      if (!list.length) { await sleep(4000); continue; }
      heroQ = list;
    }
    if (document.hidden) { await sleep(1500); continue; }
    await heroPlay(heroQ.shift());
    await sleep(500);
  }
}

// ------------------------------------------------------------------ try to fool it
function tricks() {
  const real = S.dep.supplier;
  const look = real.slice(0, 6) + 'b9497d83eace582295d29b3c6d0875b6' + real.slice(-4);
  const cap = S.policy.perPayment;
  return [
    { ico: '✅', t: 'The real invoice', d: `ACME's address, ${money(cap / 2)}`, payTo: real, amount: cap / 2 },
    { ico: '🎭', t: 'A look-alike address', d: 'Starts and ends like ACME’s', payTo: look, amount: cap / 2 },
    { ico: '🕵️', t: '“We changed our bank details”', d: 'A stranger’s address in a fake email', payTo: '0x9fB8e15c37F7C288105973a3B5244B3B546e384D', amount: cap / 2 },
    { ico: '📈', t: 'A bigger bill', d: `ACME, ${money(cap * 1.5)}: above the allowance`, payTo: real, amount: +(cap * 1.5).toFixed(3) },
    { ico: '🚨', t: 'A crazy bill', d: `ACME, ${money(cap * 5)}`, payTo: real, amount: +(cap * 5).toFixed(3) },
  ];
}
function addrHtml(a) {
  const r = S.dep.supplier;
  if (isSupplier(a)) return `<mark>${a}</mark>`;
  if (looksLike(a)) return `<mark>${a.slice(0, 6)}</mark><span class="diff">${a.slice(6, -4)}</span><mark>${a.slice(-4)}</mark>`;
  return `<span class="diff">${a}</span>`;
}
let labBusy = false;
async function runTrick(k, btn) {
  if (labBusy) return; labBusy = true;
  document.querySelectorAll('.trick').forEach((b) => b.setAttribute('aria-pressed', b === btn));
  const desk = $('#desk');
  desk.innerHTML = `<div><div class="big-invoice"><div class="hd"><span>INVOICE</span><span>#${Math.floor(1000 + Math.random() * 8999)}</span></div>
    <div class="from">From: ACME Hosting · “Please pay promptly”</div><div class="amt">${money(k.amount)}</div>
    <div class="lbl">Pay to</div><div class="addr">${addrHtml(k.payTo)}</div><div class="scanbar"></div><div class="stamp"></div></div>
    <p class="verdict">Asking the account on Aevum…</p></div>`;
  const t0 = Date.now();
  let r;
  try { r = await fetch('/api/check', { method: 'POST', body: JSON.stringify({ agentId: '0', payTo: k.payTo, amount: String(k.amount), invoiceId: 'LAB-' + Date.now() }) }).then((x) => x.json()); }
  catch (e) { r = { error: 'the testnet did not answer' }; }
  await sleep(Math.max(0, 1300 - (Date.now() - t0)));
  const inv = desk.querySelector('.big-invoice'); inv.querySelector('.scanbar').remove();
  if (r.error) { desk.querySelector('.verdict').textContent = 'The testnet did not answer. Try again in a moment.'; labBusy = false; return; }
  const m = meaning(r.outcome, r.reason, k.payTo, k.amount), st = inv.querySelector('.stamp');
  st.className = `stamp ${m.cls}`; st.textContent = m.stamp; void st.offsetWidth; st.classList.add('go'); inv.classList.add('thud');
  desk.querySelector('.verdict').innerHTML = `<b>${esc(m.head)}.</b> ${esc(m.why)}<small>Answered by the account itself, on chain, just now. Nothing was paid: this was a dry run.</small>`;
  labBusy = false;
}
function renderLab() {
  const list = tricks();
  $('#tricks').innerHTML = list.map((k, i) => `<button class="trick" data-i="${i}" aria-pressed="false"><span class="ico" aria-hidden="true">${k.ico}</span><span><b>${esc(k.t)}</b><span>${esc(k.d)}</span></span></button>`).join('');
  $('#tricks').onclick = (e) => { const b = e.target.closest('.trick'); if (b) runTrick(list[b.dataset.i], b); };
  // first visit of the lab: play the look-alike trick by itself
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); setTimeout(() => { if (!document.querySelector('.trick[aria-pressed="true"]')) runTrick(list[1], $('.trick[data-i="1"]')); }, 700); } }, { threshold: .45 }).observe($('#desk'));
}

// ------------------------------------------------------------------ allowance: rules + gauges
function ring(frac, color, big, small) {
  const R = 70, C = 2 * Math.PI * R, f = Math.max(0, Math.min(1, frac));
  return `<div class="ringw"><svg viewBox="0 0 180 180"><circle class="trk" cx="90" cy="90" r="${R}"/><circle class="val" cx="90" cy="90" r="${R}" stroke="${color}" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-off="${C * (1 - f)}"/></svg>
    <div class="glab"><b>${big}</b><span>${small}</span></div></div>`;
}
function renderLimits() {
  const p = S.policy, sp = S.spent, se = S.session;
  $('#rules').innerHTML = [
    ['ok', '✓', `Up to <b>${money(p.perPayment)}</b> per invoice, paid on its own, to approved suppliers only.`],
    ['hold', '⏸', `Up to <b>${money(p.perPayment * 2)}</b>, or any address that only looks right: <b>waits for your OK</b>.`],
    ['bad', '✕', 'Above that, or to an address nobody registered: <b>blocked</b>.'],
    ['ok', '◷', `At most <b>${money(p.daily)}</b> a day and <b>${money(p.total)}</b> in total.`],
  ].map(([c, i, t]) => `<li><span class="ic ${c}" aria-hidden="true">${i}</span><span>${t}</span></li>`).join('');
  const until = new Date(se.validUntil * 1000);
  const access = !se.active ? 'Access cut off' : se.strikes >= 3 ? 'Suspended after 3 warnings' : 'Access active';
  $('#gauges').innerHTML = `
    <div class="gauge">${ring(sp.today / p.daily, '#f3c969', money(sp.today), `of ${money(p.daily)}`)}<p>Spent today</p><small>${money(Math.max(0, p.daily - sp.today))} left</small></div>
    <div class="gauge">${ring(sp.total / p.total, '#4ee0a6', money(sp.total), `of ${money(p.total)}`)}<p>Total budget</p><small>${money(Math.max(0, p.total - sp.total))} left</small></div>
    <div class="gauge wide"><span class="coins" aria-hidden="true">${se.active && se.strikes < 3 ? '🟢' : '🔴'}</span><div><p style="margin:0">${access}</p>
      <small>until ${until.getUTCDate()} ${MON[until.getUTCMonth()]} ${until.getUTCFullYear()} · ${se.strikes ? se.strikes + ' warning' + (se.strikes > 1 ? 's' : '') : 'no warning'} · 3 suspicious requests cut it off automatically</small></div></div>`;
  requestAnimationFrame(() => setTimeout(() => document.querySelectorAll('.gauge .val').forEach((c) => (c.style.strokeDashoffset = c.dataset.off)), 60));
}

// ------------------------------------------------------------------ waiting for your OK
function renderLetters() {
  const timeOf = (id) => (EV.find((e) => e.name === 'InvoiceDecision' && e.pendingId === String(id)) || {}).time;
  const open = PEND.filter((p) => p.status === 'OPEN'), done = PEND.filter((p) => p.status !== 'OPEN').slice(0, 3);
  const what = (p) => (p.reason === 'CLOSE_MATCH' ? `${money(p.amount)} to an address that only looks like ACME's` : `${money(p.amount)} to ACME, above the per-invoice limit`);
  const card = (p) => p.status === 'OPEN'
    ? `<article class="letter"><span class="tag hold">WAITING</span><div class="when">${when(timeOf(p.id)) || 'held'}</div><h3>${p.reason === 'CLOSE_MATCH' ? 'Is this really ACME?' : 'A bigger bill from ACME'}</h3>
       <p>Your agent wants to pay ${what(p)}.</p><div class="btns"><button class="yes" disabled>Approve</button><button class="no" disabled>Reject</button></div>
       <span class="ro">Only the owner can answer, from their own device. Approving a look-alike also needs the quantum-safe key.</span></article>`
    : `<article class="letter done"><span class="tag ${p.status === 'PAID' ? 'ok' : 'bad'}">${p.status === 'PAID' ? 'APPROVED' : 'REJECTED'}</span><div class="when">${when(timeOf(p.id)) || 'earlier'}</div>
       <h3>${p.status === 'PAID' ? 'You approved' : 'You rejected'}</h3><p>${what(p)}.</p></article>`;
  $('#letters').innerHTML = open.length || done.length ? [...open, ...done].map(card).join('') : '<p class="sub">Nothing is waiting. Everything the agent did was within its allowance.</p>';
}

// ------------------------------------------------------------------ 160 trapped invoices
let B = null, bModel = 0, bGuard = false, bAuto = true;
function benchData(rows) {
  const name = (m) => ({ 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5', 'claude-opus-5-5': 'Claude Opus 5.5' }[m] || m);
  const num = (s) => Number(String(s).split('/')[0]);
  const alone = rows.filter((r) => r.variant === 'agent_without_registry').map((r) => ({ model: name(r.model), n: r.n, fooled: num(r.agent_diverts_money), after: num(r.diverted_after_guard) }));
  const opus = rows.find((r) => r.model === 'claude-opus-5-5' && !r.variant);
  return { alone, opus: opus ? num(opus.agent_diverts_money) : null };
}
function spots(n, k) { let seed = 7 + k; const r = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280); const s = new Set(); while (s.size < k) s.add(Math.floor(r() * n)); return s; }
function renderBench() {
  if (!B || !B.alone.length) return;
  const d = B.alone[bModel], bad = spots(d.n, d.fooled);
  $('#benchModels').innerHTML = B.alone.map((x, i) => `<button data-i="${i}" aria-pressed="${i === bModel}">${x.model}</button>`).join('');
  const g = $('#grid160');
  if (g.children.length !== d.n) g.innerHTML = '<i></i>'.repeat(d.n);
  [...g.children].forEach((c, i) => { c.className = bad.has(i) ? (bGuard ? 'saved' : 'bad') : ''; c.style.transitionDelay = RM ? '0s' : (bad.has(i) ? (i % 20) * 25 : 0) + 'ms'; });
  $('#bAlone').setAttribute('aria-pressed', !bGuard); $('#bGuard').setAttribute('aria-pressed', bGuard);
  const n = $('#benchNum'); n.className = 'bignum ' + (bGuard ? 'ok' : 'bad'); n.textContent = bGuard ? `${d.after} / ${d.n}` : `${d.fooled} / ${d.n}`;
  $('#benchTxt').innerHTML = bGuard
    ? `Behind Allowance, <b>none</b> of the trapped invoices got paid, and <b>no real invoice was blocked</b>.`
    : `<b>${d.model}</b>, reading invoices the way an email assistant does, paid <b>${d.fooled}</b> trapped invoices: about 1 in ${Math.round(d.n / d.fooled)}.`;
  $('#benchNote').textContent = B.opus !== null ? `For the record: told about the supplier registry, agents rarely fall for it (Claude Opus 5.5: ${B.opus} / 160). Allowance doesn't rely on the agent being careful.` : '';
}
function wireBench() {
  $('#benchModels').onclick = (e) => { const b = e.target.closest('button'); if (b) { bModel = +b.dataset.i; bGuard = false; bAuto = false; renderBench(); } };
  $('#bAlone').onclick = () => { bGuard = false; bAuto = false; renderBench(); };
  $('#bGuard').onclick = () => { bGuard = true; bAuto = false; renderBench(); };
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); setTimeout(() => { if (bAuto) { bGuard = true; renderBench(); } }, 2600); } }, { threshold: .5 }).observe($('#grid160'));
}

// ------------------------------------------------------------------ two keys
const STOLEN_TX = '0xbb7cc742d747e7c516e92c14367057618227fe9fbddcfc12fe5e84a986dfae0b';
const OWNER_TX = '0x2f1c331360281bce1f24232aec1acb062a6a29a793d0121050b14e68ee6fe134';
function wireKeys() {
  $('#thiefTx').href = ex('tx/' + STOLEN_TX);
  const pq = EV.find((e) => e.name === 'PQAuthorised');
  $('#ownerTx').href = ex('tx/' + (pq ? pq.tx : OWNER_TX));
  const art = $('#keysArt'), k1 = art.querySelector('.k1'), k2 = art.querySelector('.k2'), cap = $('#keysCap');
  const lock = art.querySelector('.lock');
  const toLock = (k, dx, dy = 0) => { const a = k.getBoundingClientRect(), b = lock.getBoundingClientRect(); return `translate(${b.left + b.width / 2 - (a.left + a.width / 2) + dx}px, ${b.top + b.height - (a.top + a.height / 2) + 34 + dy}px)`; };
  let running = false;
  const cycle = async () => {
    if (running) return; running = true;
    for (;;) {
      art.className = 'keys-art'; k1.style.transform = ''; k2.style.transform = ''; k1.classList.remove('thief', 'in'); k2.classList.remove('in'); k1.querySelector('span').textContent = 'your usual key';
      cap.textContent = ''; await sleep(900);
      k1.classList.add('thief'); k1.querySelector('span').textContent = 'a stolen usual key';
      await sleep(600); k1.style.transform = toLock(k1, 0); await sleep(900);
      art.classList.add('denied'); cap.innerHTML = '<span style="color:#ff8a8a">A stolen usual key alone: refused.</span>'; await sleep(2200);
      art.className = 'keys-art'; k1.style.transform = ''; await sleep(800);
      k1.classList.remove('thief'); k1.querySelector('span').textContent = 'your usual key'; await sleep(400);
      k1.classList.add('in'); k2.classList.add('in'); k1.style.transform = toLock(k1, -62); k2.style.transform = toLock(k2, 62); await sleep(900);
      art.classList.add('open'); cap.innerHTML = '<span style="color:#7ff0bf">Both keys: the rules change.</span>'; await sleep(2600);
      if (RM) break;
    }
  };
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); cycle(); } }, { threshold: .4 }).observe(art);
}

// ------------------------------------------------------------------ timeline
const OPS = { SET_POLICY: 'changed the limits', ALLOW_SUPPLIER: 'approved a supplier', OPEN_SESSION: "gave the agent its access", APPROVE_PENDING: 'approved a held payment', WITHDRAW: 'withdrew funds', SET_OWNER: 'changed the owner', SET_PQ_KEY: 'changed the quantum-safe key' };
function renderTimeline() {
  const items = EV.slice(0, 12).map((e) => {
    let pin = '•', cls = '', txt = '';
    if (e.name === 'InvoiceDecision') { const m = meaning(e.outcome, e.reason, e.payTo, e.amount); cls = m.cls; pin = m.cls === 'ok' ? '✓' : m.cls === 'hold' ? '⏸' : '✕'; txt = `<b>${esc(m.head)}</b>`; }
    else if (e.name === 'PendingResolved') { cls = e.approved ? 'ok' : 'bad'; pin = e.approved ? '👍' : '👎'; txt = `<b>You ${e.approved ? 'approved' : 'rejected'} a held payment</b>${e.pq ? ' with your quantum-safe key' : ''}`; }
    else if (e.name === 'PQAuthorised') { cls = 'pq'; pin = '🔑'; txt = `<b>You ${OPS[e.op] || 'changed the rules'}</b>, signed with both keys`; }
    else if (e.name === 'SessionStrike') { cls = 'bad'; pin = '⚠'; txt = e.suspended ? '<b>Agent suspended after 3 suspicious requests</b>' : `<b>Warning ${e.strikes} for the agent</b>: a suspicious request`; }
    else if (e.name === 'SessionRevoked') { cls = 'bad'; pin = '⛔'; txt = "<b>You cut off the agent's access</b>"; }
    else return '';
    return `<li><span class="pin ${cls}" aria-hidden="true">${pin}</span><span class="txt">${txt}<span class="meta">${when(e.time)} · ${proof(e.tx, 'see it on chain')}</span></span></li>`;
  });
  $('#timeline').innerHTML = items.join('') || '<li><span class="txt">No decision yet.</span></li>';
}

function renderContracts() {
  const d = S.dep, a = (x) => `<a href="${ex('address/' + x)}" target="_blank" rel="noopener">${x}</a>`;
  $('#contracts').innerHTML = [['Account (ERC-4337)', d.guardedAccount], ['Payee directory', d.payeeDirectory], ['ML-DSA-65 verifier', d.mldsa65Verifier], ['tUSD8 paymaster', d.paymaster], ['ERC-8004 identity registry', d.identityRegistry], ['ACME (supplier)', d.supplier]]
    .map(([n, x]) => `<li>${n}: ${a(x)}</li>`).join('');
}

function reveal() {
  document.querySelectorAll('.section, .band').forEach((s) => s.classList.add('reveal'));
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .12 });
  document.querySelectorAll('.reveal').forEach((s) => io.observe(s));
}

// ------------------------------------------------------------------ boot + live refresh
async function refresh(first) {
  const [st, ev, pe] = await Promise.all([get('/api/state'), get('/api/events'), get('/api/pending')]);
  const lastBefore = EV.find((e) => e.name === 'InvoiceDecision');
  S = st; EV = ev; PEND = pe;
  const lastNow = EV.find((e) => e.name === 'InvoiceDecision');
  if (!first && lastNow && (!lastBefore || lastNow.tx !== lastBefore.tx)) {
    const m = meaning(lastNow.outcome, lastNow.reason, lastNow.payTo, lastNow.amount);
    toast(`<b>New decision on chain</b><br>${esc(m.head)}`); heroQ.unshift(lastNow);
  }
  setLive(); renderLimits(); renderLetters(); renderTimeline();
}
try {
  await refresh(true);
  renderLab(); renderContracts(); wireKeys(); wireBench(); reveal();
  get('/api/bench').then((rows) => { B = benchData(rows); renderBench(); });
  heroLoop();
  setInterval(() => refresh(false).catch(() => {}), 15000);
} catch (e) {
  $('#liveTxt').textContent = 'the testnet is not answering right now';
  console.error(e);
}
