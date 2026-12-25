'use strict';
// Yalla Stock — stock + sales tracker for Yalla Wear (hoodies, t-shirts, shorts… any product).
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const Database = require('better-sqlite3');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const RECEIPTS_DIR = path.join(DATA_DIR, 'receipts');
const CATALOG_DIR = path.join(DATA_DIR, 'catalog');
fs.mkdirSync(RECEIPTS_DIR, { recursive: true });

// USERS="zaven:secret1,zohrab:secret2"
const USERS = Object.fromEntries(
  (process.env.USERS || 'zaven:yalla123,zohrab:yalla123')
    .split(',')
    .map((pair) => pair.trim().split(':'))
    .filter(([u, p]) => u && p)
    .map(([u, p]) => [u.toLowerCase(), p])
);
const DEFAULT_PASSWORDS = !process.env.USERS;
if (DEFAULT_PASSWORDS) console.warn('[yalla] USERS env not set — using default passwords. Set USERS before going live.');

const db = new Database(path.join(DATA_DIR, 'yalla.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Guard against a database from the single-product preview build.
const legacy = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='colors'").get()
  && !db.prepare('PRAGMA table_info(colors)').all().some((c) => c.name === 'product_id');
if (legacy) {
  console.error('[yalla] This data folder holds a database from the preview build. Start with an empty /data volume.');
  process.exit(1);
}

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  printable INTEGER NOT NULL DEFAULT 1,
  print_front INTEGER NOT NULL DEFAULT 0 CHECK (print_front >= 0),
  print_front_back INTEGER NOT NULL DEFAULT 0 CHECK (print_front_back >= 0),
  sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS colors (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, name_ar TEXT NOT NULL DEFAULT '', hex TEXT NOT NULL DEFAULT '#888888',
  sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, UNIQUE (product_id, name));
CREATE TABLE IF NOT EXISTS sizes (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, UNIQUE (product_id, name));
CREATE TABLE IF NOT EXISTS stock (
  color_id INTEGER NOT NULL REFERENCES colors(id), size_id INTEGER NOT NULL REFERENCES sizes(id),
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0), PRIMARY KEY (color_id, size_id));
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
  customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL DEFAULT '', customer_instagram TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT, cancelled_by TEXT, receipt_token TEXT UNIQUE);
-- sale lines keep a snapshot of names, so renaming/removing products later never changes old receipts
CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  color_id INTEGER NOT NULL REFERENCES colors(id), size_id INTEGER NOT NULL REFERENCES sizes(id),
  product_name TEXT NOT NULL, product_name_ar TEXT NOT NULL DEFAULT '',
  color_name TEXT NOT NULL, color_name_ar TEXT NOT NULL DEFAULT '', color_hex TEXT NOT NULL, size_name TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0), unit_price INTEGER NOT NULL,
  print_type TEXT NOT NULL CHECK (print_type IN ('none','front','front_back')),
  print_price INTEGER NOT NULL DEFAULT 0, line_total INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
  color_id INTEGER NOT NULL REFERENCES colors(id), size_id INTEGER NOT NULL REFERENCES sizes(id), delta INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('sale','cancel','restock','adjust','opening')),
  sale_id INTEGER, note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_mov_created ON movements(created_at);
CREATE INDEX IF NOT EXISTS idx_colors_product ON colors(product_id);
CREATE INDEX IF NOT EXISTS idx_sizes_product ON sizes(product_id);
`);

const DEFAULT_SETTINGS = {
  low_threshold: '1',
  high_threshold: '6',
  currency: 'SYP',
  shop_phone: '',
  shop_instagram: '',
  receipt_note: 'Thank you for choosing Yalla Wear!',
  logo: '',
};
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(k, v);

// ---------- client book ----------
// Every client is saved once (name + WhatsApp number / Instagram + note). Sales point to their client.
// Sales still keep their own copy of the name and contact, so editing a client never changes old receipts.
db.exec(`
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', instagram TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_by TEXT NOT NULL, updated_at TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_name ON clients(lower(name));
`);
if (!db.prepare('PRAGMA table_info(sales)').all().some((c) => c.name === 'client_id')) {
  db.exec('ALTER TABLE sales ADD COLUMN client_id INTEGER REFERENCES clients(id)');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_sales_client ON sales(client_id)');
// one-time: build the client book from the clients of past sales (latest contact wins)
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'clients_seeded'").get()) {
  db.transaction(() => {
    const rows = db.prepare(`SELECT trim(customer_name) name, customer_phone phone, customer_instagram instagram, created_at, created_by
      FROM sales ORDER BY id DESC`).all();
    const add = db.prepare(`INSERT OR IGNORE INTO clients (name, phone, instagram, created_at, created_by, updated_at) VALUES (?,?,?,?,?,?)`);
    const fillPhone = db.prepare("UPDATE clients SET phone = ? WHERE lower(name) = lower(?) AND phone = ''");
    const fillIg = db.prepare("UPDATE clients SET instagram = ? WHERE lower(name) = lower(?) AND instagram = ''");
    for (const r of rows) {
      if (!r.name) continue;
      add.run(r.name, r.phone || '', r.instagram || '', r.created_at, r.created_by, r.created_at);
      if (r.phone) fillPhone.run(r.phone, r.name);
      if (r.instagram) fillIg.run(r.instagram, r.name);
    }
    db.exec('UPDATE sales SET client_id = (SELECT c.id FROM clients c WHERE lower(c.name) = lower(trim(sales.customer_name))) WHERE client_id IS NULL');
    insertSetting.run('clients_seeded', '1');
  })();
}

// ---------- gifts + editable sales ----------
// A sale can be a gift: who it's for, a message, a gift receipt without prices, and a wrapping fee.
// Single lines can be free (giveaways). updated_at changes on every edit so the receipt PDF is made again.
const addColumn = (table, col, def) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};
addColumn('sales', 'gift', 'INTEGER NOT NULL DEFAULT 0');
addColumn('sales', 'gift_to', "TEXT NOT NULL DEFAULT ''");
addColumn('sales', 'gift_message', "TEXT NOT NULL DEFAULT ''");
addColumn('sales', 'gift_hide_prices', 'INTEGER NOT NULL DEFAULT 0');
addColumn('sales', 'gift_wrap', 'INTEGER NOT NULL DEFAULT 0');
addColumn('sales', 'updated_at', 'TEXT');
addColumn('sale_items', 'free', 'INTEGER NOT NULL DEFAULT 0');
// handed over to the client (set from the to-do list or the sale)
addColumn('sales', 'delivered_at', 'TEXT');
addColumn('sales', 'delivered_by', 'TEXT');
// wholesale: a price for shops buying in bulk and the least pieces per order (0 = not sold wholesale)
addColumn('products', 'wholesale_price', 'INTEGER NOT NULL DEFAULT 0');
addColumn('products', 'wholesale_min', 'INTEGER NOT NULL DEFAULT 1');
insertSetting.run('gift_wrap_price', '0');

// ---------- finance: costs, expenses ----------
// Money is whole numbers: SYP as whole pounds, USD as cents. Every record that used a dollar amount
// keeps the rate of that day, so changing today's rate never rewrites old profit.
addColumn('products', 'cost', 'INTEGER CHECK (cost IS NULL OR cost >= 0)'); // NULL = not set yet
addColumn('products', 'cost_currency', "TEXT NOT NULL DEFAULT 'SYP'");
addColumn('products', 'print_front_cost', 'INTEGER NOT NULL DEFAULT 0 CHECK (print_front_cost >= 0)');
addColumn('products', 'print_front_back_cost', 'INTEGER NOT NULL DEFAULT 0 CHECK (print_front_back_cost >= 0)');
// cost of one piece (with its print) in SYP, frozen at the moment of the sale. NULL = sold before costs were set.
addColumn('sale_items', 'unit_cost', 'INTEGER');
addColumn('sale_items', 'usd_rate', 'INTEGER');
// what a restock batch cost
addColumn('movements', 'unit_cost', 'INTEGER');
addColumn('movements', 'cost_amount', 'INTEGER');
addColumn('movements', 'cost_currency', 'TEXT');
addColumn('movements', 'usd_rate', 'INTEGER');
db.exec(`
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY, spent_on TEXT NOT NULL, category TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL CHECK (currency IN ('SYP','USD')),
  usd_rate INTEGER, amount_syp INTEGER NOT NULL CHECK (amount_syp >= 0),
  paid_by TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, created_by TEXT NOT NULL, deleted_at TEXT, deleted_by TEXT);
CREATE INDEX IF NOT EXISTS idx_expenses_day ON expenses(spent_on);
`);
insertSetting.run('usd_rate', '');
// what printing on a wholesaler's own piece costs you (SYP); '' = not set
insertSetting.run('own_print_cost_front', '');
insertSetting.run('own_print_cost_front_back', '');

// ---------- payments + partners ----------
// A sale or wholesale order is paid in one or more payments (deposit, the rest later…). Each payment says who
// received the money. The old paid flag stays and is kept in step: 1 only when the payments cover the total.
// cash_moves are the other ways money moves between people: putting money in, taking it out, handing cash
// over, paying for stock, and fixing a cash count.
db.exec(`
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('sale','ws_order')), ref_id INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0), received_by TEXT NOT NULL, paid_on TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, created_by TEXT NOT NULL, deleted_at TEXT, deleted_by TEXT);
CREATE INDEX IF NOT EXISTS idx_payments_ref ON payments(kind, ref_id);
CREATE TABLE IF NOT EXISTS cash_moves (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('invest','withdraw','transfer','purchase','adjust')),
  holder TEXT NOT NULL, to_holder TEXT, amount_syp INTEGER NOT NULL,
  amount INTEGER, currency TEXT, usd_rate INTEGER, on_date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, created_by TEXT NOT NULL, deleted_at TEXT, deleted_by TEXT);
CREATE INDEX IF NOT EXISTS idx_cash_moves_day ON cash_moves(on_date);
`);
// '' = split equally between the logins
insertSetting.run('partner_split', '');
// reminders for money owed, and the restock plan
db.exec(`
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('sale','ws_order')), ref_id INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT '', sent_at TEXT NOT NULL, sent_by TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_reminders_ref ON reminders(kind, ref_id);
CREATE TABLE IF NOT EXISTS owed_alerts (kind TEXT NOT NULL, ref_id INTEGER NOT NULL, notified_at TEXT NOT NULL, PRIMARY KEY (kind, ref_id));
CREATE TABLE IF NOT EXISTS restock_alerts (color_id INTEGER NOT NULL, size_id INTEGER NOT NULL, notified_at TEXT NOT NULL, PRIMARY KEY (color_id, size_id));
`);
insertSetting.run('owed_remind_days', '7'); // phones get a nudge when a payment has waited this many days (0 = never)
insertSetting.run('restock_cover_days', '30'); // order enough to last this many days
insertSetting.run('restock_lead_days', '7'); // how long the supplier takes
// ---- public catalog (/shop): photos, descriptions, and what is in stock right now ----
addColumn('products', 'catalog', 'INTEGER NOT NULL DEFAULT 1');
addColumn('products', 'description', "TEXT NOT NULL DEFAULT ''");
addColumn('products', 'description_ar', "TEXT NOT NULL DEFAULT ''");
db.exec(`
CREATE TABLE IF NOT EXISTS product_photos (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id), color_id INTEGER REFERENCES colors(id),
  file TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, created_by TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_product_photos ON product_photos(product_id, sort);
CREATE TABLE IF NOT EXISTS shop_hits (day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind));
`);
insertSetting.run('catalog_on', '1');
insertSetting.run('catalog_phone', ''); // WhatsApp for orders; '' = the shop phone
insertSetting.run('catalog_instagram', ''); // '' = the shop Instagram
insertSetting.run('catalog_note', '');
insertSetting.run('catalog_note_ar', '');
insertSetting.run('catalog_few_left', '1'); // show "only 2 left" when a size is running out
// orders sent from the catalog: they wait here until someone makes the sale or declines them.
// items is JSON [{ product_id, color_id, size_id, product, product_ar, color, color_ar, hex, size, print, qty, unit }]
// sale_id has no foreign key on purpose: deleting a cancelled sale must still work.
db.exec(`
CREATE TABLE IF NOT EXISTS shop_orders (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'en', channel TEXT NOT NULL DEFAULT 'wa', items TEXT NOT NULL, total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', sale_id INTEGER, handled_at TEXT, handled_by TEXT);
CREATE INDEX IF NOT EXISTS idx_shop_orders_status ON shop_orders(status, created_at);
`);
insertSetting.run('catalog_hold_hours', '24'); // a new catalog order keeps its pieces off the catalog this long (0 = don't hold)
// "tell me when it's back": a client leaves a number for a sold-out size. status waiting → told / dropped.
// alerted_at = the phones were told this size is back (cleared when it sells out again, so they hear it next time too)
db.exec(`
CREATE TABLE IF NOT EXISTS back_requests (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, product_id INTEGER NOT NULL, color_id INTEGER NOT NULL, size_id INTEGER NOT NULL,
  name TEXT NOT NULL, phone TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'en', status TEXT NOT NULL DEFAULT 'waiting',
  alerted_at TEXT, done_at TEXT, done_by TEXT);
CREATE INDEX IF NOT EXISTS idx_back_requests ON back_requests(status, color_id, size_id);
`);
// one time: every sale already marked paid becomes one payment for its total, received by whoever made the sale
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'payments_seeded'").get()) {
  db.transaction(() => {
    db.prepare(`INSERT INTO payments (kind, ref_id, amount, received_by, paid_on, note, created_at, created_by)
      SELECT 'sale', id, total, created_by, substr(created_at, 1, 10), 'Paid before part payments', created_at, created_by
      FROM sales WHERE paid = 1 AND total > 0`).run();
    insertSetting.run('payments_seeded', '1');
  })();
}

// ---------- helpers ----------
const getSettings = () => Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
const int = (v, def = 0) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : def; };
const nowISO = () => new Date().toISOString();
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const cleanInstagram = (v) => String(v || '').trim()
  .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@+/, '').replace(/[/?#].*$/, '')
  .replace(/[^A-Za-z0-9._]/g, '').slice(0, 30);
// SYP per 1 USD from settings, or null when nobody has set it yet
const usdRate = () => { const r = int(getSettings().usd_rate, 0); return r > 0 ? r : null; };
const currencyOf = (v) => (String(v).toUpperCase() === 'USD' ? 'USD' : 'SYP');
// amount in its own minor units (SYP pounds / USD cents) → SYP; null if a dollar amount has no rate
const toSyp = (amount, currency, rate) => {
  if (amount == null) return null;
  if (currency !== 'USD') return amount;
  return rate ? Math.round((amount * rate) / 100) : null;
};
// one piece of this product with this print, in SYP at this rate (null if the cost is not set)
const pieceCostSyp = (p, printType, rate) => {
  if (p.cost == null) return null;
  const extra = printType === 'front' ? p.print_front_cost : printType === 'front_back' ? p.print_front_back_cost : 0;
  return toSyp(p.cost + (extra || 0), p.cost_currency, rate);
};
const ensureStockRows = () => db.prepare(`INSERT OR IGNORE INTO stock (color_id, size_id, qty)
  SELECT c.id, s.id, 0 FROM colors c JOIN sizes s ON s.product_id = c.product_id`).run();

// ---------- products (create / edit with colors + sizes in one go) ----------
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', 'XXXL', '4XL', '5XL'];
function saveProduct(spec, productId) {
  const name = String(spec.name || '').trim().slice(0, 40);
  if (!name) throw new HttpError(400, 'Product name is required');
  const price = int(spec.price, -1);
  if (price < 0) throw new HttpError(400, 'Price must be 0 or more');
  const printable = spec.printable ? 1 : 0;
  const pf = Math.max(0, int(spec.print_front));
  const pfb = Math.max(0, int(spec.print_front_back));
  const wsPrice = Math.max(0, int(spec.wholesale_price));
  const wsMin = Math.max(1, int(spec.wholesale_min, 1));
  // what one piece costs you: SYP pounds or USD cents. Empty = not set yet.
  const cost = spec.cost == null || spec.cost === '' ? null : int(spec.cost, -1);
  if (cost != null && cost < 0) throw new HttpError(400, 'Cost must be 0 or more');
  const costCur = currencyOf(spec.cost_currency);
  const pfc = Math.max(0, int(spec.print_front_cost));
  const pfbc = Math.max(0, int(spec.print_front_back_cost));
  const colors = Array.isArray(spec.colors) ? spec.colors : [];
  const sizes = Array.isArray(spec.sizes) ? spec.sizes : [];
  const dup = (arr) => { const seen = new Set(); for (const a of arr) { const k = a.toLowerCase(); if (seen.has(k)) return a; seen.add(k); } return null; };
  const cNames = colors.map((c) => String(c.name || '').trim());
  const sNames = sizes.map((s) => String(s.name || '').trim().toUpperCase());
  if (cNames.some((n) => !n)) throw new HttpError(400, 'Every color needs a name');
  if (sNames.some((n) => !n)) throw new HttpError(400, 'Every size needs a name');
  const dc = dup(cNames); if (dc) throw new HttpError(400, `Color "${dc}" is added twice`);
  const ds = dup(sNames); if (ds) throw new HttpError(400, `Size "${ds}" is added twice`);

  return db.transaction(() => {
    let id = productId;
    if (id) {
      const r = db.prepare(`UPDATE products SET name=?, name_ar=?, price=?, printable=?, print_front=?, print_front_back=? WHERE id=?`)
        .run(name, String(spec.name_ar || '').trim().slice(0, 40), price, printable, pf, pfb, id);
      if (!r.changes) throw new HttpError(404, 'Product not found');
      // only screens that show the cost send it; others (like wholesale) must not wipe it
      if ('cost' in spec) {
        db.prepare('UPDATE products SET cost=?, cost_currency=?, print_front_cost=?, print_front_back_cost=? WHERE id=?').run(cost, costCur, pfc, pfbc, id);
      }
      if (spec.wholesale_price != null) db.prepare('UPDATE products SET wholesale_price=?, wholesale_min=? WHERE id=?').run(wsPrice, wsMin, id);
    } else {
      const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 n FROM products').get().n;
      id = db.prepare(`INSERT INTO products (name,name_ar,price,printable,print_front,print_front_back,sort,created_at,
          cost,cost_currency,print_front_cost,print_front_back_cost)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(name, String(spec.name_ar || '').trim().slice(0, 40), price, printable, pf, pfb, sort, nowISO(),
        cost, costCur, pfc, pfbc).lastInsertRowid;
      db.prepare('UPDATE products SET wholesale_price=?, wholesale_min=? WHERE id=?').run(wsPrice, wsMin, id);
    }
    // colors: update by id, revive by name, else insert; anything left out gets archived (history stays intact)
    const existingC = db.prepare('SELECT * FROM colors WHERE product_id = ?').all(id);
    const keepC = new Set();
    colors.forEach((c, i) => {
      const n = cNames[i];
      const hex = /^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : '#888888';
      const ar = String(c.name_ar || '').trim().slice(0, 30);
      const row = (c.id && existingC.find((e) => e.id === int(c.id))) || existingC.find((e) => e.name.toLowerCase() === n.toLowerCase() && !keepC.has(e.id));
      if (row) {
        const clash = existingC.find((e) => e.id !== row.id && e.name.toLowerCase() === n.toLowerCase());
        if (clash) db.prepare("UPDATE colors SET name = name || ' (old ' || id || ')' WHERE id = ?").run(clash.id);
        db.prepare('UPDATE colors SET name=?, name_ar=?, hex=?, sort=?, archived=0 WHERE id=?').run(n, ar, hex, i, row.id);
        keepC.add(row.id);
      } else {
        keepC.add(db.prepare('INSERT INTO colors (product_id,name,name_ar,hex,sort) VALUES (?,?,?,?,?)').run(id, n, ar, hex, i).lastInsertRowid);
      }
    });
    for (const e of existingC) if (!keepC.has(e.id)) db.prepare('UPDATE colors SET archived = 1 WHERE id = ?').run(e.id);

    const existingS = db.prepare('SELECT * FROM sizes WHERE product_id = ?').all(id);
    const keepS = new Set();
    const order = (n) => { const i = SIZE_ORDER.indexOf(n); return i === -1 ? null : i; };
    sizes.forEach((s, i) => {
      const n = sNames[i];
      const sort = order(n) ?? 100 + i;
      const row = (s.id && existingS.find((e) => e.id === int(s.id))) || existingS.find((e) => e.name === n && !keepS.has(e.id));
      if (row) {
        const clash = existingS.find((e) => e.id !== row.id && e.name === n);
        if (clash) db.prepare("UPDATE sizes SET name = name || ' (old ' || id || ')' WHERE id = ?").run(clash.id);
        db.prepare('UPDATE sizes SET name=?, sort=?, archived=0 WHERE id=?').run(n, sort, row.id);
        keepS.add(row.id);
      } else {
        keepS.add(db.prepare('INSERT INTO sizes (product_id,name,sort) VALUES (?,?,?)').run(id, n, sort).lastInsertRowid);
      }
    });
    for (const e of existingS) if (!keepS.has(e.id)) db.prepare('UPDATE sizes SET archived = 1 WHERE id = ?').run(e.id);
    ensureStockRows();
    return id;
  })();
}

// Opening stock from the Hoodies_2026-2027 sheet (first run only).
if (db.prepare('SELECT COUNT(*) n FROM products').get().n === 0) {
  const colors = [
    ['Black', 'أسود', '#111111'], ['White', 'أبيض', '#F4F4F2'], ['Olive', 'زيتي', '#6B7046'],
    ['Grey', 'رمادي', '#8D9096'], ['Pink', 'زهري', '#F2A7C3'], ['Turquoise', 'تركوازي', '#2EC4C4'],
  ];
  const opening = { M: [3, 2, 1, 1, 3, 4], L: [3, 3, 2, 1, 8, 8], XL: [3, 3, 2, 0, 10, 6], '2XL': [3, 3, 0, 0, 3, 4] };
  db.transaction(() => {
    const pid = saveProduct({
      name: 'Hoodie', name_ar: 'هودي', price: 150000, printable: true, print_front: 30000, print_front_back: 50000,
      colors: colors.map(([name, name_ar, hex]) => ({ name, name_ar, hex })),
      sizes: Object.keys(opening).map((name) => ({ name })),
    });
    const cIds = db.prepare('SELECT id FROM colors WHERE product_id = ? ORDER BY sort').all(pid).map((r) => r.id);
    for (const s of db.prepare('SELECT id, name FROM sizes WHERE product_id = ?').all(pid)) {
      opening[s.name].forEach((qty, ci) => {
        db.prepare('UPDATE stock SET qty = ? WHERE color_id = ? AND size_id = ?').run(qty, cIds[ci], s.id);
        if (qty) db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,note)
          VALUES (?,?,?,?,?,'opening','Opening stock — Hoodies 2026-2027 sheet')`).run(nowISO(), 'system', cIds[ci], s.id, qty);
      });
    }
  })();
}

function monthStartISO() {
  const d = new Date(); // server runs with TZ=Asia/Damascus
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
}

// ---- payments ----
const PAID_SQL = (kind, col) => `(SELECT COALESCE(SUM(amount),0) FROM payments WHERE kind = '${kind}' AND ref_id = ${col} AND deleted_at IS NULL)`;
const TOTAL_OF = { sale: 'SELECT total FROM sales WHERE id = ?', ws_order: 'SELECT total FROM ws_orders WHERE id = ?' };
const paymentsOf = (kind, id) => db.prepare(`SELECT id, amount, received_by, paid_on, note, created_at, created_by FROM payments
  WHERE kind = ? AND ref_id = ? AND deleted_at IS NULL ORDER BY paid_on, id`).all(kind, id);
const paidOf = (kind, id) => db.prepare(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE kind = ? AND ref_id = ? AND deleted_at IS NULL`).get(kind, id).n;
// keeps the old paid flag in step with the payments
function syncPaid(kind, id) {
  const row = db.prepare(TOTAL_OF[kind]).get(id);
  if (!row) return;
  const full = row.total <= 0 || paidOf(kind, id) >= row.total ? 1 : 0;
  db.prepare(`UPDATE ${kind === 'sale' ? 'sales' : 'ws_orders'} SET paid = ? WHERE id = ?`).run(full, id);
}
const holderOk = (h) => h === 'shop' || !!USERS[h];
function addPayment({ kind, refId, amount, receivedBy, paidOn, note = '', user }) {
  if (!TOTAL_OF[kind] || !db.prepare(TOTAL_OF[kind]).get(refId)) throw new HttpError(404, 'Not found');
  if (!(amount > 0)) throw new HttpError(400, 'Type the amount');
  const who = String(receivedBy || user).toLowerCase();
  if (!holderOk(who)) throw new HttpError(400, 'Pick who got the money');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(paidOn || '') ? paidOn : localDay();
  const id = db.prepare(`INSERT INTO payments (kind, ref_id, amount, received_by, paid_on, note, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)`)
    .run(kind, refId, amount, who, day, String(note).trim().slice(0, 200), nowISO(), user).lastInsertRowid;
  syncPaid(kind, refId);
  return id;
}
// pays whatever is left (used by "mark as paid"); returns the new payment id or null
function payRest(kind, id, user, receivedBy) {
  const row = db.prepare(TOTAL_OF[kind]).get(id);
  const left = row ? row.total - paidOf(kind, id) : 0;
  if (left > 0) return addPayment({ kind, refId: id, amount: left, receivedBy: receivedBy || user, user });
  syncPaid(kind, id);
  return null;
}
// "mark as not paid": removes every payment (kept, so Undo can bring them back); returns their ids
function clearPayments(kind, id, user) {
  const ids = db.prepare('SELECT id FROM payments WHERE kind = ? AND ref_id = ? AND deleted_at IS NULL').all(kind, id).map((r) => r.id);
  if (ids.length) db.prepare(`UPDATE payments SET deleted_at = ?, deleted_by = ? WHERE id IN (${ids.map(() => '?').join(',')})`).run(nowISO(), user, ...ids);
  syncPaid(kind, id);
  return ids;
}
// what the New sale / edit forms send: paid (all), paid_amount (a part now), or not paid
function applyPaidChoice(kind, id, b, user, { editing = false } = {}) {
  const part = int(b.paid_amount, 0);
  if (!editing && part > 0) {
    const row = db.prepare(TOTAL_OF[kind]).get(id);
    if (part >= row.total) return payRest(kind, id, user, b.received_by);
    return addPayment({ kind, refId: id, amount: part, receivedBy: b.received_by, user });
  }
  if (b.paid === false || b.paid === 0) {
    // editing a part-paid sale with the switch off keeps its payments; switching a fully paid one off clears them
    if (editing) {
      const row = db.prepare(TOTAL_OF[kind]).get(id);
      if (paidOf(kind, id) >= row.total && row.total > 0) clearPayments(kind, id, user);
      else syncPaid(kind, id);
    }
    return null;
  }
  if (b.paid == null && editing) { syncPaid(kind, id); return null; }
  return payRest(kind, id, user, b.received_by);
}

function saleWithItems(id) {
  const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
  if (!sale) return null;
  sale.payments = paymentsOf('sale', id);
  sale.paid_amount = sale.payments.reduce((t, x) => t + x.amount, 0);
  sale.balance = sale.total - sale.paid_amount;
  sale.items = db.prepare(`SELECT id, product_id, color_id, size_id, qty, unit_price, print_type, print_price, line_total, free,
      product_name product, product_name_ar product_ar, color_name color, color_name_ar color_ar, color_hex hex, size_name size
    FROM sale_items WHERE sale_id = ? ORDER BY id`).all(id);
  sale.invoice_no = 'YW-' + String(sale.id).padStart(4, '0');
  sale.receipt_path = sale.receipt_token ? `/r/${sale.receipt_token}` : null;
  delete sale.receipt_token;
  return sale;
}

const ACTIVE_STOCK = `FROM stock st JOIN colors c ON c.id = st.color_id JOIN sizes s ON s.id = st.size_id
  JOIN products p ON p.id = c.product_id WHERE c.archived = 0 AND s.archived = 0 AND p.archived = 0`;

function buildState() {
  ensureStockRows();
  const since = monthStartISO();
  const month = db.prepare(`SELECT COUNT(*) sales, COALESCE(SUM(total),0) revenue FROM sales
    WHERE cancelled_at IS NULL AND created_at >= ?`).get(since);
  const monthPieces = db.prepare(`SELECT COALESCE(SUM(i.qty),0) n FROM sale_items i JOIN sales s ON s.id = i.sale_id
    WHERE s.cancelled_at IS NULL AND s.created_at >= ?`).get(since).n;
  // "not paid" is what is still left to pay (a part-paid sale only counts its balance)
  const unpaid = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total - ${PAID_SQL('sale', 'sales.id')}),0) amount FROM sales WHERE cancelled_at IS NULL AND paid = 0`).get();
  // money box on the dashboard: what came in for this month's sales vs what is still owed
  const monthPaid = db.prepare(`SELECT COALESCE(SUM(paid),0) n, COALESCE(SUM(${PAID_SQL('sale', 'sales.id')}),0) amount FROM sales
    WHERE cancelled_at IS NULL AND created_at >= ?`).get(since);
  const unpaidOldest = db.prepare(`SELECT id, customer_name, total - ${PAID_SQL('sale', 'sales.id')} total, created_at FROM sales
    WHERE cancelled_at IS NULL AND paid = 0 ORDER BY created_at ASC, id ASC LIMIT 3`).all();
  const best = db.prepare(`SELECT i.product_name product, i.color_name color, i.color_hex hex, i.size_name size, SUM(i.qty) n
    FROM sale_items i JOIN sales x ON x.id = i.sale_id WHERE x.cancelled_at IS NULL AND x.created_at >= ?
    GROUP BY i.color_id, i.size_id ORDER BY n DESC LIMIT 1`).get(since) || null;
  return {
    settings: getSettings(),
    products: db.prepare('SELECT * FROM products ORDER BY sort, id').all(),
    colors: db.prepare('SELECT * FROM colors ORDER BY product_id, sort, id').all(),
    sizes: db.prepare('SELECT * FROM sizes ORDER BY product_id, sort, id').all(),
    stock: db.prepare('SELECT color_id, size_id, qty FROM stock').all(),
    stats: {
      in_stock: db.prepare(`SELECT COALESCE(SUM(st.qty),0) n ${ACTIVE_STOCK}`).get().n,
      month_sales: month.sales, month_pieces: monthPieces, month_revenue: month.revenue,
      unpaid_count: unpaid.n, unpaid_amount: unpaid.amount, best_seller: best,
      month_paid_count: monthPaid.n, month_paid_amount: monthPaid.amount, unpaid_oldest: unpaidOldest,
      ws_pending: db.prepare("SELECT COUNT(*) n FROM ws_orders WHERE status = 'pending'").get().n,
      restock_now: restockPlan().items.filter((i) => i.urgency === 'now').length,
      shop_orders_new: db.prepare("SELECT COUNT(*) n FROM shop_orders WHERE status = 'new'").get().n,
      ...backStats(),
      // per person; '' = the whole team (orders to prepare and deliver)
      tasks_open: Object.fromEntries(db.prepare("SELECT assignee, COUNT(*) n FROM tasks WHERE status = 'open' GROUP BY assignee").all().map((r) => [r.assignee, r.n])),
    },
  };
}

// ---------- who owes money, and what to order ----------
const pad4 = (id) => String(id).padStart(4, '0');
const daysSince = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
// everyone who still owes money, one card per client / wholesaler, oldest debt first
function owedList() {
  const sales = db.prepare(`SELECT s.id, s.client_id, s.customer_name name, s.customer_phone phone, s.customer_instagram instagram, s.total, s.created_at,
      ${PAID_SQL('sale', 's.id')} paid_amount
    FROM sales s WHERE s.cancelled_at IS NULL AND s.paid = 0 AND s.total > 0`).all();
  const ws = db.prepare(`SELECT o.id, o.wholesaler_id, w.business_name name, w.contact_name, w.phone, w.instagram, o.total, o.created_at,
      ${PAID_SQL('ws_order', 'o.id')} paid_amount
    FROM ws_orders o JOIN wholesalers w ON w.id = o.wholesaler_id
    WHERE o.status IN ('accepted','production','ready','delivered') AND o.paid = 0 AND o.total > 0`).all();
  const rem = Object.fromEntries(db.prepare('SELECT kind, ref_id, MAX(sent_at) last, COUNT(*) n FROM reminders GROUP BY kind, ref_id').all()
    .map((r) => [`${r.kind}:${r.ref_id}`, r]));
  const groups = new Map();
  const add = (key, base, row, kind, no) => {
    const r = rem[`${kind}:${row.id}`] || {};
    const item = { kind, id: row.id, no, total: row.total, paid_amount: row.paid_amount, balance: row.total - row.paid_amount,
      created_at: row.created_at, days: daysSince(row.created_at), reminded_at: r.last || null, reminders: r.n || 0 };
    if (item.balance <= 0) return;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, ...base, owed: 0, items: [] }));
    if (!g.phone && base.phone) g.phone = base.phone;
    if (!g.instagram && base.instagram) g.instagram = base.instagram;
    g.owed += item.balance;
    g.items.push(item);
  };
  for (const x of sales) {
    const key = x.client_id ? `c${x.client_id}` : `n${x.name.trim().toLowerCase()}|${x.phone}|${x.instagram}`;
    add(key, { type: 'client', client_id: x.client_id, name: x.name, phone: x.phone, instagram: x.instagram }, x, 'sale', 'YW-' + pad4(x.id));
  }
  for (const x of ws) {
    add(`w${x.wholesaler_id}`, { type: 'wholesaler', wholesaler_id: x.wholesaler_id, name: x.name, contact_name: x.contact_name, phone: x.phone, instagram: x.instagram },
      x, 'ws_order', 'WS-' + pad4(x.id));
  }
  const list = [...groups.values()].map((g) => {
    g.items.sort((a, b) => a.created_at.localeCompare(b.created_at));
    g.days = g.items[0].days;
    g.reminded_at = g.items.map((i) => i.reminded_at).filter(Boolean).sort().pop() || null;
    return g;
  }).sort((a, b) => b.days - a.days || b.owed - a.owed);
  const lateDays = int(getSettings().owed_remind_days, 7);
  return { groups: list, amount: list.reduce((t, g) => t + g.owed, 0), count: list.reduce((t, g) => t + g.items.length, 0),
    late: lateDays > 0 ? list.filter((g) => g.days >= lateDays).length : 0, remind_days: lateDays };
}

// What to order: how fast each color/size sold lately (shop sales + wholesale taken from stock),
// how many days the stock left will last, and how many to order to cover the next weeks.
function restockPlan() {
  const st = getSettings();
  const cover = Math.max(1, int(st.restock_cover_days, 30)), lead = Math.max(0, int(st.restock_lead_days, 7));
  const SOLD = "(reason IN ('sale','cancel') OR ws_order_id IS NOT NULL)";
  const first = db.prepare(`SELECT MIN(created_at) t FROM movements WHERE ${SOLD}`).get().t;
  const empty = { window_days: 0, cover_days: cover, lead_days: lead, items: [], total_pcs: 0, total_cost: 0, missing_cost: 0 };
  if (!first) return empty;
  // a young shop looks at what it has (at least a week), an older one at the last 30 days
  const windowDays = Math.min(30, Math.max(7, Math.ceil((Date.now() - new Date(first).getTime()) / 86400000)));
  const since = new Date(Date.now() - windowDays * 86400000).toISOString();
  const sold = Object.fromEntries(db.prepare(`SELECT color_id, size_id, -SUM(delta) n FROM movements WHERE created_at >= ? AND ${SOLD}
    GROUP BY color_id, size_id`).all(since).map((r) => [`${r.color_id}:${r.size_id}`, r.n]));
  const rate = usdRate();
  const rank = { now: 0, soon: 1, later: 2 };
  const items = [];
  for (const r of db.prepare(`SELECT st.color_id, st.size_id, st.qty, c.name color, c.hex, s.name size, p.id product_id, p.name product,
      p.cost, p.cost_currency, p.print_front_cost, p.print_front_back_cost, p.sort psort, c.sort csort, s.sort ssort ${ACTIVE_STOCK}`).all()) {
    const n = sold[`${r.color_id}:${r.size_id}`] || 0;
    if (n <= 0) continue;
    const perDay = n / windowDays;
    const qty = Math.max(0, r.qty);
    const daysLeft = qty / perDay;
    const suggest = Math.ceil(perDay * (cover + lead)) - qty;
    if (suggest <= 0) continue;
    const unitCost = pieceCostSyp(r, 'none', rate);
    items.push({ product_id: r.product_id, product: r.product, color_id: r.color_id, color: r.color, hex: r.hex, size_id: r.size_id, size: r.size,
      qty: r.qty, sold: n, per_week: Math.round(perDay * 7 * 10) / 10, days_left: Math.floor(daysLeft), suggest,
      urgency: daysLeft <= lead ? 'now' : daysLeft <= lead + 7 ? 'soon' : 'later', unit_cost: unitCost, sort: [r.psort, r.csort, r.ssort] });
  }
  items.sort((a, b) => rank[a.urgency] - rank[b.urgency] || a.days_left - b.days_left || b.sold - a.sold);
  return { window_days: windowDays, cover_days: cover, lead_days: lead, items,
    total_pcs: items.reduce((t, i) => t + i.suggest, 0),
    total_cost: items.reduce((t, i) => t + (i.unit_cost == null ? 0 : i.unit_cost * i.suggest), 0),
    missing_cost: items.filter((i) => i.unit_cost == null).length };
}

// ---------- app ----------
const app = express();
// filled in by tasks.js: sales and wholesale orders tell the to-do lists when they change
const hooks = {};
const fire = (name, ...args) => { try { if (hooks[name]) hooks[name](...args); } catch (e) { console.warn('[yalla] hook', name, e.message); } };
app.disable('x-powered-by');
// Coolify's Traefik proxy sits on the private Docker network; only trust forwarded headers from there.
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
app.use('/api/sales/:id/receipt', express.json({ limit: '12mb' }));
app.use('/api/ws-orders/:id/invoice', express.json({ limit: '12mb' }));
app.use(['/api/ws-orders/:id/files', '/api/ws/orders/:id/files', '/api/ws/design-files', '/api/ws-orders/:id/design-files'], express.json({ limit: '12mb' }));
app.use('/api/catalog/photos', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '3mb' }));
app.use(cookieParser());

const SESSION_DAYS = 30;
function auth(req, res, next) {
  const token = req.cookies.ys_session;
  const row = token && db.prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > ?').get(token, Date.now());
  if (!row) return res.status(401).json({ error: 'Please log in' });
  req.user = row.username;
  next();
}

// Brute-force guard: 8 wrong tries per IP per 15 minutes (the wholesale login has its own count).
const loginFails = new Map();
const LOGIN_WINDOW = 15 * 60 * 1000;
const loginGuard = {
  blocked(key) {
    const rec = loginFails.get(key), now = Date.now();
    if (rec && now - rec.first < LOGIN_WINDOW && rec.count >= 8) return `Too many wrong tries. Try again in ${Math.ceil((rec.first + LOGIN_WINDOW - now) / 60000)} min.`;
    return null;
  },
  fail(key) {
    const rec = loginFails.get(key), now = Date.now();
    const r = rec && now - rec.first < LOGIN_WINDOW ? rec : { first: now, count: 0 };
    r.count += 1; loginFails.set(key, r);
    if (loginFails.size > 5000) loginFails.clear();
  },
  ok(key) { loginFails.delete(key); },
};
app.post('/api/login', (req, res) => {
  const ip = req.ip || 'unknown';
  const blocked = loginGuard.blocked(ip);
  if (blocked) return res.status(429).json({ error: blocked });
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const expected = USERS[username];
  const want = Buffer.from(expected || ''), got = Buffer.from(password);
  const ok = !!expected && want.length === got.length && crypto.timingSafeEqual(want, got);
  if (!ok) {
    loginGuard.fail(ip);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  loginGuard.ok(ip);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, username, expires_at) VALUES (?,?,?)').run(token, username, Date.now() + SESSION_DAYS * 864e5);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  res.cookie('ys_session', token, {
    httpOnly: true, sameSite: 'lax', maxAge: SESSION_DAYS * 864e5,
    secure: req.secure || process.env.COOKIE_SECURE === '1', // automatic on HTTPS
  });
  res.json({ username });
});
app.post('/api/logout', (req, res) => {
  if (req.cookies.ys_session) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.cookies.ys_session);
  res.clearCookie('ys_session');
  res.json({ ok: true });
});
app.get('/api/me', auth, (req, res) => res.json({ username: req.user, default_passwords: DEFAULT_PASSWORDS, users: Object.keys(USERS) }));
app.get('/api/state', auth, (req, res) => res.json(buildState()));

// ---- products ----
app.post('/api/products', auth, (req, res, next) => {
  try { const id = saveProduct(req.body || {}); res.json({ product_id: id, state: buildState() }); } catch (e) { next(e); }
});
app.put('/api/products/:id', auth, (req, res, next) => {
  try { saveProduct(req.body || {}, int(req.params.id)); res.json({ state: buildState() }); } catch (e) { next(e); }
});
app.post('/api/products/:id/archive', auth, (req, res, next) => {
  try {
    const r = db.prepare('UPDATE products SET archived = ? WHERE id = ?').run(req.body.archived === false ? 0 : 1, int(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Product not found');
    res.json({ state: buildState() });
  } catch (e) { next(e); }
});

// After anything that can put pieces back (restock, count fix, cancelled or edited sale, declined catalog order,
// wholesale changes), check whether a size clients asked for is back.
app.use(['/api/restock', '/api/stock', '/api/sales', '/api/shop-orders', '/api/ws-orders', '/api/ws/orders'], (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) backSoon(); });
  next();
});

// ---- sales ----
// A product line as it is right now (name, prices, stock) — used for new lines in a sale or a wholesale order.
function liveLine(colorId, sizeId) {
  const v = db.prepare(`SELECT st.qty have, c.id color_id, c.name color, c.name_ar color_ar, c.hex, c.archived ca,
      s.id size_id, s.name size, s.archived sa, s.product_id s_pid,
      p.id product_id, p.name product, p.name_ar product_ar, p.price, p.printable, p.print_front, p.print_front_back, p.archived pa,
      p.wholesale_price, p.wholesale_min, p.cost, p.cost_currency, p.print_front_cost, p.print_front_back_cost
    FROM stock st JOIN colors c ON c.id = st.color_id JOIN sizes s ON s.id = st.size_id JOIN products p ON p.id = c.product_id
    WHERE st.color_id = ? AND st.size_id = ?`).get(int(colorId), int(sizeId));
  if (!v || v.s_pid !== v.product_id || v.ca || v.sa || v.pa) throw new HttpError(400, 'That item is not available any more — refresh');
  return v;
}
const printPriceFor = (p, type) => (type === 'front' ? p.print_front : type === 'front_back' ? p.print_front_back : 0);
const cleanPrint = (printable, type) => (printable && ['front', 'front_back'].includes(type) ? type : 'none');
const str = (v, max) => String(v ?? '').trim().slice(0, max);

function giftFields(b) {
  const gift = b.gift ? 1 : 0;
  return {
    gift,
    gift_to: gift ? str(b.gift_to, 60) : '',
    gift_message: gift ? str(b.gift_message, 300) : '',
    gift_hide_prices: gift && b.gift_hide_prices ? 1 : 0,
    gift_wrap: gift ? Math.max(0, int(b.gift_wrap)) : 0,
  };
}

// Builds the lines of a sale. Lines with an id are kept from the saved sale (their names stay as they were);
// lines without an id are new and read the product as it is now. Free lines cost 0.
function buildSaleLines(rawItems, oldItems = []) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new HttpError(400, 'Add at least one item');
  const rate = usdRate();
  return rawItems.map((it) => {
    const qty = int(it.qty);
    if (qty <= 0) throw new HttpError(400, 'Quantity must be at least 1');
    const free = it.free ? 1 : 0;
    const old = it.id ? oldItems.find((o) => o.id === int(it.id)) : null;
    if (it.id && !old) throw new HttpError(400, 'That line is not in this sale any more — refresh');
    let line;
    if (old) {
      const p = db.prepare('SELECT printable, print_front, print_front_back, cost, cost_currency, print_front_cost, print_front_back_cost FROM products WHERE id = ?').get(old.product_id) || { printable: 0, cost: null };
      const printType = it.print_type == null ? old.print_type : (it.print_type === old.print_type ? old.print_type : cleanPrint(p.printable, it.print_type));
      line = {
        id: old.id, product_id: old.product_id, color_id: old.color_id, size_id: old.size_id,
        product: old.product_name, product_ar: old.product_name_ar, color: old.color_name, color_ar: old.color_name_ar, hex: old.color_hex, size: old.size_name,
        printType, printPrice: printType === old.print_type ? old.print_price : printPriceFor(p, printType),
        unit: it.unit_price == null || it.unit_price === '' ? old.unit_price : int(it.unit_price),
      };
      // a kept line keeps the cost it was sold with; a changed print is costed again at today's cost
      const fresh = printType !== old.print_type || old.unit_cost == null;
      line.unitCost = fresh ? pieceCostSyp(p, printType, rate) : old.unit_cost;
      line.costRate = fresh ? (p.cost_currency === 'USD' && line.unitCost != null ? rate : null) : old.usd_rate;
    } else {
      const v = liveLine(it.color_id, it.size_id);
      const printType = cleanPrint(v.printable, it.print_type);
      line = { ...v, printType, printPrice: printPriceFor(v, printType), unit: it.unit_price == null || it.unit_price === '' ? v.price : int(it.unit_price) };
      line.unitCost = pieceCostSyp(v, printType, rate);
      line.costRate = v.cost_currency === 'USD' && line.unitCost != null ? rate : null;
    }
    if (line.unit < 0) throw new HttpError(400, 'Price cannot be negative');
    if (free) { line.unit = 0; line.printPrice = 0; }
    return { ...line, qty, free, label: `${line.product} ${line.color} ${line.size}` };
  });
}

// Takes pieces out of (or puts them back into) stock for a sale: change = { "color:size": pieces needed (+) or freed (−) }.
function moveSaleStock(change, saleId, user, now, note = '') {
  for (const [key, d] of Object.entries(change)) {
    if (d <= 0) continue;
    const [c, s] = key.split(':').map(Number);
    const row = db.prepare('SELECT qty FROM stock WHERE color_id = ? AND size_id = ?').get(c, s);
    if (!row || row.qty < d) {
      const n = db.prepare('SELECT p.name || \' \' || c.name || \' \' || s.name label FROM colors c JOIN sizes s ON s.id = ? JOIN products p ON p.id = c.product_id WHERE c.id = ?').get(s, c);
      throw new HttpError(409, `Not enough ${n ? n.label : 'stock'} — only ${row ? row.qty : 0} left`);
    }
  }
  for (const [key, d] of Object.entries(change)) {
    if (!d) continue;
    const [c, s] = key.split(':').map(Number);
    db.prepare('UPDATE stock SET qty = qty - ? WHERE color_id = ? AND size_id = ?').run(d, c, s);
    db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,sale_id,note) VALUES (?,?,?,?,?,?,?,?)`)
      .run(now, user, c, s, -d, d > 0 ? 'sale' : 'cancel', saleId, note);
  }
}
const piecesByKey = (lines, sign = 1, into = {}) => {
  for (const l of lines) { const k = `${l.color_id}:${l.size_id}`; into[k] = (into[k] || 0) + sign * l.qty; }
  return into;
};
const saleMoney = (lines, b, gift) => {
  const subtotal = lines.reduce((a, l) => a + (l.unit + l.printPrice) * l.qty, 0);
  const discount = Math.max(0, Math.min(int(b.discount), subtotal));
  return { subtotal, discount, total: subtotal - discount + gift.gift_wrap };
};
const insertSaleLine = (saleId, l) => db.prepare(`INSERT INTO sale_items (sale_id,product_id,color_id,size_id,product_name,product_name_ar,color_name,color_name_ar,color_hex,size_name,
    qty,unit_price,print_type,print_price,line_total,free,unit_cost,usd_rate) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  .run(saleId, l.product_id, l.color_id, l.size_id, l.product, l.product_ar, l.color, l.color_ar, l.hex, l.size,
    l.qty, l.unit, l.printType, l.printPrice, (l.unit + l.printPrice) * l.qty, l.free, l.unitCost ?? null, l.costRate ?? null);

app.post('/api/sales', auth, (req, res, next) => {
  try {
    const b = req.body || {};
    const customer = str(b.customer_name, 60);
    if (!customer) throw new HttpError(400, 'Client name is required');
    const shopOrderId = b.shop_order_id ? int(b.shop_order_id) : null;
    const id = db.transaction(() => {
      // a sale made from a catalog order closes that order (once: two phones can't both turn it into a sale)
      if (shopOrderId) {
        const so = db.prepare('SELECT status FROM shop_orders WHERE id = ?').get(shopOrderId);
        if (!so) throw new HttpError(404, 'That catalog order is gone');
        if (so.status !== 'new') throw new HttpError(409, so.status === 'done' ? 'That catalog order already has a sale' : 'That catalog order was declined');
      }
      const lines = buildSaleLines(b.items);
      const gift = giftFields(b);
      const m = saleMoney(lines, b, gift);
      const now = nowISO();
      const phone = str(b.customer_phone, 30), instagram = cleanInstagram(b.customer_instagram);
      const clientId = saveClientFromSale(b.client_id, customer, phone, instagram, req.user, now);
      const saleId = db.prepare(`INSERT INTO sales (created_at, created_by, customer_name, customer_phone, customer_instagram, subtotal, discount, total, paid, note, client_id,
          gift, gift_to, gift_message, gift_hide_prices, gift_wrap, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(now, req.user, customer, phone, instagram,
        m.subtotal, m.discount, m.total, b.paid === false ? 0 : 1, str(b.note, 300), clientId,
        gift.gift, gift.gift_to, gift.gift_message, gift.gift_hide_prices, gift.gift_wrap, now).lastInsertRowid;
      moveSaleStock(piecesByKey(lines), saleId, req.user, now);
      applyPaidChoice('sale', saleId, b, req.user);
      for (const l of lines) insertSaleLine(saleId, l);
      if (shopOrderId) db.prepare("UPDATE shop_orders SET status = 'done', sale_id = ?, handled_at = ?, handled_by = ? WHERE id = ?").run(saleId, now, req.user, shopOrderId);
      return saleId;
    })();
    fire('saleChanged', id, req.user, { isNew: true });
    res.json({ sale: saleWithItems(id), state: buildState() });
  } catch (e) { next(e); }
});

// Edit a saved sale: client, contact, lines (qty, price, free, print, add, remove), discount, gift, note, paid.
// Stock follows the change, and the receipt is made again with the new details.
app.put('/api/sales/:id', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    const b = req.body || {};
    const customer = str(b.customer_name, 60);
    if (!customer) throw new HttpError(400, 'Client name is required');
    db.transaction(() => {
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
      if (!sale) throw new HttpError(404, 'Sale not found');
      if (sale.cancelled_at) throw new HttpError(409, 'This sale is cancelled — bring it back first to edit it');
      const oldItems = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(id);
      const lines = buildSaleLines(b.items, oldItems);
      const gift = giftFields(b);
      const m = saleMoney(lines, b, gift);
      const now = nowISO();
      moveSaleStock(piecesByKey(oldItems, -1, piecesByKey(lines)), id, req.user, now, 'Sale edited');
      const keep = new Set(lines.filter((l) => l.id).map((l) => l.id));
      for (const o of oldItems) if (!keep.has(o.id)) db.prepare('DELETE FROM sale_items WHERE id = ?').run(o.id);
      for (const l of lines) {
        if (l.id) {
          db.prepare('UPDATE sale_items SET qty=?, unit_price=?, print_type=?, print_price=?, line_total=?, free=?, unit_cost=?, usd_rate=? WHERE id=?')
            .run(l.qty, l.unit, l.printType, l.printPrice, (l.unit + l.printPrice) * l.qty, l.free, l.unitCost ?? null, l.costRate ?? null, l.id);
        } else insertSaleLine(id, l);
      }
      const phone = str(b.customer_phone, 30), instagram = cleanInstagram(b.customer_instagram);
      const clientId = saveClientFromSale(b.client_id, customer, phone, instagram, req.user, now);
      db.prepare(`UPDATE sales SET customer_name=?, customer_phone=?, customer_instagram=?, client_id=?, subtotal=?, discount=?, total=?,
          paid=?, note=?, gift=?, gift_to=?, gift_message=?, gift_hide_prices=?, gift_wrap=?, updated_at=? WHERE id=?`)
        .run(customer, phone, instagram, clientId, m.subtotal, m.discount, m.total, b.paid === false ? 0 : 1, str(b.note, 300),
          gift.gift, gift.gift_to, gift.gift_message, gift.gift_hide_prices, gift.gift_wrap, now, id);
      applyPaidChoice('sale', id, b, req.user, { editing: true });
    })();
    fire('saleChanged', id, req.user);
    res.json({ sale: saleWithItems(id), state: buildState() });
  } catch (e) { next(e); }
});

app.get('/api/sales', auth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || 'all');
  const where = [];
  const params = [];
  if (q) {
    where.push(`(customer_name LIKE ? OR customer_phone LIKE ? OR customer_instagram LIKE ? OR note LIKE ?
      OR id IN (SELECT sale_id FROM sale_items WHERE product_name LIKE ? OR product_name_ar LIKE ?))`);
    params.push(`%${q}%`, `%${q}%`, `%${q.replace(/^@/, '')}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status === 'unpaid') where.push('paid = 0 AND cancelled_at IS NULL');
  if (status === 'paid') where.push('paid = 1 AND cancelled_at IS NULL');
  if (status === 'cancelled') where.push('cancelled_at IS NOT NULL');
  const ids = db.prepare(`SELECT id FROM sales ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 300`).all(...params);
  res.json({ sales: ids.map((r) => saleWithItems(r.id)) });
});

app.get('/api/sales/:id', auth, (req, res) => {
  const sale = saleWithItems(int(req.params.id));
  if (!sale) return res.status(404).json({ error: 'Sale not found' });
  res.json({ sale, profit: saleProfit(sale.id) });
});

app.post('/api/sales/:id/cancel', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    db.transaction(() => {
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
      if (!sale) throw new HttpError(404, 'Sale not found');
      if (sale.cancelled_at) throw new HttpError(409, 'Sale already cancelled');
      const now = nowISO();
      db.prepare('UPDATE sales SET cancelled_at = ?, cancelled_by = ? WHERE id = ?').run(now, req.user, id);
      for (const it of db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(id)) {
        db.prepare('UPDATE stock SET qty = qty + ? WHERE color_id = ? AND size_id = ?').run(it.qty, it.color_id, it.size_id);
        db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,sale_id) VALUES (?,?,?,?,?,'cancel',?)`)
          .run(now, req.user, it.color_id, it.size_id, it.qty, id);
      }
    })();
    fire('saleChanged', id, req.user);
    res.json({ sale: saleWithItems(id), state: buildState() });
  } catch (e) { next(e); }
});

// undo a cancel: the pieces leave stock again (only if they are still there)
app.post('/api/sales/:id/restore', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    db.transaction(() => {
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
      if (!sale) throw new HttpError(404, 'Sale not found');
      if (!sale.cancelled_at) throw new HttpError(409, 'This sale is not cancelled');
      const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(id);
      const demand = {};
      for (const it of items) demand[`${it.color_id}:${it.size_id}`] = (demand[`${it.color_id}:${it.size_id}`] || 0) + it.qty;
      for (const it of items) {
        const row = db.prepare('SELECT qty FROM stock WHERE color_id = ? AND size_id = ?').get(it.color_id, it.size_id);
        if (!row || row.qty < demand[`${it.color_id}:${it.size_id}`]) {
          throw new HttpError(409, `Not enough ${it.product_name} ${it.color_name} ${it.size_name} in stock to bring this sale back`);
        }
      }
      const now = nowISO();
      db.prepare('UPDATE sales SET cancelled_at = NULL, cancelled_by = NULL WHERE id = ?').run(id);
      for (const it of items) {
        db.prepare('UPDATE stock SET qty = qty - ? WHERE color_id = ? AND size_id = ?').run(it.qty, it.color_id, it.size_id);
        db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,sale_id,note) VALUES (?,?,?,?,?,'sale',?,'Cancel undone')`)
          .run(now, req.user, it.color_id, it.size_id, -it.qty, id);
      }
    })();
    fire('saleChanged', id, req.user);
    res.json({ sale: saleWithItems(id), state: buildState() });
  } catch (e) { next(e); }
});

// Delete a sale for good. Only a cancelled sale can go (its pieces are already back in stock),
// so money and stock never change here. Its to-do tasks go with it; the stock history keeps its lines.
app.delete('/api/sales/:id', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    let token = null;
    db.transaction(() => {
      const sale = db.prepare('SELECT id, cancelled_at, receipt_token FROM sales WHERE id = ?').get(id);
      if (!sale) throw new HttpError(404, 'Sale not found');
      if (!sale.cancelled_at) throw new HttpError(409, 'Cancel the sale first — then it can be deleted');
      const taskIds = db.prepare("SELECT id FROM tasks WHERE source_type = 'sale' AND source_id = ?").all(id).map((t) => t.id);
      if (taskIds.length) {
        const marks = taskIds.map(() => '?').join(',');
        db.prepare(`UPDATE tasks SET parent_id = NULL WHERE parent_id IN (${marks})`).run(...taskIds);
        db.prepare(`DELETE FROM tasks WHERE id IN (${marks})`).run(...taskIds);
      }
      db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
      db.prepare('DELETE FROM sales WHERE id = ?').run(id);
      token = sale.receipt_token;
    })();
    // the receipt link stops working with the sale; tidy its files too
    if (token && /^[a-f0-9]{32}$/.test(token)) {
      for (const ext of ['pdf', 'jpg', 'og.jpg']) fs.rm(path.join(RECEIPTS_DIR, `${token}.${ext}`), { force: true }, () => {});
    }
    res.json({ ok: true, state: buildState() });
  } catch (e) { next(e); }
});

// handed over to the client (the to-do list does the same when its order task is ticked)
app.post('/api/sales/:id/delivered', auth, (req, res) => {
  const id = int(req.params.id);
  const on = (req.body || {}).delivered !== false;
  const r = db.prepare('UPDATE sales SET delivered_at = ?, delivered_by = ? WHERE id = ? AND cancelled_at IS NULL')
    .run(on ? nowISO() : null, on ? req.user : null, id);
  if (!r.changes) return res.status(404).json({ error: 'Sale not found or cancelled' });
  fire('saleChanged', id, req.user);
  res.json({ sale: saleWithItems(id), state: buildState() });
});

// mark as paid = pay what is left; mark as not paid = take the payments off. The answer says what changed, for Undo.
app.post('/api/sales/:id/paid', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    if (!db.prepare('SELECT 1 FROM sales WHERE id = ?').get(id)) throw new HttpError(404, 'Sale not found');
    const change = db.transaction(() => (req.body.paid
      ? { added: payRest('sale', id, req.user, req.body.received_by) }
      : { removed: clearPayments('sale', id, req.user) }))();
    db.prepare('UPDATE sales SET updated_at = ? WHERE id = ?').run(nowISO(), id);
    fire('saleChanged', id, req.user);
    res.json({ sale: saleWithItems(id), state: buildState(), change });
  } catch (e) { next(e); }
});

// ---- payments (sales and wholesale orders) ----
const paymentAnswer = (kind, refId) => {
  if (kind === 'sale') {
    db.prepare('UPDATE sales SET updated_at = ? WHERE id = ?').run(nowISO(), refId);
    return { sale: saleWithItems(refId), state: buildState() };
  }
  db.prepare('UPDATE ws_orders SET updated_at = ? WHERE id = ?').run(nowISO(), refId);
  return { order: hooks.wsOrderFull ? hooks.wsOrderFull(refId) : null, state: buildState() };
};
app.post('/api/payments', auth, (req, res, next) => {
  try {
    const b = req.body || {};
    const kind = b.kind === 'ws_order' ? 'ws_order' : 'sale';
    const refId = int(b.ref_id);
    const id = db.transaction(() => addPayment({ kind, refId, amount: int(b.amount, 0), receivedBy: b.received_by, paidOn: b.paid_on, note: b.note, user: req.user }))();
    fire(kind === 'sale' ? 'saleChanged' : 'wsOrderChanged', refId, req.user);
    res.json({ ...paymentAnswer(kind, refId), payment_id: id });
  } catch (e) { next(e); }
});
// deleted: false brings payments back (Undo); ids lets Undo restore several at once
app.post('/api/payments/delete', auth, (req, res, next) => {
  try {
    const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map((x) => int(x)).filter(Boolean);
    if (!ids.length) throw new HttpError(400, 'Nothing to change');
    const del = req.body.deleted !== false;
    const rows = db.prepare(`SELECT DISTINCT kind, ref_id FROM payments WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    if (!rows.length) throw new HttpError(404, 'Payment not found');
    if (rows.length > 1) throw new HttpError(400, 'Those payments belong to different orders');
    db.transaction(() => {
      db.prepare(`UPDATE payments SET deleted_at = ?, deleted_by = ? WHERE id IN (${ids.map(() => '?').join(',')})`)
        .run(del ? nowISO() : null, del ? req.user : null, ...ids);
      syncPaid(rows[0].kind, rows[0].ref_id);
    })();
    fire(rows[0].kind === 'sale' ? 'saleChanged' : 'wsOrderChanged', rows[0].ref_id, req.user);
    res.json(paymentAnswer(rows[0].kind, rows[0].ref_id));
  } catch (e) { next(e); }
});

// ---- stock ----
app.post('/api/restock', auth, (req, res, next) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items.filter((i) => int(i.qty) > 0) : [];
    if (!items.length) throw new HttpError(400, 'Nothing to add');
    // optional: what one piece of this batch cost (SYP pounds or USD cents)
    const b = req.body;
    const costAmount = b.cost_amount == null || b.cost_amount === '' ? null : int(b.cost_amount, -1);
    if (costAmount != null && costAmount < 0) throw new HttpError(400, 'Cost must be 0 or more');
    const costCur = currencyOf(b.cost_currency);
    const rate = costCur === 'USD' && costAmount != null ? int(b.usd_rate, 0) : 0;
    if (costCur === 'USD' && costAmount != null && rate <= 0) throw new HttpError(400, 'Type the dollar rate for this batch');
    const unitCost = costAmount == null ? null : toSyp(costAmount, costCur, rate);
    const paidBy = b.paid_by && b.paid_by !== 'none' ? String(b.paid_by).toLowerCase() : null;
    if (paidBy && unitCost == null) throw new HttpError(400, 'Type the cost per piece, so the app knows how much was paid');
    let purchaseId = null;
    const now = nowISO();
    db.transaction(() => {
      ensureStockRows();
      const pids = new Set();
      for (const it of items) {
        const ok = db.prepare('SELECT c.product_id pid FROM colors c JOIN sizes s ON s.product_id = c.product_id WHERE c.id = ? AND s.id = ?').get(int(it.color_id), int(it.size_id));
        if (!ok) throw new HttpError(400, 'Unknown color/size');
        pids.add(ok.pid);
        db.prepare('UPDATE stock SET qty = qty + ? WHERE color_id = ? AND size_id = ?').run(int(it.qty), int(it.color_id), int(it.size_id));
        db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,note,unit_cost,cost_amount,cost_currency,usd_rate)
          VALUES (?,?,?,?,?,'restock',?,?,?,?,?)`)
          .run(now, req.user, int(it.color_id), int(it.size_id), int(it.qty), String(b.note || '').slice(0, 200),
            unitCost, costAmount, costAmount == null ? null : costCur, rate || null);
      }
      if (costAmount != null && b.update_product !== false) {
        for (const pid of pids) {
          const p = db.prepare('SELECT cost_currency, print_front_cost pf, print_front_back_cost pfb FROM products WHERE id = ?').get(pid);
          let pf = p.pf, pfb = p.pfb;
          if (p.cost_currency !== costCur) {
            // print costs share the product's currency: convert them so $1.00 never turns into 100 SYP
            const r = rate || usdRate();
            if (!r) continue; // no rate to convert with: keep the old cost rather than guess
            const conv = (v) => (costCur === 'USD' ? Math.round((v * 100) / r) : Math.round((v * r) / 100));
            pf = conv(pf); pfb = conv(pfb);
          }
          db.prepare('UPDATE products SET cost = ?, cost_currency = ?, print_front_cost = ?, print_front_back_cost = ? WHERE id = ?')
            .run(costAmount, costCur, pf, pfb, pid);
        }
      }
      if (rate) db.prepare("UPDATE settings SET value = ? WHERE key = 'usd_rate'").run(String(rate));
      // who paid for the batch: their cash goes down by pieces × cost
      if (paidBy) {
        const pcs = items.reduce((t, it) => t + int(it.qty), 0);
        purchaseId = insertCashMove({ kind: 'purchase', holder: paidBy, amount: unitCost * pcs, currency: 'SYP',
          note: `Stock: ${pcs} pcs × ${unitCost.toLocaleString('en-US')}${b.note ? ' · ' + String(b.note).slice(0, 80) : ''}` }, req.user);
      }
    })();
    res.json({ state: buildState(), purchase_id: purchaseId });
  } catch (e) { next(e); }
});

app.post('/api/stock/set', auth, (req, res, next) => {
  try {
    const qty = int(req.body.qty, -1);
    if (qty < 0) throw new HttpError(400, 'Count must be 0 or more');
    db.transaction(() => {
      ensureStockRows();
      const cur = db.prepare('SELECT qty FROM stock WHERE color_id = ? AND size_id = ?').get(int(req.body.color_id), int(req.body.size_id));
      if (!cur) throw new HttpError(400, 'Unknown color/size');
      if (cur.qty === qty) return;
      db.prepare('UPDATE stock SET qty = ? WHERE color_id = ? AND size_id = ?').run(qty, int(req.body.color_id), int(req.body.size_id));
      db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,note) VALUES (?,?,?,?,?,'adjust',?)`)
        .run(nowISO(), req.user, int(req.body.color_id), int(req.body.size_id), qty - cur.qty, String(req.body.note || 'Manual count correction').slice(0, 200));
    })();
    res.json({ state: buildState() });
  } catch (e) { next(e); }
});

// undo a restock or a count fix: applies the opposite change, never below zero
app.post('/api/stock/undo', auth, (req, res, next) => {
  try {
    const items = (Array.isArray(req.body.items) ? req.body.items : [])
      .map((i) => ({ c: int(i.color_id), s: int(i.size_id), d: int(i.delta) })).filter((i) => i.d !== 0);
    if (!items.length) throw new HttpError(400, 'Nothing to undo');
    const note = String(req.body.note || 'Undo').slice(0, 200);
    const now = nowISO();
    db.transaction(() => {
      for (const it of items) {
        const cur = db.prepare('SELECT qty FROM stock WHERE color_id = ? AND size_id = ?').get(it.c, it.s);
        if (!cur) throw new HttpError(400, 'Unknown color/size');
        if (cur.qty + it.d < 0) throw new HttpError(409, 'Some of those pieces were sold already');
        db.prepare('UPDATE stock SET qty = qty + ? WHERE color_id = ? AND size_id = ?').run(it.d, it.c, it.s);
        db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,note) VALUES (?,?,?,?,?,'adjust',?)`)
          .run(now, req.user, it.c, it.s, it.d, note);
      }
    })();
    res.json({ state: buildState() });
  } catch (e) { next(e); }
});

app.get('/api/movements', auth, (req, res) => {
  res.json({
    movements: db.prepare(`SELECT m.*, p.name product, c.name color, c.hex, s.name size FROM movements m
      JOIN colors c ON c.id = m.color_id JOIN sizes s ON s.id = m.size_id JOIN products p ON p.id = c.product_id
      ORDER BY m.id DESC LIMIT 250`).all(),
  });
});

// ---- finance ----
// Profit = what clients paid (after discount) − what those pieces cost you − expenses.
// Each sale line keeps the cost it had on the day it was sold. Lines sold before costs were set use
// today's product cost and are marked "estimated"; lines with no cost at all are counted as missing.
const EXPENSE_CATEGORIES = ['ads', 'delivery', 'packaging', 'printing', 'supplies', 'rent', 'salaries', 'other'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// a calendar day (Damascus time, the server's TZ) → the ISO instant it starts
const dayStartISO = (day) => new Date(`${day}T00:00:00`).toISOString();
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nextDay = (day) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + 1); return localDay(d); };

const productsById = () => new Map(db.prepare('SELECT * FROM products').all().map((p) => [p.id, p]));
function lineCost(line, prods, rate) {
  if (line.unit_cost != null) return { cost: line.unit_cost * line.qty, estimated: false };
  const p = prods.get(line.product_id);
  const each = p ? pieceCostSyp(p, line.print_type, rate) : null;
  return each == null ? { cost: null, estimated: false } : { cost: each * line.qty, estimated: true };
}

// cost and profit of one sale, for the logged-in app only (never on the public receipt)
function saleProfit(id) {
  const sale = db.prepare('SELECT total FROM sales WHERE id = ?').get(id);
  if (!sale) return null;
  const prods = productsById(), rate = usdRate();
  let cost = 0, estimated = false, missing = 0;
  for (const l of db.prepare('SELECT product_id, qty, print_type, unit_cost FROM sale_items WHERE sale_id = ?').all(id)) {
    const c = lineCost(l, prods, rate);
    if (c.cost == null) missing += l.qty; else { cost += c.cost; estimated = estimated || c.estimated; }
  }
  return { revenue: sale.total, cost, profit: sale.total - cost, estimated, missing_pieces: missing };
}

const WS_LIVE = "('accepted','production','ready','delivered')"; // wholesale orders that count as sold
function financeReport(from, to) {
  const start = dayStartISO(from), end = dayStartISO(nextDay(to));
  const prods = productsById(), rate = usdRate();
  const st = getSettings();
  const ownCost = { front: int(st.own_print_cost_front, 0) || null, front_back: int(st.own_print_cost_front_back, 0) || null, none: 0 };
  let cogs = 0, cogsEstimated = 0, missingPieces = 0, pieces = 0;
  const byProduct = new Map(), byItem = new Map();
  const blank = (key, name) => ({ key, name, pieces: 0, revenue: 0, cost: 0, costed_revenue: 0, missing_pieces: 0, estimated: false, wholesale: 0 });
  // one sold line: its share of the money, its cost (or missing), and where it goes in the breakdowns
  const addLine = (key, name, qty, revenue, c, item, isWholesale) => {
    pieces += qty;
    const bp = byProduct.get(key) || blank(key, name);
    bp.pieces += qty; bp.revenue += revenue;
    if (isWholesale) bp.wholesale += revenue;
    if (c.cost == null) { missingPieces += qty; bp.missing_pieces += qty; }
    else {
      cogs += c.cost; bp.cost += c.cost; bp.costed_revenue += revenue;
      if (c.estimated) { cogsEstimated += c.cost; bp.estimated = true; }
    }
    byProduct.set(key, bp);
    if (item) {
      const k = `${item.color_id}:${item.size_id}`;
      const bi = byItem.get(k) || { product: item.product_name, color: item.color_name, hex: item.color_hex, size: item.size_name, n: 0 };
      bi.n += qty; byItem.set(k, bi);
    }
  };

  // shop sales. Free lines and gifts bring no money but their pieces still cost you.
  const sales = db.prepare(`SELECT id, subtotal, discount, total, paid, gift_wrap, total - ${PAID_SQL('sale', 'sales.id')} balance FROM sales
    WHERE cancelled_at IS NULL AND created_at >= ? AND created_at < ?`).all(start, end);
  const saleById = new Map(sales.map((s) => [s.id, s]));
  for (const l of db.prepare(`SELECT i.* FROM sale_items i JOIN sales s ON s.id = i.sale_id
    WHERE s.cancelled_at IS NULL AND s.created_at >= ? AND s.created_at < ?`).all(start, end)) {
    const s = saleById.get(l.sale_id);
    // the discount is shared over the lines by their size; the gift-wrap fee is counted on its own
    const revenue = s.subtotal > 0 ? Math.round((l.line_total * (s.subtotal - s.discount)) / s.subtotal) : 0;
    addLine(l.product_id, prods.get(l.product_id)?.name || l.product_name, l.qty, revenue, lineCost(l, prods, rate), l, false);
  }
  const giftWrap = sales.reduce((t, s) => t + (s.gift_wrap || 0), 0);

  // wholesale orders (accepted and later). Their lines have no saved cost, so today's cost is used (estimated).
  const orders = db.prepare(`SELECT id, subtotal, total, paid, total - ${PAID_SQL('ws_order', 'ws_orders.id')} balance FROM ws_orders
    WHERE status IN ${WS_LIVE} AND created_at >= ? AND created_at < ?`).all(start, end);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  for (const l of db.prepare(`SELECT i.* FROM ws_order_items i JOIN ws_orders o ON o.id = i.order_id
    WHERE o.status IN ${WS_LIVE} AND o.created_at >= ? AND o.created_at < ?`).all(start, end)) {
    const o = orderById.get(l.order_id);
    const revenue = o.subtotal > 0 ? Math.round((l.line_total * o.total) / o.subtotal) : 0;
    if (l.own) {
      // the wholesaler brought the piece: you only pay for the print
      const each = ownCost[l.print_type] ?? null;
      addLine('own', "Printing on wholesalers' own pieces", l.qty, revenue, { cost: each == null ? null : each * l.qty, estimated: false }, null, true);
    } else {
      addLine(l.product_id, prods.get(l.product_id)?.name || l.product_name, l.qty, revenue, lineCost({ ...l, unit_cost: null }, prods, rate), l, true);
    }
  }

  const shopRevenue = sales.reduce((t, s) => t + s.total, 0);
  const wsRevenue = orders.reduce((t, o) => t + o.total, 0);
  const revenue = shopRevenue + wsRevenue;
  // profit only counts lines whose cost is known, so a missing cost never shows as pure profit
  const costedRevenue = [...byProduct.values()].reduce((t, p) => t + p.costed_revenue, 0) + giftWrap;
  const gross = costedRevenue - cogs;

  const expenses = db.prepare(`SELECT * FROM expenses WHERE deleted_at IS NULL AND spent_on >= ? AND spent_on <= ?
    ORDER BY spent_on DESC, id DESC`).all(from, to);
  const expensesTotal = expenses.reduce((t, e) => t + e.amount_syp, 0);
  const byCat = {};
  for (const e of expenses) byCat[e.category] = (byCat[e.category] || 0) + e.amount_syp;
  const paidBy = {};
  for (const e of expenses) paidBy[e.paid_by] = (paidBy[e.paid_by] || 0) + e.amount_syp;

  // what is on the shelf right now
  let stockCost = 0, stockRetail = 0, stockPieces = 0, stockMissing = 0;
  for (const r of db.prepare(`SELECT st.qty, p.id pid ${ACTIVE_STOCK} AND st.qty > 0`).all()) {
    const p = prods.get(r.pid);
    stockPieces += r.qty; stockRetail += r.qty * p.price;
    const each = pieceCostSyp(p, 'none', rate);
    if (each == null) stockMissing += r.qty; else stockCost += r.qty * each;
  }
  const slow = db.prepare(`SELECT p.name product, c.name color, c.hex, s.name size, st.qty,
      MAX(COALESCE((SELECT MAX(x.created_at) FROM sale_items i JOIN sales x ON x.id = i.sale_id
        WHERE i.color_id = st.color_id AND i.size_id = st.size_id AND x.cancelled_at IS NULL), ''),
        COALESCE((SELECT MAX(o.created_at) FROM ws_order_items w JOIN ws_orders o ON o.id = w.order_id
        WHERE w.color_id = st.color_id AND w.size_id = st.size_id AND o.status IN ${WS_LIVE}), '')) last_sold
    ${ACTIVE_STOCK} AND st.qty > 0`).all()
    .map((r) => ({ ...r, last_sold: r.last_sold || null }))
    .filter((r) => !r.last_sold || r.last_sold < new Date(Date.now() - 30 * 864e5).toISOString())
    .sort((a, b) => b.qty - a.qty).slice(0, 8);
  const owed = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total - ${PAID_SQL('sale', 'sales.id')}),0) amount FROM sales WHERE cancelled_at IS NULL AND paid = 0`).get();
  const wsOwed = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total - ${PAID_SQL('ws_order', 'ws_orders.id')}),0) amount FROM ws_orders WHERE status IN ${WS_LIVE} AND paid = 0`).get();

  return {
    from, to, usd_rate: rate,
    sales_count: sales.length, ws_orders_count: orders.length, pieces, revenue,
    shop_revenue: shopRevenue, wholesale_revenue: wsRevenue, gift_wrap: giftWrap,
    discounts: sales.reduce((t, s) => t + s.discount, 0),
    unpaid_in_range: sales.filter((s) => !s.paid).reduce((t, s) => t + Math.max(0, s.balance), 0) + orders.filter((o) => !o.paid).reduce((t, o) => t + Math.max(0, o.balance), 0),
    costed_revenue: costedRevenue, cogs, cogs_estimated: cogsEstimated, missing_cost_pieces: missingPieces,
    own_print_cost_missing: (ownCost.front == null || ownCost.front_back == null) && (byProduct.get('own')?.missing_pieces || 0) > 0,
    gross_profit: gross, expenses_total: expensesTotal, net_profit: gross - expensesTotal,
    margin: costedRevenue > 0 ? gross / costedRevenue : null,
    by_product: [...byProduct.values()].map((p) => ({ ...p, profit: p.costed_revenue - p.cost }))
      .sort((a, b) => b.profit - a.profit),
    top_items: [...byItem.values()].sort((a, b) => b.n - a.n).slice(0, 5),
    expenses_by_category: Object.entries(byCat).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    expenses_by_person: Object.entries(paidBy).map(([who, amount]) => ({ who, amount })).sort((a, b) => b.amount - a.amount),
    expenses,
    stock: { pieces: stockPieces, cost: stockCost, retail: stockRetail, missing_pieces: stockMissing },
    slow_stock: slow,
    owed: { count: owed.n, amount: owed.amount, ws_count: wsOwed.n, ws_amount: wsOwed.amount },
  };
}

app.get('/api/finance', auth, (req, res, next) => {
  try {
    const today = localDay();
    const from = DAY_RE.test(req.query.from) ? req.query.from : today.slice(0, 8) + '01';
    const to = DAY_RE.test(req.query.to) ? req.query.to : today;
    if (from > to) throw new HttpError(400, 'The start date is after the end date');
    const f = financeReport(from, to);
    // each partner's share is worked out on the profit of all time, and on this period's for the card
    f.partners = partnersReport(f.net_profit, financeReport('2000-01-01', today).net_profit);
    res.json(f);
  } catch (e) { next(e); }
});

// ---- partners + who holds the money ----
const TEAM = Object.keys(USERS);
const HOLDERS = [...TEAM, 'shop'];
function partnerSplit() {
  let raw = {};
  try { raw = JSON.parse(getSettings().partner_split || '{}') || {}; } catch { raw = {}; }
  const split = Object.fromEntries(TEAM.map((u) => [u, Number(raw[u]) || 0]));
  const sum = Object.values(split).reduce((a, b) => a + b, 0);
  if (sum !== 100) { const each = 100 / TEAM.length; for (const u of TEAM) split[u] = each; } // not set → equal
  return split;
}
function partnersReport(netRange, netAll) {
  const cash = Object.fromEntries(HOLDERS.map((h) => [h, 0]));
  const add = (h, v) => { if (!(h in cash)) cash[h] = 0; cash[h] += v; };
  for (const r of db.prepare('SELECT received_by h, SUM(amount) v FROM payments WHERE deleted_at IS NULL GROUP BY received_by').all()) add(r.h, r.v);
  for (const r of db.prepare('SELECT paid_by h, SUM(amount_syp) v FROM expenses WHERE deleted_at IS NULL GROUP BY paid_by').all()) add(r.h, -r.v);
  const put = {}, took = {};
  for (const m of db.prepare('SELECT * FROM cash_moves WHERE deleted_at IS NULL').all()) {
    if (m.kind === 'invest') { add(m.holder, m.amount_syp); put[m.holder] = (put[m.holder] || 0) + m.amount_syp; }
    else if (m.kind === 'withdraw') { add(m.holder, -m.amount_syp); took[m.holder] = (took[m.holder] || 0) + m.amount_syp; }
    else if (m.kind === 'transfer') { add(m.holder, -m.amount_syp); add(m.to_holder, m.amount_syp); }
    else if (m.kind === 'purchase') add(m.holder, -m.amount_syp);
    else if (m.kind === 'adjust') add(m.holder, m.amount_syp);
  }
  const split = partnerSplit();
  const partners = TEAM.map((u) => {
    const shareAll = Math.round((netAll * split[u]) / 100);
    return { who: u, pct: split[u], put_in: put[u] || 0, took_out: took[u] || 0,
      share_period: Math.round((netRange * split[u]) / 100), share_all: shareAll,
      // what the business owes this partner: money they put in + their share of all profit − what they took out
      account: (put[u] || 0) + shareAll - (took[u] || 0), holds: cash[u] || 0 };
  });
  const moves = db.prepare('SELECT * FROM cash_moves WHERE deleted_at IS NULL ORDER BY on_date DESC, id DESC LIMIT 30').all();
  return { split, partners, cash: HOLDERS.map((h) => ({ who: h, amount: cash[h] || 0 })), cash_total: Object.values(cash).reduce((a, b) => a + b, 0), net_all: netAll, moves };
}
const cashOf = (h) => partnersReport(0, 0).cash.find((c) => c.who === h)?.amount || 0;

app.put('/api/partners/split', auth, (req, res, next) => {
  try {
    const raw = req.body.split || {};
    const split = Object.fromEntries(TEAM.map((u) => [u, Math.round(Number(raw[u]) || 0)]));
    if (Object.values(split).some((v) => v < 0)) throw new HttpError(400, 'A share cannot be below 0');
    if (Object.values(split).reduce((a, b) => a + b, 0) !== 100) throw new HttpError(400, 'The shares must add up to 100%');
    db.prepare("UPDATE settings SET value = ? WHERE key = 'partner_split'").run(JSON.stringify(split));
    res.json({ ok: true, state: buildState() });
  } catch (e) { next(e); }
});

// kind: invest (put money in), withdraw (take money out), transfer (hand cash to someone), purchase (paid for stock),
// adjust (fix a count: actual = what they really hold now)
function insertCashMove(b, user) {
  const kind = ['invest', 'withdraw', 'transfer', 'purchase', 'adjust'].includes(b.kind) ? b.kind : null;
  if (!kind) throw new HttpError(400, 'Unknown money move');
  const holder = String(b.holder || user).toLowerCase();
  if (!HOLDERS.includes(holder)) throw new HttpError(400, 'Pick whose money it is');
  if (['invest', 'withdraw'].includes(kind) && holder === 'shop') throw new HttpError(400, 'Pick which partner');
  const toHolder = kind === 'transfer' ? String(b.to_holder || '').toLowerCase() : null;
  if (kind === 'transfer' && (!HOLDERS.includes(toHolder) || toHolder === holder)) throw new HttpError(400, 'Pick who gets the cash');
  const day = DAY_RE.test(b.on_date || '') ? b.on_date : localDay();
  let amountSyp, amount = null, currency = null, rate = null;
  if (kind === 'adjust') {
    const actual = int(b.actual, -1);
    if (actual < 0) throw new HttpError(400, 'Type how much cash there really is');
    amountSyp = actual - cashOf(holder);
    if (amountSyp === 0) throw new HttpError(400, 'That is already the count — nothing to fix');
  } else {
    currency = currencyOf(b.currency);
    amount = int(b.amount, 0);
    if (amount <= 0) throw new HttpError(400, 'Type the amount');
    rate = currency === 'USD' ? int(b.usd_rate, 0) : null;
    if (currency === 'USD' && !(rate > 0)) throw new HttpError(400, 'Type the dollar rate');
    amountSyp = toSyp(amount, currency, rate);
  }
  return db.prepare(`INSERT INTO cash_moves (kind, holder, to_holder, amount_syp, amount, currency, usd_rate, on_date, note, created_at, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(kind, holder, toHolder, amountSyp, amount, currency, rate, day, String(b.note || '').trim().slice(0, 200), nowISO(), user).lastInsertRowid;
}
app.post('/api/cash-moves', auth, (req, res, next) => {
  try {
    const id = db.transaction(() => insertCashMove(req.body || {}, req.user))();
    res.json({ move: db.prepare('SELECT * FROM cash_moves WHERE id = ?').get(id) });
  } catch (e) { next(e); }
});
app.post('/api/cash-moves/:id/delete', auth, (req, res, next) => {
  try {
    const del = req.body?.deleted !== false;
    const r = db.prepare('UPDATE cash_moves SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(del ? nowISO() : null, del ? req.user : null, int(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Not found');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

function readExpense(b, user) {
  const spentOn = DAY_RE.test(b.spent_on) ? b.spent_on : localDay();
  const category = EXPENSE_CATEGORIES.includes(b.category) ? b.category : null;
  if (!category) throw new HttpError(400, 'Pick what the money was for');
  const amount = int(b.amount, 0);
  if (amount <= 0) throw new HttpError(400, 'Type the amount');
  const currency = currencyOf(b.currency);
  const rate = currency === 'USD' ? int(b.usd_rate, 0) : null;
  if (currency === 'USD' && !(rate > 0)) throw new HttpError(400, 'Type the dollar rate');
  const paidBy = String(b.paid_by || user).trim().toLowerCase().slice(0, 30);
  if (paidBy !== 'shop' && !USERS[paidBy]) throw new HttpError(400, 'Pick who paid');
  return { spentOn, category, amount, currency, rate, amountSyp: toSyp(amount, currency, rate), paidBy, note: String(b.note || '').trim().slice(0, 200) };
}

app.post('/api/expenses', auth, (req, res, next) => {
  try {
    const e = readExpense(req.body || {}, req.user);
    const id = db.transaction(() => {
      if (e.rate) db.prepare("UPDATE settings SET value = ? WHERE key = 'usd_rate'").run(String(e.rate));
      return db.prepare(`INSERT INTO expenses (spent_on,category,amount,currency,usd_rate,amount_syp,paid_by,note,created_at,created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(e.spentOn, e.category, e.amount, e.currency, e.rate, e.amountSyp, e.paidBy, e.note, nowISO(), req.user).lastInsertRowid;
    })();
    res.json({ expense: db.prepare('SELECT * FROM expenses WHERE id = ?').get(id), state: buildState() });
  } catch (err) { next(err); }
});

app.put('/api/expenses/:id', auth, (req, res, next) => {
  try {
    const e = readExpense(req.body || {}, req.user);
    const r = db.prepare(`UPDATE expenses SET spent_on=?, category=?, amount=?, currency=?, usd_rate=?, amount_syp=?, paid_by=?, note=?
      WHERE id = ? AND deleted_at IS NULL`).run(e.spentOn, e.category, e.amount, e.currency, e.rate, e.amountSyp, e.paidBy, e.note, int(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Expense not found');
    res.json({ expense: db.prepare('SELECT * FROM expenses WHERE id = ?').get(int(req.params.id)) });
  } catch (err) { next(err); }
});

// delete keeps the row (so it can be undone); deleted: false brings it back
app.post('/api/expenses/:id/delete', auth, (req, res, next) => {
  try {
    const del = req.body?.deleted !== false;
    const r = db.prepare('UPDATE expenses SET deleted_at = ?, deleted_by = ? WHERE id = ?')
      .run(del ? nowISO() : null, del ? req.user : null, int(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Expense not found');
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.get('/api/export/finance.csv', auth, (req, res) => {
  const today = localDay();
  const from = DAY_RE.test(req.query.from) ? req.query.from : today.slice(0, 8) + '01';
  const to = DAY_RE.test(req.query.to) ? req.query.to : today;
  const f = financeReport(from, to);
  const esc = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rows = [
    ['Yalla Wear profit report', `${from} to ${to}`], [],
    ['Shop sales', f.sales_count], ['Wholesale orders', f.ws_orders_count], ['Pieces sold', f.pieces],
    ['Money in (after discounts)', f.revenue], ['  from shop sales', f.shop_revenue], ['  from wholesale', f.wholesale_revenue], ['  of which gift wrapping', f.gift_wrap],
    ['Discounts given', f.discounts],
    ['Not paid yet (in this period)', f.unpaid_in_range], ['Cost of pieces sold', f.cogs], ['Gross profit', f.gross_profit],
    ['Expenses', f.expenses_total], ['Net profit', f.net_profit], ['Pieces with no cost set', f.missing_cost_pieces], [],
    ['Product', 'Pieces', 'Money in', 'Cost', 'Profit'],
    ...f.by_product.map((p) => [p.name, p.pieces, p.revenue, p.cost, p.profit]), [],
    ['Expense date', 'For', 'Amount', 'Currency', 'Rate', 'Amount SYP', 'Paid by', 'Note'],
    ...f.expenses.map((e) => [e.spent_on, e.category, e.currency === 'USD' ? (e.amount / 100).toFixed(2) : e.amount, e.currency, e.usd_rate || '', e.amount_syp, e.paid_by, e.note]),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="yalla-profit-${from}-to-${to}.csv"`);
  res.send('﻿' + rows.map((r) => r.map(esc).join(',')).join('\n'));
});

// ---- receipts: rendered in the browser (Arabic shaping + brand fonts), stored here behind a private link ----
const decodeData = (dataUrl, mimeRe) => {
  const m = /^data:([^;]+);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m || !mimeRe.test(m[1])) throw new HttpError(400, 'Bad receipt file');
  return Buffer.from(m[2], 'base64');
};
app.post('/api/sales/:id/receipt', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    const sale = db.prepare('SELECT id, receipt_token FROM sales WHERE id = ?').get(id);
    if (!sale) throw new HttpError(404, 'Sale not found');
    const pdf = decodeData(req.body.pdf, /^application\/pdf$/);
    const img = decodeData(req.body.image, /^image\/jpeg$/);
    const og = decodeData(req.body.thumb, /^image\/jpeg$/);
    if (pdf.subarray(0, 4).toString() !== '%PDF') throw new HttpError(400, 'Bad PDF');
    const token = sale.receipt_token || crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(RECEIPTS_DIR, `${token}.pdf`), pdf);
    fs.writeFileSync(path.join(RECEIPTS_DIR, `${token}.jpg`), img);
    fs.writeFileSync(path.join(RECEIPTS_DIR, `${token}.og.jpg`), og);
    if (!sale.receipt_token) db.prepare('UPDATE sales SET receipt_token = ? WHERE id = ?').run(token, id);
    res.json({ receipt_path: `/r/${token}` });
  } catch (e) { next(e); }
});

// ---- client book ----
const CLIENT_STATS = `SELECT c.id, c.name, c.phone, c.instagram, c.note, c.created_at, c.created_by, c.updated_at,
    COUNT(s.id) orders, COALESCE(SUM(s.total), 0) spent,
    COALESCE(SUM(CASE WHEN s.paid = 0 THEN 1 ELSE 0 END), 0) unpaid_count,
    COALESCE(SUM(CASE WHEN s.paid = 0 THEN s.total - ${PAID_SQL('sale', 's.id')} ELSE 0 END), 0) unpaid_amount,
    MAX(s.created_at) last_order_at
  FROM clients c LEFT JOIN sales s ON s.client_id = c.id AND s.cancelled_at IS NULL`;
const clientById = (id) => db.prepare(`${CLIENT_STATS} WHERE c.id = ? GROUP BY c.id`).get(id);

function clientFields(b) {
  const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!name) throw new HttpError(400, 'Client name is required');
  return { name, phone: String(b.phone || '').trim().slice(0, 30), instagram: cleanInstagram(b.instagram), note: String(b.note || '').trim().slice(0, 300) };
}
const findClientByName = (name) => db.prepare('SELECT * FROM clients WHERE lower(name) = lower(?)').get(name);

// Every sale saves its client: picks the chosen one, or finds them by name, or adds them to the book.
// A new number or Instagram typed in the sale updates the saved client.
function saveClientFromSale(clientId, name, phone, instagram, user, now) {
  let c = clientId ? db.prepare('SELECT * FROM clients WHERE id = ?').get(int(clientId)) : null;
  if (!c) c = findClientByName(name.replace(/\s+/g, ' '));
  if (!c) {
    return db.prepare(`INSERT INTO clients (name, phone, instagram, created_at, created_by, updated_at) VALUES (?,?,?,?,?,?)`)
      .run(name.replace(/\s+/g, ' '), phone, instagram, now, user, now).lastInsertRowid;
  }
  db.prepare('UPDATE clients SET phone = ?, instagram = ?, archived = 0, updated_at = ? WHERE id = ?')
    .run(phone || c.phone, instagram || c.instagram, now, c.id);
  return c.id;
}

// The 20 clients who spent the most are VIPs. rank = place by money spent among clients who bought something.
const VIP_COUNT = 20;
function spendRanks() {
  const rows = db.prepare(`SELECT c.id, COALESCE(SUM(s.total), 0) spent FROM clients c JOIN sales s ON s.client_id = c.id AND s.cancelled_at IS NULL
    WHERE c.archived = 0 GROUP BY c.id HAVING spent > 0 ORDER BY spent DESC, c.id`).all();
  return { rank: new Map(rows.map((r, i) => [r.id, i + 1])), buyers: rows.length };
}
const withRank = (c, R) => { const rank = R.rank.get(c.id) || null; return { ...c, rank, vip: !!rank && rank <= VIP_COUNT }; };
const phoneKey = (p) => String(p || '').replace(/\D/g, '').slice(-9);

app.get('/api/clients', auth, (req, res) => {
  const R = spendRanks();
  res.json({ clients: db.prepare(`${CLIENT_STATS} WHERE c.archived = 0 GROUP BY c.id
    ORDER BY COALESCE(MAX(s.created_at), c.updated_at) DESC LIMIT 2000`).all().map((c) => withRank(c, R)), buyers: R.buyers, vip_count: VIP_COUNT });
});

// What a client buys: usual size per product, favourite colors, how often they come back, and their catalog activity.
function clientProfile(c) {
  const items = db.prepare(`SELECT i.product_id, i.product_name product, i.color_name color, i.color_hex hex, i.size_name size, i.qty, i.print_type
    FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.client_id = ? AND s.cancelled_at IS NULL`).all(c.id);
  const byProduct = new Map(), colors = new Map();
  let pieces = 0, printed = 0;
  for (const it of items) {
    pieces += it.qty;
    if (it.print_type !== 'none') printed += it.qty;
    if (!byProduct.has(it.product_id)) byProduct.set(it.product_id, { product_id: it.product_id, product: it.product, n: 0, sizes: new Map() });
    const p = byProduct.get(it.product_id);
    p.n += it.qty;
    p.sizes.set(it.size, (p.sizes.get(it.size) || 0) + it.qty);
    const ck = `${it.color}|${it.hex}`;
    colors.set(ck, (colors.get(ck) || 0) + it.qty);
  }
  const sizes = [...byProduct.values()].sort((a, b) => b.n - a.n).map((p) => {
    const [size, n] = [...p.sizes.entries()].sort((a, b) => b[1] - a[1])[0];
    return { product_id: p.product_id, product: p.product, size, n, of: p.n };
  });
  const favColors = [...colors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => { const [color, hex] = k.split('|'); return { color, hex, n }; });
  const dates = db.prepare('SELECT created_at FROM sales WHERE client_id = ? AND cancelled_at IS NULL ORDER BY created_at').all(c.id).map((r) => new Date(r.created_at).getTime());
  const day = 86400000;
  const everyDays = dates.length >= 2 ? Math.round((dates[dates.length - 1] - dates[0]) / day / (dates.length - 1)) : null;
  // catalog: orders and "tell me when it's back" sent from the same number
  const key = phoneKey(c.phone);
  let catalog = { orders: 0, open: 0, waiting: [] };
  if (key.length >= 7) {
    const so = db.prepare('SELECT phone, status FROM shop_orders').all().filter((o) => phoneKey(o.phone) === key);
    const back = db.prepare(`SELECT r.phone, p.name product, c.name color, s.name size FROM back_requests r JOIN products p ON p.id = r.product_id
      JOIN colors c ON c.id = r.color_id JOIN sizes s ON s.id = r.size_id WHERE r.status = 'waiting'`).all().filter((r) => phoneKey(r.phone) === key);
    catalog = { orders: so.length, open: so.filter((o) => o.status === 'new').length, waiting: back.map(({ phone, ...r }) => r) };
  }
  return {
    pieces, printed, sizes, colors: favColors, every_days: everyDays,
    first_order_at: dates.length ? new Date(dates[0]).toISOString() : null,
    avg_order: c.orders ? Math.round(c.spent / c.orders) : 0, catalog,
    winback_at: db.prepare('SELECT MAX(sent_at) at FROM winback_sends WHERE client_id = ? AND sent_at > ?').get(c.id, c.last_order_at || '').at || null,
  };
}

// ---- win-back: clients who stopped buying, with a ready "we miss you" message ----
db.exec(`
CREATE TABLE IF NOT EXISTS winback_sends (id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL, channel TEXT NOT NULL DEFAULT '', sent_at TEXT NOT NULL, sent_by TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_winback_client ON winback_sends(client_id);
CREATE TABLE IF NOT EXISTS winback_alerts (client_id INTEGER PRIMARY KEY, notified_at TEXT NOT NULL);
`);
insertSetting.run('winback_days', '60'); // no order for this long = quiet, worth a message (0 = off)
insertSetting.run('winback_offer', ''); // optional line added to the message, e.g. "10% off this week"
insertSetting.run('winback_offer_ar', '');
const WINBACK_SNOOZE = 14; // after a message, a client waits this many days before showing as "to message" again
const WINBACK_WINDOW = 30; // a sale this many days after a message counts as "came back"

function winbackList() {
  const st = getSettings();
  const days = int(st.winback_days, 60);
  const out = { days, offer: st.winback_offer || '', offer_ar: st.winback_offer_ar || '', snooze: WINBACK_SNOOZE, todo: [], messaged: [], came_back: null };
  const day = 86400000;
  // what the messages brought back in the last 90 days
  const since = new Date(Date.now() - 90 * day).toISOString();
  const sends = db.prepare(`SELECT ws.client_id, MAX(ws.sent_at) sent_at, c.name FROM winback_sends ws JOIN clients c ON c.id = ws.client_id
    WHERE ws.sent_at >= ? GROUP BY ws.client_id`).all(since);
  const back = [];
  for (const s of sends) {
    const until = new Date(new Date(s.sent_at).getTime() + WINBACK_WINDOW * day).toISOString();
    const r = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(total), 0) amount FROM sales WHERE client_id = ? AND cancelled_at IS NULL AND created_at > ? AND created_at <= ?')
      .get(s.client_id, s.sent_at, until);
    if (r.n) back.push({ id: s.client_id, name: s.name, amount: r.amount });
  }
  out.came_back = { messaged: sends.length, clients: back.length, amount: back.reduce((a, b) => a + b.amount, 0), names: back.sort((a, b) => b.amount - a.amount).slice(0, 5).map((b) => b.name) };
  if (days <= 0) return out;

  const R = spendRanks();
  const cutoff = new Date(Date.now() - days * day).toISOString();
  const lastSend = new Map(db.prepare('SELECT client_id, MAX(sent_at) at, COUNT(*) n FROM winback_sends GROUP BY client_id').all().map((r) => [r.client_id, r]));
  const fresh = db.prepare('SELECT id, name, created_at FROM products WHERE archived = 0 AND catalog = 1 ORDER BY created_at DESC').all();
  const held = heldPieces();
  const sizeFree = db.prepare(`SELECT st.color_id, st.size_id, st.qty FROM stock st JOIN sizes s ON s.id = st.size_id JOIN colors c ON c.id = st.color_id
    WHERE s.product_id = ? AND s.name = ? AND s.archived = 0 AND c.archived = 0`);
  const usualOf = db.prepare(`SELECT i.product_id, i.product_name product, i.size_name size, SUM(i.qty) n FROM sale_items i JOIN sales s ON s.id = i.sale_id
    JOIN products p ON p.id = i.product_id AND p.archived = 0
    WHERE s.client_id = ? AND s.cancelled_at IS NULL GROUP BY i.product_id, i.size_name ORDER BY n DESC LIMIT 1`);
  for (const row of db.prepare(`${CLIENT_STATS} WHERE c.archived = 0 GROUP BY c.id HAVING orders > 0 AND last_order_at < ?`).all(cutoff)) {
    const c = withRank(row, R);
    const ws = lastSend.get(c.id);
    // only a message sent after their last order counts
    const messagedAt = ws && ws.at > c.last_order_at ? ws.at : null;
    const u = usualOf.get(c.id);
    const usual = u ? { product_id: u.product_id, product: u.product, size: u.size,
      in_stock: sizeFree.all(u.product_id, u.size).some((r) => r.qty - (held[`${r.color_id}:${r.size_id}`] || 0) > 0) } : null;
    const item = { id: c.id, name: c.name, phone: c.phone, instagram: c.instagram, orders: c.orders, spent: c.spent, rank: c.rank, vip: c.vip,
      last_order_at: c.last_order_at, days: daysSince(c.last_order_at), messaged_at: messagedAt, messages: ws ? ws.n : 0, usual,
      new_products: fresh.filter((p) => p.created_at > c.last_order_at).slice(0, 3).map((p) => p.name) };
    (messagedAt && daysSince(messagedAt) < WINBACK_SNOOZE ? out.messaged : out.todo).push(item);
  }
  out.todo.sort((a, b) => b.spent - a.spent || a.id - b.id);
  out.messaged.sort((a, b) => (b.messaged_at > a.messaged_at ? 1 : -1));
  return out;
}

app.get('/api/winback', auth, (req, res) => res.json(winbackList()));
// the win-back message was opened: remember it, so the client moves to "messaged" for a while
app.post('/api/winback/sent', auth, (req, res, next) => {
  try {
    const ids = [...new Set((Array.isArray(req.body.client_ids) ? req.body.client_ids : []).map((x) => int(x)).filter(Boolean))].slice(0, 200);
    const found = ids.filter((id) => db.prepare('SELECT 1 FROM clients WHERE id = ?').get(id));
    if (!found.length) throw new HttpError(400, 'No client to message');
    const channel = ['whatsapp', 'instagram', 'copy'].includes(req.body.channel) ? req.body.channel : '';
    const now = nowISO();
    const ins = db.prepare('INSERT INTO winback_sends (client_id, channel, sent_at, sent_by) VALUES (?,?,?,?)');
    db.transaction(() => { for (const id of found) ins.run(id, channel, now, req.user); })();
    res.json(winbackList());
  } catch (e) { next(e); }
});

app.get('/api/clients/:id', auth, (req, res) => {
  const found = clientById(int(req.params.id));
  if (!found) return res.status(404).json({ error: 'Client not found' });
  const R = spendRanks();
  const client = withRank(found, R);
  const ids = db.prepare('SELECT id FROM sales WHERE client_id = ? ORDER BY id DESC LIMIT 200').all(client.id);
  res.json({ client, profile: clientProfile(client), buyers: R.buyers, vip_count: VIP_COUNT, sales: ids.map((r) => saleWithItems(r.id)) });
});

app.post('/api/clients', auth, (req, res, next) => {
  try {
    const f = clientFields(req.body || {});
    const now = nowISO();
    const old = findClientByName(f.name);
    if (old && !old.archived) throw new HttpError(409, `${old.name} is already in your clients`);
    let id;
    if (old) { // was removed before: bring them back with the new details
      db.prepare('UPDATE clients SET name = ?, phone = ?, instagram = ?, note = ?, archived = 0, updated_at = ? WHERE id = ?')
        .run(f.name, f.phone, f.instagram, f.note, now, old.id);
      id = old.id;
    } else {
      id = db.prepare(`INSERT INTO clients (name, phone, instagram, note, created_at, created_by, updated_at) VALUES (?,?,?,?,?,?,?)`)
        .run(f.name, f.phone, f.instagram, f.note, now, req.user, now).lastInsertRowid;
    }
    res.json({ client: clientById(id) });
  } catch (e) { next(e); }
});

app.put('/api/clients/:id', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(id)) throw new HttpError(404, 'Client not found');
    const f = clientFields(req.body || {});
    const clash = findClientByName(f.name);
    if (clash && clash.id !== id) throw new HttpError(409, `${clash.name} is already in your clients`);
    const now = nowISO();
    let updatedSales = [];
    db.transaction(() => {
      db.prepare('UPDATE clients SET name = ?, phone = ?, instagram = ?, note = ?, updated_at = ? WHERE id = ?')
        .run(f.name, f.phone, f.instagram, f.note, now, id);
      // optional: put the new name on their past receipts too
      if (req.body.update_sales) {
        updatedSales = db.prepare('SELECT id FROM sales WHERE client_id = ? ORDER BY id DESC').all(id).map((r) => r.id);
        db.prepare('UPDATE sales SET customer_name = ?, updated_at = ? WHERE client_id = ?').run(f.name, now, id);
      }
    })();
    res.json({ client: clientById(id), updated_sales: updatedSales });
  } catch (e) { next(e); }
});

// removing only hides the client from the book; their sales and receipts stay
app.post('/api/clients/:id/archive', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    const archived = req.body && req.body.archived === false ? 0 : 1;
    const r = db.prepare('UPDATE clients SET archived = ?, updated_at = ? WHERE id = ?').run(archived, nowISO(), id);
    if (!r.changes) throw new HttpError(404, 'Client not found');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/export/clients.csv', auth, (req, res) => {
  const R = spendRanks();
  const rows = db.prepare(`${CLIENT_STATS} WHERE c.archived = 0 GROUP BY c.id ORDER BY c.name`).all().map((c) => withRank(c, R));
  const esc = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const head = ['name', 'phone', 'instagram', 'vip', 'rank', 'orders', 'spent', 'not_paid', 'last_order', 'note', 'added'];
  const body = rows.map((r) => [r.name, r.phone, r.instagram ? '@' + r.instagram : '', r.vip ? 'yes' : '', r.rank || '', r.orders, r.spent, r.unpaid_amount,
    r.last_order_at || '', r.note, r.created_at].map(esc).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="yalla-clients.csv"');
  res.send('﻿' + [head.join(','), ...body].join('\n'));
});

// ---- who owes money (reminders) and the restock plan ----
app.get('/api/owed', auth, (req, res) => res.json(owedList()));
// the WhatsApp / Instagram reminder was opened: remember when, so the list shows "reminded 2 days ago"
app.post('/api/owed/reminded', auth, (req, res, next) => {
  try {
    const items = (Array.isArray(req.body.items) ? req.body.items : [])
      .map((i) => ({ kind: i.kind === 'ws_order' ? 'ws_order' : i.kind === 'sale' ? 'sale' : null, id: int(i.id) })).filter((i) => i.kind && i.id);
    if (!items.length) throw new HttpError(400, 'Nothing to remind');
    const channel = ['whatsapp', 'instagram', 'copy'].includes(req.body.channel) ? req.body.channel : '';
    const now = nowISO();
    const ins = db.prepare('INSERT INTO reminders (kind, ref_id, channel, sent_at, sent_by) VALUES (?,?,?,?,?)');
    db.transaction(() => { for (const i of items) ins.run(i.kind, i.id, channel, now, req.user); })();
    res.json(owedList());
  } catch (e) { next(e); }
});
app.get('/api/restock-plan', auth, (req, res) => res.json(restockPlan()));

// ---- settings ----
app.put('/api/settings', auth, (req, res, next) => {
  try {
    // usd_rate and own_print_cost_*: 0 means not set
    const numeric = ['low_threshold', 'high_threshold', 'gift_wrap_price', 'ws_own_front', 'ws_own_front_back', 'usd_rate', 'own_print_cost_front', 'own_print_cost_front_back', 'owed_remind_days', 'restock_cover_days', 'restock_lead_days', 'catalog_hold_hours', 'winback_days'];
    const text = ['winback_offer', 'winback_offer_ar', 'currency', 'shop_phone', 'shop_instagram', 'receipt_note', 'logo', 'ws_welcome', 'ws_show_stock', 'design_user', 'print_user', 'design_phone', 'print_phone',
      'catalog_on', 'catalog_phone', 'catalog_instagram', 'catalog_note', 'catalog_note_ar', 'catalog_few_left'];
    const up = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
    db.transaction(() => {
      for (const k of numeric) if (req.body[k] != null) {
        const v = int(req.body[k], -1);
        if (v < 0) throw new HttpError(400, `${k} must be 0 or more`);
        up.run(String(v), k);
      }
      for (const k of text) if (req.body[k] != null) {
        const v = String(req.body[k]);
        if (k === 'logo' && v && !/^data:image\/(png|jpeg|webp);base64,/.test(v)) throw new HttpError(400, 'Logo must be an image');
        up.run(k === 'logo' ? v : v.slice(0, k === 'ws_welcome' ? 400 : /^catalog_note/.test(k) ? 300 : 120), k);
      }
    })();
    res.json({ state: buildState() });
  } catch (e) { next(e); }
});

// ---- export + backup ----
app.get('/api/export/sales.csv', auth, (req, res) => {
  const rows = db.prepare(`SELECT s.id, s.created_at, s.created_by, s.customer_name, s.customer_phone, s.customer_instagram,
    i.product_name, i.color_name, i.size_name, i.qty, i.unit_price, i.print_type, i.print_price, i.line_total,
    s.discount, s.total, s.paid, s.cancelled_at, s.note, s.gift, s.gift_to, s.gift_wrap, i.free, ${PAID_SQL('sale', 's.id')} paid_amount
    FROM sales s JOIN sale_items i ON i.sale_id = s.id ORDER BY s.id, i.id`).all();
  const esc = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const head = ['invoice', 'date', 'by', 'client', 'phone', 'instagram', 'product', 'color', 'size', 'qty', 'unit_price', 'print', 'print_price', 'line_total', 'sale_discount', 'sale_total', 'paid', 'cancelled', 'note', 'gift', 'gift_for', 'gift_wrap', 'free_item', 'sale_paid_so_far', 'sale_left_to_pay'];
  const body = rows.map((r) => [
    'YW-' + String(r.id).padStart(4, '0'), r.created_at, r.created_by, r.customer_name, r.customer_phone, r.customer_instagram ? '@' + r.customer_instagram : '',
    r.product_name, r.color_name, r.size_name, r.qty, r.unit_price, r.print_type, r.print_price, r.line_total, r.discount, r.total,
    r.paid ? 'yes' : r.paid_amount > 0 ? 'part' : 'no', r.cancelled_at ? 'yes' : '', r.note, r.gift ? 'yes' : '', r.gift_to, r.gift_wrap || '', r.free ? 'yes' : '', r.paid_amount, r.cancelled_at ? '' : r.total - r.paid_amount,
  ].map(esc).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="yalla-sales.csv"');
  res.send('﻿' + [head.join(','), ...body].join('\n'));
});

app.get('/api/backup', auth, async (req, res, next) => {
  const tmp = path.join(DATA_DIR, `backup-${Date.now()}.db`);
  try {
    await db.backup(tmp);
    res.download(tmp, `yalla-stock-backup-${new Date().toISOString().slice(0, 10)}.db`, () => fs.rm(tmp, { force: true }, () => {}));
  } catch (e) { fs.rm(tmp, { force: true }, () => {}); next(e); }
});

// ---- public receipt page (opened by the client from WhatsApp / Instagram) ----
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TOKEN_RE = /^[a-f0-9]{32}$/;
function publicSale(token) {
  if (!TOKEN_RE.test(token)) return null;
  const row = db.prepare('SELECT id FROM sales WHERE receipt_token = ?').get(token);
  return row ? saleWithItems(row.id) : null;
}
const sendReceiptFile = (ext, type) => (req, res) => {
  const sale = publicSale(req.params.token);
  if (!sale) return res.status(404).send('Not found');
  const file = path.join(RECEIPTS_DIR, `${req.params.token}.${ext}`);
  if (!fs.existsSync(file)) return res.status(404).send('Not found');
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (ext === 'pdf') res.setHeader('Content-Disposition', `inline; filename="YallaWear-${sale.invoice_no}.pdf"`);
  res.sendFile(file);
};
app.get('/r/:token/receipt.pdf', sendReceiptFile('pdf', 'application/pdf'));
app.get('/r/:token/receipt.jpg', sendReceiptFile('jpg', 'image/jpeg'));
app.get('/r/:token/og.jpg', sendReceiptFile('og.jpg', 'image/jpeg'));

// ---- public catalog: /shop ----
// Anyone with the link sees the products, prices and which sizes are in stock, and orders on WhatsApp / Instagram.
// Never shows costs, wholesale prices or exact counts (only "only 2 left" when a size runs low, if that is on).
const PHOTO_RE = /^[a-f0-9]{24}\.(jpg|png|webp)$/;
const photoUrl = (file) => `/shop/img/${file}`;
function shopData() {
  const st = getSettings();
  const low = Math.max(0, int(st.low_threshold, 1));
  const few = st.catalog_few_left !== '0';
  const photos = db.prepare('SELECT product_id, color_id, file FROM product_photos ORDER BY sort, id').all();
  const held = heldPieces();
  const products = [];
  for (const p of db.prepare(`SELECT id, name, name_ar, price, printable, print_front, print_front_back, description, description_ar
      FROM products WHERE archived = 0 AND catalog = 1 ORDER BY sort, id`).all()) {
    const colors = db.prepare('SELECT id, name, name_ar, hex FROM colors WHERE product_id = ? AND archived = 0 ORDER BY sort, id').all(p.id);
    const sizes = db.prepare('SELECT id, name FROM sizes WHERE product_id = ? AND archived = 0 ORDER BY sort, id').all(p.id);
    if (!colors.length || !sizes.length) continue;
    // per color, per size: -1 = in stock, 0 = sold out, n = only n left
    const stock = {};
    let inStock = 0;
    for (const r of db.prepare('SELECT st.color_id, st.size_id, st.qty FROM stock st JOIN colors c ON c.id = st.color_id WHERE c.product_id = ?').all(p.id)) {
      // pieces waiting in a catalog order are not offered again
      const q = r.qty - (held[`${r.color_id}:${r.size_id}`] || 0);
      (stock[r.color_id] ||= {})[r.size_id] = q <= 0 ? 0 : few && q <= low ? q : -1;
      if (q > 0 && colors.some((c) => c.id === r.color_id) && sizes.some((z) => z.id === r.size_id)) inStock++;
    }
    products.push({ ...p, printable: !!p.printable, colors, sizes, stock, sold_out: !inStock,
      photos: photos.filter((x) => x.product_id === p.id).map((x) => ({ url: photoUrl(x.file), color_id: x.color_id })) });
  }
  return {
    shop: { name: 'Yalla Wear', phone: st.catalog_phone || st.shop_phone || '', instagram: cleanInstagram(st.catalog_instagram || st.shop_instagram || ''),
      note: st.catalog_note || '', note_ar: st.catalog_note_ar || '', currency: st.currency || 'SYP', logo: st.logo ? '/shop/logo' : '' },
    products,
  };
}
app.get('/api/shop', (req, res) => {
  if (getSettings().catalog_on === '0') return res.status(404).json({ error: 'The catalog is closed' });
  res.setHeader('Cache-Control', 'no-cache');
  res.json(shopData());
});
// visits and order taps, counted per day (shown in Settings)
app.post('/api/shop/hit', (req, res) => {
  const kind = ['view', 'order', 'ask'].includes(req.body && req.body.kind) ? req.body.kind : null;
  if (kind) db.prepare('INSERT INTO shop_hits (day, kind, n) VALUES (?, ?, 1) ON CONFLICT (day, kind) DO UPDATE SET n = n + 1').run(localDay(), kind);
  res.json({ ok: true });
});

// ---- catalog orders ----
// A client's bag becomes an order here before WhatsApp opens. Its pieces are held (kept off the catalog)
// for catalog_hold_hours, so two clients can't both order the last one. Real stock only moves when
// someone makes the sale in the app; declining frees the pieces.
const holdCutoff = () => new Date(Date.now() - Math.max(0, int(getSettings().catalog_hold_hours, 24)) * 3600 * 1000).toISOString();
function heldPieces(exceptId = 0) {
  const out = {};
  for (const o of db.prepare("SELECT items FROM shop_orders WHERE status = 'new' AND created_at >= ? AND id != ?").all(holdCutoff(), exceptId)) {
    for (const it of JSON.parse(o.items)) { const k = `${it.color_id}:${it.size_id}`; out[k] = (out[k] || 0) + it.qty; }
  }
  return out;
}
const orderCode = (id) => `C${id}`;
const orderTries = new Map(); // ip → times of recent orders
app.post('/api/shop/order', (req, res, next) => {
  try {
    if (getSettings().catalog_on === '0') throw new HttpError(404, 'The catalog is closed');
    const ip = req.ip || 'unknown', t0 = Date.now();
    const recent = (orderTries.get(ip) || []).filter((x) => t0 - x < 3600 * 1000);
    if (recent.length >= 8) throw new HttpError(429, 'Too many orders from this phone — message us on WhatsApp');
    if (db.prepare("SELECT COUNT(*) n FROM shop_orders WHERE status = 'new'").get().n >= 300) throw new HttpError(429, 'We have too many orders waiting — message us on WhatsApp');
    const b = req.body || {};
    const name = str(b.name, 60), phone = str(b.phone, 30), digits = phone.replace(/\D/g, '');
    if (!name) throw new HttpError(400, 'Your name is missing');
    if (digits.length < 7 || digits.length > 15) throw new HttpError(400, 'Check your phone number');
    const raw = Array.isArray(b.items) ? b.items : [];
    if (!raw.length || raw.length > 20) throw new HttpError(400, 'Your bag is empty');
    const order = db.transaction(() => {
      const held = heldPieces();
      const want = {};
      const lines = raw.map((it) => {
        const qty = int(it.qty);
        if (qty < 1 || qty > 50) throw new HttpError(400, 'Check the quantities');
        const cid = int(it.color_id), sid = int(it.size_id);
        const v = db.prepare(`SELECT st.qty have, p.id product_id, p.name product, p.name_ar product_ar, p.price, p.printable, p.print_front, p.print_front_back,
            p.catalog, p.archived pa, c.name color, c.name_ar color_ar, c.hex, c.archived ca, s.name size, s.archived sa, s.product_id s_pid
          FROM stock st JOIN colors c ON c.id = st.color_id JOIN sizes s ON s.id = st.size_id JOIN products p ON p.id = c.product_id
          WHERE st.color_id = ? AND st.size_id = ?`).get(cid, sid);
        if (!v || v.s_pid !== v.product_id || v.ca || v.sa || v.pa || !v.catalog) throw new HttpError(409, 'Something in your bag is not available any more');
        const print = cleanPrint(v.printable, it.print);
        want[`${cid}:${sid}`] = (want[`${cid}:${sid}`] || 0) + qty;
        return { product_id: v.product_id, color_id: cid, size_id: sid, product: v.product, product_ar: v.product_ar, color: v.color, color_ar: v.color_ar,
          hex: v.hex, size: v.size, print, qty, unit: v.price + printPriceFor(v, print), have: v.have };
      });
      for (const l of lines) {
        const k = `${l.color_id}:${l.size_id}`;
        if (want[k] > l.have - (held[k] || 0)) throw new HttpError(409, 'Some sizes just sold out — check your bag');
      }
      const items = lines.map(({ have, ...l }) => l);
      const total = items.reduce((a, l) => a + l.unit * l.qty, 0);
      const id = db.prepare('INSERT INTO shop_orders (created_at, name, phone, note, lang, channel, items, total) VALUES (?,?,?,?,?,?,?,?)')
        .run(nowISO(), name, phone, str(b.note, 300), b.lang === 'ar' ? 'ar' : 'en', b.channel === 'ig' ? 'ig' : 'wa', JSON.stringify(items), total).lastInsertRowid;
      return { id, total, pieces: items.reduce((a, l) => a + l.qty, 0) };
    })();
    recent.push(t0); orderTries.set(ip, recent);
    if (orderTries.size > 5000) orderTries.clear();
    db.prepare('INSERT INTO shop_hits (day, kind, n) VALUES (?, ?, 1) ON CONFLICT (day, kind) DO UPDATE SET n = n + 1').run(localDay(), 'order');
    if (hooks.notify) {
      hooks.notify(Object.keys(USERS), { title: `🛍️ New catalog order ${orderCode(order.id)}`,
        body: `${name} · ${order.pieces} piece${order.pieces === 1 ? '' : 's'} · ${Number(order.total).toLocaleString('en-US')} ${getSettings().currency || 'SYP'} — tap to make the sale`,
        url: '/?view=orders', tag: `shop-order-${order.id}` }).catch(() => {});
    }
    res.json({ id: order.id, code: orderCode(order.id) });
  } catch (e) { next(e); }
});

// for the app: each line with what is in stock now
function shopOrderOut(o, cutoff) {
  const items = JSON.parse(o.items).map((it) => {
    const st = db.prepare(`SELECT st.qty, c.archived ca, s.archived sa, p.archived pa FROM stock st JOIN colors c ON c.id = st.color_id
      JOIN sizes s ON s.id = st.size_id JOIN products p ON p.id = c.product_id WHERE st.color_id = ? AND st.size_id = ?`).get(it.color_id, it.size_id);
    return { ...it, have: !st || st.ca || st.sa || st.pa ? 0 : st.qty, gone: !st || !!(st.ca || st.sa || st.pa) };
  });
  const sale = o.sale_id ? db.prepare('SELECT id, cancelled_at FROM sales WHERE id = ?').get(o.sale_id) : null;
  return { ...o, code: orderCode(o.id), items, holding: o.status === 'new' && o.created_at >= cutoff,
    sale: sale ? { id: sale.id, cancelled: !!sale.cancelled_at } : null };
}
function shopOrdersList() {
  const cutoff = holdCutoff();
  return {
    open: db.prepare("SELECT * FROM shop_orders WHERE status = 'new' ORDER BY id DESC").all().map((o) => shopOrderOut(o, cutoff)),
    closed: db.prepare("SELECT * FROM shop_orders WHERE status != 'new' ORDER BY COALESCE(handled_at, created_at) DESC LIMIT 30").all().map((o) => shopOrderOut(o, cutoff)),
    hold_hours: int(getSettings().catalog_hold_hours, 24),
  };
}
app.get('/api/shop-orders', auth, (req, res) => res.json(shopOrdersList()));
app.get('/api/shop-orders/:id', auth, (req, res) => {
  const o = db.prepare('SELECT * FROM shop_orders WHERE id = ?').get(int(req.params.id));
  if (!o) return res.status(404).json({ error: 'Order not found' });
  res.json({ order: shopOrderOut(o, holdCutoff()) });
});
// declined: false opens it again (Undo)
app.post('/api/shop-orders/:id/decline', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    const o = db.prepare('SELECT status FROM shop_orders WHERE id = ?').get(id);
    if (!o) throw new HttpError(404, 'Order not found');
    const decline = (req.body || {}).declined !== false;
    if (decline && o.status !== 'new') throw new HttpError(409, o.status === 'done' ? 'This order already has a sale' : 'Already declined');
    if (!decline && o.status !== 'declined') throw new HttpError(409, 'This order is not declined');
    db.prepare('UPDATE shop_orders SET status = ?, handled_at = ?, handled_by = ? WHERE id = ?')
      .run(decline ? 'declined' : 'new', decline ? nowISO() : null, decline ? req.user : null, id);
    res.json({ ...shopOrdersList(), state: buildState() });
  } catch (e) { next(e); }
});

// ---- "tell me when it's back" ----
// What the catalog offers for a size right now: real stock minus what waiting catalog orders hold.
function freeStock(keys) {
  const held = heldPieces();
  const out = {};
  for (const k of keys) {
    const [c, s] = k.split(':').map(Number);
    const r = db.prepare(`SELECT st.qty, c.archived ca, s.archived sa, p.archived pa FROM stock st JOIN colors c ON c.id = st.color_id
      JOIN sizes s ON s.id = st.size_id JOIN products p ON p.id = c.product_id WHERE st.color_id = ? AND st.size_id = ?`).get(c, s);
    out[k] = !r || r.ca || r.sa || r.pa ? 0 : r.qty - (held[k] || 0);
  }
  return out;
}
const waitingKeys = () => db.prepare("SELECT color_id, size_id, COUNT(*) n FROM back_requests WHERE status = 'waiting' GROUP BY color_id, size_id").all();
function backStats() {
  const rows = waitingKeys();
  const free = freeStock(rows.map((r) => `${r.color_id}:${r.size_id}`));
  return {
    back_waiting: Object.fromEntries(rows.map((r) => [`${r.color_id}:${r.size_id}`, r.n])),
    back_ready: rows.filter((r) => free[`${r.color_id}:${r.size_id}`] > 0).reduce((a, r) => a + r.n, 0),
  };
}
// The phones hear once when a size people wait for is back; if it sells out again, they hear again next time.
function backAlerts() {
  const rows = waitingKeys();
  if (!rows.length) return;
  const free = freeStock(rows.map((r) => `${r.color_id}:${r.size_id}`));
  const now = nowISO();
  const fresh = [];
  db.transaction(() => {
    for (const r of rows) {
      const k = `${r.color_id}:${r.size_id}`;
      if (free[k] <= 0) {
        db.prepare("UPDATE back_requests SET alerted_at = NULL WHERE status = 'waiting' AND color_id = ? AND size_id = ?").run(r.color_id, r.size_id);
        continue;
      }
      const n = db.prepare("UPDATE back_requests SET alerted_at = ? WHERE status = 'waiting' AND color_id = ? AND size_id = ? AND alerted_at IS NULL").run(now, r.color_id, r.size_id).changes;
      if (n) fresh.push({ ...r, n });
    }
  })();
  if (!fresh.length || !hooks.notify) return;
  const label = (r) => db.prepare('SELECT p.name || \' \' || c.name || \' \' || s.name l FROM colors c JOIN sizes s ON s.id = ? JOIN products p ON p.id = c.product_id WHERE c.id = ?').get(r.size_id, r.color_id)?.l || 'A size';
  const people = fresh.reduce((a, r) => a + r.n, 0);
  hooks.notify(Object.keys(USERS), {
    title: fresh.length === 1 ? `🔔 ${label(fresh[0])} is back — ${people} client${people === 1 ? '' : 's'} asked` : `🔔 ${fresh.length} sizes are back — ${people} clients asked`,
    body: (fresh.length === 1 ? '' : fresh.slice(0, 3).map(label).join(' · ') + ' — ') + 'tap to tell them on WhatsApp',
    url: '/?view=back', tag: 'back-in-stock',
  }).catch(() => {});
}
const backSoon = () => setImmediate(() => { try { backAlerts(); } catch (e) { console.warn('[yalla] back-in-stock check failed', e.message); } });

const backTries = new Map(); // ip → times of recent requests
app.post('/api/shop/notify', (req, res, next) => {
  try {
    if (getSettings().catalog_on === '0') throw new HttpError(404, 'The catalog is closed');
    const ip = req.ip || 'unknown', t0 = Date.now();
    const recent = (backTries.get(ip) || []).filter((x) => t0 - x < 3600 * 1000);
    if (recent.length >= 20) throw new HttpError(429, 'Too many requests — message us on WhatsApp');
    if (db.prepare("SELECT COUNT(*) n FROM back_requests WHERE status = 'waiting'").get().n >= 3000) throw new HttpError(429, 'Message us on WhatsApp instead');
    const b = req.body || {};
    const name = str(b.name, 60), phone = str(b.phone, 30), digits = phone.replace(/\D/g, '');
    if (!name) throw new HttpError(400, 'Your name is missing');
    if (digits.length < 7 || digits.length > 15) throw new HttpError(400, 'Check your phone number');
    const cid = int(b.color_id), sid = int(b.size_id);
    const v = db.prepare(`SELECT p.id product_id, p.catalog, p.archived pa, c.archived ca, s.archived sa, s.product_id s_pid
      FROM colors c JOIN sizes s ON s.id = ? JOIN products p ON p.id = c.product_id WHERE c.id = ?`).get(sid, cid);
    if (!v || v.s_pid !== v.product_id || v.pa || v.ca || v.sa || !v.catalog) throw new HttpError(409, 'This piece is not in the catalog any more');
    if (freeStock([`${cid}:${sid}`])[`${cid}:${sid}`] > 0) throw new HttpError(409, 'Good news — it’s in stock now. Add it to your bag!');
    // one request per number and size is enough
    const same = db.prepare("SELECT id, phone FROM back_requests WHERE status = 'waiting' AND color_id = ? AND size_id = ?").all(cid, sid)
      .find((r) => r.phone.replace(/\D/g, '').slice(-9) === digits.slice(-9));
    if (same) db.prepare('UPDATE back_requests SET name = ? WHERE id = ?').run(name, same.id);
    else {
      db.prepare('INSERT INTO back_requests (created_at, product_id, color_id, size_id, name, phone, lang) VALUES (?,?,?,?,?,?,?)')
        .run(nowISO(), v.product_id, cid, sid, name, phone, b.lang === 'ar' ? 'ar' : 'en');
      recent.push(t0); backTries.set(ip, recent);
      if (backTries.size > 5000) backTries.clear();
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// for the app: one group per size, sizes that are back first
function backList() {
  const rows = db.prepare(`SELECT r.*, p.name product, p.name_ar product_ar, c.name color, c.hex, s.name size, s.sort ssort
    FROM back_requests r JOIN products p ON p.id = r.product_id JOIN colors c ON c.id = r.color_id JOIN sizes s ON s.id = r.size_id
    WHERE r.status = 'waiting' ORDER BY r.created_at`).all();
  const free = freeStock([...new Set(rows.map((r) => `${r.color_id}:${r.size_id}`))]);
  const groups = new Map();
  for (const r of rows) {
    const k = `${r.color_id}:${r.size_id}`;
    if (!groups.has(k)) groups.set(k, { key: k, product_id: r.product_id, color_id: r.color_id, size_id: r.size_id, product: r.product, color: r.color, hex: r.hex, size: r.size, free: free[k], people: [] });
    groups.get(k).people.push({ id: r.id, name: r.name, phone: r.phone, lang: r.lang, created_at: r.created_at });
  }
  const list = [...groups.values()].sort((a, b) => (b.free > 0) - (a.free > 0) || b.people.length - a.people.length);
  const done = db.prepare(`SELECT r.id, r.name, r.phone, r.status, r.done_at, r.done_by, p.name product, c.name color, s.name size
    FROM back_requests r JOIN products p ON p.id = r.product_id JOIN colors c ON c.id = r.color_id JOIN sizes s ON s.id = r.size_id
    WHERE r.status != 'waiting' ORDER BY r.done_at DESC LIMIT 30`).all();
  return { groups: list, done, waiting: rows.length };
}
app.get('/api/back-requests', auth, (req, res) => res.json(backList()));
// status: told (we messaged them) · dropped (not needed) · waiting (Undo)
app.post('/api/back-requests/status', auth, (req, res, next) => {
  try {
    const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map((x) => int(x)).filter(Boolean);
    const status = ['told', 'dropped', 'waiting'].includes(req.body.status) ? req.body.status : null;
    if (!ids.length || !status) throw new HttpError(400, 'Nothing to change');
    const waiting = status === 'waiting';
    db.prepare(`UPDATE back_requests SET status = ?, done_at = ?, done_by = ? WHERE id IN (${ids.map(() => '?').join(',')})`)
      .run(status, waiting ? null : nowISO(), waiting ? null : req.user, ...ids);
    res.json({ ...backList(), state: buildState() });
  } catch (e) { next(e); }
});

app.get('/shop/img/:file', (req, res) => {
  if (!PHOTO_RE.test(req.params.file)) return res.status(404).end();
  const file = path.join(CATALOG_DIR, req.params.file);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(file);
});
app.get('/shop/logo', (req, res) => {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(getSettings().logo || '');
  if (!m) return res.redirect('/brand/logo-lockup.png');
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'no-cache');
  res.send(Buffer.from(m[2], 'base64'));
});
app.get('/shop', (req, res) => {
  const st = getSettings();
  const base = `${req.protocol}://${req.get('host')}`;
  if (st.catalog_on === '0') {
    return res.status(404).send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Yalla Wear</title><body style="background:#2E2D4C;color:#F2F5F1;font-family:system-ui;display:grid;place-items:center;min-height:90vh;text-align:center"><div><h2>The shop is closed for now</h2><p>المتجر مغلق حالياً</p></div>');
  }
  // a shared product link (/shop?p=12) previews that product
  const data = shopData();
  const prod = data.products.find((x) => x.id === int(req.query.p)) || null;
  const pic = (prod && prod.photos[0]) || data.products.map((x) => x.photos[0]).find(Boolean);
  const title = prod ? `${prod.name} · Yalla Wear` : 'Yalla Wear · Shop';
  const desc = prod ? `${Number(prod.price).toLocaleString('en-US')} ${data.shop.currency}${prod.sold_out ? ' · sold out' : ' · in stock'} — order on WhatsApp`
    : (st.catalog_note || 'See what is in stock and order on WhatsApp · شوف الموجود واطلب عالواتساب');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#2E2D4C">
<title>${escHtml(title)}</title>
<meta name="description" content="${escHtml(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Yalla Wear">
<meta property="og:title" content="${escHtml(title)}"><meta property="og:description" content="${escHtml(desc)}">
<meta property="og:image" content="${base}${pic ? pic.url : '/brand/logo-lockup.png'}">
<meta property="og:url" content="${base}/shop${prod ? '?p=' + prod.id : ''}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/brand/icon-512.png"><link rel="apple-touch-icon" href="/brand/icon-512.png">
<link rel="stylesheet" href="/shop.css">
</head><body>
<div id="shop"><div class="sh-load"><img src="/brand/logo-lockup.png" alt="Yalla Wear"></div></div>
<div id="sheet"></div><div id="toast"></div>
<script>window.SHOP_OPEN = ${prod ? prod.id : 'null'};</script>
<script src="/shop.js"></script>
</body></html>`);
});

// ---- catalog admin (photos, descriptions, show / hide) ----
function catalogAdmin() {
  const since = (d) => localDay(new Date(Date.now() - (d - 1) * 86400000));
  const sum = (kind, d) => db.prepare('SELECT COALESCE(SUM(n),0) n FROM shop_hits WHERE kind = ? AND day >= ?').get(kind, since(d)).n;
  return {
    photos: db.prepare('SELECT id, product_id, color_id, file, sort FROM product_photos ORDER BY product_id, sort, id').all().map((x) => ({ ...x, url: photoUrl(x.file) })),
    stats: { views7: sum('view', 7), orders7: sum('order', 7), asks7: sum('ask', 7), views30: sum('view', 30), orders30: sum('order', 30) },
  };
}
const photoOf = (id) => {
  const ph = db.prepare('SELECT * FROM product_photos WHERE id = ?').get(id);
  if (!ph) throw new HttpError(404, 'Photo not found');
  return ph;
};
const colorOk = (productId, colorId) => colorId == null || !!db.prepare('SELECT 1 FROM colors WHERE id = ? AND product_id = ?').get(colorId, productId);
app.get('/api/catalog', auth, (req, res) => res.json(catalogAdmin()));
app.put('/api/catalog/products/:id', auth, (req, res, next) => {
  try {
    const id = int(req.params.id);
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'Product not found');
    const b = req.body || {};
    db.prepare('UPDATE products SET catalog = ?, description = ?, description_ar = ? WHERE id = ?').run(
      b.catalog == null ? p.catalog : (b.catalog ? 1 : 0),
      b.description == null ? p.description : String(b.description).trim().slice(0, 500),
      b.description_ar == null ? p.description_ar : String(b.description_ar).trim().slice(0, 500), id);
    res.json({ state: buildState() });
  } catch (e) { next(e); }
});
app.post('/api/catalog/photos', auth, (req, res, next) => {
  try {
    const b = req.body || {};
    const productId = int(b.product_id);
    if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId)) throw new HttpError(404, 'Product not found');
    const colorId = b.color_id ? int(b.color_id) : null;
    if (!colorOk(productId, colorId)) throw new HttpError(400, 'Unknown color');
    if (db.prepare('SELECT COUNT(*) n FROM product_photos WHERE product_id = ?').get(productId).n >= 16) throw new HttpError(400, '16 photos per product at most');
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
    if (!m) throw new HttpError(400, 'JPG, PNG or WEBP only');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 6 * 1024 * 1024) throw new HttpError(400, 'That photo is too big');
    const magic = { jpeg: buf[0] === 0xff && buf[1] === 0xd8, png: buf.slice(0, 4).toString('hex') === '89504e47', webp: buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP' };
    if (!magic[m[1]]) throw new HttpError(400, 'That file is not a real image');
    fs.mkdirSync(CATALOG_DIR, { recursive: true });
    const file = `${crypto.randomBytes(12).toString('hex')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    fs.writeFileSync(path.join(CATALOG_DIR, file), buf);
    const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 n FROM product_photos WHERE product_id = ?').get(productId).n;
    db.prepare('INSERT INTO product_photos (product_id, color_id, file, sort, created_at, created_by) VALUES (?,?,?,?,?,?)').run(productId, colorId, file, sort, nowISO(), req.user);
    res.json(catalogAdmin());
  } catch (e) { next(e); }
});
app.post('/api/catalog/photos/:id/delete', auth, (req, res, next) => {
  try {
    const ph = photoOf(int(req.params.id));
    db.prepare('DELETE FROM product_photos WHERE id = ?').run(ph.id);
    fs.rm(path.join(CATALOG_DIR, ph.file), { force: true }, () => {});
    res.json(catalogAdmin());
  } catch (e) { next(e); }
});
// the first photo is the one on the product card
app.post('/api/catalog/photos/:id/main', auth, (req, res, next) => {
  try {
    const ph = photoOf(int(req.params.id));
    const min = db.prepare('SELECT COALESCE(MIN(sort),0) n FROM product_photos WHERE product_id = ?').get(ph.product_id).n;
    db.prepare('UPDATE product_photos SET sort = ? WHERE id = ?').run(min - 1, ph.id);
    res.json(catalogAdmin());
  } catch (e) { next(e); }
});
app.post('/api/catalog/photos/:id/color', auth, (req, res, next) => {
  try {
    const ph = photoOf(int(req.params.id));
    const colorId = req.body.color_id ? int(req.body.color_id) : null;
    if (!colorOk(ph.product_id, colorId)) throw new HttpError(400, 'Unknown color');
    db.prepare('UPDATE product_photos SET color_id = ? WHERE id = ?').run(colorId, ph.id);
    res.json(catalogAdmin());
  } catch (e) { next(e); }
});
app.get('/r/:token', (req, res) => {
  const sale = publicSale(req.params.token);
  res.setHeader('X-Robots-Tag', 'noindex');
  if (!sale) return res.status(404).send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#2E2D4C;color:#F2F5F1;font-family:system-ui;display:grid;place-items:center;min-height:90vh;text-align:center"><div><h2>Receipt not found</h2><p>إيصال غير موجود</p></div>');
  const st = getSettings();
  const base = `${req.protocol}://${req.get('host')}`;
  const jpg = path.join(RECEIPTS_DIR, `${req.params.token}.jpg`);
  const v = fs.existsSync(jpg) ? Math.round(fs.statSync(jpg).mtimeMs / 1000) : 0;
  const total = `${Number(sale.total).toLocaleString('en-US')} ${st.currency}`;
  const cancelled = !!sale.cancelled_at;
  const firstOf = (n) => String(n).trim().split(/\s+/)[0] || n;
  const forGift = sale.gift && sale.gift_to;
  const first = firstOf(forGift ? sale.gift_to : sale.customer_name);
  const giftBox = sale.gift ? `<div class="gift in d6"><div class="gl">🎁 A gift${forGift ? ` from <b dir="auto">${escHtml(firstOf(sale.customer_name))}</b>` : ''} · <span class="ar">هدية</span></div>${sale.gift_message ? `<p dir="auto">${escHtml(sale.gift_message)}</p>` : ''}</div>` : '';
  const contact = [st.shop_instagram && `<a href="https://instagram.com/${escHtml(cleanInstagram(st.shop_instagram))}">Instagram ${escHtml(st.shop_instagram)}</a>`,
    st.shop_phone && `<a href="https://wa.me/${escHtml(String(st.shop_phone).replace(/\D/g, ''))}">WhatsApp ${escHtml(st.shop_phone)}</a>`].filter(Boolean).join(' · ');
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#2E2D4C">
<meta name="robots" content="noindex,nofollow">
<title>Yalla Wear · Receipt ${sale.invoice_no}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="Yalla Wear">
<meta property="og:title" content="Yalla Wear · Receipt ${sale.invoice_no}">
<meta property="og:description" content="${escHtml(forGift ? 'A gift for ' + sale.gift_to : sale.customer_name)}${sale.gift_hide_prices ? '' : ' · Total ' + escHtml(total)}${cancelled ? ' · CANCELLED' : ''}">
<meta property="og:image" content="${base}/r/${req.params.token}/og.jpg?v=${v}"><meta property="og:image:type" content="image/jpeg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/brand/icon-512.png">
<style>
@font-face{font-family:Bebas;src:url(/fonts/bebas-neue-latin-400-normal.woff2) format('woff2')}
@font-face{font-family:Inter;src:url(/fonts/inter-latin-600-normal.woff2) format('woff2');font-weight:600}
@font-face{font-family:Inter;src:url(/fonts/inter-latin-400-normal.woff2) format('woff2');font-weight:400}
@font-face{font-family:Inter;src:url(/fonts/inter-latin-700-normal.woff2) format('woff2');font-weight:700}
@font-face{font-family:Cairo;src:url(/fonts/cairo-arabic-700-normal.woff2) format('woff2');font-weight:700}
@font-face{font-family:Cairo;src:url(/fonts/cairo-arabic-800-normal.woff2) format('woff2');font-weight:800}
*{box-sizing:border-box}html{scroll-behavior:smooth}
.hero{position:relative;min-height:100vh;min-height:100svh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px 22px calc(40px + env(safe-area-inset-bottom,0px));overflow:hidden}
.hero::before{content:'';position:absolute;inset:0;background:radial-gradient(circle at 88% 6%,rgba(192,219,198,.22),transparent 45%),radial-gradient(circle at 6% 94%,rgba(192,219,198,.12),transparent 40%);pointer-events:none}
.hero::after{content:'';position:absolute;inset:14px;border:2px dashed rgba(192,219,198,.28);border-radius:26px;pointer-events:none}
.hero .bg{position:absolute;width:min(560px,120vw);right:-28%;bottom:4%;opacity:.06;transform:rotate(-14deg);pointer-events:none}
.hero>*{position:relative}
.hero .logo{height:clamp(72px,18vw,104px)}
.hero .wa{font-family:Cairo,sans-serif;font-weight:800;font-size:clamp(22px,6.4vw,30px);color:#C0DBC6;direction:rtl;margin:34px 0 0;line-height:1.35}
.hero h1{font-family:Bebas,sans-serif;font-weight:400;font-size:clamp(52px,15vw,84px);line-height:.9;letter-spacing:1.5px;margin:8px 0 0}
.hero h1 em{font-style:normal;color:#C0DBC6}
.hero .rule{width:72px;height:4px;border-radius:4px;background:#C0DBC6;margin:28px auto 24px}
.hero .hi{font-size:clamp(19px,5vw,23px);color:#D3D6E4;margin:0}.hero .hi b{color:#F2F5F1}
.hero .hi-ar{font-family:Cairo,sans-serif;font-weight:700;font-size:18px;color:#ABAACB;direction:rtl;margin:2px 0 0}
.ready{display:inline-flex;align-items:center;gap:14px;margin-top:26px;background:#C0DBC6;color:#2E2D4C;border-radius:999px;padding:9px clamp(18px,6vw,30px) 9px 10px;font-family:Bebas,sans-serif;font-size:clamp(23px,7.4vw,27px);letter-spacing:1.5px;line-height:1;white-space:nowrap}
.ready .ck{width:38px;height:38px;border-radius:50%;background:#2E2D4C;display:grid;place-items:center;flex:none}
.ready .ck svg{width:19px;height:19px}
.ready .t{display:flex;flex-direction:column;align-items:flex-start;gap:1px}
.ready .ar{font-family:Cairo,sans-serif;font-weight:800;font-size:15px;letter-spacing:0;line-height:1.2}
.ready.off{background:rgba(255,92,108,.16);color:#FF7A87;border:1px solid rgba(255,92,108,.45);padding:10px 20px;white-space:normal;font-size:22px}
.cta{display:inline-flex;flex-direction:column;align-items:center;gap:6px;margin-top:40px;color:#ABAACB;text-decoration:none;font-size:14px;font-weight:600}
.cta .ar{font-weight:700}
.cta i{width:44px;height:44px;border-radius:50%;border:1.5px solid rgba(192,219,198,.5);display:grid;place-items:center;margin-top:6px;animation:bob 1.8s ease-in-out infinite}
.cta i svg{width:20px;height:20px}
@keyframes bob{50%{transform:translateY(6px)}}
@keyframes up{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
.in{opacity:0;animation:up .8s cubic-bezier(.2,.7,.2,1) forwards}
.d1{animation-delay:.1s}.d2{animation-delay:.3s}.d3{animation-delay:.45s}.d4{animation-delay:.65s}.d5{animation-delay:.85s}.d6{animation-delay:1.05s}.d7{animation-delay:1.3s}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.in{opacity:1;animation:none}.cta i{animation:none}}
.sec-h{font-family:Bebas,sans-serif;font-size:24px;letter-spacing:1.5px;color:#ABAACB;display:flex;justify-content:space-between;align-items:baseline;margin:0 0 12px}
.sec-h .ar{font-size:15px;letter-spacing:0}::selection{background:#C0DBC6;color:#2E2D4C}html{scrollbar-color:#C0DBC6 #262543;scrollbar-width:thin}html{background:#2E2D4C}body{margin:0;background:#2E2D4C;color:#F2F5F1;font-family:Inter,Cairo,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.w{max-width:560px;margin:0 auto;padding:22px 16px calc(28px + env(safe-area-inset-bottom,0px))}
.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}.top img{height:46px}
.inv{font-family:Bebas,sans-serif;font-size:26px;letter-spacing:1px;color:#ABAACB}
.card{border-radius:18px;overflow:hidden;border:1px solid rgba(255,255,255,.14);box-shadow:0 14px 40px rgba(0,0,0,.35)}
.card img{display:block;width:100%}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;padding:15px;border-radius:14px;font-weight:600;font-size:16px;text-decoration:none;margin-top:16px;background:#C0DBC6;color:#2E2D4C}
.ar{font-family:Cairo,sans-serif;font-weight:700}
.x{background:rgba(255,92,108,.15);color:#FF7A87;border:1px solid rgba(255,92,108,.4);padding:12px;border-radius:12px;text-align:center;font-weight:600;margin-bottom:14px}
.f{text-align:center;color:#ABAACB;font-size:13px;margin-top:22px;line-height:1.7}.f a{color:#C0DBC6;text-decoration:none}
.f img{height:15px;opacity:.9;display:block;margin:0 auto 8px}
.gift{margin-top:22px;max-width:440px;border:1.5px dashed rgba(192,219,198,.5);border-radius:18px;padding:14px 18px;background:rgba(192,219,198,.07)}
.gift .gl{font-weight:600;color:#C0DBC6;font-size:15px}.gift .gl b{color:#F2F5F1}.gift p{margin:8px 0 0;font-size:17px;line-height:1.5;color:#F2F5F1;white-space:pre-line}
</style></head><body>
<section class="hero">
<img class="bg" src="/brand/mark.png" alt="">
<img class="logo in d1" src="/brand/logo-lockup.png" alt="Yalla Wear">
<p class="wa in d2">أهلاً بك في عائلة يلا وير</p>
<h1 class="in d3">Welcome to the<br><em>Yalla Wear</em> family</h1>
<div class="rule in d4"></div>
<p class="hi in d5">Hello <b dir="auto">${escHtml(first)}</b>,</p>
<p class="hi-ar in d5">مرحبا <b dir="auto">${escHtml(first)}</b></p>
${giftBox}
${cancelled
    ? '<div class="ready off in d6">This order was cancelled · <span class="ar">تم إلغاء الطلب</span></div>'
    : '<div class="ready in d6"><span class="ck"><svg viewBox="0 0 24 24" fill="none" stroke="#C0DBC6" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span class="t"><span>Your order is ready</span><span class="ar">طلبك جاهز</span></span></div>'}
<a class="cta in d7" href="#receipt">View your receipt<span class="ar">شوف الإيصال</span><i><svg viewBox="0 0 24 24" fill="none" stroke="#C0DBC6" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg></i></a>
</section>
<div class="w" id="receipt">
<div class="sec-h"><span>Receipt ${sale.invoice_no}</span><span class="ar">إيصال البيع</span></div>
${cancelled ? '<div class="x">This sale was cancelled · <span class="ar">تم إلغاء هذه الفاتورة</span></div>' : ''}
<div class="card"><img src="/r/${req.params.token}/receipt.jpg?v=${v}" alt="Receipt ${sale.invoice_no}"></div>
<a class="btn" href="/r/${req.params.token}/receipt.pdf?v=${v}" download="YallaWear-${sale.invoice_no}.pdf">Download PDF · <span class="ar">تحميل الإيصال</span></a>
<div class="f"><img src="/brand/tagline.png" alt="Style That Moves You!">${contact}</div>
</div></body></html>`);
});

// ---- wholesale portal (wholesale.js) + to-do lists and phone notifications (tasks.js) ----
require('./wholesale')({
  app, db, auth, HttpError, int, str, nowISO, liveLine, printPriceFor, cleanPrint, cleanInstagram, getSettings, RECEIPTS_DIR, loginGuard, buildState, fire, hooks,
  syncPaid, applyPaidChoice, paymentsOf, PAID_SQL,
});
// one time, now that the wholesale tables exist: orders already marked paid become one payment each
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'payments_seeded_ws'").get()) {
  db.transaction(() => {
    const team = Object.keys(USERS);
    for (const o of db.prepare('SELECT id, total, created_at, created_by FROM ws_orders WHERE paid = 1 AND total > 0').all()) {
      const who = team.includes(String(o.created_by).toLowerCase()) ? String(o.created_by).toLowerCase() : 'shop';
      db.prepare(`INSERT INTO payments (kind, ref_id, amount, received_by, paid_on, note, created_at, created_by)
        VALUES ('ws_order', ?, ?, ?, ?, 'Paid before part payments', ?, ?)`).run(o.id, o.total, who, o.created_at.slice(0, 10), o.created_at, o.created_by);
    }
    insertSetting.run('payments_seeded_ws', '1');
  })();
}
require('./tasks')({ app, db, auth, HttpError, int, str, nowISO, getSettings, users: Object.keys(USERS), hooks });

// Once an hour (10:00–21:00 shop time) the phones get a nudge: payments waiting too long, and sizes to order now.
// Each payment / size is announced once; a size can be announced again after it was restocked.
function dailyNudges() {
  if (!hooks.notify) return;
  const hour = new Date().getHours();
  if (hour < 10 || hour >= 21) return;
  backAlerts(); // sizes clients wait for (normally caught right after the stock change)
  const team = Object.keys(USERS);
  const fmtN = (n) => Number(n).toLocaleString('en-US');
  const owed = owedList();
  if (owed.remind_days > 0) {
    const seen = new Set(db.prepare('SELECT kind, ref_id FROM owed_alerts').all().map((r) => `${r.kind}:${r.ref_id}`));
    const late = [];
    for (const g of owed.groups) for (const it of g.items) if (it.days >= owed.remind_days && !seen.has(`${it.kind}:${it.id}`)) late.push({ g, it });
    if (late.length) {
      const now = nowISO();
      const ins = db.prepare('INSERT OR IGNORE INTO owed_alerts (kind, ref_id, notified_at) VALUES (?,?,?)');
      db.transaction(() => { for (const x of late) ins.run(x.it.kind, x.it.id, now); })();
      const names = [...new Map(late.map((x) => [x.g.key, x.g])).values()];
      hooks.notify(team, { title: `💰 ${late.length === 1 ? '1 payment has' : late.length + ' payments have'} waited ${owed.remind_days}+ days`,
        body: names.slice(0, 3).map((g) => `${g.name} owes ${fmtN(g.owed)}`).join(' · ') + (names.length > 3 ? ` · +${names.length - 3} more` : '') + ' — tap to remind them',
        url: '/?view=owed', tag: 'owed' }).catch(() => {});
    }
  }
  winbackAlerts(team, fmtN);
  const nowItems = restockPlan().items.filter((i) => i.urgency === 'now');
  const keyOf = (i) => `${i.color_id}:${i.size_id}`;
  const nowKeys = new Set(nowItems.map(keyOf));
  const alerted = db.prepare('SELECT color_id, size_id FROM restock_alerts').all();
  db.transaction(() => {
    for (const a of alerted) if (!nowKeys.has(`${a.color_id}:${a.size_id}`)) db.prepare('DELETE FROM restock_alerts WHERE color_id = ? AND size_id = ?').run(a.color_id, a.size_id);
  })();
  const was = new Set(alerted.map((a) => `${a.color_id}:${a.size_id}`));
  const fresh = nowItems.filter((i) => !was.has(keyOf(i)));
  if (fresh.length) {
    const now = nowISO();
    const ins = db.prepare('INSERT OR IGNORE INTO restock_alerts (color_id, size_id, notified_at) VALUES (?,?,?)');
    db.transaction(() => { for (const i of fresh) ins.run(i.color_id, i.size_id, now); })();
    hooks.notify(team, { title: `📦 Time to order ${fresh.length === 1 ? '1 size' : fresh.length + ' sizes'}`,
      body: fresh.slice(0, 3).map((i) => `${i.product} ${i.color} ${i.size}: ${i.qty <= 0 ? 'sold out' : `~${i.days_left} days left`}`).join(' · ') + (fresh.length > 3 ? ` · +${fresh.length - 3} more` : ''),
      url: '/?view=restock', tag: 'restock' }).catch(() => {});
  }
}
// A client who just went quiet is announced once; after they order again they can be announced again later.
function winbackAlerts(team, fmtN) {
  const W = winbackList();
  if (W.days <= 0) return;
  const quiet = new Set([...W.todo, ...W.messaged].map((c) => c.id));
  const seen = new Set();
  db.transaction(() => {
    for (const a of db.prepare('SELECT client_id FROM winback_alerts').all()) {
      if (quiet.has(a.client_id)) seen.add(a.client_id); else db.prepare('DELETE FROM winback_alerts WHERE client_id = ?').run(a.client_id);
    }
  })();
  const fresh = W.todo.filter((c) => !seen.has(c.id));
  if (!fresh.length) return;
  const now = nowISO();
  const ins = db.prepare('INSERT OR IGNORE INTO winback_alerts (client_id, notified_at) VALUES (?,?)');
  db.transaction(() => { for (const c of fresh) ins.run(c.id, now); })();
  hooks.notify(team, { title: `👋 ${fresh.length === 1 ? '1 client has' : fresh.length + ' clients have'} gone quiet`,
    body: fresh.slice(0, 3).map((c) => `${c.name} (spent ${fmtN(c.spent)})`).join(' · ') + (fresh.length > 3 ? ` · +${fresh.length - 3} more` : '')
      + ` — no order in ${W.days}+ days. Tap to send a message`,
    url: '/?view=winback', tag: 'winback' }).catch(() => {});
}
const runNudges = () => { try { dailyNudges(); } catch (e) { console.warn('[yalla] nudges failed', e.message); } };
setTimeout(runNudges, 60 * 1000).unref();
setInterval(runNudges, 60 * 60 * 1000).unref();

app.get('/healthz', (req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, file) => res.setHeader('Cache-Control', /\.(woff2|png)$/.test(file) ? 'public, max-age=604800' : 'no-cache'),
}));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((err, req, res, _next) => {
  let status = err.status || 500;
  let msg = err.message;
  if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') { status = 409; msg = 'That name is already used'; }
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server' : msg });
});

app.listen(PORT, () => console.log(`[yalla] Yalla Stock running on http://localhost:${PORT}`));
