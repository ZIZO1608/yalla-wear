/* Yalla Stock — front end (no framework, no build step). Many products, each with its own colors, sizes and prices. */
(() => {
  'use strict';

  // ---------- tiny helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
  const cur = () => S.data?.settings.currency || 'SYP';
  const money = (n) => `${fmt(n)} ${cur()}`;
  const TZ = 'Asia/Damascus';
  const dateFmt = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)).replace(',', ' ·');
  const dateOnly = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso));
  const invNo = (id) => 'YW-' + String(id).padStart(4, '0');
  // ---- money in two currencies: SYP as whole pounds, USD as cents ----
  const usdRate = () => Number(S.data?.settings.usd_rate) || 0;
  const usd = (cents) => '$' + (Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const inCur = (amount, currency) => (currency === 'USD' ? usd(amount) : money(amount));
  // what the person typed (dollars like 4.5, or pounds) → stored minor units; '' stays empty
  const toMinor = (v, currency) => {
    const t = String(v ?? '').replace(/,/g, '').trim();
    if (t === '' || !Number.isFinite(Number(t))) return null;
    return Math.round(Number(t) * (currency === 'USD' ? 100 : 1));
  };
  const fromMinor = (v, currency) => (v == null ? '' : currency === 'USD' ? String(v / 100) : String(v));
  const toSyp = (amount, currency, rate = usdRate()) => (amount == null ? null : currency !== 'USD' ? amount : rate ? Math.round((amount * rate) / 100) : null);
  // one piece with this print, in SYP (null if no cost or no dollar rate)
  const pieceCost = (p, printType = 'none') => {
    if (p.cost == null) return null;
    const extra = printType === 'front' ? p.print_front_cost : printType === 'front_back' ? p.print_front_back_cost : 0;
    return toSyp(p.cost + (extra || 0), p.cost_currency);
  };
  const signed = (n) => (n < 0 ? '−' : '') + fmt(Math.abs(n));
  const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const dayStr = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const EXPENSE_CATS = {
    ads: ['Instagram ads', '📣'], delivery: ['Delivery', '🛵'], packaging: ['Packaging & bags', '🛍️'], printing: ['Printing', '🖨️'],
    supplies: ['Supplies', '🧵'], rent: ['Rent & bills', '🏠'], salaries: ['Salaries & help', '🤝'], other: ['Other', '•'],
  };
  const PRINT = {
    none: { en: 'No print', ar: 'بدون طباعة' },
    front: { en: 'Front print', ar: 'طباعة أمامية' },
    front_back: { en: 'Front + back print', ar: 'طباعة أمامية وخلفية' },
  };
  const COLOR_PRESETS = [
    ['Black', 'أسود', '#111111'], ['White', 'أبيض', '#F4F4F2'], ['Grey', 'رمادي', '#8D9096'], ['Navy', 'كحلي', '#1F2A44'],
    ['Red', 'أحمر', '#C62828'], ['Maroon', 'خمري', '#6D1A2B'], ['Blue', 'أزرق', '#1E5BC6'], ['Sky Blue', 'سماوي', '#7EC8E3'],
    ['Green', 'أخضر', '#2E7D32'], ['Olive', 'زيتي', '#6B7046'], ['Beige', 'بيج', '#D8C3A5'], ['Brown', 'بني', '#6D4C41'],
    ['Pink', 'زهري', '#F2A7C3'], ['Purple', 'بنفسجي', '#6A3FA0'], ['Yellow', 'أصفر', '#F2C230'], ['Orange', 'برتقالي', '#EF7A1A'],
    ['Turquoise', 'تركوازي', '#2EC4C4'],
  ];
  const SIZE_PRESETS = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', 'ONE SIZE'];

  // One box for the client's contact: a phone number (→ WhatsApp) or an Instagram username.
  function parseContact(raw) {
    const v = String(raw || '').trim();
    if (!v) return { type: null, phone: '', instagram: '' };
    const url = /instagram\.com\/([A-Za-z0-9._]+)/i.exec(v);
    if (url) return { type: 'instagram', phone: '', instagram: url[1] };
    if (v.startsWith('@')) return { type: 'instagram', phone: '', instagram: v.replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '') };
    if (/^[+\d][\d\s\-()]{5,}$/.test(v)) return { type: 'phone', phone: v, instagram: '' };
    if (/^[A-Za-z0-9._]+$/.test(v) && /[A-Za-z_.]/.test(v)) return { type: 'instagram', phone: '', instagram: v };
    return { type: 'unknown', phone: '', instagram: '' };
  }
  const contactOf = (sale) => (sale.customer_instagram ? '@' + sale.customer_instagram : sale.customer_phone || '');
  // saved clients: WhatsApp number first (the receipt goes there), else Instagram
  const clientContact = (c) => c.phone || (c.instagram ? '@' + c.instagram : '');
  const initials = (name) => {
    const w = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!w.length) return '?';
    if (/[؀-ۿ]/.test(w[0])) return [...w[0]][0];
    return w.slice(0, 2).map((x) => [...x][0]).join('').toUpperCase();
  };
  const avatar = (name, size = '') => `<span class="avatar ${size}" dir="auto">${esc(initials(name))}</span>`;
  const isPhone = (v) => /^[+\d][\d\s\-()]{5,}$/.test(String(v || '').trim());
  function waDigits(phone) {
    let d = String(phone || '').replace(/\D/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '963' + d.slice(1);
    else if (d.length === 9 && d.startsWith('9')) d = '963' + d;
    return d;
  }
  const isLight = (hex) => {
    const h = String(hex || '#888888').replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    return (r * 299 + g * 587 + b * 114) / 1000 > 150;
  };
  const shortName = (name) => {
    if (name.length <= 6) return name;
    const w = name.trim().split(/\s+/);
    return w.length > 1 ? `${w[0].slice(0, 4)} ${w[1][0]}.` : name.slice(0, 4) + '.';
  };
  const icon = {
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    receipt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
    wa: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.3-.5 0-1 .2-3.3-.7-2.8-1.1-4.6-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.9s.7-2.1 1-2.4c.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.7-.1l.9-1.1c.2-.3.4-.2.7-.1l2 1c.3.1.5.2.5.3.1.2.1.7-.1 1.3z"/></svg>',
    ig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    csv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
    undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/></svg>',
    store: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l1.5-5h15L21 9"/><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 13v8h14v-8M10 21v-5h4v5"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-6"/><path d="M16 8h4v4"/></svg>',
    tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>',
  };

  // ---------- state ----------
  const S = { me: null, data: null, view: 'stock', pid: null, sales: [], salesQ: '', salesStatus: 'all', pdfCache: new Map(), clients: null, clientsQ: '', clientsFilter: 'all', users: [], fin: null, finRange: 'month', finFrom: '', finTo: '' };

  async function api(path, opts = {}) {
    let res;
    try {
      res = await fetch(path, {
        method: opts.method || (opts.body ? 'POST' : 'GET'),
        headers: opts.body ? { 'Content-Type': 'application/json' } : {},
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        credentials: 'same-origin',
        cache: 'no-store',
      });
    } catch {
      throw new Error('No internet — check your connection and try again');
    }
    let json = {};
    try { json = await res.json(); } catch { /* empty */ }
    if (res.status === 401 && path !== '/api/login') { S.me = null; renderLogin(); throw new Error(json.error || 'Please log in'); }
    if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
    return json;
  }

  // ---------- catalog helpers ----------
  const products = () => S.data.products.filter((p) => !p.archived);
  const productById = (id) => S.data.products.find((p) => p.id === id);
  const colorById = (id) => S.data.colors.find((c) => c.id === id);
  const sizeById = (id) => S.data.sizes.find((s) => s.id === id);
  const colorsOf = (pid) => S.data.colors.filter((c) => c.product_id === pid && !c.archived);
  const sizesOf = (pid) => S.data.sizes.filter((s) => s.product_id === pid && !s.archived);
  const qtyOf = (cid, sid) => (S.data.stock.find((r) => r.color_id === cid && r.size_id === sid) || { qty: 0 }).qty;
  const totalOf = (pid) => sizesOf(pid).reduce((t, s) => t + colorsOf(pid).reduce((u, c) => u + qtyOf(c.id, s.id), 0), 0);
  const multi = () => products().length > 1;
  const labelOf = (cid, sid) => {
    const c = colorById(cid), s = sizeById(sid), p = productById(c.product_id);
    return `${multi() ? p.name + ' ' : ''}${c.name} ${s.name}`;
  };
  const printPriceOf = (p, t) => (!p.printable ? 0 : t === 'front' ? p.print_front : t === 'front_back' ? p.print_front_back : 0);
  function currentPid() {
    const list = products();
    if (!list.length) return null;
    if (!list.some((p) => p.id === S.pid)) S.pid = list[0].id;
    return S.pid;
  }
  function statusOf(q) {
    const low = Number(S.data.settings.low_threshold);
    const high = Number(S.data.settings.high_threshold);
    if (q === 0) return 'out';
    if (q <= low) return 'low';
    if (high > 0 && q >= high) return 'high';
    return 'ok';
  }
  function alerts() {
    const res = { low: [], out: [], high: [] };
    for (const p of products()) for (const s of sizesOf(p.id)) for (const c of colorsOf(p.id)) {
      const q = qtyOf(c.id, s.id);
      const st = statusOf(q);
      if (st !== 'ok') res[st].push({ p, c, s, q, label: labelOf(c.id, s.id) });
    }
    res.high.sort((a, b) => b.q - a.q);
    return res;
  }

  // ---------- toasts ----------
  let toastSeq = 0;
  function toast(kind, title, text = '', ms = 4200, action = null) {
    const box = $('#toasts');
    const key = action ? `act${++toastSeq}` : `${kind}|${title}|${text}`;
    const same = [...box.children].find((t) => t.dataset.key === key && !t.classList.contains('out'));
    if (same) {
      clearTimeout(same._t); same._t = setTimeout(same._kill, ms);
      const bar = $('.bar', same); if (bar) bar.replaceWith(bar.cloneNode());
      return;
    }
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.dataset.key = key;
    const ic = { ok: '✓', low: '!', high: '↑', err: '✕' }[kind] || 'i';
    el.innerHTML = `<div class="ic">${ic}</div><div class="tx"><b>${esc(title)}</b>${text ? `<span>${esc(text)}</span>` : ''}</div>
      ${action ? `<button class="toast-act">${icon.undo}${esc(action.label)}</button>` : ''}<i class="bar" style="animation-duration:${ms}ms"></i>`;
    box.appendChild(el);
    el._kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 220); };
    el.onclick = el._kill;
    el._t = setTimeout(el._kill, ms);
    if (action) {
      el._act = true;
      $('.toast-act', el).onclick = (e) => { e.stopPropagation(); clearTimeout(el._t); el._kill(); action.run(); };
    }
    const older = [...box.children].filter((t) => t !== el && !t.classList.contains('out'));
    if (older.length >= 3) { const v = older.find((t) => !t._act) || older[0]; clearTimeout(v._t); v._kill(); }
  }
  // a success toast with an Undo button (8 seconds to change your mind)
  function undoable(title, text, undo) {
    toast('ok', title, text, 8000, { label: 'Undo', run: async () => {
      try { await undo(); } catch (e) { toast('err', 'Could not undo', e.message); }
    } });
  }
  // stops double taps: the button shows a spinner until the request is done
  async function busy(btn, fn) {
    if (!btn || btn.classList.contains('is-busy')) return;
    btn.classList.add('is-busy');
    try { await fn(); } finally { btn.classList.remove('is-busy'); }
  }
  function countUp(root) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    $$('[data-count]', root).forEach((el) => {
      const end = Number(el.dataset.count);
      if (!end) return;
      const t0 = performance.now();
      const step = (t) => {
        if (!el.isConnected) return;
        const k = Math.min(1, (t - t0) / 650);
        el.textContent = fmt(end * (1 - Math.pow(1 - k, 3)));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  // ---------- sheets (stackable modals) ----------
  function openSheet(html, { wide = false, onClose } = {}) {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${html}</div>`;
    ov._onClose = onClose;
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) closeSheet(ov); });
    $('#sheet-root').appendChild(ov);
    document.body.style.overflow = 'hidden';
    $$('[data-close]', ov).forEach((b) => (b.onclick = () => closeSheet(ov)));
    return $('.sheet', ov);
  }
  function closeSheet(ov) {
    ov = ov || [...$('#sheet-root').children].reverse().find((o) => !o.classList.contains('closing'));
    if (!ov || ov.classList.contains('closing')) return;
    ov.classList.add('closing');
    ov._onClose && ov._onClose();
    setTimeout(() => {
      ov.remove();
      if (!$('#sheet-root').children.length) document.body.style.overflow = '';
    }, 170);
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  const sheetHead = (title) => `<div class="sheet-head"><div class="sheet-title">${title}</div><button class="icon-btn" data-close aria-label="Close">${icon.x}</button></div>`;

  function confirmSheet(title, text, okLabel = 'Confirm', danger = false) {
    return new Promise((resolve) => {
      let done = false;
      const sh = openSheet(`${sheetHead(esc(title))}<p class="muted" style="margin:0 0 18px">${esc(text)}</p>
        <div class="row"><button class="btn" data-no>Back</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(okLabel)}</button></div>`,
      { onClose: () => { if (!done) resolve(false); } });
      $('[data-no]', sh).onclick = () => closeSheet();
      $('[data-yes]', sh).onclick = () => { done = true; closeSheet(); resolve(true); };
    });
  }

  // ---------- login ----------
  function renderLogin() {
    $('#sheet-root').innerHTML = '';
    document.body.style.overflow = '';
    $('#app').innerHTML = `
      <div class="login"><form class="login-card" id="login-form" autocomplete="on">
        <div class="brand"><img src="/brand/logo-lockup.png" alt="Yalla Wear" style="width:220px;margin:0 auto 6px"><div><div class="brand-title">YALLA STOCK</div><div class="brand-sub">Yalla Wear · stock & sales</div></div></div>
        <div class="field"><label for="u">Username</label><input class="input" id="u" name="username" autocomplete="username" autocapitalize="none" required /></div>
        <div class="field"><label for="p">Password</label><input class="input" id="p" name="password" type="password" autocomplete="current-password" required /></div>
        <div class="err-text" id="login-err"></div>
        <button class="btn primary block" type="submit">Log in</button>
      </form></div>`;
    $('#login-form').onsubmit = async (e) => {
      e.preventDefault();
      $('#login-err').textContent = '';
      try {
        const r = await api('/api/login', { body: { username: $('#u').value, password: $('#p').value } });
        S.me = r.username;
        await boot();
      } catch (err) { $('#login-err').textContent = err.message; }
    };
  }

  // ---------- shell ----------
  function renderShell() {
    const a = alerts();
    const alertCount = a.low.length + a.high.length;
    const logo = S.data.settings.logo;
    $('#app').innerHTML = `
      <div class="shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-mark"><img src="${esc(logo || '/brand/mark.png')}" alt="Yalla Wear"></div>
            <div><div class="brand-title">YALLA STOCK</div><div class="brand-sub">Yalla Wear · stock & sales</div></div>
          </div>
          <div class="top-actions">
            <span class="user-pill">${esc(S.me)}</span>
            <button class="icon-btn todo-btn ${S.view === 'todo' ? 'on' : ''}" id="btn-todo" title="To do" aria-label="To do">${icon.check}${myOpen() ? `<span class="badge">${myOpen()}</span>` : ''}</button>
            <button class="icon-btn" id="btn-settings" title="Settings" aria-label="Settings">${icon.gear}</button>
            <button class="icon-btn" id="btn-logout" title="Log out" aria-label="Log out">${icon.out}</button>
          </div>
        </header>
        ${S.defaultPasswords ? '<div class="pw-warn">⚠️ Still using the test passwords. Set <b>USERS</b> in Coolify before sharing the link.</div>' : ''}
        <main id="view"></main>
      </div>
      <nav class="tabs">
        <button class="tab ${S.view === 'stock' ? 'active' : ''}" data-view="stock">${icon.grid}<span class="lbl">Stock</span>${alertCount ? `<span class="badge">${alertCount}</span>` : ''}</button>
        <button class="tab tab-sell" id="btn-sell">${icon.plus}<span class="lbl">New sale</span></button>
        <button class="tab ${S.view === 'sales' ? 'active' : ''}" data-view="sales">${icon.receipt}<span class="lbl">Sales</span></button>
        <button class="tab ${S.view === 'clients' ? 'active' : ''}" data-view="clients">${icon.users}<span class="lbl">Clients</span></button>
        <button class="tab ${S.view === 'wholesale' ? 'active' : ''}" data-view="wholesale" aria-label="Wholesale">${icon.store}<span class="lbl">Wholesale</span>${S.data.stats.ws_pending ? `<span class="badge">${S.data.stats.ws_pending}</span>` : ''}</button>
        <button class="tab ${S.view === 'finance' ? 'active' : ''}" data-view="finance">${icon.chart}<span class="lbl">Finance</span></button>
      </nav>`;
    $$('[data-view]').forEach((b) => (b.onclick = () => {
      if (S.view !== b.dataset.view) { S.enter = true; window.scrollTo(0, 0); }
      S.view = b.dataset.view; renderShell();
    }));
    $('#btn-sell').onclick = () => openNewSale();
    $('#btn-todo').onclick = () => { if (S.view !== 'todo') { S.enter = true; window.scrollTo(0, 0); S.todo = null; } S.view = 'todo'; renderShell(); };
    $('#btn-settings').onclick = openSettings;
    $('#btn-logout').onclick = async () => { await api('/api/logout', { body: {} }).catch(() => {}); S.me = null; renderLogin(); };
    if (S.view === 'stock') renderStock(); else if (S.view === 'clients') renderClients(); else if (S.view === 'wholesale') renderWholesale(); else if (S.view === 'todo') renderTodo(); else if (S.view === 'finance') renderFinance(); else renderSales();
    if (S.enter) { S.enter = false; $('#view').classList.add('enter'); countUp($('#view')); }
  }

  function refreshView(flash = []) {
    renderShell();
    if (S.view === 'stock' && flash.length) renderStock(flash);
  }

  // ---------- STOCK VIEW ----------
  function renderStock(flashKeys = []) {
    const { stats } = S.data;
    const pid = currentPid();
    const a = alerts();
    const best = stats.best_seller;
    const plist = products();

    const kpis = `${stats.shop_orders_new ? `<button class="so-banner" data-shop-orders><span class="sob-ic">🛍️</span>
        <span class="sob-t"><b>${stats.shop_orders_new} new catalog order${stats.shop_orders_new === 1 ? '' : 's'}</b><small>From your online shop — tap to make the sale</small></span>${icon.chevron}</button>` : ''}
      ${stats.back_ready ? `<button class="so-banner bk" data-back-list><span class="sob-ic">🔔</span>
        <span class="sob-t"><b>${stats.back_ready} client${stats.back_ready === 1 ? ' is' : 's are'} waiting for a size that’s back</b><small>Tap to tell them on WhatsApp</small></span>${icon.chevron}</button>` : ''}
      <section class="kpis">
        <div class="kpi accent"><div class="kpi-label">In stock</div><div class="kpi-value num"><span data-count="${stats.in_stock}">${fmt(stats.in_stock)}</span><small>pcs</small></div><div class="kpi-foot">${plist.length} product${plist.length === 1 ? '' : 's'}</div></div>
        <div class="kpi"><div class="kpi-label">Sold this month</div><div class="kpi-value num"><span data-count="${stats.month_pieces}">${fmt(stats.month_pieces)}</span><small>pcs</small></div><div class="kpi-foot">${best ? `Top: ${esc(multi() ? best.product + ' ' : '')}${esc(best.color)} ${esc(best.size)} (${best.n})` : `${stats.month_sales} sales`}</div></div>
        <div class="kpi"><div class="kpi-label">Revenue this month</div><div class="kpi-value num"><span data-count="${stats.month_revenue}">${fmt(stats.month_revenue)}</span><small>${esc(cur())}</small></div><div class="kpi-foot">${stats.month_sales} sale${stats.month_sales === 1 ? '' : 's'}</div></div>
      </section>${moneyBox(stats)}`;

    const tabs = `
      <div class="prod-tabs" role="tablist">
        ${plist.map((p) => `<button class="prod-tab ${p.id === pid ? 'on' : ''}" data-pid="${p.id}" role="tab"><span class="pn">${esc(p.name)}</span><span class="pc num">${totalOf(p.id)}</span></button>`).join('')}
        <button class="prod-tab add" id="btn-add-product">${icon.plus}<span class="pn">Product</span></button>
      </div>`;

    if (!pid) {
      $('#view').innerHTML = kpis + tabs + `<div class="empty"><div class="em-ic">${icon.box}</div><b>No products yet</b>Add your first product — hoodies, t-shirts, shorts…<div style="margin-top:14px"><button class="btn primary" id="btn-first-product">${icon.plus}Add product</button></div></div>`;
      $('#btn-add-product').onclick = () => openProductEditor();
      $('#btn-first-product').onclick = () => openProductEditor();
      wireMoneyBox();
      return;
    }

    const p = productById(pid);
    const colors = colorsOf(pid), sizes = sizesOf(pid);
    const colTotals = colors.map((c) => sizes.reduce((t, s) => t + qtyOf(c.id, s.id), 0));
    const total = totalOf(pid);
    const chip = (x) => `<span class="alert-chip"><i class="sw" style="background:${esc(x.c.hex)}"></i>${esc(x.label)} · <b>${x.q === 1 ? '1 left' : x.q + ' left'}</b></span>`;
    const hiChip = (x) => `<span class="alert-chip"><i class="sw" style="background:${esc(x.c.hex)}"></i>${esc(x.label)} · <b>${x.q} in stock</b></span>`;

    const grid = colors.length && sizes.length ? `
      <div class="grid-wrap">
        <table class="stock">
          <colgroup><col class="c-size">${colors.map(() => '<col>').join('')}<col class="c-total"></colgroup>
          <thead><tr><th></th>${colors.map((c) => `<th><div class="col-head"><i class="sw" style="background:${esc(c.hex)}"></i>${esc(innerWidth < 460 ? shortName(c.name) : c.name)}</div></th>`).join('')}<th class="tcol-head">Total</th></tr></thead>
          <tbody>
            ${sizes.map((s) => `<tr><th>${esc(s.name === 'ONE SIZE' ? '1SZ' : s.name)}</th>${colors.map((c) => {
              const q = qtyOf(c.id, s.id);
              const st = statusOf(q);
              const key = `${c.id}:${s.id}`;
              const tag = st === 'low' ? 'low' : st === 'high' ? 'push' : '';
              return `<td><button class="cell num ${st} ${flashKeys.includes(key) ? 'flash' : ''}" data-c="${c.id}" data-s="${s.id}" aria-label="${esc(c.name)} ${esc(s.name)}: ${q}">${q}${tag ? `<span class="tag">${tag}</span>` : ''}</button></td>`;
            }).join('')}<td class="total-col num">${colors.reduce((t, c) => t + qtyOf(c.id, s.id), 0)}</td></tr>`).join('')}
          </tbody>
          <tfoot><tr><th></th>${colTotals.map((t) => `<td class="num">${t}</td>`).join('')}<td class="grand num">${total}</td></tr></tfoot>
        </table>
      </div>
      <div class="legend">
        <span><i style="background:var(--red-soft);border:1px solid var(--red)"></i>${S.data.settings.low_threshold} or less left</span>
        <span><i style="background:var(--amber-soft);border:1px solid var(--amber)"></i>${S.data.settings.high_threshold}+ in stock — push it</span>
        <span><i style="background:var(--bg-2);border:1px solid var(--line-2)"></i>Tap a box to sell or fix the count</span>
      </div>` : `<div class="empty"><b>${esc(p.name)} has no ${!colors.length ? 'colors' : 'sizes'} yet</b>Add them and the stock grid appears.<div style="margin-top:14px"><button class="btn primary" data-edit-product>${icon.edit}Add colors & sizes</button></div></div>`;

    $('#view').innerHTML = kpis + tabs + `
      <div class="prod-head">
        <div class="ph-main">
          <div class="ph-name">${esc(p.name)}${p.name_ar ? ` <span class="ar">${esc(p.name_ar)}</span>` : ''}</div>
          <div class="ph-meta"><span class="num">${money(p.price)}</span> · ${p.printable ? `print +${fmt(p.print_front)} / +${fmt(p.print_front_back)}` : 'no printing'} · <span class="num">${total}</span> pcs</div>
          <div class="ph-meta">${p.cost == null ? '<button class="link-btn sm" data-edit-product>Add your cost to see profit</button>'
            : `Cost <span class="num">${inCur(p.cost, p.cost_currency)}</span>${pieceCost(p) != null ? ` · you make <b class="num ${p.price - pieceCost(p) < 0 ? 'neg' : 'pos'}">${signed(p.price - pieceCost(p))}</b> a piece` : ' · <span class="warn-text">set the $ rate in Finance</span>'}`}</div>
        </div>
        <button class="btn sm" data-edit-product>${icon.edit}Edit</button>
      </div>
      ${grid}
      <div class="section-head stock-head">
        <div class="section-title">Alerts</div>
        <div class="section-actions">
          <button class="btn sm" id="btn-history">${icon.clock}History</button>
          <button class="btn sm plan-btn" id="btn-plan">📋 What to order${stats.restock_now ? `<span class="badge">${stats.restock_now}</span>` : ''}</button>
          <button class="btn sm primary" id="btn-restock">${icon.box}Restock</button>
        </div>
      </div>
      <section class="alerts">
        <div class="alert-col low"><h4><span class="dot"></span>Running out</h4><div class="alert-list">
          ${a.low.length || a.out.length ? a.low.map(chip).join('') + (a.out.length ? `<span class="alert-chip out">Sold out · <b>${a.out.map((x) => esc(x.label)).join(', ')}</b></span>` : '') : '<div class="alert-empty">Nothing running out. 👌</div>'}
        </div></div>
        <div class="alert-col high"><h4><span class="dot"></span>Too many — push sales</h4><div class="alert-list">
          ${a.high.length ? a.high.map(hiChip).join('') : '<div class="alert-empty">No piles building up.</div>'}
        </div></div>
      </section>`;

    wireMoneyBox();
    $$('.prod-tab[data-pid]').forEach((b) => (b.onclick = () => { S.pid = +b.dataset.pid; renderStock(); }));
    $('#btn-add-product').onclick = () => openProductEditor();
    $$('[data-edit-product]').forEach((b) => (b.onclick = () => openProductEditor(pid)));
    $$('.cell').forEach((b) => (b.onclick = () => openCellActions(Number(b.dataset.c), Number(b.dataset.s))));
    $('#btn-restock').onclick = () => openRestock(pid);
    $('#btn-history').onclick = openHistory;
    $('#btn-plan').onclick = () => openRestockPlan();
    const on = $('.prod-tab.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  // ---------- money box: paid vs not paid ----------
  const daysAgo = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
  const ageLabel = (d) => (d === 0 ? 'today' : d === 1 ? '1 day' : `${d} days`);
  function moneyBox(stats) {
    const paid = stats.month_paid_amount || 0, owed = stats.unpaid_amount || 0;
    const sum = paid + owed;
    const pct = sum ? Math.round((paid / sum) * 100) : 100;
    const oldest = stats.unpaid_oldest || [];
    const mood = !owed ? 'all-clear' : pct >= 75 ? 'good' : pct >= 40 ? 'mid' : 'bad';
    return `
      <section class="money ${mood}" aria-label="Paid and not paid">
        <div class="money-head">
          <div class="kpi-label">Paid vs not paid</div>
          <div class="money-pct"><b class="num">${pct}%</b> in hand</div>
        </div>
        <div class="money-sides">
          <button class="money-side paid" data-money="paid">
            <span class="ms-top"><i class="ms-dot"></i>Paid <em>this month</em></span>
            <span class="ms-val num"><span data-count="${paid}">${fmt(paid)}</span><small>${esc(cur())}</small></span>
            <span class="ms-foot">${stats.month_paid_count} sale${stats.month_paid_count === 1 ? '' : 's'} paid ${icon.chevron}</span>
          </button>
          <button class="money-side unpaid" data-money="unpaid">
            <span class="ms-top"><i class="ms-dot"></i>Not paid <em>waiting</em></span>
            <span class="ms-val num"><span data-count="${owed}">${fmt(owed)}</span><small>${esc(cur())}</small></span>
            <span class="ms-foot">${stats.unpaid_count ? `${stats.unpaid_count} sale${stats.unpaid_count === 1 ? '' : 's'} to collect` : 'Nothing to collect'} ${icon.chevron}</span>
          </button>
        </div>
        <div class="money-bar" role="img" aria-label="${pct}% paid"><i class="mb-paid" style="width:${pct}%"></i><i class="mb-unpaid" style="width:${100 - pct}%"></i></div>
        ${owed ? `<div class="money-chase">
          <span class="mc-lbl">Collect first</span>
          ${oldest.map((o) => { const d = daysAgo(o.created_at); return `<button class="mc-chip ${d >= 7 ? 'late' : ''}" data-chase="${o.id}"><span class="mc-who" dir="auto">${esc(o.customer_name)}</span><b class="num">${fmt(o.total)}</b><span class="mc-age">${ageLabel(d)}</span></button>`; }).join('')}
        </div>` : `<div class="money-clear">🎉 Everyone has paid — nothing to chase.</div>`}
      </section>`;
  }
  function wireMoneyBox() {
    $$('[data-money]').forEach((b) => (b.onclick = () => {
      if (b.dataset.money === 'unpaid') return openOwed();
      S.salesStatus = b.dataset.money; S.salesQ = ''; S.sales = []; S.enter = true; S.view = 'sales';
      window.scrollTo(0, 0); renderShell();
    }));
    $$('[data-chase]').forEach((b) => (b.onclick = () => openSaleDetail(+b.dataset.chase).catch((e) => toast('err', e.message))));
    $$('[data-shop-orders]').forEach((b) => (b.onclick = () => openShopOrders()));
    $$('[data-back-list]').forEach((b) => (b.onclick = () => openBackRequests()));
  }

  function openCellActions(cid, sid) {
    const c = colorById(cid), s = sizeById(sid), p = productById(c.product_id), q = qtyOf(cid, sid);
    const sh = openSheet(`${sheetHead(`${esc(c.name)} · ${esc(s.name)}`)}
      <p class="muted" style="margin:-8px 0 12px">${esc(p.name)}</p>
      <div class="card" style="display:flex;align-items:center;gap:14px;margin-bottom:14px">
        <div style="width:54px;height:54px;border-radius:14px;background:${esc(c.hex)};border:1px solid var(--line-2)"></div>
        <div><div class="kpi-label">In stock</div><div class="kpi-value num" style="margin:0">${q}</div></div>
      </div>
      ${(S.data.stats.back_waiting || {})[`${cid}:${sid}`] ? `<button class="bk-hint" data-back-hint>🔔 ${S.data.stats.back_waiting[`${cid}:${sid}`]} client${S.data.stats.back_waiting[`${cid}:${sid}`] === 1 ? '' : 's'} asked to hear when this is back ${icon.chevron}</button>` : ''}
      <button class="btn primary block" data-sell ${q ? '' : 'disabled'}>${icon.plus}Sell this one</button>
      <div style="height:14px"></div>
      <div class="label" style="margin-bottom:8px">Fix the count (after a manual check)</div>
      <div class="row"><input class="input num" type="number" min="0" inputmode="numeric" value="${q}" data-set /><button class="btn" data-save style="flex:0 0 auto">Save count</button></div>`);
    $('[data-sell]', sh).onclick = () => { closeSheet(); openNewSale({ product_id: p.id, color_id: cid, size_id: sid }); };
    const bh = $('[data-back-hint]', sh); if (bh) bh.onclick = () => openBackRequests();
    $('[data-save]', sh).onclick = (ev) => busy(ev.currentTarget, async () => {
      const raw = $('[data-set]', sh).value.trim();
      const n = Number(raw);
      if (raw === '' || !Number.isInteger(n) || n < 0) { $('[data-set]', sh).focus(); return toast('err', 'Type the real count', 'A whole number, 0 or more'); }
      if (n === q) return closeSheet();
      try {
        const r = await api('/api/stock/set', { body: { color_id: cid, size_id: sid, qty: n } });
        S.data = r.state; closeSheet(); refreshView([`${cid}:${sid}`]);
        const label = labelOf(cid, sid);
        undoable('Count updated', `${label}: ${q} → ${n}`, async () => {
          const u = await api('/api/stock/undo', { body: { items: [{ color_id: cid, size_id: sid, delta: q - n }], note: 'Undo count fix' } });
          S.data = u.state; refreshView([`${cid}:${sid}`]); toast('ok', 'Undone', `${label} is back to ${qtyOf(cid, sid)}`);
        });
      } catch (e) { toast('err', e.message); }
    });
  }

  // ---------- PRODUCT EDITOR (add / edit / remove products, colors, sizes) ----------
  function openProductEditor(pid = null) {
    const p = pid ? productById(pid) : null;
    const E = p ? {
      name: p.name, name_ar: p.name_ar, price: p.price, printable: !!p.printable, print_front: p.print_front, print_front_back: p.print_front_back,
      cost_currency: p.cost_currency || 'SYP', cost: fromMinor(p.cost, p.cost_currency),
      print_front_cost: p.print_front_cost ? fromMinor(p.print_front_cost, p.cost_currency) : '',
      print_front_back_cost: p.print_front_back_cost ? fromMinor(p.print_front_back_cost, p.cost_currency) : '',
      colors: colorsOf(pid).map((c) => ({ id: c.id, name: c.name, name_ar: c.name_ar, hex: c.hex })),
      sizes: sizesOf(pid).map((s) => ({ id: s.id, name: s.name })),
      wholesale_price: p.wholesale_price || '', wholesale_min: p.wholesale_min || 1,
    } : { name: '', name_ar: '', price: '', printable: true, print_front: 30000, print_front_back: 50000, wholesale_price: '', wholesale_min: 1,
      cost_currency: 'SYP', cost: '', print_front_cost: '', print_front_back_cost: '', colors: [], sizes: [] };

    const sh = openSheet(`${sheetHead(p ? 'Edit product' : 'New product')}
      <div class="row stack-sm">
        <div class="field"><label>Product name</label><input class="input" data-f="name" placeholder="e.g. T-shirt, Shorts" value="${esc(E.name)}" /></div>
        <div class="field"><label>Arabic name (receipt)</label><input class="input ar" dir="rtl" data-f="name_ar" placeholder="مثلاً تيشيرت" value="${esc(E.name_ar)}" /></div>
      </div>
      <div class="field"><label>Price per piece (${esc(cur())})</label><input class="input num" type="number" min="0" inputmode="numeric" data-f="price" placeholder="e.g. 90000" value="${esc(E.price)}" /></div>
      <div class="row">
        <div class="field"><label>Wholesale price (empty = not sold wholesale)</label><input class="input num" type="number" min="0" inputmode="numeric" data-f="wholesale_price" placeholder="e.g. 90000" value="${esc(E.wholesale_price)}" /></div>
        <div class="field" style="flex:0 0 120px"><label>Least pieces</label><input class="input num" type="number" min="1" inputmode="numeric" data-f="wholesale_min" value="${esc(E.wholesale_min)}" /></div>
      </div>
      <label class="switch" style="margin-bottom:12px"><span>Can be printed on</span><input type="checkbox" data-f="printable" ${E.printable ? 'checked' : ''} /></label>
      <div class="row" data-print-row ${E.printable ? '' : 'hidden'}>
        <div class="field"><label>Front print +</label><input class="input num" type="number" min="0" inputmode="numeric" data-f="print_front" value="${esc(E.print_front)}" /></div>
        <div class="field"><label>Front + back +</label><input class="input num" type="number" min="0" inputmode="numeric" data-f="print_front_back" value="${esc(E.print_front_back)}" /></div>
      </div>

      <div class="ed-block cost-block">
        <div class="ed-head"><span class="label">Your cost — what one piece costs you</span></div>
        <div class="row" style="align-items:flex-end">
          <div class="field"><label>Cost per piece</label><input class="input num" type="number" min="0" step="any" inputmode="decimal" data-f="cost" placeholder="Not set" value="${esc(E.cost)}" /></div>
          <div class="field" style="flex:0 0 132px"><label>Paid in</label><div class="seg" data-costcur>
            <button type="button" data-v="SYP" class="${E.cost_currency === 'SYP' ? 'on' : ''}">SYP</button><button type="button" data-v="USD" class="${E.cost_currency === 'USD' ? 'on' : ''}">USD $</button></div></div>
        </div>
        <div class="row" data-printcost-row ${E.printable ? '' : 'hidden'}>
          <div class="field"><label>Front print costs you</label><input class="input num" type="number" min="0" step="any" inputmode="decimal" data-f="print_front_cost" placeholder="0" value="${esc(E.print_front_cost)}" /></div>
          <div class="field"><label>Front + back costs you</label><input class="input num" type="number" min="0" step="any" inputmode="decimal" data-f="print_front_back_cost" placeholder="0" value="${esc(E.print_front_back_cost)}" /></div>
        </div>
        <div class="profit-hint" data-profit-hint></div>
      </div>

      <div class="ed-block">
        <div class="ed-head"><span class="label">Colors</span><span class="muted" data-ccount></span></div>
        <div class="color-rows" data-colors></div>
        <div class="label" style="margin:12px 0 8px">Tap to add</div>
        <div class="chips preset-chips" data-cpresets></div>
        <button class="btn sm" data-add-custom-color style="margin-top:10px">${icon.plus}Custom color</button>
      </div>

      <div class="ed-block">
        <div class="ed-head"><span class="label">Sizes</span><span class="muted" data-scount></span></div>
        <div class="chips" data-sizes></div>
        <div class="label" style="margin:12px 0 8px">Tap to add</div>
        <div class="chips preset-chips" data-spresets></div>
        <div class="row" style="margin-top:10px"><input class="input" data-size-custom placeholder="Other size (e.g. 38, 10Y)" autocapitalize="characters" /><button class="btn" data-add-size style="flex:0 0 auto">Add</button></div>
      </div>

      ${p ? `<button class="btn block" data-photos style="margin-bottom:10px">📸 Photos & online catalog</button>` : '<p class="muted" style="font-size:12px;margin:0 0 10px">After you create it, add photos for the online catalog from this screen.</p>'}
      <button class="btn primary block" data-save>${p ? 'Save changes' : 'Create product'}</button>
      ${p ? `<button class="btn danger block" data-archive style="margin-top:10px">Remove ${esc(p.name)}</button>
        <p class="muted" style="font-size:12px;text-align:center;margin:8px 0 0">Removing hides it from stock and new sales. Old sales and receipts stay. You can restore it from Settings.</p>` : ''}`, { wide: true });

    $$('[data-f]', sh).forEach((i) => {
      i.oninput = i.onchange = () => {
        E[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.value;
        if (i.dataset.f === 'printable') { $('[data-print-row]', sh).hidden = !i.checked; $('[data-printcost-row]', sh).hidden = !i.checked; }
        paintProfit();
      };
    });
    $$('[data-costcur] button', sh).forEach((b) => (b.onclick = () => {
      E.cost_currency = b.dataset.v;
      $$('[data-costcur] button', sh).forEach((x) => x.classList.toggle('on', x === b));
      paintProfit();
    }));
    // live "you make X per piece" under the cost
    function paintProfit() {
      const el = $('[data-profit-hint]', sh);
      const c = E.cost_currency;
      const cost = toMinor(E.cost, c);
      if (cost == null) { el.innerHTML = '<span class="muted">Add the cost and Finance can show your profit. You can leave it empty for now.</span>'; return; }
      const fake = { cost, cost_currency: c, print_front_cost: toMinor(E.print_front_cost, c) || 0, print_front_back_cost: toMinor(E.print_front_back_cost, c) || 0 };
      const each = pieceCost(fake);
      if (each == null) { el.innerHTML = '<span class="warn-text">Set the dollar rate (Finance → $ rate) to see the profit in SYP.</span>'; return; }
      const price = Number(E.price) || 0;
      const line = (label, sell, costSyp) => {
        const prof = sell - costSyp;
        return `<div class="ph-line"><span>${label}</span><span class="num">${fmt(sell)} − ${fmt(costSyp)} = <b class="${prof < 0 ? 'neg' : 'pos'}">${signed(prof)}</b>${sell > 0 ? ` <small>(${pct(prof / sell)})</small>` : ''}</span></div>`;
      };
      el.innerHTML = `<div class="label" style="margin-bottom:6px">You make per piece (${esc(cur())})</div>${line('No print', price, each)}${E.printable ? line('Front print', price + (Number(E.print_front) || 0), pieceCost(fake, 'front')) + line('Front + back', price + (Number(E.print_front_back) || 0), pieceCost(fake, 'front_back')) : ''}${c === 'USD' ? `<div class="muted" style="font-size:12px;margin-top:4px">At today's rate $1 = ${fmt(usdRate())} ${esc(cur())}</div>` : ''}`;
    }
    paintProfit();

    function paintColors(focusLast = false) {
      $('[data-colors]', sh).innerHTML = E.colors.length ? E.colors.map((c, i) => `
        <div class="color-row">
          <label class="swatch-pick" style="background:${esc(c.hex)}"><input type="color" value="${esc(c.hex)}" data-ci="${i}" data-k="hex" aria-label="Pick color"></label>
          <input class="input" value="${esc(c.name)}" data-ci="${i}" data-k="name" placeholder="Name" />
          <input class="input ar" dir="rtl" value="${esc(c.name_ar)}" data-ci="${i}" data-k="name_ar" placeholder="عربي" />
          <button class="x" data-crm="${i}" aria-label="Remove ${esc(c.name)}">×</button>
        </div>`).join('') : '<div class="muted" style="font-size:13px">No colors yet — tap one below.</div>';
      $('[data-ccount]', sh).textContent = E.colors.length ? `${E.colors.length}` : '';
      $$('[data-ci]', sh).forEach((inp) => (inp.oninput = () => {
        const c = E.colors[+inp.dataset.ci];
        c[inp.dataset.k] = inp.value;
        if (inp.dataset.k === 'hex') inp.parentElement.style.background = inp.value;
      }));
      $$('[data-crm]', sh).forEach((b) => (b.onclick = () => { E.colors.splice(+b.dataset.crm, 1); paintColors(); }));
      const have = new Set(E.colors.map((c) => c.name.trim().toLowerCase()));
      $('[data-cpresets]', sh).innerHTML = COLOR_PRESETS.filter(([n]) => !have.has(n.toLowerCase())).map(([n, ar, hex]) =>
        `<button class="chip sm" data-cp="${esc(n)}"><i class="sw" style="background:${hex}"></i>${esc(n)}</button>`).join('') || '<span class="muted" style="font-size:13px">All presets added.</span>';
      $$('[data-cp]', sh).forEach((b) => (b.onclick = () => {
        const [n, ar, hex] = COLOR_PRESETS.find(([x]) => x === b.dataset.cp);
        E.colors.push({ name: n, name_ar: ar, hex }); paintColors();
      }));
      if (focusLast) { const ins = $$('.color-row input[data-k="name"]', sh); ins[ins.length - 1]?.focus(); }
    }
    function paintSizes() {
      $('[data-sizes]', sh).innerHTML = E.sizes.length ? E.sizes.map((s, i) => `<span class="chip size-tag">${esc(s.name)}<button class="x" data-srm="${i}" aria-label="Remove size ${esc(s.name)}">×</button></span>`).join('') : '<div class="muted" style="font-size:13px">No sizes yet — tap one below.</div>';
      $('[data-scount]', sh).textContent = E.sizes.length ? `${E.sizes.length}` : '';
      $$('[data-srm]', sh).forEach((b) => (b.onclick = () => { E.sizes.splice(+b.dataset.srm, 1); paintSizes(); }));
      const have = new Set(E.sizes.map((s) => s.name.toUpperCase()));
      $('[data-spresets]', sh).innerHTML = SIZE_PRESETS.filter((n) => !have.has(n)).map((n) => `<button class="chip sm" data-sp="${n}">${n === 'ONE SIZE' ? 'One size' : n}</button>`).join('');
      $$('[data-sp]', sh).forEach((b) => (b.onclick = () => { addSize(b.dataset.sp); }));
    }
    const ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', 'XXXL', '4XL', '5XL'];
    function addSize(raw) {
      const n = String(raw || '').trim().toUpperCase();
      if (!n) return;
      if (E.sizes.some((s) => s.name.toUpperCase() === n)) return toast('err', `${n} is already added`);
      E.sizes.push({ name: n });
      E.sizes.sort((a, b) => { const ia = ORDER.indexOf(a.name), ib = ORDER.indexOf(b.name); return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib); });
      paintSizes();
    }
    $('[data-add-custom-color]', sh).onclick = () => { E.colors.push({ name: '', name_ar: '', hex: '#888888' }); paintColors(true); };
    $('[data-add-size]', sh).onclick = () => { addSize($('[data-size-custom]', sh).value); $('[data-size-custom]', sh).value = ''; };
    $('[data-size-custom]', sh).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('[data-add-size]', sh).click(); } };
    paintColors(); paintSizes();

    $('[data-save]', sh).onclick = async (e) => {
      if (!String(E.name).trim()) { $('[data-f="name"]', sh).focus(); return toast('err', 'Give the product a name'); }
      if (E.price === '' || Number(E.price) < 0) { $('[data-f="price"]', sh).focus(); return toast('err', 'Set the price'); }
      if (E.colors.some((c) => !c.name.trim())) return toast('err', 'One of the colors has no name');
      // warn if removed colors/sizes still hold stock
      if (p) {
        const keptC = new Set(E.colors.filter((c) => c.id).map((c) => c.id));
        const keptS = new Set(E.sizes.filter((s) => s.id).map((s) => s.id));
        let hidden = 0;
        for (const c of colorsOf(pid)) for (const s of sizesOf(pid)) if (!keptC.has(c.id) || !keptS.has(s.id)) hidden += qtyOf(c.id, s.id);
        if (hidden > 0) {
          const ok = await confirmSheet('Hide stock?', `The colors/sizes you removed still have ${hidden} piece${hidden === 1 ? '' : 's'} in stock. They will be hidden from the grid (you can add them back later and the count returns).`, 'Yes, save', true);
          if (!ok) return;
        }
      }
      if (String(E.cost).trim() !== '' && (toMinor(E.cost, E.cost_currency) == null || Number(E.cost) < 0)) { $('[data-f="cost"]', sh).focus(); return toast('err', 'The cost must be a number'); }
      const body = { ...E, price: Number(E.price) || 0, print_front: Number(E.print_front) || 0, print_front_back: Number(E.print_front_back) || 0,
        wholesale_price: Number(E.wholesale_price) || 0, wholesale_min: Math.max(1, Number(E.wholesale_min) || 1),
        cost: toMinor(E.cost, E.cost_currency), print_front_cost: Math.max(0, toMinor(E.print_front_cost, E.cost_currency) || 0),
        print_front_back_cost: Math.max(0, toMinor(E.print_front_back_cost, E.cost_currency) || 0) };
      e.target.disabled = true;
      try {
        const r = p ? await api(`/api/products/${pid}`, { method: 'PUT', body }) : await api('/api/products', { body });
        S.data = r.state;
        if (!p) S.pid = r.product_id;
        closeSheet(); refreshView();
        toast('ok', p ? 'Product saved' : `${E.name} added`, p ? '' : 'Now add the pieces you have');
        if (!p && E.colors.length && E.sizes.length) setTimeout(() => openRestock(r.product_id, true), 350);
      } catch (err) { toast('err', 'Could not save', err.message); e.target.disabled = false; }
    };
    const ph = $('[data-photos]', sh);
    if (ph) ph.onclick = () => openCatalogProduct(pid);
    const arch = $('[data-archive]', sh);
    if (arch) arch.onclick = async () => {
      const pcs = totalOf(pid);
      const ok = await confirmSheet(`Remove ${p.name}?`, `${pcs ? `${pcs} pieces in stock will be hidden. ` : ''}Old sales and receipts are kept. You can restore it any time from Settings.`, 'Yes, remove', true);
      if (!ok) return;
      try {
        const r = await api(`/api/products/${pid}/archive`, { body: { archived: true } });
        S.data = r.state; S.pid = null; closeSheet(); refreshView();
        undoable(`${p.name} removed`, 'Old sales and receipts are kept', async () => {
          const u = await api(`/api/products/${pid}/archive`, { body: { archived: false } });
          S.data = u.state; S.pid = pid; refreshView(); toast('ok', `${p.name} is back`);
        });
      } catch (err) { toast('err', err.message); }
    };
  }

  // ---------- RESTOCK ----------
  function openRestock(pid, opening = false, prefill = null) {
    pid = pid || currentPid();
    if (!pid) return toast('err', 'Add a product first');
    const rc = { cur: productById(pid).cost_currency || 'SYP', by: 'none' };
    const render = () => {
      const p = productById(pid), colors = colorsOf(pid), sizes = sizesOf(pid);
      return `${sheetHead(opening ? 'Opening stock' : 'Restock')}
        ${products().length > 1 && !opening ? `<div class="chips" style="margin:-4px 0 12px">${products().map((x) => `<button class="chip ${x.id === pid ? 'on' : ''}" data-rp="${x.id}">${esc(x.name)}</button>`).join('')}</div>` : ''}
        <p class="muted" style="margin:-4px 0 12px;font-size:14px">${esc(p.name)} — type how many <b>new</b> pieces arrived. Empty = none.</p>
        ${colors.length && sizes.length ? `<div style="overflow-x:auto"><table class="restock-grid">
          <thead><tr><th></th>${colors.map((c) => `<th><i class="sw" style="background:${esc(c.hex)}"></i>${esc(shortName(c.name))}</th>`).join('')}</tr></thead>
          <tbody>${sizes.map((s) => `<tr><th>${esc(s.name === 'ONE SIZE' ? '1SZ' : s.name)}</th>${colors.map((c) => `<td><input type="number" min="0" inputmode="numeric" placeholder="·" data-c="${c.id}" data-s="${s.id}" value="${prefill && prefill[`${c.id}:${s.id}`] ? prefill[`${c.id}:${s.id}`] : ''}"></td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>
        <div class="ed-block cost-block" style="margin-top:14px">
          <div class="ed-head"><span class="label">Cost per piece of this batch (optional)</span></div>
          <div class="row" style="align-items:flex-end">
            <div class="field"><label>Cost per piece</label><input class="input num" type="number" min="0" step="any" inputmode="decimal" data-rcost
              placeholder="${p.cost != null ? 'Same as before: ' + esc(inCur(p.cost, p.cost_currency)) : 'Not set'}" /></div>
            <div class="field" style="flex:0 0 132px"><label>Paid in</label><div class="seg" data-rcur>
              <button type="button" data-v="SYP" class="${rc.cur === 'SYP' ? 'on' : ''}">SYP</button><button type="button" data-v="USD" class="${rc.cur === 'USD' ? 'on' : ''}">USD $</button></div></div>
          </div>
          <div class="field" data-rrate-row ${rc.cur === 'USD' ? '' : 'hidden'}><label>Dollar rate for this batch ($1 = ? ${esc(cur())})</label>
            <input class="input num" type="number" min="1" inputmode="numeric" data-rrate value="${usdRate() || ''}" placeholder="e.g. 13000" /></div>
          <label class="switch"><span>Save as ${esc(p.name)}'s cost for new sales</span><input type="checkbox" data-rupdate checked /></label>
          <div class="field" style="margin:12px 0 0"><label>Who paid for this batch?</label><div class="chips" data-rby>
            ${[['none', "Don't track"], ...holders().map((h) => [h, holderName(h)])].map(([v, l]) => `<button type="button" class="chip ${rc.by === v ? 'on' : ''}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>
            <div class="hint">Takes pieces × cost out of their cash on the Finance page</div></div>
        </div>
        <div class="field" style="margin-top:14px"><label>Note (optional)</label><input class="input" data-note placeholder="${opening ? 'Opening stock' : 'e.g. new batch from supplier'}" /></div>
        <button class="btn primary block" data-save>Add to stock</button>` : `<div class="empty"><b>No colors or sizes yet</b>Edit the product first.</div>`}
        ${opening ? '<button class="btn ghost block" data-close style="margin-top:10px">Skip for now</button>' : ''}`;
    };
    const sh = openSheet(render(), { wide: true });
    const wire = () => {
      $$('[data-close]', sh).forEach((b) => (b.onclick = () => closeSheet()));
      $$('[data-rp]', sh).forEach((b) => (b.onclick = () => { pid = +b.dataset.rp; rc.cur = productById(pid).cost_currency || 'SYP'; sh.innerHTML = '<div class="sheet-grip"></div>' + render(); wire(); }));
      $$('[data-rcur] button', sh).forEach((b) => (b.onclick = () => {
        rc.cur = b.dataset.v;
        $$('[data-rcur] button', sh).forEach((x) => x.classList.toggle('on', x === b));
        $('[data-rrate-row]', sh).hidden = rc.cur !== 'USD';
      }));
      $$('[data-rby] button', sh).forEach((b) => (b.onclick = () => { rc.by = b.dataset.v; $$('[data-rby] button', sh).forEach((x) => x.classList.toggle('on', x === b)); }));
      const save = $('[data-save]', sh);
      if (!save) return;
      save.onclick = () => busy(save, async () => {
        const items = $$('input[data-c]', sh).filter((i) => Math.round(Number(i.value)) > 0).map((i) => ({ color_id: +i.dataset.c, size_id: +i.dataset.s, qty: Math.round(Number(i.value)) }));
        if (!items.length) return toast('err', 'Nothing to add', 'Type a number in at least one box');
        const rawCost = $('[data-rcost]', sh).value.trim();
        let costAmount = toMinor(rawCost, rc.cur), costCur = rc.cur;
        if (rawCost && (costAmount == null || costAmount < 0)) { $('[data-rcost]', sh).focus(); return toast('err', 'The cost must be a number'); }
        let rate = Math.round(Number($('[data-rrate]', sh).value));
        const prod = productById(pid);
        if (rc.by !== 'none' && costAmount == null) {
          // who paid, but no cost typed: the product's saved cost is what this batch cost
          if (prod.cost == null) { $('[data-rcost]', sh).focus(); return toast('err', 'Type the cost per piece', 'So the app knows how much was paid'); }
          costAmount = prod.cost; costCur = prod.cost_currency || 'SYP'; rate = costCur === 'USD' ? (prod.cost_currency === rc.cur && rate > 0 ? rate : usdRate()) : rate;
        }
        if (costAmount != null && costCur === 'USD' && !(rate > 0)) { $('[data-rrate]', sh).focus(); return toast('err', 'Type the dollar rate', 'How many SYP for $1 when you bought this batch'); }
        try {
          const r = await api('/api/restock', { body: {
            items, note: $('[data-note]', sh).value || (opening ? 'Opening stock' : ''),
            cost_amount: costAmount, cost_currency: costCur, usd_rate: costCur === 'USD' ? rate : null, update_product: $('[data-rupdate]', sh).checked,
            paid_by: rc.by,
          } });
          S.data = r.state; S.pid = pid; closeSheet();
          const total = items.reduce((t, i) => t + i.qty, 0);
          const keys = items.map((i) => `${i.color_id}:${i.size_id}`);
          const pname = productById(pid).name;
          refreshView(keys);
          undoable(`+${total} piece${total === 1 ? '' : 's'} added`, r.purchase_id ? `${pname} · paid by ${holderName(rc.by)}` : pname, async () => {
            const u = await api('/api/stock/undo', { body: { items: items.map((i) => ({ color_id: i.color_id, size_id: i.size_id, delta: -i.qty })), note: 'Undo restock' } });
            if (r.purchase_id) await api(`/api/cash-moves/${r.purchase_id}/delete`, { body: {} });
            S.data = u.state; refreshView(keys); toast('ok', 'Restock undone', `${total} piece${total === 1 ? '' : 's'} taken back out · ${pname}`);
          });
        } catch (e) { toast('err', e.message); }
      });
    };
    wire();
  }

  // ---------- HISTORY ----------
  async function openHistory() {
    const sh = openSheet(`${sheetHead('Stock history')}<div data-list>${'<div class="skel sm"></div>'.repeat(6)}</div>`);
    try {
      const { movements } = await api('/api/movements');
      const why = { sale: 'Sold', cancel: 'Sale cancelled — back to stock', restock: 'Restock', adjust: 'Count fixed', opening: 'Opening stock' };
      $('[data-list]', sh).innerHTML = movements.length ? movements.map((m) => `
        <div class="mv"><i class="sw" style="background:${esc(m.hex)}"></i>
          <div class="what">${multi() ? esc(m.product) + ' ' : ''}${esc(m.color)} ${esc(m.size)} — ${m.ws_order_id ? (m.delta < 0 ? 'Wholesale order' : 'Wholesale — back to stock') : esc(why[m.reason])}${m.sale_id ? ` <span class="muted">${invNo(m.sale_id)}</span>` : ''}
            <small>${dateFmt(m.created_at)} · ${esc(m.created_by)}${m.note && m.reason !== 'opening' ? ' · ' + esc(m.note) : ''}</small></div>
          <div class="d num ${m.delta > 0 ? 'plus' : 'minus'}">${m.delta > 0 ? '+' : ''}${m.delta}</div></div>`).join('') : '<p class="muted">No movements yet.</p>';
    } catch (e) { $('[data-list]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  }

  // ---------- NEW SALE ----------
  // New sale, or editing a saved one (preset.edit = the sale): same form, filled in.
  function openNewSale(preset = {}) {
    if (!products().length) return toast('err', 'Add a product first', 'Stock → + Product');
    const E = preset.edit || null;
    const SO = !E && preset.shopOrder ? preset.shopOrder : null; // a catalog order being turned into this sale
    const D = { items: E ? E.items.map((i) => ({
      id: i.id, product_id: i.product_id, color_id: i.color_id, size_id: i.size_id, qty: i.qty, print_type: i.print_type,
      unit_price: i.unit_price, free: !!i.free, saved_print: i.print_type, saved_print_price: i.print_price,
      snap: { product: i.product, color: i.color, size: i.size, hex: i.hex },
    })) : [] };
    let soShort = 0;
    if (SO) {
      // the client keeps the price they saw in the catalog; pieces no longer in stock are left out
      const left = {};
      for (const it of SO.items) {
        const k = `${it.color_id}:${it.size_id}`;
        const pr = productById(it.product_id);
        if (left[k] == null) left[k] = it.gone || !pr || pr.archived ? 0 : qtyOf(it.color_id, it.size_id);
        const q = Math.min(it.qty, left[k]);
        soShort += it.qty - q;
        if (q <= 0) continue;
        left[k] -= q;
        const print = pr.printable ? it.print : 'none';
        D.items.push({ product_id: it.product_id, color_id: it.color_id, size_id: it.size_id, qty: q, print_type: print,
          unit_price: Math.max(0, it.unit - printPriceOf(pr, print)), free: false });
      }
    }
    // pieces this sale already holds count as available while editing it
    const held = {};
    if (E) for (const i of E.items) held[`${i.color_id}:${i.size_id}`] = (held[`${i.color_id}:${i.size_id}`] || 0) + i.qty;
    const firstActive = E && E.items.map((i) => productById(i.product_id)).find((p) => p && !p.archived);
    const startPid = preset.product_id || (firstActive ? firstActive.id : products().length === 1 ? products()[0].id : currentPid());
    const p0 = productById(startPid);
    D.pick = { product_id: startPid, color_id: preset.color_id || null, size_id: preset.size_id || null, qty: 1, print_type: 'none', unit_price: p0 ? p0.price : 0 };
    const wrapDefault = Number(S.data.settings.gift_wrap_price) || 0;
    const G = E ? { on: !!E.gift, to: E.gift_to, message: E.gift_message, hide: !!E.gift_hide_prices, wrapOn: E.gift_wrap > 0, wrap: E.gift_wrap || wrapDefault }
      : { on: false, to: '', message: '', hide: false, wrapOn: false, wrap: wrapDefault };
    const saveLabel = E ? 'Save changes & update receipt' : 'Save sale & make receipt';

    const sh = openSheet(`${sheetHead(E ? `Edit ${invNo(E.id)}` : SO ? `New sale · ${esc(SO.code)}` : 'New sale')}
      ${SO ? `<div class="so-from">🛍️ From catalog order <b>${esc(SO.code)}</b> — check the pieces and the payment, then save.${soShort ? ` <span class="warn">${soShort} piece${soShort === 1 ? ' is' : 's are'} out of stock and left out.</span>` : ''}</div>` : ''}
      <div class="row stack-sm">
        <div class="field"><label>Client name</label><input class="input" data-name placeholder="Who is buying? Type a name or number" autocomplete="off" dir="auto" />
          <div class="hint" data-name-hint></div></div>
        <div class="field"><label>Phone or Instagram</label>
          <div class="contact-input"><span class="ci-icon" data-ci>${icon.phone}</span>
          <input class="input" data-contact placeholder="0944 123 456  or  @username" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" /></div>
          <div class="hint" data-ci-hint>The receipt will be sent here</div></div>
      </div>
      <div class="builder" data-builder></div>
      <div class="cart" data-cart></div>
      <div class="row">
        <div class="field"><label>Discount (${esc(cur())})</label><input class="input num" data-discount type="number" min="0" inputmode="numeric" placeholder="0" value="${E && E.discount ? E.discount : ''}" /></div>
        ${E ? `<div class="field"><label>Payment</label><label class="switch"><span data-paid-lbl>${E.paid ? 'Paid' : 'Not paid yet'}</span><input type="checkbox" data-paid ${E.paid ? 'checked' : ''} /></label>
          ${!E.paid && E.paid_amount > 0 ? `<div class="hint">${fmt(E.paid_amount)} paid so far — switch on if they paid the rest</div>` : ''}</div>`
          : `<div class="field"><label>Payment</label><div class="seg pay-seg"><button type="button" class="on" data-pm="paid">Paid</button><button type="button" data-pm="part">Part</button><button type="button" data-pm="none">Not paid</button></div>
          <input class="input num" data-part type="number" min="1" inputmode="numeric" placeholder="Paid now" hidden style="margin-top:8px" /></div>`}
      </div>
      <div class="gift-box ${G.on ? 'on' : ''}" data-gift-box>
        <label class="switch gift-switch"><span>🎁 This is a gift <small class="ar">هدية</small></span><input type="checkbox" data-g="on" ${G.on ? 'checked' : ''} /></label>
        <div class="gift-fields" data-gift-fields ${G.on ? '' : 'hidden'}>
          <div class="field"><label>Gift for (name on the receipt)</label><input class="input" data-g="to" dir="auto" placeholder="e.g. Lara" value="${esc(G.to)}" maxlength="60" /></div>
          <div class="field"><label>Gift message</label><textarea class="input" data-g="message" dir="auto" rows="2" maxlength="300" placeholder="e.g. Happy birthday! 🖤">${esc(G.message)}</textarea></div>
          <label class="switch" style="margin-bottom:10px"><span>Gift receipt — hide prices</span><input type="checkbox" data-g="hide" ${G.hide ? 'checked' : ''} /></label>
          <div class="row" style="align-items:center">
            <label class="switch" style="flex:1"><span>Gift wrap</span><input type="checkbox" data-g="wrapOn" ${G.wrapOn ? 'checked' : ''} /></label>
            <input class="input num" data-g="wrap" type="number" min="0" inputmode="numeric" style="flex:0 0 130px" value="${G.wrap}" ${G.wrapOn ? '' : 'disabled'} aria-label="Gift wrap price" />
          </div>
        </div>
      </div>
      <div class="field"><label>Note (design, delivery…)</label><input class="input" data-note placeholder="Optional" value="${esc(E ? E.note : '')}" /></div>
      <div class="totals" data-totals></div>
      <button class="btn primary block" data-save>${saveLabel}</button>`, { wide: true });

    const used = (cid, sid) => D.items.filter((i) => i.color_id === cid && i.size_id === sid).reduce((t, i) => t + i.qty, 0);
    const avail = (cid, sid) => qtyOf(cid, sid) + (held[`${cid}:${sid}`] || 0) - used(cid, sid);
    const linePrint = (it) => (it.id && it.print_type === it.saved_print ? it.saved_print_price : printPriceOf(productById(it.product_id), it.print_type));
    const lineUnit = (it) => (it.free ? 0 : it.unit_price + linePrint(it));
    const wrapFee = () => (G.on && G.wrapOn ? Math.max(0, Number(G.wrap) || 0) : 0);

    function renderBuilder() {
      const pk = D.pick;
      const prod = productById(pk.product_id);
      if (pk.color_id && pk.size_id && avail(pk.color_id, pk.size_id) <= 0) pk.size_id = null;
      const maxQ = pk.color_id && pk.size_id ? avail(pk.color_id, pk.size_id) : 0;
      if (pk.qty > maxQ) pk.qty = Math.max(1, maxQ);
      if (!prod.printable) pk.print_type = 'none';
      const unitTotal = pk.unit_price + (pk.back && pk.print_type === pk.back.saved_print ? pk.back.saved_print_price : printPriceOf(prod, pk.print_type));
      $('[data-builder]', sh).innerHTML = `
        ${products().length > 1 ? `<div class="block"><span class="label">Product</span><div class="chips">
          ${products().map((x) => { const t = colorsOf(x.id).reduce((a, c) => a + sizesOf(x.id).reduce((b, s) => b + avail(c.id, s.id), 0), 0);
            return `<button class="chip ${x.id === pk.product_id ? 'on' : ''}" data-prod="${x.id}" ${t ? '' : 'disabled'}>${icon.tag}${esc(x.name)}<span class="cnt">${t}</span></button>`; }).join('')}
        </div></div>` : ''}
        <div class="block"><span class="label">Color</span><div class="chips">
          ${colorsOf(pk.product_id).map((c) => {
            const tot = sizesOf(pk.product_id).reduce((t, s) => t + avail(c.id, s.id), 0);
            return `<button class="chip ${pk.color_id === c.id ? 'on' : ''}" data-color="${c.id}" ${tot ? '' : 'disabled'}><i class="sw" style="background:${esc(c.hex)}"></i>${esc(c.name)}<span class="cnt">${tot}</span></button>`;
          }).join('') || '<span class="muted" style="font-size:13px">No colors for this product yet.</span>'}
        </div></div>
        <div class="block"><span class="label">Size</span><div class="chips">
          ${sizesOf(pk.product_id).map((s) => {
            const a = pk.color_id ? avail(pk.color_id, s.id) : null;
            return `<button class="chip size-chip ${pk.size_id === s.id ? 'on' : ''}" data-size="${s.id}" ${pk.color_id && a > 0 ? '' : 'disabled'}><span class="s">${esc(s.name === 'ONE SIZE' ? '1SZ' : s.name)}</span><span class="cnt">${a == null ? '—' : a === 0 ? 'out' : a + ' left'}</span></button>`;
          }).join('')}
        </div></div>
        ${prod.printable ? `<div class="block"><span class="label">Print</span><div class="seg">
          <button class="${pk.print_type === 'none' ? 'on' : ''}" data-print="none">No print<small>+0</small></button>
          <button class="${pk.print_type === 'front' ? 'on' : ''}" data-print="front">Front<small>+${fmt(prod.print_front)}</small></button>
          <button class="${pk.print_type === 'front_back' ? 'on' : ''}" data-print="front_back">Front + back<small>+${fmt(prod.print_front_back)}</small></button>
        </div></div>` : ''}
        <div class="row" style="align-items:flex-end">
          <div style="flex:0 0 auto"><span class="label" style="display:block;margin-bottom:8px">Qty</span>
            <div class="stepper"><button data-q="-1" aria-label="Less">−</button><span class="num">${pk.qty}</span><button data-q="1" aria-label="More">+</button></div></div>
          <div><span class="label" style="display:block;margin-bottom:8px">${esc(prod.name)} price</span><input class="input num" data-unit type="number" min="0" inputmode="numeric" value="${pk.unit_price}" ${pk.free ? 'disabled' : ''} /></div>
          <div style="flex:0 0 auto"><span class="label" style="display:block;margin-bottom:8px">Free gift</span>
            <button class="chip free-chip ${pk.free ? 'on' : ''}" data-free-pick aria-pressed="${!!pk.free}">🎁 ${pk.free ? 'Free' : 'No'}</button></div>
        </div>
        <button class="btn block" data-add style="margin-top:14px" ${pk.color_id && pk.size_id && maxQ > 0 ? '' : 'disabled'}>${icon.plus}${pk.back ? 'Put back in sale' : 'Add to sale'}${pk.color_id && pk.size_id ? ` · <span class="num">${pk.free ? 'FREE' : fmt(unitTotal * pk.qty)}</span>` : ''}</button>
        ${pk.back ? '<button class="btn sm ghost block" data-drop style="margin-top:8px">Remove this line from the sale</button>' : ''}`;

      $$('[data-prod]', sh).forEach((b) => (b.onclick = () => {
        const np = productById(+b.dataset.prod);
        Object.assign(pk, { product_id: np.id, color_id: null, size_id: null, qty: 1, print_type: 'none', unit_price: np.price });
        renderBuilder();
      }));
      $$('[data-color]', sh).forEach((b) => (b.onclick = () => { pk.color_id = +b.dataset.color; pk.size_id = null; pk.qty = 1; renderBuilder(); }));
      $$('[data-size]', sh).forEach((b) => (b.onclick = () => { pk.size_id = +b.dataset.size; pk.qty = 1; renderBuilder(); }));
      $$('[data-print]', sh).forEach((b) => (b.onclick = () => { pk.print_type = b.dataset.print; renderBuilder(); }));
      $$('[data-q]', sh).forEach((b) => (b.onclick = () => {
        const n = pk.qty + Number(b.dataset.q);
        if (n < 1) return;
        if (n > maxQ) return toast('low', `Only ${maxQ} left`, labelOf(pk.color_id, pk.size_id), 1800);
        pk.qty = n; renderBuilder();
      }));
      const printPart = unitTotal - pk.unit_price;
      $('[data-unit]', sh).oninput = (e) => {
        pk.unit_price = Math.max(0, Number(e.target.value) || 0);
        const n = $('[data-add] .num', sh);
        if (n) n.textContent = fmt((pk.unit_price + printPart) * pk.qty);
      };
      $('[data-free-pick]', sh).onclick = () => { pk.free = !pk.free; renderBuilder(); };
      const drop = $('[data-drop]', sh);
      if (drop) drop.onclick = () => { Object.assign(pk, { id: null, back: null, size_id: null, qty: 1, print_type: 'none', free: false, unit_price: prod.price }); renderBuilder(); renderTotals(); };
      $('[data-add]', sh).onclick = () => {
        // a saved line that comes back unchanged in color/size keeps its id (and its original names on the receipt)
        const back = pk.back && pk.back.id && pk.color_id === pk.back.color_id && pk.size_id === pk.back.size_id ? pk.back : null;
        D.items.push({ product_id: pk.product_id, color_id: pk.color_id, size_id: pk.size_id, qty: pk.qty, print_type: pk.print_type, unit_price: pk.unit_price, free: !!pk.free,
          ...(back ? { id: back.id, saved_print: back.saved_print, saved_print_price: back.saved_print_price, snap: back.snap } : {}) });
        Object.assign(pk, { id: null, back: null, size_id: null, qty: 1, print_type: 'none', free: false, unit_price: prod.price });
        renderBuilder(); renderCart(); renderTotals();
      };
    }

    function renderCart() {
      $('[data-cart]', sh).innerHTML = D.items.map((it, i) => {
        const c = colorById(it.color_id), s = sizeById(it.size_id), pr = productById(it.product_id);
        const n = it.snap || { product: pr.name, color: c.name, size: s.name, hex: c.hex };
        const canEdit = pr && !pr.archived && c && !c.archived && s && !s.archived;
        return `<div class="cart-line ${it.free ? 'is-free' : ''}"><div class="sw" style="background:${esc(n.hex)};color:${isLight(n.hex) ? '#2E2D4C' : '#fff'}">${esc(n.size === 'ONE SIZE' ? '1SZ' : n.size)}</div>
          <button type="button" class="info info-btn" data-edit-line="${i}" ${canEdit ? '' : 'disabled'}><div class="t">${it.qty} × ${esc(n.product)} · ${esc(n.color)} ${esc(n.size)}</div><div class="s">${PRINT[it.print_type].en} · ${it.free ? '🎁 Free gift' : fmt(lineUnit(it)) + ' each'}${canEdit ? ' · <u>change</u>' : ''}</div></button>
          <div class="p">${it.free ? '<span class="free-tag">FREE</span>' : fmt(lineUnit(it) * it.qty)}</div><button class="x" data-rm="${i}" aria-label="Remove">×</button></div>`;
      }).join('');
      $$('[data-rm]', sh).forEach((b) => (b.onclick = () => { D.items.splice(+b.dataset.rm, 1); renderBuilder(); renderCart(); renderTotals(); }));
      // tap a line to load it back into the picker above and change it
      $$('[data-edit-line]', sh).forEach((b) => (b.onclick = () => {
        if (D.pick.back) return toast('err', 'Finish the line above first', 'Tap “Put back in sale”');
        const [it] = D.items.splice(+b.dataset.editLine, 1);
        Object.assign(D.pick, { id: it.id || null, back: it, product_id: it.product_id, color_id: it.color_id, size_id: it.size_id,
          qty: it.qty, print_type: it.print_type, unit_price: it.unit_price, free: !!it.free });
        renderBuilder(); renderCart(); renderTotals();
        $('[data-builder]', sh).scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
    }

    function renderTotals() {
      const sub = D.items.reduce((t, it) => t + lineUnit(it) * it.qty, 0);
      const disc = Math.min(sub, Math.max(0, Number($('[data-discount]', sh).value) || 0));
      const pcs = D.items.reduce((t, it) => t + it.qty, 0);
      const wrap = wrapFee();
      $('[data-totals]', sh).innerHTML = `
        <div class="line"><span>${pcs} piece${pcs === 1 ? '' : 's'}</span><span class="num">${fmt(sub)}</span></div>
        ${disc ? `<div class="line"><span>Discount</span><span class="num">−${fmt(disc)}</span></div>` : ''}
        ${wrap ? `<div class="line"><span>Gift wrap</span><span class="num">+${fmt(wrap)}</span></div>` : ''}
        <div class="grand"><span>Total</span><b class="num">${fmt(sub - disc + wrap)} <small style="font-size:14px;font-family:var(--ui)">${esc(cur())}</small></b></div>
        ${G.on && G.hide ? '<div class="line" style="color:var(--mint)"><span>🎁 The receipt will not show prices</span></div>' : ''}`;
      $('[data-save]', sh).disabled = !D.items.length && !D.pick.back;
    }

    const ci = $('[data-contact]', sh);
    const paintContact = () => {
      const c = parseContact(ci.value);
      const box = $('[data-ci]', sh), hint = $('[data-ci-hint]', sh);
      box.className = 'ci-icon ' + (c.type || '');
      box.innerHTML = c.type === 'instagram' ? icon.ig : c.type === 'phone' ? icon.wa : icon.phone;
      hint.textContent = c.type === 'instagram' ? `Receipt goes to Instagram @${c.instagram}` : c.type === 'phone' ? 'Receipt goes to WhatsApp' : c.type === 'unknown' ? 'Type a phone number or @username' : 'The receipt will be sent here';
      hint.className = 'hint ' + (c.type === 'unknown' ? 'bad' : c.type ? 'ok' : '');
    };
    ci.oninput = paintContact;
    // client: picked from the saved clients, or a new one (saved automatically with the sale)
    const nameIn = $('[data-name]', sh);
    const showClient = (c) => {
      const hint = $('[data-name-hint]', sh);
      hint.className = 'hint' + (c ? ' ok' : '');
      hint.textContent = c ? (c.orders ? `Saved client · ${c.orders} order${c.orders === 1 ? '' : 's'} · ${money(c.spent)} spent` : 'Saved client') : '';
    };
    const useClient = (c, overwrite) => {
      D.client = c;
      nameIn.value = c.name;
      if (overwrite || !ci.value.trim()) { ci.value = clientContact(c); paintContact(); }
      showClient(c);
    };
    const picker = attachClientPicker(nameIn, (c) => { useClient(c, true); ci.focus(); });
    if (!S.clients) loadClients().then(() => picker.refresh()).catch(() => {});
    nameIn.addEventListener('input', () => {
      const v = nameIn.value.trim().toLowerCase();
      if (D.client && D.client.name.toLowerCase() !== v) D.client = null;
      const exact = !D.client && S.clients && S.clients.find((x) => x.name.toLowerCase() === v);
      if (exact) useClient(exact, false); else showClient(D.client);
    });
    if (preset.client) useClient(preset.client, true);
    if (SO) {
      nameIn.value = SO.name;
      ci.value = SO.phone; paintContact();
      const v = SO.name.trim().toLowerCase();
      const known = (S.clients || []).find((c) => c.name.toLowerCase() === v || (c.phone && SO.phone && waDigits(c.phone) === waDigits(SO.phone)));
      if (known) { D.client = known; showClient(known); }
      $('[data-note]', sh).value = (SO.note ? `${SO.note} · ` : '') + `Catalog order ${SO.code}`;
    }
    if (E) {
      nameIn.value = E.customer_name;
      ci.value = contactOf(E); paintContact();
      const saved = E.client_id && (S.clients || []).find((c) => c.id === E.client_id);
      if (saved) { D.client = saved; showClient(saved); } else if (E.client_id) D.client = { id: E.client_id, name: E.customer_name };
    }
    // gift section
    $$('[data-g]', sh).forEach((inp) => (inp.oninput = inp.onchange = () => {
      const k = inp.dataset.g;
      G[k] = inp.type === 'checkbox' ? inp.checked : inp.value;
      if (k === 'on') {
        $('[data-gift-fields]', sh).hidden = !G.on;
        $('[data-gift-box]', sh).classList.toggle('on', G.on);
        if (G.on && !G.to) setTimeout(() => $('[data-g="to"]', sh).focus(), 50);
      }
      if (k === 'wrapOn') $('[data-g="wrap"]', sh).disabled = !G.wrapOn;
      renderTotals();
    }));
    $('[data-discount]', sh).oninput = renderTotals;
    let payMode = 'paid';
    // catalog orders are usually paid on delivery
    if (SO) { payMode = 'none'; $$('[data-pm]', sh).forEach((q) => q.classList.toggle('on', q.dataset.pm === 'none')); }
    if (E) $('[data-paid]', sh).onchange = (e) => { $('[data-paid-lbl]', sh).textContent = e.target.checked ? 'Paid' : 'Not paid yet'; };
    else $$('[data-pm]', sh).forEach((b) => (b.onclick = () => {
      payMode = b.dataset.pm;
      $$('[data-pm]', sh).forEach((q) => q.classList.toggle('on', q === b));
      const part = $('[data-part]', sh);
      part.hidden = payMode !== 'part';
      if (!part.hidden) part.focus();
    }));
    $('[data-save]', sh).onclick = async (e) => {
      const name = $('[data-name]', sh).value.trim();
      if (!name) { $('[data-name]', sh).focus(); return toast('err', 'Client name is missing'); }
      if (!D.items.length) return toast('err', 'Add at least one item');
      const contact = parseContact(ci.value);
      if (contact.type === 'unknown') { ci.focus(); return toast('err', 'Check the contact', 'Type a phone number or an Instagram @username'); }
      if (D.pick.back) return toast('err', 'One line is still open above', 'Tap “Put back in sale” or pick another size');
      const partNow = !E && payMode === 'part' ? Math.round(Number($('[data-part]', sh).value) || 0) : 0;
      if (!E && payMode === 'part' && !(partNow > 0)) { $('[data-part]', sh).focus(); return toast('err', 'How much did they pay now?', 'Type the part they paid, or pick Not paid'); }
      e.target.disabled = true; e.target.textContent = 'Saving…';
      try {
        const body = {
          client_id: D.client ? D.client.id : null,
          customer_name: name, customer_phone: contact.phone, customer_instagram: contact.instagram,
          items: D.items.map((i) => ({ id: i.id, color_id: i.color_id, size_id: i.size_id, qty: i.qty, print_type: i.print_type, unit_price: i.unit_price, free: !!i.free })),
          discount: Number($('[data-discount]', sh).value) || 0, paid: E ? $('[data-paid]', sh).checked : payMode === 'paid', paid_amount: partNow, note: $('[data-note]', sh).value,
          gift: G.on, gift_to: G.to, gift_message: G.message, gift_hide_prices: G.hide, gift_wrap: wrapFee(),
          ...(SO ? { shop_order_id: SO.id } : {}),
        };
        const r = await api(E ? `/api/sales/${E.id}` : '/api/sales', { method: E ? 'PUT' : 'POST', body });
        S.data = r.state;
        S.sales = [];
        closeSheet();
        refreshClients();
        const keys = [...new Set([...D.items, ...(E ? E.items : [])].map((i) => `${i.color_id}:${i.size_id}`))];
        refreshView(keys);
        announceStock(keys, !!E);
        if (E) {
          toast('ok', 'Sale updated ✓', `${invNo(E.id)} · receipt and message now show the changes`);
          if (S.view === 'sales') reloadSales().catch(() => {});
          preset.onSaved && preset.onSaved(r.sale);
        } else openSaleDone(r.sale);
        if (SO && S.onOrdersChange) S.onOrdersChange();
      } catch (err) {
        toast('err', 'Could not save', err.message);
        e.target.disabled = false; e.target.textContent = saveLabel;
      }
    };

    renderBuilder(); renderCart(); renderTotals();
    if (matchMedia('(hover: hover)').matches) setTimeout(() => $('[data-name]', sh).focus(), 250);
  }

  function announceStock(keys, quiet = false) {
    keys.forEach((k, i) => {
      const [cid, sid] = k.split(':').map(Number);
      if (!colorById(cid) || !sizeById(sid)) return;
      const q = qtyOf(cid, sid), st = statusOf(q);
      const label = labelOf(cid, sid);
      setTimeout(() => {
        if (st === 'out') toast('low', `${label} is sold out`, 'Time to restock this one');
        else if (st === 'low') toast('low', `${label}: only ${q} left`, 'Running out — be careful');
        else if (st === 'high' && !quiet) toast('high', `${label}: still ${q} in stock`, 'Too many — push sales on it');
      }, 500 + i * 350);
    });
  }

  // ---------- SALE DONE / DETAIL ----------
  function openSaleDone(sale) {
    const sh = openSheet(`${sheetHead('Sale saved ✓')}
      <p class="muted" style="margin:-6px 0 10px">${invNo(sale.id)} · <span dir="auto">${esc(sale.customer_name)}</span> · <b style="color:var(--mint)">${money(sale.total)}</b></p>
      <div class="receipt-preview" data-prev><p class="muted" style="padding:40px;text-align:center">Making the receipt…</p></div>
      ${receiptButtons(sale)}
      <div class="row" style="margin-top:10px">
        <button class="btn danger" data-undo-sale>${icon.undo}Undo sale</button>
        <button class="btn ghost" data-close>Done</button>
      </div>`);
    $('[data-undo-sale]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        const r = await api(`/api/sales/${sale.id}/cancel`, { body: {} });
        S.data = r.state; S.sales = []; closeSheet();
        refreshView([...new Set(sale.items.map((i) => `${i.color_id}:${i.size_id}`))]);
        toast('ok', 'Sale undone', `${invNo(sale.id)} is cancelled — the pieces are back in stock`);
      } catch (err) { toast('err', 'Could not undo', err.message); }
    });
    wireReceiptButtons(sh, sale);
  }

  function receiptButtons(sale) {
    const send = sale.customer_instagram
      ? `<button class="btn ig block send-btn" data-ig disabled><span class="lbl">${icon.ig}Send on Instagram</span><small>@${esc(sale.customer_instagram)}</small></button>`
      : sale.customer_phone
        ? `<button class="btn wa block send-btn" data-wa disabled><span class="lbl">${icon.wa}Send on WhatsApp</span><small>${esc(sale.customer_phone)}</small></button>`
        : '';
    return `${send}<div class="actions-grid" style="margin-top:${send ? '10px' : '0'}">
      <button class="btn ${send ? '' : 'primary'}" data-share disabled>${icon.share}Share PDF</button>
      <button class="btn" data-dl disabled>${icon.down}Download</button>
    </div>`;
  }

  async function wireReceiptButtons(sh, sale) {
    $$('[data-close]', sh).forEach((b) => (b.onclick = () => closeSheet()));
    const waBtn = $('[data-wa]', sh), igBtn = $('[data-ig]', sh);
    const sendBtn = waBtn || igBtn;
    const small = sendBtn && sendBtn.querySelector('small');
    const orig = small && small.textContent;
    if (small) small.textContent = 'Preparing receipt…';
    try {
      const pdf = await getPdf(sale);
      if (sendBtn) {
        sendBtn.disabled = false;
        small.textContent = orig;
        if (!pdf.link) toast('err', 'Receipt link not ready', 'No internet — the message will go without the link');
      }
      if (waBtn) waBtn.onclick = () => window.open(waLink(sale, pdf.link), '_blank');
      if (igBtn) igBtn.onclick = () => {
        copyText(receiptMessage(sale, pdf.link));
        window.open(`https://ig.me/m/${encodeURIComponent(sale.customer_instagram)}`, '_blank');
        toast('ok', 'Message copied 📋', 'Paste it in the Instagram chat and send', 6000);
      };
      const prev = $('[data-prev]', sh);
      if (prev) prev.innerHTML = `<img src="${pdf.cover}" alt="Welcome page ${invNo(sale.id)}"><img src="${pdf.preview}" alt="Receipt ${invNo(sale.id)}">`;
      const share = $('[data-share]', sh), dl = $('[data-dl]', sh);
      share.disabled = false; dl.disabled = false;
      dl.onclick = () => downloadBlob(pdf.blob, pdf.filename);
      share.onclick = async () => {
        const file = new File([pdf.blob], pdf.filename, { type: 'application/pdf' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: `Yalla Wear ${invNo(sale.id)}` }); } catch { /* user closed share sheet */ }
        } else {
          downloadBlob(pdf.blob, pdf.filename);
          toast('ok', 'PDF downloaded', 'Attach it in the chat');
        }
      };
    } catch (e) {
      console.error(e);
      const prev = $('[data-prev]', sh);
      if (prev) prev.innerHTML = `<p class="muted" style="padding:30px;text-align:center">Could not make the receipt: ${esc(e.message)}</p>`;
    }
  }

  const itemLine = (i, noPrices) => `${i.qty} × ${i.product} ${i.color} ${i.size}${i.print_type !== 'none' ? ' (' + PRINT[i.print_type].en + ')' : ''}${i.free && !noPrices ? ' · free 🎁' : ''}`;
  // always built from the sale as it is now, so an edited name, item or gift shows up in the message too
  function receiptMessage(sale, link) {
    const gift = sale.gift ? [
      '',
      `🎁 ${sale.gift_to ? `Gift for ${sale.gift_to} · هدية لـ ${sale.gift_to}` : 'Gift · هدية'}`,
      ...(sale.gift_message ? [`“${sale.gift_message}”`] : []),
    ] : [];
    return [
      `مرحبا ${sale.customer_name} 👋`,
      'Thanks for shopping at Yalla Wear! 🖤',
      ...gift,
      '',
      `إيصالك · Your receipt ${invNo(sale.id)}`,
      ...sale.items.map((i) => '• ' + itemLine(i, sale.gift_hide_prices)),
      ...(sale.gift_wrap && !sale.gift_hide_prices ? [`• Gift wrap +${fmt(sale.gift_wrap)}`] : []),
      ...(sale.gift_hide_prices ? (sale.paid ? [] : [sale.paid_amount > 0 ? '(part paid)' : '(not paid yet)'])
        : [`Total: ${money(sale.total)}${sale.paid ? '' : sale.paid_amount > 0 ? ` (paid ${fmt(sale.paid_amount)}, ${money(sale.balance)} left)` : ' (not paid yet)'}`]),
      ...(link ? ['', link] : []),
    ].join('\n');
  }
  function waLink(sale, link) {
    return `https://wa.me/${waDigits(sale.customer_phone)}?text=${encodeURIComponent(receiptMessage(sale, link))}`;
  }
  function copyText(text) {
    const legacy = () => {
      const t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
      try { document.execCommand('copy'); } catch { /* ignore */ }
      t.remove();
    };
    try { navigator.clipboard ? navigator.clipboard.writeText(text).catch(legacy) : legacy(); } catch { legacy(); }
  }
  function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---------- who owes money: one card per client / wholesaler, with a ready reminder message ----------
  const remLabel = (iso) => { const d = daysAgo(iso); return d === 0 ? 'Reminded today' : d === 1 ? 'Reminded yesterday' : `Reminded ${d} days ago`; };
  function owedMessage(g) {
    const c = cur();
    return [
      `مرحبا ${g.contact_name || g.name} 👋`,
      'A friendly reminder from Yalla Wear 🖤 · تذكير لطيف من يلا وير',
      '',
      ...g.items.map((i) => `• ${i.no} (${dateOnly(i.created_at)}): ${fmt(i.balance)} ${c}${i.paid_amount > 0 ? ` left of ${fmt(i.total)}` : ''}`),
      '',
      `Left to pay · المبلغ المتبقي: ${fmt(g.owed)} ${c}`,
      'Thank you! · شكراً 🙏',
    ].join('\n');
  }
  async function openOwed() {
    const sh = openSheet(`${sheetHead('Who owes money')}<div data-body>${'<div class="skel sm"></div>'.repeat(4)}</div>`, { wide: true, onClose: () => { S.onMoneyChange = null; } });
    let O = null;
    const load = async () => { try { O = await api('/api/owed'); if (sh.isConnected) paint(); } catch (e) { $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; } };
    S.onMoneyChange = load;
    const paint = () => {
      const c = esc(cur());
      $('[data-body]', sh).innerHTML = !O.groups.length ? '<div class="empty"><b>🎉 Nobody owes money</b>Every sale and wholesale order is paid.</div>' : `
        <div class="owed-sum">
          <div><small>Still to collect</small><b class="num">${fmt(O.amount)} <small>${c}</small></b></div>
          <div class="os-side">${O.groups.length} ${O.groups.length === 1 ? 'person' : 'people'} · ${O.count} unpaid${O.late ? `<span class="pill unpaid">${O.late} waiting ${O.remind_days}+ days</span>` : ''}</div>
        </div>
        ${O.groups.map((g, gi) => `<div class="owed-card ${O.remind_days && g.days >= O.remind_days ? 'late' : ''}">
          <div class="oc-head">
            <div class="oc-who"><b dir="auto">${esc(g.name)}</b><small>${g.type === 'wholesaler' ? 'Wholesaler' : 'Client'}${g.phone ? ' · ' + esc(g.phone) : g.instagram ? ' · @' + esc(g.instagram) : ' · no contact saved'}</small></div>
            <div class="oc-amt"><b class="num">${fmt(g.owed)}</b><small>${g.days === 0 ? 'today' : `waiting ${ageLabel(g.days)}`}</small></div>
          </div>
          <div class="oc-items">${g.items.map((i) => `<button class="oc-item" data-open="${i.kind}:${i.id}">
            <span>${i.no} · ${dateOnly(i.created_at)}</span><span class="num">${fmt(i.balance)}${i.paid_amount > 0 ? ` <small>of ${fmt(i.total)}</small>` : ''} ${icon.chevron}</span></button>`).join('')}</div>
          <div class="oc-foot">
            <small class="oc-rem ${g.reminded_at ? '' : 'never'}">${g.reminded_at ? remLabel(g.reminded_at) : 'Not reminded yet'}</small>
            <div class="oc-btns">
              ${g.phone ? `<button class="btn sm wa" data-wa="${gi}">${icon.wa}Remind</button>` : ''}
              ${g.instagram ? `<button class="btn sm ig" data-ig="${gi}">${icon.ig}${g.phone ? '' : 'Remind'}</button>` : ''}
              <button class="btn sm" data-copy="${gi}" aria-label="Copy the message">${icon.share}${g.phone || g.instagram ? '' : 'Copy message'}</button>
            </div>
          </div>
        </div>`).join('')}`;
      const mark = async (g, channel) => {
        try { O = await api('/api/owed/reminded', { body: { items: g.items.map((i) => ({ kind: i.kind, id: i.id })), channel } }); if (sh.isConnected) paint(); } catch { /* the message was still opened */ }
      };
      $$('[data-wa]', sh).forEach((b) => (b.onclick = () => { const g = O.groups[+b.dataset.wa]; window.open(`https://wa.me/${waDigits(g.phone)}?text=${encodeURIComponent(owedMessage(g))}`, '_blank'); mark(g, 'whatsapp'); }));
      $$('[data-ig]', sh).forEach((b) => (b.onclick = () => {
        const g = O.groups[+b.dataset.ig];
        copyText(owedMessage(g)); toast('ok', 'Message copied 📋', 'Paste it in their Instagram chat');
        window.open(`https://ig.me/m/${encodeURIComponent(g.instagram)}`, '_blank'); mark(g, 'instagram');
      }));
      $$('[data-copy]', sh).forEach((b) => (b.onclick = () => { const g = O.groups[+b.dataset.copy]; copyText(owedMessage(g)); toast('ok', 'Message copied 📋', 'Paste it in the chat'); mark(g, 'copy'); }));
      $$('[data-open]', sh).forEach((b) => (b.onclick = () => {
        const [kind, id] = b.dataset.open.split(':');
        (kind === 'sale' ? openSaleDetail(+id) : openWsOrder(+id)).catch((e) => toast('err', e.message));
      }));
    };
    load();
  }

  // ---------- win-back: quiet clients, each with a ready "we miss you" message ----------
  const sentLabel = (iso) => { const d = daysAgo(iso); return d === 0 ? 'Messaged today' : d === 1 ? 'Messaged yesterday' : `Messaged ${d} days ago`; };
  function winbackMessage(c, W) {
    const first = c.name.split(' ')[0];
    const lines = [`مرحبا ${first} 👋 Hi ${first}!`, 'We miss you at Yalla Wear 🖤 · اشتقنالك بيلا وير'];
    if (c.new_products.length) lines.push(`New since your last order · وصل جديد: ${c.new_products.join(', ')}`);
    if (c.usual && c.usual.in_stock) lines.push(`Your size ${c.usual.size} in ${c.usual.product} is in stock · قياسك ${c.usual.size} متوفر`);
    if (W.offer || W.offer_ar) lines.push(`🎁 ${[W.offer, W.offer_ar].filter(Boolean).join(' · ')}`);
    if (S.data.settings.catalog_on !== '0') lines.push(`Have a look · شوف الجديد: ${location.origin}/shop`);
    return lines.join('\n');
  }
  async function openWinback(focusId) {
    const sh = openSheet(`${sheetHead('Win back quiet clients')}<div data-body>${'<div class="skel sm"></div>'.repeat(4)}</div>`, { wide: true });
    let W = null, showMessaged = false, focused = false;
    const load = async () => { try { W = await api('/api/winback'); if (sh.isConnected) paint(); } catch (e) { $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; } };
    const card = (c, i, list) => `<div class="owed-card wb-card ${list === 'messaged' ? 'sent' : ''}" data-wb-card="${c.id}">
      <div class="oc-head">
        <button class="oc-who" data-wb-client="${c.id}"><b dir="auto">${esc(c.name)}${c.vip ? ` <span class="vip-tag">👑 #${c.rank}</span>` : ''}</b>
          <small>${c.orders} order${c.orders === 1 ? '' : 's'} · last ${lastLabel(c.last_order_at)}${c.phone ? ' · ' + esc(c.phone) : c.instagram ? ' · @' + esc(c.instagram) : ' · no contact saved'}</small></button>
        <div class="oc-amt"><b class="num">${fmt(c.spent)}</b><small>spent · ${esc(cur())}</small></div>
      </div>
      ${c.usual || c.new_products.length ? `<div class="wb-hints">
        ${c.usual ? `<span class="${c.usual.in_stock ? 'ok' : ''}">Usually ${esc(c.usual.size)} ${esc(c.usual.product)} · ${c.usual.in_stock ? 'in stock ✓' : 'sold out'}</span>` : ''}
        ${c.new_products.length ? `<span class="new">New since: ${c.new_products.map(esc).join(', ')}</span>` : ''}
      </div>` : ''}
      <div class="oc-foot">
        <small class="oc-rem ${c.messaged_at ? '' : 'never'}">${c.messaged_at ? sentLabel(c.messaged_at) : c.messages ? 'Messaged before last order' : 'Not messaged yet'}</small>
        <div class="oc-btns">
          ${c.phone ? `<button class="btn sm wa" data-wa="${list}:${i}">${icon.wa}Message</button>` : ''}
          ${c.instagram ? `<button class="btn sm ig" data-ig="${list}:${i}">${icon.ig}${c.phone ? '' : 'Message'}</button>` : ''}
          <button class="btn sm" data-copy="${list}:${i}" aria-label="Copy the message">${icon.share}${c.phone || c.instagram ? '' : 'Copy message'}</button>
        </div>
      </div>
    </div>`;
    const paint = () => {
      const c$ = esc(cur()), B = W.came_back;
      const result = B && B.messaged ? `<div class="wb-result">Last 90 days: messaged <b>${B.messaged}</b> · <b>${B.clients}</b> came back${B.clients ? ` and spent <b class="num">${fmt(B.amount)}</b> ${c$}` : ''}${B.names.length ? `<small>${B.names.map(esc).join(', ')}</small>` : ''}</div>` : '';
      if (W.days <= 0) {
        $('[data-body]', sh).innerHTML = `${result}<div class="empty"><b>Win-back is off</b>Set "Client is quiet after" in Settings → Reminders to turn it on.</div>`;
        return;
      }
      const offerBox = `<div class="wb-offer">
        <label>Add an offer to the message (optional)</label>
        <div class="row stack-sm">
          <input class="input" data-offer maxlength="120" placeholder="e.g. 10% off this week" value="${esc(W.offer)}" />
          <input class="input" data-offer-ar maxlength="120" dir="rtl" placeholder="مثلاً خصم ١٠٪ هالأسبوع" value="${esc(W.offer_ar)}" />
          <button class="btn sm" data-offer-save hidden>Save</button>
        </div>
      </div>`;
      $('[data-body]', sh).innerHTML = `
        <div class="owed-sum">
          <div><small>To message</small><b class="num">${W.todo.length} <small>${W.todo.length === 1 ? 'client' : 'clients'}</small></b></div>
          <div class="os-side">No order in ${W.days}+ days · biggest spenders first</div>
        </div>
        ${result}${offerBox}
        ${W.todo.length ? W.todo.map((c, i) => card(c, i, 'todo')).join('') : `<div class="empty"><b>🎉 Nobody to message</b>${W.messaged.length ? 'Everyone quiet got a message lately.' : `Clients who haven't ordered in ${W.days}+ days show here.`}</div>`}
        ${W.messaged.length ? `<button class="wb-more" data-wb-more>${showMessaged ? '▾' : '▸'} Messaged in the last ${W.snooze} days · ${W.messaged.length}</button>
          ${showMessaged ? W.messaged.map((c, i) => card(c, i, 'messaged')).join('') : ''}` : ''}`;
      const pick = (ref) => { const [list, i] = ref.split(':'); return W[list][+i]; };
      const mark = async (c, channel) => {
        try { W = await api('/api/winback/sent', { body: { client_ids: [c.id], channel } }); if (sh.isConnected) paint(); } catch { /* the message was still opened */ }
      };
      $$('[data-wa]', sh).forEach((b) => (b.onclick = () => { const c = pick(b.dataset.wa); window.open(`https://wa.me/${waDigits(c.phone)}?text=${encodeURIComponent(winbackMessage(c, W))}`, '_blank'); mark(c, 'whatsapp'); }));
      $$('[data-ig]', sh).forEach((b) => (b.onclick = () => {
        const c = pick(b.dataset.ig);
        copyText(winbackMessage(c, W)); toast('ok', 'Message copied 📋', 'Paste it in their Instagram chat');
        window.open(`https://ig.me/m/${encodeURIComponent(c.instagram)}`, '_blank'); mark(c, 'instagram');
      }));
      $$('[data-copy]', sh).forEach((b) => (b.onclick = () => { const c = pick(b.dataset.copy); copyText(winbackMessage(c, W)); toast('ok', 'Message copied 📋', 'Paste it in the chat'); mark(c, 'copy'); }));
      $$('[data-wb-client]', sh).forEach((b) => (b.onclick = () => openClient(+b.dataset.wbClient)));
      const more = $('[data-wb-more]', sh); if (more) more.onclick = () => { showMessaged = !showMessaged; paint(); };
      const en = $('[data-offer]', sh), ar = $('[data-offer-ar]', sh), save = $('[data-offer-save]', sh);
      const dirty = () => { save.hidden = en.value.trim() === W.offer && ar.value.trim() === W.offer_ar; };
      en.oninput = dirty; ar.oninput = dirty;
      save.onclick = async () => {
        try {
          const r = await api('/api/settings', { method: 'PUT', body: { winback_offer: en.value.trim(), winback_offer_ar: ar.value.trim() } });
          S.data = r.state; W.offer = en.value.trim(); W.offer_ar = ar.value.trim(); save.hidden = true;
          toast('ok', 'Offer saved', W.offer || W.offer_ar ? 'It goes in every win-back message' : 'Messages go without an offer');
        } catch (e) { toast('err', 'Could not save', e.message); }
      };
      // opened from a client page: bring that client into view
      if (focusId && !focused) {
        focused = true;
        if (!W.todo.some((c) => c.id === focusId) && W.messaged.some((c) => c.id === focusId)) { showMessaged = true; paint(); return; }
        const el = $(`[data-wb-card="${focusId}"]`, sh);
        if (el) { el.classList.add('focus'); el.scrollIntoView({ block: 'center' }); }
      }
    };
    load();
  }

  // ---------- catalog orders: sent from /shop, waiting to become sales ----------
  const hoursAgo = (iso) => (Date.now() - new Date(iso).getTime()) / 3600000;
  const agoLabel = (iso) => { const h = hoursAgo(iso); return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 24 ? `${Math.floor(h)} h ago` : `${Math.floor(h / 24)} day${h < 48 ? '' : 's'} ago`; };
  function shopOrderMessage(o) {
    const c = cur();
    return [
      `مرحبا ${o.name} 👋`,
      `Yalla Wear here 🖤 We got your order ${o.code} · وصلنا طلبك ${o.code}`,
      ...o.items.map((i) => `• ${i.qty}× ${i.product} · ${i.color} · ${i.size}${i.print !== 'none' ? ` · ${PRINT[i.print].en}` : ''}`),
      `Total · المجموع: ${fmt(o.total)} ${c}`,
      'Where should we deliver it? · وين منوصله؟',
    ].join('\n');
  }
  async function openShopOrders() {
    const sh = openSheet(`${sheetHead('Catalog orders')}<div data-body>${'<div class="skel sm"></div>'.repeat(3)}</div>`, { wide: true, onClose: () => { S.onOrdersChange = null; } });
    let O = null, showClosed = false;
    const after = (r) => { O = r; if (r.state) { S.data = r.state; renderShell(); } if (sh.isConnected) paint(); };
    const load = async () => {
      try { after(await api('/api/shop-orders')); } catch (e) { if (sh.isConnected) $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    };
    S.onOrdersChange = () => { load(); api('/api/state').then((st) => { S.data = st; renderShell(); }).catch(() => {}); };
    const pill = (it) => (it.gone ? '<span class="pill unpaid">Not sold any more</span>' : it.have >= it.qty ? '<span class="pill ok">In stock</span>'
      : it.have > 0 ? `<span class="pill low">Only ${it.have} left</span>` : '<span class="pill unpaid">Sold out</span>');
    const itemsHtml = (o) => o.items.map((i) => `<div class="so-item">
        <i class="sw" style="background:${esc(i.hex)}"></i>
        <span class="so-what">${i.qty} × ${esc(i.product)} · ${esc(i.color)} ${esc(i.size)}${i.print !== 'none' ? ` <small>· ${PRINT[i.print].en}</small>` : ''}</span>
        <span class="so-price num">${fmt(i.unit * i.qty)}</span>${o.status === 'new' ? pill(i) : ''}</div>`).join('');
    const holdLine = (o) => {
      if (!O.hold_hours) return '';
      if (o.holding) { const left = Math.max(1, Math.ceil(O.hold_hours - hoursAgo(o.created_at))); return `<small class="so-hold">🔒 Pieces kept off the catalog for ${left} more hour${left === 1 ? '' : 's'}</small>`; }
      return '<small class="so-hold off">Hold ended — these pieces show on the catalog again</small>';
    };
    const paint = () => {
      const c = esc(cur());
      $('[data-body]', sh).innerHTML = `
        ${!O.open.length ? '<div class="empty"><b>🛍️ No orders waiting</b>Orders sent from your online catalog show up here.</div>' : O.open.map((o, i) => `<div class="owed-card so-card">
          <div class="oc-head">
            <div class="oc-who"><b dir="auto">${esc(o.name)}</b><small>${esc(o.code)} · ${agoLabel(o.created_at)} · <span dir="ltr">${esc(o.phone)}</span>${o.channel === 'ig' ? ' · via Instagram' : ''}</small></div>
            <div class="oc-amt"><b class="num">${fmt(o.total)}</b><small>${c} · ${((n) => `${n} pc${n === 1 ? "" : "s"}`)(o.items.reduce((a, x) => a + x.qty, 0))}</small></div>
          </div>
          <div class="so-items">${itemsHtml(o)}</div>
          ${o.note ? `<div class="so-note" dir="auto">“${esc(o.note)}”</div>` : ''}
          ${holdLine(o)}
          <div class="so-btns">
            <button class="btn sm primary" data-make="${i}" ${o.items.some((x) => !x.gone && x.have > 0) ? '' : 'disabled'}>${icon.plus}Make the sale</button>
            <button class="btn sm wa" data-wa="${i}">${icon.wa}Message</button>
            <button class="btn sm ghost" data-decline="${i}">Decline</button>
          </div>
        </div>`).join('')}
        ${O.closed.length ? `<button class="btn sm ghost block so-toggle" data-closed>${showClosed ? 'Hide' : 'Show'} done & declined (${O.closed.length})</button>
        ${showClosed ? O.closed.map((o, i) => `<div class="so-closed">
          <div><b dir="auto">${esc(o.name)}</b> <small>${esc(o.code)} · ${fmt(o.total)} ${c}</small></div>
          ${o.status === 'done' ? (o.sale ? `<button class="btn sm" data-sale="${o.sale.id}">${o.sale.cancelled ? 'Cancelled · ' : ''}${invNo(o.sale.id)} ${icon.chevron}</button>` : '<span class="pill">Sale deleted</span>')
            : `<span class="so-dec"><span class="pill unpaid">Declined</span><button class="btn sm ghost" data-reopen="${i}">Undo</button></span>`}
        </div>`).join('') : ''}` : ''}`;
      $$('[data-make]', sh).forEach((b) => (b.onclick = () => openNewSale({ shopOrder: O.open[+b.dataset.make] })));
      $$('[data-wa]', sh).forEach((b) => (b.onclick = () => { const o = O.open[+b.dataset.wa]; window.open(`https://wa.me/${waDigits(o.phone)}?text=${encodeURIComponent(shopOrderMessage(o))}`, '_blank'); }));
      $$('[data-decline]', sh).forEach((b) => (b.onclick = async () => {
        const o = O.open[+b.dataset.decline];
        if (!(await confirmSheet(`Decline ${o.code}?`, `${o.name}'s order closes and its pieces go back on the catalog. Nothing changes in stock. Tell them in the chat.`, 'Decline order', true))) return;
        try {
          after(await api(`/api/shop-orders/${o.id}/decline`, { body: { declined: true } }));
          toast('ok', `${o.code} declined`, 'Its pieces are back on the catalog', 5000, { label: 'Undo', run: () => api(`/api/shop-orders/${o.id}/decline`, { body: { declined: false } }).then(after).catch((e) => toast('err', e.message)) });
        } catch (e) { toast('err', 'Could not decline', e.message); }
      }));
      const tg = $('[data-closed]', sh); if (tg) tg.onclick = () => { showClosed = !showClosed; paint(); };
      $$('[data-sale]', sh).forEach((b) => (b.onclick = () => openSaleDetail(+b.dataset.sale).catch((e) => toast('err', e.message))));
      $$('[data-reopen]', sh).forEach((b) => (b.onclick = async () => {
        try { after(await api(`/api/shop-orders/${O.closed[+b.dataset.reopen].id}/decline`, { body: { declined: false } })); } catch (e) { toast('err', e.message); }
      }));
    };
    load();
  }

  // ---------- waiting for sizes: clients who asked to hear when a sold-out size is back ----------
  function backMessage(g, person) {
    const link = `${location.origin}/shop?p=${g.product_id}`;
    return [
      `مرحبا ${person.name} 👋 Hi ${person.name}!`,
      'Good news from Yalla Wear 🖤 · خبر حلو من يلا وير',
      `${g.product} · ${g.color} · ${g.size} is back in stock · رجع متوفر`,
      `Order it here · اطلبه من هون: ${link}`,
    ].join('\n');
  }
  async function openBackRequests() {
    const sh = openSheet(`${sheetHead('Waiting for sizes')}<div data-body>${'<div class="skel sm"></div>'.repeat(3)}</div>`, { wide: true, onClose: () => { S.onBackChange = null; } });
    let B = null, showDone = false;
    const after = (r) => { B = r; if (r.state) { S.data = r.state; renderShell(); } if (sh.isConnected) paint(); };
    const load = async () => {
      try { after(await api('/api/back-requests')); } catch (e) { if (sh.isConnected) $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    };
    S.onBackChange = load;
    const setStatus = (ids, status) => api('/api/back-requests/status', { body: { ids, status } });
    const paint = () => {
      const ready = B.groups.filter((g) => g.free > 0), out = B.groups.filter((g) => g.free <= 0);
      const group = (g, gi) => `<div class="owed-card bk-card ${g.free > 0 ? 'ready' : ''}">
        <div class="oc-head">
          <div class="oc-who"><b><i class="sw" style="background:${esc(g.hex)}"></i>${esc(g.product)} · ${esc(g.color)} ${esc(g.size)}</b>
            <small>${g.people.length} client${g.people.length === 1 ? '' : 's'} waiting</small></div>
          ${g.free > 0 ? `<span class="pill ok">Back · ${g.free} in stock</span>` : '<span class="pill unpaid">Still sold out</span>'}
        </div>
        <div class="bk-people">${g.people.map((p, pi) => `<div class="bk-person">
          <div><b dir="auto">${esc(p.name)}</b><small><span dir="ltr">${esc(p.phone)}</span> · asked ${ageLabel(daysAgo(p.created_at))}${daysAgo(p.created_at) ? ' ago' : ''}</small></div>
          <div class="bk-acts">${g.free > 0 ? `<button class="btn sm wa" data-tell="${gi}:${pi}">${icon.wa}Tell them</button>` : ''}
            <button class="icon-btn sm" data-drop="${gi}:${pi}" aria-label="Remove ${esc(p.name)}">${icon.x}</button></div>
        </div>`).join('')}</div>
        ${g.free <= 0 ? `<button class="btn sm block" data-restock="${gi}">${icon.plus}Restock ${esc(g.color)} ${esc(g.size)} (${g.people.length} waiting)</button>` : ''}
      </div>`;
      $('[data-body]', sh).innerHTML = `
        ${!B.groups.length ? '<div class="empty"><b>🔔 Nobody is waiting</b>When a size is sold out, clients can tap “Tell me when it’s back” in your catalog. They show up here.</div>' : ''}
        ${ready.length ? `<div class="label bk-lbl">Back in stock — tell them</div>${ready.map((g) => group(g, B.groups.indexOf(g))).join('')}` : ''}
        ${out.length ? `<div class="label bk-lbl">Still sold out</div>${out.map((g) => group(g, B.groups.indexOf(g))).join('')}` : ''}
        ${B.done.length ? `<button class="btn sm ghost block so-toggle" data-done>${showDone ? 'Hide' : 'Show'} told & removed (${B.done.length})</button>
        ${showDone ? B.done.map((d, i) => `<div class="so-closed"><div><b dir="auto">${esc(d.name)}</b> <small>${esc(d.product)} · ${esc(d.color)} ${esc(d.size)}</small></div>
          <span class="so-dec"><span class="pill ${d.status === 'told' ? 'paid' : ''}">${d.status === 'told' ? 'Told' : 'Removed'}</span><button class="btn sm ghost" data-undo="${i}">Undo</button></span></div>`).join('') : ''}` : ''}`;
      const pick = (v) => { const [gi, pi] = v.split(':').map(Number); return [B.groups[gi], B.groups[gi].people[pi]]; };
      $$('[data-tell]', sh).forEach((b) => (b.onclick = async () => {
        const [g, p] = pick(b.dataset.tell);
        window.open(`https://wa.me/${waDigits(p.phone)}?text=${encodeURIComponent(backMessage(g, p))}`, '_blank');
        try {
          after(await setStatus([p.id], 'told'));
          toast('ok', `${p.name} marked as told`, `${g.color} ${g.size}`, 5000, { label: 'Undo', run: () => setStatus([p.id], 'waiting').then(after).catch((e) => toast('err', e.message)) });
        } catch (e) { toast('err', e.message); }
      }));
      $$('[data-drop]', sh).forEach((b) => (b.onclick = async () => {
        const [g, p] = pick(b.dataset.drop);
        try {
          after(await setStatus([p.id], 'dropped'));
          toast('ok', `${p.name} removed`, `${g.color} ${g.size}`, 5000, { label: 'Undo', run: () => setStatus([p.id], 'waiting').then(after).catch((e) => toast('err', e.message)) });
        } catch (e) { toast('err', e.message); }
      }));
      $$('[data-restock]', sh).forEach((b) => (b.onclick = () => {
        const g = B.groups[+b.dataset.restock];
        closeSheet(); S.view = 'stock'; S.pid = g.product_id; renderShell();
        openRestock(g.product_id, false, { [g.key]: g.people.length });
      }));
      const td = $('[data-done]', sh); if (td) td.onclick = () => { showDone = !showDone; paint(); };
      $$('[data-undo]', sh).forEach((b) => (b.onclick = async () => {
        try { after(await setStatus([B.done[+b.dataset.undo].id], 'waiting')); } catch (e) { toast('err', e.message); }
      }));
    };
    load();
  }

  // ---------- what to order: from how fast each size sells ----------
  async function openRestockPlan() {
    const sh = openSheet(`${sheetHead('What to order')}<div data-body>${'<div class="skel sm"></div>'.repeat(5)}</div>`, { wide: true });
    let P = null;
    const Q = {};
    const keyOf = (i) => `${i.color_id}:${i.size_id}`;
    const load = async () => {
      try {
        P = await api('/api/restock-plan');
        for (const k of Object.keys(Q)) delete Q[k];
        for (const i of P.items) Q[keyOf(i)] = i.suggest;
        if (sh.isConnected) paint();
      } catch (e) { $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    };
    const chosen = () => P.items.filter((i) => Q[keyOf(i)] > 0);
    const totals = () => {
      const list = chosen();
      const pcs = list.reduce((t, i) => t + Q[keyOf(i)], 0);
      const cost = list.reduce((t, i) => t + (i.unit_cost == null ? 0 : i.unit_cost * Q[keyOf(i)]), 0);
      const missing = list.some((i) => i.unit_cost == null);
      return { pcs, cost, missing };
    };
    const paintTotals = () => {
      const t = totals();
      const el = $('[data-plan-total]', sh);
      if (el) el.innerHTML = `<b class="num">${fmt(t.pcs)} pcs</b>${t.cost ? `<small>≈ ${fmt(t.cost)} ${esc(cur())}${t.missing ? ' + pieces with no cost' : ''}</small>` : t.missing && t.pcs ? '<small>Add product costs to see the price</small>' : ''}`;
    };
    const SECT = { now: ['Order now', 'Runs out before a new batch can arrive'], soon: ['Order soon', 'Runs out in the next couple of weeks'], later: ['Can wait', `Low for the next ${P ? P.cover_days : 30} days`] };
    const paint = () => {
      const intro = `<p class="muted plan-intro">From what sold in the last <b>${P.window_days} days</b> (shop + wholesale from stock). Orders last <b>${P.cover_days} days</b>; the supplier takes <b>${P.lead_days} days</b>. <button class="link-btn" data-plan-set>Change</button></p>`;
      if (!P.items.length) {
        $('[data-body]', sh).innerHTML = (P.window_days ? intro : '') + `<div class="empty"><b>${P.window_days ? 'Nothing to order right now 👌' : 'No sales yet'}</b>${P.window_days ? `Every size that sells has enough for the next ${P.cover_days + P.lead_days} days.` : 'Once things sell, this list shows what to order and how many.'}</div>`;
        const ps = $('[data-plan-set]', sh); if (ps) ps.onclick = openPlanSettings;
        return;
      }
      $('[data-body]', sh).innerHTML = intro + ['now', 'soon', 'later'].map((u) => {
        const list = P.items.filter((i) => i.urgency === u);
        if (!list.length) return '';
        return `<div class="plan-sect ${u}"><div class="ps-head"><b>${SECT[u][0]}</b><small>${SECT[u][1]}</small></div>
          ${list.map((i) => `<div class="plan-row">
            <i class="sw" style="background:${esc(i.hex)}"></i>
            <div class="pl-main"><b>${multi() ? esc(i.product) + ' · ' : ''}${esc(i.color)} ${esc(i.size)}</b>
              <small>${i.qty <= 0 ? '<span class="neg">Sold out</span>' : `${i.qty} left · ~${i.days_left} day${i.days_left === 1 ? '' : 's'}`} · sells ${String(i.per_week).replace(/\.0$/, '')}/week</small></div>
            <div class="pl-qty"><button class="pq-b" data-dec="${keyOf(i)}" aria-label="Less">−</button><input class="input num" data-q="${keyOf(i)}" type="number" min="0" inputmode="numeric" value="${Q[keyOf(i)]}" aria-label="How many to order" /><button class="pq-b" data-inc="${keyOf(i)}" aria-label="More">+</button></div>
          </div>`).join('')}</div>`;
      }).join('') + `
        <div class="plan-foot">
          <div class="pf-total" data-plan-total></div>
          <div class="row"><button class="btn" data-plan-copy>${icon.share}Copy order</button><button class="btn primary" data-plan-in>${icon.box}It arrived — restock</button></div>
        </div>`;
      paintTotals();
      $('[data-plan-set]', sh).onclick = openPlanSettings;
      const setQ = (k, v) => { Q[k] = Math.max(0, Math.round(Number(v) || 0)); const inp = $(`[data-q="${k}"]`, sh); if (inp && Number(inp.value) !== Q[k]) inp.value = Q[k]; paintTotals(); };
      $$('[data-q]', sh).forEach((inp) => (inp.oninput = () => setQ(inp.dataset.q, inp.value)));
      $$('[data-inc]', sh).forEach((b) => (b.onclick = () => setQ(b.dataset.inc, (Q[b.dataset.inc] || 0) + 1)));
      $$('[data-dec]', sh).forEach((b) => (b.onclick = () => setQ(b.dataset.dec, (Q[b.dataset.dec] || 0) - 1)));
      $('[data-plan-copy]', sh).onclick = () => {
        const list = chosen();
        if (!list.length) return toast('err', 'Nothing to order', 'Every number is 0');
        const byProd = new Map();
        for (const i of list) {
          if (!byProd.has(i.product)) byProd.set(i.product, new Map());
          const colors = byProd.get(i.product);
          if (!colors.has(i.color)) colors.set(i.color, []);
          colors.get(i.color).push(`${i.size}×${Q[keyOf(i)]}`);
        }
        const lines = ['Yalla Wear order · طلبية يلا وير'];
        for (const [prod, colors] of byProd) { lines.push('', prod); for (const [col, sizes] of colors) lines.push(`• ${col}: ${sizes.join(', ')}`); }
        lines.push('', `Total: ${totals().pcs} pcs`);
        copyText(lines.join('\n'));
        toast('ok', 'Order copied 📋', 'Paste it in the chat with your supplier');
      };
      $('[data-plan-in]', sh).onclick = () => {
        const list = chosen();
        if (!list.length) return toast('err', 'Nothing to restock', 'Every number is 0');
        const prefill = Object.fromEntries(list.map((i) => [keyOf(i), Q[keyOf(i)]]));
        closeSheet(sh.parentElement);
        openRestock(list[0].product_id, false, prefill);
        if (new Set(list.map((i) => i.product_id)).size > 1) toast('ok', 'Filled in for you', 'Check the numbers, save, then tap the next product at the top');
      };
    };
    const openPlanSettings = () => {
      const st = S.data.settings;
      const ps = openSheet(`${sheetHead('How much to order')}
        <div class="field"><label>Order enough stock for (days)</label><input class="input num" type="number" min="1" data-cover value="${esc(st.restock_cover_days || 30)}" /><div class="hint">e.g. 30 = enough for a month</div></div>
        <div class="field"><label>Your supplier takes (days)</label><input class="input num" type="number" min="0" data-lead value="${esc(st.restock_lead_days || 7)}" /><div class="hint">Sizes that run out sooner than this go under “Order now”</div></div>
        <button class="btn primary block" data-save>Save</button>`);
      $('[data-save]', ps).onclick = (e) => busy(e.currentTarget, async () => {
        const cover = Math.round(Number($('[data-cover]', ps).value)), lead = Math.round(Number($('[data-lead]', ps).value));
        if (!(cover >= 1)) return toast('err', 'At least 1 day');
        if (!(lead >= 0)) return toast('err', 'Type how many days the supplier takes');
        try {
          const r = await api('/api/settings', { method: 'PUT', body: { restock_cover_days: cover, restock_lead_days: lead } });
          S.data = r.state; closeSheet(); renderShell(); await load();
        } catch (err) { toast('err', 'Could not save', err.message); }
      });
    };
    load();
  }

  // ---------- payments (sales and wholesale orders): part payments, who got the money ----------
  function holderName(h) { return h === 'shop' ? 'Shop cash' : cap(h); }
  function holders() { return [...new Set([...(S.users || []), S.me].filter(Boolean)), 'shop']; }
  function payPill(x) {
    if (x.paid) return '<span class="pill paid">Paid</span>';
    if (x.paid_amount > 0) return `<span class="pill part">Part paid · ${fmt(x.balance)} left</span>`;
    return '<span class="pill unpaid">Not paid</span>';
  }
  function paymentsBlock(x) {
    if (!(x.total > 0)) return '';
    const paid = x.paid_amount || 0, w = Math.min(100, Math.round((paid / x.total) * 100));
    const list = x.payments || [];
    return `<div class="pay-box ${x.paid ? 'full' : paid ? 'part' : ''}">
      <div class="pay-head"><span>Payments</span><b class="num">${fmt(paid)} <small>of ${fmt(x.total)} ${esc(cur())}</small></b></div>
      <div class="pay-bar"><i style="width:${w}%"></i></div>
      ${x.balance > 0 ? `<div class="pay-left"><b class="num">${fmt(x.balance)} ${esc(cur())}</b> left to pay</div>`
        : x.balance < 0 ? `<div class="pay-left over">Paid ${fmt(-x.balance)} ${esc(cur())} more than the total — give it back, or delete a payment</div>`
          : '<div class="pay-left done">Paid in full ✓</div>'}
      ${list.length ? `<div class="pay-list">${list.map((p) => `<div class="pay-row">
        <span class="pr-main"><b class="num">${fmt(p.amount)}</b><small>${dateOnly(p.paid_on + 'T12:00:00')} · ${esc(holderName(p.received_by))} got it${p.note ? ' · ' + esc(p.note) : ''}</small></span>
        <button class="x" data-pay-del="${p.id}" aria-label="Delete this payment">×</button></div>`).join('')}</div>` : ''}
      ${x.balance > 0 ? `<button class="btn block" data-pay-add>${icon.plus}Add a payment</button>` : ''}
    </div>`;
  }
  // apply(r) repaints the sheet with the answer ({sale|order, state})
  function wirePayments(sh, kind, x, label, apply) {
    $$('[data-pay-del]', sh).forEach((b) => (b.onclick = () => busy(b, async () => {
      const ids = [Number(b.dataset.payDel)];
      const p = (x.payments || []).find((q) => q.id === ids[0]);
      try {
        apply(await api('/api/payments/delete', { body: { ids } }));
        undoable('Payment deleted', `${label}${p ? ' · ' + fmt(p.amount) + ' ' + cur() : ''}`, async () => apply(await api('/api/payments/delete', { body: { ids, deleted: false } })));
      } catch (e) { toast('err', 'Could not delete it', e.message); }
    })));
    const add = $('[data-pay-add]', sh);
    if (add) add.onclick = () => openPaymentSheet(kind, x, label, apply);
  }
  function openPaymentSheet(kind, x, label, apply) {
    let who = S.me;
    const left = Math.max(0, x.balance);
    const sh = openSheet(`${sheetHead('Add a payment')}
      <p class="muted" style="margin:-4px 0 14px">${esc(label)} · <b class="num">${fmt(left)} ${esc(cur())}</b> left to pay</p>
      <div class="field"><label>How much did they pay? (${esc(cur())})</label><input class="input num" data-amt type="number" min="1" inputmode="numeric" value="${left || ''}" />
        <div class="hint" data-amt-hint></div></div>
      <div class="field"><label>Who got the money?</label><div class="chips">${holders().map((h) => `<button type="button" class="chip ${h === who ? 'on' : ''}" data-who="${esc(h)}">${esc(holderName(h))}</button>`).join('')}</div></div>
      <div class="row">
        <div class="field"><label>Date</label><input class="input" type="date" data-day value="${dayStr()}" max="${dayStr()}" /></div>
        <div class="field"><label>Note (optional)</label><input class="input" data-pnote maxlength="200" placeholder="e.g. deposit" /></div>
      </div>
      <button class="btn primary block" data-save>Save payment</button>`);
    const amt = $('[data-amt]', sh), hint = $('[data-amt-hint]', sh);
    const paintHint = () => {
      const n = Math.round(Number(amt.value) || 0);
      hint.className = 'hint' + (n > left ? ' bad' : '');
      hint.textContent = !n ? '' : n > left ? `That is ${fmt(n - left)} more than what is left` : n === left ? 'Pays the rest — fully paid ✓' : `${fmt(left - n)} ${cur()} will still be left`;
    };
    amt.oninput = paintHint; paintHint();
    $$('[data-who]', sh).forEach((b) => (b.onclick = () => { who = b.dataset.who; $$('[data-who]', sh).forEach((q) => q.classList.toggle('on', q === b)); }));
    $('[data-save]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const amount = Math.round(Number(amt.value) || 0);
      if (!(amount > 0)) { amt.focus(); return toast('err', 'Type the amount'); }
      try {
        const r = await api('/api/payments', { body: { kind, ref_id: x.id, amount, received_by: who, paid_on: $('[data-day]', sh).value, note: $('[data-pnote]', sh).value } });
        closeSheet();
        apply(r);
        undoable('Payment saved ✓', `${fmt(amount)} ${cur()} · ${holderName(who)} got it`, async () => apply(await api('/api/payments/delete', { body: { ids: [r.payment_id] } })));
      } catch (err) { toast('err', 'Could not save it', err.message); }
    });
    if (matchMedia('(hover: hover)').matches) setTimeout(() => amt.select(), 200);
  }
  // "Mark fully paid" pays what is left; "Mark as not paid" removes every payment. Both can be undone.
  async function togglePaid(kind, x, label, apply) {
    if (!x.paid) {
      const r = await api('/api/payments', { body: { kind, ref_id: x.id, amount: Math.max(1, x.balance), received_by: S.me } });
      apply(r);
      undoable('Fully paid ✓', `${label} · ${fmt(x.balance)} ${cur()} to ${holderName(S.me)}`, async () => apply(await api('/api/payments/delete', { body: { ids: [r.payment_id] } })));
    } else {
      const ids = (x.payments || []).map((p) => p.id);
      if (!ids.length) return;
      apply(await api('/api/payments/delete', { body: { ids } }));
      undoable('Marked as not paid', `${label} · its payments were removed`, async () => apply(await api('/api/payments/delete', { body: { ids, deleted: false } })));
    }
  }
  const paidBtnLabel = (x) => (x.paid ? 'Mark as not paid' : x.paid_amount > 0 ? `Pay the rest ✓` : 'Mark as paid ✓');

  async function openSaleDetail(id) {
    let { sale, profit } = await api(`/api/sales/${id}`);
    const sh = openSheet(`${sheetHead(invNo(sale.id))}<div data-body></div>`);
    const paint = () => {
      const cancelled = !!sale.cancelled_at;
      $('[data-body]', sh).innerHTML = `
        <div style="display:flex;gap:8px;align-items:center;margin:-6px 0 12px;flex-wrap:wrap">
          ${cancelled ? '<span class="pill cancelled">Cancelled</span>' : payPill(sale)}
          ${!cancelled && sale.delivered_at ? `<span class="pill done" title="${esc(dateFmt(sale.delivered_at))}">📦 Delivered</span>` : ''}
          <span class="muted" style="font-size:13px">${dateFmt(sale.created_at)} · by ${esc(sale.created_by)}</span>
        </div>
        <div class="kv"><span>Client</span>${sale.client_id ? `<button class="link-btn" data-open-client dir="auto">${esc(sale.customer_name)}${icon.chevron}</button>` : `<b dir="auto">${esc(sale.customer_name)}</b>`}</div>
        ${sale.customer_phone ? `<div class="kv"><span>WhatsApp</span><span>${esc(sale.customer_phone)}</span></div>` : ''}
        ${sale.customer_instagram ? `<div class="kv"><span>Instagram</span><span>@${esc(sale.customer_instagram)}</span></div>` : ''}
        ${sale.note ? `<div class="kv"><span>Note</span><span>${esc(sale.note)}</span></div>` : ''}
        ${sale.gift ? `<div class="gift-card"><div class="gc-h">🎁 Gift${sale.gift_to ? ` for <b dir="auto">${esc(sale.gift_to)}</b>` : ''}${sale.gift_hide_prices ? '<span class="pill new">No prices on receipt</span>' : ''}</div>
          ${sale.gift_message ? `<div class="gc-m" dir="auto">“${esc(sale.gift_message)}”</div>` : ''}</div>` : ''}
        <div class="detail-items">${sale.items.map((it) => `<div class="cart-line ${it.free ? 'is-free' : ''}"><div class="sw" style="background:${esc(it.hex)};color:${isLight(it.hex) ? '#2E2D4C' : '#fff'}">${esc(it.size === 'ONE SIZE' ? '1SZ' : it.size)}</div>
          <div class="info"><div class="t">${it.qty} × ${esc(it.product)} · ${esc(it.color)} ${esc(it.size)}</div><div class="s">${PRINT[it.print_type].en} · ${it.free ? '🎁 Free gift' : fmt(it.unit_price + it.print_price) + ' each'}</div></div><div class="p">${it.free ? '<span class="free-tag">FREE</span>' : fmt(it.line_total)}</div></div>`).join('')}</div>
        <div class="totals">
          ${sale.discount || sale.gift_wrap ? `<div class="line"><span>Subtotal</span><span class="num">${fmt(sale.subtotal)}</span></div>` : ''}
          ${sale.discount ? `<div class="line"><span>Discount</span><span class="num">−${fmt(sale.discount)}</span></div>` : ''}
          ${sale.gift_wrap ? `<div class="line"><span>Gift wrap</span><span class="num">+${fmt(sale.gift_wrap)}</span></div>` : ''}
          <div class="grand"><span>Total</span><b class="num" ${cancelled ? 'style="text-decoration:line-through;color:var(--muted)"' : ''}>${fmt(sale.total)} <small style="font-size:14px;font-family:var(--ui)">${esc(cur())}</small></b></div>
        </div>
        ${profit && !cancelled ? `<div class="sale-profit">
          ${profit.missing_pieces && !profit.cost ? '<span class="muted">Profit unknown: set the product cost to see it</span>'
            : `<span>Cost ${fmt(profit.cost)} · <b class="${profit.profit < 0 ? 'neg' : 'pos'}">Profit ${signed(profit.profit)}</b> ${esc(cur())}</span>
              ${profit.estimated ? "<small class='muted'>estimated from today's cost</small>" : ''}${profit.missing_pieces ? `<small class="warn-text">${profit.missing_pieces} pc without a cost</small>` : ''}`}
          <small class="muted">Only you see this, never the client</small></div>` : ''}
        ${cancelled ? `<p class="muted" style="font-size:13px">Cancelled ${dateFmt(sale.cancelled_at)} by ${esc(sale.cancelled_by)} — the pieces went back to stock.</p>
        <button class="btn block" data-restore-sale>${icon.undo}Undo cancel — bring this sale back</button>
        <button class="btn danger block" data-delete-sale style="margin-top:10px">${icon.trash}Delete forever</button>` : `
        ${paymentsBlock(sale)}
        <div class="receipt-preview hidden" data-prev></div>
        ${receiptButtons(sale)}
        <button class="btn block" data-edit-sale style="margin-top:10px">${icon.edit}Edit sale (name, items, prices, gift…)</button>
        <div class="actions-grid">
          <button class="btn" data-toggle-paid>${paidBtnLabel(sale)}</button>
          <button class="btn" data-toggle-delivered>${sale.delivered_at ? 'Not delivered yet' : '📦 Mark delivered'}</button>
        </div>
        ${sale.delivered_at ? `<p class="muted" style="font-size:12px;margin:8px 0 0">Delivered ${dateFmt(sale.delivered_at)} by ${esc(sale.delivered_by || '')}</p>` : ''}
        <button class="btn danger block" data-cancel style="margin-top:10px">Cancel sale</button>`}`;
      const oc = $('[data-open-client]', sh);
      if (oc) oc.onclick = () => openClient(sale.client_id);
      if (cancelled) {
        $('[data-restore-sale]', sh).onclick = (e) => busy(e.currentTarget, () => restoreSale().catch((err) => toast('err', 'Could not bring it back', err.message)));
        $('[data-delete-sale]', sh).onclick = async (e) => {
          const btn = e.currentTarget;
          const ok = await confirmSheet('Delete forever?', `${invNo(sale.id)} for ${sale.customer_name} and its receipt link will be gone for good. Stock does not change.`, 'Delete forever', true);
          if (!ok) return;
          busy(btn, async () => {
            try {
              const r = await api(`/api/sales/${sale.id}`, { method: 'DELETE' });
              S.data = r.state; S.todo = null; S.sales = S.sales.filter((s) => s.id !== sale.id);
              closeSheet(); renderShell();
              toast('ok', 'Deleted for good', invNo(sale.id));
            } catch (err) { toast('err', 'Could not delete', err.message); }
          });
        };
        return;
      }
      wireReceiptButtons(sh, sale);
      $('[data-edit-sale]', sh).onclick = async () => {
        if (!S.clients) await loadClients().catch(() => {});
        openNewSale({ edit: sale, onSaved: (fresh) => { sale = fresh; if (sh.isConnected) paint(); renderShell(); } });
      };
      $('[data-toggle-delivered]', sh).onclick = (e) => busy(e.currentTarget, async () => {
        const want = !sale.delivered_at;
        try {
          apply(await api(`/api/sales/${sale.id}/delivered`, { body: { delivered: want } }));
          S.todo = null;
          undoable(want ? 'Delivered 📦' : 'Marked not delivered', invNo(sale.id), async () => { apply(await api(`/api/sales/${sale.id}/delivered`, { body: { delivered: !want } })); S.todo = null; });
        } catch (err) { toast('err', err.message); }
      });
      wirePayments(sh, 'sale', sale, invNo(sale.id), apply);
      $('[data-toggle-paid]', sh).onclick = (e) => busy(e.currentTarget, async () => {
        try { await togglePaid('sale', sale, invNo(sale.id), apply); } catch (err) { toast('err', err.message); }
      });
      $('[data-cancel]', sh).onclick = async (e) => {
        const btn = e.currentTarget;
        const ok = await confirmSheet('Cancel this sale?', `${invNo(sale.id)} for ${sale.customer_name}. The pieces go back to stock.`, 'Yes, cancel it', true);
        if (!ok) return;
        busy(btn, async () => {
          try {
            apply(await api(`/api/sales/${sale.id}/cancel`, { body: {} }));
            undoable('Sale cancelled', `${invNo(sale.id)} · stock is back`, restoreSale);
          } catch (err) { toast('err', err.message); }
        });
      };
    };
    const apply = (r) => { sale = r.sale; S.data = r.state; if (sh.isConnected) paint(); renderShell(); S.onMoneyChange && S.onMoneyChange(); };
    const restoreSale = async () => {
      apply(await api(`/api/sales/${sale.id}/restore`, { body: {} }));
      toast('ok', 'Sale is back', `${invNo(sale.id)} · the pieces left stock again`);
    };
    paint();
  }

  // ---------- SALES VIEW ----------
  async function reloadSales() {
    const p = new URLSearchParams({ q: S.salesQ, status: S.salesStatus });
    const r = await api('/api/sales?' + p);
    S.sales = r.sales;
    if (S.view === 'sales') paintSalesList();
  }

  function renderSales() {
    $('#view').innerHTML = `
      <div class="section-head" style="margin-top:4px">
        <div class="section-title">Sales log</div>
        <div class="section-actions"><a class="btn sm" href="/api/export/sales.csv" download>${icon.csv}Export</a></div>
      </div>
      <div class="toolbar">
        <input class="input" id="sales-q" placeholder="Search client, @instagram, product…" value="${esc(S.salesQ)}" />
        <div class="filter-seg chips">
          ${[['all', 'All'], ['paid', 'Paid'], ['unpaid', 'Not paid'], ['cancelled', 'Cancelled']].map(([k, l]) => `<button class="chip ${S.salesStatus === k ? 'on' : ''}" data-st="${k}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="swipe-hint"><span class="sh-r">→ Swipe right: paid</span><span class="sh-l">Swipe left: delete ←</span></div>
      <div class="sales-list" id="sales-list">${S.sales.length ? '' : '<div class="skel"></div>'.repeat(4)}</div>`;
    if (S.sales.length) paintSalesList();
    let t;
    $('#sales-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { S.salesQ = e.target.value; reloadSales(); }, 250); };
    $$('[data-st]').forEach((b) => (b.onclick = () => { S.salesStatus = b.dataset.st; $$('[data-st]').forEach((x) => x.classList.toggle('on', x === b)); reloadSales(); }));
    reloadSales().catch((e) => toast('err', e.message));
  }

  function paintSalesList() {
    const el = $('#sales-list');
    if (!el) return;
    if (!S.sales.length) {
      el.innerHTML = `<div class="empty"><div class="em-ic">${icon.receipt}</div><b>${S.salesQ || S.salesStatus !== 'all' ? 'No sales match' : 'No sales yet'}</b>Tap <span style="color:var(--mint)">New sale</span> below to log the first one.</div>`;
      return;
    }
    el.innerHTML = S.sales.map((s) => `<div class="swipe ${s.cancelled_at ? 'is-cancelled' : ''}" data-sid="${s.id}">
      <div class="swipe-under" aria-hidden="true">
        <span class="su-paid">${s.cancelled_at ? '' : s.paid ? '↩ Not paid' : '✓ Paid'}</span>
        <span class="su-del">${icon.trash}${s.cancelled_at ? 'Delete forever' : 'Delete'}</span>
      </div>${saleRow(s)}</div>`).join('');
    $$('.sale', el).forEach((b) => (b.onclick = () => {
      if (b._swiped) { b._swiped = false; return; }
      openSaleDetail(+b.dataset.id).catch((e) => toast('err', e.message));
    }));
    $$('.swipe', el).forEach(attachSwipe);
    peekSwipeOnce(el);
  }

  // ---------- swipe a sale: right = paid / not paid, left = delete ----------
  function attachSwipe(row) {
    const card = $('.sale', row);
    const id = +row.dataset.sid;
    let x0 = 0, y0 = 0, dx = 0, mode = null, pid = null;
    const limit = () => Math.min(140, (row.offsetWidth || 320) * 0.38);
    const set = (x, anim) => {
      card.style.transition = anim ? 'transform .28s cubic-bezier(.2,.8,.2,1)' : 'none';
      card.style.transform = x ? `translateX(${x}px)` : '';
      row.classList.toggle('to-paid', x > 8);
      row.classList.toggle('to-del', x < -8);
      row.classList.toggle('armed', Math.abs(x) >= limit());
    };
    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || row.classList.contains('is-busy')) return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; mode = null; pid = e.pointerId;
    });
    card.addEventListener('pointermove', (e) => {
      if (pid !== e.pointerId) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (!mode) {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        mode = Math.abs(mx) > Math.abs(my) * 1.3 ? 'swipe' : 'scroll';
        if (mode === 'swipe') { try { card.setPointerCapture(pid); } catch { /* old browsers */ } }
      }
      if (mode !== 'swipe') return;
      const sale = S.sales.find((s) => s.id === id);
      dx = mx;
      if (dx > 0 && sale && sale.cancelled_at) dx = Math.min(dx, 24) * 0.5; // a cancelled sale can't be paid
      const L = limit(); // rubber band past the line
      const shown = Math.abs(dx) > L ? Math.sign(dx) * (L + (Math.abs(dx) - L) * 0.35) : dx;
      const wasArmed = row.classList.contains('armed');
      set(shown, false);
      if (!wasArmed && row.classList.contains('armed') && navigator.vibrate) navigator.vibrate(12);
    });
    const end = (e) => {
      if (pid !== e.pointerId) return;
      pid = null;
      if (mode !== 'swipe') return;
      card._swiped = true; setTimeout(() => { card._swiped = false; }, 350);
      const armed = Math.abs(dx) >= limit();
      const sale = S.sales.find((s) => s.id === id);
      if (!armed || !sale) return set(0, true);
      if (dx < 0) swipeDelete(row, sale); else if (!sale.cancelled_at) swipePaid(row, sale); else set(0, true);
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', (e) => { if (pid === e.pointerId) { pid = null; set(0, true); } });
  }

  const resetSwipe = (row) => {
    const card = $('.sale', row);
    if (!card) return;
    card.style.transition = 'transform .28s cubic-bezier(.2,.8,.2,1)'; card.style.transform = '';
    row.classList.remove('to-paid', 'to-del', 'armed', 'is-busy');
  };
  // slides the card away, then folds the row up
  const flyAway = (row) => new Promise((done) => {
    if (!row.isConnected) return done();
    const card = $('.sale', row);
    const dir = row.classList.contains('to-paid') ? 1 : -1;
    card.style.transition = 'transform .25s ease-in, opacity .25s'; card.style.transform = `translateX(${dir * 110}%)`; card.style.opacity = '0';
    setTimeout(() => {
      row.style.height = row.offsetHeight + 'px';
      requestAnimationFrame(() => { row.classList.add('folding'); row.style.height = '0px'; });
      setTimeout(done, 260);
    }, 230);
  });
  const replaceSale = (sale) => { S.sales = S.sales.map((s) => (s.id === sale.id ? sale : s)); };
  const keepInFilter = (sale) => S.salesStatus === 'all'
    || (S.salesStatus === 'paid' && sale.paid && !sale.cancelled_at)
    || (S.salesStatus === 'unpaid' && !sale.paid && !sale.cancelled_at)
    || (S.salesStatus === 'cancelled' && !!sale.cancelled_at);

  async function swipePaid(row, sale) {
    row.classList.add('is-busy');
    const want = !sale.paid;
    try {
      const r = await api(`/api/sales/${sale.id}/paid`, { body: { paid: want } });
      S.data = r.state;
      if (navigator.vibrate) navigator.vibrate(want ? [10, 40, 10] : 15);
      replaceSale(r.sale);
      if (!keepInFilter(r.sale)) { await flyAway(row); S.sales = S.sales.filter((s) => s.id !== sale.id); }
      if (S.view === 'sales') {
        paintSalesList();
        const fresh = $(`.swipe[data-sid="${sale.id}"]`);
        if (fresh) fresh.classList.add(want ? 'pop-paid' : 'pop-unpaid');
      }
      undoable(want ? (sale.paid_amount > 0 ? 'Rest paid ✓' : 'Paid ✓') : 'Marked as not paid', `${invNo(sale.id)} · ${sale.customer_name}`, async () => {
        // undo only what this swipe did: delete the payment it added, or bring back the ones it removed
        const ch = r.change || {};
        const u = ch.added ? await api('/api/payments/delete', { body: { ids: [ch.added] } })
          : ch.removed && ch.removed.length ? await api('/api/payments/delete', { body: { ids: ch.removed, deleted: false } })
            : await api(`/api/sales/${sale.id}/paid`, { body: { paid: !want } });
        S.data = u.state; replaceSale(u.sale);
        if (S.view === 'sales') reloadSales().catch(() => {});
      });
    } catch (e) { resetSwipe(row); toast('err', 'Could not save', e.message); }
  }

  async function swipeDelete(row, sale) {
    row.classList.add('is-busy');
    // an active sale is cancelled first: out of the money, pieces back in stock, Undo is one tap
    if (!sale.cancelled_at) {
      try {
        const r = await api(`/api/sales/${sale.id}/cancel`, { body: {} });
        S.data = r.state;
        await flyAway(row);
        S.sales = S.sales.filter((s) => s.id !== sale.id);
        if (S.view === 'sales') paintSalesList();
        undoable('Sale deleted', `${invNo(sale.id)} · pieces are back in stock`, async () => {
          const u = await api(`/api/sales/${sale.id}/restore`, { body: {} });
          S.data = u.state;
          toast('ok', 'Sale is back', `${invNo(sale.id)} · ${sale.customer_name}`);
          if (S.view === 'sales') reloadSales().catch(() => {});
        });
      } catch (e) { resetSwipe(row); toast('err', 'Could not delete', e.message); }
      return;
    }
    // a cancelled sale can be wiped for good: this asks first, there is no undo
    const ok = await confirmSheet('Delete forever?', `${invNo(sale.id)} for ${sale.customer_name} and its receipt link will be gone for good. Stock does not change.`, 'Delete forever', true);
    if (!ok) return resetSwipe(row);
    try {
      const r = await api(`/api/sales/${sale.id}`, { method: 'DELETE' });
      S.data = r.state; S.todo = null;
      await flyAway(row);
      S.sales = S.sales.filter((s) => s.id !== sale.id);
      if (S.view === 'sales') paintSalesList();
      toast('ok', 'Deleted for good', invNo(sale.id));
    } catch (e) { resetSwipe(row); toast('err', 'Could not delete', e.message); }
  }

  // the first time, the top sale wiggles to show it can be swiped
  function peekSwipeOnce(list) {
    let seen = false;
    try { seen = localStorage.getItem('ys-swipe-peek') === '1'; } catch { /* private mode */ }
    if (seen) return;
    const first = $('.swipe:not(.is-cancelled)', list);
    if (!first) return;
    try { localStorage.setItem('ys-swipe-peek', '1'); } catch { /* private mode */ }
    setTimeout(() => { if (first.isConnected) first.classList.add('peek'); }, 500);
  }

  function saleRow(s) {
    {
      const pcs = s.items.reduce((t, i) => t + i.qty, 0);
      const state = s.cancelled_at ? '<span class="pill cancelled">Cancelled</span>' : payPill(s);
      return `<button class="sale ${s.cancelled_at ? 'is-cancelled' : s.paid ? '' : 'is-unpaid'}" data-id="${s.id}">
        <div class="main">
          <div class="top"><span class="inv">${invNo(s.id)}</span><span class="who" dir="auto">${esc(s.customer_name)}</span>${state}${s.delivered_at && !s.cancelled_at ? '<span class="pill done" title="Delivered">📦</span>' : ''}${s.gift ? '<span class="pill gift" title="Gift">🎁</span>' : ''}</div>
          <div class="items">${s.items.map((i) => `<span class="mini ${i.print_type !== 'none' ? 'print' : ''}"><i class="sw" style="background:${esc(i.hex)}"></i>${i.qty}× ${esc(i.product)} ${esc(i.color)} ${esc(i.size)}${i.print_type === 'front' ? ' · F' : i.print_type === 'front_back' ? ' · F+B' : ''}</span>`).join('')}</div>
          <div class="when">${dateFmt(s.created_at)} · ${esc(s.created_by)}${contactOf(s) ? ` · <span style="white-space:nowrap">${esc(contactOf(s))}</span>` : ''}</div>
        </div>
        <div class="amt"><b class="num">${fmt(s.total)}</b><span class="muted" style="font-size:12px">${pcs} pc${pcs === 1 ? '' : 's'} · ${esc(cur())}</span></div>
      </button>`;
    }
  }

  // ---------- CLIENTS ----------
  // no order for this long = quiet (Settings → win-back days; 60 when win-back is off)
  const quietDays = () => { const d = Number(S.data && S.data.settings.winback_days); return d > 0 ? d : 60; };
  const lastLabel = (iso) => { const d = daysAgo(iso); return d === 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : d < 365 ? `${Math.round(d / 30)} months ago` : 'over a year ago'; };
  const everyLabel = (d) => (d <= 1 ? 'every day or two' : d < 14 ? `every ~${d} days` : d < 60 ? `every ~${Math.round(d / 7)} weeks` : `every ~${Math.round(d / 30)} months`);
  function clientTags(c) {
    const t = [];
    const d = c.last_order_at ? daysAgo(c.last_order_at) : null;
    if (c.vip) t.push(['vip', `👑 VIP · #${c.rank}`]);
    if (c.orders >= 3) t.push(['regular', 'Regular']);
    else if (c.orders === 1 && d != null && d <= 30) t.push(['new', 'New client']);
    if (d != null && d >= quietDays()) t.push(['quiet', `Quiet · ${lastLabel(c.last_order_at).replace(' ago', '')}`]);
    if (c.unpaid_count) t.push(['owes', `Owes ${fmt(c.unpaid_amount)}`]);
    return t;
  }
  async function loadClients() {
    const r = await api('/api/clients');
    S.clients = r.clients;
    return r.clients;
  }
  const contactLine = (c) => {
    const parts = [];
    if (c.phone) parts.push(`<span class="ct-wa">${icon.wa}${esc(c.phone)}</span>`);
    if (c.instagram) parts.push(`<span class="ct-ig">${icon.ig}@${esc(c.instagram)}</span>`);
    return parts.join('') || '<span class="muted">No number saved</span>';
  };

  function renderClients() {
    $('#view').innerHTML = `
      <div class="section-head" style="margin-top:4px">
        <div class="section-title">Clients <span class="count-tag" id="cl-count">${S.clients ? S.clients.length : ''}</span></div>
        <div class="section-actions">
          <a class="btn sm" href="/api/export/clients.csv" download>${icon.csv}Export</a>
          <button class="btn sm primary" id="cl-add">${icon.plus}Add client</button>
        </div>
      </div>
      <div class="toolbar">
        <input class="input" id="cl-q" placeholder="Search name, number, @instagram…" value="${esc(S.clientsQ)}" autocomplete="off" />
        <div class="filter-seg chips">
          ${[['all', 'All'], ['vip', '👑 VIP'], ['unpaid', 'Owes money'], ['quiet', 'Quiet']].map(([k, l]) => `<button class="chip ${S.clientsFilter === k ? 'on' : ''}" data-cf="${k}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="client-list" id="client-list">${S.clients ? '' : '<div class="skel"></div>'.repeat(4)}</div>`;
    if (S.clients) paintClients();
    $('#cl-q').oninput = (e) => { S.clientsQ = e.target.value; paintClients(); };
    $$('[data-cf]').forEach((b) => (b.onclick = () => { S.clientsFilter = b.dataset.cf; $$('[data-cf]').forEach((x) => x.classList.toggle('on', x === b)); paintClients(); }));
    $('#cl-add').onclick = () => openClientEditor(null, (c) => openClient(c.id));
    loadClients().then(() => { if (S.view === 'clients') paintClients(); }).catch((e) => toast('err', e.message));
  }

  function matchClients(list, q, withNote = true) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return list;
    const ig = q.replace(/^@/, ''), digits = q.replace(/\D/g, '');
    return list.filter((c) => c.name.toLowerCase().includes(q) || (c.instagram && c.instagram.toLowerCase().includes(ig))
      || (digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits)) || (withNote && c.note && c.note.toLowerCase().includes(q)));
  }

  function paintClients() {
    const el = $('#client-list');
    if (!el || !S.clients) return;
    const count = $('#cl-count'); if (count) count.textContent = S.clients.length;
    let list = matchClients(S.clients, S.clientsQ);
    if (S.clientsFilter === 'unpaid') list = list.filter((c) => c.unpaid_count > 0);
    if (S.clientsFilter === 'vip') list = list.filter((c) => c.vip).sort((a, b) => a.rank - b.rank);
    if (S.clientsFilter === 'quiet') list = list.filter((c) => c.last_order_at && daysAgo(c.last_order_at) >= quietDays()).sort((a, b) => b.spent - a.spent);
    const emptyText = { vip: ['No VIPs yet', 'Your 20 best clients by money spent show here.'], quiet: ['Nobody is quiet', `Clients who haven't ordered in ${quietDays()}+ days show here.`],
      unpaid: ['Nobody owes money', 'Every sale is paid.'] }[S.clientsFilter];
    if (!list.length) {
      el.innerHTML = `<div class="empty"><div class="em-ic">${icon.users}</div><b>${!S.clients.length ? 'No clients yet' : S.clientsQ ? 'No clients match' : emptyText ? emptyText[0] : 'No clients match'}</b>${!S.clients.length ? 'Every sale saves its client here. You can also tap <span style="color:var(--mint)">Add client</span>.' : S.clientsQ || !emptyText ? 'Try another name or number.' : emptyText[1]}</div>`;
      return;
    }
    el.innerHTML = (S.clientsFilter === 'vip' ? '<p class="cl-filter-note">Your 20 best clients by money spent. Treat them well 🖤</p>' : S.clientsFilter === 'quiet' ? `<p class="cl-filter-note">No order in ${quietDays()}+ days — biggest spenders first. A message with a new drop can bring them back.</p><button class="btn sm wb-open" data-wb-open>👋 Send win-back messages</button>` : '')
      + list.map((c) => `<button class="client ${c.vip ? 'is-vip' : ''}" data-cid="${c.id}">
      ${S.clientsFilter === 'vip' ? `<span class="rank ${c.rank <= 3 ? 'r' + c.rank : ''}">${c.rank}</span>` : ''}${avatar(c.name)}
      <div class="main"><div class="nm" dir="auto">${esc(c.name)}${c.vip && S.clientsFilter !== 'vip' ? ' <span class="vip-tag" title="Top 20 client">👑</span>' : ''}</div><div class="ct">${contactLine(c)}</div>
        ${c.last_order_at ? `<div class="cl-last ${daysAgo(c.last_order_at) >= quietDays() ? 'quiet' : ''}">Last order ${lastLabel(c.last_order_at)}</div>` : ''}</div>
      <div class="amt">${c.orders ? `<b class="num">${fmt(c.spent)}</b><span class="muted">${c.orders} order${c.orders === 1 ? '' : 's'} · ${esc(cur())}</span>` : '<span class="pill new">No orders yet</span>'}
        ${c.unpaid_count ? `<span class="pill unpaid">Owes ${fmt(c.unpaid_amount)}</span>` : ''}</div>
    </button>`).join('');
    $$('[data-cid]', el).forEach((b) => (b.onclick = () => openClient(+b.dataset.cid)));
    const wbo = $('[data-wb-open]', el); if (wbo) wbo.onclick = () => openWinback();
  }

  async function openClient(id) {
    const sh = openSheet(`${sheetHead('Client')}<div data-body>${'<div class="skel sm"></div>'.repeat(4)}</div>`);
    let data;
    try { data = await api(`/api/clients/${id}`); } catch (e) { $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    const paint = () => {
      const { client: c, sales, profile: P } = data;
      const tags = clientTags(c);
      $('[data-body]', sh).innerHTML = `
        <div class="cl-hero">${avatar(c.name, 'lg')}
          <div class="cl-id"><div class="nm" dir="auto">${esc(c.name)}</div>
            <div class="muted">Client since ${dateOnly(P && P.first_order_at && P.first_order_at < c.created_at ? P.first_order_at : c.created_at)}${c.last_order_at ? ` · last order ${lastLabel(c.last_order_at)}` : ''}</div></div></div>
        ${tags.length ? `<div class="cl-tags">${tags.map(([k, l]) => `<span class="cl-tag ${k}">${esc(l)}</span>`).join('')}</div>` : ''}
        <div class="cl-stats">
          <div><span>Orders</span><b class="num">${c.orders}</b></div>
          <div><span>Spent</span><b class="num">${fmt(c.spent)}<small>${esc(cur())}</small></b></div>
          <div class="${c.unpaid_count ? 'owes' : ''}"><span>Not paid</span><b class="num">${fmt(c.unpaid_amount)}<small>${esc(cur())}</small></b></div>
        </div>
        ${P && c.orders ? `<div class="cl-prof">
          <div class="cp-facts">
            <div><span>Average order</span><b class="num">${fmt(P.avg_order)} <small>${esc(cur())}</small></b></div>
            <div><span>Pieces bought</span><b class="num">${P.pieces}${P.printed ? ` <small>· ${P.printed} printed</small>` : ''}</b></div>
            <div><span>Comes back</span><b>${P.every_days != null ? everyLabel(P.every_days) : 'one order so far'}</b></div>
            <div><span>Spend rank</span><b>${c.rank ? `#${c.rank} <small>of ${data.buyers}</small>` : '—'}</b></div>
          </div>
          ${P.sizes.length ? `<div class="cp-lbl">Usually buys</div><div class="cp-sizes">${P.sizes.map((x) => `<span class="cp-size"><b>${esc(x.size === 'ONE SIZE' ? '1SZ' : x.size)}</b>${esc(x.product)}<small>${x.n === x.of ? (x.of === 1 ? '1 piece' : `all ${x.of}`) : `${x.n} of ${x.of}`}</small></span>`).join('')}</div>` : ''}
          ${P.colors.length ? `<div class="cp-lbl">Favourite colors</div><div class="cp-colors">${P.colors.map((x) => `<span><i class="sw" style="background:${esc(x.hex)}"></i>${esc(x.color)} <small>${x.n}</small></span>`).join('')}</div>` : ''}
        </div>` : ''}
        ${P && (P.catalog.orders || P.catalog.waiting.length) ? `<div class="cl-cat">
          ${P.catalog.orders ? `<button class="cc-row" data-cat-orders>🛍️ ${P.catalog.orders} catalog order${P.catalog.orders === 1 ? '' : 's'}${P.catalog.open ? ` <span class="pill unpaid">${P.catalog.open} waiting</span>` : ''}${icon.chevron}</button>` : ''}
          ${P.catalog.waiting.length ? `<button class="cc-row" data-cat-back>🔔 Waiting for ${P.catalog.waiting.map((w) => `${esc(w.product)} ${esc(w.color)} ${esc(w.size)}`).join(', ')}${icon.chevron}</button>` : ''}
        </div>` : ''}
        ${c.orders && c.last_order_at && daysAgo(c.last_order_at) >= quietDays() && Number(S.data.settings.winback_days) > 0 ? `<div class="cl-cat"><button class="cc-row" data-winback>👋 Send a win-back message${P && P.winback_at ? ` <span class="pill ok">${esc(sentLabel(P.winback_at))}</span>` : ''}${icon.chevron}</button></div>` : ''}
        ${c.phone || c.instagram ? `<div class="actions-grid cl-contact">
          ${c.phone ? `<a class="btn wa" href="https://wa.me/${waDigits(c.phone)}" target="_blank" rel="noopener">${icon.wa}${esc(c.phone)}</a>` : ''}
          ${c.instagram ? `<a class="btn ig" href="https://ig.me/m/${encodeURIComponent(c.instagram)}" target="_blank" rel="noopener">${icon.ig}@${esc(c.instagram)}</a>` : ''}
        </div>` : '<p class="muted" style="font-size:13px;margin:0 0 12px">No WhatsApp number or Instagram saved yet — tap Edit to add one.</p>'}
        ${c.note ? `<div class="cl-note">${esc(c.note)}</div>` : ''}
        <button class="btn primary block" data-sell>${icon.plus}New sale for ${esc(c.name.split(' ')[0])}</button>
        <div class="actions-grid" style="margin-top:10px">
          <button class="btn" data-edit>${icon.edit}Edit</button>
          <button class="btn danger" data-remove>Remove</button>
        </div>
        <div class="label" style="margin:22px 0 10px">Orders${sales.length ? ` · ${sales.length}` : ''}</div>
        <div class="sales-list">${sales.length ? sales.map(saleRow).join('') : '<p class="muted" style="font-size:13px">No orders yet.</p>'}</div>`;
      $$('.sale', sh).forEach((b) => (b.onclick = () => openSaleDetail(+b.dataset.id).catch((e) => toast('err', e.message))));
      $('[data-sell]', sh).onclick = () => {
        const usual = P && P.sizes.map((x) => productById(x.product_id)).find((p) => p && !p.archived);
        closeSheet(); openNewSale({ client: c, ...(usual ? { product_id: usual.id } : {}) });
      };
      $('[data-edit]', sh).onclick = () => openClientEditor(c, (saved) => { data.client = { ...data.client, ...saved }; paint(); });
      const co = $('[data-cat-orders]', sh); if (co) co.onclick = () => openShopOrders();
      const cb = $('[data-cat-back]', sh); if (cb) cb.onclick = () => openBackRequests();
      const wb = $('[data-winback]', sh); if (wb) wb.onclick = () => openWinback(c.id);
      $('[data-remove]', sh).onclick = async () => {
        const ok = await confirmSheet(`Remove ${c.name}?`, 'They will be hidden from your clients. Their sales and receipts stay. If you sell to them again they come back.', 'Yes, remove', true);
        if (!ok) return;
        try {
          await api(`/api/clients/${c.id}/archive`, { body: { archived: true } });
          closeSheet(); await refreshClients();
          undoable(`${c.name} removed`, 'Their sales are kept', async () => {
            await api(`/api/clients/${c.id}/archive`, { body: { archived: false } });
            await refreshClients(); toast('ok', 'Undone', `${c.name} is back`);
          });
        } catch (err) { toast('err', 'Could not remove', err.message); }
      };
    };
    paint();
  }
  async function refreshClients() {
    await loadClients().catch(() => {});
    if (S.view === 'clients') paintClients();
  }

  function openClientEditor(c, onSaved) {
    const editing = !!c;
    const sh = openSheet(`${sheetHead(editing ? 'Edit client' : 'New client')}
      <div class="field"><label>Name</label><input class="input" data-f="name" dir="auto" placeholder="Client name" value="${esc(c ? c.name : '')}" autocomplete="off" /></div>
      <div class="field"><label>WhatsApp number</label>
        <div class="contact-input"><span class="ci-icon ${c && c.phone ? 'phone' : ''}">${icon.wa}</span>
        <input class="input" data-f="phone" type="tel" inputmode="tel" placeholder="0944 123 456" value="${esc(c ? c.phone : '')}" autocomplete="off" /></div></div>
      <div class="field"><label>Instagram</label>
        <div class="contact-input"><span class="ci-icon ${c && c.instagram ? 'instagram' : ''}">${icon.ig}</span>
        <input class="input" data-f="instagram" placeholder="@username" value="${esc(c && c.instagram ? '@' + c.instagram : '')}" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" /></div></div>
      <div class="field"><label>Note (size, address, likes…)</label><input class="input" data-f="note" placeholder="Optional" value="${esc(c ? c.note : '')}" /></div>
      ${editing && c.orders ? `<label class="switch rename-sales" data-rename-row hidden style="margin-bottom:12px"><span>Also change the name on their ${c.orders} past receipt${c.orders === 1 ? '' : 's'}</span><input type="checkbox" data-rename-sales checked /></label>` : ''}
      <button class="btn primary block" data-save>${editing ? 'Save changes' : 'Save client'}</button>`);
    const f = (k) => $(`[data-f="${k}"]`, sh);
    const renameRow = $('[data-rename-row]', sh);
    if (renameRow) f('name').addEventListener('input', () => { renameRow.hidden = f('name').value.trim() === c.name; });
    f('phone').oninput = (e) => { e.target.previousElementSibling.className = 'ci-icon ' + (isPhone(e.target.value) ? 'phone' : ''); };
    f('instagram').oninput = (e) => { e.target.previousElementSibling.className = 'ci-icon ' + (e.target.value.trim() ? 'instagram' : ''); };
    if (!editing && matchMedia('(hover: hover)').matches) setTimeout(() => f('name').focus(), 250);
    $('[data-save]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const body = { name: f('name').value, phone: f('phone').value.trim(), instagram: f('instagram').value, note: f('note').value,
        update_sales: !!(renameRow && !renameRow.hidden && $('[data-rename-sales]', sh).checked) };
      if (!body.name.trim()) { f('name').focus(); return toast('err', 'Client name is missing'); }
      if (body.phone && !isPhone(body.phone)) { f('phone').focus(); return toast('err', 'Check the number', 'Digits only, like 0944 123 456'); }
      try {
        const r = await api(editing ? `/api/clients/${c.id}` : '/api/clients', { method: editing ? 'PUT' : 'POST', body });
        closeSheet(); await refreshClients();
        const n = (r.updated_sales || []).length;
        toast('ok', editing ? 'Client saved' : 'Client added', n ? `${r.client.name} · name changed on ${n} receipt${n === 1 ? '' : 's'}` : r.client.name);
        if (n) { S.sales = []; remakeReceipts(r.updated_sales); }
        onSaved && onSaved(r.client);
      } catch (err) { toast('err', 'Could not save', err.message); }
    });
  }

  // Branded dropdown under the client-name box: saved clients, searchable by name, number or @instagram.
  function attachClientPicker(input, onPick) {
    const pop = document.createElement('div');
    pop.className = 'combo-pop hidden';
    pop.id = 'combo-' + Math.random().toString(36).slice(2);
    pop.setAttribute('role', 'listbox');
    const wrap = document.createElement('div');
    wrap.className = 'combo';
    input.before(wrap);
    wrap.append(input, pop);
    Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': pop.id }).forEach(([k, v]) => input.setAttribute(k, v));
    let list = [], active = -1;
    const mark = (text, q) => {
      const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
      return i < 0 ? esc(text) : `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.length))}</mark>${esc(text.slice(i + q.length))}`;
    };
    const hide = () => { pop.classList.add('hidden'); input.setAttribute('aria-expanded', 'false'); active = -1; };
    const paint = () => {
      if (document.activeElement !== input || !S.clients) return hide();
      const q = input.value.trim();
      list = matchClients(S.clients, q, false).slice(0, 6);
      if (!list.length || (list.length === 1 && list[0].name.toLowerCase() === q.toLowerCase())) return hide();
      pop.innerHTML = `<div class="combo-head">${q ? 'Saved clients' : 'Recent clients'}<span>${S.clients.length} saved</span></div>`
        + list.map((c, i) => `<button type="button" tabindex="-1" class="combo-opt ${i === active ? 'on' : ''}" role="option" aria-selected="${i === active}" data-i="${i}">
          ${avatar(c.name, 'sm')}<span class="co-main"><b dir="auto">${mark(c.name, q)}</b><small>${clientContact(c) ? esc(clientContact(c)) : 'No number saved'}</small></span>
          <span class="co-meta">${c.orders ? `${c.orders} order${c.orders === 1 ? '' : 's'}` : 'New'}</span></button>`).join('');
      pop.classList.remove('hidden');
      input.setAttribute('aria-expanded', 'true');
    };
    const pick = (c) => { hide(); onPick(c); };
    input.addEventListener('focus', paint);
    input.addEventListener('input', () => { active = -1; paint(); });
    input.addEventListener('blur', () => setTimeout(hide, 150));
    input.addEventListener('keydown', (e) => {
      if (pop.classList.contains('hidden')) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
        paint();
      } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(list[active]); }
      else if (e.key === 'Escape') { e.stopPropagation(); hide(); }
    });
    pop.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the keyboard open while tapping
    pop.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) pick(list[+b.dataset.i]); });
    return { refresh: paint };
  }

  // ---------- TO DO: orders → design → DTF printing → delivered ----------
  // Every sale and wholesale order shows up under Orders by itself. Orders with a print also go to the designer,
  // then to the printer. Ticking an order means it was handed over (the sale / wholesale order is marked delivered).
  const LISTS = {
    order: { icon: '📦', en: 'Orders', who: 'Team', verb: 'Delivered', empty: 'Every new sale and wholesale order shows up here by itself.' },
    design: { icon: '🎨', en: 'Designs', verb: 'Design sent to print', empty: 'Orders with a print show up here for the design.' },
    print: { icon: '🖨️', en: 'DTF printing', verb: 'Printed', empty: 'When a design is sent to print it moves here.' },
    general: { icon: '📋', en: 'Other', who: 'Anyone', verb: 'Done', empty: 'Tap “Add task” for anything else.' },
  };
  Object.assign(S, { todo: null, todoTab: null, todoType: 'all', todoQ: '' });
  const cap = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());
  // my open tasks + the team's open orders
  const myOpen = (counts) => { const c = counts || (S.data && S.data.stats.tasks_open) || {}; return (c[S.me] || 0) + (c[''] || 0); };
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.round(h / 24);
    return d < 8 ? `${d} day${d === 1 ? '' : 's'} ago` : dateOnly(iso);
  };
  const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  async function loadTodo(done = false) {
    S.todo = await api(`/api/tasks${done ? '?status=done' : ''}`);
    S.todo.done = done;
    if (S.data) S.data.stats.tasks_open = S.todo.counts;
    return S.todo;
  }
  const isLate = (t) => t.status === 'open' && t.due_date && t.due_date < todayISO();
  function todoFilter(list) {
    const q = S.todoQ.trim().toLowerCase();
    return list.filter((t) => {
      if (S.todoType === 'sale' && t.source_type !== 'sale') return false;
      if (S.todoType === 'ws' && t.source_type !== 'ws') return false;
      if (S.todoType === 'unpaid' && !(t.source && !t.source.paid)) return false;
      if (S.todoType === 'late' && !isLate(t)) return false;
      if (S.todoType === 'mine' && t.assignee !== S.me && t.assignee !== '') return false;
      if (q && !`${t.title} ${t.details}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }
  const sortTasks = (list) => [...list].sort((a, b) => (isLate(b) - isLate(a)) || ((a.due_date || '9') < (b.due_date || '9') ? -1 : (a.due_date || '9') > (b.due_date || '9') ? 1 : 0) || (b.id - a.id));

  function renderTodo() {
    const T = S.todo;
    const done = S.todoTab === 'done';
    if (!T || T.done !== done) {
      $('#view').innerHTML = `<div class="section-head" style="margin-top:4px"><div class="section-title">To do</div></div>${'<div class="skel"></div>'.repeat(4)}`;
      loadTodo(done).then(() => { if (S.view === 'todo') renderShell(); }).catch((e) => toast('err', e.message));
      return;
    }
    const roles = T.roles;
    if (!S.todoTab) S.todoTab = 'order';
    const tab = S.todoTab;
    const of = (l) => T.tasks.filter((t) => t.list === l);
    const tasks = sortTasks(todoFilter(done ? T.tasks : of(tab)));
    const lateN = done ? 0 : T.tasks.filter(isLate).length;
    const pushOn = 'Notification' in window && Notification.permission === 'granted' && S.pushOn;
    const typeChips = [['all', 'All'], ['sale', '🛍️ Sales'], ['ws', '🏬 Wholesale'], ['unpaid', 'Not paid'], ['late', `Late${lateN ? ' · ' + lateN : ''}`], ['mine', 'Mine']];
    $('#view').innerHTML = `
      <div class="section-head" style="margin-top:4px">
        <div class="section-title">To do</div>
        <div class="section-actions"><button class="btn sm ${pushOn ? '' : 'primary'}" data-push>${pushOn ? '🔔 Notifications on' : '🔔 Turn on notifications'}</button></div>
      </div>
      <div class="todo-tabs">
        ${['order', 'design', 'print', 'general'].map((l) => {
          const n = done ? null : of(l).length;
          return `<button class="todo-tab ${tab === l ? 'on' : ''} ${l === 'order' ? 'main' : ''}" data-tt="${l}"><span class="ic">${LISTS[l].icon}</span>
            <span class="tx"><b>${LISTS[l].en}</b><small>${LISTS[l].who || cap(roles[l])}</small></span>${n ? `<span class="n num">${n}</span>` : ''}</button>`;
        }).join('')}
        <button class="todo-tab done ${done ? 'on' : ''}" data-tt="done"><span class="ic">✓</span><span class="tx"><b>Done</b><small>History</small></span></button>
      </div>
      <div class="todo-filters">
        <input class="input" id="todo-q" placeholder="Search client, order no., product…" value="${esc(S.todoQ)}" autocomplete="off" />
        <div class="chips filter-seg">${typeChips.map(([k, l]) => `<button class="chip ${S.todoType === k ? 'on' : ''}" data-ty="${k}">${l}</button>`).join('')}</div>
      </div>
      ${done ? '' : `<div class="actions-grid todo-actions">
        <button class="btn wa" data-wa-list ${tasks.length ? '' : 'disabled'}>${icon.wa}Send this list on WhatsApp</button>
        <button class="btn" data-add-task>${icon.plus}Add task</button>
      </div>`}
      <div class="todo-list" id="todo-list"></div>`;
    $$('[data-tt]').forEach((b) => (b.onclick = () => { S.todoTab = b.dataset.tt; renderTodo(); }));
    $$('[data-ty]').forEach((b) => (b.onclick = () => { S.todoType = b.dataset.ty; renderTodo(); }));
    let qt;
    $('#todo-q').oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { S.todoQ = e.target.value; paintTodo(sortTasks(todoFilter(done ? T.tasks : of(tab))), tab); }, 150); };
    $('[data-push]').onclick = (e) => (pushOn ? openPushSheet() : enablePush(e.currentTarget));
    const wa = $('[data-wa-list]'); if (wa) wa.onclick = () => sendTodoList(tab, sortTasks(todoFilter(of(tab))));
    const add = $('[data-add-task]'); if (add) add.onclick = () => openTaskEditor(null, tab === 'order' ? 'general' : tab);
    paintTodo(tasks, tab);
  }

  // where an order is: Design → Print → Delivered
  function stageBar(t) {
    const s = t.source && t.source.stages;
    if (!s) return '';
    const step = (key, todo, did) => {
      const st = s[key];
      return st ? `<span class="stg ${st}">${st === 'done' ? `✓ ${did}` : todo}</span>` : '';
    };
    const ws = t.source_type === 'ws' && t.source.status === 'pending' ? '<span class="stg wait">⏳ To accept</span>' : '';
    return `<div class="stages">${ws}${step('design', '🎨 Design to do', 'Designed')}${step('print', '🖨️ To print', 'Printed')}${step('order', '📦 To deliver', 'Delivered')}</div>`;
  }

  function paintTodo(tasks, tab) {
    const el = $('#todo-list');
    if (!el) return;
    const done = tab === 'done';
    if (!tasks.length) {
      el.innerHTML = `<div class="empty"><div class="em-ic">${done ? '✓' : LISTS[tab].icon}</div><b>${S.todoQ || S.todoType !== 'all' ? 'Nothing matches' : done ? 'Nothing done yet' : 'All clear 🎉'}</b>${S.todoQ || S.todoType !== 'all' ? 'Try another filter.' : done ? '' : LISTS[tab].empty}</div>`;
      return;
    }
    el.innerHTML = tasks.map((t) => {
      const late = isLate(t);
      const src = t.source;
      const pcs = t.items.reduce((a, i) => a + i.qty, 0);
      const waitingPrint = t.list === 'order' && src && (src.stages.design === 'open' || src.stages.print === 'open');
      const kind = t.source_type === 'ws' ? '<span class="kind k-ws">🏬 Wholesale</span>' : t.source_type === 'sale' ? '<span class="kind k-sale">🛍️ Sale</span>' : `<span class="kind k-gen">${LISTS[t.list].icon} ${t.list === 'general' ? 'Task' : LISTS[t.list].en}</span>`;
      const verb = t.status === 'done' ? 'Undo' : LISTS[t.list].verb;
      const toAccept = t.status === 'open' && t.list === 'order' && t.source_type === 'ws' && src && src.status === 'pending';
      return `<article class="task ${t.status === 'done' ? 'is-done' : ''} ${late ? 'late' : ''}" data-tid="${t.id}">
        <div class="tk-top">
          ${kind}
          ${src ? `<span class="tk-no">${esc(src.no)}</span>` : ''}
          ${src && t.source_type ? (src.paid ? '<span class="pill paid">Paid</span>' : '<span class="pill unpaid">Not paid</span>') : ''}
          ${src && src.gift ? '<span class="pill gift">🎁</span>' : ''}
          ${src ? `<b class="tk-total num">${fmt(src.total)}</b>` : ''}
        </div>
        <div class="tk-main" ${t.source_type ? `data-src="${t.source_type}:${t.source_id}"` : `data-open-task="${t.id}"`}>
          <div class="tk-title" dir="auto">${esc(src ? src.client : t.title)}</div>
          ${t.items.length ? `<div class="items">${t.items.map((i) => `<span class="mini ${i.print && i.print !== 'none' ? 'print' : ''}"><i class="sw" style="background:${esc(i.hex)}"></i>${i.qty}× ${esc(i.product)} ${esc(i.color)} ${esc(i.size)}${i.print === 'front_back' ? ' · F+B' : i.print === 'front' ? ' · F' : ''}</span>`).join('')}</div>`
    : t.details ? `<div class="tk-details" dir="auto">${esc(t.details)}</div>` : ''}
          ${stageBar(t)}
          <div class="tk-meta">${t.status === 'done' ? `✓ ${esc(cap(t.done_by))} · ${ago(t.done_at)}` : [
            t.list === 'general' || t.list === 'design' || t.list === 'print' ? `<span class="who-chip">${avatar(t.assignee, 'xs')}${esc(cap(t.assignee))}</span>` : '',
            t.due_date ? `<b class="${late ? 'late-tag' : ''}">${late ? '⚠️ Late · ' : 'Due '}${esc(t.due_date)}</b>` : '',
            pcs ? `${pcs} pcs` : '', ago(t.created_at)].filter(Boolean).join(' · ')}</div>
        </div>
        ${toAccept ? `<button class="tk-tick waiting" data-review="${t.source_id}">⏳ Review &amp; accept this order ›</button>` : `<button class="tk-tick ${t.status === 'done' ? 'undo' : ''} ${waitingPrint && t.status !== 'done' ? 'waiting' : ''}" data-tick="${t.id}">
          <span class="ck"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
          <span>${waitingPrint && t.status !== 'done' ? '⏳ Waiting for print' : verb}</span>
        </button>`}
      </article>`;
    }).join('');
    $$('[data-tick]', el).forEach((b) => (b.onclick = () => tickTask(+b.dataset.tick, b)));
    $$('[data-review]', el).forEach((b) => (b.onclick = () => openWsOrder(+b.dataset.review)));
    $$('[data-open-task]', el).forEach((b) => (b.onclick = () => { const t = S.todo.tasks.find((x) => x.id === +b.dataset.openTask); if (t && t.status === 'open') openTaskEditor(t); }));
    $$('[data-src]', el).forEach((b) => (b.onclick = () => { const [type, id] = b.dataset.src.split(':'); if (type === 'sale') openSaleDetail(+id).catch((e) => toast('err', e.message)); else openWsOrder(+id); }));
  }

  async function tickTask(id, btn) {
    const t = S.todo.tasks.find((x) => x.id === id);
    const done = t.status !== 'done';
    const src = t.source;
    if (done && t.list === 'order' && src && (src.stages.design === 'open' || src.stages.print === 'open')) {
      const ok = await confirmSheet(`Hand over ${src.no} now?`, 'Its design or DTF print is not ticked yet. Mark it delivered anyway?', 'Yes, delivered');
      if (!ok) return;
    }
    const card = btn.closest('.task');
    busy(btn, async () => {
      try {
        if (done) card.classList.add('ticking');
        const r = await api(`/api/tasks/${id}/done`, { body: { done } });
        S.data.stats.tasks_open = r.counts;
        await new Promise((res) => setTimeout(res, done ? 350 : 0));
        await loadTodo(S.todo.done);
        if (S.view === 'todo') renderShell();
        const name = src ? `${src.no} · ${src.client}` : t.title;
        const title = !done ? 'Back on the list' : t.list === 'order' ? 'Delivered 📦' : t.list === 'design' ? 'Design sent to print 🎨' : t.list === 'print' ? 'Printed 🖨️' : 'Done ✓';
        const text = r.created ? `${name} → ${cap(S.todo.roles.print)}’s DTF list` : name;
        undoable(title, text, async () => {
          const u = await api(`/api/tasks/${id}/done`, { body: { done: !done } });
          S.data.stats.tasks_open = u.counts;
          await loadTodo(S.todo.done);
          if (S.view === 'todo') renderShell();
        });
        if (t.source_type === 'sale' || t.list === 'order') S.sales = [];
      } catch (e) { card.classList.remove('ticking'); toast('err', 'Could not save', e.message); }
    });
  }

  function sendTodoList(tab, tasks) {
    const roles = S.todo.roles;
    const who = tab === 'design' || tab === 'print' ? cap(roles[tab]) : '';
    const phone = tab === 'design' ? roles.design_phone : tab === 'print' ? roles.print_phone : '';
    const filterName = { sale: ' · sales', ws: ' · wholesale', unpaid: ' · not paid', late: ' · late', mine: ' · mine' }[S.todoType] || '';
    const lines = [
      `${LISTS[tab].icon} Yalla Wear — ${LISTS[tab].en}${who ? ` for ${who}` : ''}${filterName} (${tasks.length})`,
      '',
      ...tasks.flatMap((t, i) => {
        const s = t.source;
        return [
          `${i + 1}. ${s ? `${s.no} · ${s.client}${t.source_type === 'ws' ? ' (wholesale)' : ''}` : t.title}${t.due_date ? ` — due ${t.due_date}` : ''}${t.list === 'general' ? ` (${cap(t.assignee)})` : ''}`,
          ...(t.items.length ? t.items.map((x) => `   • ${x.qty}× ${x.product} ${x.color} ${x.size}${x.print === 'front_back' ? ' — Front + back' : x.print === 'front' ? ' — Front' : ''}`) : t.details ? t.details.split('\n').map((d) => `   ${d}`) : []),
          ...(tab === 'order' && s ? [`   ${s.paid ? '✅ Paid' : `💰 Not paid · ${fmt(s.total)} ${cur()}`}`] : []),
        ];
      }),
      '',
      `Open the list: ${location.origin}/?view=todo`,
    ];
    window.open(`https://wa.me/${phone ? waDigits(phone) : ''}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank');
  }

  function openTaskEditor(t, tab = 'general') {
    const users = S.users || [S.me];
    const list = t ? t.list : tab;
    const roles = S.todo.roles;
    const sh = openSheet(`${sheetHead(t ? 'Edit task' : 'New task')}
      <div class="field"><label>What has to be done</label><input class="input" data-f="title" dir="auto" maxlength="140" value="${esc(t ? t.title : '')}" placeholder="e.g. Buy more DTF film" /></div>
      <div class="field"><label>Details (optional)</label><textarea class="input" data-f="details" dir="auto" rows="3" maxlength="1000" placeholder="Sizes, colors, where the file is…">${esc(t ? t.details : '')}</textarea></div>
      <div class="field"><label>List</label><div class="seg">${['design', 'print', 'general'].map((l) => `<button class="${list === l ? 'on' : ''}" data-l="${l}">${LISTS[l].icon} ${LISTS[l].en}</button>`).join('')}</div></div>
      <div class="field"><label>Who does it</label><div class="chips" data-who>${users.map((u) => `<button class="chip ${(t ? t.assignee : list === 'general' ? S.me : roles[list]) === u ? 'on' : ''}" data-u="${esc(u)}">${avatar(u, 'sm')}${esc(cap(u))}</button>`).join('')}</div></div>
      <div class="field"><label>Due date (optional)</label><input class="input" type="date" data-f="due_date" value="${esc(t ? t.due_date : '')}" /></div>
      <button class="btn primary block" data-save>${t ? 'Save' : 'Add task'}</button>
      ${t ? '<button class="btn danger block" data-del style="margin-top:10px">Delete task</button>' : ''}`);
    let L = list;
    let who = t ? t.assignee : list === 'general' ? S.me : roles[list];
    $$('[data-l]', sh).forEach((b) => (b.onclick = () => {
      L = b.dataset.l; $$('[data-l]', sh).forEach((x) => x.classList.toggle('on', x === b));
      if (L !== 'general') { who = roles[L]; $$('[data-u]', sh).forEach((x) => x.classList.toggle('on', x.dataset.u === who)); }
    }));
    $$('[data-u]', sh).forEach((b) => (b.onclick = () => { who = b.dataset.u; $$('[data-u]', sh).forEach((x) => x.classList.toggle('on', x === b)); }));
    if (!t && matchMedia('(hover: hover)').matches) setTimeout(() => $('[data-f="title"]', sh).focus(), 250);
    $('[data-save]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const body = { list: L, assignee: who, title: $('[data-f="title"]', sh).value, details: $('[data-f="details"]', sh).value, due_date: $('[data-f="due_date"]', sh).value };
      if (!body.title.trim()) { $('[data-f="title"]', sh).focus(); return toast('err', 'Write what has to be done'); }
      try {
        const r = await api(t ? `/api/tasks/${t.id}` : '/api/tasks', { method: t ? 'PUT' : 'POST', body });
        S.data.stats.tasks_open = r.counts;
        closeSheet(); S.todoTab = L; await loadTodo(); renderShell();
        toast('ok', t ? 'Task saved' : 'Task added', who !== S.me ? `${cap(who)} gets a notification` : body.title);
      } catch (err) { toast('err', 'Could not save', err.message); }
    });
    const del = $('[data-del]', sh);
    if (del) del.onclick = () => busy(del, async () => {
      try {
        const r = await api(`/api/tasks/${t.id}`, { method: 'DELETE' });
        S.data.stats.tasks_open = r.counts; closeSheet(); await loadTodo(); renderShell();
        undoable('Task deleted', t.title, async () => { const u = await api(`/api/tasks/${t.id}/restore`, { body: {} }); S.data.stats.tasks_open = u.counts; await loadTodo(); renderShell(); });
      } catch (err) { toast('err', err.message); }
    });
  }

  // ---------- notifications on this phone ----------
  // A short chime for when the app is open (iPhone plays its own sound for push notifications).
  let audio = null;
  const unlockAudio = () => {
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { /* no audio */ }
  };
  document.addEventListener('pointerdown', unlockAudio, { once: false, passive: true });
  function chime() {
    try {
      if (!audio) return;
      const t0 = audio.currentTime;
      [[880, 0], [1318.5, 0.13]].forEach(([f, d]) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.25, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.45);
        o.connect(g).connect(audio.destination); o.start(t0 + d); o.stop(t0 + d + 0.5);
      });
      if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
    } catch { /* ignore */ }
  }
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const b64ToBytes = (b64) => { const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };

  async function checkPush() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') { S.pushOn = false; return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      S.pushOn = !!sub;
      if (sub) api('/api/push/subscribe', { body: { subscription: sub.toJSON() } }).catch(() => {}); // keeps it linked to who is logged in
    } catch { S.pushOn = false; }
  }
  function enablePush(btn) {
    unlockAudio();
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      if (isIOS() && !isStandalone()) return openIosHelp();
      return toast('err', 'This browser can’t get notifications', 'Use Safari on iPhone (added to the Home Screen) or Chrome on Android', 7000);
    }
    // asked straight from the tap — iPhone only shows the question then
    const ask = Notification.requestPermission();
    busy(btn, async () => {
      try {
        const perm = await ask;
        if (perm !== 'granted') return toast('err', 'Notifications are off', isIOS() ? 'iPhone Settings → Notifications → Yalla Stock → Allow' : 'Allow them in the browser settings for this site', 8000);
        const reg = await navigator.serviceWorker.ready;
        const { key } = await api('/api/push/key');
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
        await api('/api/push/subscribe', { body: { subscription: sub.toJSON() } });
        S.pushOn = true;
        toast('ok', 'Notifications on 🔔', 'Sending a test one now…');
        await api('/api/push/test', { body: {} });
        if (S.view === 'todo') renderTodo();
      } catch (e) { toast('err', 'Could not turn them on', e.message, 7000); }
    });
  }
  function openIosHelp() {
    openSheet(`${sheetHead('Notifications on iPhone')}
      <p class="muted" style="margin-top:0">iPhone only sends notifications to apps on the Home Screen. Two steps:</p>
      <ol class="ios-steps">
        <li>In Safari tap <b>Share</b> <span class="share-ic">⬆︎</span> → <b>Add to Home Screen</b> → <b>Add</b>.</li>
        <li>Open <b>Yalla Stock</b> from the new icon, go to <b>To do</b> and tap <b>🔔 Turn on notifications</b> → <b>Allow</b>.</li>
      </ol>
      <p class="muted" style="font-size:13px">Needs iOS 16.4 or newer. They come with the normal iPhone notification sound, even when the app is closed. If you don't hear them, check that Silent mode and Focus are off.</p>
      <button class="btn primary block" data-close>Got it</button>`);
  }
  function openPushSheet() {
    const sh = openSheet(`${sheetHead('Notifications')}
      <p class="muted" style="margin-top:0">This phone gets a notification with sound when:</p>
      <ul class="ios-steps"><li>a new design or task is given to you</li><li>a design is ready for DTF printing</li><li>something is printed</li><li>a wholesaler sends or cancels an order</li></ul>
      <button class="btn primary block" data-test>Send a test notification</button>
      <button class="btn block" data-off style="margin-top:10px">Turn off on this phone</button>`);
    $('[data-test]', sh).onclick = (e) => busy(e.currentTarget, async () => { await api('/api/push/test', { body: {} }); toast('ok', 'Sent', 'It should arrive in a few seconds'); });
    $('[data-off]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) { await api('/api/push/unsubscribe', { body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
        S.pushOn = false; closeSheet(); if (S.view === 'todo') renderTodo(); toast('ok', 'Notifications off on this phone');
      } catch (err) { toast('err', err.message); }
    });
  }
  // messages from the service worker: a push arrived while the app is open, or a notification was tapped
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').then(() => checkPush()).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      const m = e.data || {};
      if (m.type === 'push') { chime(); toast('ok', m.title || 'Yalla Stock', m.body || '', 6000); sync(); if (S.view === 'todo') loadTodo().then(() => S.view === 'todo' && renderTodo()).catch(() => {}); }
      if (m.type === 'open') openFromUrl(m.url);
    });
  }
  function openFromUrl(url) {
    try {
      const v = new URL(url, location.origin).searchParams.get('view');
      if (v === 'owed' && S.data) return openOwed();
      if (v === 'orders' && S.data) return openShopOrders();
      if (v === 'back' && S.data) return openBackRequests();
      if (v === 'winback' && S.data) return openWinback();
      if (v === 'restock' && S.data) { S.view = 'stock'; renderShell(); return openRestockPlan(); }
      if (['todo', 'wholesale', 'sales', 'clients', 'stock'].includes(v) && S.data) { S.view = v; if (v === 'todo') S.todo = null; renderShell(); }
    } catch { /* ignore */ }
  }

  // ---------- WHOLESALE (admin side) ----------
  // Shops with a login order on /wholesale. Here you see their orders, accept/reject them, move them along,
  // edit anything, mark paid, and the invoice they download is remade after every change.
  const WS_STATUS = {
    pending: { en: 'Pending', ar: 'بالانتظار', cls: 'unpaid' },
    accepted: { en: 'Accepted', ar: 'مقبول', cls: 'paid' },
    production: { en: 'In production', ar: 'قيد التصنيع', cls: 'paid' },
    ready: { en: 'Ready', ar: 'جاهز', cls: 'paid' },
    delivered: { en: 'Delivered', ar: 'تم التسليم', cls: 'done' },
    rejected: { en: 'Rejected', ar: 'مرفوض', cls: 'cancelled' },
    cancelled: { en: 'Cancelled', ar: 'ملغي', cls: 'cancelled' },
  };
  const WS_FLOW = ['pending', 'accepted', 'production', 'ready', 'delivered'];
  const WS_ACTIVE = ['accepted', 'production', 'ready', 'delivered'];
  const wsPill = (st) => `<span class="pill ws-${st} ${WS_STATUS[st].cls}">${WS_STATUS[st].en}</span>`;
  const portalLink = () => `${location.origin}/wholesale`;
  Object.assign(S, { ws: null, wsTab: 'orders', wsFilter: 'open', wholesalers: null });

  async function loadWsOrders() {
    const r = await api(`/api/ws-orders?status=${encodeURIComponent(S.wsFilter)}`);
    S.ws = r;
    return r;
  }
  async function loadWholesalers() {
    const r = await api('/api/wholesalers');
    S.wholesalers = r.wholesalers;
    return r.wholesalers;
  }

  function renderWholesale() {
    const st = S.ws ? S.ws.stats : null;
    const k = (label, val, foot, cls = '', count = val) => `<div class="kpi ${cls}"><div class="kpi-label">${label}</div><div class="kpi-value num"><span data-count="${count}">${val == null ? '—' : fmt(val)}</span></div><div class="kpi-foot">${foot}</div></div>`;
    $('#view').innerHTML = `
      <section class="kpis">
        ${k('To review', st && st.pending, 'new orders waiting', st && st.pending ? 'warn' : 'accent')}
        ${k('In work', st && st.in_work, st ? `${st.ready} ready to deliver` : '&nbsp;')}
        ${k('This month', st && st.month_total, st ? `${st.month_orders} order${st.month_orders === 1 ? '' : 's'} · ${esc(cur())}` : '&nbsp;')}
        ${k('Not paid', st && st.unpaid_amount, esc(cur()), st && st.unpaid_amount ? 'warn' : '')}
      </section>
      <div class="ws-head">
        <div class="seg ws-seg">
          <button class="${S.wsTab === 'orders' ? 'on' : ''}" data-wst="orders">Orders</button>
          <button class="${S.wsTab === 'shops' ? 'on' : ''}" data-wst="shops">Wholesalers${st ? ` <small>${st.wholesalers}</small>` : ''}</button>
        </div>
        <div class="section-actions">
          <button class="btn sm" data-portal>${icon.share}Portal link</button>
          <button class="btn sm primary" data-ws-new>${icon.plus}${S.wsTab === 'orders' ? 'New order' : 'Add wholesaler'}</button>
        </div>
      </div>
      ${S.wsTab === 'orders' ? `<div class="toolbar"><div class="filter-seg chips ws-filters">
        ${[['open', 'Open'], ['pending', 'To review'], ['production', 'In production'], ['ready', 'Ready'], ['delivered', 'Delivered'], ['unpaid', 'Not paid'], ['closed', 'Rejected']]
          .map(([key, l]) => `<button class="chip ${S.wsFilter === key ? 'on' : ''}" data-wsf="${key}">${l}</button>`).join('')}
      </div></div>` : ''}
      <div class="sales-list" id="ws-list">${'<div class="skel"></div>'.repeat(3)}</div>`;
    $$('[data-wst]').forEach((b) => (b.onclick = () => { S.wsTab = b.dataset.wst; renderWholesale(); }));
    $$('[data-wsf]').forEach((b) => (b.onclick = () => { S.wsFilter = b.dataset.wsf; $$('[data-wsf]').forEach((x) => x.classList.toggle('on', x === b)); loadWsOrders().then(paintWs).catch((e) => toast('err', e.message)); }));
    $('[data-portal]').onclick = () => { copyText(portalLink()); toast('ok', 'Portal link copied 📋', portalLink()); };
    $('[data-ws-new]').onclick = () => (S.wsTab === 'orders' ? newWsOrder() : openWholesalerEditor(null, (w) => openWholesaler(w.id)));
    const first = !S.ws;
    Promise.all([loadWsOrders(), loadWholesalers()]).then(() => {
      if (S.view !== 'wholesale') return;
      if (first) { renderWholesale(); countUp($('#view')); } else paintWs();
    }).catch((e) => toast('err', e.message));
    if (S.ws) paintWs();
  }

  function paintWs() {
    const el = $('#ws-list');
    if (!el) return;
    if (S.wsTab === 'shops') {
      const list = S.wholesalers || [];
      el.innerHTML = list.length ? list.map((w) => `<button class="client" data-wid="${w.id}">${avatar(w.business_name)}
        <div class="main"><div class="nm" dir="auto">${esc(w.business_name)}</div><div class="ct">${[w.contact_name, w.city].filter(Boolean).map(esc).join(' · ') || '<span class="muted">—</span>'} · <span class="muted">@${esc(w.username)}</span></div></div>
        <div class="amt">${w.orders ? `<b class="num">${fmt(w.spent)}</b><span class="muted">${w.orders} order${w.orders === 1 ? '' : 's'} · ${esc(cur())}</span>` : '<span class="pill new">No orders yet</span>'}
          ${w.pending ? `<span class="pill unpaid">${w.pending} to review</span>` : ''}${w.unpaid_amount ? `<span class="pill unpaid">Owes ${fmt(w.unpaid_amount)}</span>` : ''}</div>
      </button>`).join('') : `<div class="empty"><div class="em-ic">${icon.store}</div><b>No wholesalers yet</b>Add a shop, give them a username and password, and send them the portal link.</div>`;
      $$('[data-wid]', el).forEach((b) => (b.onclick = () => openWholesaler(+b.dataset.wid)));
      return;
    }
    const orders = S.ws ? S.ws.orders : [];
    el.innerHTML = orders.length ? orders.map(wsOrderRow).join('') : `<div class="empty"><div class="em-ic">${icon.store}</div><b>No orders here</b>${S.wsFilter === 'open' ? 'When a wholesaler sends an order it shows up here.' : 'Try another filter.'}</div>`;
    $$('[data-oid]', el).forEach((b) => (b.onclick = () => openWsOrder(+b.dataset.oid)));
  }

  function wsOrderRow(o) {
    const pcs = o.items.reduce((t, i) => t + i.qty, 0);
    return `<button class="sale ws-row ${o.status === 'pending' ? 'is-unpaid' : ['rejected', 'cancelled'].includes(o.status) ? 'is-cancelled' : ''}" data-oid="${o.id}">
      <div class="main">
        <div class="top"><span class="inv">${o.order_no}</span><span class="who" dir="auto">${esc(o.business_name)}</span>${wsPill(o.status)}${WS_ACTIVE.includes(o.status) && !o.paid ? payPill(o) : ''}</div>
        <div class="items">${o.items.slice(0, 6).map((i) => `<span class="mini"><i class="sw" style="background:${esc(i.hex)}"></i>${i.qty}× ${esc(i.product)} ${esc(i.color)} ${esc(i.size)}</span>`).join('')}${o.items.length > 6 ? `<span class="mini">+${o.items.length - 6} more</span>` : ''}</div>
        <div class="when">${dateFmt(o.created_at)}${o.own_pcs ? ` · 🎨 ${o.own_pcs} their pieces (got ${o.own_received})` : ''}${o.designs && o.designs.length ? ` · 🎨 ${o.designs.map((d) => d.name || '?').join(', ')}${o.designs_missing ? ' ⚠️' : ''}` : ''}${o.files && o.files.length ? ` · 📎 ${o.files.length}` : ''}${o.due_date ? ` · due ${esc(o.due_date)}` : ''}${o.customer_note ? ` · “${esc(o.customer_note.slice(0, 60))}”` : ''}</div>
      </div>
      <div class="amt"><b class="num">${fmt(o.total)}</b><span class="muted" style="font-size:12px">${pcs} pcs · ${esc(cur())}</span></div>
    </button>`;
  }

  // the invoice is a receipt page with "INVOICE" on top, drawn here and stored on the server for the wholesaler
  const orderAsSale = (o) => ({
    id: o.id, invoice_no: o.order_no, title: ['INVOICE', 'فاتورة'], client_label: 'Wholesaler', client_label_ar: 'تاجر الجملة',
    customer_name: o.business_name, customer_phone: o.phone, customer_instagram: o.instagram, created_at: o.created_at,
    items: o.items.map((it) => (it.own ? { ...it, product: `${it.product} (your piece)`, product_ar: `${it.product} (قطعتك)` } : it)), subtotal: o.subtotal, discount: o.discount, total: o.total, paid: o.paid, paid_amount: o.paid_amount || 0, balance: o.balance,
    note: [o.due_date ? `Due date: ${o.due_date}` : '', o.customer_note ? `Note: ${o.customer_note}` : ''].filter(Boolean).join(' · '),
  });
  const invoiceCache = new Map();
  function makeInvoice(o) {
    const key = `${o.id}:${o.updated_at}`;
    if (invoiceCache.has(key)) return invoiceCache.get(key);
    const run = pdfQueue.then(async () => {
      const stage = $('#receipt-stage');
      stage.innerHTML = receiptHTML(orderAsSale(o));
      await document.fonts.ready;
      await Promise.all($$('img', stage).map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; }))));
      const canvas = await window.html2canvas($('.rc', stage), { scale: 2, backgroundColor: '#2E2D4C', useCORS: true, logging: false });
      stage.innerHTML = '';
      const { jsPDF } = window.jspdf;
      const size = [420, (canvas.height / canvas.width) * 420];
      const doc = new jsPDF({ unit: 'pt', format: size, orientation: size[1] > size[0] ? 'portrait' : 'landscape', compress: true });
      doc.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, ...size);
      doc.setProperties({ title: `Yalla Wear ${o.order_no}`, author: 'Yalla Wear' });
      const pdf = doc.output('datauristring').replace(/^data:application\/pdf;[^,]*base64,/, 'data:application/pdf;base64,');
      await api(`/api/ws-orders/${o.id}/invoice`, { body: { pdf, for_version: o.updated_at } });
      return { blob: doc.output('blob'), filename: `YallaWear-${o.order_no}-${o.business_name.replace(/[^\p{L}\p{N}]+/gu, '-')}.pdf` };
    });
    pdfQueue = run.catch(() => {});
    invoiceCache.set(key, run);
    run.catch(() => invoiceCache.delete(key));
    return run;
  }

  function wsMessage(o) {
    const s = WS_STATUS[o.status];
    const hi = o.contact_name || o.business_name;
    return [
      `مرحبا ${hi} 👋`,
      `Your Yalla Wear order ${o.order_no}: ${s.en} · ${s.ar}`,
      ...(o.status === 'pending' ? [] : [`Total: ${money(o.total)}${WS_ACTIVE.includes(o.status) && !o.paid ? (o.paid_amount > 0 ? ` (paid ${fmt(o.paid_amount)}, ${money(o.balance)} left)` : ' (not paid yet)') : ''}`]),
      ...(o.due_date && !['delivered', 'rejected', 'cancelled'].includes(o.status) ? [`Ready by: ${o.due_date}`] : []),
      '',
      `Follow your order and download the invoice: ${portalLink()}`,
    ].join('\n');
  }

  async function openWsOrder(id) {
    const sh = openSheet(`${sheetHead('Wholesale order')}<div data-body>${'<div class="skel sm"></div>'.repeat(5)}</div>`, { wide: true });
    let o;
    try { o = (await api(`/api/ws-orders/${id}`)).order; } catch (e) { $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    const refreshInvoice = () => { if (WS_ACTIVE.includes(o.status) && (!o.has_invoice || o.invoice_stale)) makeInvoice(o).then(() => { o.has_invoice = true; o.invoice_stale = false; if (sh.isConnected) paint(); }).catch((e) => console.warn('invoice', e)); };
    const apply = (r) => {
      o = r.order;
      if (r.state) S.data = r.state;
      if (sh.isConnected) paint();
      refreshInvoice();
      renderShell(); // updates the badge, and the list when the Wholesale tab is open
      S.onMoneyChange && S.onMoneyChange();
    };
    const setStatus = async (status, btn) => {
      if (['rejected', 'cancelled'].includes(status)) {
        const ok = await confirmSheet(`${status === 'rejected' ? 'Reject' : 'Cancel'} ${o.order_no}?`, o.items.some((i) => i.from_stock) ? 'Pieces taken from stock go back to stock. The wholesaler sees it in their dashboard.' : 'The wholesaler sees it in their dashboard.', status === 'rejected' ? 'Yes, reject' : 'Yes, cancel', true);
        if (!ok) return;
      }
      busy(btn, async () => {
        const before = o.status;
        try {
          apply(await api(`/api/ws-orders/${o.id}/status`, { body: { status } }));
          const taken = o.items.reduce((t, i) => t + i.from_stock, 0), all = o.items.reduce((t, i) => t + i.qty, 0);
          undoable(`${o.order_no}: ${WS_STATUS[status].en}`, status === 'accepted' ? `${taken} of ${all} pieces taken from stock, ${all - taken} to make` : 'Tap “Tell them” to message the wholesaler',
            async () => { apply(await api(`/api/ws-orders/${o.id}/status`, { body: { status: before, note: 'Undo' } })); toast('ok', 'Undone', `${o.order_no} is ${WS_STATUS[before].en.toLowerCase()} again`); });
        } catch (e) { toast('err', 'Could not change it', e.message); }
      });
    };
    const paint = () => {
      const st = o.status;
      const idx = WS_FLOW.indexOf(st);
      const closed = ['rejected', 'cancelled'].includes(st);
      const next = { pending: ['accepted', 'Accept order'], accepted: ['production', 'Start production'], production: ['ready', 'Mark as ready'], ready: ['delivered', 'Mark as delivered'] }[st];
      const pcs = o.items.reduce((t, i) => t + i.qty, 0), taken = o.items.reduce((t, i) => t + i.from_stock, 0);
      const ourPcs = pcs - (o.own_pcs || 0);
      $('.sheet-title', sh).textContent = o.order_no;
      $('[data-body]', sh).innerHTML = `
        <div style="display:flex;gap:8px;align-items:center;margin:-6px 0 12px;flex-wrap:wrap">
          ${wsPill(st)}${WS_ACTIVE.includes(st) ? payPill(o) : ''}
          <span class="muted" style="font-size:13px">${dateFmt(o.created_at)} · by ${esc(o.created_by)}</span>
        </div>
        ${closed ? '' : `<div class="ws-steps">${WS_FLOW.map((s, i) => `<button class="ws-step ${i < idx ? 'done' : i === idx ? 'now' : ''}" data-set="${s}" title="Set to ${WS_STATUS[s].en}"><i></i><span>${WS_STATUS[s].en}</span></button>`).join('')}</div>`}
        <div class="kv"><span>Wholesaler</span><button class="link-btn" data-open-ws dir="auto">${esc(o.business_name)}${icon.chevron}</button></div>
        ${o.contact_name ? `<div class="kv"><span>Contact</span><span dir="auto">${esc(o.contact_name)}${o.phone ? ' · ' + esc(o.phone) : ''}</span></div>` : ''}
        ${o.due_date ? `<div class="kv"><span>Ready by</span><b>${esc(o.due_date)}</b></div>` : ''}
        ${o.customer_note ? `<div class="gift-card"><div class="gc-h">Their note</div><div class="gc-m" dir="auto">${esc(o.customer_note)}</div></div>` : ''}
        ${o.admin_note ? `<div class="kv"><span>Your note (only you see it)</span><span dir="auto">${esc(o.admin_note)}</span></div>` : ''}
        ${!ourPcs ? '' : WS_ACTIVE.includes(st) ? `<p class="muted ws-stock-line">${taken} of ${ourPcs} pieces came from stock · <b>${ourPcs - taken} to make</b></p>` : st === 'pending' ? `<p class="muted ws-stock-line">Accepting takes what is in stock now; the rest is made to order.</p>` : ''}
        ${o.own_pcs ? `<div class="own-recv ${o.own_received >= o.own_pcs ? 'all' : ''}">
          <div><b>📦 Their pieces: got ${o.own_received} of ${o.own_pcs}</b><small>${o.own_received >= o.own_pcs ? 'All here — ready to print' : `Waiting for ${o.own_pcs - o.own_received} more from them`}</small></div>
          <div class="bar"><i style="width:${Math.round((o.own_received / o.own_pcs) * 100)}%"></i></div>
          ${closed ? '' : `<div class="row own-recv-row"><input class="input num" data-recv type="number" min="0" max="${o.own_pcs}" inputmode="numeric" value="${o.own_received}" aria-label="Pieces received" />
            <button class="btn sm" data-recv-save>Save count</button>${o.own_received < o.own_pcs ? `<button class="btn sm primary" data-recv-all>Got all ${o.own_pcs} ✓</button>` : ''}</div>`}
        </div>` : ''}
        <div class="detail-items">${o.items.map((it) => {
          if (it.own) {
            return `<div class="cart-line"><div class="sw" style="background:${esc(it.hex)};color:${isLight(it.hex) ? '#2E2D4C' : '#fff'}">${esc(it.size === 'Mixed' ? 'MIX' : it.size)}</div>
            <div class="info"><div class="t" dir="auto">${it.qty} × ${esc(it.product)} · ${esc(it.color)} ${esc(it.size)}</div>
              <div class="s"><b class="own-tag">Their piece</b> · ${PRINT[it.print_type].en} · ${fmt(it.unit_price + it.print_price)} each</div></div>
            <div class="p">${fmt(it.line_total)}</div></div>`;
          }
          const have = qtyOf(it.color_id, it.size_id);
          return `<div class="cart-line"><div class="sw" style="background:${esc(it.hex)};color:${isLight(it.hex) ? '#2E2D4C' : '#fff'}">${esc(it.size === 'ONE SIZE' ? '1SZ' : it.size)}</div>
          <div class="info"><div class="t">${it.qty} × ${esc(it.product)} · ${esc(it.color)} ${esc(it.size)}</div>
            <div class="s">${PRINT[it.print_type].en} · ${fmt(it.unit_price + it.print_price)} each · ${WS_ACTIVE.includes(st) ? `${it.from_stock} from stock${it.qty - it.from_stock ? `, <b class="to-make">${it.qty - it.from_stock} to make</b>` : ''}` : `${have} in stock now`}</div></div>
          <div class="p">${fmt(it.line_total)}</div></div>`;
        }).join('')}</div>
        <div class="totals">
          ${o.discount ? `<div class="line"><span>Subtotal</span><span class="num">${fmt(o.subtotal)}</span></div><div class="line"><span>Discount</span><span class="num">−${fmt(o.discount)}</span></div>` : ''}
          <div class="grand"><span>Total · ${pcs} pcs</span><b class="num" ${closed ? 'style="text-decoration:line-through;color:var(--muted)"' : ''}>${fmt(o.total)} <small style="font-size:14px;font-family:var(--ui)">${esc(cur())}</small></b></div>
        </div>
        ${WS_ACTIVE.includes(st) ? paymentsBlock(o) : ''}
        ${o.designs.length ? `<div class="label" style="margin:16px 0 8px">🎨 What we print${o.designs_missing ? ` · <span style="color:var(--red)">${o.designs_missing} not complete</span>` : ''}</div>
        <div class="rv-designs">${o.designs.map((d, di) => {
          const sides = ['front', ...(d.print_type === 'front_back' ? ['back'] : [])];
          return `<div class="rv-design ${d.complete ? '' : 'bad'}">
            <div class="rv-thumbs">${sides.map((side) => { const f = d[side]; const url = f ? `/api/ws-design-files/${f.id}` : ''; return `<a class="rv-th" ${f ? `href="${url}" target="_blank" rel="noopener"` : ''}>${f ? (/^image\//.test(f.mime) ? `<img src="${url}" alt="">` : '<span class="pdf">PDF</span>') : '<span class="plus">?</span>'}<small>${side === 'front' ? 'Front' : 'Back'}</small></a>`; }).join('')}</div>
            <div class="rv-info"><b dir="auto">${esc(d.name || (d.key ? 'No name' : 'No design yet'))}</b><small>${d.pcs} pcs · ${d.print_type === 'front_back' ? 'Front + back' : 'Front only'}</small><small dir="auto">${esc(d.lines.join(' · '))}</small>
              <div class="rv-up">${d.key ? sides.map((side) => `<label class="btn sm">${d[side] ? 'Replace' : 'Add'} ${side}<input type="file" data-dz="${di}" data-dside="${side}" accept="image/png,image/jpeg,image/webp,application/pdf" hidden /></label>`).join('') + sides.filter((x) => d[x]).map((side) => `<a class="btn sm" href="/api/ws-design-files/${d[side].id}" download="${esc((d.name || 'design') + '-' + side)}">${icon.down}${side}</a>`).join('') : ''}<button class="btn sm" data-dname="${di}">${d.key ? 'Rename' : 'Name this design'}</button></div></div></div>`;
        }).join('')}</div>` : ''}
        <div class="label" style="margin:16px 0 8px">Other files${o.files.length ? ` · ${o.files.length}` : ''}</div>
        <div class="files">${o.files.map((f) => `<div class="file-chip">${/^image\//.test(f.mime) ? `<img src="/api/ws-orders/${o.id}/files/${f.id}" alt="">` : '<span class="pdf">PDF</span>'}
          <div class="fn"><a href="/api/ws-orders/${o.id}/files/${f.id}" target="_blank" rel="noopener" dir="auto">${esc(f.name)}</a><small>${fmt(Math.max(1, Math.round(f.size / 1024)))} KB · ${esc(f.by_name)}</small></div>
          <a class="icon-btn" href="/api/ws-orders/${o.id}/files/${f.id}" download="${esc(f.name)}" aria-label="Download">${icon.down}</a><button class="x" data-frm="${f.id}" aria-label="Remove">×</button></div>`).join('') || '<p class="muted" style="font-size:13px;margin:0 0 8px">No design files yet.</p>'}</div>
        <label class="btn block file-btn" style="margin-bottom:12px">${icon.plus}Add a file<input type="file" data-add-file accept="image/png,image/jpeg,image/webp,application/pdf" multiple hidden /></label>
        ${next ? `<button class="btn primary block" data-next="${next[0]}">${next[1]}</button>` : ''}
        ${closed ? '<button class="btn block" data-next="pending">Reopen as pending</button>' : ''}
        <div class="actions-grid" style="margin-top:10px">
          <button class="btn ${o.phone ? 'wa' : ''}" data-tell>${o.phone ? icon.wa : icon.share}Tell them</button>
          <button class="btn" data-invoice ${WS_ACTIVE.includes(st) ? '' : 'disabled'}>${icon.down}${o.has_invoice && !o.invoice_stale ? 'Invoice' : WS_ACTIVE.includes(st) ? 'Invoice…' : 'Invoice after accepting'}</button>
        </div>
        <div class="actions-grid">
          <button class="btn" data-edit-order>${icon.edit}Edit order</button>
          ${WS_ACTIVE.includes(st) ? `<button class="btn" data-paid>${paidBtnLabel(o)}</button>` : ''}
        </div>
        ${closed ? '' : `<button class="btn danger block" data-reject style="margin-top:4px">${st === 'pending' ? 'Reject order' : 'Cancel order'}</button>`}
        ${o.events.length ? `<div class="label" style="margin:22px 0 10px">History</div><div class="ws-events">${o.events.slice().reverse().map((e) => `
          <div class="ws-ev"><i></i><div><b>${e.kind === 'status' ? WS_STATUS[e.status].en : e.kind === 'created' ? 'Order placed' : e.kind === 'paid' || e.kind === 'received' ? esc(e.note) : 'Changed'}</b>
          <small>${dateFmt(e.created_at)} · ${esc(e.by_name)}${e.note && e.kind !== 'paid' && e.kind !== 'received' ? ' · ' + esc(e.note) : ''}</small></div></div>`).join('')}</div>` : ''}`;
      $('[data-open-ws]', sh).onclick = () => openWholesaler(o.wholesaler_id);
      $$('[data-set]', sh).forEach((b) => (b.onclick = () => { if (b.dataset.set !== o.status) setStatus(b.dataset.set, b); }));
      $$('[data-next]', sh).forEach((b) => (b.onclick = () => setStatus(b.dataset.next, b)));
      const rej = $('[data-reject]', sh); if (rej) rej.onclick = () => setStatus(o.status === 'pending' ? 'rejected' : 'cancelled', rej);
      $('[data-tell]', sh).onclick = () => {
        const msg = wsMessage(o);
        if (o.phone) window.open(`https://wa.me/${waDigits(o.phone)}?text=${encodeURIComponent(msg)}`, '_blank');
        else { copyText(msg); toast('ok', 'Message copied 📋', o.instagram ? 'Paste it in their Instagram chat' : 'Paste it in the chat'); if (o.instagram) window.open(`https://ig.me/m/${encodeURIComponent(o.instagram)}`, '_blank'); }
      };
      $('[data-invoice]', sh).onclick = (ev) => busy(ev.currentTarget, async () => {
        try {
          const inv = await makeInvoice(o);
          const file = new File([inv.blob], inv.filename, { type: 'application/pdf' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: `Yalla Wear ${o.order_no}` }); } catch { /* closed */ } }
          else downloadBlob(inv.blob, inv.filename);
        } catch (e) { toast('err', 'Could not make the invoice', e.message); }
      });
      $('[data-edit-order]', sh).onclick = () => openWsOrderEditor(o, (r) => apply(r));
      const saveRecv = (n, btn) => busy(btn, async () => {
        const before = o.own_received;
        try {
          apply(await api(`/api/ws-orders/${o.id}/received`, { body: { received: n } }));
          undoable(`Got ${o.own_received} of ${o.own_pcs} of their pieces`, 'They see it in their dashboard', async () => apply(await api(`/api/ws-orders/${o.id}/received`, { body: { received: before } })));
        } catch (e) { toast('err', e.message); }
      });
      const rs = $('[data-recv-save]', sh); if (rs) rs.onclick = () => saveRecv(Math.max(0, Number($('[data-recv]', sh).value) || 0), rs);
      const ra = $('[data-recv-all]', sh); if (ra) ra.onclick = () => saveRecv(o.own_pcs, ra);
      $$('[data-dname]', sh).forEach((b) => (b.onclick = async () => {
        const d = o.designs[+b.dataset.dname];
        const name = (prompt('Design name (the wholesaler sees it)', d.name || '') || '').trim();
        if (!name) return;
        try {
          const r = await api(`/api/ws-orders/${o.id}/designs`, { body: d.key ? { design_key: d.key, name } : { name, item_ids: d.item_ids } });
          o = r.order; if (sh.isConnected) paint();
          toast('ok', 'Design saved ✓', d.key ? name : 'Now add its images');
        } catch (e) { toast('err', e.message); }
      }));
      $$('[data-dz]', sh).forEach((inp) => (inp.onchange = () => busy(inp.closest('label'), async () => {
        const d = o.designs[+inp.dataset.dz], f = inp.files[0];
        if (!f) return;
        if (!/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(f.type)) return toast('err', 'PNG, JPG, WEBP or PDF only');
        if (f.size > 8 * 1024 * 1024) return toast('err', 'That file is too big (8 MB max)');
        try {
          const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
          o = (await api(`/api/ws-orders/${o.id}/design-files`, { body: { design_key: d.key, side: inp.dataset.dside, name: f.name, data } })).order;
          if (sh.isConnected) paint();
          toast('ok', `${inp.dataset.dside === 'front' ? 'Front' : 'Back'} image saved ✓`, d.name);
        } catch (e) { toast('err', 'Could not save it', e.message); }
      })));
      const af = $('[data-add-file]', sh);
      af.onchange = () => busy(af.closest('label'), async () => {
        for (const f of [...af.files]) {
          if (!/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(f.type)) { toast('err', `${f.name}: PNG, JPG, WEBP or PDF only`); continue; }
          if (f.size > 8 * 1024 * 1024) { toast('err', `${f.name} is too big (8 MB max)`); continue; }
          try {
            const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
            o = (await api(`/api/ws-orders/${o.id}/files`, { body: { name: f.name, data } })).order;
          } catch (e) { toast('err', 'Could not add it', e.message); }
        }
        if (sh.isConnected) paint();
      });
      $$('[data-frm]', sh).forEach((b) => (b.onclick = async () => {
        const ok = await confirmSheet('Remove this file?', 'The wholesaler will not see it any more.', 'Yes, remove', true);
        if (!ok) return;
        try { o = (await api(`/api/ws-orders/${o.id}/files/${b.dataset.frm}`, { method: 'DELETE' })).order; if (sh.isConnected) paint(); } catch (e) { toast('err', e.message); }
      }));
      if (WS_ACTIVE.includes(o.status)) wirePayments(sh, 'ws_order', o, o.order_no, apply);
      const pb = $('[data-paid]', sh);
      if (pb) pb.onclick = () => busy(pb, async () => {
        try { await togglePaid('ws_order', o, o.order_no, apply); } catch (e) { toast('err', e.message); }
      });
    };
    paint();
    refreshInvoice();
  }

  async function newWsOrder(wholesaler) {
    if (!S.wholesalers) await loadWholesalers().catch(() => {});
    if (!(S.wholesalers || []).length) return toast('err', 'Add a wholesaler first', 'Wholesale → Wholesalers → Add');
    openWsOrderEditor({ wholesaler_id: wholesaler ? wholesaler.id : null, items: [], discount: 0, paid: 0, due_date: '', admin_note: '', customer_note: '' }, (r) => { openWsOrder(r.order.id); });
  }

  // edit every part of an order (or write a new one for a wholesaler)
  function openWsOrderEditor(o, onSaved) {
    const isNew = !o.id;
    const D = { items: o.items.map((i) => ({ id: i.id, own: !!i.own, garment: i.product, color: i.color, size: i.size, product_id: i.product_id, color_id: i.color_id, size_id: i.size_id, qty: i.qty, unit_price: i.unit_price, print_type: i.print_type, print_price: i.print_price, saved_print: i.print_type, design_key: i.design_key, design_name: i.design_name, name: `${i.product} · ${i.color} ${i.size}`, hex: i.hex })) };
    const st0 = S.data.settings || {};
    const ownFee = (t) => Number(t === 'front_back' ? st0.ws_own_front_back : st0.ws_own_front) || 0;
    const OWN = { garment: 'Hoodie', color: '', size: 'Mixed', qty: 1, print_type: 'front' };
    const wsProducts = () => products();
    const firstP = wsProducts()[0];
    const P = { product_id: firstP ? firstP.id : null, color_id: null, size_id: null, qty: 1, print_type: 'none' };
    const priceOf = (p) => (p.wholesale_price > 0 ? p.wholesale_price : p.price);
    const sh = openSheet(`${sheetHead(isNew ? 'New wholesale order' : `Edit ${o.order_no}`)}
      ${isNew ? `<div class="field"><label>Wholesaler</label><select class="input" data-ws>${(S.wholesalers || []).map((w) => `<option value="${w.id}" ${w.id === o.wholesaler_id ? 'selected' : ''}>${esc(w.business_name)}</option>`).join('')}</select></div>` : ''}
      <div class="label" style="margin-bottom:8px">Items</div>
      <div class="cart" data-lines></div>
      <div class="ws-add card">
        <div class="label" style="margin-bottom:8px">Add an item</div>
        <div data-picker></div>
      </div>
      <div class="ws-add card">
        <div class="label" style="margin-bottom:8px">🎨 Add their own pieces (they bring them, you print)</div>
        <div class="row stack-sm">
          <div class="field" style="margin:0 0 8px"><label>Piece</label><input class="input" data-og maxlength="40" dir="auto" value="Hoodie" /></div>
          <div class="field" style="margin:0 0 8px"><label>Color</label><input class="input" data-oc maxlength="30" dir="auto" placeholder="Black" /></div>
          <div class="field" style="margin:0 0 8px"><label>Size</label><input class="input" data-oz maxlength="12" value="Mixed" /></div>
        </div>
        <div class="seg" style="margin-bottom:10px" data-opt-seg>${['front', 'front_back'].map((t) => `<button class="${OWN.print_type === t ? 'on' : ''}" data-opt="${t}">${PRINT[t].en}<small>${fmt(ownFee(t))}</small></button>`).join('')}</div>
        <div class="row" style="align-items:flex-end">
          <div class="field" style="margin:0"><label>Qty</label><input class="input num" type="number" min="1" inputmode="numeric" data-oq value="1" /></div>
          <div class="field" style="margin:0"><label>Print price each</label><input class="input num" type="number" min="0" inputmode="numeric" data-ou value="${ownFee('front')}" /></div>
          <button class="btn" data-oadd style="flex:0 0 auto">${icon.plus}Add</button>
        </div>
      </div>
      <div class="row">
        <div class="field"><label>Discount (${esc(cur())})</label><input class="input num" data-discount type="number" min="0" inputmode="numeric" value="${o.discount || ''}" placeholder="0" /></div>
        <div class="field"><label>Ready by (date)</label><input class="input" data-due type="date" value="${esc(o.due_date || '')}" /></div>
      </div>
      <div class="field"><label>Their note (they see it)</label><input class="input" data-cnote dir="auto" value="${esc(o.customer_note || '')}" placeholder="Optional" /></div>
      <div class="field"><label>Your note (only you see it)</label><input class="input" data-anote dir="auto" value="${esc(o.admin_note || '')}" placeholder="Optional" /></div>
      <label class="switch" style="margin-bottom:${!o.paid && o.paid_amount > 0 ? 4 : 14}px"><span>Paid in full</span><input type="checkbox" data-paid-sw ${o.paid ? 'checked' : ''} /></label>
      ${!o.paid && o.paid_amount > 0 ? `<div class="hint" style="margin-bottom:14px">${fmt(o.paid_amount)} paid so far — switch on if they paid the rest. Part payments are added on the order.</div>` : ''}
      <div class="totals" data-totals></div>
      <button class="btn primary block" data-save>${isNew ? 'Create order' : 'Save changes & update invoice'}</button>`, { wide: true });

    const lineUnit = (l) => (l.own ? Number(l.unit_price || 0) : Number(l.unit_price || 0) + (l.id && l.print_type === l.saved_print ? l.print_price : printPriceOf(productById(l.product_id), l.print_type)));
    function paintLines() {
      $('[data-lines]', sh).innerHTML = D.items.length ? D.items.map((l, i) => `<div class="cart-line ws-edit-line">
        <div class="sw" style="background:${esc(l.hex)}"></div>
        <div class="info"><div class="t" dir="auto">${esc(l.name)}</div><div class="s">${PRINT[l.print_type].en} · ${l.own ? '<b class="own-tag">Their piece</b>' : `${qtyOf(l.color_id, l.size_id)} in stock`}</div>
          <div class="row ws-line-inputs">
            <label><span>Qty</span><input class="input num" type="number" min="1" inputmode="numeric" data-lq="${i}" value="${l.qty}" /></label>
            <label><span>${l.own ? 'Print price' : 'Price each'}</span><input class="input num" type="number" min="0" inputmode="numeric" data-lp="${i}" value="${l.unit_price}" /></label>
          </div></div>
        <div class="p num" data-lt="${i}">${fmt(lineUnit(l) * l.qty)}</div><button class="x" data-lrm="${i}" aria-label="Remove">×</button></div>`).join('') : '<p class="muted" style="font-size:13px;margin:0">No items yet — add them below.</p>';
      $$('[data-lq]', sh).forEach((inp) => (inp.oninput = () => { D.items[+inp.dataset.lq].qty = Math.max(1, Number(inp.value) || 1); $(`[data-lt="${inp.dataset.lq}"]`, sh).textContent = fmt(lineUnit(D.items[+inp.dataset.lq]) * D.items[+inp.dataset.lq].qty); paintTotals(); }));
      $$('[data-lp]', sh).forEach((inp) => (inp.oninput = () => { D.items[+inp.dataset.lp].unit_price = Math.max(0, Number(inp.value) || 0); $(`[data-lt="${inp.dataset.lp}"]`, sh).textContent = fmt(lineUnit(D.items[+inp.dataset.lp]) * D.items[+inp.dataset.lp].qty); paintTotals(); }));
      $$('[data-lrm]', sh).forEach((b) => (b.onclick = () => { D.items.splice(+b.dataset.lrm, 1); paintLines(); paintTotals(); }));
    }
    function paintPicker() {
      const p = productById(P.product_id);
      if (!p) { $('[data-picker]', sh).innerHTML = '<p class="muted">No products.</p>'; return; }
      $('[data-picker]', sh).innerHTML = `
        ${wsProducts().length > 1 ? `<div class="chips" style="margin-bottom:10px">${wsProducts().map((x) => `<button class="chip ${x.id === P.product_id ? 'on' : ''}" data-pp="${x.id}">${esc(x.name)}</button>`).join('')}</div>` : ''}
        <div class="chips" style="margin-bottom:10px">${colorsOf(p.id).map((c) => `<button class="chip ${P.color_id === c.id ? 'on' : ''}" data-pc="${c.id}"><i class="sw" style="background:${esc(c.hex)}"></i>${esc(c.name)}</button>`).join('')}</div>
        <div class="chips" style="margin-bottom:10px">${sizesOf(p.id).map((s) => `<button class="chip size-chip ${P.size_id === s.id ? 'on' : ''}" data-ps="${s.id}" ${P.color_id ? '' : 'disabled'}><span class="s">${esc(s.name)}</span><span class="cnt">${P.color_id ? qtyOf(P.color_id, s.id) + ' in stock' : '—'}</span></button>`).join('')}</div>
        ${p.printable ? `<div class="seg" style="margin-bottom:10px">${['none', 'front', 'front_back'].map((t) => `<button class="${P.print_type === t ? 'on' : ''}" data-pt="${t}">${PRINT[t].en}<small>+${fmt(printPriceOf(p, t))}</small></button>`).join('')}</div>` : ''}
        <div class="row" style="align-items:flex-end">
          <div class="field" style="margin:0"><label>Qty</label><input class="input num" type="number" min="1" inputmode="numeric" data-pq value="${P.qty}" /></div>
          <div class="field" style="margin:0"><label>Price each</label><input class="input num" type="number" min="0" inputmode="numeric" data-pu value="${priceOf(p)}" /></div>
          <button class="btn" data-padd style="flex:0 0 auto" ${P.color_id && P.size_id ? '' : 'disabled'}>${icon.plus}Add</button>
        </div>`;
      $$('[data-pp]', sh).forEach((b) => (b.onclick = () => { Object.assign(P, { product_id: +b.dataset.pp, color_id: null, size_id: null, print_type: 'none' }); paintPicker(); }));
      $$('[data-pc]', sh).forEach((b) => (b.onclick = () => { P.color_id = +b.dataset.pc; P.size_id = null; paintPicker(); }));
      $$('[data-ps]', sh).forEach((b) => (b.onclick = () => { P.size_id = +b.dataset.ps; paintPicker(); }));
      $$('[data-pt]', sh).forEach((b) => (b.onclick = () => { P.print_type = b.dataset.pt; paintPicker(); }));
      $('[data-pq]', sh).oninput = (e) => { P.qty = Math.max(1, Number(e.target.value) || 1); };
      $('[data-padd]', sh).onclick = () => {
        const c = colorById(P.color_id), s = sizeById(P.size_id);
        D.items.push({ product_id: p.id, color_id: c.id, size_id: s.id, qty: P.qty, unit_price: Math.max(0, Number($('[data-pu]', sh).value) || 0), print_type: P.print_type, name: `${p.name} · ${c.name} ${s.name}`, hex: c.hex });
        P.size_id = null; P.qty = 1;
        paintPicker(); paintLines(); paintTotals();
      };
    }
    function paintTotals() {
      const sub = D.items.reduce((t, l) => t + lineUnit(l) * l.qty, 0);
      const disc = Math.min(sub, Math.max(0, Number($('[data-discount]', sh).value) || 0));
      const pcs = D.items.reduce((t, l) => t + l.qty, 0);
      $('[data-totals]', sh).innerHTML = `<div class="line"><span>${pcs} pieces</span><span class="num">${fmt(sub)}</span></div>
        ${disc ? `<div class="line"><span>Discount</span><span class="num">−${fmt(disc)}</span></div>` : ''}
        <div class="grand"><span>Total</span><b class="num">${fmt(sub - disc)} <small style="font-size:14px;font-family:var(--ui)">${esc(cur())}</small></b></div>`;
      $('[data-save]', sh).disabled = !D.items.length;
    }
    $$('[data-opt]', sh).forEach((b) => (b.onclick = () => {
      OWN.print_type = b.dataset.opt;
      $$('[data-opt]', sh).forEach((x) => x.classList.toggle('on', x === b));
      $('[data-ou]', sh).value = ownFee(OWN.print_type);
    }));
    $('[data-oadd]', sh).onclick = () => {
      const garment = $('[data-og]', sh).value.trim() || 'Hoodie', color = $('[data-oc]', sh).value.trim(), size = $('[data-oz]', sh).value.trim() || 'Mixed';
      if (!color) return toast('err', 'Type the color of their pieces');
      const qty = Math.max(1, Number($('[data-oq]', sh).value) || 1);
      D.items.push({ own: true, garment, color, size, qty, unit_price: Math.max(0, Number($('[data-ou]', sh).value) || 0), print_type: OWN.print_type, name: `${garment} · ${color} ${size}`, hex: '#8A8A99' });
      $('[data-oq]', sh).value = 1;
      paintLines(); paintTotals();
    };
    $('[data-discount]', sh).oninput = paintTotals;
    $('[data-save]', sh).onclick = (ev) => busy(ev.currentTarget, async () => {
      const body = {
        items: D.items.map((l) => (l.own
          ? { id: l.id, own: true, garment: l.garment, color: l.color, size: l.size, hex: l.hex, qty: l.qty, unit_price: l.unit_price, print_type: l.print_type, ...(l.design_key ? { design_key: l.design_key, design_name: l.design_name } : {}) }
          : { id: l.id, color_id: l.color_id, size_id: l.size_id, qty: l.qty, unit_price: l.unit_price, print_type: l.print_type, ...(l.design_key ? { design_key: l.design_key, design_name: l.design_name } : {}) })),
        discount: Number($('[data-discount]', sh).value) || 0, due_date: $('[data-due]', sh).value,
        customer_note: $('[data-cnote]', sh).value, admin_note: $('[data-anote]', sh).value, paid: $('[data-paid-sw]', sh).checked,
      };
      if (isNew) body.wholesaler_id = Number($('[data-ws]', sh).value);
      try {
        const r = await api(isNew ? '/api/ws-orders' : `/api/ws-orders/${o.id}`, { method: isNew ? 'POST' : 'PUT', body });
        closeSheet();
        toast('ok', isNew ? `${r.order.order_no} created` : 'Order updated ✓', isNew ? 'It is pending — accept it to start' : 'The wholesaler sees the change and the new invoice');
        onSaved && onSaved(r);
      } catch (e) { toast('err', 'Could not save', e.message); }
    });
    paintLines(); paintPicker(); paintTotals();
  }

  async function openWholesaler(id, justSetPassword = null) {
    const sh = openSheet(`${sheetHead('Wholesaler')}<div data-body>${'<div class="skel sm"></div>'.repeat(4)}</div>`);
    let data;
    try { data = await api(`/api/wholesalers/${id}`); } catch (e) { $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    let pw = justSetPassword;
    const paint = () => {
      const { wholesaler: w, orders } = data;
      $('[data-body]', sh).innerHTML = `
        <div class="cl-hero">${avatar(w.business_name, 'lg')}
          <div class="cl-id"><div class="nm" dir="auto">${esc(w.business_name)}</div>
            <div class="muted">${[w.contact_name, w.city].filter(Boolean).map(esc).join(' · ') || 'Wholesaler'} · since ${dateOnly(w.created_at)}</div></div></div>
        <div class="cl-stats">
          <div><span>Orders</span><b class="num">${w.orders}</b></div>
          <div><span>Bought</span><b class="num">${fmt(w.spent)}<small>${esc(cur())}</small></b></div>
          <div class="${w.unpaid_amount ? 'owes' : ''}"><span>Not paid</span><b class="num">${fmt(w.unpaid_amount)}<small>${esc(cur())}</small></b></div>
        </div>
        <div class="ws-login card">
          <div><div class="kpi-label">Portal login</div><div class="ws-user">@${esc(w.username)}${pw ? ` · <span class="mono">${esc(pw)}</span>` : ''}</div>
            <small class="muted">${w.last_login_at ? `Last opened ${dateFmt(w.last_login_at)}` : 'Has not logged in yet'}</small></div>
          <button class="btn sm ${w.phone ? 'wa' : ''}" data-send-login>${w.phone ? icon.wa : icon.share}Send login</button>
        </div>
        ${w.phone || w.instagram ? `<div class="actions-grid cl-contact">
          ${w.phone ? `<a class="btn wa" href="https://wa.me/${waDigits(w.phone)}" target="_blank" rel="noopener">${icon.wa}${esc(w.phone)}</a>` : ''}
          ${w.instagram ? `<a class="btn ig" href="https://ig.me/m/${encodeURIComponent(w.instagram)}" target="_blank" rel="noopener">${icon.ig}@${esc(w.instagram)}</a>` : ''}
        </div>` : ''}
        ${w.note ? `<div class="cl-note">${esc(w.note)}</div>` : ''}
        <button class="btn primary block" data-new-order>${icon.plus}New order for ${esc(w.business_name)}</button>
        <div class="actions-grid" style="margin-top:10px">
          <button class="btn" data-edit>${icon.edit}Edit / new password</button>
          <button class="btn danger" data-remove>Remove</button>
        </div>
        <div class="label" style="margin:22px 0 10px">Orders${orders.length ? ` · ${orders.length}` : ''}</div>
        <div class="sales-list">${orders.length ? orders.map(wsOrderRow).join('') : '<p class="muted" style="font-size:13px">No orders yet.</p>'}</div>`;
      $$('[data-oid]', sh).forEach((b) => (b.onclick = () => openWsOrder(+b.dataset.oid)));
      $('[data-send-login]', sh).onclick = () => {
        const msg = [`مرحبا ${w.contact_name || w.business_name} 👋`, 'Your Yalla Wear wholesale account is ready. Order and follow your orders here:', portalLink(), '',
          `Username: ${w.username}`, pw ? `Password: ${pw}` : 'Password: the one we gave you', '', 'You can change the password after you log in.'].join('\n');
        if (w.phone) window.open(`https://wa.me/${waDigits(w.phone)}?text=${encodeURIComponent(msg)}`, '_blank');
        else { copyText(msg); toast('ok', 'Login message copied 📋', 'Paste it in the chat'); }
      };
      $('[data-new-order]', sh).onclick = () => newWsOrder(w);
      $('[data-edit]', sh).onclick = () => openWholesalerEditor(w, (saved, newPw) => { data.wholesaler = saved; if (newPw) pw = newPw; paint(); });
      $('[data-remove]', sh).onclick = async () => {
        const ok = await confirmSheet(`Remove ${w.business_name}?`, 'Their login stops working right away. Their orders stay.', 'Yes, remove', true);
        if (!ok) return;
        try {
          await api(`/api/wholesalers/${w.id}/archive`, { body: { archived: true } });
          closeSheet(); await loadWholesalers(); if (S.view === 'wholesale') paintWs();
          undoable(`${w.business_name} removed`, 'Their orders are kept', async () => { await api(`/api/wholesalers/${w.id}/archive`, { body: { archived: false } }); await loadWholesalers(); if (S.view === 'wholesale') paintWs(); });
        } catch (e) { toast('err', 'Could not remove', e.message); }
      };
    };
    paint();
  }

  const newPassword = () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; const r = crypto.getRandomValues(new Uint8Array(8)); return [...r].map((x) => a[x % a.length]).join(''); };
  function openWholesalerEditor(w, onSaved) {
    const editing = !!w;
    const sh = openSheet(`${sheetHead(editing ? 'Edit wholesaler' : 'New wholesaler')}
      <div class="row stack-sm">
        <div class="field"><label>Shop name</label><input class="input" data-f="business_name" dir="auto" value="${esc(w ? w.business_name : '')}" placeholder="e.g. Lattakia Style" /></div>
        <div class="field"><label>Contact person</label><input class="input" data-f="contact_name" dir="auto" value="${esc(w ? w.contact_name : '')}" placeholder="Optional" /></div>
      </div>
      <div class="row stack-sm">
        <div class="field"><label>WhatsApp number</label><input class="input" data-f="phone" type="tel" inputmode="tel" value="${esc(w ? w.phone : '')}" placeholder="0944 123 456" /></div>
        <div class="field"><label>City</label><input class="input" data-f="city" dir="auto" value="${esc(w ? w.city : '')}" placeholder="Optional" /></div>
      </div>
      <div class="field"><label>Instagram</label><input class="input" data-f="instagram" value="${esc(w && w.instagram ? '@' + w.instagram : '')}" placeholder="@shop" autocapitalize="none" /></div>
      <div class="field"><label>Note (only you see it)</label><input class="input" data-f="note" value="${esc(w ? w.note : '')}" placeholder="Optional" /></div>
      <div class="label" style="margin:6px 0 8px">Portal login</div>
      <div class="row stack-sm">
        <div class="field"><label>Username</label><input class="input" data-f="username" value="${esc(w ? w.username : '')}" placeholder="e.g. lattakia" autocapitalize="none" autocorrect="off" spellcheck="false" /></div>
        <div class="field"><label>${editing ? 'New password (leave empty to keep)' : 'Password'}</label>
          <div class="row" style="gap:6px"><input class="input mono" data-f="password" value="${editing ? '' : newPassword()}" autocomplete="new-password" autocapitalize="none" spellcheck="false" /><button class="btn" data-gen style="flex:0 0 auto" title="Make a new password">↻</button></div></div>
      </div>
      <button class="btn primary block" data-save>${editing ? 'Save' : 'Create wholesaler'}</button>`, { wide: true });
    const f = (k) => $(`[data-f="${k}"]`, sh);
    $('[data-gen]', sh).onclick = () => { f('password').value = newPassword(); };
    if (!editing) f('business_name').addEventListener('input', () => {
      if (f('username').dataset.touched) return;
      f('username').value = f('business_name').value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 20);
    });
    f('username').addEventListener('input', () => { f('username').dataset.touched = '1'; });
    $('[data-save]', sh).onclick = (ev) => busy(ev.currentTarget, async () => {
      const body = Object.fromEntries(['business_name', 'contact_name', 'phone', 'city', 'instagram', 'note', 'username', 'password'].map((k) => [k, f(k).value.trim()]));
      if (!body.business_name) { f('business_name').focus(); return toast('err', 'Shop name is missing'); }
      try {
        const r = await api(editing ? `/api/wholesalers/${w.id}` : '/api/wholesalers', { method: editing ? 'PUT' : 'POST', body });
        closeSheet();
        await loadWholesalers().catch(() => {});
        if (S.view === 'wholesale') paintWs();
        toast('ok', editing ? 'Saved' : 'Wholesaler added', body.password ? 'Tap “Send login” to send them the link and password' : r.wholesaler.business_name, 6000);
        if (editing) onSaved && onSaved(r.wholesaler, body.password || null);
        else openWholesaler(r.wholesaler.id, body.password);
      } catch (e) { toast('err', 'Could not save', e.message); }
    });
  }

  // ---------- FINANCE ----------
  const FIN_RANGES = [['today', 'Today'], ['7d', '7 days'], ['month', 'This month'], ['last_month', 'Last month'], ['year', 'This year'], ['custom', 'Pick dates']];
  function finDates() {
    const today = dayStr();
    const ago = (n) => dayStr(new Date(Date.now() - n * 864e5));
    const [y, m] = today.split('-').map(Number);
    switch (S.finRange) {
      case 'today': return [today, today];
      case '7d': return [ago(6), today];
      case 'last_month': {
        const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
        const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
        return [`${py}-${String(pm).padStart(2, '0')}-01`, `${py}-${String(pm).padStart(2, '0')}-${last}`];
      }
      case 'year': return [`${y}-01-01`, today];
      case 'custom': return [S.finFrom || today.slice(0, 8) + '01', S.finTo || today];
      default: return [today.slice(0, 8) + '01', today];
    }
  }
  async function reloadFinance() {
    const [from, to] = finDates();
    const r = await api(`/api/finance?from=${from}&to=${to}`);
    S.fin = r;
    if (S.view === 'finance') paintFinance();
  }

  function renderFinance() {
    const [from, to] = finDates();
    $('#view').innerHTML = `
      <div class="section-head" style="margin-top:4px">
        <div class="section-title">Finance</div>
        <div class="section-actions">
          <button class="btn sm" id="fin-rate">${usdRate() ? `$1 = ${fmt(usdRate())}` : 'Set $ rate'}</button>
          <a class="btn sm" id="fin-export" href="/api/export/finance.csv?from=${from}&to=${to}" download>${icon.csv}Export</a>
        </div>
      </div>
      <div class="fin-range">
        <div class="chips">${FIN_RANGES.map(([k, l]) => `<button class="chip ${S.finRange === k ? 'on' : ''}" data-fr="${k}">${l}</button>`).join('')}</div>
        ${S.finRange === 'custom' ? `<div class="row fin-dates">
          <div class="field"><label>From</label><input class="input" type="date" id="fin-from" value="${from}" max="${dayStr()}" /></div>
          <div class="field"><label>To</label><input class="input" type="date" id="fin-to" value="${to}" max="${dayStr()}" /></div></div>` : ''}
      </div>
      <div id="fin-body">${S.fin && S.fin.from === from && S.fin.to === to ? '' : '<div class="skel"></div>'.repeat(4)}</div>`;
    $$('[data-fr]').forEach((b) => (b.onclick = () => { S.finRange = b.dataset.fr; renderFinance(); }));
    const f1 = $('#fin-from'), f2 = $('#fin-to');
    if (f1) f1.onchange = f2.onchange = () => {
      if (f1.value && f2.value && f1.value > f2.value) return toast('err', 'The start date is after the end date');
      S.finFrom = f1.value; S.finTo = f2.value; renderFinance();
    };
    $('#fin-rate').onclick = openRateEditor;
    if (S.fin && S.fin.from === from && S.fin.to === to) paintFinance();
    reloadFinance().catch((e) => toast('err', e.message));
  }

  function paintFinance() {
    const el = $('#fin-body');
    const f = S.fin;
    if (!el || !f) return;
    const c = esc(cur());
    const warns = [];
    if (!f.usd_rate && S.data.products.some((p) => !p.archived && p.cost_currency === 'USD' && p.cost != null)) {
      warns.push(`<div class="fin-warn">Some costs are in dollars but there's no dollar rate yet. <button class="link-btn" data-setrate>Set the rate</button></div>`);
    }
    const noCost = products().filter((p) => p.cost == null);
    if (noCost.length) {
      warns.push(`<div class="fin-warn">${noCost.map((p) => `<b>${esc(p.name)}</b>`).join(', ')} ${noCost.length === 1 ? 'has' : 'have'} no cost yet, so ${noCost.length === 1 ? 'its' : 'their'} profit can't be counted.
        ${noCost.map((p) => `<button class="link-btn" data-setcost="${p.id}">Add ${esc(p.name)} cost</button>`).join(' ')}</div>`);
    }
    if (f.own_print_cost_missing) warns.push(`<div class="fin-warn">Wholesalers' own pieces were printed, but you haven't said what that print costs you. <button class="link-btn" data-setrate>Set print costs</button></div>`);
    if (f.missing_cost_pieces) warns.push(`<div class="fin-warn soft">${f.missing_cost_pieces} piece${f.missing_cost_pieces === 1 ? '' : 's'} sold in this period ${f.missing_cost_pieces === 1 ? 'has' : 'have'} no cost, so ${fmt(f.revenue - f.costed_revenue)} ${c} of sales is left out of the profit.</div>`);
    if (f.cogs_estimated) warns.push(`<div class="fin-warn soft">${fmt(f.cogs_estimated)} ${c} of the cost is <b>estimated</b> from today's cost: wholesale orders, and sales made before costs were saved.</div>`);

    const maxProfit = Math.max(1, ...f.by_product.map((p) => Math.abs(p.profit)));
    const maxCat = Math.max(1, ...f.expenses_by_category.map((x) => x.amount));
    const userName = (u) => (u === 'shop' ? 'Shop cash' : u);

    el.innerHTML = `
      ${warns.join('')}
      <section class="kpis fin-kpis">
        <div class="kpi ${f.net_profit < 0 ? 'neg' : 'accent'}"><div class="kpi-label">Net profit</div><div class="kpi-value num">${f.net_profit < 0 ? '−' : ''}<span data-count="${Math.abs(f.net_profit)}">${fmt(Math.abs(f.net_profit))}</span><small>${c}</small></div><div class="kpi-foot">after costs and expenses</div></div>
        <div class="kpi"><div class="kpi-label">Money in</div><div class="kpi-value num"><span data-count="${f.revenue}">${fmt(f.revenue)}</span><small>${c}</small></div><div class="kpi-foot">${f.sales_count} sale${f.sales_count === 1 ? '' : 's'}${f.ws_orders_count ? ` · ${f.ws_orders_count} wholesale` : ''} · ${f.pieces} pcs</div></div>
        <div class="kpi"><div class="kpi-label">Gross profit</div><div class="kpi-value num">${f.gross_profit < 0 ? '−' : ''}<span data-count="${Math.abs(f.gross_profit)}">${fmt(Math.abs(f.gross_profit))}</span><small>${c}</small></div><div class="kpi-foot">margin ${pct(f.margin)}</div></div>
        <div class="kpi"><div class="kpi-label">Expenses</div><div class="kpi-value num"><span data-count="${f.expenses_total}">${fmt(f.expenses_total)}</span><small>${c}</small></div><div class="kpi-foot">${f.expenses.length} expense${f.expenses.length === 1 ? '' : 's'}</div></div>
      </section>

      <div class="fin-grid">
        <div class="card">
          <div class="label" style="margin-bottom:10px">How the profit adds up</div>
          <div class="calc">
            <div class="cl"><span>Money in${f.discounts ? ` (after ${fmt(f.discounts)} discounts)` : ''}</span><span class="num">${fmt(f.revenue)}</span></div>
            ${f.wholesale_revenue ? `<div class="cl sub"><span>Shop sales</span><span class="num">${fmt(f.shop_revenue)}</span></div><div class="cl sub"><span>Wholesale orders</span><span class="num">${fmt(f.wholesale_revenue)}</span></div>` : ''}
            ${f.gift_wrap ? `<div class="cl sub"><span>incl. gift wrapping</span><span class="num">${fmt(f.gift_wrap)}</span></div>` : ''}
            ${f.revenue !== f.costed_revenue ? `<div class="cl sub"><span>Left out: no cost set</span><span class="num">−${fmt(f.revenue - f.costed_revenue)}</span></div>` : ''}
            <div class="cl"><span>Cost of the pieces sold</span><span class="num">−${fmt(f.cogs)}</span></div>
            <div class="cl total"><span>Gross profit</span><span class="num ${f.gross_profit < 0 ? 'neg' : ''}">${signed(f.gross_profit)}</span></div>
            <div class="cl"><span>Expenses</span><span class="num">−${fmt(f.expenses_total)}</span></div>
            <div class="cl grand"><span>Net profit</span><span class="num ${f.net_profit < 0 ? 'neg' : 'pos'}">${signed(f.net_profit)} <small>${c}</small></span></div>
          </div>
          ${f.unpaid_in_range ? `<p class="muted" style="font-size:12px;margin:10px 0 0">${fmt(f.unpaid_in_range)} ${c} of these sales is not paid yet.</p>` : ''}
        </div>

        <div class="card">
          <div class="label" style="margin-bottom:10px">Profit by product</div>
          ${f.by_product.length ? f.by_product.map((p) => `<div class="fp">
            <div class="fp-top"><b>${esc(p.name)}</b><span class="num ${p.profit < 0 ? 'neg' : 'pos'}">${p.missing_pieces && !p.cost ? '<span class="muted">no cost</span>' : signed(p.profit)}</span></div>
            <div class="fp-bar"><i class="${p.profit < 0 ? 'neg' : ''}" style="width:${p.missing_pieces && !p.cost ? 0 : Math.round((Math.abs(p.profit) / maxProfit) * 100)}%"></i></div>
            <div class="fp-sub">${p.pieces} pcs · ${fmt(p.revenue)} in · cost ${fmt(p.cost)}${p.costed_revenue ? ` · ${pct(p.profit / p.costed_revenue)}` : ''}${p.wholesale ? ` · ${fmt(p.wholesale)} wholesale` : ''}${p.estimated ? ' · estimated' : ''}${p.missing_pieces ? ` · ${p.missing_pieces} pc no cost` : ''}</div>
          </div>`).join('') : '<p class="muted" style="margin:0">No sales in this period.</p>'}
        </div>
      </div>

      <div class="section-head">
        <div class="section-title">Expenses</div>
        <div class="section-actions"><button class="btn sm primary" id="exp-add">${icon.plus}Add expense</button></div>
      </div>
      ${f.expenses.length ? `
        <div class="fin-grid">
          <div class="card">
            <div class="label" style="margin-bottom:10px">Where the money went</div>
            ${f.expenses_by_category.map((x) => `<div class="fp">
              <div class="fp-top"><span>${EXPENSE_CATS[x.category]?.[1] || '•'} ${esc(EXPENSE_CATS[x.category]?.[0] || x.category)}</span><span class="num">${fmt(x.amount)}</span></div>
              <div class="fp-bar"><i class="exp" style="width:${Math.round((x.amount / maxCat) * 100)}%"></i></div></div>`).join('')}
            <div class="who-paid">${f.expenses_by_person.map((x) => `<span class="alert-chip">${esc(userName(x.who))} paid <b class="num">${fmt(x.amount)}</b></span>`).join('')}</div>
          </div>
          <div class="card exp-list">
            ${f.expenses.map((e) => `<button class="exp-row" data-exp="${e.id}">
              <span class="exp-ic">${EXPENSE_CATS[e.category]?.[1] || '•'}</span>
              <span class="exp-main"><b>${esc(e.note || EXPENSE_CATS[e.category]?.[0] || e.category)}</b><small>${dateOnly(e.spent_on + 'T12:00:00')} · ${esc(EXPENSE_CATS[e.category]?.[0] || e.category)} · ${esc(userName(e.paid_by))}</small></span>
              <span class="exp-amt num">${fmt(e.amount_syp)}${e.currency === 'USD' ? `<small>${usd(e.amount)}</small>` : ''}</span>
            </button>`).join('')}
          </div>
        </div>` : `<div class="empty"><b>No expenses in this period</b>Add ads, delivery, packaging, printing… so the net profit is real.<br><small>Buying the pieces is not an expense here: put that cost on the product or the restock.</small></div>`}

      ${partnersSection(f)}

      <div class="section-head"><div class="section-title">Money tied up</div></div>
      <div class="fin-grid">
        <div class="card">
          <div class="label" style="margin-bottom:10px">On the shelf now · ${fmt(f.stock.pieces)} pcs</div>
          <div class="calc">
            <div class="cl"><span>What it cost you</span><span class="num">${fmt(f.stock.cost)}</span></div>
            <div class="cl"><span>If you sell it all at full price</span><span class="num">${fmt(f.stock.retail)}</span></div>
            <div class="cl total"><span>Profit waiting on the shelf</span><span class="num pos">${f.stock.missing_pieces ? '—' : signed(f.stock.retail - f.stock.cost)}</span></div>
          </div>
          ${f.stock.missing_pieces ? `<p class="muted" style="font-size:12px;margin:10px 0 0">${f.stock.missing_pieces} pcs have no cost yet, so they aren't in "what it cost you".</p>` : ''}
        </div>
        <div class="card">
          <div class="label" style="margin-bottom:10px">Owed to you</div>
          <div class="kpi-value num ${f.owed.amount + f.owed.ws_amount ? 'warn-text' : ''}" style="margin:0">${fmt(f.owed.amount + f.owed.ws_amount)} <small>${c}</small></div>
          <div class="kpi-foot">${f.owed.count} shop sale${f.owed.count === 1 ? '' : 's'} (${fmt(f.owed.amount)})${f.owed.ws_count ? ` · ${f.owed.ws_count} wholesale order${f.owed.ws_count === 1 ? '' : 's'} (${fmt(f.owed.ws_amount)})` : ''} · all time</div>
          <div class="row" style="margin-top:12px;flex-wrap:wrap">
            ${f.owed.count ? '<button class="btn sm" id="fin-owed" style="flex:0 0 auto">Who owes · remind them</button>' : ''}
            ${f.owed.ws_count ? '<button class="btn sm" id="fin-ws-owed" style="flex:0 0 auto">Wholesale not paid</button>' : ''}
          </div>
        </div>
      </div>

      <div class="fin-grid">
        <div class="card">
          <div class="label" style="margin-bottom:10px">Best sellers this period</div>
          ${f.top_items.length ? f.top_items.map((x, i) => `<div class="mv"><span class="rank">${i + 1}</span><i class="sw" style="background:${esc(x.hex)}"></i><div class="what">${esc(x.product)} ${esc(x.color)} ${esc(x.size)}</div><div class="d num plus">${x.n}</div></div>`).join('') : '<p class="muted" style="margin:0">No sales in this period.</p>'}
        </div>
        <div class="card">
          <div class="label" style="margin-bottom:10px">Not selling (no sale in 30 days)</div>
          ${f.slow_stock.length ? f.slow_stock.map((x) => `<div class="mv"><i class="sw" style="background:${esc(x.hex)}"></i><div class="what">${esc(x.product)} ${esc(x.color)} ${esc(x.size)}<small>${x.last_sold ? 'last sold ' + dateOnly(x.last_sold) : 'never sold'}</small></div><div class="d num">${x.qty}</div></div>`).join('') : '<p class="muted" style="margin:0">Everything in stock sold at least once in the last 30 days. 🔥</p>'}
        </div>
      </div>`;

    countUp(el);
    $('#exp-add').onclick = () => openExpenseEditor();
    $$('[data-exp]', el).forEach((b) => (b.onclick = () => openExpenseEditor(f.expenses.find((e) => e.id === +b.dataset.exp))));
    $$('[data-setrate]', el).forEach((b) => (b.onclick = openRateEditor));
    $$('[data-setcost]', el).forEach((b) => (b.onclick = () => openProductEditor(+b.dataset.setcost)));
    const owed = $('#fin-owed');
    if (owed) owed.onclick = () => openOwed();
    const wsOwed = $('#fin-ws-owed');
    if (wsOwed) wsOwed.onclick = () => { S.view = 'wholesale'; S.enter = true; window.scrollTo(0, 0); renderShell(); };
    wirePartners(el, f);
  }

  // ---------- partners & cash: who put money in, who took it out, who holds the cash now ----------
  const MOVE_TXT = {
    invest: (m) => `${holderName(m.holder)} put money in`,
    withdraw: (m) => `${holderName(m.holder)} took money out`,
    transfer: (m) => `${holderName(m.holder)} → ${holderName(m.to_holder)}`,
    purchase: (m) => `${holderName(m.holder)} paid for stock`,
    adjust: (m) => `${holderName(m.holder)}'s cash count fixed`,
  };
  function partnersSection(f) {
    const P = f.partners;
    if (!P) return '';
    const c = esc(cur());
    const maxCash = Math.max(1, ...P.cash.map((x) => Math.abs(x.amount)));
    return `
      <div class="section-head"><div class="section-title">Partners & cash</div></div>
      <div class="fin-grid">
        <div class="card">
          <div class="label" style="margin-bottom:10px">Who holds the money now</div>
          ${P.cash.map((x) => `<div class="fp">
            <div class="fp-top"><b>${esc(holderName(x.who))}</b><span class="num ${x.amount < 0 ? 'neg' : ''}">${signed(x.amount)}</span></div>
            <div class="fp-bar"><i class="${x.amount < 0 ? 'neg' : 'cash'}" style="width:${Math.round((Math.abs(x.amount) / maxCash) * 100)}%"></i></div></div>`).join('')}
          <div class="calc" style="margin-top:6px"><div class="cl grand"><span>Cash in total</span><span class="num">${signed(P.cash_total)} <small>${c}</small></span></div></div>
          <div class="row pt-btns"><button class="btn sm" id="cash-hand">⇄ Hand over cash</button><button class="btn sm" id="cash-fix">Fix a count</button></div>
          <p class="muted" style="font-size:12px;margin:10px 0 0">Payments each person got − expenses and stock they paid + money put in − money taken out ± cash handed over. All time.</p>
        </div>
        <div class="card">
          <div class="label" style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center">Profit split
            <button class="link-btn" id="split-edit">${P.partners.map((x) => x.pct).join(' / ')} · Change</button></div>
          <div class="partners">${P.partners.map((x) => `<div class="partner">
            <div class="pt-head"><b>${esc(holderName(x.who))}</b><span class="pill new">${x.pct}%</span></div>
            <div class="pt-share"><small>Share of this period's profit</small><span class="num ${x.share_period < 0 ? 'neg' : 'pos'}">${signed(x.share_period)} <small>${c}</small></span></div>
            <div class="calc">
              <div class="cl"><span>Put in</span><span class="num">${fmt(x.put_in)}</span></div>
              <div class="cl"><span>Share of all profit</span><span class="num">${signed(x.share_all)}</span></div>
              <div class="cl"><span>Took out</span><span class="num">${x.took_out ? '−' : ''}${fmt(x.took_out)}</span></div>
              <div class="cl total"><span>Their account</span><span class="num ${x.account < 0 ? 'neg' : ''}">${signed(x.account)}</span></div>
              <div class="cl sub"><span>Cash in their hands</span><span class="num">${signed(x.holds)}</span></div>
            </div>
            <div class="row pt-btns"><button class="btn sm" data-invest="${esc(x.who)}">${icon.plus}Put in</button><button class="btn sm" data-withdraw="${esc(x.who)}">Take out</button></div>
          </div>`).join('')}</div>
          <p class="muted" style="font-size:12px;margin:8px 0 0">Account = what the business owes them: money put in + their share of all profit − what they took out.</p>
        </div>
      </div>
      <div class="card moves-card">
        <div class="label" style="margin-bottom:6px">Recent money moves</div>
        ${P.moves.length ? P.moves.map((m) => `<div class="move-row">
          <span class="mv-main"><b>${esc(MOVE_TXT[m.kind] ? MOVE_TXT[m.kind](m) : m.kind)}</b><small>${dateOnly(m.on_date + 'T12:00:00')} · by ${esc(m.created_by)}${m.note ? ' · ' + esc(m.note) : ''}</small></span>
          <span class="num mv-amt ${m.kind === 'withdraw' || m.kind === 'purchase' || m.amount_syp < 0 ? 'neg' : ''}">${m.kind === 'adjust' ? (m.amount_syp < 0 ? '−' : '+') : ''}${fmt(Math.abs(m.amount_syp))}${m.currency === 'USD' ? `<small>${usd(m.amount)}</small>` : ''}</span>
          <button class="x" data-move-del="${m.id}" aria-label="Delete this money move">×</button></div>`).join('')
          : '<p class="muted" style="margin:0;font-size:13px">Nothing yet. Use Put in / Take out when a partner adds or takes money, and Hand over cash when one gives cash to another.</p>'}
      </div>`;
  }
  function wirePartners(el, f) {
    const P = f.partners;
    if (!P) return;
    const hand = $('#cash-hand'); if (hand) hand.onclick = () => openCashMove('transfer', S.me, P);
    const fix = $('#cash-fix'); if (fix) fix.onclick = () => openCashMove('adjust', S.me, P);
    const se = $('#split-edit'); if (se) se.onclick = () => openSplitEditor(P);
    $$('[data-invest]', el).forEach((b) => (b.onclick = () => openCashMove('invest', b.dataset.invest, P)));
    $$('[data-withdraw]', el).forEach((b) => (b.onclick = () => openCashMove('withdraw', b.dataset.withdraw, P)));
    $$('[data-move-del]', el).forEach((b) => (b.onclick = () => busy(b, async () => {
      const id = +b.dataset.moveDel;
      const m = P.moves.find((x) => x.id === id);
      try {
        await api(`/api/cash-moves/${id}/delete`, { body: {} });
        await reloadFinance();
        undoable('Money move deleted', m ? `${MOVE_TXT[m.kind](m)} · ${fmt(Math.abs(m.amount_syp))} ${cur()}` : '', async () => {
          await api(`/api/cash-moves/${id}/delete`, { body: { deleted: false } }); await reloadFinance();
        });
      } catch (e) { toast('err', 'Could not delete it', e.message); }
    })));
  }
  function openCashMove(kind, who, P) {
    const team = P.partners.map((x) => x.who);
    const M = { holder: kind === 'invest' || kind === 'withdraw' ? (team.includes(who) ? who : team[0]) : who, to: '', currency: 'SYP' };
    if (kind === 'transfer') M.to = holders().find((h) => h !== M.holder) || '';
    const cashOf = (h) => (P.cash.find((x) => x.who === h) || {}).amount || 0;
    const title = { invest: 'Put money in', withdraw: 'Take money out', transfer: 'Hand over cash', adjust: 'Fix a cash count' }[kind];
    const chips = (list, attr, on) => `<div class="chips">${list.map((h) => `<button type="button" class="chip ${h === on ? 'on' : ''}" data-${attr}="${esc(h)}">${esc(holderName(h))}</button>`).join('')}</div>`;
    const sh = openSheet(`${sheetHead(title)}
      ${kind === 'adjust' ? `<p class="muted" style="margin:-4px 0 12px;font-size:14px">Count the cash someone really has. The app saves the difference, so "who holds the money" matches real life.</p>` : ''}
      <div class="field"><label>${kind === 'transfer' ? 'Who gave the cash?' : kind === 'adjust' ? 'Whose cash?' : 'Which partner?'}</label>${chips(kind === 'invest' || kind === 'withdraw' ? team : holders(), 'h', M.holder)}</div>
      ${kind === 'transfer' ? `<div class="field"><label>Who got it?</label><div data-to-wrap>${chips(holders().filter((h) => h !== M.holder), 'to', M.to)}</div></div>` : ''}
      ${kind === 'adjust' ? `<div class="field"><label>How much cash do they really have now? (${esc(cur())})</label><input class="input num" data-actual type="number" min="0" inputmode="numeric" />
        <div class="hint" data-adj-hint></div></div>`
    : `<div class="row" style="align-items:flex-end">
        <div class="field"><label>Amount</label><input class="input num" data-amt type="number" min="0" step="any" inputmode="decimal" placeholder="0" /></div>
        <div class="field" style="flex:0 0 132px"><label>In</label><div class="seg" data-mcur><button type="button" data-v="SYP" class="on">SYP</button><button type="button" data-v="USD">USD $</button></div></div>
      </div>
      <div class="field" data-mrate-row hidden><label>Dollar rate ($1 = ? ${esc(cur())})</label><input class="input num" data-mrate type="number" min="1" inputmode="numeric" value="${usdRate() || ''}" placeholder="e.g. 13000" /></div>`}
      <div class="row">
        <div class="field"><label>Date</label><input class="input" type="date" data-day value="${dayStr()}" max="${dayStr()}" /></div>
        <div class="field"><label>Note (optional)</label><input class="input" data-mnote maxlength="200" placeholder="${kind === 'invest' ? 'e.g. money for the new batch' : kind === 'withdraw' ? 'e.g. monthly share' : ''}" /></div>
      </div>
      <button class="btn primary block" data-save>Save</button>`);
    const paintAdj = () => {
      const h = $('[data-adj-hint]', sh); if (!h) return;
      const now = cashOf(M.holder), v = $('[data-actual]', sh).value;
      h.textContent = `The app thinks ${holderName(M.holder)} has ${money(now)}${v !== '' ? ` · difference ${signed(Math.round(Number(v)) - now)}` : ''}`;
    };
    const wireTo = () => $$('[data-to]', sh).forEach((b) => (b.onclick = () => { M.to = b.dataset.to; $$('[data-to]', sh).forEach((q) => q.classList.toggle('on', q === b)); }));
    $$('[data-h]', sh).forEach((b) => (b.onclick = () => {
      M.holder = b.dataset.h;
      $$('[data-h]', sh).forEach((q) => q.classList.toggle('on', q === b));
      if (kind === 'transfer') {
        if (M.to === M.holder) M.to = holders().find((h) => h !== M.holder);
        $('[data-to-wrap]', sh).innerHTML = chips(holders().filter((h) => h !== M.holder), 'to', M.to);
        wireTo();
      }
      paintAdj();
    }));
    wireTo();
    if (kind === 'adjust') { $('[data-actual]', sh).oninput = paintAdj; paintAdj(); }
    $$('[data-mcur] button', sh).forEach((b) => (b.onclick = () => {
      M.currency = b.dataset.v;
      $$('[data-mcur] button', sh).forEach((q) => q.classList.toggle('on', q === b));
      $('[data-mrate-row]', sh).hidden = M.currency !== 'USD';
    }));
    $('[data-save]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const body = { kind, holder: M.holder, on_date: $('[data-day]', sh).value, note: $('[data-mnote]', sh).value };
      if (kind === 'transfer') { if (!M.to) return toast('err', 'Pick who got the cash'); body.to_holder = M.to; }
      if (kind === 'adjust') {
        const v = $('[data-actual]', sh).value;
        if (v === '' || !(Number(v) >= 0)) { $('[data-actual]', sh).focus(); return toast('err', 'Type how much cash there really is'); }
        body.actual = Math.round(Number(v));
      } else {
        const amount = toMinor($('[data-amt]', sh).value, M.currency);
        if (!(amount > 0)) { $('[data-amt]', sh).focus(); return toast('err', 'Type the amount'); }
        const rate = Math.round(Number($('[data-mrate]', sh).value));
        if (M.currency === 'USD' && !(rate > 0)) { $('[data-mrate]', sh).focus(); return toast('err', 'Type the dollar rate'); }
        Object.assign(body, { amount, currency: M.currency, usd_rate: M.currency === 'USD' ? rate : null });
      }
      try {
        const r = await api('/api/cash-moves', { body });
        closeSheet();
        await reloadFinance();
        undoable(`${title} ✓`, `${MOVE_TXT[kind](r.move)} · ${fmt(Math.abs(r.move.amount_syp))} ${cur()}`, async () => {
          await api(`/api/cash-moves/${r.move.id}/delete`, { body: {} }); await reloadFinance();
        });
      } catch (err) { toast('err', 'Could not save', err.message); }
    });
  }
  function openSplitEditor(P) {
    const before = Object.fromEntries(P.partners.map((x) => [x.who, x.pct]));
    const sh = openSheet(`${sheetHead('Profit split')}
      <p class="muted" style="margin:-4px 0 12px;font-size:14px">Each partner's share of the profit, in %. It must add up to 100.</p>
      ${P.partners.map((x) => `<div class="field"><label>${esc(holderName(x.who))}</label><input class="input num" data-pct="${esc(x.who)}" type="number" min="0" max="100" inputmode="numeric" value="${x.pct}" /></div>`).join('')}
      <div class="hint" data-sum style="margin:-4px 0 12px"></div>
      <button class="btn primary block" data-save>Save split</button>`);
    const read = () => Object.fromEntries($$('[data-pct]', sh).map((i) => [i.dataset.pct, Math.round(Number(i.value) || 0)]));
    const paint = () => { const t = Object.values(read()).reduce((a, b) => a + b, 0); const h = $('[data-sum]', sh); h.textContent = `Total ${t}%${t === 100 ? ' ✓' : ` — ${t < 100 ? 100 - t + '% missing' : t - 100 + '% too much'}`}`; h.className = 'hint ' + (t === 100 ? 'ok' : 'bad'); };
    $$('[data-pct]', sh).forEach((i) => (i.oninput = paint)); paint();
    $('[data-save]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        const split = read();
        await api('/api/partners/split', { method: 'PUT', body: { split } });
        closeSheet(); await reloadFinance();
        undoable('Split saved ✓', Object.entries(split).map(([u, v]) => `${holderName(u)} ${v}%`).join(' · '), async () => {
          await api('/api/partners/split', { method: 'PUT', body: { split: before } }); await reloadFinance();
        });
      } catch (err) { toast('err', 'Could not save', err.message); }
    });
  }

  function openRateEditor() {
    const st = S.data.settings;
    const sh = openSheet(`${sheetHead('Rate & print costs')}
      <p class="muted" style="margin:-4px 0 14px;font-size:14px">How many ${esc(cur())} for $1 today. New sales and dollar costs use it. Old sales keep the rate they were made with.</p>
      <div class="field"><label>$1 = ? ${esc(cur())}</label><input class="input num" type="number" min="1" inputmode="numeric" data-rate value="${usdRate() || ''}" placeholder="e.g. 13000" /></div>
      <div class="label" style="margin:6px 0 8px">Printing on a wholesaler's own piece costs you (${esc(cur())})</div>
      <div class="row">
        <div class="field"><label>Front</label><input class="input num" type="number" min="0" inputmode="numeric" data-own="own_print_cost_front" value="${Number(st.own_print_cost_front) || ''}" placeholder="Not set" /></div>
        <div class="field"><label>Front + back</label><input class="input num" type="number" min="0" inputmode="numeric" data-own="own_print_cost_front_back" value="${Number(st.own_print_cost_front_back) || ''}" placeholder="Not set" /></div>
      </div>
      <button class="btn primary block" data-save>Save</button>`);
    const inp = $('[data-rate]', sh);
    $('[data-save]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const v = Math.round(Number(inp.value));
      if (inp.value.trim() && !(v > 0)) { inp.focus(); return toast('err', 'Type the rate', 'A whole number, like 13000'); }
      const body = { usd_rate: v > 0 ? v : 0 };
      $$('[data-own]', sh).forEach((i) => { body[i.dataset.own] = Math.max(0, Math.round(Number(i.value) || 0)); });
      try {
        const r = await api('/api/settings', { method: 'PUT', body });
        S.data = r.state; closeSheet(); refreshView(); toast('ok', 'Saved', v > 0 ? `$1 = ${fmt(v)} ${cur()}` : '');
      } catch (err) { toast('err', err.message); }
    });
  }

  function openExpenseEditor(ex = null) {
    const E = ex ? { category: ex.category, currency: ex.currency, amount: fromMinor(ex.amount, ex.currency), usd_rate: ex.usd_rate || usdRate() || '', spent_on: ex.spent_on, paid_by: ex.paid_by, note: ex.note }
      : { category: '', currency: 'SYP', amount: '', usd_rate: usdRate() || '', spent_on: dayStr(), paid_by: S.me, note: '' };
    const payers = [...new Set([...S.users, S.me].filter(Boolean)), 'shop'];
    const sh = openSheet(`${sheetHead(ex ? 'Edit expense' : 'New expense')}
      <div class="label" style="margin-bottom:8px">What was it for?</div>
      <div class="chips" data-cats style="margin-bottom:14px">${Object.entries(EXPENSE_CATS).map(([k, [l, ic]]) => `<button type="button" class="chip ${E.category === k ? 'on' : ''}" data-cat="${k}">${ic} ${l}</button>`).join('')}</div>
      <div class="row" style="align-items:flex-end">
        <div class="field"><label>Amount</label><input class="input num" type="number" min="0" step="any" inputmode="decimal" data-amount value="${esc(E.amount)}" placeholder="0" /></div>
        <div class="field" style="flex:0 0 132px"><label>Paid in</label><div class="seg" data-ecur>
          <button type="button" data-v="SYP" class="${E.currency === 'SYP' ? 'on' : ''}">SYP</button><button type="button" data-v="USD" class="${E.currency === 'USD' ? 'on' : ''}">USD $</button></div></div>
      </div>
      <div class="field" data-erate-row ${E.currency === 'USD' ? '' : 'hidden'}><label>Dollar rate that day ($1 = ? ${esc(cur())})</label>
        <input class="input num" type="number" min="1" inputmode="numeric" data-erate value="${esc(E.usd_rate)}" placeholder="e.g. 13000" /><div class="hint" data-esyp></div></div>
      <div class="row stack-sm">
        <div class="field"><label>Date</label><input class="input" type="date" data-day value="${esc(E.spent_on)}" max="${dayStr()}" /></div>
        <div class="field"><label>Who paid?</label><div class="chips" data-payers>${payers.map((u) => `<button type="button" class="chip ${E.paid_by === u ? 'on' : ''}" data-payer="${esc(u)}">${u === 'shop' ? 'Shop cash' : esc(u)}</button>`).join('')}</div></div>
      </div>
      <div class="field"><label>Note</label><input class="input" data-enote value="${esc(E.note)}" placeholder="e.g. Story ad for the new hoodies" maxlength="200" /></div>
      <button class="btn primary block" data-save>${ex ? 'Save changes' : 'Add expense'}</button>
      ${ex ? '<button class="btn danger block" data-del style="margin-top:10px">Delete expense</button>' : ''}`);

    const paintSyp = () => {
      const h = $('[data-esyp]', sh);
      const a = toMinor($('[data-amount]', sh).value, 'USD'), r = Number($('[data-erate]', sh).value);
      h.textContent = a && r > 0 ? `= ${money(Math.round((a * r) / 100))}` : '';
    };
    $$('[data-cat]', sh).forEach((b) => (b.onclick = () => { E.category = b.dataset.cat; $$('[data-cat]', sh).forEach((x) => x.classList.toggle('on', x === b)); }));
    $$('[data-payer]', sh).forEach((b) => (b.onclick = () => { E.paid_by = b.dataset.payer; $$('[data-payer]', sh).forEach((x) => x.classList.toggle('on', x === b)); }));
    $$('[data-ecur] button', sh).forEach((b) => (b.onclick = () => {
      E.currency = b.dataset.v;
      $$('[data-ecur] button', sh).forEach((x) => x.classList.toggle('on', x === b));
      $('[data-erate-row]', sh).hidden = E.currency !== 'USD';
      paintSyp();
    }));
    $('[data-amount]', sh).oninput = paintSyp;
    $('[data-erate]', sh).oninput = paintSyp;
    paintSyp();

    $('[data-save]', sh).onclick = (e) => busy(e.currentTarget, async () => {
      if (!E.category) return toast('err', 'Pick what it was for');
      const amount = toMinor($('[data-amount]', sh).value, E.currency);
      if (!(amount > 0)) { $('[data-amount]', sh).focus(); return toast('err', 'Type the amount'); }
      const rate = Math.round(Number($('[data-erate]', sh).value));
      if (E.currency === 'USD' && !(rate > 0)) { $('[data-erate]', sh).focus(); return toast('err', 'Type the dollar rate'); }
      const body = { category: E.category, amount, currency: E.currency, usd_rate: E.currency === 'USD' ? rate : null,
        spent_on: $('[data-day]', sh).value || dayStr(), paid_by: E.paid_by, note: $('[data-enote]', sh).value };
      try {
        if (ex) await api(`/api/expenses/${ex.id}`, { method: 'PUT', body });
        else { const r = await api('/api/expenses', { body }); S.data = r.state; }
        closeSheet();
        toast('ok', ex ? 'Expense saved' : 'Expense added', `${EXPENSE_CATS[E.category][0]} · ${inCur(amount, E.currency)}`);
        if (S.view === 'finance') { renderShell(); } else await reloadFinance();
      } catch (err) { toast('err', 'Could not save', err.message); }
    });
    const del = $('[data-del]', sh);
    if (del) del.onclick = () => busy(del, async () => {
      try {
        await api(`/api/expenses/${ex.id}/delete`, { body: { deleted: true } });
        closeSheet(); await reloadFinance();
        undoable('Expense deleted', `${EXPENSE_CATS[ex.category]?.[0] || ex.category} · ${inCur(ex.amount, ex.currency)}`, async () => {
          await api(`/api/expenses/${ex.id}/delete`, { body: { deleted: false } });
          await reloadFinance(); toast('ok', 'Expense is back');
        });
      } catch (err) { toast('err', err.message); }
    });
  }

  // ---------- SETTINGS ----------
  function openSettings() {
    const st = S.data.settings;
    const all = S.data.products;
    const sh = openSheet(`${sheetHead('Settings')}
      <div class="ed-head"><span class="label">Products</span><button class="btn sm primary" data-newp>${icon.plus}New product</button></div>
      <div class="plist">
        ${all.map((p) => `<div class="pitem ${p.archived ? 'is-arch' : ''}">
          <div class="pi-main"><b>${esc(p.name)}</b>${p.name_ar ? ` <span class="ar muted">${esc(p.name_ar)}</span>` : ''}
            <small>${money(p.price)} · ${colorsOf(p.id).length} colors · ${sizesOf(p.id).length} sizes${p.archived ? ' · removed' : ` · ${totalOf(p.id)} pcs`}</small></div>
          ${p.archived ? `<button class="btn sm" data-restore="${p.id}">Restore</button>` : `<button class="btn sm" data-editp="${p.id}">${icon.edit}Edit</button>`}
        </div>`).join('') || '<p class="muted">No products yet.</p>'}
      </div>

      <div class="label" style="margin:20px 0 8px">Alerts</div>
      <div class="row">
        <div class="field"><label>Running out at (or less)</label><input class="input num" type="number" min="0" data-k="low_threshold" value="${esc(st.low_threshold)}" /></div>
        <div class="field"><label>Too many at (or more)</label><input class="input num" type="number" min="0" data-k="high_threshold" value="${esc(st.high_threshold)}" /></div>
      </div>
      <div class="label" style="margin-bottom:8px">Reminders & ordering</div>
      <div class="row stack-sm">
        <div class="field"><label>Nudge about unpaid sales after (days, 0 = never)</label><input class="input num" type="number" min="0" data-k="owed_remind_days" value="${esc(st.owed_remind_days)}" /></div>
        <div class="field"><label>Order enough stock for (days)</label><input class="input num" type="number" min="1" data-k="restock_cover_days" value="${esc(st.restock_cover_days)}" /></div>
        <div class="field"><label>Supplier takes (days)</label><input class="input num" type="number" min="0" data-k="restock_lead_days" value="${esc(st.restock_lead_days)}" /></div>
      </div>
      <div class="row stack-sm wb-set">
        <div class="field"><label>Client is quiet after no order for (days, 0 = win-back off)</label><input class="input num" type="number" min="0" data-k="winback_days" value="${esc(st.winback_days)}" /></div>
        <button class="btn" data-wb-settings>👋 Win-back messages</button>
      </div>
      <div class="label" style="margin-bottom:8px">Online catalog</div>
      <div class="cat-box">
        <div class="cat-link"><b>${esc(location.host)}/shop</b><small data-cat-stats>Put this link in your Instagram bio</small></div>
        <div class="row"><button class="btn sm" data-cat-copy>Copy link</button><button class="btn sm" data-cat-share>Share</button><a class="btn sm" href="/shop" target="_blank" rel="noopener">Open</a></div>
      </div>
      <label class="switch" style="margin-bottom:10px"><span>Catalog is open (anyone with the link sees it)</span><input type="checkbox" data-cat-on ${st.catalog_on === '0' ? '' : 'checked'} /></label>
      <label class="switch" style="margin-bottom:12px"><span>Show “only 2 left” when a size is running out</span><input type="checkbox" data-cat-few ${st.catalog_few_left === '0' ? '' : 'checked'} /></label>
      <div class="row stack-sm">
        <div class="field"><label>WhatsApp for orders</label><input class="input" data-k="catalog_phone" value="${esc(st.catalog_phone || '')}" placeholder="${esc(st.shop_phone || '+963 …')}" inputmode="tel" /></div>
        <div class="field"><label>Instagram for orders</label><input class="input" data-k="catalog_instagram" value="${esc(st.catalog_instagram || '')}" placeholder="${esc(st.shop_instagram || '@yallawear')}" autocapitalize="none" /></div>
      </div>
      <div class="row stack-sm">
        <div class="field"><label>Note on top (optional)</label><input class="input" data-k="catalog_note" value="${esc(st.catalog_note || '')}" maxlength="300" placeholder="e.g. Delivery all over Damascus" /></div>
        <div class="field"><label>Arabic note</label><input class="input ar" dir="rtl" data-k="catalog_note_ar" value="${esc(st.catalog_note_ar || '')}" maxlength="300" placeholder="مثلاً توصيل لكل دمشق" /></div>
      </div>
      <div class="row stack-sm" style="align-items:flex-end">
        <div class="field"><label>Hold ordered pieces for (hours, 0 = don't hold)</label><input class="input num" type="number" min="0" data-k="catalog_hold_hours" value="${esc(st.catalog_hold_hours ?? '24')}" />
          <div class="hint">While you answer, those pieces don't show on the catalog, so nobody else orders the last one.</div></div>
        <div class="field cat-btns" style="flex:0 0 auto"><button class="btn" data-cat-orders>🛍️ Catalog orders${S.data.stats.shop_orders_new ? ` · ${S.data.stats.shop_orders_new} new` : ''}</button>
          <button class="btn" data-cat-back>🔔 Waiting for sizes${(() => { const n = Object.values(S.data.stats.back_waiting || {}).reduce((a, x) => a + x, 0); return n ? ` · ${n}` : ''; })()}</button></div>
      </div>
      <div class="plist cat-plist">${all.filter((x) => !x.archived).map((x) => `<div class="pitem">
        <div class="pi-main"><b>${esc(x.name)}</b><small>${x.catalog === 0 ? 'Hidden from the catalog' : 'In the catalog'} · <span data-cat-count="${x.id}">…</span></small></div>
        <button class="btn sm" data-cat-p="${x.id}">📸 Photos</button></div>`).join('')}</div>
      <div class="label" style="margin-bottom:8px">Receipt</div>
      <div class="row stack-sm">
        <div class="field"><label>Shop phone</label><input class="input" data-k="shop_phone" value="${esc(st.shop_phone)}" placeholder="+963 …" inputmode="tel" /></div>
        <div class="field"><label>Shop Instagram</label><input class="input" data-k="shop_instagram" value="${esc(st.shop_instagram)}" placeholder="@yallawear" autocapitalize="none" /></div>
      </div>
      <div class="row">
        <div class="field" style="flex:0 0 96px"><label>Currency</label><input class="input" data-k="currency" value="${esc(st.currency)}" /></div>
        <div class="field"><label>Thank-you line</label><input class="input" data-k="receipt_note" value="${esc(st.receipt_note)}" /></div>
      </div>
      <div class="field"><label>Gift wrap price (${esc(cur())}) — filled in when you turn on gift wrap</label><input class="input num" type="number" min="0" inputmode="numeric" data-k="gift_wrap_price" value="${esc(st.gift_wrap_price || 0)}" /></div>
      <div class="field"><label>Custom receipt logo (optional — Yalla Wear logo is used by default)</label>
        <div class="row" style="align-items:center">
          <div class="brand-mark" data-logo-prev style="flex:0 0 auto;width:56px;height:56px"><img src="${esc(st.logo || '/brand/mark.png')}" alt=""></div>
          <label class="btn" style="flex:0 0 auto">${icon.share}Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" data-logo hidden /></label>
          ${st.logo ? '<button class="btn sm danger" data-logo-rm style="flex:0 0 auto">Remove</button>' : ''}
        </div>
      </div>
      <div class="label" style="margin:20px 0 8px">Team · to-do lists</div>
      <div class="row stack-sm">
        <div class="field"><label>🎨 Makes the designs</label><select class="input" data-k="design_user">${(S.users || []).map((u) => `<option value="${esc(u)}" ${st.design_user === u ? 'selected' : ''}>${esc(cap(u))}</option>`).join('')}</select></div>
        <div class="field"><label>Their WhatsApp (for the list)</label><input class="input" data-k="design_phone" type="tel" inputmode="tel" value="${esc(st.design_phone || '')}" placeholder="0944 123 456" /></div>
      </div>
      <div class="row stack-sm">
        <div class="field"><label>🖨️ Does the DTF printing</label><select class="input" data-k="print_user">${(S.users || []).map((u) => `<option value="${esc(u)}" ${st.print_user === u ? 'selected' : ''}>${esc(cap(u))}</option>`).join('')}</select></div>
        <div class="field"><label>Their WhatsApp (for the list)</label><input class="input" data-k="print_phone" type="tel" inputmode="tel" value="${esc(st.print_phone || '')}" placeholder="0944 123 456" /></div>
      </div>
      <button class="btn block" data-notif style="margin-bottom:14px">🔔 Notifications on this phone</button>
      <div class="label" style="margin:20px 0 8px">Wholesale portal</div>
      <div class="ws-portal card">
        <div><small class="muted">Wholesalers log in here</small><div class="mono" style="overflow-wrap:anywhere">${esc(portalLink())}</div></div>
        <button class="btn sm" data-copy-portal>${icon.share}Copy</button>
      </div>
      <div class="field"><label>Welcome message on the portal</label><textarea class="input" data-k="ws_welcome" rows="2" maxlength="400" dir="auto">${esc(st.ws_welcome || '')}</textarea></div>
      <div class="row">
        <div class="field"><label>🎨 Print on their own piece — front (${esc(cur())})</label><input class="input num" data-k="ws_own_front" type="number" min="0" inputmode="numeric" value="${esc(st.ws_own_front || 0)}" /></div>
        <div class="field"><label>Front + back (${esc(cur())})</label><input class="input num" data-k="ws_own_front_back" type="number" min="0" inputmode="numeric" value="${esc(st.ws_own_front_back || 0)}" /></div>
      </div>
      <label class="switch" style="margin-bottom:14px"><span>Show wholesalers the exact stock count (off = just “in stock” / “made to order”)</span><input type="checkbox" data-ws-stock ${st.ws_show_stock === '0' ? '' : 'checked'} /></label>
      <button class="btn primary block" data-save>Save settings</button>
      <a class="btn block" href="/api/backup" download style="margin-top:10px">${icon.down}Download backup (all stock + sales)</a>`, { wide: true });

    $('[data-copy-portal]', sh).onclick = () => { copyText(portalLink()); toast('ok', 'Portal link copied 📋'); };
    $('[data-cat-copy]', sh).onclick = () => { copyText(shopLink()); toast('ok', 'Catalog link copied 📋', 'Paste it in your Instagram bio or a chat'); };
    $('[data-cat-share]', sh).onclick = () => shareShop();
    $$('[data-cat-p]', sh).forEach((b) => (b.onclick = () => openCatalogProduct(+b.dataset.catP)));
    api('/api/catalog').then((C) => {
      if (!sh.isConnected) return;
      const s7 = C.stats;
      $('[data-cat-stats]', sh).textContent = `Last 7 days: ${s7.views7} visit${s7.views7 === 1 ? '' : 's'} · ${s7.orders7} order${s7.orders7 === 1 ? '' : 's'} sent${s7.asks7 ? ` · ${s7.asks7} asked about a size` : ''}`;
      $$('[data-cat-count]', sh).forEach((el) => { const n = C.photos.filter((x) => x.product_id === +el.dataset.catCount).length; el.textContent = n ? `${n} photo${n === 1 ? '' : 's'}` : 'no photos yet'; });
    }).catch(() => {});
    $('[data-notif]', sh).onclick = (e) => (S.pushOn ? openPushSheet() : enablePush(e.currentTarget));
    $('[data-newp]', sh).onclick = () => { closeSheet(); openProductEditor(); };
    $$('[data-editp]', sh).forEach((b) => (b.onclick = () => { closeSheet(); S.pid = +b.dataset.editp; openProductEditor(+b.dataset.editp); }));
    $$('[data-restore]', sh).forEach((b) => (b.onclick = async () => {
      try { const r = await api(`/api/products/${b.dataset.restore}/archive`, { body: { archived: false } }); S.data = r.state; S.pid = +b.dataset.restore; closeSheet(); refreshView(); toast('ok', 'Product restored'); }
      catch (e) { toast('err', e.message); }
    }));
    let logo = st.logo;
    $('[data-logo]', sh).onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { logo = await shrinkImage(f, 360); $('[data-logo-prev]', sh).innerHTML = `<img src="${logo}" alt="">`; }
      catch (err) { toast('err', err.message); }
    };
    const rm = $('[data-logo-rm]', sh);
    if (rm) rm.onclick = () => { logo = ''; $('[data-logo-prev]', sh).innerHTML = '<img src="/brand/mark.png" alt="">'; rm.remove(); };
    $('[data-cat-orders]', sh).onclick = () => openShopOrders();
    $('[data-cat-back]', sh).onclick = () => openBackRequests();
    $('[data-wb-settings]', sh).onclick = () => openWinback();
    $('[data-save]', sh).onclick = async () => {
      const body = { logo, ws_show_stock: $('[data-ws-stock]', sh).checked ? '1' : '0',
        catalog_on: $('[data-cat-on]', sh).checked ? '1' : '0', catalog_few_left: $('[data-cat-few]', sh).checked ? '1' : '0' };
      $$('[data-k]', sh).forEach((i) => (body[i.dataset.k] = i.value));
      try { const r = await api('/api/settings', { method: 'PUT', body }); S.data = r.state; S.pdfCache.clear(); closeSheet(); refreshView(); toast('ok', 'Settings saved'); }
      catch (e) { toast('err', e.message); }
    };
  }

  // ---------- online catalog (/shop) ----------
  const shopLink = (pid) => `${location.origin}/shop${pid ? '?p=' + pid : ''}`;
  async function shareShop(pid) {
    const url = shopLink(pid), p = pid ? productById(pid) : null;
    if (navigator.share) { try { await navigator.share({ title: p ? `${p.name} · Yalla Wear` : 'Yalla Wear', url }); return; } catch { return; } }
    copyText(url); toast('ok', 'Link copied 📋', url);
  }
  // phone photos are big: make them at most 1400 px and a JPG before sending
  function photoData(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1400 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const g = c.getContext('2d');
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error(`Could not read ${file.name}`));
      img.src = URL.createObjectURL(file);
    });
  }
  async function openCatalogProduct(pid) {
    const sh = openSheet(`${sheetHead('Photos & catalog')}<div data-body>${'<div class="skel sm"></div>'.repeat(3)}</div>`, { wide: true });
    let C;
    try { C = await api('/api/catalog'); } catch (e) { $('[data-body]', sh).innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    let forColor = '';
    const paint = () => {
      const p = productById(pid);
      const colors = colorsOf(pid);
      const photos = C.photos.filter((x) => x.product_id === pid);
      const colorName = (id) => (colors.find((c) => c.id === id) || {}).name;
      $('[data-body]', sh).innerHTML = `
        <p class="muted" style="margin:-6px 0 12px;font-size:14px"><b style="color:var(--text)">${esc(p.name)}</b> on your online shop — <a href="${esc(shopLink(pid))}" target="_blank" rel="noopener" style="color:var(--mint)">open it</a></p>
        <label class="switch" style="margin-bottom:14px"><span>Show ${esc(p.name)} in the catalog</span><input type="checkbox" data-cat ${p.catalog === 0 ? '' : 'checked'} /></label>
        <div class="ed-head"><span class="label">Photos · ${photos.length}/16</span></div>
        <p class="muted" style="font-size:12px;margin:-2px 0 10px">The first photo is the one on the card. Tag a photo with a color and it shows when the client picks that color.</p>
        ${photos.length ? `<div class="cph-grid">${photos.map((x, i) => `<div class="cph">
          <a href="${esc(x.url)}" target="_blank" rel="noopener"><img src="${esc(x.url)}" alt="" loading="lazy"></a>
          ${i === 0 ? '<span class="cph-main">Card photo</span>' : `<button class="cph-star" data-main="${x.id}" title="Make it the card photo">★</button>`}
          <button class="cph-x" data-del="${x.id}" aria-label="Delete photo">×</button>
          <select class="cph-col" data-pc="${x.id}" aria-label="Color of this photo"><option value="">All colors</option>${colors.map((c) => `<option value="${c.id}" ${x.color_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}${x.color_id && !colorName(x.color_id) ? `<option value="${x.color_id}" selected>(removed color)</option>` : ''}</select>
        </div>`).join('')}</div>` : '<div class="empty" style="padding:18px"><b>No photos yet</b>Cards without a photo show the Yalla Wear mark on the color.</div>'}
        ${photos.length < 16 ? `<div class="label" style="margin:14px 0 8px">New photos are for</div>
        <div class="chips" data-for>${[['', 'All colors'], ...colors.map((c) => [String(c.id), c.name])].map(([v, l]) => `<button type="button" class="chip ${forColor === v ? 'on' : ''}" data-v="${v}">${v ? `<i class="sw" style="background:${esc((colors.find((c) => String(c.id) === v) || {}).hex)}"></i>` : ''}${esc(l)}</button>`).join('')}</div>
        <label class="btn block file-btn" style="margin-top:10px">${icon.plus}Add photos<input type="file" data-up accept="image/*" multiple hidden /></label>` : ''}
        <div class="label" style="margin:18px 0 8px">Description (optional)</div>
        <div class="field"><textarea class="input" data-desc rows="3" maxlength="500" placeholder="e.g. Heavy cotton, oversized fit. Pick a print and we make it for you.">${esc(p.description || '')}</textarea></div>
        <div class="field"><textarea class="input ar" dir="rtl" data-desc-ar rows="3" maxlength="500" placeholder="مثلاً قطن ثقيل، قصة واسعة">${esc(p.description_ar || '')}</textarea></div>
        <div class="row"><button class="btn" data-share-p>${icon.share}Share this product</button><button class="btn primary" data-save-desc>Save description</button></div>`;
      $('[data-cat]', sh).onchange = async (e) => {
        try { const r = await api(`/api/catalog/products/${pid}`, { method: 'PUT', body: { catalog: e.target.checked } }); S.data = r.state; toast('ok', e.target.checked ? 'Shown in the catalog' : 'Hidden from the catalog', p.name); }
        catch (err) { toast('err', err.message); e.target.checked = !e.target.checked; }
      };
      $$('[data-for] button', sh).forEach((b) => (b.onclick = () => { forColor = b.dataset.v; $$('[data-for] button', sh).forEach((x) => x.classList.toggle('on', x === b)); }));
      const up = $('[data-up]', sh);
      if (up) up.onchange = () => busy(up.closest('label'), async () => {
        const files = [...up.files].slice(0, 16 - photos.length);
        let n = 0;
        for (const f of files) {
          try {
            C = await api('/api/catalog/photos', { body: { product_id: pid, color_id: forColor ? +forColor : null, data: await photoData(f) } });
            n++;
          } catch (e) { toast('err', 'Could not add a photo', e.message); }
        }
        if (n) toast('ok', `${n} photo${n === 1 ? '' : 's'} added ✓`, forColor ? `For ${colors.find((c) => String(c.id) === forColor).name}` : 'For all colors');
        if (sh.isConnected) paint();
      });
      $$('[data-main]', sh).forEach((b) => (b.onclick = () => busy(b, async () => { try { C = await api(`/api/catalog/photos/${b.dataset.main}/main`, { body: {} }); paint(); } catch (e) { toast('err', e.message); } })));
      $$('[data-pc]', sh).forEach((sel) => (sel.onchange = async () => { try { C = await api(`/api/catalog/photos/${sel.dataset.pc}/color`, { body: { color_id: sel.value ? +sel.value : null } }); paint(); } catch (e) { toast('err', e.message); } }));
      $$('[data-del]', sh).forEach((b) => (b.onclick = async () => {
        const ok = await confirmSheet('Delete this photo?', 'It disappears from the catalog.', 'Delete', true);
        if (!ok) return;
        try { C = await api(`/api/catalog/photos/${b.dataset.del}/delete`, { body: {} }); if (sh.isConnected) paint(); toast('ok', 'Photo deleted'); } catch (e) { toast('err', e.message); }
      }));
      $('[data-share-p]', sh).onclick = () => shareShop(pid);
      $('[data-save-desc]', sh).onclick = (e) => busy(e.currentTarget, async () => {
        try {
          const r = await api(`/api/catalog/products/${pid}`, { method: 'PUT', body: { description: $('[data-desc]', sh).value, description_ar: $('[data-desc-ar]', sh).value } });
          S.data = r.state; toast('ok', 'Description saved ✓');
        } catch (err) { toast('err', err.message); }
      });
    };
    paint();
  }

  function shrinkImage(file, max) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/png'));
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error('Could not read that image'));
      img.src = URL.createObjectURL(file);
    });
  }

  // ---------- RECEIPT → PDF ----------
  // page 1 of the PDF: a welcome cover for the client
  function coverHTML(sale) {
    const st = S.data.settings;
    const logo = st.logo ? `<img class="custom" src="${esc(st.logo)}" alt="">` : '<img src="/brand/logo-lockup.png" alt="Yalla Wear">';
    const pcs = sale.items.reduce((t, i) => t + i.qty, 0);
    const firstOf = (n) => esc(String(n).trim().split(/\s+/)[0] || n);
    // a gift greets the person receiving it
    const first = firstOf(sale.gift && sale.gift_to ? sale.gift_to : sale.customer_name);
    const contacts = [st.shop_instagram, st.shop_phone].filter(Boolean).map(esc).join(' · ');
    const gift = sale.gift ? `<div class="rcv-gift"><div class="gl">🎁 A GIFT${sale.gift_to ? ` FROM <b dir="auto">${firstOf(sale.customer_name)}</b>` : ''}<span class="ar">هدية</span></div>
      ${sale.gift_message ? `<div class="gm" dir="auto">${esc(sale.gift_message)}</div>` : ''}</div>` : '';
    return `<div class="rcv">
      <div class="rcv-glow"></div>
      <img class="rcv-bg" src="/brand/mark.png" alt="">
      <div class="rcv-frame"></div>
      <div class="rcv-top">
        <span class="rcv-pill">ORDER ${invNo(sale.id)}</span>
        <span class="rcv-date">${dateOnly(sale.created_at)}</span>
      </div>
      <div class="rcv-mid">
        <div class="rcv-logo">${logo}</div>
        <div class="rcv-ar">أهلاً بك في عائلة يلا وير</div>
        <div class="rcv-en">WELCOME TO THE<br><em>YALLA WEAR</em> FAMILY</div>
        <div class="rcv-rule"></div>
        <div class="rcv-hello">Hello <b dir="auto">${first}</b>,</div>
        <div class="rcv-hello-ar">مرحبا <b dir="auto">${first}</b></div>
        ${gift || '<div class="rcv-ready"><i class="ck"></i><span>YOUR ORDER IS READY</span><span class="sep"></span><span class="ar">طلبك جاهز</span></div>'}
      </div>
      <div class="rcv-stats">
        <div class="rcv-box"><div class="k"><span>Order</span><span class="ar">الطلب</span></div><div class="v">${invNo(sale.id)}</div></div>
        <div class="rcv-box"><div class="k"><span>Pieces</span><span class="ar">القطع</span></div><div class="v">${pcs}</div></div>
      </div>
      <div class="rcv-foot">
        <div><img class="tagline" src="/brand/tagline.png" alt="Style That Moves You!">${contacts ? `<div class="ct">${contacts}</div>` : ''}</div>
        <div class="next"><div class="en">YOUR RECEIPT IS ON THE NEXT PAGE <span class="arw">›</span></div><div class="ar">إيصالك بالصفحة التالية</div></div>
      </div>
    </div>`;
  }

  function receiptHTML(sale) {
    const st = S.data.settings;
    const c = esc(cur());
    const logo = st.logo ? `<img class="custom" src="${esc(st.logo)}" alt="">` : '<img class="lockup" src="/brand/logo-lockup.png" alt="Yalla Wear">';
    const pcs = sale.items.reduce((t, i) => t + i.qty, 0);
    const noPrices = !!sale.gift_hide_prices;
    const partPaid = !sale.paid && sale.paid_amount > 0 && sale.balance > 0;
    const title = sale.title || (noPrices ? ['GIFT RECEIPT', 'إيصال هدية'] : ['RECEIPT', 'إيصال بيع']);
    return `<div class="rc ${noPrices ? 'no-prices' : ''}">
      <div class="rc-head">
        <div class="rc-logo">${logo}</div>
        <div class="rc-title"><div class="en">${title[0]}</div><div class="ar">${title[1]}</div></div>
      </div>
      <div class="rc-meta">
        <div class="rc-box"><div class="k"><span>Invoice</span><span class="ar">رقم الفاتورة</span></div><div class="v">${sale.invoice_no || invNo(sale.id)}</div></div>
        <div class="rc-box"><div class="k"><span>Date</span><span class="ar">التاريخ</span></div><div class="v">${dateOnly(sale.created_at)}</div></div>
        ${sale.gift && sale.gift_to
    ? `<div class="rc-box"><div class="k"><span>Gift for</span><span class="ar">هدية لـ</span></div><div class="v" dir="auto">${esc(sale.gift_to)}</div><div class="v2" dir="auto">from ${esc(sale.customer_name)}</div></div>`
    : `<div class="rc-box"><div class="k"><span>${sale.client_label || 'Client'}</span><span class="ar">${sale.client_label_ar || 'الزبون'}</span></div><div class="v" dir="auto">${esc(sale.customer_name)}</div>${contactOf(sale) ? `<div class="v2">${esc(contactOf(sale))}</div>` : ''}</div>`}
      </div>
      <table class="rc-table">
        <thead><tr>
          <th>Item<span class="ar">المنتج</span></th><th class="c">Qty<span class="ar">العدد</span></th>
          ${noPrices ? '' : '<th class="r">Price<span class="ar">السعر</span></th><th class="r">Total<span class="ar">المجموع</span></th>'}
        </tr></thead>
        <tbody>${sale.items.map((it) => `<tr>
          <td><div class="rc-item"><i class="sw" style="background:${esc(it.hex)}"></i><div>
            <div class="t">${esc(it.product)} · ${esc(it.color)} · ${esc(it.size)}</div>
            <div class="s"><span class="ar">${esc(it.product_ar || it.product)} ${esc(it.color_ar || it.color)} · ${esc(it.size)}</span>${it.print_type !== 'none' ? ` &nbsp;·&nbsp; <span class="pr">${PRINT[it.print_type].en} / <span class="ar">${PRINT[it.print_type].ar}</span></span>` : ''}</div>
          </div></div></td>
          <td class="c">${it.qty}</td>
          ${noPrices ? '' : it.free ? '<td class="r" colspan="2"><span class="rc-free">FREE · <span class="ar">هدية مجانية</span></span></td>' : `<td class="r">${fmt(it.unit_price + it.print_price)}</td>
          <td class="r"><b>${fmt(it.line_total)}</b></td>`}
        </tr>`).join('')}</tbody>
      </table>
      ${noPrices ? `<div class="rc-sum">
        <div class="rc-stamp gift">GIFT<span class="ar">هدية</span></div>
        <div class="rc-gift-sum">${pcs} piece${pcs === 1 ? '' : 's'} · <span class="ar">${pcs} قطع</span>${sale.gift_wrap ? '<br>Gift wrapped · <span class="ar">مغلفة كهدية</span>' : ''}</div>
      </div>` : `<div class="rc-sum">
        <div class="rc-stamp ${sale.paid ? '' : partPaid ? 'part' : 'unpaid'}">${sale.stamp ? sale.stamp[0] : sale.paid ? 'PAID' : partPaid ? 'PART PAID' : 'NOT PAID'}<span class="ar">${sale.stamp ? sale.stamp[1] : sale.paid ? 'مدفوع' : partPaid ? 'مدفوع جزئياً' : 'غير مدفوع'}</span></div>
        <div class="rc-totals">
          <div class="ln"><span>${pcs} piece${pcs === 1 ? '' : 's'} · <span class="ar">قطع</span></span><span>${fmt(sale.subtotal)} ${c}</span></div>
          ${sale.discount ? `<div class="ln"><span>Discount · <span class="ar">خصم</span></span><span>−${fmt(sale.discount)} ${c}</span></div>` : ''}
          ${sale.gift_wrap ? `<div class="ln"><span>Gift wrap · <span class="ar">تغليف هدية</span></span><span>+${fmt(sale.gift_wrap)} ${c}</span></div>` : ''}
          <div class="gr"><div class="lbl">TOTAL<span class="ar">المجموع النهائي</span></div><div class="val">${fmt(sale.total)}<small>${c}</small></div></div>
          ${partPaid ? `<div class="ln rc-paid"><span>Paid · <span class="ar">المدفوع</span></span><span>${fmt(sale.paid_amount)} ${c}</span></div>
          <div class="ln rc-left"><span>Left to pay · <span class="ar">المتبقي</span></span><span>${fmt(sale.balance)} ${c}</span></div>` : ''}
        </div>
      </div>`}
      ${sale.gift && sale.gift_message ? `<div class="rc-note rc-gift-msg" dir="auto">🎁 ${esc(sale.gift_message)}</div>` : ''}
      ${sale.note ? `<div class="rc-note">${esc(sale.note)}</div>` : ''}
      <div class="rc-foot">
        <div class="thanks">${esc(st.receipt_note)}<span class="ar">شكراً لاختيارك يلا وير 🖤</span></div>
        <div style="text-align:right"><img class="tagline" src="/brand/tagline.png" alt="Style That Moves You!">${[st.shop_phone, st.shop_instagram].filter(Boolean).map(esc).join(' · ')}</div>
      </div>
    </div>`;
  }

  // one receipt is drawn at a time (they share the hidden stage)
  let pdfQueue = Promise.resolve();
  function getPdf(sale) {
    const run = pdfQueue.then(() => makePdf(sale));
    pdfQueue = run.catch(() => {});
    return run;
  }
  // re-draws and re-uploads receipts in the background (after a client rename), so their links show the new name
  async function remakeReceipts(ids) {
    for (const id of ids.slice(0, 30)) {
      try {
        const { sale } = await api(`/api/sales/${id}`);
        if (sale.receipt_path && !sale.cancelled_at) await getPdf(sale);
      } catch { /* the receipt is made again next time it is opened */ }
    }
  }
  async function makePdf(sale) {
    // updated_at changes on every edit, so an edited sale always gets a fresh PDF, image and link preview
    const key = `${sale.id}:${sale.updated_at || ''}:${sale.paid}:${sale.paid_amount || 0}:${sale.cancelled_at || ''}`;
    if (S.pdfCache.has(key)) return S.pdfCache.get(key);
    const stage = $('#receipt-stage');
    stage.innerHTML = coverHTML(sale) + receiptHTML(sale);
    await Promise.all([
      document.fonts.load('800 28px Cairo', 'يلا وير'), document.fonts.load('400 13px Cairo', 'مدفوع'),
      document.fonts.load('700 13px Cairo', 'مدفوع'), document.fonts.load('400 40px Bebas', 'TOTAL'),
      document.fonts.load('700 15px Inter', 'A'), document.fonts.load('400 15px Inter', 'A'),
      document.fonts.load('600 15px Inter', 'A'),
    ]).catch(() => {});
    await document.fonts.ready;
    await Promise.all($$('img', stage).map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; }))));
    const shot = (el) => window.html2canvas(el, { scale: 2, backgroundColor: '#2E2D4C', useCORS: true, logging: false });
    const coverCanvas = await shot($('.rcv', stage));
    const canvas = await shot($('.rc', stage));
    const { jsPDF } = window.jspdf;
    const wPt = 420;
    const sizeOf = (cv) => [wPt, (cv.height / cv.width) * wPt];
    const orient = ([w, h]) => (h > w ? 'portrait' : 'landscape');
    const coverSize = sizeOf(coverCanvas), rcSize = sizeOf(canvas);
    // page 1: welcome cover · page 2: the receipt
    const doc = new jsPDF({ unit: 'pt', format: coverSize, orientation: orient(coverSize), compress: true });
    const coverImg = coverCanvas.toDataURL('image/jpeg', 0.92);
    doc.addImage(coverImg, 'JPEG', 0, 0, ...coverSize);
    doc.addPage(rcSize, orient(rcSize));
    const img = canvas.toDataURL('image/jpeg', 0.92);
    doc.addImage(img, 'JPEG', 0, 0, ...rcSize);
    doc.setProperties({ title: `Yalla Wear ${invNo(sale.id)}`, author: 'Yalla Wear' });
    const safeName = sale.customer_name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'client';
    const out = { blob: doc.output('blob'), cover: coverImg, preview: img, filename: `YallaWear-${invNo(sale.id)}-${safeName}.pdf`, link: null };
    stage.innerHTML = '';
    // the link preview in WhatsApp / Instagram shows the welcome cover
    const tw = 600, th = Math.round(coverCanvas.height * tw / coverCanvas.width);
    const tc = document.createElement('canvas'); tc.width = tw; tc.height = th;
    const tctx = tc.getContext('2d'); tctx.fillStyle = '#2E2D4C'; tctx.fillRect(0, 0, tw, th);
    tctx.drawImage(coverCanvas, 0, 0, tw, th);
    try {
      const pdfData = doc.output('datauristring').replace(/^data:application\/pdf;[^,]*base64,/, 'data:application/pdf;base64,');
      const r = await api(`/api/sales/${sale.id}/receipt`, { body: { pdf: pdfData, image: img, thumb: tc.toDataURL('image/jpeg', 0.8) } });
      out.link = location.origin + r.receipt_path;
      S.pdfCache.set(key, out);
    } catch (e) { console.warn('receipt upload failed', e); }
    return out;
  }

  // ---------- live sync between phones ----------
  let syncing = false;
  async function sync() {
    if (!S.me || !S.data || document.hidden || syncing || document.body.classList.contains('kb') || !navigator.onLine) return;
    syncing = true;
    try {
      const fresh = await api('/api/state');
      // a new task for me since last check: chime + note (the push notification covers a closed app)
      const mineBefore = myOpen(), mineNow = myOpen(fresh.stats.tasks_open);
      if (mineNow > mineBefore) { chime(); toast('ok', `📋 ${mineNow - mineBefore} new on your to-do list`, 'Tap the ✓ button at the top', 6000); }
      if (JSON.stringify(fresh.stats.tasks_open) !== JSON.stringify(S.data.stats.tasks_open)) S.todo = null;
      // a new order from the online catalog (the push notification covers a closed app)
      const soNew = (fresh.stats.shop_orders_new || 0) - (S.data.stats.shop_orders_new || 0);
      if (soNew > 0) {
        chime();
        toast('ok', `🛍️ ${soNew === 1 ? 'New catalog order' : soNew + ' new catalog orders'}`, 'Tap to see it and make the sale', 8000, { label: 'Open', run: () => openShopOrders() });
      }
      if (fresh.stats.shop_orders_new !== S.data.stats.shop_orders_new && S.onOrdersChange) S.onOrdersChange();
      // a size clients asked for is back (after a restock on the other phone, a cancelled sale…)
      if ((fresh.stats.back_ready || 0) > (S.data.stats.back_ready || 0)) {
        toast('ok', '🔔 A size clients asked for is back', 'Tap to tell them on WhatsApp', 8000, { label: 'Open', run: () => openBackRequests() });
      }
      if (JSON.stringify(fresh.stats.back_waiting) !== JSON.stringify(S.data.stats.back_waiting) && S.onBackChange) S.onBackChange();
      const changed = fresh.stock.filter((r) => {
        const old = S.data.stock.find((o) => o.color_id === r.color_id && o.size_id === r.size_id);
        return !old || old.qty !== r.qty;
      }).map((r) => `${r.color_id}:${r.size_id}`);
      const metaChanged = JSON.stringify([fresh.settings, fresh.products, fresh.colors, fresh.sizes, fresh.stats]) !== JSON.stringify([S.data.settings, S.data.products, S.data.colors, S.data.sizes, S.data.stats]);
      S.data = fresh;
      if (changed.length || metaChanged) {
        const y = window.scrollY;
        refreshView(changed);
        window.scrollTo(0, y);
        if (changed.length) { toast('ok', 'Stock updated', 'Synced with the other phone', 2500); announceStock(changed, true); }
      }
    } catch { /* next tick will retry */ } finally { syncing = false; }
  }
  setInterval(sync, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

  // hide the floating tab bar while the phone keyboard is open
  const isField = (el) => el && el.matches && el.matches('input:not([type=checkbox]):not([type=file]):not([type=color]), textarea, select');
  document.addEventListener('focusin', (e) => { if (isField(e.target)) document.body.classList.add('kb'); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove('kb'); }, 60));

  function netBar() {
    let b = $('.offline-bar');
    if (navigator.onLine) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.className = 'offline-bar'; b.textContent = 'No internet — sales can’t be saved until you’re back online'; document.body.appendChild(b); }
  }
  window.addEventListener('online', () => { netBar(); sync(); });
  window.addEventListener('offline', netBar);
  netBar();

  // ---------- boot ----------
  async function boot() {
    try {
      const me = await api('/api/me');
      S.me = me.username;
      S.users = me.users;
      S.defaultPasswords = me.default_passwords;
      S.users = me.users || [];
      S.data = await api('/api/state');
      // opened from a notification or a shared list link: /?view=todo
      const v = new URLSearchParams(location.search).get('view');
      if (['todo', 'wholesale', 'sales', 'clients'].includes(v)) { S.view = v; history.replaceState(null, '', '/'); }
      if (['owed', 'restock', 'orders', 'back', 'winback'].includes(v)) {
        history.replaceState(null, '', '/');
        setTimeout(() => ({ owed: openOwed, orders: openShopOrders, back: openBackRequests, restock: openRestockPlan, winback: () => openWinback() })[v](), 400);
      }
      S.enter = true;
      renderShell();
      const a = alerts();
      if (a.low.length || a.out.length || a.high.length) {
        const parts = [];
        if (a.low.length) parts.push(`${a.low.length} running out`);
        if (a.out.length) parts.push(`${a.out.length} sold out`);
        if (a.high.length) parts.push(`${a.high.length} too many`);
        toast(a.low.length ? 'low' : 'high', 'Stock check', parts.join(' · '));
      }
    } catch { renderLogin(); }
  }
  window.__yalla = { S, getPdf, sync };
  boot();
})();
