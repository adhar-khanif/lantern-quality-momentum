// Lantern Quality Momentum — live US equities paper bot for predicted.gg.
// One rebalance pass per run: SMA(10) > SMA(30) trend filter on liquid names,
// small equal-weight positions (gamma=10 scoring punishes variance, so size
// stays near 4% of equity per name), every order tagged mf1.<commit8>.<n>.
// Usage: CT_API_KEY=... COMMIT8=<submitted commit first 8> node bot.mjs [--live]
// Without --live it prints the orders it would place and sends nothing.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const API = process.env.PREDICTED_API_URL ?? 'https://api.predicted.gg';
const KEY = process.env.CT_API_KEY;
const COMMIT8 = process.env.COMMIT8 ?? '00000000';
const LIVE = process.argv.includes('--live');
const STATE = process.env.BOT_STATE ?? new URL('./bot-state.json', import.meta.url).pathname;
const UNIVERSE = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META'];
const TARGET_WEIGHT = 0.04; // per name, fraction of equity
const MAX_NAMES = 6;

if (!KEY) { console.error('CT_API_KEY is required'); process.exit(1); }

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

// Daily closes from Stooq (free, no key): symbol.us, newest last.
async function closes(symbol) {
  const url = `https://stooq.com/q/d/l/?s=${symbol.toLowerCase()}.us&i=d`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`stooq ${symbol} ${res.status}`);
  const lines = (await res.text()).trim().split('\n').slice(1);
  return lines.map((l) => Number(l.split(',')[4])).filter((n) => Number.isFinite(n) && n > 0);
}

const sma = (xs, n) => xs.slice(-n).reduce((a, b) => a + b, 0) / Math.min(n, xs.length);

function loadCounter() {
  try { return JSON.parse(readFileSync(STATE, 'utf8')).counter ?? 0; } catch { return 0; }
}
function saveCounter(counter) { writeFileSync(STATE, JSON.stringify({ counter })); }

async function place(order, counter) {
  const client_order_id = `mf1.${COMMIT8}.${counter}`;
  const payload = { ...order, client_order_id };
  if (!LIVE) { console.log('[dry-run]', JSON.stringify(payload)); return; }
  const out = await api('/v1/orders', { method: 'POST', body: JSON.stringify(payload) });
  console.log('[live]', client_order_id, JSON.stringify(out).slice(0, 300));
}

const account = await api('/v1/account');
const equity = Number(account.equity ?? account.cash ?? 100000);
const positions = await api('/v1/positions').catch(() => []);
const held = new Map((Array.isArray(positions) ? positions : positions.positions ?? [])
  .map((p) => [p.symbol, Number(p.qty ?? 0)]));

const scored = [];
for (const symbol of UNIVERSE) {
  try {
    const xs = await closes(symbol);
    if (xs.length < 35) continue;
    const fast = sma(xs, 10), slow = sma(xs, 30), last = xs[xs.length - 1];
    const momentum = last / xs[xs.length - 21] - 1;
    scored.push({ symbol, last, trendUp: fast > slow, momentum });
  } catch (err) { console.error(symbol, err.message); }
}
scored.sort((a, b) => b.momentum - a.momentum);
const picks = scored.filter((s) => s.trendUp).slice(0, MAX_NAMES);
console.log('equity', equity, 'picks', picks.map((p) => `${p.symbol} mom=${(p.momentum * 100).toFixed(1)}%`).join(' '));

let counter = loadCounter();
for (const pick of picks) {
  const targetQty = Math.floor((equity * TARGET_WEIGHT) / pick.last);
  const have = held.get(pick.symbol) ?? 0;
  const delta = targetQty - have;
  if (delta === 0) continue;
  counter += 1;
  await place({
    symbol: pick.symbol, asset_class: 'stock',
    side: delta > 0 ? 'buy' : 'sell', qty: String(Math.abs(delta)),
    type: 'market', time_in_force: 'day',
  }, counter);
}
// Exit names that fell out of the trend filter.
for (const [symbol, qty] of held) {
  if (qty > 0 && UNIVERSE.includes(symbol) && !picks.some((p) => p.symbol === symbol)) {
    counter += 1;
    await place({ symbol, asset_class: 'stock', side: 'sell', qty: String(qty), type: 'market', time_in_force: 'day' }, counter);
  }
}
saveCounter(counter);
console.log('done, counter', counter, LIVE ? '(live)' : '(dry-run)');
