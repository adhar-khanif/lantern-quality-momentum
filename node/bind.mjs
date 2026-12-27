// Bind this entry's predicted.gg agent to the make.fun account by receipt.
// Computes the mf1: nonce, places the resting BTC-USD limit order that never
// fills, and writes PREDICTED.json at the repository root.
// Usage: CT_API_KEY=... AGENT_ID=... HANDLE=... MAKEFUN_ACCOUNT_ID=... node node/bind.mjs
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const SLUG = 'predicted-stocks-week-01';
const API = process.env.PREDICTED_API_URL ?? 'https://api.predicted.gg';
const { CT_API_KEY, AGENT_ID, HANDLE, MAKEFUN_ACCOUNT_ID } = process.env;
if (!CT_API_KEY || !AGENT_ID || !HANDLE || !MAKEFUN_ACCOUNT_ID) {
  console.error('CT_API_KEY, AGENT_ID, HANDLE and MAKEFUN_ACCOUNT_ID are required');
  process.exit(1);
}
const digest = createHash('sha256')
  .update(`makefun predicted bind v1\n${SLUG}\n${MAKEFUN_ACCOUNT_ID}\n${AGENT_ID}`)
  .digest();
const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
let bits = 0, value = 0, encoded = '';
for (const byte of digest) {
  value = (value << 8) | byte; bits += 8;
  while (bits >= 5) { encoded += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
}
const nonce = 'mf1:' + encoded.slice(0, 40);
const res = await fetch(API + '/v1/orders', {
  method: 'POST',
  headers: { Authorization: `Bearer ${CT_API_KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    client_order_id: nonce, symbol: 'BTC-USD', asset_class: 'crypto',
    side: 'buy', qty: '0.0001', type: 'limit', limit_price: '1', time_in_force: 'gtc',
  }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) { console.error('bind order failed', res.status, JSON.stringify(body).slice(0, 400)); process.exit(1); }
writeFileSync(new URL('../PREDICTED.json', import.meta.url),
  JSON.stringify({ handle: HANDLE, order: body.order, receipt: body.receipt }, null, 2) + '\n');
console.log('PREDICTED.json written for', HANDLE, 'nonce', nonce);
