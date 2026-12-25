/* Yalla Wear public catalog (/shop): products, prices and what is in stock right now.
   Pick color, size and print, put pieces in a bag, and send the order on WhatsApp or Instagram.
   The bag is kept on this phone. Nothing is ordered until the shop replies in the chat. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString('en-US');
  const store = {
    get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const waDigits = (phone) => {
    let d = String(phone || '').replace(/\D/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '963' + d.slice(1);
    else if (d.length === 9 && d.startsWith('9')) d = '963' + d;
    return d;
  };
  const WA_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.6 0-3.1-.4-4.4-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.7.3-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>';
  const IG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>';

  const T = {
    en: {
      title: 'Shop <em>Yalla Wear</em>', sub: 'Tap a piece to see colors and sizes. Order on WhatsApp — we reply fast.',
      all: 'All', inStock: 'In stock', soldOut: 'Sold out', color: 'Color', size: 'Size', print: 'Print',
      noPrint: 'No print', front: 'Front print', frontBack: 'Front + back', pickSize: 'Pick your size', qty: 'How many',
      add: 'Add to bag', added: 'Added to bag ✓', each: 'each', left: (n) => `Only ${n} left`, leftShort: (n) => `${n} left`,
      outSize: 'This size is sold out right now.', ask: 'Ask if it’s coming back', bag: 'Your bag', bagEmpty: 'Your bag is empty.',
      pieces: (n) => `${n} piece${n === 1 ? '' : 's'}`, total: 'Total', name: 'Your name', note: 'Note (optional)', notePh: 'Delivery area, a question, a custom design…',
      orderWa: 'Order on WhatsApp', orderIg: 'Order on Instagram', copied: 'Message copied — paste it in our Instagram chat',
      view: 'View bag', remove: 'Remove', nowOut: 'Sold out now', fewer: (n) => `Only ${n} left now`, keep: 'Keep shopping',
      sent: 'Sent your order? We’ll reply in the chat to confirm it.', clear: 'Clear the bag', noProducts: 'New pieces are coming soon.',
      noContact: 'The shop has no WhatsApp or Instagram set yet.', share: 'Share', linkCopied: 'Link copied',
    },
    ar: {
      title: 'تسوّق <em>يلا وير</em>', sub: 'اضغط على القطعة لتشوف الألوان والمقاسات. اطلب عالواتساب — منرد بسرعة.',
      all: 'الكل', inStock: 'متوفر', soldOut: 'نفذت الكمية', color: 'اللون', size: 'المقاس', print: 'الطباعة',
      noPrint: 'بدون طباعة', front: 'طباعة أمامية', frontBack: 'أمامية وخلفية', pickSize: 'اختار مقاسك', qty: 'العدد',
      add: 'أضف للسلة', added: 'انضافت للسلة ✓', each: 'للقطعة', left: (n) => `باقي ${n} بس`, leftShort: (n) => `باقي ${n}`,
      outSize: 'هالمقاس خلصان حالياً.', ask: 'اسأل إذا رح يرجع', bag: 'سلتك', bagEmpty: 'السلة فاضية.',
      pieces: (n) => `${n} قطعة`, total: 'المجموع', name: 'اسمك', note: 'ملاحظة (اختياري)', notePh: 'منطقة التوصيل، سؤال، تصميم خاص…',
      orderWa: 'اطلب عالواتساب', orderIg: 'اطلب عالإنستغرام', copied: 'انسخت الرسالة — الصقها بمحادثتنا عالإنستغرام',
      view: 'شوف السلة', remove: 'شيل', nowOut: 'خلصت هلق', fewer: (n) => `باقي ${n} بس هلق`, keep: 'كمّل تسوّق',
      sent: 'بعتت طلبك؟ منرد عليك بالمحادثة لنأكده.', clear: 'فضّي السلة', noProducts: 'قطع جديدة جاية قريباً.',
      noContact: 'المتجر ما حط واتساب أو إنستغرام لسا.', share: 'شارك', linkCopied: 'انسخ الرابط',
    },
  };
  let lang = store.get('yw_lang', (navigator.language || '').toLowerCase().startsWith('ar') ? 'ar' : 'en');
  const t = (k, ...a) => { const v = T[lang][k]; return typeof v === 'function' ? v(...a) : v; };

  let D = null;
  let filter = 'all';
  let bag = store.get('yw_bag', []); // [{ pid, cid, sid, print, qty }]
  const saveBag = () => store.set('yw_bag', bag);
  const cur = () => (D ? D.shop.currency : 'SYP');
  const money = (n) => `${fmt(n)} ${cur()}`;
  const prodOf = (pid) => D.products.find((p) => p.id === pid);
  const nameOf = (x) => (lang === 'ar' && x.name_ar ? x.name_ar : x.name);
  const descOf = (p) => (lang === 'ar' && p.description_ar ? p.description_ar : p.description);
  const PRINTS = (p) => (p.printable ? [['none', t('noPrint'), 0], ['front', t('front'), p.print_front], ['front_back', t('frontBack'), p.print_front_back]] : [['none', t('noPrint'), 0]]);
  const printPrice = (p, print) => (print === 'front' ? p.print_front : print === 'front_back' ? p.print_front_back : 0);
  const unitOf = (p, print) => p.price + (p.printable ? printPrice(p, print) : 0);
  // -1 = in stock, 0 = sold out, n = only n left
  const stockOf = (p, cid, sid) => { const v = p.stock[cid] && p.stock[cid][sid]; return v == null ? 0 : v; };
  const maxOf = (p, cid, sid) => { const v = stockOf(p, cid, sid); return v === -1 ? 20 : v; };
  const colorOut = (p, cid) => p.sizes.every((s) => stockOf(p, cid, s.id) === 0);
  const mainPhoto = (p, cid) => {
    const list = p.photos;
    return (cid && list.find((x) => x.color_id === cid)) || list.find((x) => !x.color_id) || list[0] || null;
  };
  const blank = (hex) => `<div class="ph-blank" style="background:radial-gradient(circle at 50% 40%, ${esc(hex || '#42416A')}, #262540 78%)"><img src="/brand/mark.png" alt=""></div>`;
  const hit = (kind) => { try { navigator.sendBeacon ? navigator.sendBeacon('/api/shop/hit', new Blob([JSON.stringify({ kind })], { type: 'application/json' })) : fetch('/api/shop/hit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) }); } catch { /* not important */ } };
  let toastT;
  const toast = (msg) => { const el = $('#toast'); el.innerHTML = `<div>${esc(msg)}</div>`; clearTimeout(toastT); toastT = setTimeout(() => (el.innerHTML = ''), 2600); };

  function setLang(l) {
    lang = l; store.set('yw_lang', l);
    document.documentElement.lang = l;
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  }

  // ---------- page ----------
  function render() {
    const bagN = bag.reduce((a, b) => a + b.qty, 0);
    const shown = D.products.filter((p) => filter === 'all' || String(p.id) === filter);
    $('#shop').innerHTML = `
      <header class="top">
        <img class="logo" src="${esc(D.shop.logo || '/brand/logo-lockup.png')}" alt="Yalla Wear">
        <div class="acts">
          <button class="lang" data-lang>${lang === 'ar' ? 'English' : 'عربي'}</button>
          <button class="bag-ic" data-bag aria-label="${esc(t('bag'))}">🛍️${bagN ? `<b>${bagN}</b>` : ''}</button>
        </div>
      </header>
      <main class="wrap">
        <section class="hero">
          <h1>${t('title')}</h1>
          <p>${esc(t('sub'))}</p>
          ${(lang === 'ar' ? D.shop.note_ar || D.shop.note : D.shop.note || D.shop.note_ar) ? `<div class="note" dir="auto">✨ ${esc(lang === 'ar' ? D.shop.note_ar || D.shop.note : D.shop.note || D.shop.note_ar)}</div>` : ''}
        </section>
        ${D.products.length > 1 ? `<nav class="filters">${[['all', t('all')], ...D.products.map((p) => [String(p.id), nameOf(p)])]
          .map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-filter="${esc(k)}">${esc(l)}</button>`).join('')}</nav>` : ''}
        ${shown.length ? `<section class="grid">${shown.map((p, i) => {
          const ph = mainPhoto(p);
          return `<button class="card ${p.sold_out ? 'is-out' : ''}" data-open="${p.id}" style="animation-delay:${Math.min(i, 8) * 50}ms">
            <div class="ph">${ph ? `<img src="${esc(ph.url)}" alt="${esc(nameOf(p))}" loading="lazy">` : blank(p.colors[0] && p.colors[0].hex)}
              ${p.sold_out ? `<span class="badge out">${esc(t('soldOut'))}</span>` : ''}</div>
            <div class="info">
              <span class="nm" dir="auto">${esc(nameOf(p))}</span>
              <span class="pr">${money(p.price)}</span>
              <span class="dots">${p.colors.slice(0, 8).map((c) => `<i class="${colorOut(p, c.id) ? 'out' : ''}" style="background:${esc(c.hex)}" title="${esc(nameOf(c))}"></i>`).join('')}</span>
            </div>
          </button>`;
        }).join('')}</section>` : `<div class="empty"><b>🖤</b>${esc(t('noProducts'))}</div>`}
        <footer class="foot"><img src="/brand/tagline.png" alt="Style That Moves You!">
          ${[D.shop.instagram && `<a href="https://instagram.com/${esc(D.shop.instagram)}" target="_blank" rel="noopener" dir="ltr">@${esc(D.shop.instagram)}</a>`,
            D.shop.phone && `<a href="https://wa.me/${waDigits(D.shop.phone)}" target="_blank" rel="noopener" dir="ltr">WhatsApp ${esc(D.shop.phone)}</a>`].filter(Boolean).join(' · ')}</footer>
      </main>
      ${bagN ? `<button class="bagbar" data-bag><span class="t">🛍️ ${esc(t('pieces', bagN))}<small>${money(bagTotal())}</small></span><span class="go">${esc(t('view'))} ›</span></button>` : ''}`;
    $('[data-lang]').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); render(); };
    $$('[data-bag]').forEach((b) => (b.onclick = openBag));
    $$('[data-filter]').forEach((b) => (b.onclick = () => { filter = b.dataset.filter; render(); }));
    $$('[data-open]').forEach((b) => (b.onclick = () => openProduct(+b.dataset.open)));
  }

  // ---------- sheets ----------
  function openSheet(html, onClose) {
    closeSheet(true);
    const ov = document.createElement('div');
    ov.className = 'ov';
    ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="x" data-x aria-label="Close">×</button>${html}</div>`;
    ov.onclick = (e) => { if (e.target === ov) closeSheet(); };
    ov._onClose = onClose;
    $('#sheet').appendChild(ov);
    $('[data-x]', ov).onclick = () => closeSheet();
    document.body.style.overflow = 'hidden';
    return $('.sheet', ov);
  }
  function closeSheet(now) {
    const ov = $('#sheet .ov');
    if (!ov) return;
    ov._onClose && ov._onClose();
    document.body.style.overflow = '';
    if (now) return ov.remove();
    ov.classList.add('closing');
    setTimeout(() => ov.remove(), 170);
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  function openProduct(pid, opts = {}) {
    const p = prodOf(pid);
    if (!p) return;
    history.replaceState(null, '', `/shop?p=${p.id}`);
    // start on a color that has stock
    const S = { cid: opts.cid || (p.colors.find((c) => !colorOut(p, c.id)) || p.colors[0]).id, sid: null, print: 'none', qty: 1 };
    const sh = openSheet('<div data-body></div>', () => history.replaceState(null, '', '/shop'));
    const paint = () => {
      const color = p.colors.find((c) => c.id === S.cid);
      const photos = [...p.photos.filter((x) => x.color_id === S.cid), ...p.photos.filter((x) => !x.color_id)];
      const gallery = photos.length ? photos : p.photos.length ? [mainPhoto(p, S.cid)] : [];
      const st = S.sid ? stockOf(p, S.cid, S.sid) : null;
      const max = S.sid ? maxOf(p, S.cid, S.sid) : 1;
      if (S.qty > max && max > 0) S.qty = max;
      const unit = unitOf(p, S.print);
      $('[data-body]', sh).innerHTML = `
        <div class="gal"><div class="gal-track">${gallery.length ? gallery.map((x) => `<img src="${esc(x.url)}" alt="${esc(nameOf(p))}">`).join('') : blank(color.hex)}</div>
          ${gallery.length > 1 ? `<div class="gal-dots">${gallery.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}</div>
        <div class="sh-body">
          <h2 class="sh-title" dir="auto">${esc(nameOf(p))}</h2>
          <div class="sh-price">${money(unit)}${S.print !== 'none' ? ` <small style="color:var(--muted);font-weight:600">· ${esc(t(S.print === 'front' ? 'front' : 'frontBack'))}</small>` : ''}</div>
          ${descOf(p) ? `<p class="sh-desc" dir="auto">${esc(descOf(p))}</p>` : ''}
          <div class="lbl">${esc(t('color'))} <span dir="auto">${esc(nameOf(color))}</span></div>
          <div class="opts">${p.colors.map((c) => `<button class="opt col ${c.id === S.cid ? 'on' : ''} ${colorOut(p, c.id) ? 'out' : ''}" data-c="${c.id}" aria-label="${esc(nameOf(c))}"><i class="sw" style="background:${esc(c.hex)}"></i><span dir="auto">${esc(nameOf(c))}</span></button>`).join('')}</div>
          <div class="lbl">${esc(t('size'))}</div>
          <div class="opts">${p.sizes.map((z) => { const v = stockOf(p, S.cid, z.id); return `<button class="opt ${z.id === S.sid ? 'on' : ''} ${v === 0 ? 'out' : ''}" data-s="${z.id}">${esc(z.name)}${v > 0 ? `<span class="few">${esc(t('leftShort', v))}</span>` : ''}</button>`; }).join('')}</div>
          ${S.sid && st === 0 ? `<div class="hint warn">${esc(t('outSize'))}</div>` : S.sid && st > 0 ? `<div class="hint warn">${esc(t('left', st))}</div>` : !S.sid ? `<div class="hint">${esc(t('pickSize'))}</div>` : ''}
          ${p.printable ? `<div class="lbl">${esc(t('print'))}</div>
          <div class="opts">${PRINTS(p).map(([k, l, add]) => `<button class="opt ${S.print === k ? 'on' : ''}" data-p="${k}">${esc(l)}${add ? ` <small>+${fmt(add)}</small>` : ''}</button>`).join('')}</div>` : ''}
          <div class="qty-row">
            <div class="stepper"><button data-q="-1" ${S.qty <= 1 ? 'disabled' : ''} aria-label="−">−</button><b>${S.qty}</b><button data-q="1" ${S.sid && S.qty >= max ? 'disabled' : ''} aria-label="+">+</button></div>
            <div class="line-total"><small>${S.qty} × ${fmt(unit)}</small><b>${money(unit * S.qty)}</b></div>
          </div>
        </div>
        <div class="cta">
          ${S.sid && st === 0
    ? `<button class="btn wa" data-ask>${WA_ICON}${esc(t('ask'))}</button>`
    : `<button class="btn main" data-add ${S.sid ? '' : 'disabled'}>${esc(S.sid ? t('add') : t('pickSize'))}</button>`}
        </div>`;
      const track = $('.gal-track', sh);
      if (track && gallery.length > 1) track.onscroll = () => { const i = Math.round(Math.abs(track.scrollLeft) / track.clientWidth); $$('.gal-dots i', sh).forEach((d, j) => d.classList.toggle('on', i === j)); };
      $$('[data-c]', sh).forEach((b) => (b.onclick = () => { S.cid = +b.dataset.c; if (S.sid && stockOf(p, S.cid, S.sid) === 0) S.sid = null; paint(); }));
      $$('[data-s]', sh).forEach((b) => (b.onclick = () => { S.sid = +b.dataset.s; paint(); }));
      $$('[data-p]', sh).forEach((b) => (b.onclick = () => { S.print = b.dataset.p; paint(); }));
      $$('[data-q]', sh).forEach((b) => (b.onclick = () => { S.qty = Math.max(1, S.qty + Number(b.dataset.q)); paint(); }));
      const add = $('[data-add]', sh);
      if (add) add.onclick = () => {
        if (!S.sid) return;
        const same = bag.find((x) => x.pid === p.id && x.cid === S.cid && x.sid === S.sid && x.print === S.print);
        if (same) same.qty = Math.min(maxOf(p, S.cid, S.sid), same.qty + S.qty);
        else bag.push({ pid: p.id, cid: S.cid, sid: S.sid, print: S.print, qty: S.qty });
        saveBag(); closeSheet(); render(); toast(t('added'));
      };
      const ask = $('[data-ask]', sh);
      if (ask) ask.onclick = () => {
        const z = p.sizes.find((x) => x.id === S.sid);
        const msg = `مرحبا يلا وير 👋 Hi Yalla Wear!\n${p.name} · ${color.name} · ${z.name}\nرح يرجع هالمقاس؟ · Is this size coming back?`;
        hit('ask');
        contact(msg);
      };
    };
    paint();
  }

  // ---------- bag ----------
  // what is in the bag, checked against the stock right now
  function bagLines() {
    return bag.map((b) => {
      const p = prodOf(b.pid);
      const c = p && p.colors.find((x) => x.id === b.cid);
      const z = p && p.sizes.find((x) => x.id === b.sid);
      if (!p || !c || !z) return null;
      const max = maxOf(p, b.cid, b.sid);
      return { b, p, c, z, max, unit: unitOf(p, b.print) };
    }).filter(Boolean);
  }
  const bagTotal = () => bagLines().filter((l) => l.max > 0).reduce((t2, l) => t2 + l.unit * Math.min(l.b.qty, l.max), 0);
  const printName = (print) => (print === 'front' ? 'Front print · طباعة أمامية' : print === 'front_back' ? 'Front + back · أمامية وخلفية' : '');
  function orderMessage(lines, name, note) {
    const ok = lines.filter((l) => l.max > 0);
    return [
      'مرحبا يلا وير 👋 Hi Yalla Wear!',
      'بدي اطلب · I’d like to order:',
      ...ok.map((l) => { const q = Math.min(l.b.qty, l.max); return `• ${q}× ${l.p.name}${l.p.name_ar ? ` (${l.p.name_ar})` : ''} · ${l.c.name} · ${l.z.name}${l.b.print !== 'none' ? ` · ${printName(l.b.print)}` : ''} — ${money(l.unit * q)}`; }),
      `المجموع · Total: ${money(ok.reduce((a, l) => a + l.unit * Math.min(l.b.qty, l.max), 0))}`,
      ...(name ? [`الاسم · Name: ${name}`] : []),
      ...(note ? [`ملاحظة · Note: ${note}`] : []),
    ].join('\n');
  }
  function contact(msg, prefer) {
    const wa = waDigits(D.shop.phone);
    if (prefer !== 'ig' && wa) return window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank');
    if (D.shop.instagram) {
      copy(msg); toast(t('copied'));
      return setTimeout(() => window.open(`https://ig.me/m/${encodeURIComponent(D.shop.instagram)}`, '_blank'), 500);
    }
    toast(t('noContact'));
  }
  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).catch(() => {}); return; }
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* ignore */ } ta.remove();
  }
  function openBag() {
    const form = store.get('yw_form', { name: '', note: '' });
    let sent = false;
    const sh = openSheet('<div data-body></div>');
    const paint = () => {
      const lines = bagLines();
      const ok = lines.filter((l) => l.max > 0);
      $('[data-body]', sh).innerHTML = `<div class="sh-body" style="padding-top:22px">
        <h2 class="sh-title">${esc(t('bag'))}</h2>
        ${!lines.length ? `<p class="sh-desc">${esc(t('bagEmpty'))}</p><div style="margin-top:18px"><button class="btn ghost" data-keep>${esc(t('keep'))}</button></div>` : `
        ${lines.map((l, i) => { const ph = mainPhoto(l.p, l.c.id); return `<div class="bag-line">
          <div class="th">${ph ? `<img src="${esc(ph.url)}" alt="">` : blank(l.c.hex)}</div>
          <div class="bl-main"><b dir="auto">${esc(nameOf(l.p))}</b>
            <small dir="auto">${esc(nameOf(l.c))} · ${esc(l.z.name)}${l.b.print !== 'none' ? ' · ' + esc(t(l.b.print === 'front' ? 'front' : 'frontBack')) : ''}</small>
            ${l.max === 0 ? `<small class="warn">${esc(t('nowOut'))}</small>` : l.b.qty > l.max ? `<small class="warn">${esc(t('fewer', l.max))}</small>` : ''}
            <div class="bl-p">${l.max ? money(l.unit * Math.min(l.b.qty, l.max)) : ''}</div></div>
          <div class="stepper"><button data-dq="${i}" data-d="-1" aria-label="−">${l.b.qty <= 1 ? '×' : '−'}</button><b>${l.b.qty}</b><button data-dq="${i}" data-d="1" ${l.b.qty >= l.max ? 'disabled' : ''} aria-label="+">+</button></div>
        </div>`; }).join('')}
        <div class="bag-total"><span>${esc(t('total'))} · ${esc(t('pieces', ok.reduce((a, l) => a + Math.min(l.b.qty, l.max), 0)))}</span><b>${money(bagTotal())}</b></div>
        <div class="field"><label>${esc(t('name'))}</label><input class="input" data-name dir="auto" maxlength="60" value="${esc(form.name)}" autocomplete="name"></div>
        <div class="field"><label>${esc(t('note'))}</label><textarea class="input" data-note dir="auto" maxlength="300" placeholder="${esc(t('notePh'))}">${esc(form.note)}</textarea></div>
        ${sent ? `<div class="done">✅ ${esc(t('sent'))}</div>` : ''}`}
        </div>
        ${lines.length ? `<div class="cta">
          ${D.shop.phone ? `<button class="btn wa" data-order="wa" ${ok.length ? '' : 'disabled'}>${WA_ICON}${esc(t('orderWa'))}</button>` : ''}
          ${D.shop.instagram ? `<button class="btn ${D.shop.phone ? 'ghost' : 'ig'}" data-order="ig" ${ok.length ? '' : 'disabled'}>${IG_ICON}${esc(t('orderIg'))}</button>` : ''}
          ${sent ? `<button class="btn ghost" data-clear>${esc(t('clear'))}</button>` : ''}
        </div>` : ''}`;
      const keep = $('[data-keep]', sh); if (keep) keep.onclick = () => closeSheet();
      const nameIn = $('[data-name]', sh), noteIn = $('[data-note]', sh);
      if (nameIn) nameIn.oninput = () => { form.name = nameIn.value; store.set('yw_form', form); };
      if (noteIn) noteIn.oninput = () => { form.note = noteIn.value; store.set('yw_form', form); };
      $$('[data-dq]', sh).forEach((b) => (b.onclick = () => {
        const l = lines[+b.dataset.dq];
        l.b.qty += Number(b.dataset.d);
        if (l.b.qty <= 0) bag = bag.filter((x) => x !== l.b);
        saveBag(); paint(); render();
      }));
      $$('[data-order]', sh).forEach((b) => (b.onclick = () => {
        hit('order');
        contact(orderMessage(bagLines(), form.name.trim(), form.note.trim()), b.dataset.order);
        sent = true; paint();
      }));
      const clr = $('[data-clear]', sh);
      if (clr) clr.onclick = () => { bag = []; saveBag(); closeSheet(); render(); };
    };
    paint();
  }

  // ---------- start ----------
  async function start() {
    setLang(lang);
    try {
      const r = await fetch('/api/shop', { cache: 'no-store' });
      if (!r.ok) throw new Error('closed');
      D = await r.json();
    } catch {
      $('#shop').innerHTML = '<div class="empty" style="padding-top:30vh"><b>Yalla Wear</b>The shop is closed for now · المتجر مغلق حالياً</div>';
      return;
    }
    // drop bag lines whose product, color or size is gone
    bag = bag.filter((b) => { const p = prodOf(b.pid); return p && p.colors.some((c) => c.id === b.cid) && p.sizes.some((z) => z.id === b.sid); });
    saveBag();
    render();
    try { if (!sessionStorage.getItem('yw_seen')) { sessionStorage.setItem('yw_seen', '1'); hit('view'); } } catch { hit('view'); }
    if (window.SHOP_OPEN && prodOf(window.SHOP_OPEN)) openProduct(window.SHOP_OPEN);
  }
  start();
})();
