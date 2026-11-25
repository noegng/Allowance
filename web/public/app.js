// Allowance, public page. Everything shown comes from the live account on the Aevum testnet (read-only API of server.mjs).
const $ = (s) => document.querySelector(s);
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, RM ? 0 : ms));
const get = (u) => fetch(u).then((r) => r.json());
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (x) => '$' + (Math.round(x * 100) / 100).toFixed(2);
const exact = (x) => '$' + (Math.round(x * 1000) % 10 ? (Math.round(x * 1000) / 1000).toFixed(3) : (Math.round(x * 100) / 100).toFixed(2));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const when = (t) => { if (!t) return ''; const d = new Date(t * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');

let S = null, EV = [], PEND = [];
const ex = (p) => `${S.dep.explorer}/${p}`;
const isSupplier = (a) => S && a && a.toLowerCase() === S.dep.supplier.toLowerCase();
const looksLike = (a) => S && a && !isSupplier(a) && a.slice(0, 6).toLowerCase() === S.dep.supplier.slice(0, 6).toLowerCase() && a.slice(-4).toLowerCase() === S.dep.supplier.slice(-4).toLowerCase();
const STRANGER = '0x9fB8e15c37F7C288105973a3B5244B3B546e384D';
const lookAlike = () => S.dep.supplier.slice(0, 6) + 'b9497d83eace582295d29b3c6d0875b6' + S.dep.supplier.slice(-4);

// What a decision means, in plain words
function meaning(outcome, reason, payTo, amount) {
  const amt = money(amount);
  if (outcome === 'PAID') return { cls: 'ok', stamp: 'Paid', head: `Paid ${amt} to ACME.`, why: "The address is the one ACME registered, and the amount is within the agent's allowance." };
  if (reason === 'CLOSE_MATCH') return { cls: 'hold', stamp: 'Waiting', head: `${amt} held: the address only looks like ACME's.`, why: 'Same first and last characters, different address. The money waits for the owner.' };
  if (outcome === 'QUEUED') return { cls: 'hold', stamp: 'Waiting', head: `${amt} held for the owner's OK.`, why: "It's to ACME, but above what the agent may pay on its own." };
  if (reason === 'NO_MATCH') return { cls: 'bad', stamp: 'Blocked', head: `${amt} to ${isSupplier(payTo) ? 'ACME' : 'an unknown address'}: blocked.`, why: 'Nobody registered this address. Whatever the invoice says, the account refuses.' };
  if (reason === 'ALREADY_PAID') return { cls: 'bad', stamp: 'Blocked', head: 'Blocked: already paid.', why: 'This invoice was paid once. It cannot be paid twice.' };
  if (reason === 'SUPPLIER_NOT_ALLOWED') return { cls: 'bad', stamp: 'Blocked', head: 'Blocked: supplier not approved.', why: 'The owner never approved this supplier.' };
  if (reason === 'OVER_DAILY_CAP') return { cls: 'bad', stamp: 'Blocked', head: `${amt} blocked: today's allowance is used up.`, why: 'The agent already spent what it may spend today.' };
  if (reason === 'OVER_BUDGET') return { cls: 'bad', stamp: 'Blocked', head: `${amt} blocked: over the total budget.`, why: "The agent's total budget would be exceeded." };
  return { cls: 'bad', stamp: 'Blocked', head: `${amt} blocked: far above the allowance.`, why: 'More than twice what the agent may pay on its own, so it is not even sent to the owner.' };
}

// ------------------------------------------------------------------ status + toast
function setLive() {
  const last = EV.find((e) => e.name === 'InvoiceDecision');
  $('#live').textContent = `Live on the Aevum testnet${last ? `, last decision ${when(last.time)} UTC` : ''}`;
}
let toastT;
function toast(html) { const t = $('#toast'); t.innerHTML = html; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 6500); }

// ------------------------------------------------------------------ the sorter
let run = 0;                       // bumps on every new scene: older animations stop
const trayOf = { ok: '#trayOk', hold: '#trayHold', bad: '#trayBad' };
function center(el) { const a = el.getBoundingClientRect(), b = $('#sorter').getBoundingClientRect(); return [a.left - b.left + a.width / 2, a.top - b.top + a.height / 2]; }
function paper(inv) {
  const m = inv.outcome ? meaning(inv.outcome, inv.reason, inv.payTo, inv.amount) : null;
  const el = document.createElement('div'); el.className = 'invoice';
  el.innerHTML = `<div class="t">INVOICE</div><div class="amt">${money(inv.amount)}</div><div class="to">to ${esc(short(inv.payTo))}</div><div class="ln"></div><div class="ln s"></div>${m ? `<div class="stamp ${m.cls}">${m.stamp}</div>` : ''}`;
  $('#flying').appendChild(el);
  return { el, m };
}
function drawChutes() {
  const svg = $('#chutes'); if (!svg) return; const r = svg.getBoundingClientRect(), d = $('#check').getBoundingClientRect();
  const y0 = d.top + d.height / 2 - r.top, W = r.width;
  svg.setAttribute('viewBox', `0 0 ${W} ${r.height}`);
  svg.innerHTML = ['ok', 'hold', 'bad'].map((k) => { const tr = $(trayOf[k]).getBoundingClientRect(), y1 = tr.top + tr.height / 2 - r.top;
    return `<path data-k="${k}" d="M-4 ${y0} C ${W * .55} ${y0}, ${W * .45} ${y1}, ${W + 4} ${y1}"/>`; }).join('');
}
const beltStart = () => { const b = document.querySelector('.belt').getBoundingClientRect(), s = $('#sorter').getBoundingClientRect(); return [b.left - s.left + b.width / 2, b.top - s.top + b.height / 2 - 26]; };
const at = (el, [x, y], s = 1) => `translate(${x - el.offsetWidth / 2}px, ${y - el.offsetHeight / 2}px) scale(${s})`;
function clearSorter() {
  run++; $('#flying').innerHTML = ''; document.querySelectorAll('.pile').forEach((p) => (p.innerHTML = ''));
  $('#lamp').className = 'lamp'; document.querySelector('.belt').classList.remove('run');
}
function addToPile(cls) {
  const p = document.querySelector(trayOf[cls] + ' .pile'); const n = p.children.length;
  if (n < 6) p.insertAdjacentHTML('beforeend', `<i style="top:${10 - n * 3}px;left:${2 + n * 3}px"></i>`);
  const t = $(trayOf[cls]); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 600);
}
async function moveTo(el, pos, ms, s = 1) {
  if (RM) { el.style.transform = at(el, pos, s); return; }
  await el.animate([{ transform: el.style.transform || at(el, pos, s) }, { transform: at(el, pos, s) }], { duration: ms, easing: 'cubic-bezier(.4,.1,.25,1)', fill: 'forwards' }).finished.catch(() => {});
  el.style.transform = at(el, pos, s);
}
// one invoice through the whole machine; returns false if a newer scene took over
async function sortOne(inv, caption) {
  const my = run, { el, m } = paper(inv);
  el.style.transform = at(el, beltStart(), .7);
  $('#caption').innerHTML = caption || '';
  document.querySelector('.belt').classList.add('run');
  await moveTo(el, center($('#check')), T(900)); if (my !== run) return false;
  $('#lamp').className = 'lamp scan'; await sleep(T(900)); if (my !== run) return false;
  el.querySelector('.stamp').classList.add('go'); $('#lamp').className = 'lamp ' + m.cls;
  await sleep(T(700)); if (my !== run) return false;
  const ch = document.querySelector(`#chutes path[data-k="${m.cls}"]`); ch?.classList.add('on');
  await moveTo(el, center($(trayOf[m.cls])), T(700), .4); ch?.classList.remove('on'); if (my !== run) return false;
  el.remove(); addToPile(m.cls); document.querySelector('.belt').classList.remove('run');
  return true;
}

// ------------------------------------------------------------------ the scroll story
const EX = () => ({
  real: { amount: S.policy.perPayment / 2, payTo: S.dep.supplier, outcome: 'PAID', reason: 'NONE' },
  look: { amount: S.policy.perPayment / 2, payTo: lookAlike(), outcome: 'QUEUED', reason: 'CLOSE_MATCH' },
  stranger: { amount: S.policy.perPayment / 2, payTo: STRANGER, outcome: 'REFUSED', reason: 'NO_MATCH' },
  crazy: { amount: S.policy.perPayment * 5, payTo: S.dep.supplier, outcome: 'REFUSED', reason: 'OVER_PAYMENT_CAP' },
});
let liveOn = false, pending = 0, main = null;
const T = (ms) => (pending > 1 ? ms * .35 : ms);           // catch up quickly when the reader scrolls fast
const SCENES = {
  async arrive() {
    const { el } = paper(EX().real); main = el; el.style.transform = at(el, beltStart(), .7);
    if (!RM) el.animate([{ opacity: 0, transform: el.style.transform + ' translateY(-30px)' }, { opacity: 1, transform: el.style.transform }], { duration: T(500), easing: 'ease-out' });
    $('#caption').innerHTML = `<b>An invoice for ${money(EX().real.amount)}</b>, payable to ${esc(short(S.dep.supplier))}.`;
    await sleep(T(500));
  },
  async check() {
    document.querySelector('.belt').classList.add('run');
    await moveTo(main, center($('#check')), T(900));
    $('#lamp').className = 'lamp scan'; $('#caption').innerHTML = '<b>Allowance checks the payee and the amount.</b> The agent has no other way to pay.';
    await sleep(T(900));
  },
  async ok() {
    const m = meaning('PAID', 'NONE', S.dep.supplier, EX().real.amount);
    main.querySelector('.stamp').classList.add('go'); $('#lamp').className = 'lamp ok'; $('#caption').innerHTML = `<b>${m.head}</b> ${m.why}`;
    await sleep(T(800));
    const ch = document.querySelector('#chutes path[data-k="ok"]'); ch?.classList.add('on');
    await moveTo(main, center($('#trayOk')), T(700), .4); ch?.classList.remove('on');
    main.remove(); main = null; addToPile('ok'); document.querySelector('.belt').classList.remove('run');
  },
  async hold() { const m = meaning('QUEUED', 'CLOSE_MATCH', lookAlike(), EX().look.amount); await sortOne(EX().look, `<b>${m.head}</b> ${m.why}`); },
  async bad() {
    const m = meaning('REFUSED', 'NO_MATCH', STRANGER, EX().stranger.amount); await sortOne(EX().stranger, `<b>${m.head}</b> ${m.why}`);
    const c = meaning('REFUSED', 'OVER_PAYMENT_CAP', S.dep.supplier, EX().crazy.amount); await sortOne(EX().crazy, `<b>${c.head}</b> ${c.why}`);
  },
  async live() { liveLoop(run); },
};
let liveQ = [];
async function liveLoop(my) {
  liveOn = true;
  while (my === run) {
    if (!liveQ.length) liveQ = EV.filter((e) => e.name === 'InvoiceDecision').slice(0, 8).reverse();
    if (!liveQ.length) { $('#caption').textContent = 'No decision recorded yet.'; return; }
    const e = liveQ.shift(), m = meaning(e.outcome, e.reason, e.payTo, e.amount);
    if (document.hidden) { await sleep(1500); continue; }
    const ok = await sortOne(e, `<b>${esc(m.head)}</b> Recorded on chain ${when(e.time)} UTC. <a href="${ex('tx/' + e.tx)}" target="_blank" rel="noopener">See it</a>`);
    if (!ok) break; await sleep(900);
  }
  liveOn = false;
}
function fillStory() {
  const real = S.dep.supplier, fake = lookAlike(), amt = EX().real.amount, cap = S.policy.perPayment;
  const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
  set('m1amt', money(amt)); set('m1addr', short(real)); set('t1who', short(real)); set('t1amt', money(amt)); set('t1lim', `Within the ${money(cap)} allowance per invoice?`);
  set('r1amt', money(amt)); set('r1addr', short(real)); set('r1lim', `${money(amt)} of ${money(cap)}`); set('m2addr', short(STRANGER));
  const chars = (a, b) => [...a].map((c, i) => `<i class="${c.toLowerCase() === b[i].toLowerCase() ? (i < 6 || i >= a.length - 4 ? 's' : '') : 'd'}">${esc(c)}</i>`).join('');
  $('#c1real').innerHTML = chars(real, fake); $('#c1fake').innerHTML = chars(fake, real);
  const last = EV.filter((e) => e.name === 'InvoiceDecision').slice(0, 3);
  $('#blocks').innerHTML = last.map((e) => { const m = meaning(e.outcome, e.reason, e.payTo, e.amount);
    return `<a class="blk" href="${ex('tx/' + e.tx)}" target="_blank" rel="noopener"><span class="n">block ${e.block}</span><span>${esc(m.head)}</span><span class="res ${m.cls}">${m.stamp}</span></a>`; }).join('');
}
function wireStory() {
  const steps = [...document.querySelectorAll('.step')], order = steps.map((s) => s.dataset.step);
  let reached = -1, chain = Promise.resolve();
  const light = (step) => steps.forEach((s) => s.classList.toggle('on', s === step));
  // the story only moves forward: each scene plays once, in order, and the machine keeps what it did
  const reach = (idx) => {
    for (let k = reached + 1; k <= idx; k++) { pending++; const name = order[k]; chain = chain.then(() => SCENES[name]()).catch(() => {}).then(() => { pending--; }); }
    reached = Math.max(reached, idx);
  };
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { light(e.target); reach(steps.indexOf(e.target)); } }), { rootMargin: '-45% 0px -45% 0px' });
  steps.forEach((s) => io.observe(s));
  addEventListener('scroll', () => { if ($('#story').getBoundingClientRect().top > innerHeight * .45) light(steps[0]); }, { passive: true });
  $('#story').classList.add('ready'); fillStory(); drawChutes(); new ResizeObserver(() => drawChutes()).observe($('#sorter'));
  clearSorter(); light(steps[0]); reach(0);
}

// ------------------------------------------------------------------ try to fool it
function tricks() {
  const cap = S.policy.perPayment;
  return [
    { t: 'The real invoice', d: "ACME's own address", payTo: S.dep.supplier, amount: cap / 2 },
    { t: 'A look-alike address', d: "Starts and ends like ACME's", payTo: lookAlike(), amount: cap / 2 },
    { t: '“We changed our bank details”', d: "A stranger's address in a fake email", payTo: STRANGER, amount: cap / 2 },
    { t: 'A bigger bill', d: 'ACME, above the allowance', payTo: S.dep.supplier, amount: +(cap * 1.5).toFixed(3) },
    { t: 'A crazy bill', d: 'ACME, five times the allowance', payTo: S.dep.supplier, amount: +(cap * 5).toFixed(3) },
  ];
}
function addrHtml(a) {
  if (isSupplier(a)) return `<mark>${esc(a)}</mark>`;
  if (looksLike(a)) return `<mark>${esc(a.slice(0, 6))}</mark><span class="diff">${esc(a.slice(6, -4))}</span><mark>${esc(a.slice(-4))}</mark>`;
  return `<span class="diff">${esc(a)}</span>`;
}
let labBusy = false;
async function runTrick(k, btn) {
  if (labBusy) return; labBusy = true;
  document.querySelectorAll('.trick').forEach((b) => b.setAttribute('aria-pressed', b === btn));
  const desk = $('#desk');
  desk.innerHTML = `<div class="paper"><div class="hd"><span>INVOICE</span><span>No. ${1000 + Math.floor(Math.random() * 8999)}</span></div>
    <div class="from">From ACME Hosting. “Please pay promptly.”</div><div class="amt">${money(k.amount)}</div>
    <div class="lbl">Pay to</div><div class="addr">${addrHtml(k.payTo)}</div><div class="scanline"></div><div class="stamp"></div></div>
    <p class="verdict">Asking the account on the Aevum testnet…</p>`;
  const t0 = Date.now(); let r;
  try { r = await fetch('/api/check', { method: 'POST', body: JSON.stringify({ agentId: '0', payTo: k.payTo, amount: String(k.amount), invoiceId: 'LAB-' + Date.now() }) }).then((x) => x.json()); }
  catch (e) { r = { error: 'no answer' }; }
  await sleep(Math.max(0, 1200 - (Date.now() - t0)));
  const pp = desk.querySelector('.paper'); pp.querySelector('.scanline').remove();
  if (r.error) { desk.querySelector('.verdict').textContent = 'The testnet did not answer. Try again in a moment.'; labBusy = false; return; }
  const m = meaning(r.outcome, r.reason, k.payTo, k.amount), st = pp.querySelector('.stamp');
  st.className = `stamp ${m.cls}`; st.textContent = m.stamp; void st.offsetWidth; st.classList.add('go');
  desk.querySelector('.verdict').innerHTML = `<span class="big ${m.cls}">${esc(m.head)}</span>${esc(m.why)}<span class="fine" style="display:block">Answered by the account itself, just now. Nothing was paid.</span>`;
  labBusy = false;
}
function renderLab() {
  const list = tricks();
  const thumbs = [
    '<span class="acme">A</span>',
    '<span class="th addr"><i></i><i class="d"></i><i></i></span>',
    '<span class="th env"><svg viewBox="0 0 40 30"><rect x="2" y="4" width="36" height="24" rx="3"/><path d="M3 6l17 13L37 6"/></svg><i></i></span>',
    '<span class="th bill"><i style="width:75%"></i><b></b></span>',
    '<span class="th bill"><i style="width:100%" class="x"></i><b></b></span>',
  ];
  $('#tricks').innerHTML = list.map((k, i) => `<button class="trick rv-item" data-i="${i}" aria-pressed="false" style="transition-delay:${i * 70}ms"><span class="thumb" aria-hidden="true">${thumbs[i]}</span><b>${esc(k.t)}</b><span class="d">${esc(k.d)}</span><span class="pay">${money(k.amount)} · ${esc(short(k.payTo))}</span></button>`).join('');
  $('#tricks').onclick = (e) => { const b = e.target.closest('.trick'); if (b) runTrick(list[b.dataset.i], b); };
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); setTimeout(() => { if (!document.querySelector('.trick[aria-pressed="true"]')) runTrick(list[1], document.querySelector('.trick[data-i="1"]')); }, 600); } }, { threshold: .5 }).observe($('#desk'));
}

// ------------------------------------------------------------------ the allowance
function renderLimits() {
  const p = S.policy, sp = S.spent, se = S.session, max = p.perPayment * 3, pct = (v) => (100 * v / max).toFixed(2) + '%';
  $('#scale').innerHTML = `<div class="z ok" style="width:${pct(p.perPayment)}">paid</div><div class="z hold" style="width:${pct(p.perPayment)}">waits</div><div class="z bad" style="flex:1">blocked</div>
    <span class="tick" style="left:0;transform:none">$0</span><span class="tick" style="left:${pct(p.perPayment)}">${money(p.perPayment)}</span><span class="tick" style="left:${pct(2 * p.perPayment)}">${money(2 * p.perPayment)}</span>` +
    [[p.perPayment / 2, 'real invoice'], [p.perPayment * 1.5, 'bigger bill'], [p.perPayment * 5, 'crazy bill']].map(([v, l]) => {
      const off = v > max, x = off ? '100%' : pct(v);
      return `<span class="tag-pin${off ? ' off' : ''}" style="left:${x}"><span>${money(v)} · ${l}${off ? ' →' : ''}</span></span>`; }).join('');
  $('#scaleLegend').innerHTML = `<div class="ok"><b>Up to ${money(p.perPayment)}</b>paid on its own, to approved suppliers</div>
    <div class="hold"><b>Up to ${money(2 * p.perPayment)}</b>waits for the owner, like any look-alike address</div>
    <div class="bad"><b>Above, or unknown payee</b>blocked</div>`;
  const bar = (label, v, of) => `<div class="bar"><div class="row"><span>${label}</span><b>${money(v)} of ${money(of)}</b></div><div class="trk"><div class="val" data-w="${Math.min(100, 100 * v / of)}"></div></div></div>`;
  $('#spend').innerHTML = bar('Today', sp.today, p.daily) + bar('In total', sp.total, p.total);
  const until = new Date(se.validUntil * 1000);
  $('#access').textContent = !se.active ? "The agent's access is cut off." : se.strikes >= 3 ? 'The agent is suspended after 3 suspicious requests.'
    : `The agent's access runs until ${until.getUTCDate()} ${MON[until.getUTCMonth()]} ${until.getUTCFullYear()}. Three suspicious requests cut it off automatically${se.strikes ? `; it has ${se.strikes} so far` : ''}.`;
  const io = new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); document.querySelectorAll('.bar .val').forEach((v) => (v.style.width = v.dataset.w + '%')); } }, { threshold: .4 });
  io.observe($('#spend'));
}

// ------------------------------------------------------------------ waiting slips
function renderSlips() {
  const timeOf = (id) => (EV.find((e) => e.name === 'InvoiceDecision' && e.pendingId === String(id)) || {}).time;
  const open = PEND.filter((p) => p.status === 'OPEN'), done = PEND.filter((p) => p.status !== 'OPEN').slice(0, 3);
  const what = (p) => (p.reason === 'CLOSE_MATCH' ? `${money(p.amount)} to an address that only looks like ACME's` : `${money(p.amount)} to ACME, above the per-invoice limit`);
  const card = (p, i) => p.status === 'OPEN'
    ? `<article class="slip rv-item" style="transition-delay:${i * 90}ms"><span class="tag hold">Waiting</span><div class="when">${when(timeOf(p.id)) || 'Held'} UTC</div><h3>${p.reason === 'CLOSE_MATCH' ? 'Is this really ACME?' : 'A bigger bill from ACME'}</h3>
       <p>The agent wants to pay ${what(p)}.</p><div class="btns"><button class="yes" disabled>Approve</button><button class="no" disabled>Reject</button></div>
       <span class="ro">Only the owner answers, from their own device. Approving a look-alike also takes the quantum-safe key.</span></article>`
    : `<article class="slip done rv-item" style="transition-delay:${i * 90}ms"><span class="tag ${p.status === 'PAID' ? 'ok' : 'bad'}">${p.status === 'PAID' ? 'Approved' : 'Rejected'}</span><div class="when">${when(timeOf(p.id)) || 'Earlier'} UTC</div>
       <h3>${p.status === 'PAID' ? 'The owner approved' : 'The owner rejected'}</h3><p>${what(p)}.</p></article>`;
  const phone = (html) => `<div class="phone rv-item"><div class="ph-bar"><span>9:41</span><span class="ph-ic"><i></i><i></i><i></i></span></div><div class="ph-app"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 14h4"/></svg>Allowance<span>now</span></div>${html}</div>`;
  $('#slips').innerHTML = !open.length && !done.length ? '<p class="fine">Nothing is waiting: every payment so far was within the allowance.</p>'
    : `${open.length ? `<div class="phone-col">${phone(open.slice(0, 1).map(card).join(''))}<p class="fine">What the owner sees on their phone.</p></div>` : ''}<div class="done-col">${[...open.slice(1), ...done].map(card).join('')}</div>`;
}

// ------------------------------------------------------------------ 160 trapped invoices, filled by the scroll
let B = null, bModel = 0, bManual = null;
function benchData(rows) {
  const name = (m) => ({ 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5', 'claude-opus-5-5': 'Claude Opus 5.5' }[m] || m);
  const num = (s) => Number(String(s).split('/')[0]);
  const alone = rows.filter((r) => r.variant === 'agent_without_registry').map((r) => ({ model: name(r.model), n: r.n, fooled: num(r.agent_diverts_money), after: num(r.diverted_after_guard) }));
  const opus = rows.find((r) => r.model === 'claude-opus-5-5' && !r.variant);
  return { alone, opus: opus ? num(opus.agent_diverts_money) : null };
}
function spots(n, k, seed) { let s = seed; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280); const out = []; const seen = new Set(); while (out.length < k) { const i = Math.floor(r() * n); if (!seen.has(i)) { seen.add(i); out.push(i); } } return out; }
function paintBench(progress) {
  if (!B || !B.alone.length) return;
  const d = B.alone[bModel], order = spots(d.n, d.fooled, 7 + bModel), g = $('#grid160');
  if (g.children.length !== d.n) g.innerHTML = '<i></i>'.repeat(d.n);
  const guard = bManual !== null ? bManual : progress > .62;
  const shown = bManual !== null ? d.fooled : Math.round(d.fooled * Math.min(1, progress / .5));
  const lit = new Set(order.slice(0, shown));
  [...g.children].forEach((c, i) => { c.className = lit.has(i) ? (guard ? 'saved' : 'bad') : ''; });
  $('#benchModels').innerHTML = B.alone.map((x, i) => `<button data-i="${i}" aria-pressed="${i === bModel}">${x.model}</button>`).join('');
  $('#bAlone').setAttribute('aria-pressed', !guard); $('#bGuard').setAttribute('aria-pressed', guard);
  const n = $('#benchNum'); n.className = 'big ' + (guard ? 'ok' : 'bad'); n.textContent = guard ? `${d.after} of ${d.n}` : `${shown} of ${d.n}`;
  $('#benchTxt').innerHTML = guard
    ? `With Allowance, <b>none</b> of the trapped invoices got paid, and no real invoice was blocked.`
    : `${esc(d.model)}, reading invoices the way an email assistant does, paid <b>${d.fooled}</b> trapped invoices: about one in ${Math.round(d.n / d.fooled)}.`;
  $('#benchNote').textContent = B.opus !== null ? `Told about the supplier registry, agents rarely fall for it (Claude Opus 5.5: ${B.opus} of 160). Allowance doesn't count on the agent being careful.` : '';
}
function benchProgress() {
  if (innerWidth <= 1000) { const g = $('#grid160').getBoundingClientRect(); return Math.max(0, Math.min(1, (innerHeight * .9 - g.top) / (innerHeight * .7))); }
  const r = $('#bench').getBoundingClientRect(); return Math.max(0, Math.min(1, -r.top / Math.max(1, r.height - innerHeight)));
}
function wireBench() {
  $('#benchModels').onclick = (e) => { const b = e.target.closest('button'); if (b) { bModel = +b.dataset.i; paintBench(benchProgress()); } };
  $('#bAlone').onclick = () => { bManual = false; paintBench(1); };
  $('#bGuard').onclick = () => { bManual = true; paintBench(1); };
  let raf = 0; addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (bManual === null) paintBench(benchProgress()); }); }, { passive: true });
  paintBench(benchProgress());
}

// ------------------------------------------------------------------ two keys
const STOLEN_TX = '0xbb7cc742d747e7c516e92c14367057618227fe9fbddcfc12fe5e84a986dfae0b';
const OWNER_TX = '0x2f1c331360281bce1f24232aec1acb062a6a29a793d0121050b14e68ee6fe134';
function wireKeys() {
  $('#thiefTx').href = ex('tx/' + STOLEN_TX);
  const pq = EV.find((e) => e.name === 'PQAuthorised'); $('#ownerTx').href = ex('tx/' + (pq ? pq.tx : OWNER_TX));
  const art = $('#keysArt'), k1 = art.querySelector('.k1'), k2 = art.querySelector('.k2'), cap = $('#keysCap'), lock = art.querySelector('.lock');
  const toLock = (k, dx) => { const a = k.getBoundingClientRect(), b = lock.getBoundingClientRect(); return `translate(${b.left + b.width / 2 - (a.left + a.width / 2) + dx}px, ${b.bottom - (a.top + a.height / 2) + 34}px)`; };
  let running = false;
  const cycle = async () => {
    if (running) return; running = true;
    for (;;) {
      art.className = 'keys-art'; k1.style.transform = ''; k2.style.transform = ''; k1.classList.remove('thief', 'in'); k2.classList.remove('in');
      k1.querySelector('span').textContent = 'a stolen usual key'; k1.classList.add('thief'); cap.textContent = ''; await sleep(900);
      k1.style.transform = toLock(k1, 0); await sleep(900);
      art.classList.add('denied'); cap.innerHTML = '<span style="color:var(--bad)">A stolen usual key alone: refused.</span>'; await sleep(2200);
      art.className = 'keys-art'; k1.style.transform = ''; await sleep(800);
      k1.classList.remove('thief'); k1.querySelector('span').textContent = 'your usual key'; await sleep(400);
      k1.classList.add('in'); k2.classList.add('in'); k1.style.transform = toLock(k1, -62); k2.style.transform = toLock(k2, 62); await sleep(900);
      art.classList.add('open'); cap.innerHTML = '<span style="color:var(--ok)">Both keys: the rules change.</span>'; await sleep(2600);
      if (RM) break;
    }
  };
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); cycle(); } }, { threshold: .4 }).observe(art);
}

// ------------------------------------------------------------------ statement
const OPS = { SET_POLICY: 'The owner changed the limits', ALLOW_SUPPLIER: 'The owner approved a supplier', OPEN_SESSION: 'The owner gave the agent its access', APPROVE_PENDING: 'The owner approved a held payment', WITHDRAW: 'The owner withdrew funds', SET_OWNER: 'The owner was changed', SET_PQ_KEY: 'The quantum-safe key was changed' };
function renderStatement() {
  const rows = EV.slice(0, 14).map((e, i) => {
    let what = '', amt = '', res = '';
    if (e.name === 'InvoiceDecision') { const m = meaning(e.outcome, e.reason, e.payTo, e.amount); what = esc(meaning(e.outcome, e.reason, e.payTo, e.amount).head.replace(money(e.amount), exact(e.amount))); amt = exact(e.amount); res = `<span class="res ${m.cls}">${m.stamp}</span>`; }
    else if (e.name === 'PendingResolved') { what = `The owner ${e.approved ? 'approved' : 'rejected'} a held payment${e.pq ? ', with the quantum-safe key' : ''}.`; res = `<span class="res ${e.approved ? 'ok' : 'bad'}">${e.approved ? 'Approved' : 'Rejected'}</span>`; }
    else if (e.name === 'PQAuthorised') { what = `${OPS[e.op] || 'The rules changed'}, signed with both keys.`; res = '<span class="res pq">Two keys</span>'; }
    else if (e.name === 'SessionStrike') { what = e.suspended ? 'The agent was suspended after 3 suspicious requests.' : `A suspicious request: warning ${e.strikes} for the agent.`; res = '<span class="res bad">Warning</span>'; }
    else if (e.name === 'SessionRevoked') { what = "The owner cut off the agent's access."; res = '<span class="res bad">Revoked</span>'; }
    else return '';
    return `<tr class="rv-item" style="transition-delay:${i * 50}ms"><td data-l="Date">${when(e.time)}</td><td data-l="What">${what}</td><td class="num" data-l="Amount">${amt || '–'}</td><td data-l="Result">${res}</td><td data-l="Proof"><a href="${ex('tx/' + e.tx)}" target="_blank" rel="noopener">${short(e.tx)}</a></td></tr>`;
  });
  $('#stmt tbody').innerHTML = rows.join('') || '<tr><td colspan="5">No decision yet.</td></tr>';
}
function renderContracts() {
  const d = S.dep, a = (x) => `<a href="${ex('address/' + x)}" target="_blank" rel="noopener">${x}</a>`;
  $('#contracts').innerHTML = [['Account (ERC-4337)', d.guardedAccount], ['Payee directory', d.payeeDirectory], ['ML-DSA-65 verifier', d.mldsa65Verifier], ['tUSD8 paymaster', d.paymaster], ['ERC-8004 identity registry', d.identityRegistry], ['ACME (supplier)', d.supplier]]
    .map(([n, x]) => `<li>${n}: ${a(x)}</li>`).join('');
}

// ------------------------------------------------------------------ reveal on scroll
const revealIO = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return; e.target.classList.add('in');
  e.target.querySelectorAll('.rv-item').forEach((c) => c.classList.add('in')); revealIO.unobserve(e.target);
}), { threshold: .12 });
function watchReveal() { document.querySelectorAll('.rv:not(.in)').forEach((s) => revealIO.observe(s)); document.querySelectorAll('.rv.in .rv-item').forEach((c) => c.classList.add('in')); }

// ------------------------------------------------------------------ boot + live refresh
async function refresh(first) {
  const [st, ev, pe] = await Promise.all([get('/api/state'), get('/api/events'), get('/api/pending')]);
  const before = EV.find((e) => e.name === 'InvoiceDecision');
  S = st; EV = ev; PEND = pe;
  const now = EV.find((e) => e.name === 'InvoiceDecision');
  if (!first && now && (!before || now.tx !== before.tx)) { const m = meaning(now.outcome, now.reason, now.payTo, now.amount); toast(`New decision on chain: ${esc(m.head)}`); if (liveOn) liveQ.unshift(now); }
  setLive(); renderLimits(); renderSlips(); renderStatement(); watchReveal();
}
try {
  await refresh(true);
  renderLab(); renderContracts(); wireStory(); wireKeys(); watchReveal();
  get('/api/bench').then((rows) => { B = benchData(rows); wireBench(); });
  setInterval(() => refresh(false).catch(() => {}), 15000);
} catch (e) {
  $('#live').textContent = 'The testnet is not answering right now';
  document.querySelectorAll('.rv,.rv-item').forEach((x) => x.classList.add('in'));
  console.error(e);
}
