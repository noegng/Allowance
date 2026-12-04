// Event scanner for the dashboard: reads the account's logs in pages (Aevum caps eth_getLogs ranges),
// one scan at a time, several pages in flight, committed in block order, progress saved so a restart
// does not rescan from the deploy block. recent() never waits on the chain.
export function createScanner({
  key = '', fromBlock, pageSize = 1000, concurrency = 8, keep = 60,
  getHead, getLogs, decode, getBlockTime, load = () => null, save = () => {},
}) {
  let scanned = fromBlock - 1;
  let events = [];
  const cached = safeLoad(load);
  if (cached && cached.key === key && Number.isInteger(cached.scanned) && Array.isArray(cached.events)) {
    scanned = cached.scanned;
    events = cached.events;
  }
  const seen = new Set(events.map(id));
  let inFlight = null;
  let dirty = false;
  let saveFailed = false;

  function refresh() {
    if (!inFlight) inFlight = run().finally(() => { inFlight = null; });
    return inFlight;
  }

  async function run() {
    const head = await getHead();
    try {
      while (scanned < head) {
        const pages = [];
        for (let f = scanned + 1; f <= head && pages.length < concurrency; f += pageSize) pages.push([f, Math.min(f + pageSize - 1, head)]);
        const results = await Promise.allSettled(pages.map(([f, t]) => getLogs(f, t)));
        for (let i = 0; i < pages.length; i++) {
          if (results[i].status === 'rejected') throw results[i].reason;
          for (const l of results[i].value) {
            const e = decode(l);
            if (!e) continue;
            Object.assign(e, { block: l.blockNumber, tx: l.transactionHash, logIndex: l.index });
            if (seen.has(id(e))) continue;
            seen.add(id(e));
            events.push(e);
          }
          scanned = pages[i][1];
          dirty = true;
        }
        persist();
      }
    } finally {
      await addTimes();
      persist();
    }
  }

  async function addTimes() {
    for (const e of events.slice(-keep)) if (e.time == null) { e.time = await getBlockTime(e.block); dirty = true; }
  }

  function persist() {
    if (!dirty) return;
    try { save({ key, scanned, events }); dirty = false; saveFailed = false; } catch (err) {
      if (!saveFailed) console.error('event cache not saved (progress kept in memory only):', err.message);
      saveFailed = true;
    }
  }

  return {
    refresh,
    recent: () => events.slice(-keep).reverse(),
    status: () => ({ scanned, scanning: !!inFlight }),
  };
}

const id = (e) => `${e.tx}:${e.logIndex}`;
function safeLoad(load) { try { return load(); } catch { return null; } }
