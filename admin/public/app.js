// Trader admin panel. Plain DOM, no dependencies; every value from the server goes in as text.

const $ = (id) => document.getElementById(id);
const ROLE_RANK = { viewer: 0, operator: 1, owner: 2 };
let me = { id: '', role: 'viewer' };
let refreshTimer = null;

// ---------- helpers ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || body?.detail || body?.comment || `Request failed (${status})`);
    this.status = status;
    this.body = body;
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { accept: 'application/json' };
  if (method !== 'GET') headers['x-trader-admin'] = '1';
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  if (res.status === 401) {
    location.reload(); // Access sends the browser to its sign-in page
    throw new ApiError(401, { message: 'Signing in again…' });
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

function can(role) { return ROLE_RANK[me.role] >= ROLE_RANK[role]; }

function banner(message, kind = 'error') {
  const b = $('banner');
  if (!message) { b.hidden = true; return; }
  b.className = `banner ${kind === 'info' ? 'info' : ''}`;
  b.textContent = message;
  b.hidden = false;
}

const nf = (digits) => new Intl.NumberFormat(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const money = (v, digits = 2) => (typeof v === 'number' ? nf(digits).format(v) : '–');
const num = (v) => (typeof v === 'number' ? String(v) : '–');
const signed = (v, digits = 2) => h('span', { class: v > 0 ? 'up' : v < 0 ? 'down' : '' }, money(v, digits));

// MT5 stamps times in the trade server's clock, written like Unix time: show them as server time.
function serverTime(sec) {
  if (!sec) return '–';
  return new Date(sec * 1000).toLocaleString(undefined, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium' });
}
function localTime(ms) {
  if (!ms) return '–';
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}
function duration(s) {
  if (typeof s !== 'number') return '–';
  const d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${hr}h` : hr ? `${hr}h ${m}m` : `${m}m ${s % 60}s`;
}

const POSITION_TYPE = { 0: 'Buy', 1: 'Sell' };
const ORDER_TYPE = { 0: 'Buy', 1: 'Sell', 2: 'Buy Limit', 3: 'Sell Limit', 4: 'Buy Stop', 5: 'Sell Stop', 6: 'Buy Stop Limit', 7: 'Sell Stop Limit', 8: 'Close By' };
const DEAL_TYPE = { 0: 'Buy', 1: 'Sell', 2: 'Balance', 3: 'Credit', 4: 'Charge', 5: 'Correction', 6: 'Bonus', 7: 'Commission' };
const DEAL_ENTRY = { 0: 'In', 1: 'Out', 2: 'In/Out', 3: 'Out by' };

function table(columns, rows, empty = 'Nothing here.') {
  if (!rows.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'table-wrap' },
    h('table', {},
      h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: c.num ? 'num' : '' }, c.label)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, columns.map((c) => h('td', { class: c.num ? 'num' : '' }, c.value(r)))))),
    ));
}

function card(title, count, ...content) {
  return h('div', { class: 'card' }, h('h2', {}, title, count === undefined ? null : h('span', { class: 'count' }, `(${count})`)), ...content);
}

function confirmDialog(title, body, okLabel = 'OK', danger = true) {
  return new Promise((resolve) => {
    const dlg = $('dialog');
    $('dialog-title').textContent = title;
    $('dialog-body').replaceChildren(...(Array.isArray(body) ? body : [body]));
    const ok = $('dialog-ok');
    ok.textContent = okLabel;
    ok.className = danger ? 'danger' : '';
    dlg.returnValue = '';
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
  });
}

async function act(label, fn) {
  try {
    banner(null);
    await fn();
    banner(`${label}: done.`, 'info');
  } catch (e) {
    banner(`${label} failed: ${e.message}`);
  }
  await render();
}

// ---------- views ----------

const views = {
  overview: { title: 'Overview', role: 'viewer', render: renderOverview, refresh: 10 },
  trading: { title: 'Positions & orders', role: 'viewer', render: renderTrading, refresh: 10 },
  history: { title: 'History', role: 'viewer', render: renderHistory },
  alerts: { title: 'Price alerts', role: 'viewer', render: renderAlerts },
  notifications: { title: 'Notifications', role: 'viewer', render: renderNotifications },
  phones: { title: 'Phones', role: 'viewer', render: renderPhones },
  logs: { title: 'Logs', role: 'viewer', render: renderLogs },
  activity: { title: 'Activity', role: 'viewer', render: renderActivity },
  people: { title: 'People', role: 'owner', render: renderPeople },
};

async function renderOverview() {
  const o = await api('/api/overview');
  const g = o.gateway || {};
  const t = o.terminal || {};
  const a = o.account;
  const digits = a?.currency_digits ?? 2;
  const kv = (pairs) => h('dl', { class: 'kv' }, pairs.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  const yes = (v, good = 'On', bad = 'Off') => h('span', { class: v ? 'ok' : 'warn' }, v ? good : bad);
  return [
    h('div', { class: 'tiles' },
      h('div', { class: 'tile' }, h('h3', {}, 'Account'),
        a ? [
          h('div', { class: 'big' }, `${money(a.equity, digits)} ${a.currency}`),
          h('p', { class: 'sub' }, 'Equity'),
          kv([
            ['Login', `${a.login} · ${a.server}`],
            ['Name', a.name],
            ['Type', a.trade_mode === 0 ? 'Demo' : a.trade_mode === 1 ? 'Contest' : 'Real'],
            ['Balance', money(a.balance, digits)],
            ['Floating profit', signed(a.profit, digits)],
            ['Margin', money(a.margin, digits)],
            ['Free margin', money(a.margin_free, digits)],
            ['Margin level', a.margin ? `${money(a.margin_level)} %` : '–'],
            ['Leverage', `1:${a.leverage}`],
          ]),
        ] : h('p', { class: 'muted' }, 'No account logged in to the terminal.')),
      h('div', { class: 'tile' }, h('h3', {}, 'Terminal'),
        kv([
          ['Link to terminal', yes(o.connected, 'Connected', 'Not connected')],
          ['Trade server', yes(t.connected, 'Connected', 'Not connected')],
          ['Algo Trading', yes(t.trade_allowed && !t.tradeapi_disabled)],
          ['Ping', t.ping_last ? `${Math.round(t.ping_last / 1000)} ms` : '–'],
          ['Build', num(t.build)],
          ['Server clock', o.server_time_offset_s == null ? 'unknown' : `UTC${o.server_time_offset_s >= 0 ? '+' : '−'}${Math.abs(o.server_time_offset_s / 3600)}`],
        ])),
      h('div', { class: 'tile' }, h('h3', {}, 'Gateway'),
        kv([
          ['Status', h('span', { class: 'ok' }, 'Running')],
          ['Up for', duration(g.uptime_s)],
          ['Started', localTime(g.started_at)],
          ['Terminal reconnects', num(g.terminal_reconnects)],
          ['Version', g.version ?? '–'],
        ])),
      h('div', { class: 'tile' }, h('h3', {}, 'Notifications'),
        kv([
          ['Remote push', g.push ? yes(g.push.enabled) : '–'],
          ['Push content', g.push?.content ?? '–'],
          ['Phones registered', num(g.push?.devices)],
          ['Active price alerts', num(g.alerts_active)],
          ['Unread notifications', num(g.notifications_unread)],
        ])),
    ),
  ];
}

async function renderTrading() {
  const [positions, orders] = await Promise.all([api('/api/positions'), api('/api/orders')]);
  const operator = can('operator');
  const closeBtn = (p) => h('button', {
    class: 'small danger',
    onclick: async () => {
      const vol = h('input', { type: 'number', step: 'any', min: '0', placeholder: `${p.volume} (all)` });
      const ok = await confirmDialog(`Close #${p.ticket}?`, [
        h('p', {}, `${POSITION_TYPE[p.type] ?? p.type} ${p.volume} ${p.symbol} at market. Floating profit ${money(p.profit)}.`),
        h('label', {}, 'Volume to close (leave empty for all)', vol),
      ], 'Close position');
      if (!ok) return;
      const body = vol.value ? { volume: Number(vol.value) } : {};
      await act(`Close #${p.ticket}`, () => api(`/api/positions/${p.ticket}/close`, { method: 'POST', body }));
    },
  }, 'Close');
  const cancelBtn = (o) => h('button', {
    class: 'small danger',
    onclick: async () => {
      if (!(await confirmDialog(`Cancel order #${o.ticket}?`, h('p', {}, `${ORDER_TYPE[o.type] ?? o.type} ${o.volume_current} ${o.symbol} at ${o.price_open}.`), 'Cancel order'))) return;
      await act(`Cancel #${o.ticket}`, () => api(`/api/orders/${o.ticket}`, { method: 'DELETE' }));
    },
  }, 'Cancel');
  const total = positions.reduce((s, p) => s + (p.profit || 0), 0);
  return [
    card('Open positions', positions.length, table([
      { label: 'Ticket', value: (p) => p.ticket },
      { label: 'Opened (server time)', value: (p) => serverTime(p.time) },
      { label: 'Symbol', value: (p) => p.symbol },
      { label: 'Type', value: (p) => h('span', { class: p.type === 0 ? 'up' : 'down' }, POSITION_TYPE[p.type] ?? p.type) },
      { label: 'Volume', num: true, value: (p) => p.volume },
      { label: 'Open price', num: true, value: (p) => p.price_open },
      { label: 'Current', num: true, value: (p) => p.price_current },
      { label: 'S/L', num: true, value: (p) => p.sl || '–' },
      { label: 'T/P', num: true, value: (p) => p.tp || '–' },
      { label: 'Swap', num: true, value: (p) => money(p.swap) },
      { label: 'Profit', num: true, value: (p) => signed(p.profit) },
      ...(operator ? [{ label: '', value: closeBtn }] : []),
    ], positions, 'No open positions.'),
    positions.length ? h('div', { class: 'empty' }, 'Total floating profit: ', signed(total)) : null),
    card('Pending orders', orders.length, table([
      { label: 'Ticket', value: (o) => o.ticket },
      { label: 'Placed (server time)', value: (o) => serverTime(o.time_setup) },
      { label: 'Symbol', value: (o) => o.symbol },
      { label: 'Type', value: (o) => ORDER_TYPE[o.type] ?? o.type },
      { label: 'Volume', num: true, value: (o) => o.volume_current },
      { label: 'Price', num: true, value: (o) => o.price_open },
      { label: 'S/L', num: true, value: (o) => o.sl || '–' },
      { label: 'T/P', num: true, value: (o) => o.tp || '–' },
      ...(operator ? [{ label: '', value: cancelBtn }] : []),
    ], orders, 'No pending orders.')),
    operator ? null : h('p', { class: 'sub' }, 'Closing positions and cancelling orders needs the operator role.'),
  ];
}

const historyRange = { from: '', to: '' };
async function renderHistory() {
  const today = new Date();
  if (!historyRange.from) {
    historyRange.to = today.toISOString().slice(0, 10);
    historyRange.from = new Date(today.getTime() - 7 * 86400e3).toISOString().slice(0, 10);
  }
  const deals = await api(`/api/history/deals?from=${historyRange.from}&to=${historyRange.to}T23:59:59Z`);
  const from = h('input', { type: 'date', value: historyRange.from });
  const to = h('input', { type: 'date', value: historyRange.to });
  const trades = deals.filter((d) => d.type === 0 || d.type === 1);
  const sum = (k, list = deals) => list.reduce((s, d) => s + (d[k] || 0), 0);
  const deposits = deals.filter((d) => d.type === 2).reduce((s, d) => s + d.profit, 0);
  return [
    card('Deals', deals.length,
      h('div', { class: 'toolbar' },
        h('label', {}, 'From', from), h('label', {}, 'To', to),
        h('button', { onclick: () => { historyRange.from = from.value; historyRange.to = to.value; render(); } }, 'Show')),
      h('div', { class: 'empty' },
        'Trading profit ', signed(sum('profit', trades)), ' · commission ', money(sum('commission')), ' · swap ', money(sum('swap')),
        ' · deposits and withdrawals ', signed(deposits)),
      table([
        { label: 'Time (server)', value: (d) => serverTime(d.time) },
        { label: 'Deal', value: (d) => d.ticket },
        { label: 'Symbol', value: (d) => d.symbol || '–' },
        { label: 'Type', value: (d) => DEAL_TYPE[d.type] ?? d.type },
        { label: 'Entry', value: (d) => (d.type <= 1 ? DEAL_ENTRY[d.entry] ?? d.entry : '–') },
        { label: 'Volume', num: true, value: (d) => (d.volume || '–') },
        { label: 'Price', num: true, value: (d) => (d.price || '–') },
        { label: 'Commission', num: true, value: (d) => money(d.commission) },
        { label: 'Swap', num: true, value: (d) => money(d.swap) },
        { label: 'Profit', num: true, value: (d) => signed(d.profit) },
        { label: 'Comment', value: (d) => d.comment || '' },
      ], [...deals].reverse(), 'No deals in this period.')),
  ];
}

async function renderAlerts() {
  const alerts = await api('/api/alerts');
  const operator = can('operator');
  const symbol = h('input', { placeholder: 'EURUSD', size: 10, required: true });
  const field = h('select', {}, h('option', { value: 'bid' }, 'Bid'), h('option', { value: 'ask' }, 'Ask'));
  const condition = h('select', {}, h('option', { value: 'above' }, 'at or above'), h('option', { value: 'below' }, 'at or below'));
  const price = h('input', { type: 'number', step: 'any', min: '0', placeholder: 'Price', required: true });
  const comment = h('input', { placeholder: 'Comment (optional)', maxlength: 200 });
  const form = h('form', {
    class: 'toolbar',
    onsubmit: async (e) => {
      e.preventDefault();
      await act('Add alert', () => api('/api/alerts', { method: 'POST', body: {
        symbol: symbol.value.trim(), field: field.value, condition: condition.value, price: Number(price.value), comment: comment.value,
      } }));
    },
  }, h('label', {}, 'Symbol', symbol), h('label', {}, 'Price', field), h('label', {}, 'Condition', condition), h('label', {}, 'Value', price),
  h('label', {}, 'Comment', comment), h('button', { type: 'submit' }, 'Add alert'));
  const state = (a) => (a.triggered ? h('span', { class: 'muted' }, `Fired ${localTime(a.triggered)}`) : a.enabled ? h('span', { class: 'ok' }, 'Active') : h('span', { class: 'warn' }, 'Off'));
  return [
    card('Price alerts', alerts.length, operator ? form : null, table([
      { label: 'Symbol', value: (a) => a.symbol },
      { label: 'When', value: (a) => `${a.field} ${a.condition === 'above' ? '≥' : '≤'} ${a.price}` },
      { label: 'State', value: state },
      { label: 'Created', value: (a) => localTime(a.created) },
      { label: 'Comment', value: (a) => a.comment || '' },
      ...(operator ? [{ label: '', value: (a) => h('button', { class: 'small secondary', onclick: async () => {
        if (await confirmDialog('Delete alert?', h('p', {}, `${a.symbol} ${a.field} ${a.condition} ${a.price}`), 'Delete')) {
          await act('Delete alert', () => api(`/api/alerts/${a.id}`, { method: 'DELETE' }));
        }
      } }, 'Delete') }] : []),
    ], alerts, 'No price alerts.')),
  ];
}

async function renderNotifications() {
  const n = await api('/api/notifications');
  return [
    card('Notifications', n.items.length, h('div', { class: 'empty' }, `${n.unread} unread in the app.`), table([
      { label: 'Time', value: (x) => localTime(x.time ?? x.created) },
      { label: 'Kind', value: (x) => x.kind },
      { label: 'Title', value: (x) => x.title },
      { label: 'Details', value: (x) => x.body },
      { label: 'Read', value: (x) => (x.read ? 'Yes' : h('span', { class: 'warn' }, 'No')) },
    ], n.items, 'No notifications.')),
  ];
}

async function renderPhones() {
  const p = await api('/api/phones');
  const operator = can('operator');
  const kinds = (k) => Object.entries(k || {}).filter(([, v]) => v).map(([n]) => ({ priceAlerts: 'alerts', trades: 'trades', orders: 'orders', balance: 'balance' }[n] ?? n)).join(', ') || 'none';
  return [
    card('Phones registered for push', p.devices.length,
      h('div', { class: 'empty' }, `Remote push is ${p.enabled ? 'on' : 'off'} (${p.content} content).`),
      table([
        { label: 'Phone', value: (d) => d.token },
        { label: 'Receives', value: (d) => kinds(d.kinds) },
        { label: 'Registered', value: (d) => localTime(d.registered) },
        ...(operator ? [{ label: '', value: (d) => h('button', { class: 'small danger', onclick: async () => {
          if (await confirmDialog('Remove this phone?', h('p', {}, `Phone ${d.token} stops receiving notifications until the app registers it again.`), 'Remove')) {
            await act('Remove phone', () => api(`/api/phones/${d.id}/remove`, { method: 'POST' }));
          }
        } }, 'Remove') }] : []),
      ], p.devices, 'No phones registered.')),
  ];
}

const logState = { source: 'gateway', lines: 200 };
async function renderLogs() {
  const data = await api(`/api/logs?source=${logState.source}&lines=${logState.lines}`);
  const source = h('select', {}, ['gateway', 'gateway-launcher', 'tunnel', 'tunnel-launcher'].map((s) => h('option', { value: s, selected: s === logState.source }, s)));
  const lines = h('select', {}, [100, 200, 500, 1000].map((n) => h('option', { value: n, selected: n === logState.lines }, n)));
  return [
    card('Logs', undefined,
      h('div', { class: 'toolbar' }, h('label', {}, 'Log', source), h('label', {}, 'Lines', lines),
        h('button', { onclick: () => { logState.source = source.value; logState.lines = Number(lines.value); render(); } }, 'Show')),
      data.available
        ? h('pre', { class: 'log' }, data.lines.join('\n') || '(empty)')
        : h('div', { class: 'empty' }, 'This log is not available (the gateway was not started by scripts/windows).')),
  ];
}

async function renderActivity() {
  const rows = await api('/api/activity?limit=200');
  return [
    card('Changes made through this panel', rows.length, table([
      { label: 'Time', value: (r) => localTime(r.at) },
      { label: 'Who', value: (r) => r.actor },
      { label: 'Action', value: (r) => r.action },
      { label: 'Target', value: (r) => r.target },
      { label: 'Result', value: (r) => (r.ok ? h('span', { class: 'ok' }, 'Done') : h('span', { class: 'down' }, 'Failed')) },
      { label: 'Details', value: (r) => r.detail },
    ], rows, 'Nothing has been changed yet.')),
  ];
}

async function renderPeople() {
  const people = await api('/api/people');
  const email = h('input', { type: 'email', placeholder: 'name@example.com', required: true, size: 28 });
  const role = h('select', {}, ['viewer', 'operator', 'owner'].map((r) => h('option', { value: r }, r)));
  const roleSelect = (p) => {
    if (p.fixed || p.id === me.id) return h('span', { class: 'badge' }, p.role);
    const sel = h('select', { onchange: async () => act(`Change role of ${p.id}`, () => api('/api/people', { method: 'PUT', body: { id: p.id, role: sel.value } })) },
      ['viewer', 'operator', 'owner'].map((r) => h('option', { value: r, selected: r === p.role }, r)));
    return sel;
  };
  return [
    card('People who can use this panel', people.length,
      h('form', { class: 'toolbar', onsubmit: async (e) => {
        e.preventDefault();
        await act(`Add ${email.value}`, () => api('/api/people', { method: 'PUT', body: { id: email.value, role: role.value } }));
      } }, h('label', {}, 'Email', email), h('label', {}, 'Role', role), h('button', { type: 'submit' }, 'Add person')),
      h('div', { class: 'empty' }, 'Viewers see everything. Operators can also close positions, cancel orders, manage alerts and remove phones. Owners can also manage people. People sign in with this email through Cloudflare Access.'),
      table([
        { label: 'Email', value: (p) => p.id },
        { label: 'Role', value: roleSelect },
        { label: 'Added by', value: (p) => p.added_by },
        { label: 'Added', value: (p) => (p.added_at ? localTime(p.added_at) : '–') },
        { label: '', value: (p) => (p.fixed ? h('span', { class: 'muted' }, 'set on the server') : p.id === me.id ? '' : h('button', { class: 'small secondary', onclick: async () => {
          if (await confirmDialog(`Remove ${p.id}?`, h('p', {}, 'They will no longer be able to use the panel.'), 'Remove')) {
            await act(`Remove ${p.id}`, () => api(`/api/people/${encodeURIComponent(p.id)}`, { method: 'DELETE' }));
          }
        } }, 'Remove')) },
      ], people)),
  ];
}

// ---------- shell ----------

function currentView() {
  const name = location.hash.slice(1);
  return views[name] && can(views[name].role) ? name : 'overview';
}

function renderNav(active) {
  $('nav').replaceChildren(...Object.entries(views).filter(([, v]) => can(v.role)).map(([k, v]) =>
    h('a', { href: `#${k}`, class: k === active ? 'active' : '' }, v.title)));
}

async function updatePill() {
  const pill = $('gateway-pill');
  try {
    const o = await api('/api/overview');
    pill.textContent = o.connected ? 'Gateway online' : 'Terminal not connected';
    pill.className = `pill ${o.connected ? 'ok' : 'bad'}`;
  } catch {
    pill.textContent = 'Gateway offline';
    pill.className = 'pill bad';
  }
}

async function render() {
  const name = currentView();
  const view = views[name];
  renderNav(name);
  clearTimeout(refreshTimer);
  const head = [h('h1', {}, view.title)];
  try {
    const content = await view.render();
    $('view').replaceChildren(...head, ...content.filter(Boolean));
  } catch (e) {
    $('view').replaceChildren(...head, h('div', { class: 'banner' },
      e.status === 502 ? 'The gateway is not reachable: the gateway PC is off, asleep or offline.' : e.message));
  }
  if (view.refresh) refreshTimer = setTimeout(() => { if (!document.querySelector('dialog[open]')) render(); }, view.refresh * 1000);
}

async function start() {
  try {
    me = await api('/api/me');
  } catch (e) {
    $('view').replaceChildren(h('h1', {}, 'No access'), h('p', {}, e.message));
    $('me-id').textContent = '';
    return;
  }
  $('me-id').textContent = me.id;
  $('me-role').textContent = me.role;
  window.addEventListener('hashchange', () => { banner(null); render(); });
  await render();
  updatePill();
  setInterval(updatePill, 30000);
}

start();
