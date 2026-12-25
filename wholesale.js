'use strict';
// Wholesale: shops you give a login to can order from the website and follow their orders.
// You create every wholesaler account (nobody can sign up). They see products that have a wholesale price,
// how many are in stock, and can order more than you have (the rest is made to order).
// Each order goes Pending → Accepted → In production → Ready → Delivered (or Rejected / Cancelled).
// Pieces that are in stock are taken from stock when you accept, and go back if the order is rejected or cancelled.
// Invoices are drawn in the admin app (same look as receipts) and stored here for the wholesaler to download.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

module.exports = function wholesale(ctx) {
  const { app, db, auth, HttpError, int, str, nowISO, liveLine, printPriceFor, cleanPrint, cleanInstagram, getSettings, RECEIPTS_DIR, loginGuard, fire, hooks } = ctx;
  // payments live in server.js: an order can be paid in parts, and "not paid" counts only what is left
  const { syncPaid, applyPaidChoice, paymentsOf, PAID_SQL } = ctx;

  db.exec(`
  CREATE TABLE IF NOT EXISTS wholesalers (
    id INTEGER PRIMARY KEY, business_name TEXT NOT NULL, contact_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '', instagram TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL, pass_hash TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, created_by TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ws_username ON wholesalers(lower(username));
  CREATE TABLE IF NOT EXISTS ws_sessions (token TEXT PRIMARY KEY, wholesaler_id INTEGER NOT NULL REFERENCES wholesalers(id), expires_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS ws_orders (
    id INTEGER PRIMARY KEY, wholesaler_id INTEGER NOT NULL REFERENCES wholesalers(id),
    created_at TEXT NOT NULL, created_by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','production','ready','delivered','rejected','cancelled')),
    customer_note TEXT NOT NULL DEFAULT '', admin_note TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL DEFAULT '',
    subtotal INTEGER NOT NULL DEFAULT 0, discount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
    paid INTEGER NOT NULL DEFAULT 0, stock_taken INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL, invoice_token TEXT UNIQUE, invoice_for TEXT);
  CREATE TABLE IF NOT EXISTS ws_order_files (
    id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES ws_orders(id), token TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL, by_name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ws_order_events (
    id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES ws_orders(id), created_at TEXT NOT NULL,
    by_name TEXT NOT NULL, kind TEXT NOT NULL, status TEXT, note TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS idx_wso_ws ON ws_orders(wholesaler_id);
  CREATE INDEX IF NOT EXISTS idx_wse_order ON ws_order_events(order_id);
  `);
  // lines keep a snapshot of names; from_stock = pieces taken from stock (the rest is made to order).
  // own = 1: the wholesaler's own piece (they bring it, we only print) — no product, no stock, the price is the print.
  const ITEMS_SQL = (name) => `CREATE TABLE ${name} (
    id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES ws_orders(id),
    product_id INTEGER REFERENCES products(id), color_id INTEGER REFERENCES colors(id), size_id INTEGER REFERENCES sizes(id),
    product_name TEXT NOT NULL, product_name_ar TEXT NOT NULL DEFAULT '', color_name TEXT NOT NULL, color_name_ar TEXT NOT NULL DEFAULT '',
    color_hex TEXT NOT NULL, size_name TEXT NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0), unit_price INTEGER NOT NULL, print_type TEXT NOT NULL DEFAULT 'none',
    print_price INTEGER NOT NULL DEFAULT 0, line_total INTEGER NOT NULL, from_stock INTEGER NOT NULL DEFAULT 0,
    own INTEGER NOT NULL DEFAULT 0)`;
  const itemCols = db.prepare('PRAGMA table_info(ws_order_items)').all();
  if (!itemCols.length) db.exec(ITEMS_SQL('ws_order_items'));
  else if (!itemCols.some((c) => c.name === 'own')) {
    // older table: product/color/size had to be set — rebuild it so own pieces fit
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(ITEMS_SQL('ws_order_items_new'));
        db.exec(`INSERT INTO ws_order_items_new (id,order_id,product_id,color_id,size_id,product_name,product_name_ar,color_name,color_name_ar,color_hex,size_name,qty,unit_price,print_type,print_price,line_total,from_stock)
          SELECT id,order_id,product_id,color_id,size_id,product_name,product_name_ar,color_name,color_name_ar,color_hex,size_name,qty,unit_price,print_type,print_price,line_total,from_stock FROM ws_order_items`);
        db.exec('DROP TABLE ws_order_items');
        db.exec('ALTER TABLE ws_order_items_new RENAME TO ws_order_items');
      })();
    } finally { db.pragma('foreign_keys = ON'); }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_wsi_order ON ws_order_items(order_id); CREATE INDEX IF NOT EXISTS idx_wsf_order ON ws_order_files(order_id);');
  if (!db.prepare('PRAGMA table_info(ws_orders)').all().some((c) => c.name === 'own_received')) db.exec('ALTER TABLE ws_orders ADD COLUMN own_received INTEGER NOT NULL DEFAULT 0');
  const FILES_DIR = path.join(path.dirname(RECEIPTS_DIR), 'ws-files');
  fs.mkdirSync(FILES_DIR, { recursive: true });
  // designs: every printed line belongs to a design (a name + a front image, and a back image for front + back).
  // Lines that share a design share its design_key. The images are uploaded first (order_id empty), then joined to the order when it is sent.
  {
    const cols = db.prepare('PRAGMA table_info(ws_order_items)').all().map((c) => c.name);
    if (!cols.includes('design_key')) db.exec("ALTER TABLE ws_order_items ADD COLUMN design_key TEXT NOT NULL DEFAULT ''");
    if (!cols.includes('design_name')) db.exec("ALTER TABLE ws_order_items ADD COLUMN design_name TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS ws_design_files (
    id INTEGER PRIMARY KEY, wholesaler_id INTEGER NOT NULL REFERENCES wholesalers(id), order_id INTEGER REFERENCES ws_orders(id),
    design_key TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('front','back')), token TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL, by_name TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_wsdf_key ON ws_design_files(wholesaler_id, design_key);
  CREATE INDEX IF NOT EXISTS idx_wsdf_order ON ws_design_files(order_id);`);
  if (!db.prepare('PRAGMA table_info(movements)').all().some((c) => c.name === 'ws_order_id')) db.exec('ALTER TABLE movements ADD COLUMN ws_order_id INTEGER');
  const addSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  addSetting.run('ws_welcome', 'Welcome to Yalla Wear wholesale. Pick colors and sizes, send your order, and follow it here.');
  addSetting.run('ws_show_stock', '1');
  addSetting.run('ws_own_front', '30000');
  addSetting.run('ws_own_front_back', '50000');
  const ownPrice = (type) => { const st = getSettings(); return Math.max(0, int(type === 'front_back' ? st.ws_own_front_back : st.ws_own_front)); };
  const OWN_PRINT = (type) => (['front', 'front_back'].includes(type) ? type : 'front');

  const STATUSES = ['pending', 'accepted', 'production', 'ready', 'delivered', 'rejected', 'cancelled'];
  const ACTIVE = ['accepted', 'production', 'ready', 'delivered'];
  const STATUS_LABEL = { pending: 'Pending', accepted: 'Accepted', production: 'In production', ready: 'Ready', delivered: 'Delivered', rejected: 'Rejected', cancelled: 'Cancelled' };
  const orderNo = (id) => 'WS-' + String(id).padStart(4, '0');

  // ---------- passwords ----------
  const hashPass = (pw) => { const salt = crypto.randomBytes(16).toString('hex'); return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`; };
  const checkPass = (pw, stored) => {
    const [salt, hash] = String(stored || '').split(':');
    if (!salt || !hash) return false;
    const want = Buffer.from(hash, 'hex'), got = crypto.scryptSync(String(pw), salt, 32);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  };
  const checkNewPass = (pw) => { if (String(pw).length < 6) throw new HttpError(400, 'Password must be at least 6 characters'); return String(pw); };

  // ---------- reading ----------
  const publicWholesaler = (w) => w && ({
    id: w.id, business_name: w.business_name, contact_name: w.contact_name, phone: w.phone, instagram: w.instagram,
    city: w.city, username: w.username, created_at: w.created_at, last_login_at: w.last_login_at,
  });
  const WS_STATS = `SELECT w.*, COUNT(o.id) orders,
      COALESCE(SUM(CASE WHEN o.status IN ('accepted','production','ready','delivered') THEN o.total ELSE 0 END), 0) spent,
      COALESCE(SUM(CASE WHEN o.status IN ('accepted','production','ready','delivered') AND o.paid = 0 THEN o.total - ${PAID_SQL('ws_order', 'o.id')} ELSE 0 END), 0) unpaid_amount,
      COALESCE(SUM(CASE WHEN o.status = 'pending' THEN 1 ELSE 0 END), 0) pending,
      MAX(o.created_at) last_order_at
    FROM wholesalers w LEFT JOIN ws_orders o ON o.wholesaler_id = w.id`;
  const adminWholesaler = (w) => { if (!w) return w; const { pass_hash, ...rest } = w; return rest; };

  function orderFull(id, forWholesaler = false) {
    const o = db.prepare(`SELECT o.*, w.business_name, w.contact_name, w.phone, w.instagram, w.city
      FROM ws_orders o JOIN wholesalers w ON w.id = o.wholesaler_id WHERE o.id = ?`).get(id);
    if (!o) return null;
    o.order_no = orderNo(o.id);
    o.items = db.prepare(`SELECT id, product_id, color_id, size_id, qty, unit_price, print_type, print_price, line_total, from_stock, own, design_key, design_name,
        product_name product, product_name_ar product_ar, color_name color, color_name_ar color_ar, color_hex hex, size_name size
      FROM ws_order_items WHERE order_id = ? ORDER BY id`).all(id);
    o.events = db.prepare('SELECT created_at, by_name, kind, status, note FROM ws_order_events WHERE order_id = ? ORDER BY id').all(id);
    o.files = db.prepare('SELECT id, name, mime, size, created_at, by_name FROM ws_order_files WHERE order_id = ? ORDER BY id').all(id);
    o.own_pcs = o.items.filter((i) => i.own).reduce((t, i) => t + i.qty, 0);
    o.designs = designsOf(id, o.items);
    o.designs_missing = o.designs.filter((d) => !d.complete).length;
    o.has_invoice = !!(o.invoice_token && fs.existsSync(path.join(RECEIPTS_DIR, `ws-${o.invoice_token}.pdf`)));
    o.invoice_stale = o.has_invoice && o.invoice_for !== o.updated_at;
    delete o.invoice_token;
    o.payments = paymentsOf('ws_order', id);
    o.paid_amount = o.payments.reduce((t, x) => t + x.amount, 0);
    o.balance = o.total - o.paid_amount;
    if (forWholesaler) {
      delete o.admin_note; delete o.created_by; delete o.stock_taken; delete o.invoice_for;
      // the wholesaler sees how much they paid and what is left, not who took the money
      o.payments = o.payments.map((x) => ({ amount: x.amount, paid_on: x.paid_on }));
      o.events = o.events.filter((e) => e.kind !== 'internal');
    }
    return o;
  }
  // the designs of an order, from its printed lines + the images joined to it
  function designsOf(orderId, items) {
    const files = db.prepare('SELECT id, design_key, side, name, mime, size, created_at, by_name FROM ws_design_files WHERE order_id = ? ORDER BY id').all(orderId);
    const groups = new Map();
    for (const it of items) {
      if (it.print_type === 'none') continue;
      const k = it.design_key || '';
      const g = groups.get(k) || { key: k, name: '', print_type: 'front', pcs: 0, item_ids: [], lines: [] };
      if (it.print_type === 'front_back') g.print_type = 'front_back';
      if (!g.name && it.design_name) g.name = it.design_name;
      g.pcs += it.qty;
      g.item_ids.push(it.id);
      g.lines.push(`${it.qty}× ${it.product} ${it.color} ${it.size}${it.own ? ' (theirs)' : ''}`);
      groups.set(k, g);
    }
    return [...groups.values()].map((g) => {
      const last = (side) => (g.key ? files.filter((f) => f.design_key === g.key && f.side === side).pop() || null : null);
      g.front = last('front');
      g.back = g.print_type === 'front_back' ? last('back') : null;
      g.complete = !!(g.key && g.name && g.front && (g.print_type !== 'front_back' || g.back));
      return g;
    });
  }
  const KEY_RE = /^[a-z0-9]{6,32}$/;
  const event = (orderId, by, kind, status = null, note = '') =>
    db.prepare('INSERT INTO ws_order_events (order_id, created_at, by_name, kind, status, note) VALUES (?,?,?,?,?,?)').run(orderId, nowISO(), by, kind, status, str(note, 300));

  // ---------- order lines ----------
  // asAdmin: prices can be set per line, and saved lines (with id) keep their names. Wholesalers always get the wholesale price.
  function buildLines(rawItems, { asAdmin = false, oldItems = [] } = {}) {
    if (!Array.isArray(rawItems) || !rawItems.length) throw new HttpError(400, 'Add at least one item');
    const lines = rawItems.map((it) => {
      const qty = int(it.qty);
      if (qty <= 0) throw new HttpError(400, 'Quantity must be at least 1');
      if (qty > 100000) throw new HttpError(400, 'That quantity is too big');
      const old = asAdmin && it.id ? oldItems.find((o) => o.id === int(it.id)) : null;
      if (it.own || (old && old.own)) {
        // their own piece: we only print on it, so the price each is the print
        const printType = OWN_PRINT(it.print_type != null ? it.print_type : old && old.print_type);
        const samePrint = old && printType === old.print_type;
        let unit = samePrint ? old.unit_price : ownPrice(printType);
        if (asAdmin && it.unit_price != null && it.unit_price !== '' && (samePrint || !old || int(it.unit_price) !== old.unit_price)) unit = int(it.unit_price);
        if (unit < 0) throw new HttpError(400, 'Price cannot be negative');
        const hex = /^#[0-9a-f]{6}$/i.test(String(it.hex || '')) ? String(it.hex) : old ? old.color_hex : '#8A8A99';
        return { id: old ? old.id : undefined, own: 1, product_id: null, color_id: null, size_id: null,
          product: str(it.garment, 40) || (old ? old.product_name : 'Hoodie'), product_ar: '', color: str(it.color, 30) || (old ? old.color_name : '—'), color_ar: '',
          hex, size: str(it.size, 12) || (old ? old.size_name : 'Mixed'), qty, unit, printType, printPrice: 0 };
      }
      if (old) {
        const p = db.prepare('SELECT printable, print_front, print_front_back FROM products WHERE id = ?').get(old.product_id) || { printable: 0 };
        const printType = it.print_type == null || it.print_type === old.print_type ? old.print_type : cleanPrint(p.printable, it.print_type);
        const unit = it.unit_price == null || it.unit_price === '' ? old.unit_price : int(it.unit_price);
        if (unit < 0) throw new HttpError(400, 'Price cannot be negative');
        return { id: old.id, product_id: old.product_id, color_id: old.color_id, size_id: old.size_id,
          product: old.product_name, product_ar: old.product_name_ar, color: old.color_name, color_ar: old.color_name_ar, hex: old.color_hex, size: old.size_name,
          qty, unit, printType, printPrice: printType === old.print_type ? old.print_price : printPriceFor(p, printType) };
      }
      const v = liveLine(it.color_id, it.size_id);
      if (!asAdmin && !(v.wholesale_price > 0)) throw new HttpError(400, `${v.product} is not sold wholesale`);
      const printType = cleanPrint(v.printable, it.print_type);
      const base = v.wholesale_price > 0 ? v.wholesale_price : v.price;
      const unit = asAdmin && it.unit_price != null && it.unit_price !== '' ? int(it.unit_price) : base;
      if (unit < 0) throw new HttpError(400, 'Price cannot be negative');
      return { ...v, qty, unit, printType, printPrice: printPriceFor(v, printType) };
    });
    // the design of each printed line (saved lines keep theirs unless a new one is sent)
    lines.forEach((l, i) => {
      const it = rawItems[i] || {};
      const old = l.id ? oldItems.find((o) => o.id === l.id) : null;
      if (l.printType === 'none') { l.designKey = ''; l.designName = ''; return; }
      const key = it.design_key != null ? String(it.design_key) : old ? old.design_key : '';
      if (key && !KEY_RE.test(key)) throw new HttpError(400, 'Bad design — refresh the page and try again');
      l.designKey = key;
      l.designName = it.design_name != null ? str(it.design_name, 60) : old ? old.design_name : '';
    });
    if (!asAdmin) {
      // the least pieces per product in one order
      const per = {};
      for (const l of lines.filter((x) => !x.own)) {
        per[l.product_id] = per[l.product_id] || { n: 0, min: l.wholesale_min, name: l.product };
        per[l.product_id].n += l.qty;
      }
      for (const p of Object.values(per)) if (p.min > 1 && p.n < p.min) throw new HttpError(400, `${p.name}: the least for wholesale is ${p.min} pieces (you have ${p.n})`);
    }
    return lines;
  }
  const insertLine = (orderId, l) => db.prepare(`INSERT INTO ws_order_items (order_id,product_id,color_id,size_id,product_name,product_name_ar,color_name,color_name_ar,color_hex,size_name,
      qty,unit_price,print_type,print_price,line_total,own,design_key,design_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(orderId, l.product_id, l.color_id, l.size_id, l.product, l.product_ar || '', l.color, l.color_ar || '', l.hex, l.size,
      l.qty, l.unit, l.printType, l.printPrice, (l.unit + l.printPrice) * l.qty, l.own ? 1 : 0, l.designKey || '', l.designName || '');
  function writeLines(orderId, lines, discountRaw) {
    const old = db.prepare('SELECT id FROM ws_order_items WHERE order_id = ?').all(orderId).map((r) => r.id);
    const keep = new Set(lines.filter((l) => l.id).map((l) => l.id));
    for (const id of old) if (!keep.has(id)) db.prepare('DELETE FROM ws_order_items WHERE id = ?').run(id);
    for (const l of lines) {
      if (l.id) db.prepare('UPDATE ws_order_items SET qty=?, unit_price=?, print_type=?, print_price=?, line_total=?, product_name=?, color_name=?, color_hex=?, size_name=?, design_key=?, design_name=? WHERE id=?')
        .run(l.qty, l.unit, l.printType, l.printPrice, (l.unit + l.printPrice) * l.qty, l.product, l.color, l.hex, l.size, l.designKey || '', l.designName || '', l.id);
      else insertLine(orderId, l);
    }
    const subtotal = lines.reduce((a, l) => a + (l.unit + l.printPrice) * l.qty, 0);
    const discount = Math.max(0, Math.min(int(discountRaw), subtotal));
    db.prepare('UPDATE ws_orders SET subtotal=?, discount=?, total=? WHERE id=?').run(subtotal, discount, subtotal - discount, orderId);
    const own = lines.filter((l) => l.own).reduce((t, l) => t + l.qty, 0);
    db.prepare('UPDATE ws_orders SET own_received = MIN(own_received, ?) WHERE id = ?').run(own, orderId);
    syncPaid('ws_order', orderId); // a new total can make it paid or not paid
  }

  // ---------- stock ----------
  // takes what is in stock for each line (the rest is made to order)
  function takeStock(orderId, user) {
    const now = nowISO();
    const left = {};
    for (const it of db.prepare('SELECT * FROM ws_order_items WHERE order_id = ? AND own = 0 ORDER BY id').all(orderId)) {
      const key = `${it.color_id}:${it.size_id}`;
      if (!(key in left)) left[key] = (db.prepare('SELECT qty FROM stock WHERE color_id = ? AND size_id = ?').get(it.color_id, it.size_id) || { qty: 0 }).qty;
      const take = Math.min(left[key], it.qty);
      left[key] -= take;
      db.prepare('UPDATE ws_order_items SET from_stock = ? WHERE id = ?').run(take, it.id);
      if (!take) continue;
      db.prepare('UPDATE stock SET qty = qty - ? WHERE color_id = ? AND size_id = ?').run(take, it.color_id, it.size_id);
      db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,note,ws_order_id) VALUES (?,?,?,?,?,'adjust',?,?)`)
        .run(now, user, it.color_id, it.size_id, -take, `Wholesale ${orderNo(orderId)}`, orderId);
    }
    db.prepare('UPDATE ws_orders SET stock_taken = 1 WHERE id = ?').run(orderId);
  }
  function releaseStock(orderId, user, why) {
    const now = nowISO();
    for (const it of db.prepare('SELECT * FROM ws_order_items WHERE order_id = ? AND from_stock > 0').all(orderId)) {
      db.prepare('UPDATE stock SET qty = qty + ? WHERE color_id = ? AND size_id = ?').run(it.from_stock, it.color_id, it.size_id);
      db.prepare(`INSERT INTO movements (created_at,created_by,color_id,size_id,delta,reason,note,ws_order_id) VALUES (?,?,?,?,?,'adjust',?,?)`)
        .run(now, user, it.color_id, it.size_id, it.from_stock, `Wholesale ${orderNo(orderId)} — ${why}`, orderId);
    }
    db.prepare('UPDATE ws_order_items SET from_stock = 0 WHERE order_id = ?').run(orderId);
    db.prepare('UPDATE ws_orders SET stock_taken = 0 WHERE id = ?').run(orderId);
  }

  // ---------- admin: wholesalers ----------
  function wholesalerFields(b, { creating }) {
    const f = {
      business_name: str(b.business_name, 80), contact_name: str(b.contact_name, 60), phone: str(b.phone, 30),
      instagram: cleanInstagram(b.instagram), city: str(b.city, 60), note: str(b.note, 300),
      username: str(b.username, 40).toLowerCase(),
    };
    if (!f.business_name) throw new HttpError(400, 'Shop name is required');
    if (!/^[a-z0-9._-]{3,40}$/.test(f.username)) throw new HttpError(400, 'Username: 3+ letters or numbers, no spaces');
    if (creating || b.password) f.pass_hash = hashPass(checkNewPass(b.password));
    return f;
  }
  const wholesalerById = (id) => adminWholesaler(db.prepare(`${WS_STATS} WHERE w.id = ? GROUP BY w.id`).get(id));

  app.get('/api/wholesalers', auth, (req, res) => {
    res.json({ wholesalers: db.prepare(`${WS_STATS} WHERE w.archived = 0 GROUP BY w.id ORDER BY COALESCE(MAX(o.created_at), w.created_at) DESC`).all().map(adminWholesaler) });
  });
  app.get('/api/wholesalers/:id', auth, (req, res) => {
    const w = wholesalerById(int(req.params.id));
    if (!w) return res.status(404).json({ error: 'Wholesaler not found' });
    const ids = db.prepare('SELECT id FROM ws_orders WHERE wholesaler_id = ? ORDER BY id DESC LIMIT 200').all(w.id);
    res.json({ wholesaler: w, orders: ids.map((r) => orderFull(r.id)) });
  });
  app.post('/api/wholesalers', auth, (req, res, next) => {
    try {
      const f = wholesalerFields(req.body || {}, { creating: true });
      if (db.prepare('SELECT 1 FROM wholesalers WHERE lower(username) = ?').get(f.username)) throw new HttpError(409, `The username ${f.username} is taken`);
      const now = nowISO();
      const id = db.prepare(`INSERT INTO wholesalers (business_name, contact_name, phone, instagram, city, note, username, pass_hash, created_at, created_by, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(f.business_name, f.contact_name, f.phone, f.instagram, f.city, f.note, f.username, f.pass_hash, now, req.user, now).lastInsertRowid;
      res.json({ wholesaler: wholesalerById(id) });
    } catch (e) { next(e); }
  });
  app.put('/api/wholesalers/:id', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      if (!db.prepare('SELECT 1 FROM wholesalers WHERE id = ?').get(id)) throw new HttpError(404, 'Wholesaler not found');
      const f = wholesalerFields(req.body || {}, { creating: false });
      const clash = db.prepare('SELECT id FROM wholesalers WHERE lower(username) = ?').get(f.username);
      if (clash && clash.id !== id) throw new HttpError(409, `The username ${f.username} is taken`);
      db.prepare(`UPDATE wholesalers SET business_name=?, contact_name=?, phone=?, instagram=?, city=?, note=?, username=?, updated_at=? WHERE id=?`)
        .run(f.business_name, f.contact_name, f.phone, f.instagram, f.city, f.note, f.username, nowISO(), id);
      if (f.pass_hash) {
        db.prepare('UPDATE wholesalers SET pass_hash = ? WHERE id = ?').run(f.pass_hash, id);
        db.prepare('DELETE FROM ws_sessions WHERE wholesaler_id = ?').run(id); // new password logs them out everywhere
      }
      res.json({ wholesaler: wholesalerById(id) });
    } catch (e) { next(e); }
  });
  // removing blocks their login; their orders stay
  app.post('/api/wholesalers/:id/archive', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      const archived = req.body && req.body.archived === false ? 0 : 1;
      const r = db.prepare('UPDATE wholesalers SET archived = ?, updated_at = ? WHERE id = ?').run(archived, nowISO(), id);
      if (!r.changes) throw new HttpError(404, 'Wholesaler not found');
      if (archived) db.prepare('DELETE FROM ws_sessions WHERE wholesaler_id = ?').run(id);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  // ---------- admin: orders ----------
  app.get('/api/ws-orders', auth, (req, res) => {
    const status = String(req.query.status || 'open');
    const where = [], params = [];
    if (status === 'open') where.push("o.status IN ('pending','accepted','production','ready')");
    else if (status === 'closed') where.push("o.status IN ('rejected','cancelled')");
    else if (status === 'unpaid') where.push("o.status IN ('accepted','production','ready','delivered') AND o.paid = 0");
    else if (STATUSES.includes(status)) { where.push('o.status = ?'); params.push(status); }
    if (req.query.wholesaler_id) { where.push('o.wholesaler_id = ?'); params.push(int(req.query.wholesaler_id)); }
    const ids = db.prepare(`SELECT o.id FROM ws_orders o ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.id DESC LIMIT 300`).all(...params);
    res.json({ orders: ids.map((r) => orderFull(r.id)), stats: wsStats() });
  });
  function wsStats() {
    const since = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString(); })();
    const one = (sql, ...p) => db.prepare(sql).get(...p);
    return {
      pending: one("SELECT COUNT(*) n FROM ws_orders WHERE status = 'pending'").n,
      in_work: one("SELECT COUNT(*) n FROM ws_orders WHERE status IN ('accepted','production')").n,
      ready: one("SELECT COUNT(*) n FROM ws_orders WHERE status = 'ready'").n,
      unpaid_amount: one(`SELECT COALESCE(SUM(total - ${PAID_SQL('ws_order', 'ws_orders.id')}),0) n FROM ws_orders WHERE status IN ('accepted','production','ready','delivered') AND paid = 0`).n,
      month_total: one("SELECT COALESCE(SUM(total),0) n FROM ws_orders WHERE status IN ('accepted','production','ready','delivered') AND created_at >= ?", since).n,
      month_orders: one("SELECT COUNT(*) n FROM ws_orders WHERE status IN ('accepted','production','ready','delivered') AND created_at >= ?", since).n,
      wholesalers: one('SELECT COUNT(*) n FROM wholesalers WHERE archived = 0').n,
    };
  }
  ctx.wsStats = wsStats;

  app.get('/api/ws-orders/:id', auth, (req, res) => {
    const o = orderFull(int(req.params.id));
    if (!o) return res.status(404).json({ error: 'Order not found' });
    res.json({ order: o });
  });

  // you can also write an order for a wholesaler (phone/WhatsApp orders)
  app.post('/api/ws-orders', auth, (req, res, next) => {
    try {
      const b = req.body || {};
      const w = db.prepare('SELECT * FROM wholesalers WHERE id = ?').get(int(b.wholesaler_id));
      if (!w) throw new HttpError(400, 'Pick a wholesaler');
      const id = db.transaction(() => {
        const lines = buildLines(b.items, { asAdmin: true });
        const now = nowISO();
        const oid = db.prepare(`INSERT INTO ws_orders (wholesaler_id, created_at, created_by, customer_note, admin_note, due_date, paid, updated_at)
          VALUES (?,?,?,?,?,?,?,?)`).run(w.id, now, req.user, str(b.customer_note, 500), str(b.admin_note, 500), str(b.due_date, 10), b.paid ? 1 : 0, now).lastInsertRowid;
        writeLines(oid, lines, b.discount);
        db.prepare('UPDATE ws_orders SET paid = 0 WHERE id = ?').run(oid);
        applyPaidChoice('ws_order', oid, { paid: !!b.paid, paid_amount: b.paid_amount, received_by: b.received_by }, req.user);
        event(oid, req.user, 'created', 'pending', 'Order written by Yalla Wear');
        return oid;
      })();
      res.json({ order: orderFull(id), state: ctx.buildState() });
    } catch (e) { next(e); }
  });

  // edit everything on an order: lines, prices, discount, notes, due date, paid
  app.put('/api/ws-orders/:id', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      const b = req.body || {};
      db.transaction(() => {
        const o = db.prepare('SELECT * FROM ws_orders WHERE id = ?').get(id);
        if (!o) throw new HttpError(404, 'Order not found');
        const oldItems = db.prepare('SELECT * FROM ws_order_items WHERE order_id = ?').all(id);
        if (b.items) {
          const lines = buildLines(b.items, { asAdmin: true, oldItems });
          if (o.stock_taken) releaseStock(id, req.user, 'order edited');
          writeLines(id, lines, b.discount != null ? b.discount : o.discount);
          if (o.stock_taken) takeStock(id, req.user);
        } else if (b.discount != null) {
          const d = Math.max(0, Math.min(int(b.discount), o.subtotal));
          db.prepare('UPDATE ws_orders SET discount = ?, total = subtotal - ? WHERE id = ?').run(d, d, id);
        }
        db.prepare(`UPDATE ws_orders SET customer_note = ?, admin_note = ?, due_date = ?, updated_at = ? WHERE id = ?`)
          .run(b.customer_note != null ? str(b.customer_note, 500) : o.customer_note, b.admin_note != null ? str(b.admin_note, 500) : o.admin_note,
            b.due_date != null ? str(b.due_date, 10) : o.due_date, nowISO(), id);
        // paid switch: on = pay what is left, off on a fully paid order = take its payments off; part payments stay
        applyPaidChoice('ws_order', id, { paid: b.paid }, req.user, { editing: true });
        const after = db.prepare('SELECT paid FROM ws_orders WHERE id = ?').get(id).paid;
        if (b.items) event(id, req.user, 'edited', null, 'Order changed by Yalla Wear');
        if (!!after !== !!o.paid) event(id, req.user, 'paid', null, after ? 'Marked as paid' : 'Marked as not paid');
      })();
      if (b.items) fire('wsOrderChanged', id, req.user);
      res.json({ order: orderFull(id), state: ctx.buildState() });
    } catch (e) { next(e); }
  });

  // move an order to another status; stock follows (taken when accepted, back when rejected/cancelled)
  function setStatus(id, status, user, note = '') {
    if (!STATUSES.includes(status)) throw new HttpError(400, 'Unknown status');
    db.transaction(() => {
      const o = db.prepare('SELECT * FROM ws_orders WHERE id = ?').get(id);
      if (!o) throw new HttpError(404, 'Order not found');
      if (o.status === status) return;
      if (ACTIVE.includes(status) && !o.stock_taken) takeStock(id, user);
      if (!ACTIVE.includes(status) && o.stock_taken) releaseStock(id, user, STATUS_LABEL[status].toLowerCase());
      db.prepare('UPDATE ws_orders SET status = ?, updated_at = ? WHERE id = ?').run(status, nowISO(), id);
      event(id, user, 'status', status, note);
    })();
  }
  // the to-do list uses it too: ticking "delivered" on a wholesale order moves the order
  hooks.wsSetStatus = setStatus;
  hooks.wsOrderFull = (id) => orderFull(id);
  app.post('/api/ws-orders/:id/status', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      setStatus(id, String((req.body || {}).status || ''), req.user, (req.body || {}).note || '');
      fire('wsOrderChanged', id, req.user);
      res.json({ order: orderFull(id), state: ctx.buildState() });
    } catch (e) { next(e); }
  });

  // how many of their own pieces have reached us
  app.post('/api/ws-orders/:id/received', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      const o = db.prepare('SELECT * FROM ws_orders WHERE id = ?').get(id);
      if (!o) throw new HttpError(404, 'Order not found');
      const want = db.prepare('SELECT COALESCE(SUM(qty),0) n FROM ws_order_items WHERE order_id = ? AND own = 1').get(id).n;
      const n = Math.max(0, Math.min(int((req.body || {}).received), want));
      if (n !== o.own_received) {
        db.prepare('UPDATE ws_orders SET own_received = ?, updated_at = ? WHERE id = ?').run(n, nowISO(), id);
        event(id, req.user, 'received', null, n >= want ? `We got all ${want} of your pieces` : `We got ${n} of your ${want} pieces`);
      }
      res.json({ order: orderFull(id), state: ctx.buildState() });
    } catch (e) { next(e); }
  });

  // design files (logo, artwork) for an order — the wholesaler or you can add them
  const FILE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };
  const MAX_FILES = 8;
  // checks an uploaded file (data URL) and writes it to the files folder
  function saveUpload(body) {
    const m = /^data:([a-z/+.-]+);base64,(.+)$/i.exec(String((body || {}).data || ''));
    if (!m || !FILE_TYPES[m[1].toLowerCase()]) throw new HttpError(400, 'Send a picture (PNG, JPG, WEBP) or a PDF');
    const mime = m[1].toLowerCase();
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) throw new HttpError(400, 'That file is empty');
    if (buf.length > 8 * 1024 * 1024) throw new HttpError(400, 'That file is too big (8 MB max)');
    const magic = buf.subarray(0, 12);
    const looksRight = mime === 'application/pdf' ? magic.subarray(0, 4).toString() === '%PDF'
      : mime === 'image/png' ? magic[0] === 0x89 && magic.subarray(1, 4).toString() === 'PNG'
        : mime === 'image/jpeg' ? magic[0] === 0xff && magic[1] === 0xd8
          : magic.subarray(0, 4).toString() === 'RIFF' && magic.subarray(8, 12).toString() === 'WEBP';
    if (!looksRight) throw new HttpError(400, 'That file looks broken — try another one');
    const token = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(FILES_DIR, `${token}.${FILE_TYPES[mime]}`), buf);
    const name = str((body || {}).name, 80).replace(/[\\/:*?"<>|]+/g, '_') || `design.${FILE_TYPES[mime]}`;
    return { token, mime, size: buf.length, name };
  }
  const dropStored = (token, mime) => fs.rm(path.join(FILES_DIR, `${token}.${FILE_TYPES[mime]}`), { force: true }, () => {});
  function addFile(orderId, body, byName) {
    if (db.prepare('SELECT COUNT(*) n FROM ws_order_files WHERE order_id = ?').get(orderId).n >= MAX_FILES) throw new HttpError(400, `Up to ${MAX_FILES} files per order`);
    const { token, mime, size, name } = saveUpload(body);
    db.prepare('INSERT INTO ws_order_files (order_id, token, name, mime, size, created_at, by_name) VALUES (?,?,?,?,?,?,?)').run(orderId, token, name, mime, size, nowISO(), byName);
    db.prepare('UPDATE ws_orders SET updated_at = ? WHERE id = ?').run(nowISO(), orderId);
  }
  function removeFile(orderId, fileId) {
    const f = db.prepare('SELECT * FROM ws_order_files WHERE id = ? AND order_id = ?').get(fileId, orderId);
    if (!f) throw new HttpError(404, 'File not found');
    db.prepare('DELETE FROM ws_order_files WHERE id = ?').run(f.id);
    fs.rm(path.join(FILES_DIR, `${f.token}.${FILE_TYPES[f.mime]}`), { force: true }, () => {});
  }
  function sendFile(orderId, fileId, res) {
    const f = db.prepare('SELECT * FROM ws_order_files WHERE id = ? AND order_id = ?').get(fileId, orderId);
    const file = f && path.join(FILES_DIR, `${f.token}.${FILE_TYPES[f.mime]}`);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'File not found' });
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.sendFile(file);
  }
  app.post('/api/ws-orders/:id/files', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      if (!db.prepare('SELECT 1 FROM ws_orders WHERE id = ?').get(id)) throw new HttpError(404, 'Order not found');
      addFile(id, req.body, req.user);
      res.json({ order: orderFull(id) });
    } catch (e) { next(e); }
  });
  app.delete('/api/ws-orders/:id/files/:fid', auth, (req, res, next) => {
    try { const id = int(req.params.id); removeFile(id, int(req.params.fid)); res.json({ order: orderFull(id) }); } catch (e) { next(e); }
  });
  app.get('/api/ws-orders/:id/files/:fid', auth, (req, res) => sendFile(int(req.params.id), int(req.params.fid), res));

  // ---------- design images (front / back) ----------
  const designFileOut = (f) => ({ id: f.id, design_key: f.design_key, side: f.side, name: f.name, mime: f.mime, size: f.size });
  function sendDesignFile(f, res) {
    const file = f && path.join(FILES_DIR, `${f.token}.${FILE_TYPES[f.mime]}`);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'File not found' });
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.sendFile(file);
  }
  // keeps only the newest image per design + side on an order
  function tidyDesignFiles(orderId) {
    const rows = db.prepare('SELECT id, design_key, side, token, mime FROM ws_design_files WHERE order_id = ? ORDER BY id DESC').all(orderId);
    const seen = new Set();
    for (const r of rows) {
      const k = `${r.design_key}:${r.side}`;
      if (!seen.has(k)) { seen.add(k); continue; }
      db.prepare('DELETE FROM ws_design_files WHERE id = ?').run(r.id);
      dropStored(r.token, r.mime);
    }
  }
  // joins the uploaded images to the order (and lets go of the ones it no longer uses)
  function attachDesigns(orderId, wholesalerId) {
    const keys = db.prepare("SELECT DISTINCT design_key k FROM ws_order_items WHERE order_id = ? AND print_type <> 'none' AND design_key <> ''").all(orderId).map((r) => r.k);
    const inK = keys.length ? `(${keys.map(() => '?').join(',')})` : "('')";
    db.prepare(`UPDATE ws_design_files SET order_id = NULL WHERE order_id = ? AND design_key NOT IN ${inK}`).run(orderId, ...keys);
    if (keys.length) db.prepare(`UPDATE ws_design_files SET order_id = ? WHERE wholesaler_id = ? AND (order_id IS NULL OR order_id = ?) AND design_key IN ${inK}`).run(orderId, wholesalerId, orderId, ...keys);
    tidyDesignFiles(orderId);
  }
  // a wholesaler must give every print a name and its images before sending
  function checkDesigns(lines, wholesalerId, orderId) {
    const groups = new Map();
    for (const l of lines) {
      if (l.printType === 'none') continue;
      const what = l.own ? `${l.product} ${l.color}` : l.product;
      if (!l.designKey) throw new HttpError(400, `Add the design for ${what} · أضف التصميم`);
      const g = groups.get(l.designKey) || { name: l.designName, what, back: false };
      if (l.printType === 'front_back') g.back = true;
      if (!g.name && l.designName) g.name = l.designName;
      groups.set(l.designKey, g);
    }
    const has = (key, side) => !!db.prepare('SELECT 1 FROM ws_design_files WHERE wholesaler_id = ? AND design_key = ? AND side = ? AND (order_id IS NULL OR order_id = ?)').get(wholesalerId, key, side, orderId || 0);
    for (const [key, g] of groups) {
      if (!g.name) throw new HttpError(400, `Write a name for the design of ${g.what} · اكتب اسم التصميم`);
      if (!has(key, 'front')) throw new HttpError(400, `Add the FRONT image for “${g.name}” · أضف صورة الأمام`);
      if (g.back && !has(key, 'back')) throw new HttpError(400, `Add the BACK image for “${g.name}” · أضف صورة الخلف`);
    }
  }
  // drafts nobody sent within 30 days are removed
  try {
    const old = new Date(Date.now() - 30 * 864e5).toISOString();
    for (const r of db.prepare('SELECT id, token, mime FROM ws_design_files WHERE order_id IS NULL AND created_at < ?').all(old)) {
      db.prepare('DELETE FROM ws_design_files WHERE id = ?').run(r.id);
      dropStored(r.token, r.mime);
    }
  } catch (e) { console.warn('[yalla] design cleanup', e.message); }

  // you can add / replace a design's images and rename it, or give printed lines without a design one
  app.post('/api/ws-orders/:id/design-files', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      const b = req.body || {};
      const o = db.prepare('SELECT * FROM ws_orders WHERE id = ?').get(id);
      if (!o) throw new HttpError(404, 'Order not found');
      const side = b.side === 'back' ? 'back' : 'front';
      const key = String(b.design_key || '');
      if (!KEY_RE.test(key) || !db.prepare("SELECT 1 FROM ws_order_items WHERE order_id = ? AND design_key = ? AND print_type <> 'none'").get(id, key)) throw new HttpError(400, 'That design is not on this order');
      const up = saveUpload(b);
      db.prepare('INSERT INTO ws_design_files (wholesaler_id, order_id, design_key, side, token, name, mime, size, created_at, by_name) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(o.wholesaler_id, id, key, side, up.token, up.name, up.mime, up.size, nowISO(), req.user);
      tidyDesignFiles(id);
      db.prepare('UPDATE ws_orders SET updated_at = ? WHERE id = ?').run(nowISO(), id);
      event(id, req.user, 'edited', null, `New ${side} image for a design`);
      res.json({ order: orderFull(id) });
    } catch (e) { next(e); }
  });
  app.post('/api/ws-orders/:id/designs', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      const b = req.body || {};
      if (!db.prepare('SELECT 1 FROM ws_orders WHERE id = ?').get(id)) throw new HttpError(404, 'Order not found');
      const name = str(b.name, 60);
      if (!name) throw new HttpError(400, 'Write the design name');
      let key = String(b.design_key || '');
      if (key && !KEY_RE.test(key)) throw new HttpError(400, 'Bad design');
      if (Array.isArray(b.item_ids) && b.item_ids.length) {
        key = key || crypto.randomBytes(6).toString('hex');
        const set = db.prepare("UPDATE ws_order_items SET design_key = ?, design_name = ? WHERE id = ? AND order_id = ? AND print_type <> 'none'");
        for (const iid of b.item_ids) set.run(key, name, int(iid), id);
      } else if (key) db.prepare('UPDATE ws_order_items SET design_name = ? WHERE order_id = ? AND design_key = ?').run(name, id, key);
      else throw new HttpError(400, 'Pick the items for this design');
      db.prepare('UPDATE ws_orders SET updated_at = ? WHERE id = ?').run(nowISO(), id);
      res.json({ order: orderFull(id), design_key: key });
    } catch (e) { next(e); }
  });
  app.get('/api/ws-design-files/:fid', auth, (req, res) => sendDesignFile(db.prepare('SELECT * FROM ws_design_files WHERE id = ?').get(int(req.params.fid)), res));

  // the invoice PDF drawn in the admin app
  app.post('/api/ws-orders/:id/invoice', auth, (req, res, next) => {
    try {
      const id = int(req.params.id);
      const o = db.prepare('SELECT id, invoice_token, updated_at FROM ws_orders WHERE id = ?').get(id);
      if (!o) throw new HttpError(404, 'Order not found');
      const m = /^data:application\/pdf;base64,(.+)$/.exec(String((req.body || {}).pdf || ''));
      if (!m) throw new HttpError(400, 'Bad invoice file');
      const pdf = Buffer.from(m[1], 'base64');
      if (pdf.subarray(0, 4).toString() !== '%PDF') throw new HttpError(400, 'Bad PDF');
      const token = o.invoice_token || crypto.randomBytes(16).toString('hex');
      fs.writeFileSync(path.join(RECEIPTS_DIR, `ws-${token}.pdf`), pdf);
      const forVersion = String((req.body || {}).for_version || o.updated_at);
      db.prepare('UPDATE ws_orders SET invoice_token = ?, invoice_for = ? WHERE id = ?').run(token, forVersion, id);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });
  const sendInvoice = (o, res) => {
    const tok = db.prepare('SELECT invoice_token FROM ws_orders WHERE id = ?').get(o.id).invoice_token;
    const file = tok && path.join(RECEIPTS_DIR, `ws-${tok}.pdf`);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'The invoice is not ready yet' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Disposition', `inline; filename="YallaWear-${o.order_no}.pdf"`);
    res.sendFile(file);
  };
  app.get('/api/ws-orders/:id/invoice.pdf', auth, (req, res) => {
    const o = orderFull(int(req.params.id));
    if (!o) return res.status(404).json({ error: 'Order not found' });
    sendInvoice(o, res);
  });

  // ---------- wholesaler side ----------
  const SESSION_DAYS = 30;
  function wsAuth(req, res, next) {
    const token = req.cookies.ys_ws;
    const row = token && db.prepare(`SELECT w.* FROM ws_sessions s JOIN wholesalers w ON w.id = s.wholesaler_id
      WHERE s.token = ? AND s.expires_at > ? AND w.archived = 0`).get(token, Date.now());
    if (!row) return res.status(401).json({ error: 'Please log in' });
    req.ws = row;
    next();
  }
  app.post('/api/ws/login', (req, res) => {
    const ip = 'ws:' + (req.ip || 'unknown');
    const blocked = loginGuard.blocked(ip);
    if (blocked) return res.status(429).json({ error: blocked });
    const username = str((req.body || {}).username, 40).toLowerCase();
    const w = db.prepare('SELECT * FROM wholesalers WHERE lower(username) = ? AND archived = 0').get(username);
    // compare even when the user is unknown, so timing does not tell which usernames exist
    const ok = checkPass((req.body || {}).password, w ? w.pass_hash : 'x:00');
    if (!w || !ok) { loginGuard.fail(ip); return res.status(401).json({ error: 'Wrong username or password · اسم المستخدم أو كلمة السر غلط' }); }
    loginGuard.ok(ip);
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO ws_sessions (token, wholesaler_id, expires_at) VALUES (?,?,?)').run(token, w.id, Date.now() + SESSION_DAYS * 864e5);
    db.prepare('DELETE FROM ws_sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('UPDATE wholesalers SET last_login_at = ? WHERE id = ?').run(nowISO(), w.id);
    res.cookie('ys_ws', token, { httpOnly: true, sameSite: 'lax', maxAge: SESSION_DAYS * 864e5, secure: req.secure || process.env.COOKIE_SECURE === '1' });
    res.json({ wholesaler: publicWholesaler(w) });
  });
  app.post('/api/ws/logout', (req, res) => {
    if (req.cookies.ys_ws) db.prepare('DELETE FROM ws_sessions WHERE token = ?').run(req.cookies.ys_ws);
    res.clearCookie('ys_ws');
    res.json({ ok: true });
  });
  const shopInfo = () => {
    const st = getSettings();
    return { currency: st.currency, shop_phone: st.shop_phone, shop_instagram: st.shop_instagram, logo: st.logo, welcome: st.ws_welcome, show_stock: st.ws_show_stock !== '0',
      own_front: int(st.ws_own_front), own_front_back: int(st.ws_own_front_back) };
  };
  app.get('/api/ws/me', wsAuth, (req, res) => res.json({ wholesaler: publicWholesaler(req.ws), shop: shopInfo() }));
  app.put('/api/ws/password', wsAuth, (req, res, next) => {
    try {
      const b = req.body || {};
      if (!checkPass(b.current, req.ws.pass_hash)) throw new HttpError(400, 'Your current password is wrong');
      db.prepare('UPDATE wholesalers SET pass_hash = ?, updated_at = ? WHERE id = ?').run(hashPass(checkNewPass(b.next)), nowISO(), req.ws.id);
      db.prepare('DELETE FROM ws_sessions WHERE wholesaler_id = ? AND token <> ?').run(req.ws.id, req.cookies.ys_ws);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  // products sold wholesale, with stock (exact counts, or just in stock / made to order)
  app.get('/api/ws/catalog', wsAuth, (req, res) => {
    const showStock = getSettings().ws_show_stock !== '0';
    const products = db.prepare(`SELECT id, name, name_ar, wholesale_price, wholesale_min, printable, print_front, print_front_back
      FROM products WHERE archived = 0 AND wholesale_price > 0 ORDER BY sort, id`).all();
    const pids = products.map((p) => p.id);
    const inP = pids.length ? `(${pids.join(',')})` : '(0)';
    const colors = db.prepare(`SELECT id, product_id, name, name_ar, hex FROM colors WHERE archived = 0 AND product_id IN ${inP} ORDER BY product_id, sort, id`).all();
    const sizes = db.prepare(`SELECT id, product_id, name FROM sizes WHERE archived = 0 AND product_id IN ${inP} ORDER BY product_id, sort, id`).all();
    const stock = db.prepare(`SELECT st.color_id, st.size_id, st.qty FROM stock st JOIN colors c ON c.id = st.color_id WHERE c.product_id IN ${inP}`).all()
      .map((r) => (showStock ? r : { color_id: r.color_id, size_id: r.size_id, qty: r.qty > 0 ? 1 : 0 }));
    res.json({ products, colors, sizes, stock, show_stock: showStock });
  });
  app.get('/api/ws/orders', wsAuth, (req, res) => {
    const ids = db.prepare('SELECT id FROM ws_orders WHERE wholesaler_id = ? ORDER BY id DESC LIMIT 200').all(req.ws.id);
    res.json({ orders: ids.map((r) => orderFull(r.id, true)) });
  });
  const ownOrder = (req) => {
    const o = db.prepare('SELECT * FROM ws_orders WHERE id = ? AND wholesaler_id = ?').get(int(req.params.id), req.ws.id);
    if (!o) throw new HttpError(404, 'Order not found');
    return o;
  };
  app.get('/api/ws/orders/:id', wsAuth, (req, res, next) => {
    try { ownOrder(req); res.json({ order: orderFull(int(req.params.id), true) }); } catch (e) { next(e); }
  });
  app.post('/api/ws/orders', wsAuth, (req, res, next) => {
    try {
      const b = req.body || {};
      const id = db.transaction(() => {
        const lines = buildLines(b.items);
        checkDesigns(lines, req.ws.id, null);
        const now = nowISO();
        const oid = db.prepare(`INSERT INTO ws_orders (wholesaler_id, created_at, created_by, customer_note, updated_at) VALUES (?,?,?,?,?)`)
          .run(req.ws.id, now, req.ws.username, str(b.note, 500), now).lastInsertRowid;
        writeLines(oid, lines, 0);
        attachDesigns(oid, req.ws.id);
        event(oid, req.ws.business_name, 'created', 'pending', '');
        return oid;
      })();
      fire('wsOrderPlaced', orderFull(id));
      res.json({ order: orderFull(id, true) });
    } catch (e) { next(e); }
  });
  // a wholesaler can change or cancel an order until you accept it
  app.put('/api/ws/orders/:id', wsAuth, (req, res, next) => {
    try {
      const b = req.body || {};
      db.transaction(() => {
        const o = ownOrder(req);
        if (o.status !== 'pending') throw new HttpError(409, 'This order is already being handled — message us to change it');
        const lines = buildLines(b.items);
        checkDesigns(lines, req.ws.id, o.id);
        writeLines(o.id, lines, 0);
        attachDesigns(o.id, req.ws.id);
        db.prepare('UPDATE ws_orders SET customer_note = ?, updated_at = ? WHERE id = ?').run(str(b.note, 500), nowISO(), o.id);
        event(o.id, req.ws.business_name, 'edited', null, 'Order changed');
      })();
      res.json({ order: orderFull(int(req.params.id), true) });
    } catch (e) { next(e); }
  });
  app.post('/api/ws/orders/:id/cancel', wsAuth, (req, res, next) => {
    try {
      db.transaction(() => {
        const o = ownOrder(req);
        if (o.status !== 'pending') throw new HttpError(409, 'This order is already being handled — message us to cancel it');
        db.prepare("UPDATE ws_orders SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowISO(), o.id);
        event(o.id, req.ws.business_name, 'status', 'cancelled', 'Cancelled by the wholesaler');
      })();
      fire('wsOrderCancelled', orderFull(int(req.params.id)));
      res.json({ order: orderFull(int(req.params.id), true) });
    } catch (e) { next(e); }
  });
  // their design files: they can add any time before delivery, and remove their own while the order is pending
  app.post('/api/ws/orders/:id/files', wsAuth, (req, res, next) => {
    try {
      const o = ownOrder(req);
      if (['delivered', 'rejected', 'cancelled'].includes(o.status)) throw new HttpError(409, 'This order is closed');
      addFile(o.id, req.body, req.ws.business_name);
      res.json({ order: orderFull(o.id, true) });
    } catch (e) { next(e); }
  });
  app.delete('/api/ws/orders/:id/files/:fid', wsAuth, (req, res, next) => {
    try {
      const o = ownOrder(req);
      if (o.status !== 'pending') throw new HttpError(409, 'This order is already being handled — message us to change the design');
      removeFile(o.id, int(req.params.fid));
      res.json({ order: orderFull(o.id, true) });
    } catch (e) { next(e); }
  });
  app.get('/api/ws/orders/:id/files/:fid', wsAuth, (req, res, next) => {
    try { const o = ownOrder(req); sendFile(o.id, int(req.params.fid), res); } catch (e) { next(e); }
  });
  // design images are uploaded as soon as they are picked, then joined to the order when it is sent
  app.post('/api/ws/design-files', wsAuth, (req, res, next) => {
    try {
      const b = req.body || {};
      const key = String(b.design_key || '');
      if (!KEY_RE.test(key)) throw new HttpError(400, 'Bad design — refresh the page and try again');
      const side = b.side === 'back' ? 'back' : 'front';
      const busy = db.prepare(`SELECT 1 FROM ws_design_files f JOIN ws_orders o ON o.id = f.order_id
        WHERE f.wholesaler_id = ? AND f.design_key = ? AND o.status <> 'pending'`).get(req.ws.id, key);
      if (busy) throw new HttpError(409, 'This design is already being printed — message us to change it');
      if (db.prepare('SELECT COUNT(*) n FROM ws_design_files WHERE wholesaler_id = ? AND order_id IS NULL').get(req.ws.id).n >= 60) throw new HttpError(400, 'Too many images waiting — send your order first');
      const up = saveUpload(b);
      // replaces the earlier draft for the same design + side
      for (const r of db.prepare('SELECT id, token, mime FROM ws_design_files WHERE wholesaler_id = ? AND design_key = ? AND side = ? AND order_id IS NULL').all(req.ws.id, key, side)) {
        db.prepare('DELETE FROM ws_design_files WHERE id = ?').run(r.id);
        dropStored(r.token, r.mime);
      }
      const fid = db.prepare('INSERT INTO ws_design_files (wholesaler_id, order_id, design_key, side, token, name, mime, size, created_at, by_name) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(req.ws.id, null, key, side, up.token, up.name, up.mime, up.size, nowISO(), req.ws.business_name).lastInsertRowid;
      res.json({ file: designFileOut(db.prepare('SELECT * FROM ws_design_files WHERE id = ?').get(fid)) });
    } catch (e) { next(e); }
  });
  app.get('/api/ws/design-files/:fid', wsAuth, (req, res) =>
    sendDesignFile(db.prepare('SELECT * FROM ws_design_files WHERE id = ? AND wholesaler_id = ?').get(int(req.params.fid), req.ws.id), res));
  app.get('/api/ws/orders/:id/invoice.pdf', wsAuth, (req, res, next) => {
    try { ownOrder(req); sendInvoice(orderFull(int(req.params.id), true), res); } catch (e) { next(e); }
  });

  // the portal page
  app.get(['/wholesale', '/wholesale/'], (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile('wholesale.html', { root: path.join(__dirname, 'public') });
  });
};
