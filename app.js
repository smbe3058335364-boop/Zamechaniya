// 1.8 — NEW EKSPERTIZA 1.7 bilan bir brauzerda aralashmasligi uchun xotira kalitlari alohida («z18:» bilan)
const LS = (() => { const P = 'z18:'; let L = null; try { L = window.localStorage; } catch (e) {}
  return { getItem: k => { try { return L ? L.getItem(P + k) : null; } catch (e) { return null; } },
           setItem: (k, v) => { try { L && L.setItem(P + k, v); } catch (e) {} },
           removeItem: k => { try { L && L.removeItem(P + k); } catch (e) {} } }; })();
/* Zamechaniya dasturi — mijoz qismi (sayt va Windows dasturi uchun bitta kod) */
'use strict';
(function () {
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const DESKTOP = window.ZAM_DESKTOP || null;
const norm = s => String(s || '').toLowerCase().replace(/[\s\W_]+/g, '');

// ================= lokal baza (IndexedDB) =================
const IDB = {
  db: null,
  open() {
    return new Promise((ok, no) => {
      const r = indexedDB.open('ekspertiza18', 1);
      r.onupgradeneeded = () => { const d = r.result; for (const s of ['docs', 'outbox', 'images', 'imgout', 'kv']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
      r.onsuccess = () => { IDB.db = r.result; ok(); }; r.onerror = () => no(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((ok, no) => {
      const t = IDB.db.transaction(store, mode); const s = t.objectStore(store); let res;
      Promise.resolve(fn(s)).then(v => { res = v; });
      t.oncomplete = () => ok(res); t.onerror = () => no(t.error);
    });
  },
  get(store, k) { return new Promise((ok, no) => { const r = IDB.db.transaction(store).objectStore(store).get(k); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); },
  put(store, k, v) { return IDB.tx(store, 'readwrite', s => { s.put(v, k); }); },
  del(store, k) { return IDB.tx(store, 'readwrite', s => { s.delete(k); }); },
  all(store) { return new Promise((ok, no) => { const r = IDB.db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); },
  clear(store) { return IDB.tx(store, 'readwrite', s => { s.clear(); }); },
};

// ================= holat =================
// Har bir o'zgarishda versiya oshadi — ro'yxatlar shu versiya o'zgarmaguncha qayta hisoblanmaydi (tezlik uchun)
class DocMap extends Map { constructor() { super(); this.v = 0; } set(k, v) { this.v++; return super.set(k, v); } delete(k) { this.v++; return super.delete(k); } clear() { this.v++; return super.clear(); } }
const S = {
  view: 'login', projectId: null, roundView: null, section: null,
  token: null, user: null, users: [], docs: new DocMap(), outboxCount: 0, imgOutCount: 0,
  online: navigator.onLine, syncing: false, lastSync: 0, syncError: null, lastRev: 0,
  presence: [], search: '', filter: 'all', adminTab: 'experts', publicList: null,
  imgCache: new Map(),
};

let CFG = window.ZAM_CONFIG || {};
try { const o = JSON.parse(LS.getItem('zamConfig') || 'null'); if (o && o.supabaseUrl) CFG = o; } catch (e) {}
const cfgMissing = () => !CFG.supabaseUrl || /xxxx/i.test(CFG.supabaseUrl);
// URL'ni tozalash: faqat https://xxxx.supabase.co qoladi (/rest/v1, /dashboard va h.k. olib tashlanadi)
function cleanUrl(u) {
  u = String(u || '').trim();
  const m = /supabase\.com\/dashboard\/project\/([a-z0-9]+)/i.exec(u);
  if (m) return 'https://' + m[1] + '.supabase.co';
  if (!/^https?:\/\//i.test(u) && u) u = 'https://' + u;
  try { return new URL(u).origin; } catch (e) { return u.replace(/\/+$/, ''); }
}
if (CFG.supabaseUrl) CFG = { ...CFG, supabaseUrl: cleanUrl(CFG.supabaseUrl), supabaseKey: String(CFG.supabaseKey || '').trim() };
// Supabase bazasidagi funksiyani chaqirish
async function rpc(fn, params = {}, timeout = 30000, cfg) {
  const C = cfg || CFG;
  if (!cfg && cfgMissing()) { const e = new Error('Baza manzili sozlanmagan (config.js)'); e.status = 0; throw e; }
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(C.supabaseUrl + '/rest/v1/rpc/' + fn, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', apikey: C.supabaseKey, ...(String(C.supabaseKey).startsWith('eyJ') ? { Authorization: 'Bearer ' + C.supabaseKey } : {}) },
      body: JSON.stringify(params),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = (j && (j.message || j.error)) || ('Xato ' + r.status);
      if (msg === 'UNAUTHORIZED' && S.token && !cfg) handleUnauthorized();
      const e = new Error(msg === 'UNAUTHORIZED' ? 'Kirish talab qilinadi' : msg); e.status = r.status; throw e;
    }
    return j;
  } finally { clearTimeout(tm); }
}
const trpc = (fn, params = {}, timeout) => rpc(fn, { p_token: S.token, ...params }, timeout);

// ================= hujjatlar =================
let _kc = { v: -1, m: {} };
const docs = kind => {
  if (_kc.v !== S.docs.v) { const m = {}; for (const d of S.docs.values()) if (!d.deleted) (m[d.kind] = m[d.kind] || []).push(d); _kc = { v: S.docs.v, m }; }
  const l = (_kc.m[kind] || []).slice();
  // 1.8: loyihachi arizasi qabul qilinguncha xodimlar ro'yxatlarida ko'rinmaydi (Rahbar — «Yangi arizalar» da)
  return kind === 'project' && S.user && S.user.role !== 'buyurtmachi' ? l.filter(p => !(p.data.customerId && !p.data.qabul)) : l;
};
const allProjects = () => { docs('section'); return (_kc.m.project || []).slice(); };
const getDoc = id => { const d = S.docs.get(id); return d && !d.deleted ? d : null; };
let _sc = { v: -1, l: [] };
const sections = () => { if (_sc.v !== S.docs.v) _sc = { v: S.docs.v, l: docs('section').sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0)) }; return _sc.l.slice(); };
const settings = () => (getDoc('settings') || { data: {} }).data;
let _ic = { v: -1, m: {} };
const itemsOf = (pid, n) => {
  if (_ic.v !== S.docs.v) {
    const ord = Object.fromEntries(sections().map((s, i) => [s.id, i])); const m = {};
    for (const d of docs('item')) { const k = d.data.projectId + ':' + d.data.round; (m[k] = m[k] || []).push(d); }
    for (const k in m) m[k].sort((a, b) => (ord[a.data.sectionId] ?? 999) - (ord[b.data.sectionId] ?? 999) || (a.data.order || 0) - (b.data.order || 0));
    _ic = { v: S.docs.v, m };
  }
  return (_ic.m[pid + ':' + n] || []).slice();
};
const roundDoc = (pid, n) => getDoc(`${pid}:r${n}`);
const userById = id => S.users.find(u => u.id === id);

// navbatdagi o'zgarishlar egasi bilan saqlanadi: bitta kompyuterda boshqa odam kirsa, birovning o'zgarishi uning nomidan yuborilmaydi
const myOut = async () => (await IDB.all('outbox')).filter(d => !d.by || (S.user && d.by === S.user.id));
async function saveDoc(kind, id, data, deleted = false) {
  const d = { id, kind, data, updatedAt: Date.now(), deleted };
  S.docs.set(id, d);
  await IDB.put('docs', id, d);
  await IDB.put('outbox', id, { ...d, by: S.user && S.user.id });
  S.outboxCount = (await myOut()).length;
  updateCloud();
  scheduleSync(400);
  return d;
}
async function touchProject(pid) {
  const p = getDoc(pid); if (!p) return;
  await saveDoc('project', pid, { ...p.data, updatedBy: S.user.id, updatedByName: S.user.shortName });
}

// ================= rasm =================
async function compressImage(file, maxSide = 1400, keepPng = false) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    const w = Math.round(img.width * k), h = Math.round(img.height * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (!keepPng) { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
    g.drawImage(img, 0, 0, w, h);
    const mime = keepPng ? 'image/png' : 'image/jpeg';
    const dataUrl = c.toDataURL(mime, 0.86);
    return { mime, w, h, dataUrl, data: dataUrl.split(',')[1] };
  } finally { URL.revokeObjectURL(url); }
}
async function storeImage(file) {
  const im = await compressImage(file);
  const rec = { id: nid('img'), mime: im.mime, w: im.w, h: im.h, data: im.data };
  await IDB.put('images', rec.id, rec); await IDB.put('imgout', rec.id, rec);
  S.imgCache.set(rec.id, rec);
  scheduleSync(400);
  return rec;
}
async function getImage(id) {
  if (S.imgCache.has(id)) return S.imgCache.get(id);
  let rec = await IDB.get('images', id);
  if (!rec && S.token) {
    try { rec = await trpc('zam_image_get', { p_id: id }); } catch (e) { rec = null; }
    if (rec && rec.archived) rec = await restoreArchived(id);   // eski fayl — zaxira kompyuterdan olinadi
    if (rec && rec.data) await IDB.put('images', id, rec); else rec = null;
  }
  if (rec) S.imgCache.set(id, rec);
  return rec;
}
// Arxivdagi (bulutdan bo'shatilgan) fayl: so'rov yuborildi, zaxira kompyuter uni bir necha soniyada qaytaradi
const _restoring = new Map(); let _archN = 0, _archFail = 0;
function archStatus(d) {
  _archN += d; let el = $('#archst');
  if (_archN > 0) { if (!el) { el = document.createElement('div'); el.id = 'archst'; el.className = 'archst'; document.body.appendChild(el); } el.innerHTML = `<span class="as-i">📦</span> Eski fayl${_archN > 1 ? 'lar (' + _archN + ' ta)' : ''} zaxira kompyuterdan olinmoqda…`; }
  else if (el) el.remove();
}
function restoreArchived(id) {
  if (_restoring.has(id)) return _restoring.get(id);
  const pr = (async () => {
    archStatus(1);
    try {
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, i < 5 ? 2000 : 3000));
        let r = null; try { r = await trpc('zam_image_get', { p_id: id }); } catch (e) {}
        if (r && !r.archived && r.data) return r;
      }
      if (Date.now() - _archFail > 20000) { _archFail = Date.now(); toast('⚠️ Eski fayl arxivda, zaxira kompyuter hozir javob bermayapti (o‘chiq bo‘lishi mumkin). Birozdan keyin qayta oching.', 8000); }
      return null;
    } finally { archStatus(-1); _restoring.delete(id); }
  })();
  _restoring.set(id, pr); return pr;
}
// Rasm bir marta Blob'ga aylantiriladi va qayta ishlatiladi (har chizishda katta base64 matnni qayta o'qimaslik uchun)
const _imgUrls = new Map();
const imgSrc = rec => { const k = rec.id || rec.data.length + ':' + rec.data.slice(0, 64); let u = _imgUrls.get(k);
  if (!u) { try { u = URL.createObjectURL(new Blob([b64ToBytes(rec.data)], { type: rec.mime })); } catch (e) { u = `data:${rec.mime};base64,${rec.data}`; } _imgUrls.set(k, u); } return u; };
function hydrateImages(root = document) {
  root.querySelectorAll('img[data-img]').forEach(async el => {
    if (el.dataset.done) return; el.dataset.done = 1;
    const rec = await getImage(el.dataset.img);
    el.decoding = 'async'; if (rec) el.src = imgSrc(rec); else el.alt = 'rasm (internet kerak)';
  });
}
function fileFromPaste(e) {
  for (const it of (e.clipboardData || {}).items || []) if (it.type && it.type.startsWith('image/')) return it.getAsFile();
  return null;
}

// ================= sinxronlash =================
let syncTimer = null;
function scheduleSync(ms = 3000) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }
// Bir vaqtda faqat bitta sinxronlash; davom etayotgan bo'lsa, tugashini kutadi va yana bir marta yuboradi
let syncRun = null, syncAgain = false;
function sync() {
  if (!S.token) return Promise.resolve();
  if (syncRun) { syncAgain = true; return syncRun; }
  syncRun = doSync().finally(() => { syncRun = null; if (syncAgain) { syncAgain = false; return sync(); } });
  return syncRun;
}
// "Ishni saqlash" va chiqishda: hamma narsa yuborilguncha (yoki internet yo'qligi aniq bo'lguncha) kutish
async function syncAll() {
  for (let i = 0; i < 4; i++) { await sync(); if (!S.online || !(S.outboxCount + S.imgOutCount)) break; }
}
async function doSync() {
  S.syncing = true; updateCloud();
  try {
    // 1) rasmlar
    if (!isCust()) for (const im of await IDB.all('imgout')) {
      await trpc('zam_image_put', { p_id: im.id, p_mime: im.mime, p_w: im.w, p_h: im.h, p_data: im.data }, 90000);
      await IDB.del('imgout', im.id);
    }
    // 2) o'zgarishlar
    const tok = S.token; const gone = () => S.token !== tok;   // sinxron payti boshqa odam kirgan bo'lsa — to'xtaydi
    const out = await myOut();
    for (let i = 0; i < out.length; i += 100) {
      const batch = out.slice(i, i + 100);
      const r = await trpc('zam_push', { p_docs: batch }, 60000);
      for (const res of r.results) {
        if (!res.accepted && (res.reason === 'admin' || res.reason === 'sign') && !isCust()) (S.refused = S.refused || new Set()).add(res.id);
        const sent = batch.find(b => b.id === res.id);
        const now = await IDB.get('outbox', res.id);
        if (now && sent && now.updatedAt === sent.updatedAt && (res.accepted || res.reason === 'older' || res.reason === 'kind' || res.reason === 'admin' || res.reason === 'sign')) await IDB.del('outbox', res.id);
      }
    }
    // server qabul qilmagan o'zgarish ekranda qolib ketmasin: serverdagi holat to'liq qayta olinadi (daqiqada ko'pi bilan bir marta)
    if (S.refused && S.refused.size && Date.now() - (S.refusedAt || 0) > 60000) {
      S.refusedAt = Date.now(); S.lastRev = 0; await IDB.put('kv', 'lastRev', 0);
      const wait = new Set((await IDB.all('outbox')).map(d => d.id));
      for (const id of S.refused) if (!wait.has(id)) { S.docs.delete(id); await IDB.del('docs', id); }
      S.docs.v = (S.docs.v || 0) + 1; S.refused.clear();
    }
    // 3) yangilarini olish
    let more = true; let changed = false; const fresh = []; const freshMemos = []; let freshLines = 0; const startRev = S.lastRev; const pushedSomething = out.length > 0;
    const pending = new Set((await IDB.all('outbox')).map(d => d.id));
    if (isCust()) {   // loyihachi: faqat o'z ishlari, har safar to'liq ro'yxat
      more = false;
      const r = await trpc('zam_csync', {}, 60000); if (gone()) return; const got = new Set();
      const w = []; const del = [];
      for (const d of r.docs) { got.add(d.id); if (pending.has(d.id)) continue; const o = S.docs.get(d.id); if (!o || o.updatedAt !== d.updatedAt || o.rev !== d.rev) { S.docs.set(d.id, d); w.push(d); changed = true; } }
      for (const [id] of S.docs) if (!got.has(id) && !pending.has(id)) { S.docs.delete(id); del.push(id); changed = true; }
      await new Promise((ok, no) => { const t = IDB.db.transaction('docs', 'readwrite'); const ds = t.objectStore('docs'); for (const x of w) ds.put(x, x.id); for (const id of del) ds.delete(id); t.oncomplete = () => ok(); t.onerror = () => no(t.error); });
      if (changed) S.docs.v = (S.docs.v || 0) + 1;
    }
    while (more) {
      const r = await trpc('zam_sync', { p_since: S.lastRev }, 60000); if (gone()) return;
      const w = [];   // bir sahifadagi hamma yozuv xotiraga BITTA tranzaksiyada yoziladi (iPhone'da har biri alohida juda sekin)
      for (const d of r.docs) {
        if (pending.has(d.id)) continue;
        if (d.kind === 'project' && !d.deleted && !S.docs.has(d.id) && startRev > 0 && S.user && d.data.createdBy !== S.user.id && !(d.data.customerId && !d.data.qabul)) fresh.push(d);
        if (d.kind === 'line' && !d.deleted && !S.docs.has(d.id) && startRev > 0) freshLines++;
        if (d.kind === 'memo' && !d.deleted && !S.docs.has(d.id) && startRev > 0 && S.user && (d.data.to || []).includes(S.user.id)) freshMemos.push(d);
        const old = S.docs.get(d.id);
        if (old && old.updatedAt === d.updatedAt && !!old.deleted === !!d.deleted) { if (old.rev !== d.rev) { old.rev = d.rev; w.push(old); } continue; } // o'zimiz yuborgan — qayta chizish shart emas
        S.docs.set(d.id, d); w.push(d); changed = true;
      }
      await new Promise((ok, no) => {
        const t = IDB.db.transaction(['docs', 'kv'], 'readwrite'); const ds = t.objectStore('docs');
        for (const x of w) ds.put(x, x.id);
        t.objectStore('kv').put(r.rev, 'lastRev');
        t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
      });
      S.lastRev = r.rev; more = r.more;
    }
    S.online = true; S.syncError = null; S.lastSync = Date.now();
    S.outboxCount = (await myOut()).length; S.imgOutCount = (await IDB.all('imgout')).length;
    if (fresh.length) notifyNew(fresh);
    checkNudges();
    if (freshLines && mustConfirmLines()) notifyLines(freshLines);
    if (freshMemos.length && (document.hidden || !document.hasFocus())) {
      const m = freshMemos[0]; const p = getDoc(m.data.projectId); const sec = getDoc(m.data.sectionId);
      const tt = `✉ ${m.data.authorName || 'Eslatma'}${freshMemos.length > 1 ? ` (+${freshMemos.length - 1})` : ''}`, bb = `${p ? (p.data.short || p.data.name) : ''}${sec ? ' › ' + sec.data.name : ''}\n${String(m.data.text).slice(0, 140)}`;
      if (DESKTOP && DESKTOP.notify) DESKTOP.notify(ALF.on() ? ALF.conv(tt) : tt, ALF.on() ? ALF.conv(bb) : bb, 'memo');
      else try { if ('Notification' in window && Notification.permission === 'granted') { const N = new Notification(tt, { body: bb, icon: 'icon.png', tag: 'memo' }); N.onclick = () => { window.focus(); openMemos(null); N.close(); }; } } catch (e) {}
    }
    if (freshMemos.length) { try { SND.play('ok'); } catch (e) {} toast(`✉ ${freshMemos[0].data.authorName || ''}: yangi eslatma${freshMemos.length > 1 ? ` (+${freshMemos.length - 1})` : ''} — «${String(freshMemos[0].data.text).slice(0, 60)}»`, 8000); }
    if (changed && canRemark()) for (const p of docs('project')) { if (!!p.data.ready !== readyState(p).done) await reconcileReady(p); }
    if (changed) softRender();
    if (pushedSomething) live.send('changed');
    connectLive();
  } catch (e) {
    S.online = false; S.syncError = e.message;
    S.outboxCount = (await myOut()).length; S.imgOutCount = (await IDB.all('imgout')).length;
  } finally { S.syncing = false; updateCloud(); }
}
async function loadUsers() {
  try { const r = await trpc('zam_users_list'); S.users = r || []; await IDB.put('kv', 'users', S.users); }
  catch (e) { S.users = (await IDB.get('kv', 'users')) || S.users; }
  applyMyRole();
}
// Admin lavozimni o'zgartirsa, qayta kirmasdan darhol kuchga kirsin
function applyMyRole() {
  if (!S.user) return;
  const me = S.users.find(u => u.id === S.user.id); if (!me) return;
  if (me.role !== S.user.role || me.shortName !== S.user.shortName || me.fullName !== S.user.fullName) {
    S.user = { ...S.user, role: me.role, shortName: me.shortName, fullName: me.fullName };
    IDB.put('kv', 'session', { token: S.token, user: S.user });
    ownStore().then(() => scheduleSync(100));   // lavozim o'zgarsa — ko'rinadigan ma'lumot ham o'zgaradi
    render();
  }
}
setInterval(() => { if (S.token) sync(); }, 15000);
setInterval(() => { if (S.token && navigator.onLine) { loadUsers(); loadMyPay().then(() => S.view === 'projects' && softRender()); } }, 60000);
window.addEventListener('online', () => { S.online = true; sync(); });
window.addEventListener('offline', () => { S.online = false; updateCloud(); });

// ================= realtime (Supabase Realtime) =================
const live = {
  client: null, ch: null, state: { typing: false },
  send(event) { try { this.ch && this.ch.send({ type: 'broadcast', event, payload: { from: S.user && S.user.id } }); } catch (e) {} },
  track(st) { this.state = { ...this.state, ...st }; try { this.ch && this.ch.track({ userId: S.user.id, name: S.user.shortName, ...this.state }); } catch (e) {} },
};
function connectLive() {
  if (live.ch || !S.token || cfgMissing() || isCust()) return;
  // jonli aloqa kutubxonasi ochilishni sekinlashtirmasin — kirgandan keyin yuklanadi
  if (!window.supabase) { if (!live.loading) { live.loading = true; loadScript('vendor/supabase.js').then(() => { live.loading = false; connectLive(); }, () => { live.loading = false; }); } return; }
  try {
    live.client = live.client || window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const ch = live.client.channel('zam-live', { config: { presence: { key: S.user.id }, broadcast: { self: false } } });
    ch.on('broadcast', { event: 'changed' }, () => scheduleSync(200));
    ch.on('broadcast', { event: 'users' }, () => loadUsers().then(softRender));
    ch.on('presence', { event: 'sync' }, () => {
      const st = ch.presenceState(); const list = [];
      for (const k in st) for (const p of st[k]) if (p.typing && p.userId !== S.user.id) list.push(p);
      S.presence = list; updatePresence();
    });
    ch.subscribe(status => { if (status === 'SUBSCRIBED') live.track({ typing: false }); });
    live.ch = ch;
  } catch (e) { console.warn('realtime', e); }
}
function disconnectLive() { try { live.ch && live.client.removeChannel(live.ch); } catch (e) {} live.ch = null; }
let typingOffTimer = null, lastTypingSent = 0;
function sendTyping(projectId, sectionId) {
  if (Date.now() - lastTypingSent > 2000) { live.track({ typing: true, projectId, sectionId }); lastTypingSent = Date.now(); }
  clearTimeout(typingOffTimer);
  typingOffTimer = setTimeout(() => { live.track({ typing: false }); lastTypingSent = 0; }, 3500);
}
const typingHtml = names => names.length ? `<span class="typing">✍️ ${esc(names.join(', '))} yozmoqda <span class="dots"><i></i><i></i><i></i></span></span>` : '';
function updatePresence() {
  document.querySelectorAll('[data-typing-project]').forEach(el => {
    el.innerHTML = typingHtml(S.presence.filter(p => p.projectId === el.dataset.typingProject).map(p => p.name));
  });
  document.querySelectorAll('[data-typing-section]').forEach(el => {
    const names = S.presence.filter(p => p.projectId === S.projectId && p.sectionId === el.dataset.typingSection).map(p => p.name);
    el.innerHTML = names.length ? `✍️ ${esc(names.join(', '))} <span class="dots"><i></i><i></i><i></i></span>` : '';
  });
}


// ================= yangi ish haqida xabar (уведомление) =================
const newKey = () => 'newProjects:' + (S.user ? S.user.id : '');
const newSet = () => { try { return new Set(JSON.parse(LS.getItem(newKey()) || '[]')); } catch (e) { return new Set(); } };
function markSeen(id) { const st = newSet(); if (st.delete(id)) LS.setItem(newKey(), JSON.stringify([...st])); }
function notifyNew(list) {
  const st = newSet(); list.forEach(d => st.add(d.id)); LS.setItem(newKey(), JSON.stringify([...st]));
  for (const d of list.slice(0, 3)) {
    const who = d.data.createdByName || d.data.updatedByName || '';
    toast(`🔔 Yangi ish: ${String(d.data.short || d.data.name || '').slice(0, 60)}${who ? ' (' + who + ')' : ''}`, 6000);
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification('Yangi ish qo‘shildi', { body: `${d.data.short || d.data.name || ''}${d.data.customer ? '\n' + d.data.customer : ''}${who ? '\nQo‘shdi: ' + who : ''}`, icon: 'icon.png', tag: d.id });
        n.onclick = () => { try { DESKTOP && DESKTOP.focus && DESKTOP.focus(); window.focus(); } catch (e) {} markSeen(d.id); go({ view: 'project', projectId: d.id, roundView: null }); };
      }
    } catch (e) {}
  }
  if (list.length > 3) toast(`🔔 Yana ${list.length - 3} ta yangi ish qo‘shildi`, 6000);
}
function askNotifyPermission() { try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch (e) {} }

// ================= bulut holati =================
function cloudState() {
  const pend = S.outboxCount + S.imgOutCount;
  if (!S.token) return null;
  if (S.syncing) return { e: '🔄', t: 'Bulutga yuklanmoqda…' };
  if (!S.online) return { e: '📴', t: pend ? `Internet yo‘q — ${pend} ta o‘zgarish kompyuterda saqlandi` : 'Internet yo‘q — offline ishlayapsiz' };
  if (pend) return { e: '🕓', t: `${pend} ta o‘zgarish yuklanishini kutmoqda` };
  return { e: '✅☁️', t: 'Barchasi bulutda saqlangan' };
}
function updateCloud() {
  const el = $('#cloud'); if (!el) return;
  const c = cloudState(); if (!c) return;
  const st = c.e === '✅☁️' ? 'ok' : c.e === '🔄' ? 'sync' : c.e === '📴' ? 'off' : 'wait';
  const prev = S._cloudPrev; S._cloudPrev = st;
  if (!el.firstElementChild) el.innerHTML = '<span class="cdot"></span><span class="cring"></span>';
  el.className = 'cloud c-' + st; el.title = c.t + (S.lastSync ? ' · oxirgi: ' + new Date(S.lastSync).toLocaleTimeString() : '');
  // saqlandi: katta yashil doira nuqtaga yig'iladi
  if (st === 'ok' && prev && prev !== 'ok') { el.classList.remove('saved'); void el.offsetWidth; el.classList.add('saved'); setTimeout(() => el.classList.remove('saved'), 1300); }
}

// ================= umumiy UI =================
// ================= yumshoq tovushlar (o'chirib qo'yish mumkin) =================
const SND = {
  on: (() => { try { return LS.getItem('zamSound') !== 'off'; } catch (e) { return true; } })(),
  ctx: null, last: 0,
  set(v) { this.on = v; try { LS.setItem('zamSound', v ? 'on' : 'off'); } catch (e) {} },
  play(kind = 'tap') {
    if (!this.on) return; const now = performance.now(); if (kind === 'tap' && now - this.last < 60) return; this.last = now;
    try {
      const C = this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)(); if (C.state === 'suspended') C.resume();
      const notes = { tap: [[880, 0, .045, .035]], ok: [[660, 0, .09, .05], [990, .08, .14, .045]], err: [[330, 0, .12, .05], [262, .1, .16, .045]], del: [[440, 0, .09, .04], [330, .07, .12, .035]], on: [[740, 0, .07, .045], [1110, .06, .1, .04]] }[kind] || [];
      for (const [f, at, dur, vol] of notes) {
        const o = C.createOscillator(), g = C.createGain(); o.type = 'sine'; o.frequency.value = f;
        const t0 = C.currentTime + at; g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + .008); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
        o.connect(g); g.connect(C.destination); o.start(t0); o.stop(t0 + dur + .02);
      }
    } catch (e) {}
  },
};
['dragover', 'dragenter'].forEach(t => document.addEventListener(t, e => { const z = e.target.closest && e.target.closest('.dropz'); if (z) { e.preventDefault(); z.classList.add('over'); } }));
document.addEventListener('dragleave', e => { const z = e.target.closest && e.target.closest('.dropz'); if (z) z.classList.remove('over'); });
document.addEventListener('drop', e => { const z = e.target.closest && e.target.closest('.dropz'); if (!z) return; e.preventDefault(); z.classList.remove('over'); const fl = [...(e.dataTransfer.files || [])]; if (fl.length && z.id === 'wrDrop') uploadWriter(fl); });
document.addEventListener('pointerdown', e => {
  if (S.moreOpen && !e.target.closest('.tmore')) { S.moreOpen = false; const m = document.querySelector('.tmore'); if (m) m.classList.remove('open'); }
  const el = e.target.closest('button, .btn, [data-act], .ck, .paybox, label.btn'); if (!el || el.disabled) return;
  const a = el.dataset && el.dataset.act;
  SND.play(/del|delete/.test(a || '') ? 'del' : a === 'status' || a === 'pay-tick' || a === 'flag' || a === 'me-ready' ? 'on' : 'tap');
}, true);
function toast(msg, ms = 2600) {
  if (/^⚠️|xato/i.test(msg)) SND.play('err'); else if (/^(✅|📄|💾|✓)/.test(msg)) SND.play('ok');
  let box = document.getElementById('toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const same = [...box.children].find(x => x.textContent === msg); if (same) same.remove();   // bir xil xabar ikki marta chiqmasin
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; box.appendChild(t);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => t.remove(), ms);
}
function modal(html, cls = '') {
  const ov = document.createElement('div'); ov.className = 'ov';
  ov.innerHTML = `<div class="modal ${cls}">${html}</div>`;
  document.body.appendChild(ov);
  ov.addEventListener('mousedown', e => { if (e.target === ov && !cls.includes('wide')) ov.remove(); });
  return ov;
}
function confirmBox(text, okLabel = 'Ha', danger = false) {
  return new Promise(res => {
    const ov = modal(`<h2>${esc(text)}</h2><div class="actions" style="justify-content:flex-end"><button class="btn" data-a="no">Bekor qilish</button><button class="btn ${danger ? 'red' : 'primary'}" data-a="ok">${esc(okLabel)}</button></div>`);
    ov.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return; ov.remove(); res(a.dataset.a === 'ok'); };
  });
}
function lightbox(src) { const d = document.createElement('div'); d.className = 'lightbox'; d.innerHTML = `<img src="${src}">`; d.onclick = () => d.remove(); document.body.appendChild(d); }
const _dtf = new Intl.DateTimeFormat('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const _nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const _nsp = s => s.replace(/[\s,\u00a0\u202f]/g, ' ');
const fmtDate = ts => ts ? _dtf.format(new Date(ts)) : '';
const initials = n => String(n || '?').split(/[\s.]+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase();

// yuqori panel sig'masa: 1) yozuvlar yashiriladi 2) kam ishlatiladiganlar «⋯» ga 3) logotip va orqaga tugmasi yashiriladi
// yozuv o'lchami (A− / A+) — har bir xodim o'ziga qulayini tanlaydi
const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.4];
S.zoom = (() => { try { const z = +LS.getItem('zamZoom'); return ZOOMS.includes(z) ? z : 1; } catch (e) { return 1; } })();
function applyZoom() { document.documentElement.style.zoom = S.zoom === 1 ? '' : String(S.zoom); }
applyZoom();
function setZoom(d) {
  if (!Number.isFinite(d)) return;
  const i = Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(S.zoom) + d)); S.zoom = ZOOMS[i];
  try { LS.setItem('zamZoom', String(S.zoom)); } catch (e) {} applyZoom(); render(); toast(`Yozuv o‘lchami: ${Math.round(S.zoom * 100)}%`);
}
// tungi rejim — har bir xodim o'zi tanlaydi
const isDark = () => document.documentElement.classList.contains('dark');
function setTheme(d) {
  document.documentElement.classList.toggle('dark', d);
  try { LS.setItem('zamTheme', d ? 'dark' : 'light'); } catch (e) {}
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = d ? '#161b24' : '#e7ecf3';
  render(); toast(d ? '🌙 Tungi rejim' : '☀️ Kunduzgi rejim');
}
// Yuqori panel sig'masa ixchamlashtirish. Panel tarkibi va oyna kengligi o'zgarmagan bo'lsa — qayta o'lchamaymiz (sahifa qotmasligi uchun)
let _fit = { key: '', cls: [] };
function fitTop(force) {
  const t = document.querySelector('.top'); if (!t) return;
  const key = t.innerHTML.length + '|' + t.querySelectorAll('.btn').length + '|' + innerWidth + '|' + S.zoom + '|' + t.className;
  if (!force && key === _fit.key) { t.classList.add(..._fit.cls); placeMore(); return; }
  t.classList.remove('fit1', 'fit2', 'fit3', 'fit4'); const cls = [];
  for (const c of ['fit1', 'fit2', 'fit3', 'fit4']) { if (t.scrollWidth <= t.clientWidth + 1) break; t.classList.add(c); cls.push(c); }
  _fit = { key, cls }; placeMore();
}
// ⋯ menyusi har doim yuqori panelning tagida chiqadi (panel ikki qator bo'lsa ham)
function placeMore() { const t = document.querySelector('.top'), m = document.querySelector('.tmore.open .tm-items'); if (!t || !m) return; m.style.setProperty('top', (t.offsetHeight + 6) + 'px', 'important'); }
window.addEventListener('resize', () => { clearTimeout(window.__ft); window.__ft = setTimeout(() => fitTop(true), 80); });
function topBar() {
  const u = S.user;
  return `<div class="top ${u && u.role === 'admin' ? 'many' : ''}">
    ${u ? `<button class="btn icon-btn nav-btn" data-act="nav-back" title="Orqaga">‹</button><button class="btn icon-btn nav-btn" data-act="nav-fwd" title="Oldinga">›</button>` : ''}
    <img class="logo" src="icon.png" alt="" ${u ? 'data-act="nav-home"' : ''} style="cursor:pointer" title="Loyihalar"><div class="brand lbl">Ekspertiza <span class="ver">v${esc(window.ZAM_VERSION || '')}</span></div>
    ${u ? `<div id="cloud" class="cloud" data-act="save-now"><span class="cdot"></span><span class="cring"></span></div>` : ''}
    <div class="grow"></div>
    ${memoBtnHtml()}
    ${u && canSeeLines() ? (n => `<button class="btn linebtn ${S.view === 'lines' ? 'primary' : ''} ${n ? 'attn' : ''}" data-act="go-lines" title="${n ? 'Ko‘rib tasdiqlashingiz kerak bo‘lgan ' + n + ' ta yangi liniya ishi bor' : 'Liniya ishlari'}">🔗<span class="lbl">Liniya ishlari</span>${n ? `<b class="lbadge">${n}</b>` : ''}</button>`)(myUnseenLines().length) : ''}
    ${u && canAssign() && (isMgr() || adminLead()) ? `<button class="btn ${S.view === 'secdef' ? 'primary' : ''}" data-act="go-secdef" title="Chastlar bo‘yicha ekspertlar (yangi ishlarga avtomatik)">🧩<span class="lbl">Chastlar</span></button>` : ''}
    ${u && canSeeFin() ? `<button class="btn ${S.view === 'report' ? 'primary' : ''}" data-act="go-report" title="Hisobot (yana bossangiz — ishlar ro‘yxati)">📊<span class="lbl">Hisobot</span></button>` : ''}
    ${u && u.role === 'admin' ? `<button class="btn alfbtn nolat ${ALF.on() ? 'on' : ''}" data-act="alifbo" title="${ALF.on() ? 'Hozir: yangi alifbo (Ö, Ğ, Ş, Ç). Bosilsa — amaldagi alifboga qaytariladi' : 'Hozir: amaldagi alifbo (oʻ, gʻ, sh, ch). Bosilsa — yangi alifboga o‘tkaziladi'}"><b class="alfic">${ALF.on() ? 'Öğ' : 'Oʻ'}</b><span class="lbl">${ALF.on() ? 'Yangi alifbo' : 'Amaldagi alifbo'}</span></button>` : ''}
    ${u && u.role === 'admin' ? `<div class="modesw" title="Admin ko‘rinishi"><button class="${adminLead() ? '' : 'on'}" data-act="admin-mode" data-m="exp" title="Ekspert tomoni: zamechaniyalar">📝<span class="lbl"> Ekspert</span></button><button class="${adminLead() ? 'on' : ''}" data-act="admin-mode" data-m="lead" title="Boshqaruv tomoni: pul, to‘lovlar, hisobot">🏢<span class="lbl"> Boshqaruv</span></button></div>` : ''}
    ${u && isLead() ? `<button class="btn ${['staff', 'pays'].includes(S.view) ? 'primary' : ''}" data-act="dock-staff" title="Avans berish va to‘lovlar">💰<span class="lbl">Avans berish</span></button>` : ''}
    ${u ? `<div class="tmore ${S.moreOpen ? 'open' : ''}"><button class="btn icon-btn tm-toggle" data-act="more" title="Yana">⋯</button><div class="tm-items">
      <button class="btn icon-btn ext-btn" data-act="ext-site" title="${esc(u.role === 'admin' ? 'https://supabase.com/' : extSite())}">🌐<span class="tm-l">${u.role === 'admin' ? 'Supabase' : 'Sayt'}</span></button>
      <span class="zoomctl" title="Yozuv o‘lchami"><button class="btn icon-btn" data-act="zoom" data-d="-1" title="Yozuvni kichraytirish" ${S.zoom <= ZOOMS[0] ? 'disabled' : ''}>A−</button><span class="zv">${Math.round(S.zoom * 100)}%</span><button class="btn icon-btn" data-act="zoom" data-d="1" title="Yozuvni kattalashtirish" ${S.zoom >= ZOOMS[ZOOMS.length - 1] ? 'disabled' : ''}>A+</button></span>
      <button class="btn icon-btn snd-btn" data-act="sound" title="${SND.on ? 'Tovushlar yoqilgan — o‘chirish' : 'Tovushlar o‘chirilgan — yoqish'}">${SND.on ? '🔊' : '🔇'}<span class="tm-l">${SND.on ? 'Ovozni o‘chirish' : 'Ovozni yoqish'}</span></button>
      <button class="btn icon-btn th-btn" data-act="theme" title="${isDark() ? 'Kunduzgi rejim' : 'Tungi rejim'}">${isDark() ? '☀️' : '🌙'}<span class="tm-l">${isDark() ? 'Kunduzgi rejim' : 'Tungi rejim'}</span></button>
      ${canAddStaff() ? `<button class="btn ${S.view === 'people' ? 'primary' : ''}" data-act="go-people" title="Xodim qo‘shish">👥<span class="lbl">Xodimlar</span></button>` : ''}
      ${canSeeCust() ? `<button class="btn ${S.view === 'custs' ? 'primary' : ''}" data-act="go-custs" title="Loyihachilar ro‘yxati va statistikasi">🏢<span class="lbl">Loyihachilar</span></button>` : ''}
      ${u.role === 'admin' ? `<button class="btn" data-act="go-admin" title="Admin">⚙️<span class="lbl">Admin</span><span class="tm-l">Admin panel</span></button>` : ''}
    </div></div>` : ''}
    ${u ? `<div class="user-chip" data-act="profile" title="${esc(u.fullName || u.shortName)} — ${esc(roleName(u.role))}">${avaHtml(userById(u.id) || u, 30)}<span class="uc"><b>${esc(u.shortName)}</b><small>${esc(roleName(u.role))}</small></span></div>
           <button class="btn" data-act="logout" title="Chiqish">🚪<span class="lbl">Chiqish</span></button>`
        : `<button class="btn" data-act="go-login">🔐 Kirish</button>`}
  </div>`;
}



// ================= lavozimlar va huquqlar =================
const ROLES = { admin: 'Admin', rais: 'Ta’sischi', bosh: 'Bosh ekspert', expert: 'Ekspert', mutaxassis: 'Mutaxassis', hisobchi: 'Rahbar', boshqaruvchi: 'Boshqaruvchi', xulosachi: 'Xulosa yozuvchi', buyurtmachi: 'Loyihachi' };
const roleName = r => ROLES[r] || 'Ekspert';
// Xodim qo'shish huquqi: admin yoki admin huquq bergan Rahbar/Boshqaruvchi (o'z ro'yxatida admin ko'rinmaydi)
const STAFF_ROLES = ['bosh', 'expert', 'mutaxassis', 'xulosachi'];
const canManageCust = () => !!S.user && (ROLE() === 'admin' || isMgr());          // tahrirlash, bloklash
// 1.8: loyihachilar kabineti faqat admin Tashkilot sozlamasida yoqsa ishlaydi; o'chiq bo'lsa dastur 1.7.26 kabi ishlaydi
const custOn = () => settings().custMode === '1';
const canSeeCust = () => !!S.user && custOn() && (canManageCust() || ROLE() === 'rais');        // ro'yxat va statistika
const canAddStaff = () => !!S.user && ['hisobchi', 'boshqaruvchi'].includes(ROLE()) && !!(userById(S.user.id) || S.user).canAddUsers;
const staffRoleOptions = (sel = 'expert') => STAFF_ROLES.map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${ROLES[k]}</option>`).join('');
const roleOptions = sel => Object.entries(ROLES).filter(([k]) => (k !== 'admin' || sel === 'admin') && (k !== 'buyurtmachi' || sel === 'buyurtmachi')).map(([k, v]) => `<option value="${k}" ${k === (sel || 'expert') ? 'selected' : ''}>${v}</option>`).join('');
const ROLE = () => (S.user && S.user.role) || 'expert';
const canRemark = (r = ROLE()) => ['admin', 'bosh', 'expert', 'mutaxassis'].includes(r);   // zamechaniya beradi
const canForceReady = (r = ROLE()) => ['admin', 'bosh'].includes(r);                     // yakuniy "Tayyor"
const isWriter = (r = ROLE()) => r === 'xulosachi';
const canNewRound = (r = ROLE()) => r === 'admin' || r === 'bosh' || r === 'hisobchi' || r === 'boshqaruvchi';
// zamechaniyani (✓/✗) faqat uni bergan ekspert tekshiradi; admin — hammasini. Muallif ishdan ketgan/bloklangan bo'lsa — bosh ekspert
function canMark(it) {
  if (!S.user || !it) return false; const r = ROLE();
  if (r === 'admin') return true; if (!canRemark(r)) return false;
  if (it.data.authorId === S.user.id) return true;
  const au = userById(it.data.authorId); return r === 'bosh' && (!au || au.active === false);
}
const markTip = (it, t) => canMark(it) ? t : `Faqat zamechaniya muallifi tekshiradi: ${it.data.authorName || ''}`;
const isMgr = (r = ROLE()) => r === 'hisobchi' || r === 'boshqaruvchi';   // Rahbar va Boshqaruvchi — teng huquqli
const canEditFin = (r = ROLE()) => r === 'admin' || isMgr(r);                     // pul taqsimlaydi
const canSeeFin = (r = ROLE()) => r === 'admin' || r === 'rais' || isMgr(r);              // moliyani ko'radi
const canPay = (r = ROLE()) => r === 'admin' || isMgr(r);                              // ishchilarga pul berilganini belgilaydi
// Admin ikki ko'rinishda ishlaydi: «Boshqaruv» (rahbar kabi, undan ham kuchliroq) yoki «Ekspert» (zamechaniya tomoni)
S.adminMode = (() => { try { return LS.getItem('zamAdminMode') || 'lead'; } catch (e) { return 'lead'; } })();
const adminLead = () => ROLE() === 'admin' && S.adminMode !== 'exp';
const isLead = (r = ROLE()) => isMgr(r) || r === 'rais' || (r === 'admin' && adminLead()); // ixcham ro'yxat
const dockStaff = () => ROLE() === 'rais' || adminLead();
const canCreateOld = (r = ROLE()) => r === 'admin' || r === 'bosh' || isMgr(r) || (canRemark(r) && settings().expertsCreate === '1');
// Yangi ish qo'shish: admin belgilagan xodimlar (admin hali hech kimni belgilamagan bo'lsa — avvalgi qoida)
const CREATE_ROLES = ['bosh', 'expert', 'mutaxassis', 'hisobchi', 'boshqaruvchi'];
const creatorsList = () => Array.isArray(settings().creators) ? settings().creators : null;
const userCanCreate = u => !!u && (u.role === 'admin' || (creatorsList() ? creatorsList().includes(u.id) && CREATE_ROLES.includes(u.role) : canCreateOld(u.role)));
const canCreate = (r = ROLE()) => r === 'admin' || (creatorsList() && S.user && r === ROLE() ? userCanCreate(userById(S.user.id) || S.user) : canCreateOld(r));                     // ish qo'shadi va ma'lumotlarini o'zgartiradi
const isRemarker = u => u && u.active !== false && ['bosh', 'expert', 'mutaxassis'].includes(u.role);
const isPayee = u => u && u.active !== false && ['bosh', 'expert', 'mutaxassis', 'xulosachi'].includes(u.role); // foiz oladiganlar

// ================= har bir ekspertning «Tayyor»i =================
const readyDoc = (pid, n, uid) => getDoc(`ready:${pid}:r${n}:${uid}`);
function readyState(p) {
  const n = p.data.currentRound || 1;
  const list = (p.data.experts || []).map(id => ({ id, u: userById(id), on: !!(readyDoc(p.id, n, id) || { data: {} }).data.ready }));
  const all = list.length > 0 && list.every(x => x.on);
  // eski loyihalar: avval umumiy «Tayyor» bosilgan bo'lsa, tasdiqlangan deb hisoblanadi
  const forced = p.data.forcedReady !== undefined ? !!p.data.forcedReady : !!p.data.ready;
  return { list, all, forced, done: forced || all };
}
// Loyihaning umumiy holatini (hamma ekspert tayyor yoki bosh ekspert tasdiqlagan) project.ready ga yozib qo'yish
async function reconcileReady(p) {
  if (!p || !canRemark()) return;
  const st = readyState(p);
  if (!!p.data.ready !== st.done) await saveDoc('project', p.id, { ...p.data, ready: st.done, readyAt: st.done ? Date.now() : null });
}
function readyAvatars(p, size = 22) {
  const st = readyState(p);
  if (!st.list.length) return '';
  const NG = p.data.nudges || {}; const canN = canEditFin();
  return `<span class="rava">${st.list.map(x => { const uid = x.u && x.u.id; const ng = uid && NG[uid] && !x.on; const mine = uid && S.user && uid === S.user.id;
    return `<span class="rv1 ${x.on ? 'on' : ''} ${ng ? 'nudged' : ''} ${ng && mine ? 'blink' : ''} ${canN && !x.on && uid ? 'can-n' : ''}" ${canN && !x.on && uid ? `data-act="nudge" data-id="${esc(p.id)}" data-u="${esc(uid)}"` : ''} title="${esc((x.u ? x.u.shortName : '?') + (x.on ? ' — zamechaniya berdi (tayyor)' : ng ? ' — eslatma yuborilgan ' + dayOf(NG[uid].at) : ' — hali zamechaniya bermagan') + (canN && !x.on ? ' · bosing — eslatma yuborish' : ''))}">${avaHtml(x.u || { shortName: '?' }, size)}${x.on ? '<i>✓</i>' : ng ? '<b class="nb">🔔</b>' : ''}</span>`; }).join('')}${st.forced && !st.all ? '<span class="forced" title="Bosh ekspert tasdiqlagan">★</span>' : ''}</span>`;
}
const DEFAULT_EXT_SITE = 'https://new-ekspertiza.mc.uz/';
const extSite = () => (settings().extSite || DEFAULT_EXT_SITE).trim();
const fmtSum = v => _nsp(_nf.format(Math.round(Number(v) || 0))) + ' so‘m';

// ================= orqaga / oldinga =================
function navState() { return { view: S.view, projectId: S.projectId, roundView: S.roundView, adminTab: S.adminTab, reportUser: S.reportUser || null }; }
function go(st) {
  if (st.projectId !== undefined && st.projectId !== S.projectId || (st.view && st.view !== 'work')) S.finUnlock = null;
  Object.assign(S, st);
  try { history.pushState(navState(), ''); } catch (e) {}
  const ov = $('#smov'); if (ov) { ov.remove(); SM = null; } stopMic();
  render(); window.scrollTo(0, 0);
}
// bo'lim oynasini yopish: tarixda bir qadam orqaga (sichqonchaning "orqaga" tugmasi bilan bir xil ishlaydi)
function closeSection() {
  if (history.state && history.state.section) history.back();
  else { const ov = $('#smov'); if (ov) ov.remove(); SM = null; stopMic(); render(); }
}
window.addEventListener('popstate', e => {
  if (S.user && isCust()) { if (!(e.state && e.state.cu)) cuClose(true); return; }
  const st = e.state; if (!st || !S.token) return;
  if (['login', 'public'].includes(st.view)) return;
  const sameScreen = st.view === S.view && st.projectId === S.projectId && st.roundView === S.roundView && st.adminTab === S.adminTab;
  document.querySelectorAll('.ov').forEach(x => x.remove()); SM = null; stopMic();
  S.view = st.view; S.projectId = st.projectId; S.roundView = st.roundView; S.adminTab = st.adminTab;
  const y = window.scrollY; render(); window.scrollTo(0, sameScreen ? y : 0);
  if (st.section && st.view === 'project') openSection(st.section, true);
});


// ================= ekranlar =================
const root = $('#root');
function render() {
  if (S.user && S.view === 'project' && !canRemark()) { S.view = 'work'; const ov = $('#smov'); if (ov) ov.remove(); SM = null; }
  if (S.user && ['report', 'staff', 'pays'].includes(S.view) && !canSeeFin()) S.view = 'projects';
  if (S.view === 'public') S.view = S.user ? 'projects' : 'login';   // parolsiz kirish olib tashlangan
  if (S.view === 'register' && !S.user) { root.innerHTML = viewRegister(); return; }
  if (S.user && isCust() && S.view !== 'login') {
    const m0 = $('.cu-modal'); const sy = m0 ? m0.scrollTop : 0;
    const f0 = $('#cuNewForm'); const fv = f0 ? Object.fromEntries(new FormData(f0)) : null;
    root.innerHTML = viewCust();
    const m1 = $('.cu-modal'); if (m1 && sy) m1.scrollTop = sy;
    const f1 = $('#cuNewForm'); if (f1 && fv) for (const [k, v] of Object.entries(fv)) if (f1.elements[k]) f1.elements[k].value = v;
    try { updateCloud(); } catch (e) {} return;
  }
  if (S.view === 'login') root.innerHTML = viewLogin();
  else if (S.view === 'projects') root.innerHTML = topBar() + viewProjects();
  else if (S.view === 'project') root.innerHTML = topBar() + viewProject();
  else if (S.view === 'admin') root.innerHTML = topBar() + viewAdmin();
  else if (S.view === 'work') root.innerHTML = topBar() + viewWork();
  else if (S.view === 'report') root.innerHTML = topBar() + viewReport();
  else if (S.view === 'staff') root.innerHTML = topBar() + viewStaff();
  else if (S.view === 'pays') root.innerHTML = topBar() + viewPays();
  else if (S.view === 'lines') root.innerHTML = topBar() + viewLines();
  else if (S.view === 'custs') root.innerHTML = topBar() + (canSeeCust() ? viewCusts() : viewProjects());
  else if (S.view === 'people') root.innerHTML = topBar() + (canAddStaff() ? viewPeople() : viewProjects());
  else if (S.view === 'writer') root.innerHTML = topBar() + viewWriter();
  else if (S.view === 'secdef') root.innerHTML = topBar() + (canAssign() ? viewSecDef() : viewProjects());
  updateCloud(); updatePresence(); hydrateImages(); fitTop();
  const sm = document.querySelector('.ov .modal.wide'); if (sm) refreshSectionModal();
  const mo = $('#mmov'); if (mo && mo._draw) mo._draw();
  const pm = $('.pmore'); if (pm && 'IntersectionObserver' in window) { const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); PLIM += 120; softRender(); } }, { rootMargin: '600px' }); io.observe(pm); }
}
// foydalanuvchi yozayotgan joyni buzmasdan yangilash
// Bir vaqtda faqat bitta kutish: oldin har bir sinxronlash yangi taymer qo'shib, ular to'planib qolardi (qotish sababi)
let _srWait = null, _srFrame = 0;
function softRender() {
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT' || a.tagName === 'SELECT') && !a.closest('.ov')) { if (!_srWait) _srWait = setTimeout(() => { _srWait = null; softRender(); }, 1500); return; }
  if (_srWait) { clearTimeout(_srWait); _srWait = null; }
  if (_srFrame) return; // shu kadrda allaqachon rejalashtirilgan
  _srFrame = requestAnimationFrame(() => { _srFrame = 0; doSoftRender(); });
}
function doSoftRender() {
  const y = window.scrollY;
  if (S.view === 'login') return;
  render(); window.scrollTo(0, y);
}

// ---------- kirish ----------
function viewLogin() {
  if (S.custMode) return viewCustLogin();
  return `<div class="login-wrap"><div class="login">
    <img class="logo" src="icon.png" alt=""><div class="ver">v${esc(window.ZAM_VERSION || '')}</div>
    <h1>Ekspertiza</h1>
    <div class="muted small">Bino va inshootlar loyihalariga ekspert zamechaniyalari</div>
    <form id="loginForm">
      <label class="fl">Login</label><input class="inp" name="login" autocomplete="username" required>
      <label class="fl">Parol</label><input class="inp" name="password" type="password" autocomplete="current-password" required>
      <div class="err" id="loginErr"></div>
      <button class="btn primary" style="width:100%;justify-content:center;margin-top:6px">Kirish</button>
    </form>

    ${cfgMissing() ? `<div class="card" style="margin-top:16px;text-align:left"><b>⚙️ Baza ulanmagan</b><div class="small muted">Admin bazani ulashi kerak.</div><button class="btn sm primary" style="margin-top:8px" data-act="show-cfg">Bazani ulash (admin)</button></div>` : ''}
    ${!cfgMissing() ? `<div style="margin-top:14px;text-align:right"><button class="btn ghost sm" data-act="show-cfg" title="Baza sozlamasi (faqat admin)" style="opacity:.45">⚙️</button></div>` : ''}
  </div></div>`;
}
async function doLogin(login, password) {
  const err = $('#loginErr'); err.textContent = '';
  const hash = await sha256(login.toLowerCase() + ':' + password);
  try {
    const r = await rpc('zam_login', { p_login: login, p_password: password });
    S.token = r.token; S.user = r.user;
    await IDB.put('kv', 'session', { token: r.token, user: r.user });
    const creds = (await IDB.get('kv', 'creds')) || {};
    creds[login.toLowerCase()] = { hash, token: r.token, user: r.user };
    await IDB.put('kv', 'creds', creds);
    S.online = true;
  } catch (e) {
    if (e.status) { err.textContent = e.message; return; }
    // internet yo'q — avval kirgan bo'lsa offline kirish
    const creds = (await IDB.get('kv', 'creds')) || {};
    const c = creds[login.toLowerCase()];
    if (c && c.hash === hash) { S.token = c.token; S.user = c.user; S.online = false; await IDB.put('kv', 'session', { token: c.token, user: c.user }); toast('Internet yo‘q — offline rejimda kirdingiz'); }
    else { err.textContent = 'Serverga ulanib bo‘lmadi. Offline kirish uchun avval shu kompyuterda bir marta internet bilan kiring.'; return; }
  }
  await afterLogin();
}
// Shu kompyuterdagi ma'lumot kimniki ekanini eslab qoladi. Boshqa odam (yoki boshqa lavozim) kirsa — ma'lumot to'liq qayta olinadi,
// loyihachi bilan xodim almashsa — avvalgisi butunlay tozalanadi
async function ownStore() {
  if (!S.user) return; const key = (isCust() ? 'c:' : 's:') + S.user.id + ':' + S.user.role; const old = await IDB.get('kv', 'docsOwner');
  if (old === key) return;
  if (isCust() || String(old || '').startsWith('c:')) { await IDB.clear('docs'); S.docs.clear(); }
  else if (!canSeeFin()) for (const d of [...S.docs.values()]) if (['finance', 'expense'].includes(d.kind) || (d.kind === 'advance' && (d.data || {}).userId !== S.user.id)) { S.docs.delete(d.id); await IDB.del('docs', d.id); }
  S.lastRev = 0; await IDB.put('kv', 'lastRev', 0); await IDB.put('kv', 'docsOwner', key);
}
async function afterLogin() {
  await ownStore(); S.outboxCount = (await myOut()).length;
  S.view = 'projects'; try { history.replaceState(navState(), ''); } catch (e) {}
  S.users = (await IDB.get('kv', 'users')) || [];
  applyMyRole(); render();
  loadUsers().then(() => softRender());
  if (isCust()) { S.view = 'cust'; S.custPid = null; S.custNew = false; S.custSent = null; S.custProf = false; render(); }
  sync(); if (!isCust()) connectLive(); askNotifyPermission();
  S.myPay = (await IDB.get('kv', 'myPay:' + (S.user && S.user.id))) || []; loadMyPay().then(softRender);
}
async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function handleUnauthorized() {
  // foydalanuvchi o'chirilgan yoki bloklangan
  disconnectLive(); S.token = null; S.user = null; IDB.del('kv', 'session');
  S.view = 'login'; S.custInfo = undefined; render();
  setTimeout(() => { const e = $('#loginErr'); if (e) e.textContent = 'Sessiya tugadi yoki admin kirishingizni o‘chirgan. Qaytadan kiring.'; }, 50);
}

// ---------- parolsiz (ommaviy) ----------
function viewPublic() {
  const L = S.publicList;
  return `<main>
    <h1>Tayyor zamechaniyalar</h1>
    <div class="muted">Bu yerda faqat tayyor bo‘lgan ishlar ko‘rinadi. Ish ustiga bossangiz Word fayl avtomatik yuklab olinadi.</div>
    <div class="toolbar"><input class="inp" style="max-width:360px" placeholder="🔍 Qidirish…" id="pubSearch" value="${esc(S.search)}"><button class="btn" data-act="pub-refresh">↻ Yangilash</button></div>
    ${L === null ? '<div class="empty">Yuklanmoqda…</div>' : L.error ? `<div class="empty">⚠️ ${esc(L.error)}</div>` :
      !L.length ? '<div class="empty">Hozircha tayyor ish yo‘q</div>' :
      `<div class="grid">${L.filter(p => !S.search || norm(p.name + p.customer).includes(norm(S.search))).map(p => `
        <div class="card pcard" data-act="pub-dl" data-id="${esc(p.id)}">
          ${p.short ? `<div class="sname">${esc(p.short)}</div><div class="cust">${esc(p.name)}</div>` : `<div class="name">${esc(p.name)}</div>`}<div class="cust">${esc(p.customer || '')}</div>
          <div class="foot"><span class="badge round">${p.round}-zamechaniya</span><span class="badge ready">✓ Tayyor</span><span class="date">${fmtDate(p.updatedAt)}</span></div>
          <div class="small muted">⬇ Word yuklab olish uchun bosing</div>
        </div>`).join('')}</div>`}
  </main>`;
}
async function loadPublic() {
  S.publicList = null; render();
  try { S.publicList = await rpc('zam_public_projects'); } catch (e) { S.publicList = { error: 'Serverga ulanib bo‘lmadi: ' + e.message }; }
  render();
}
async function publicDownload(id) {
  try {
    toast('Word tayyorlanmoqda…');
    const b = await rpc('zam_public_bundle', { p_id: id }, 90000);
    const ord = Object.fromEntries((b.sections || []).map(x => [x.id, x.order ?? 999]));
    const its = (b.items || []).sort((x, y) => (ord[x.sectionId] ?? 999) - (ord[y.sectionId] ?? 999) || (x.order || 0) - (y.order || 0));
    const sname = Object.fromEntries((b.sections || []).map(x => [x.id, x.name || '']));
    const items = its.map(it => ({ section: it.sectionId, title: sname[it.sectionId] || '', text: it.text, images: (it.images || []).map(iid => b.images[iid]).filter(Boolean).map(r => ({ data: b64ToBytes(r.data), w: r.w, h: r.h, type: r.mime.includes('png') ? 'png' : 'jpg' })) }));
    const experts = (b.project.experts || []).map(eid => (b.experts || []).find(x => x.id === eid)).filter(Boolean).map(u => {
      const sg = (b.signs || []).find(x => x.userId === u.id);
      return { shortName: u.shortName, signed: !!(sg && sg.signed), signature: sigFromDataUrl(u.signature, u.signatureW, u.signatureH) };
    });
    let dx = { settings: b.settings || {}, project: b.project, round: { n: b.n, comment: b.round ? b.round.comment : '' }, items, experts };
    if ((b.settings || {}).alifbo === 'yangi') dx = ALF.deep(dx);
    await loadScript('vendor/docx.iife.js'); const blob = await DocxGen.build(window.docx, dx);
    downloadBlob(blob, DocxGen.fileName(dx.project, b.n));
  } catch (e) { toast('⚠️ ' + e.message, 4000); }
}
function sigFromDataUrl(s, w, h) { const m = /^data:([^;]+);base64,(.*)$/.exec(s || ''); return m ? { data: b64ToBytes(m[2]), w, h, type: m[1].includes('png') ? 'png' : 'jpg' } : null; }
function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('⬇ Yuklab olindi: ' + name, 3500);
}

// ---------- loyihalar ----------
let _lc = { v: -1, m: {} };
function projectLastChange(p) {
  if (_lc.v !== S.docs.v) { const m = {}; for (const d of S.docs.values()) { const pid = d.data && d.data.projectId; if (pid && (!(pid in m) || d.updatedAt > m[pid])) m[pid] = d.updatedAt; } _lc = { v: S.docs.v, m }; }
  const t = _lc.m[p.id]; return t > p.updatedAt ? t : p.updatedAt;
}
// Ko'p ish bo'lsa — avval 60 tasi chiziladi, pastga tushganda qolganlari qo'shiladi (sahifa qotmasligi uchun)
let PLIM = 60;
function viewProjects() {
  const q = norm(S.search); if (q) PLIM = Math.max(PLIM, 200);
  let list = docs('project').map(p => ({ p, last: projectLastChange(p) })).sort((a, b) => (b.p.data.createdAt || b.p.updatedAt) - (a.p.data.createdAt || a.p.updatedAt));
  if (q) list = list.filter(({ p }) => norm(p.data.name + ' ' + (p.data.short || '') + ' ' + p.data.customer + ' ' + p.data.designOrg + ' ' + (p.data.number || '')).includes(q));
  const all0 = list;
  if (S.filter === 'ready') list = list.filter(({ p }) => p.data.ready);
  if (S.filter === 'work') list = list.filter(({ p }) => !p.data.ready);
  if (S.filter === 'site') { list = list.filter(({ p }) => linkFresh(p)); if (!list.length) { S.filter = 'all'; list = all0; } }
  const NEW = newSet(); const PI = payInfo();
  return `<main>
    <h1>Loyihalar</h1>
    ${arizaBanner()}
    ${isLead() ? '' : (canSeeFin() || ['bosh', 'expert', 'mutaxassis', 'xulosachi'].includes(ROLE())) ? payBanner(PI) : ''}
    <div class="toolbar">
      <input class="inp" placeholder="🔍 Qidirish…" id="projSearch" value="${esc(S.search)}">
      <div class="segs"><button class="btn ${S.filter === 'all' ? 'primary' : ''} sm" data-act="filter" data-f="all">Barchasi</button>
      <button class="btn ${S.filter === 'work' ? 'primary' : ''} sm" data-act="filter" data-f="work">Jarayonda</button>
      <button class="btn ${S.filter === 'ready' ? 'primary' : ''} sm" data-act="filter" data-f="ready">Tayyor</button></div>
    </div>
    ${linesBanner()}${siteBanner()}
    ${!list.length ? `<div class="empty">Loyiha yo‘q.${canCreate() ? ' Yangi loyiha qo‘shish uchun pastdagi <b>+</b> tugmasini bosing.' : ''}</div>` :
    isLead() ? `<div class="plist lead">${list.slice(0, PLIM).map(({ p }) => leadRow(p)).join('')}</div>` : `<div class="plist">${list.slice(0, PLIM).map(({ p, last }) => `
      <div class="prow ${p.data.ready ? 'is-ready' : ''} ${p.data.cancel ? 'cancel' : ''}" data-act="open-project" data-id="${esc(p.id)}" title="${esc(p.data.name)}">
        <span class="pst" title="${p.data.ready ? 'Tayyor' : 'Jarayonda'}"></span>
        <div class="pmain">
          ${cancelBanner(p)}
          <div class="pl1"><span class="pt">${NEW.has(p.id) ? '<span class="newdot">🔔</span>' : ''}${docNo(p)}${esc(p.data.short || p.data.name)}</span>${(t => t ? `<span class="ps" title="${t}">— ${t}</span>` : '')(p.data.short ? esc(p.data.name) : esc(p.data.customer || ''))}</div>
          <div class="pready">${readyAvatars(p)}${seenChip(p)}${siteChip(p)}${xulChip(p)}${(wf => wf.length ? `<span class="xlc linkchip" data-act="wr-open" data-id="${esc(p.id)}" data-i="0" title="Yozilgan xulosa — bosib oling">✍ Xulosa yozildi${((writerDoc(p.id) || {}).data || {}).ready ? ' ✓' : ''}</span>` : '')(writerFiles(p.id))}${canSeeFin() && PI.per[p.id] && PI.per[p.id].paid ? '<span class="flagchip" title="Ishchilarga pul berildi">💸 Pul</span>' : (canSeeFin() && p.data.uploaded && PI.per[p.id] ? '<span class="flagchip warnchip" title="Xulosa olingan, lekin ishchilarga pul berilmagan">💸 Pul berilmagan</span>' : '')}</div>
          <div data-typing-project="${esc(p.id)}"></div>
        </div>
        <div class="pside">
          ${canSeeFin() && getDoc('fin:' + p.id) && Number(getDoc('fin:' + p.id).data.contract) ? (fd0 => `<span class="mypay ctr" title="Shartnoma summasi${fd0.change ? ' · o‘zgardi: ' + esc(fd0.change.reason || '') : ''}">${fd0.change ? struck(fd0.change.prev, fd0.contract) : ''}${fmtSum(fd0.contract)}</span>`)(getDoc('fin:' + p.id).data) : ''}
          ${PI.mine && PI.per[p.id] ? `<span class="mypay ${PI.per[p.id].paid ? 'faded' : ''}" title="${PI.per[p.id].paid ? 'Olgansiz' : 'Shu ishdan olasiz'}${PI.per[p.id].reason ? ' · summa o‘zgardi: ' + esc(PI.per[p.id].reason) : ''}">${struck(PI.per[p.id].prev, PI.per[p.id].amount)}${fmtSum(PI.per[p.id].amount)}${PI.per[p.id].paid ? ' ✓' : ''}</span>${PI.per[p.id].paid && PI.per[p.id].paidAt ? `<span class="paidon">berildi ${dayOf(PI.per[p.id].paidAt)}</span>` : ''}${PI.per[p.id].reason && struck(PI.per[p.id].prev, PI.per[p.id].amount) ? `<span class="chgwhy" title="${esc(PI.per[p.id].reason)}">📉 ${esc(PI.per[p.id].reason)}</span>` : ''}` : ''}
          <span class="pround">${p.data.currentRound || 1}-zam.${p.data.ready ? ' <b class="okmark">✓ Tayyor</b>' : ''}</span>
          <span class="pdate">${fmtDate(last)}</span>
        </div>
      </div>`).join('')}</div>`}
    ${list.length > PLIM ? `<button class="btn pmore" data-act="pmore">▾ Yana ${list.length - PLIM} ta ishni ko‘rsatish</button>` : ''}
  </main>
  ${canCreate() ? '<button class="btn primary fab" data-act="new-project" title="Yangi ish qo‘shish">+</button>' : ''}`;
}

function projectForm(p = {}) {
  const st = settings();
  const experts = S.users.filter(isRemarker);
  const chosen = new Set(p.experts || experts.map(u => u.id));
  const d = new Date(p.date || Date.now()); const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `<form id="projForm">
    <label class="fl">Obyekt nomi *</label><textarea class="inp" name="name" required style="min-height:70px" placeholder="Xorazm viloyati, Xiva tumani, … qurish loyihasi">${esc(p.name || '')}</textarea>
    <label class="fl">Qisqacha nomi (ro‘yxatda ko‘rinadi)</label><input class="inp" name="short" value="${esc(p.short || '')}" placeholder="Masalan: Xiva, mebel sexi">
    <div class="form-grid">
      ${custOn() ? `<div><label class="fl">Loyihachi (ro‘yxatdan o‘tganlar)</label><select class="inp" name="customerId"><option value="">— tanlanmagan —</option>${S.users.filter(u => u.role === 'buyurtmachi' && (u.active !== false || u.id === p.customerId)).sort((a, b) => (a.custNo || 1e9) - (b.custNo || 1e9)).map(u => `<option value="${esc(u.id)}" ${p.customerId === u.id ? 'selected' : ''}>${esc(String(u.custNo || '').padStart(2, '0'))} · ${esc(u.fullName)}</option>`).join('')}</select></div>
      <div><label class="fl">Loyiha tashkiloti (ro‘yxatda bo‘lmasa — qo‘lda)</label><input class="inp" name="designOrg" value="${esc(p.designOrg || '')}"></div>
      <div><label class="fl">Buyurtmachi</label><input class="inp" name="customer" value="${esc(p.customer || '')}"></div>` : `<div><label class="fl">Buyurtmachi</label><input class="inp" name="customer" value="${esc(p.customer || '')}"></div>
      <div><label class="fl">Loyiha tashkiloti</label><input class="inp" name="designOrg" value="${esc(p.designOrg || '')}"></div>`}
      <div><label class="fl">Subloyiha tashkiloti</label><input class="inp" name="subOrg" value="${esc(p.subOrg || '----------')}"></div>
      <div><label class="fl">Ko‘rib chiqilgan bo‘limlar</label><input class="inp" name="reviewed" value="${esc(p.reviewed || 'Barcha hujjatlari')}"></div>
      <div><label class="fl">Xulosa holati</label><input class="inp" name="status" value="${esc(p.status || 'Lokal xulosa')}"></div>
      <div><label class="fl">Hujjat (xulosa) №</label><input class="inp" name="number" value="${esc(p.number || '')}"${custOn() ? ' placeholder="Bo‘sh qolsa: loyihachi tanlangan bo‘lsa avtomatik (001/01)"' : ''}></div>
      <div><label class="fl">Bosh ekspert</label><input class="inp" name="chiefExpert" value="${esc(p.chiefExpert ?? st.chiefExpert ?? '')}"></div>
      <div><label class="fl">Mutaxassis</label><input class="inp" name="specialist" value="${esc(p.specialist ?? st.specialist ?? '')}"></div>
      <div><label class="fl">Bog‘lanish uchun tel.</label><input class="inp" name="phone" value="${esc(p.phone ?? st.phone ?? '')}"></div>
      <div><label class="fl">Sana</label><input class="inp" type="date" name="date" value="${ds}"></div>
    </div>
    <div class="small muted" style="margin-top:10px">🧩 Ekspertlar chastlarga biriktirilganlardan avtomatik qo‘shiladi (Chastlar sahifasi). Ish ichida «🧩 Chastlar bo‘yicha ekspertlar» bo‘limida o‘zgartirish mumkin.</div>
    <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Bekor qilish</button><button class="btn primary">Saqlash</button></div>
  </form>`;
}
function readProjectForm(f) {
  const fd = new FormData(f); const o = {};
  for (const k of ['name', 'short', 'customer', 'designOrg', 'subOrg', 'reviewed', 'status', 'number', 'chiefExpert', 'specialist', 'phone', 'customerId']) o[k] = String(fd.get(k) || '').trim();
  // ro'yxatdagi loyihachi tanlansa: nomi o'shandan, raqam bo'sh bo'lsa — avtomatik
  if (!custOn() || !f.elements.customerId) delete o.customerId;
  if (o.customerId) { const c = userById(o.customerId); if (c) o.designOrg = c.fullName; if (!o.number) o.number = nextWorkNo(o.customerId); }
  o.date = fd.get('date') ? new Date(fd.get('date') + 'T12:00:00').getTime() : Date.now();
  return o;
}
function openProjectModal(existing) {
  const ov = modal(`<h2>${existing ? 'Loyiha ma’lumotlari' : 'Yangi loyiha'}</h2>${projectForm(existing ? existing.data : {})}`);
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  ov.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const o = readProjectForm(e.target);
    if (custOn() && o.number && /^\d+\s*\/\s*\d+$/.test(o.number) && noTaken(o.number, existing && existing.id)) return toast(`⚠️ № ${o.number} raqami boshqa ishga berilgan. Bo‘sh raqam: ${nextWorkNo(o.customerId)}`, 6000);
    if (existing) {
      const was = (getDoc(existing.id) || existing).data;
      // eski ishga loyihachi biriktirilsa — ish darhol qabul qilingan bo'ladi (aks holda ariza deb yashirinib qoladi)
      if (o.customerId && !was.qabul) o.qabul = { at: Date.now(), by: S.user.id, byName: S.user.shortName };
      await saveDoc('project', existing.id, { ...was, ...o, updatedBy: S.user.id, updatedByName: S.user.shortName }); }
    else {
      const id = nid('p'); const now = Date.now();
      // chastlarga biriktirilgan (standart) ekspertlar shu ishga qotiriladi; ishning ekspertlari — ularning yig'indisi
      const asg = sections().map(sc => ({ sid: sc.id, c: secDefAt(sc.id, now).filter(x => userById(x)) })).filter(x => x.c.length);
      const experts = [...new Set(asg.flatMap(x => x.c))];
      if (!o.customerId) delete o.customerId;
      if (o.customerId && custOn()) o.qabul = { at: now, by: S.user.id, byName: S.user.shortName };   // xodim qo'shgan ish — darhol qabul qilingan
      await saveDoc('project', id, { ...o, experts, currentRound: 1, ready: false, createdBy: S.user.id, createdByName: S.user.shortName, createdAt: now, updatedBy: S.user.id, updatedByName: S.user.shortName });
      await saveDoc('round', `${id}:r1`, { projectId: id, n: 1, comment: '', createdAt: now, closed: false });
      for (const x of asg) await saveDoc('secas', `sa:${id}:${x.sid}`, { projectId: id, sectionId: x.sid, cands: x.c, owner: null, none: {}, by: S.user.shortName, at: now });
      if (!experts.length) toast('⚠️ Chastlarga hali ekspert biriktirilmagan — «🧩 Chastlar» sahifasida belgilang', 7000);
      scheduleSync(300);
      ov.remove(); go({ view: 'project', projectId: id, roundView: null }); return;
    }
    ov.remove(); render();
  };
}

// ---------- bitta loyiha ----------
function viewProject() {
  const p = getDoc(S.projectId);
  if (!p) return `<main><button class="btn" data-act="back">← Loyihalar</button><div class="empty">Loyiha topilmadi (o‘chirilgan bo‘lishi mumkin)</div></main>`;
  const cur = p.data.currentRound || 1;
  const n = S.roundView || cur;
  const isCur = n === cur;
  const items = itemsOf(p.id, n);
  const rd = roundDoc(p.id, n);
  const secCount = {}; items.forEach(i => { secCount[i.data.sectionId] = (secCount[i.data.sectionId] || 0) + 1; });
  const xCount = items.filter(i => i.data.status === 'x').length;
  const okCount = items.filter(i => i.data.status === 'ok').length;
  const expertIds = p.data.experts || [];
  return `<main class="${p.data.cancel ? 'is-cancel' : ''}">
    ${cancelBanner(p, 'big')}
    ${custInfoHtml(p)}
    <div class="phead2">
      <div class="ptitle">
        <h1>${docNo(p)}${esc(p.data.short || p.data.name)}</h1>
        <div class="psub" title="${esc(p.data.name)}">${p.data.short ? esc(p.data.name) + ' · ' : ''}${esc(p.data.customer || '')}</div>
        <div class="psub">🕓 ${fmtDate(projectLastChange(p))}${p.data.updatedByName ? ' · ' + esc(p.data.updatedByName) : ''}</div>
        <div data-typing-project="${esc(p.id)}"></div>
      </div>
      <div class="pbtns">
        ${canCreate() ? '<button class="btn sm" data-act="edit-project" title="Loyiha ma’lumotlari">✏️</button>' : ''}
        ${canSeeFin() ? `<button class="btn sm" data-act="go-work" title="Shartnoma va pul taqsimoti">💰</button>` : ''}
        <button class="btn sm" data-act="word" data-n="${n}" title="Word yuklab olish">⬇ Word</button>
        ${(() => {
          const st = readyState(p); const mine = (p.data.experts || []).includes(S.user.id);
          const me = mine ? !!(readyDoc(p.id, cur, S.user.id) || { data: {} }).data.ready : false;
          let h = '';
          if (mine && isCur) h += me ? `<button class="btn sm green" data-act="my-ready" title="Bosib bekor qilish">✓ Men tayyorman</button>` : (t => `<button class="btn sm ${t ? 'soft-dis' : ''}" data-act="my-ready" title="${t ? esc('Hali bajarilmagan chastlar: ' + mySecsTodo(p).map(s => s.data.name).join(', ')) : 'Siz o‘z qismingizni tugatdingizmi?'}">${t ? '🔒 ' : ''}Men tayyorman</button>`)(mySecsTodo(p).length);
          if (canForceReady() && isCur && custOn() && p.data.customerId && p.data.qabul) { const sn = (p.data.custSent || {})[cur]; h += sn ? `<button class="btn sm green" data-act="cust-send" title="${esc('Yuborilgan: ' + fmtDate(sn.at) + ' · ' + (sn.by || '') + ' — bosib bekor qilish')}">📤 Loyihachiga yuborilgan ✓</button>` : `<button class="btn sm primary" data-act="cust-send" title="Zamechaniyalarni loyihachiga ochish">📤 Loyihachiga yuborish</button>`; }
          else if (canForceReady() && isCur) h += st.forced ? `<button class="btn sm green" data-act="force-ready" title="Bosh ekspert tasdig‘ini bekor qilish">★ Tasdiqlangan</button>` : (!st.all ? `<button class="btn sm" data-act="force-ready" title="Hamma ekspertni kutmasdan tayyor deb tasdiqlash">★ Tasdiqlash</button>` : '');
          return h;
        })()}
      </div>
    </div>
    ${custOn() && p.data.customerId && p.data.qabul ? `<div class="small ${(p.data.custSent || {})[n] ? '' : 'muted'}" style="margin:4px 2px">${(p.data.custSent || {})[n] ? `📤 ${n}-zamechaniya loyihachiga yuborilgan: ${fmtDate(p.data.custSent[n].at)}${p.data.custSent[n].by ? ' · ' + esc(p.data.custSent[n].by) : ''}` : `🔒 ${n}-zamechaniya loyihachiga hali yuborilmagan — bosh ekspert «📤 Loyihachiga yuborish» ni bosadi`}</div>` : ''}
    <div class="readybar ${p.data.ready ? 'done' : ''}">
      ${p.data.ready ? `<b>✓ Zamechaniya tayyor</b><span class="small">${readyState(p).forced && !readyState(p).all ? 'Bosh ekspert tasdiqladi' : 'Hamma ekspert tayyor'} · parolsiz ham yuklab olish mumkin</span>` : `<b>Jarayonda</b><span class="small">${readyState(p).list.filter(x => x.on).length} / ${readyState(p).list.length} ekspert tayyor</span>`}
      <span class="grow"></span>${readyAvatars(p, 26)}
    </div>
    <div class="rounds2">${Array.from({ length: cur }, (_, i) => i + 1).map(k => `<span class="rtab ${k === n ? 'on' : ''}" data-act="round" data-n="${k}" title="${k === cur ? 'Hozirgi' : 'Eski — faqat ko‘rish'}">${k}-zam.${k === cur ? ' ✍️' : ''}</span>`).join('')}
      ${!isCur ? '<span class="small muted">👁 eski — faqat ko‘rish</span>' : ''}
      ${isCur && cur > 1 && S.user.role === 'admin' ? `<button class="btn ghost sm" data-act="undo-round" title="${cur}-zamechaniyani bekor qilib, ${cur - 1}-sini tiklash">↩ ${cur}-zam. bekor qilish</button>` : ''}
    </div>

    <h2 style="margin:6px 0 8px">Bo‘limlar</h2>
    ${items.length ? `<div class="small muted" style="margin:-4px 0 10px">Jami ${items.length} ta · ✓ ${okCount} tuzatilgan · ✗ ${xCount} tuzatilmagan</div>` : ''}
    ${(() => { if (!isCur) return ''; const todo = mySecsTodo(p).length; const any = sections().some(s => secOwner(p.id, s.id) === S.user.id || (!secOwner(p.id, s.id) && secCands(p.id, s.id).includes(S.user.id)));
      return any ? `<div class="mysec-hint">${todo ? `📌 Sizga biriktirilgan chastlar to‘qroq rangda. Yana <b>${todo} ta</b> chastga zamechaniya bering yoki ichiga kirib «Zamechaniya yo‘q» bosing.` : '📌 Sizga biriktirilgan chastlarning hammasi bajarilgan ✓'}</div>` : ''; })()}
    <div class="slist">${sections().map((s, i) => {
      const its = items.filter(x => x.data.sectionId === s.id);
      const ok = its.filter(x => x.data.status === 'ok').length, xx = its.filter(x => x.data.status === 'x').length;
      if (!isCur && !its.length) return '';
      const own = secOwner(p.id, s.id) === S.user.id; const cand = !own && !secOwner(p.id, s.id) && secCands(p.id, s.id).includes(S.user.id); const dn = own && isCur ? secDone(p, s.id, S.user.id) : '';
      // zamechaniya berilgan — sariq; «Zamechaniya yo'q» deb belgilangan — yashil
      const noneMark = !its.length && !!(((secAs(p.id, s.id) || {}).data || {}).none || {})[n];
      return `<div class="srow ${xx ? 'has-x' : ''} ${own || cand ? 'my' : ''} ${dn ? 'dn' : ''} ${dn === 'items' ? 'dn-y' : ''}" data-act="open-section" data-id="${esc(s.id)}">
        <span class="sno">${i + 1}</span>
        <span class="grow"><b>${esc(s.data.name)}</b>${own ? ' <span class="mytag">👤 Sizniki</span>' : ''}${cand && isCur ? ' <span class="tagw">✋ qabul qiling</span>' : ''}<span class="tp" data-typing-section="${esc(s.id)}"></span></span>
        ${own && isCur ? `<span class="mst ${dn === 'items' ? 'y' : ''}" title="${dn === 'items' ? 'Zamechaniya berilgan' : dn === 'none' ? 'Zamechaniya yo‘q deb belgilangan' : 'Hali bajarilmagan'}">${dn === 'items' ? '✓' : dn === 'none' ? '∅' : '<i class="waitdot"></i>'}</span>` : ''}
        ${(o => o ? `<span class="sown" title="Mas’ul: ${esc((userById(o) || {}).fullName || '')}">${avaHtml(userById(o) || { shortName: '?' }, 20)}</span>` : (c => c.length ? `<span class="sown cand" title="Qabul qilinishi kutilmoqda">${c.map(id => avaHtml(userById(id) || { shortName: '?' }, 18)).join('')}</span>` : '')(secCands(p.id, s.id)))(secOwner(p.id, s.id))}
        ${its.length ? `<span class="scnt">${its.length}</span>${ok ? `<span class="sok">✓${ok}</span>` : ''}${xx ? `<span class="sx">✗${xx}</span>` : ''}<span class="dot y" title="Zamechaniya berilgan"></span>` : noneMark ? '<span class="dot g" title="Zamechaniya yo‘q deb belgilangan"></span>' : ''}
        <span class="arr">›</span></div>`;
    }).join('') || '<div class="empty" style="padding:24px">Bu bosqichda zamechaniya berilmagan</div>'}</div>

    <div class="panel card">
      <h2>Izoh</h2>
      <div class="small muted" style="margin-bottom:8px">Word faylda zamechaniyalardan keyin nozik, kursiv va kichik shriftda chiqadi.</div>
      <textarea class="inp" id="roundComment" ${isCur && !(p.data.ready && S.user.role !== 'admin') ? '' : 'readonly'} placeholder="Izoh yozing…">${esc(rd ? rd.data.comment : '')}</textarea>
    </div>

    <div class="panel card">
      <h2>Ekspertlar va imzo</h2>
      <div class="small muted" style="margin-bottom:10px">Belgi qo‘yilsa, Word oxirida ekspert ismi yoniga imzosi chiqadi. Har bir ekspert faqat o‘z imzosini qo‘yadi.</div>
      <div class="experts">${expertIds.map(id => {
        const u = userById(id); if (!u) return '';
        const sg = getDoc(`sign:${p.id}:${id}`); const on = sg && sg.data.signed;
        const mine = id === S.user.id || S.user.role === 'admin';
        return `<div class="exp"><div class="check ${on ? 'on' : ''} ${mine ? '' : 'dis'}" ${mine ? `data-act="sign" data-uid="${esc(id)}"` : ''}>${on ? '✓' : ''}</div>
          ${avaHtml(u, 34)}<b class="grow">${esc(u.fullName)} <span class="muted small">(${esc(u.shortName)})</span></b>
          ${u.signature ? `<img class="sig-img" src="${u.signature}">` : (id === S.user.id ? `<button class="btn sm" data-act="profile">Imzo rasmini qo‘shish</button>` : '<span class="small muted">imzo rasmi yo‘q</span>')}
        </div>`;
      }).join('') || '<span class="muted small">Ekspert tanlanmagan — “Ma’lumotlar” orqali tanlang</span>'}</div>
    </div>

    ${isCur ? `<div class="actions bottom-acts">
      ${canDeleteProject(p) ? '<button class="btn ghost sm del-link" data-act="delete-project" title="Loyihani butunlay o‘chirish">🗑 O‘chirish</button>' : ''}
      <div class="grow"></div>
      ${canNewRound() ? `<button class="btn primary" data-act="next-round">🔁 Qayta zamechaniya berish (${cur + 1}-zam.)</button>` : ''}
    </div>` : ''}
  </main>`;
}
function itemHtml(it, i, secName, isCur) {
  const d = it.data; const st = d.status;
  return `<div class="item ${st === 'x' ? 'x' : st === 'ok' ? 'ok' : ''}">
    <div class="no">${i + 1}</div>
    <div class="grow">
      <div class="txt">${esc(d.text)}</div>
      ${(d.images || []).length ? `<div class="thumbs">${d.images.map(id => `<div class="th"><img data-img="${esc(id)}" data-act="zoom"></div>`).join('')}</div>` : ''}
      <div class="meta"><span class="sectag">${esc(secName[d.sectionId] || 'Bo‘lim')}</span><span>✍️ ${esc(d.authorName || '')}</span>${d.fromRound ? `<span>↩ ${d.fromRound}-zamechaniyadan o‘tgan</span>` : ''}
        <button class="btn ghost sm" data-act="copy" data-id="${esc(it.id)}">📋 Nusxa olish</button></div>
    </div>
    <div class="rv">
      <button class="btn ${st === 'ok' ? 'on-ok' : ''}" ${isCur && canMark(it) ? `data-act="status" data-s="ok" data-id="${esc(it.id)}"` : 'disabled'} title="${esc(markTip(it, 'Tuzatilgan'))}">✓</button>
      <button class="btn ${st === 'x' ? 'on-x' : ''}" ${isCur && canMark(it) ? `data-act="status" data-s="x" data-id="${esc(it.id)}"` : 'disabled'} title="${esc(markTip(it, 'Tuzatilmagan'))}">✗</button>
    </div>
  </div>`;
}

async function nextRound() {
  const p = getDoc(S.projectId); const cur = p.data.currentRound || 1;
  const xs = itemsOf(p.id, cur).filter(i => i.data.status === 'x');
  const msg = xs.length ? `${xs.length} ta tuzatilmagan (✗) zamechaniya ${cur + 1}-zamechaniyaga o‘tkaziladi. Davom etilsinmi?`
    : `✗ belgilangan zamechaniya yo‘q. Baribir ${cur + 1}-zamechaniya ochilsinmi?`;
  if (!await confirmBox(msg, `${cur + 1}-zamechaniyani ochish`)) return;
  const n = cur + 1; let k = 0;
  for (const it of xs) {
    await saveDoc('item', nid('i'), { ...it.data, round: n, status: null, fromItemId: it.id, fromRound: it.data.fromRound || cur, order: Date.now() + (k++) });
  }
  const rd = roundDoc(p.id, cur);
  if (rd) await saveDoc('round', rd.id, { ...rd.data, closed: true, closedAt: Date.now() });
  await saveDoc('round', `${p.id}:r${n}`, { projectId: p.id, n, comment: '', createdAt: Date.now(), closed: false, prevReady: !!p.data.ready, prevReadyAt: p.data.readyAt || null, prevForced: !!p.data.forcedReady });
  await saveDoc('project', p.id, { ...p.data, currentRound: n, ready: false, readyAt: null, forcedReady: false, updatedBy: S.user.id, updatedByName: S.user.shortName });
  S.roundView = null; render(); toast(`${n}-zamechaniya ochildi`);
}


// Admin: oxirgi ochilgan zamechaniyani bekor qilib, oldingisini qayta tiklash
async function undoRound() {
  const p = getDoc(S.projectId); const cur = p.data.currentRound || 1; if (cur < 2 || S.user.role !== 'admin') return;
  const its = itemsOf(p.id, cur);
  if (!await confirmBox(`${cur}-zamechaniya bekor qilinsinmi? Undagi ${its.length} ta zamechaniya o‘chadi va ${cur - 1}-zamechaniya avvalgi holiga qaytadi.`, `${cur}-zamechaniyani bekor qilish`, true)) return;
  for (const it of its) await saveDoc('item', it.id, it.data, true);
  const rNew = roundDoc(p.id, cur);
  if (rNew) await saveDoc('round', rNew.id, rNew.data, true);
  const rPrev = roundDoc(p.id, cur - 1);
  if (rPrev) await saveDoc('round', rPrev.id, { ...rPrev.data, closed: false, closedAt: null });
  const cs = { ...(p.data.custSent || {}) }; delete cs[cur];   // bekor qilingan bosqich qayta ochilsa, loyihachiga o'zi ochilib qolmasin
  await saveDoc('project', p.id, { ...p.data, custSent: cs, currentRound: cur - 1, forcedReady: rNew ? !!rNew.data.prevForced : !!p.data.forcedReady, ready: rNew ? !!rNew.data.prevReady : true, readyAt: rNew ? rNew.data.prevReadyAt || null : p.data.readyAt || null, updatedBy: S.user.id, updatedByName: S.user.shortName });
  S.roundView = null; render(); toast(`${cur - 1}-zamechaniya qayta tiklandi`);
}
// Loyihani o'chirish: admin yoki loyihani yaratgan ekspert (boshqa ekspert hali o'zgartirish kiritmagan bo'lsa)
function canDeleteProject(p) {
  if (S.user.role === 'admin') return true;
  if (p.data.createdBy !== S.user.id) return false;
  if (p.data.updatedBy && p.data.updatedBy !== S.user.id) return false;
  const me = S.user.shortName;
  for (const d of S.docs.values()) {
    if (d.deleted || !d.data || d.data.projectId !== p.id) continue;
    if (d.kind === 'item' && (d.data.authorId !== S.user.id || (d.data.editedBy && d.data.editedBy !== me) || (d.data.checkedBy && d.data.checkedBy !== me))) return false;
    if (d.kind === 'sign' && d.data.userId !== S.user.id && d.data.signed) return false;
  }
  return true;
}

// ---------- bo'lim oynasi (zamechaniya berish) ----------
let SM = null; // {sectionId, pending:[imgRec], allTpl:false, q:''}
function openSection(sectionId, fromHistory) {
  if (!fromHistory) { try { history.pushState({ ...navState(), section: sectionId }, ''); } catch (e) {} }
  const p = getDoc(S.projectId); const cur = p.data.currentRound || 1;
  const n = S.roundView || cur;
  SM = { sectionId, pending: [], allTpl: false, q: '', editing: null, round: n, readOnly: n !== cur };
  const ov = modal(`<div id="sm"></div><div class="mresize" title="Tortib oynani kattalashtiring / kichraytiring">⋯</div>`, 'wide');
  ov.id = 'smov';
  const md = ov.querySelector('.modal'); try { const h = +LS.getItem('zamSmH'); if (h > 300) md.style.height = Math.min(h, innerHeight - 40) + 'px'; } catch (e) {}
  ov.querySelector('.mresize').addEventListener('pointerdown', e => {
    e.preventDefault(); const y0 = e.clientY, h0 = md.getBoundingClientRect().height; const top0 = md.getBoundingClientRect().top;
    const mv = ev => { const h = Math.max(320, Math.min(innerHeight - 40, h0 + (ev.clientY - y0) * (top0 > 10 ? 2 : 1))); md.style.height = h + 'px'; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); try { LS.setItem('zamSmH', Math.round(md.getBoundingClientRect().height)); } catch (e) {} };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
  refreshSectionModal(true);
}
function refreshSectionModal(first) {
  const box = $('#sm'); if (!box || !SM) return;
  const p = getDoc(S.projectId); if (!p) return;
  const keep = first ? null : { text: ($('#newText') || {}).value, sel: ($('#newText') || {}).selectionStart, q: ($('#tplSearch') || {}).value, focus: document.activeElement && document.activeElement.id, scroll: ($('.mright') || {}).scrollTop, lscroll: ($('.mleft') || {}).scrollTop, bscroll: ($('.mbody') || {}).scrollTop, edit: ($('#editText') || {}).value };
  const sec = getDoc(SM.sectionId);
  const n = SM.round; const RO = SM.readOnly;
  const LOCK = !RO && p.data.ready && S.user.role !== 'admin';
  const OWN = secOwner(p.id, SM.sectionId), CND = secCands(p.id, SM.sectionId);
  const NOTMINE = !RO && S.user.role !== 'admin' && CND.length > 0 && OWN !== S.user.id;   // chast boshqa ekspertga biriktirilgan
  const ED = !RO && !LOCK && !NOTMINE; // tahrirlash mumkinmi
  const items = itemsOf(p.id, n).filter(i => i.data.sectionId === SM.sectionId);
  const anyMark = itemsOf(p.id, n).some(i => i.data.status);
  const MARKS = RO ? anyMark : (p.data.ready || anyMark);
  if (keep && keep.q != null) SM.q = keep.q;
  box.style.display = 'contents';
  box.innerHTML = `
    <div class="mhead"><div class="grow"><h2 style="margin:0">${esc(sec ? sec.data.name : '')}</h2><div class="small muted">${esc(p.data.name).slice(0, 120)} · <b>${n}-zamechaniya</b>${RO ? ' · faqat ko‘rish' : ''}${NOTMINE ? (CND.includes(S.user.id) && !OWN ? ' · ✋ avval «Men qabul qildim» ni bosing' : ` · ✍ bu chastga faqat ${esc((userById(OWN || CND[0]) || {}).shortName || '')} yozadi — siz eslatma qoldirishingiz mumkin`) : ''}${LOCK ? ' · 🔒 Tayyor' : ''}</div></div>
      <span class="tp" data-typing-section="${esc(SM.sectionId)}" style="color:var(--accent);font-size:13px"></span>
      <button class="btn green" data-act="sm-close" title="Zamechaniyalar saqlangan — bo‘limdan chiqish"><span style="font-size:18px">✓</span><span class="lbl">Saqlash va chiqish</span></button></div>
    ${secBarHtml(p, RO)}${normBarHtml(p, RO || !ED)}
    <div class="mbody ${ED ? '' : 'ro'}">
      <div class="mleft">
        <h2 style="font-size:15px">Berilgan zamechaniyalar (${items.length})</h2>
        ${LOCK ? '<div class="lockmsg">🔒 Bu ish «Tayyor». Zamechaniyalarni o‘zgartirish faqat admin uchun. Siz faqat o‘zingiz bergan zamechaniyalarga ✓/✗ belgilay olasiz.</div>' : ''}
        ${items.length && !RO ? (MARKS ? '<div class="small muted" style="margin:-6px 0 10px">Loyihachi tuzatib qaytarganda: tuzatilgan — ✓, tuzatilmagan — ✗. Har kim faqat o‘zi bergan zamechaniyani tekshiradi.</div>' : '<div class="small muted" style="margin:-6px 0 10px">✓/✗ belgilari zamechaniya «Tayyor» deb belgilangandan keyin chiqadi.</div>') : ''}
        <div class="items">${items.map((it, i) => SM.editing === it.id ? `
          <div class="item"><div class="no">${i + 1}</div><div class="grow">
            <textarea class="inp" id="editText">${esc(keep && keep.edit != null ? keep.edit : it.data.text)}</textarea>
            ${(it.data.images || []).length ? `<div class="thumbs">${it.data.images.map(id => `<div class="th"><img data-img="${esc(id)}"><b data-act="rm-item-img" data-id="${esc(it.id)}" data-img-id="${esc(id)}">×</b></div>`).join('')}</div>` : ''}
            <div class="drop-hint">Rasm qo‘shish: nusxa olib shu yerga Ctrl+V bosing</div>
            <div class="row" style="margin-top:8px"><button class="btn primary sm" data-act="save-edit" data-id="${esc(it.id)}">Saqlash</button><button class="btn sm" data-act="cancel-edit">Bekor</button></div>
          </div></div>` : `
          <div class="item ${it.data.status === 'x' ? 'x' : it.data.status === 'ok' ? 'ok' : ''}" data-item="${esc(it.id)}"><div class="no ${ED && items.length > 1 ? 'drag' : ''}" ${ED && items.length > 1 ? 'title="Bosib turib yuqoriga/pastga suring"' : ''}>${ED && items.length > 1 ? '<span class="grip">⋮⋮</span>' : ''}<span class="num">${i + 1}</span></div><div class="grow">
            <div class="txt">${esc(it.data.text)}</div>
            ${(it.data.images || []).length ? `<div class="thumbs">${it.data.images.map(id => `<div class="th"><img data-img="${esc(id)}" data-act="zoom"></div>`).join('')}</div>` : ''}
            <div class="meta"><span class="author">${avaHtml(userById(it.data.authorId) || { shortName: it.data.authorName }, 20)} ${esc(it.data.authorName || '')}</span>${it.data.fromRound ? `<span>↩ ${it.data.fromRound}-zamechaniyadan</span>` : ''}
              <button class="btn ghost sm" data-act="copy" data-id="${esc(it.id)}">📋</button>
              ${!ED ? '' : `<button class="btn ghost sm" data-act="edit-item" data-id="${esc(it.id)}">✏️</button>
              <button class="btn ghost sm" data-act="del-item" data-id="${esc(it.id)}">🗑</button>`}</div>
          </div>
          ${MARKS ? `<div class="rv">
            <button class="btn ${it.data.status === 'ok' ? 'on-ok' : ''}" ${RO || !canMark(it) ? 'disabled' : `data-act="status" data-s="ok" data-id="${esc(it.id)}"`} title="${esc(markTip(it, 'Tuzatilgan'))}">✓</button>
            <button class="btn ${it.data.status === 'x' ? 'on-x' : ''}" ${RO || !canMark(it) ? 'disabled' : `data-act="status" data-s="x" data-id="${esc(it.id)}"`} title="${esc(markTip(it, 'Tuzatilmagan'))}">✗</button>
          </div>` : ''}</div>          `).join('') || '<div class="muted small">Hali yo‘q</div>'}</div>

        ${!ED ? '' : `<div class="composer">
          <b>Yangi zamechaniya</b>
          <textarea class="inp edit-area" id="newText" placeholder="Zamechaniya matnini yozing yoki o‘ngdagi ro‘yxatdan tanlang…" style="min-height:130px">${esc(keep && keep.text != null ? keep.text : '')}</textarea>
          <div class="thumbs" id="pendThumbs">${SM.pending.map((r, i) => `<div class="th"><img src="${imgSrc(r)}"><b data-act="rm-pending" data-i="${i}">×</b></div>`).join('')}</div>
          <div class="drop-hint">📷 Rasm qo‘shish: rasmni nusxalab (Screenshot, Ctrl+C) matn maydoniga <b>Ctrl+V</b> bosing — Word’da zamechaniya tagida chiqadi.</div>
          <div class="row" style="margin-top:10px"><div class="small muted grow">Muallif: <b>${esc(S.user.shortName)}</b></div>${micBtnHtml()}<button class="btn primary" data-act="add-item">➕ Qo‘shish</button></div>
          <div class="mic-status small" id="micStatus">${MIC && MIC.on ? micStatusText() : ''}</div>
        </div>`}
      </div>
      ${!ED ? '' : `<div class="mright">
        <b>Oldingi zamechaniyalar</b>
        <div class="small muted" style="margin:2px 0 10px">Bosilsa matn maydoniga qo‘yiladi, keyin tahrirlab qo‘shasiz.</div>
        <input class="inp" id="tplSearch" placeholder="🔍 Qidirish…" value="${esc(keep && keep.q != null ? keep.q : SM.q)}">
        <label class="small" style="display:block;margin:10px 2px"><input type="checkbox" data-act="tpl-all" ${SM.allTpl ? 'checked' : ''}> Barcha bo‘limlardan ko‘rsatish</label>
        <div id="tplList">${tplListHtml()}</div>
      </div>`}
    </div>`;
  hydrateImages(box); updatePresence();
  if (keep) {
    if ($('.mright')) $('.mright').scrollTop = keep.scroll || 0;
    if ($('.mleft')) $('.mleft').scrollTop = keep.lscroll || 0;
    if ($('.mbody')) $('.mbody').scrollTop = keep.bscroll || 0;
    if (keep.focus && $('#' + keep.focus)) { const el = $('#' + keep.focus); el.focus({ preventScroll: true }); if (keep.focus === 'newText' && keep.sel != null) el.setSelectionRange(keep.sel, keep.sel); }
  } else setTimeout(() => { const el = SM && SM.editing ? $('#editText') : $('#newText'); if (el) { el.focus(); if (el.id === 'editText') { const L = el.value.length; el.setSelectionRange(L, L); el.scrollIntoView({ block: 'center' }); } } }, 50);
}
function tplListHtml() {
  const q = norm(SM.q || '');
  let tpls = docs('template').filter(t => SM.allTpl || t.data.sectionId === SM.sectionId);
  if (q) tpls = tpls.filter(t => norm(t.data.text).includes(q));
  tpls.sort((a, b) => (b.data.uses || 0) - (a.data.uses || 0) || (b.data.createdAt || 0) - (a.data.createdAt || 0));
  const secName = Object.fromEntries(sections().map(s => [s.id, s.data.name]));
  return tpls.slice(0, 300).map(t => `<div class="tpl" data-act="use-tpl" data-id="${esc(t.id)}">${esc(t.data.text)}<span class="by">${SM.allTpl ? esc(secName[t.data.sectionId] || '') + ' · ' : ''}${esc(t.data.authorName || '')}</span>${S.user.role === 'admin' || t.data.authorId === S.user.id ? `<span class="del" data-act="del-tpl" data-id="${esc(t.id)}" title="Ro‘yxatdan o‘chirish">✕</span>` : ''}</div>`).join('') || '<div class="muted small">Topilmadi</div>';
}
async function addItem() {
  stopMic();
  const ta = $('#newText'); const text = ta.value.trim();
  if (!text && !SM.pending.length) { toast('Zamechaniya matnini yozing'); return; }
  const p = getDoc(S.projectId); const n = p.data.currentRound || 1;
  // zamechaniya yozgan ekspert ishning ekspertlari qatoriga qo'shiladi («Men tayyorman» va Word imzosi uchun)
  if (isRemarker(S.user) && !(p.data.experts || []).includes(S.user.id)) await saveDoc('project', p.id, { ...p.data, experts: [...(p.data.experts || []), S.user.id] });
  await saveDoc('item', nid('i'), { projectId: p.id, round: n, sectionId: SM.sectionId, text, images: SM.pending.map(r => r.id), authorId: S.user.id, authorName: S.user.shortName, createdAt: Date.now(), order: Date.now(), status: null });
  // keyingi safar uchun ro'yxatga qo'shish (takrorlanmasa)
  if (text.length > 10) {
    const k = norm(text);
    const same = docs('template').find(t => norm(t.data.text) === k);
    if (same) await saveDoc('template', same.id, { ...same.data, uses: (same.data.uses || 0) + 1 });
    else await saveDoc('template', nid('t'), { sectionId: SM.sectionId, text, authorId: S.user.id, authorName: S.user.shortName, createdAt: Date.now(), uses: 1 });
  }
  await touchProject(p.id);
  SM.pending = []; ta.value = '';
  refreshSectionModal(); $('#newText').value = ''; toast('Qo‘shildi');
  const cmp = $('.composer'); if (cmp) cmp.scrollIntoView({ block: 'nearest' });
}

// ---------- Word (lokal yasash — offline ham ishlaydi) ----------
function b64ToBytes(b64) { const s = atob(b64); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
async function makeWord(n, pid) {
  const p = getDoc(pid || S.projectId); if (!p) return;
  toast('Word tayyorlanmoqda…');
  try {
    const items = []; const sn = Object.fromEntries(docs('section').map(x => [x.id, x.data.name]));
    for (const it of itemsOf(p.id, n)) {
      const images = [];
      for (const id of it.data.images || []) { const r = await getImage(id); if (r) images.push({ data: b64ToBytes(r.data), w: r.w, h: r.h, type: r.mime.includes('png') ? 'png' : 'jpg' }); }
      items.push({ section: it.data.sectionId, title: sn[it.data.sectionId] || '', text: it.data.text, images });
    }
    const experts = (p.data.experts || []).map(id => userById(id)).filter(Boolean).map(u => {
      const sg = getDoc(`sign:${p.id}:${u.id}`);
      return { shortName: u.shortName, signed: !!(sg && sg.data.signed), signature: sigFromDataUrl(u.signature, u.signatureW, u.signatureH) };
    });
    const rd = roundDoc(p.id, n);
    let dx = { settings: settings(), project: p.data, round: { n, comment: rd ? rd.data.comment : '' }, items, experts };
    if (ALF.on()) dx = ALF.deep(dx);
    await loadScript('vendor/docx.iife.js'); const blob = await DocxGen.build(window.docx, dx);
    downloadBlob(blob, DocxGen.fileName(dx.project, n));
  } catch (e) { console.error(e); toast('⚠️ Word yasashda xato: ' + e.message, 5000); }
}

// loyihachiga zamechaniya PDF holatda beriladi (ko'rinishi Word bilan bir xil)
async function makePdf(n, pid) {
  const p = getDoc(pid || S.projectId); if (!p) return;
  toast('PDF tayyorlanmoqda…');
  try {
    if (isCust() && (p.data.experts || []).some(id => !userById(id))) await loadUsers();
    const items = []; const sn = Object.fromEntries(docs('section').map(x => [x.id, x.data.name]));
    for (const it of itemsOf(p.id, n)) {
      const images = [];
      for (const id of it.data.images || []) { const r = await getImage(id); if (r) images.push({ src: `data:${r.mime || 'image/jpeg'};base64,${r.data}`, w: r.w, h: r.h }); }
      items.push({ section: it.data.sectionId, title: sn[it.data.sectionId] || '', text: it.data.text, images });
    }
    const experts = (p.data.experts || []).map(id => userById(id)).filter(Boolean).map(u => {
      const sg = getDoc(`sign:${p.id}:${u.id}`);
      return { shortName: u.shortName, signed: !!(sg && sg.data.signed), signature: u.signature ? { src: u.signature, w: u.signatureW, h: u.signatureH } : null };
    });
    const rd = roundDoc(p.id, n);
    let dx = { settings: settings(), project: p.data, round: { n, comment: rd ? rd.data.comment : '' }, items, experts };
    if (ALF.on()) dx = ALF.deep(dx);
    await loadScript('vendor/pdfmake.min.js'); await loadScript('vendor/pdffonts.js'); await loadScript('pdfgen.js');
    const def = await PdfGen.build(dx);
    const blob = await new Promise((res, rej) => { try { pdfMake.createPdf(def).getBlob(res); } catch (e) { rej(e); } });
    downloadBlob(blob, PdfGen.fileName(dx.project, n));
  } catch (e) { console.error(e); toast('⚠️ PDF yasashda xato: ' + e.message, 5000); }
}

// ---------- admin ----------
function viewAdmin() {
  const t = S.adminTab;
  const tabs = [['experts', '👥 Ekspertlar'], ['tpls', '📚 Zamechaniyalar bazasi'], ['sections', '🧩 Bo‘limlar'], ['org', '🏢 Tashkilot'], ['trash', '🗑 O‘chirilganlar']];
  let body = '';
  if (t === 'experts') body = `
    <div class="card"><h2>Yangi ekspert qo‘shish</h2>
      <form id="userForm" class="form-grid">
        <div><label class="fl">F.I.Sh. *</label><input class="inp" name="fullName" required placeholder="Matsapayev Otabek"></div>
        <div><label class="fl">Qisqa nomi (Word’da chiqadi)</label><input class="inp" name="shortName" placeholder="Matsapayev.O."></div>
        <div><label class="fl">Login *</label><input class="inp" name="login" required autocomplete="off"></div>
        <div><label class="fl">Parol *</label><input class="inp" name="password" required autocomplete="new-password"></div>
        <div><label class="fl">Xodim lavozimi</label><select class="inp" name="role">${roleOptions('expert')}</select></div>
        <div style="display:flex;align-items:flex-end"><button class="btn primary">➕ Qo‘shish</button></div>
      </form></div>
    <h2 style="margin-top:22px">Foydalanuvchilar (${S.users.length})</h2>
    <div class="ulist">${S.users.filter(u => u.role !== 'buyurtmachi').map(u => `<div class="ucard">
      <div class="row wrap" style="gap:8px">${avaHtml(u, 40)}<b class="grow">${esc(u.fullName)}</b><span class="pill ${u.role === 'admin' ? 'ad' : ''}">${roleName(u.role)}</span>${u.active ? '<span class="pill on">Faol</span>' : '<span class="pill off">Bloklangan</span>'}</div>
      <div class="ugrid">
        <span class="muted">Qisqa nomi</span><span>${esc(u.shortName)}</span>
        <span class="muted">Login</span><span><b>${esc(u.login)}</b></span>
        <span class="muted">Parol</span><span>${u.password ? `<b class="pw" data-pw="${esc(u.password)}">••••••</b> <button class="btn ghost sm" data-act="pw-show" title="Ko‘rsatish">👁</button>` : '<span class="muted small">noma’lum — yangisini qo‘ying</span>'}</span>
      </div>
      ${CREATE_ROLES.includes(u.role) ? `<label class="grantchk" title="Belgilangan xodimlar yangi ish qo‘sha oladi. Hech kim belgilanmagan bo‘lsa — avvalgi qoida ishlaydi.">
        <input type="checkbox" data-act="u-create" data-id="${esc(u.id)}" ${userCanCreate(u) ? 'checked' : ''}> <span>➕ Yangi ish qo‘shish huquqi</span></label>` : ''}
      ${['hisobchi', 'boshqaruvchi'].includes(u.role) ? `<label class="grantchk" title="Belgilansa — bu xodim yangi ekspert, bosh ekspert, mutaxassis va xulosa yozuvchilarni qo‘sha oladi. Admin hisobini ko‘rmaydi.">
        <input type="checkbox" data-act="u-grant" data-id="${esc(u.id)}" ${u.canAddUsers ? 'checked' : ''}> <span>👥 Xodim qo‘shish huquqi</span></label>` : ''}
      <div class="row wrap" style="gap:8px;margin-top:10px">
        <button class="btn sm" data-act="u-edit" data-id="${esc(u.id)}">✏️ Tahrirlash</button>
        ${u.id !== S.user.id ? `<button class="btn sm" data-act="u-toggle" data-id="${esc(u.id)}">${u.active ? '⛔ Bloklash' : '✅ Faollashtirish'}</button>
        <button class="btn sm red" data-act="u-del" data-id="${esc(u.id)}">🗑 O‘chirish</button>` : ''}
      </div></div>`).join('')}</div>`;
  if (t === 'tpls') {
    const secs = sections(); const sn = Object.fromEntries(secs.map(x => [x.id, x.data.name]));
    const used = {}; docs('item').forEach(it => { const k = norm(it.data.text); used[k] = (used[k] || 0) + 1; });
    const all = docs('template');
    const q = norm(S.tplQ || ''); const f = S.tplSec || '';
    let list = all.filter(x => (!f || x.data.sectionId === f) && (!q || norm(x.data.text).includes(q)));
    const sort = S.tplSort || 'used';
    list.sort((a, b) => sort === 'new' ? (b.data.createdAt || 0) - (a.data.createdAt || 0) : (used[norm(b.data.text)] || 0) - (used[norm(a.data.text)] || 0) || (b.data.uses || 0) - (a.data.uses || 0));
    body = `
    <div class="card"><h2>Tahlil</h2>
      <div class="small muted" style="margin-bottom:8px">Jami ${all.length} ta namuna zamechaniya · loyihalarda ${docs('item').length} ta zamechaniya berilgan</div>
      <div class="stats">${secs.map(x => { const c = all.filter(t2 => t2.data.sectionId === x.id).length; const u2 = docs('item').filter(i2 => i2.data.sectionId === x.id).length;
        return `<div class="stat" data-act="tpl-sec" data-id="${esc(x.id)}"><b>${esc(x.data.name)}</b><span>${c} namuna · ${u2} marta berilgan</span></div>`; }).join('')}</div>
    </div>
    <div class="card" style="margin-top:18px"><h2>Yangi namuna qo‘shish</h2>
      <form id="tplForm"><select class="inp" name="sectionId">${secs.map(x => `<option value="${esc(x.id)}" ${x.id === f ? 'selected' : ''}>${esc(x.data.name)}</option>`).join('')}</select>
      <textarea class="inp" name="text" required style="margin-top:8px" placeholder="Zamechaniya matni…"></textarea>
      <div class="actions" style="margin-top:10px"><button class="btn primary">➕ Qo‘shish</button></div></form>
    </div>
    <div class="toolbar" style="margin-top:20px">
      <select class="inp" id="tplSec" style="max-width:280px"><option value="">Barcha bo‘limlar</option>${secs.map(x => `<option value="${esc(x.id)}" ${x.id === f ? 'selected' : ''}>${esc(x.data.name)}</option>`).join('')}</select>
      <input class="inp" id="tplQ" placeholder="🔍 Qidirish…" style="flex:1 1 160px" value="${esc(S.tplQ || '')}">
      <select class="inp" id="tplSort" style="max-width:200px"><option value="used" ${sort === 'used' ? 'selected' : ''}>Ko‘p ishlatilgan</option><option value="new" ${sort === 'new' ? 'selected' : ''}>Yangi qo‘shilgan</option></select>
    </div>
    <div class="small muted" style="margin-bottom:10px">${list.length} ta topildi</div>
    <div class="ulist">${list.slice(0, 400).map(x => `<div class="ucard">
      <div class="txt" style="white-space:pre-wrap">${esc(x.data.text)}</div>
      <div class="meta small muted" style="margin-top:8px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <span class="sectag">${esc(sn[x.data.sectionId] || '—')}</span><span>✍️ ${esc(x.data.authorName || '')}</span><span>📊 ${used[norm(x.data.text)] || 0} marta berilgan</span>
        <span class="grow"></span><button class="btn sm" data-act="tpl-edit" data-id="${esc(x.id)}">✏️</button><button class="btn sm red" data-act="tpl-del" data-id="${esc(x.id)}">🗑</button>
      </div></div>`).join('')}</div>`;
  }
  if (t === 'sections') body = `
    <div class="card" style="margin-bottom:18px"><form id="secForm" class="row"><input class="inp" name="name" placeholder="Yangi bo‘lim nomi, masalan: КМ — Metall konstruksiyalar" required><button class="btn primary">➕ Qo‘shish</button></form></div>
    <table class="tb">${sections().map((s, i, a) => `<tr class="r"><td style="width:40px">${i + 1}</td><td><b>${esc(s.data.name)}</b> <span class="muted small">· ${docs('template').filter(t => t.data.sectionId === s.id).length} ta namuna</span></td>
      <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-act="sec-up" data-id="${esc(s.id)}" ${i ? '' : 'disabled'}>↑</button><button class="btn sm" data-act="sec-down" data-id="${esc(s.id)}" ${i < a.length - 1 ? '' : 'disabled'}>↓</button>
      <button class="btn sm" data-act="sec-rename" data-id="${esc(s.id)}">✏️</button><button class="btn sm red" data-act="sec-del" data-id="${esc(s.id)}">🗑</button></td></tr>`).join('')}</table>`;
  if (t === 'trash') body = trashHtml();
  if (t === 'org') { const st = settings(); body = `<div class="card"><form id="orgForm">
    <label class="fl">Tashkilot nomi (Word sarlavhasi)</label><input class="inp" name="company" value="${esc(st.company || '')}">
    <label class="fl">Manzil, telefon, STIR</label><textarea class="inp" name="address" style="min-height:60px">${esc(st.address || '')}</textarea>
    <label class="fl">Ekspertiza sayti (yuqoridagi 🌐 tugmasi shu manzilni ochadi)</label><input class="inp" name="extSite" value="${esc(st.extSite || DEFAULT_EXT_SITE)}" placeholder="https://...">
    <label class="fl">Guvohnoma</label><input class="inp" name="license" value="${esc(st.license || '')}">
    <div class="custmode ${st.custMode === '1' ? 'on' : ''}">
      <label class="chkline big"><input type="hidden" name="custMode" value=""><input type="checkbox" name="custMode" value="1" ${st.custMode === '1' ? 'checked' : ''} onchange="this.closest('.custmode').classList.toggle('on',this.checked)"> <b>🏢 Loyihachilar kabineti (1.8 rejimi)</b></label>
      <div class="small muted">O‘chiq bo‘lsa — dastur avvalgidek (1.7.26) ishlaydi, loyihachilar havolasi yopiq. Yoqilsa — loyihachilar o‘zi ro‘yxatdan o‘tib ish yuboradi, «🏢 Loyihachilar» sahifasi, arizalar, 001/01 raqamlash va «📤 Loyihachiga yuborish» tugmasi ishlaydi.</div>
      <div class="custmode-f">
        <label class="fl">Loyihachilar bog‘lanishi uchun telefon (loyihachi kabinetida ko‘rinadi)</label><input class="inp" name="contactPhone" value="${esc(st.contactPhone || '')}" placeholder="+998 __ ___ __ __">
        <label class="fl">Telegram manzili (loyihachilar hujjat fayllarini shu yerga yuboradi)</label><input class="inp" name="telegram" value="${esc(st.telegram || '')}" placeholder="@tashkilot yoki https://t.me/...">
        <label class="fl">Sayt manzili (loyihachilar havolasi: shu manzil + ?loyihachi)</label><input class="inp" name="siteUrl" value="${esc(st.siteUrl || '')}" placeholder="${esc(siteBase())}">
        <div class="small">Loyihachilar havolasi: <b>${esc(custPageUrl())}</b> <button type="button" class="btn sm" data-act="cl-link">📋 Nusxalash</button></div>
      </div>
    </div>
    <label class="chkline"><input type="hidden" name="expertsCreate" value=""><input type="checkbox" name="expertsCreate" value="1" ${st.expertsCreate === '1' ? 'checked' : ''}> Ekspertlar yangi ish qo‘sha oladi va ish nomi/manzilini tahrirlay oladi <small class="muted">(odatda o‘chiq — buni Rahbar va admin qiladi)</small></label>
    <div class="form-grid"><div><label class="fl">Bosh ekspert (standart)</label><input class="inp" name="chiefExpert" value="${esc(st.chiefExpert || '')}"></div>
    <div><label class="fl">Mutaxassis (standart)</label><input class="inp" name="specialist" value="${esc(st.specialist || '')}"></div>
    <div><label class="fl">Telefon (standart)</label><input class="inp" name="phone" value="${esc(st.phone || '')}"></div></div>
    <div class="actions"><button class="btn primary">Saqlash</button></div></form></div>${bkCardHtml()}`; if (!S.bkUsage || Date.now() - S.bkUsage.t > 60000) loadBkUsage(); }
  return `<main><h1>Admin paneli</h1>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="btn ${t === k ? 'primary' : ''}" data-act="admin-tab" data-t="${k}">${l}</button>`).join('')}</div>${body}</main>`;
}

// ---------- profil ----------
function openProfile() {
  const u = userById(S.user.id) || S.user;
  const ov = modal(`<h2>${esc(u.fullName || u.shortName)}</h2>
    <div class="muted small">Login: ${esc(u.login)} · ${roleName(u.role)}</div>
    ${photoBlock(u)}
    <label class="fl">Imzo rasmi (Word oxirida chiqadi)</label>
    <div class="card" id="sigBox" tabindex="0" style="text-align:center;min-height:90px;outline:none">${u.signature ? `<img src="${u.signature}" style="max-height:80px">` : '<span class="muted small">Imzo rasmi yo‘q</span>'}</div>
    <div class="drop-hint">Imzoni oq qog‘ozga qo‘yib rasmga oling. Rasmni yuklang yoki shu yerga bosib Ctrl+V qiling.</div>
    <div class="row" style="margin-top:8px"><label class="btn sm">📁 Rasm tanlash<input type="file" accept="image/*" id="sigFile" hidden></label>${u.signature ? '<button class="btn sm" data-a="sig-del">O‘chirish</button>' : ''}</div>
    <label class="fl" style="margin-top:18px">Yangi parol</label><div class="row"><input class="inp" type="password" id="newPass" autocomplete="new-password"><button class="btn sm" data-a="pass">Almashtirish</button></div>
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="close">Yopish</button></div>`);
  bindPhoto(ov, S.user.id, () => { ov.remove(); openProfile(); render(); });
  const setSig = async file => {
    const im = await compressImage(file, 500, true);
    try { await trpc('zam_user_update', { p_id: S.user.id, p_patch: { signature: im.dataUrl, signatureW: im.w, signatureH: im.h } }); live.send('users'); await loadUsers(); ov.remove(); openProfile(); render(); toast('Imzo saqlandi'); }
    catch (e) { toast('⚠️ Imzo saqlash uchun internet kerak'); }
  };
  ov.querySelector('#sigFile').onchange = e => e.target.files[0] && setSig(e.target.files[0]);
  ov.querySelector('#sigBox').addEventListener('paste', e => { const f = fileFromPaste(e); if (f) { e.preventDefault(); setSig(f); } });
  ov.onclick = async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'close') ov.remove();
    if (a.dataset.a === 'sig-del') { try { await trpc('zam_user_update', { p_id: S.user.id, p_patch: { signature: null } }); live.send('users'); await loadUsers(); ov.remove(); render(); } catch (er) { toast('⚠️ ' + er.message); } }
    if (a.dataset.a === 'pass') { const v = $('#newPass').value; if (v.length < 4) return toast('Parol kamida 4 belgi'); try { await trpc('zam_user_update', { p_id: S.user.id, p_patch: { password: v } }); toast('Parol almashtirildi'); $('#newPass').value = ''; } catch (er) { toast('⚠️ ' + er.message); } }
  };
}

// Baza sozlamasi — faqat admin login va paroli bilan
function openCfgModal() {
  if (cfgMissing()) return openCfgForm('admin', '');
  const ov = modal(`<h2>⚙️ Baza sozlamasi</h2>
    <div class="small muted">Sozlamani ochish uchun admin login va parolini kiriting.</div>
    <label class="fl">Admin login</label><input class="inp" id="caLogin" autocomplete="off">
    <label class="fl">Admin paroli</label><input class="inp" id="caPass" type="password" autocomplete="new-password">
    <div class="err" id="caErr"></div>
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="close">Bekor qilish</button><button class="btn primary" data-a="ok">🔓 Ochish</button></div>`);
  setTimeout(() => ov.querySelector('#caLogin').focus(), 30);
  const go = async () => {
    const err = ov.querySelector('#caErr'); const login = ov.querySelector('#caLogin').value.trim(), pass = ov.querySelector('#caPass').value;
    if (!login || !pass) { err.textContent = 'Login va parolni kiriting'; return; }
    err.textContent = 'Tekshirilmoqda…';
    try { const r = await rpc('zam_login', { p_login: login, p_password: pass }, 30000); rpc('zam_logout', { p_token: r.token }, 10000).catch(() => {});
      if (!r.user || r.user.role !== 'admin') { err.textContent = 'Bu foydalanuvchi admin emas'; return; }
    } catch (er) { err.textContent = er.status ? 'Login yoki parol noto‘g‘ri' : 'Bazaga ulanib bo‘lmadi'; return; }
    ov.remove(); openCfgForm(login, pass);
  };
  ov.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'close') ov.remove(); else go(); };
  ov.onkeydown = e => { if (e.key === 'Enter') go(); };
}
function openCfgForm(L0, P0) {
  const ov = modal(`<h2>⚙️ Baza sozlamasi</h2>
    <div class="small muted">Faqat admin o‘zgartira oladi. Saqlash uchun admin login va parolini kiriting.</div>
    <div ${P0 ? 'hidden' : ''}><label class="fl">Admin login</label><input class="inp" id="cfgLogin" autocomplete="off" value="${esc(L0 || 'admin')}">
    <label class="fl">Admin paroli</label><input class="inp" id="cfgPass" type="password" autocomplete="new-password"></div>
    <label class="fl">Supabase Project URL</label><input class="inp" id="cfgUrl" placeholder="https://xxxx.supabase.co" value="${esc(cfgMissing() ? '' : CFG.supabaseUrl)}">
    <label class="fl">Publishable key</label><input class="inp" id="cfgKey" placeholder="sb_publishable_..." value="${esc(cfgMissing() ? '' : CFG.supabaseKey)}">
    <div class="err" id="cfgErr"></div>
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="close">Bekor qilish</button><button class="btn primary" data-a="ok">Tekshirish va saqlash</button></div>`);
  ov.onclick = async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'close') return ov.remove();
    const err = ov.querySelector('#cfgErr'); err.textContent = 'Tekshirilmoqda…';
    const nc = { supabaseUrl: cleanUrl($('#cfgUrl').value), supabaseKey: $('#cfgKey').value.trim() };
    const login = $('#cfgLogin').value.trim(), pass = P0 || $('#cfgPass').value;
    if (!nc.supabaseUrl || !nc.supabaseKey || !login || !pass) { err.textContent = 'Hamma maydonni to‘ldiring'; return; }
    try {
      const r = await rpc('zam_login', { p_login: login, p_password: pass }, 30000, nc);
      rpc('zam_logout', { p_token: r.token }, 10000, nc).catch(() => {});
      if (!r.user || r.user.role !== 'admin') { err.textContent = 'Bu foydalanuvchi admin emas'; return; }
    } catch (er) {
      err.textContent = er.status ? er.message : 'Bazaga ulanib bo‘lmadi: URL yoki kalitni tekshiring'; return;
    }
    LS.setItem('zamConfig', JSON.stringify(nc)); location.reload();
  };
}


function openUserEdit(u) {
  if (!u) return;
  const self = u.id === S.user.id;
  const dlg = ROLE() !== 'admin' && !self;   // huquq berilgan Rahbar/Boshqaruvchi tahrirlayapti
  if (dlg && !(canAddStaff() && STAFF_ROLES.includes(u.role))) return;
  const ov = modal(`<h2>Foydalanuvchini tahrirlash</h2>
    <form id="uEdit">
      ${photoBlock(u)}
      <label class="fl">F.I.Sh.</label><input class="inp" name="fullName" value="${esc(u.fullName)}" required>
      <label class="fl">Qisqa nomi (Word’da chiqadi)</label><input class="inp" name="shortName" value="${esc(u.shortName)}">
      <label class="fl">Login</label><input class="inp" name="login" value="${esc(u.login)}" required autocomplete="off">
      ${dlg ? `<label class="fl">Yangi parol <span class="muted small">(bo‘sh qolsa — o‘zgarmaydi)</span></label><input class="inp" name="password" value="" autocomplete="new-password" placeholder="Yangi parol">`
        : `<label class="fl">Parol ${u.password ? '' : '(hozirgisi noma’lum)'}</label><input class="inp" name="password" value="${esc(u.password || '')}" autocomplete="off" placeholder="Yangi parol">`}
      ${self ? '' : `<label class="fl">Xodim lavozimi</label><select class="inp" name="role">${dlg ? staffRoleOptions(u.role) : roleOptions(u.role)}</select>`}
      <div class="err" id="uErr"></div>
      <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Bekor qilish</button><button class="btn primary">Saqlash</button></div>
    </form>`);
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  bindPhoto(ov, u.id, () => { ov.remove(); render(); openUserEdit(userById(u.id)); });
  ov.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)); const patch = { fullName: f.fullName, shortName: f.shortName, login: f.login };
    if (f.password && f.password !== u.password) patch.password = f.password;
    if (!self) patch.role = f.role;
    try { await trpc('zam_user_update', { p_id: u.id, p_patch: patch }); live.send('users'); await loadUsers(); ov.remove(); render(); toast('Saqlandi'); }
    catch (er) { ov.querySelector('#uErr').textContent = er.message; }
  };
}
function openTplEdit(t) {
  if (!t) return;
  const ov = modal(`<h2>Namunani tahrirlash</h2><form id="tEdit">
    <label class="fl">Bo‘lim</label><select class="inp" name="sectionId">${sections().map(x => `<option value="${esc(x.id)}" ${x.id === t.data.sectionId ? 'selected' : ''}>${esc(x.data.name)}</option>`).join('')}</select>
    <label class="fl">Matn</label><textarea class="inp" name="text" style="min-height:160px">${esc(t.data.text)}</textarea>
    <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Bekor qilish</button><button class="btn primary">Saqlash</button></div></form>`);
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  ov.querySelector('form').onsubmit = async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); await saveDoc('template', t.id, { ...t.data, sectionId: f.sectionId, text: f.text.trim() }); ov.remove(); render(); toast('Saqlandi'); };
}


// ---------- ekspert rasmi (doira ichida) ----------
function avaHtml(u, size = 30, cls = '') {
  const st = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px`;
  if (u && u.photo) return `<img class="ava ${cls}" src="${u.photo}" style="${st};object-fit:cover" alt="">`;
  return `<div class="ava ${cls}" style="${st}">${esc(initials(u ? u.shortName || u.fullName : '?'))}</div>`;
}
async function cropSquare(file, size = 180) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const m = Math.min(img.width, img.height); const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
    g.drawImage(img, (img.width - m) / 2, (img.height - m) / 2, m, m, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}
// rasm tanlash/qo'yish bloki (profil va admin tahrirlash uchun)
function photoBlock(u) {
  return `<label class="fl">Rasmi</label>
    <div class="row photo-row">${avaHtml(u, 64)}<div class="grow small muted">Rasm faylini tanlang yoki shu oynada Ctrl+V qiling.</div>
      <label class="btn sm">📁 Tanlash<input type="file" accept="image/*" class="photoFile" hidden></label>${u.photo ? '<button type="button" class="btn sm" data-a="photo-del">O‘chirish</button>' : ''}</div>`;
}
function bindPhoto(ov, uid, after) {
  const save = async photo => {
    try { await trpc('zam_user_update', { p_id: uid, p_patch: { photo } }); live.send('users'); await loadUsers(); toast(photo ? 'Rasm saqlandi' : 'Rasm o‘chirildi'); after(); }
    catch (e) { toast('⚠️ Rasm saqlash uchun internet kerak'); }
  };
  const inp = ov.querySelector('.photoFile'); if (inp) inp.onchange = async e => { if (e.target.files[0]) save(await cropSquare(e.target.files[0])); };
  ov.addEventListener('paste', async e => { if (e.target.closest('#sigBox')) return; const f = fileFromPaste(e); if (f) { e.preventDefault(); save(await cropSquare(f)); } });
  ov.addEventListener('click', e => { if (e.target.closest('[data-a="photo-del"]')) save(''); });
}



// ================= ekspertning o'z summalari =================
async function loadMyPay() {
  if (!S.user || !['bosh', 'expert', 'mutaxassis', 'xulosachi'].includes(ROLE())) return;
  try { S.myPay = await trpc('zam_my_pay') || []; await IDB.put('kv', 'myPay:' + S.user.id, S.myPay); }
  catch (e) { S.myPay = (await IDB.get('kv', 'myPay:' + S.user.id)) || S.myPay || []; }
}
// ro'yxat uchun: har bir ish bo'yicha summa va umumiy yig'indilar
function payInfo() {
  const per = {}; const sum = { done: 0, work: 0, paid: 0 }; const mine = !canSeeFin();
  if (mine) {
    for (const x of S.myPay || []) { const p = getDoc(x.projectId); if (!p) continue; per[p.id] = { amount: +x.amount || 0, paid: !!x.paid, paidAt: +x.paidAt || 0, prev: x.prevAmount == null ? null : +x.prevAmount, reason: x.changeReason || '' }; }
  } else {
    for (const p of docs('project')) { const fd = getDoc('fin:' + p.id); if (!fd) continue; const f = finNorm(fd.data); const a = f.workers.reduce((t, w) => t + finAmount(f, w), 0); if (a) per[p.id] = { amount: a, paid: !!f.paid }; }
  }
  for (const id in per) { const p = getDoc(id); const v = per[id]; if (v.paid) sum.paid += v.amount; else if (p.data.uploaded || p.data.ready) sum.done += v.amount; else sum.work += v.amount; }
  return { per, sum, mine, any: Object.keys(per).length > 0 };
}

// ================= rahbar va rais uchun ixcham ro'yxat, to'lovlar papkasi =================
function leadRow(p) {
  const fd = getDoc('fin:' + p.id); const f = fd ? finNorm(fd.data) : null; const k = f && Number(f.contract) ? finCalc(f) : null;
  const payable = k && k.workers > 0; const NEW = newSet();
  return `<div class="prow lrow ${p.data.ready ? 'is-ready' : ''} ${f && f.paid ? 'paid' : ''} ${p.data.cancel ? 'cancel' : ''}" data-act="open-project" data-id="${esc(p.id)}" title="${esc(p.data.name)}">
    ${canPay() ? (payable ? `<label class="paybox ${f.paid ? 'on' : ''}" data-act="pay-tick" data-id="${esc(p.id)}" title="${f.paid ? 'Ishchilarga pul berilgan: ' + dayOf(f.paid.at) : 'Ishchilarga pul berildi deb belgilash (' + fmtSum(k.workers) + ')'}"><span class="box">${f.paid ? '✓' : ''}</span></label>` : '<span class="paybox none" title="Summa taqsimlanmagan"></span>') : '<span class="paybox ph"></span>'}
    <span class="pst" title="${p.data.ready ? 'Zamechaniya tayyor' : 'Jarayonda'}"></span>
    <div class="pmain">${cancelBanner(p, 'sm')}
      <div class="pl1"><span class="pt">${NEW.has(p.id) ? '<span class="newdot">🔔</span>' : ''}${docNo(p)}${esc(p.data.short || p.data.name)}</span>${(t => t ? `<span class="ps" title="${t}">— ${t}</span>` : '')(p.data.short ? esc(p.data.name) : esc(p.data.customer || ''))}</div>
      <div class="pready">${readyAvatars(p, 20)}${seenChip(p)}
        ${p.data.accepted ? (p.data.accepted.url ? `<span class="slc" data-act="open-link" data-id="${esc(p.id)}" title="Saytga yuklangan ${dayOf(p.data.accepted.at)} — bosing, saytda ochiladi">🌐 Sayt</span>` : `<span class="slc" title="Saytga yuklangan ${dayOf(p.data.accepted.at)}">🌐 Saytda</span>`) : '<span class="offc" title="Saytga yuklanmagan">○ Sayt</span>'}
        ${(p.data.xulosaFiles || []).length ? `<span class="xlc linkchip" data-act="get-xulosa" data-id="${esc(p.id)}" title="Xulosa olingan ${p.data.uploaded ? dayOf(p.data.uploaded.at) : ''} — bosib oling">📄 Xulosa ⬇</span>` : p.data.uploaded ? `<span class="xlc" title="Xulosa olingan ${dayOf(p.data.uploaded.at)}">📄 Xulosa</span>` : '<span class="offc" title="Xulosa olinmagan">○ Xulosa</span>'}
        ${(wf => wf.length ? `<span class="xlc linkchip" data-act="wr-open" data-id="${esc(p.id)}" data-i="0" title="Xulosa yozuvchi yuklagan: ${esc(wf.map(f => f.name).join(', '))}">✍ Yozildi ⬇</span>` : '')(writerFiles(p.id))}
      </div></div>
    <div class="lsum">${k ? `<b title="${f.change ? esc('Summa o‘zgardi: ' + (f.change.reason || '')) : 'Shartnoma summasi'}">${f.change ? struck(f.change.prev, k.contract) : ''}${fmtN(k.contract)}</b>${payable ? `<small class="${f.paid ? 'okc' : ''}">ishchilarga ${fmtN(k.workers)}</small>` : ''}` : '<small class="muted">summa yo‘q</small>'}</div>
  </div>`;
}
// Отказ va summa kamayishi
const cancelBanner = (p, cls = '') => p.data.cancel ? `<div class="cbanner ${cls}" title="${esc(p.data.cancel.reason || '')}">⛔ <b>Отказ</b>${p.data.cancel.reason ? ': ' + esc(p.data.cancel.reason) : ''}<small> · ${dayOf(p.data.cancel.at)}${p.data.cancel.by ? ' · ' + esc(p.data.cancel.by) : ''}</small></div>` : '';
const struck = (prev, now, unit = '') => prev != null && Math.round(prev) !== Math.round(now) ? `<s class="old">${fmtN(prev)}</s> ` : '';
function askReason(title, hint, extra = '', pre = '') {
  return new Promise(res => {
    const ov = modal(`<h2 style="margin:0 0 6px">${title}</h2><div class="small muted" style="margin-bottom:10px">${hint}</div>${extra}
      <label class="fl">Sababi (izoh) *</label><textarea class="inp" id="rsTxt" style="min-height:80px" placeholder="Nima uchun? Masalan: buyurtmachi loyihani qaytarib oldi">${esc(pre)}</textarea>
      <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="no">Bekor qilish</button><button class="btn primary" data-a="ok">Saqlash</button></div>`);
    setTimeout(() => { const f = ov.querySelector('input.inp') || ov.querySelector('#rsTxt'); f && f.focus(); }, 30);
    ov.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return;
      if (a.dataset.a === 'no') { ov.remove(); res(null); return; }
      const reason = ov.querySelector('#rsTxt').value.trim(); if (!reason) { toast('⚠️ Sababini yozing'); ov.querySelector('#rsTxt').focus(); return; }
      const num = ov.querySelector('#rsNum'); const v = num ? parseNum(num.value) : null;
      if (num && !(v >= 0)) { toast('⚠️ Yangi summani kiriting'); num.focus(); return; }
      ov.remove(); res({ reason, value: v }); };
  });
}
async function setCancel(on) {
  const p = getDoc(S.projectId); if (!p || !canEditFin()) return;
  if (on) {
    const r = await askReason('⛔ Отказ — ish bekor bo‘ldi', 'Ish ro‘yxatda qoladi, lekin hamma uchun qizil rangda va shu sabab bilan ko‘rinadi.'); if (!r) return;
    await saveDoc('project', p.id, { ...p.data, cancel: { at: Date.now(), by: S.user.shortName, reason: r.reason } });
  } else {
    if (!await confirmBox('«Отказ» belgisi olib tashlansinmi? Ish yana oddiy holatga qaytadi.', 'Ha, qaytarish')) return;
    await saveDoc('project', p.id, { ...p.data, cancel: null });
  }
  render();
}
async function editCancel() {
  const p = getDoc(S.projectId); if (!p || !p.data.cancel || !canEditFin()) return;
  const r = await askReason('✏️ «Отказ» sababini to‘g‘rilash', 'Yangi sabab hamma uchun ko‘rinadi.', '', p.data.cancel.reason || ''); if (!r) return;
  await saveDoc('project', p.id, { ...p.data, cancel: { ...p.data.cancel, reason: r.reason, editedAt: Date.now(), editedBy: S.user.shortName } }); render();
}
async function editSumChange() {
  const fd = getDoc('fin:' + S.projectId); if (!fd || !fd.data.change || !canEditFin()) return;
  const locked = !!fd.data.paid && ROLE() !== 'admin';
  const r = await askReason('✏️ Summa o‘zgarishini to‘g‘rilash', `Boshlang‘ich summa: <b>${fmtSum(fd.data.change.prev)}</b>.${locked ? ' Pul berilgani uchun faqat sababini o‘zgartirish mumkin.' : ''}`,
    locked ? '' : `<label class="fl">To‘g‘ri yangi summa (so‘m) *</label><input class="inp" id="rsNum" inputmode="numeric" value="${fmtNum(fd.data.contract)}">`, fd.data.change.reason || ''); if (!r) return;
  await saveDoc('finance', fd.id, { ...fd.data, contract: locked ? fd.data.contract : r.value, change: { ...fd.data.change, reason: r.reason, editedAt: Date.now(), editedBy: S.user.shortName } }); render();
}
async function changeSum() {
  const p = getDoc(S.projectId); const fd = getDoc('fin:' + S.projectId); if (!p || !fd || !canEditFin()) return;
  const cur = Number(fd.data.contract) || 0;
  const r = await askReason('📉 Shartnoma summasini o‘zgartirish', `Hozirgi summa: <b>${fmtSum(cur)}</b>. Eski summa hamma joyda chizilgan holda, yonida yangisi ko‘rinadi. Ishchilar summasi ham foiziga qarab o‘zgaradi.`,
    `<label class="fl">Yangi shartnoma summasi (so‘m) *</label><input class="inp" id="rsNum" inputmode="numeric" placeholder="masalan 6 000 000">`); if (!r) return;
  const prev = fd.data.change && fd.data.change.prev != null ? fd.data.change.prev : cur;
  await saveDoc('finance', fd.id, { ...fd.data, contract: r.value, change: { prev, at: Date.now(), by: S.user.shortName, reason: r.reason } });
  render(); toast('📉 Summa o‘zgartirildi');
}
async function undoSumChange() {
  const fd = getDoc('fin:' + S.projectId); if (!fd || !fd.data.change || !canEditFin()) return;
  if (!await confirmBox(`Summa yana ${fmtSum(fd.data.change.prev)} ga qaytarilsinmi?`, 'Ha, qaytarish')) return;
  await saveDoc('finance', fd.id, { ...fd.data, contract: fd.data.change.prev, change: null }); render();
}
// ---- sayt havolasi (Saytga yuklandi) ----
const linkKey = () => 'linkSeen:' + (S.user ? S.user.id : '');
const linkSeen = () => { try { return new Set(JSON.parse(LS.getItem(linkKey()) || '[]')); } catch (e) { return new Set(); } };
const linkTag = p => p.id + '|' + (p.data.accepted && p.data.accepted.url || '');
// saytga yuklangan ishni ochib ko'rish — faqat ekspert va bosh ekspert uchun majburiy (mutaxassisga emas)
const linkFresh = p => !!(p.data.accepted && p.data.accepted.url) && !canEditFin() && ROLE() !== 'mutaxassis' && !linkSeen().has(linkTag(p));
function openLink(pid) {
  const p = getDoc(pid); if (!p || !p.data.accepted || !p.data.accepted.url) { toast('Sayt havolasi hali kiritilmagan'); return; }
  let url = p.data.accepted.url.trim(); if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const st = linkSeen(); st.add(linkTag(p)); try { LS.setItem(linkKey(), JSON.stringify([...st])); } catch (e) {}
  window.open(url, '_blank', 'noopener'); render();
}
const siteChip = p => p.data.accepted ? (p.data.accepted.url
  ? (linkFresh(p) ? `<span class="slc new" data-act="open-link" data-id="${esc(p.id)}" title="Ish saytga yuklandi — bosing va ko‘ring: ${esc(p.data.accepted.url)}">🌐 Saytda — oching</span>`
    : `<span class="slc" data-act="open-link" data-id="${esc(p.id)}" title="Saytda ochish: ${esc(p.data.accepted.url)}">🌐 Sayt</span>`)
  : '<span class="slc" title="Saytga yuklandi">🌐 Saytda</span>') : '';
const xulChip = p => p.data.uploaded ? `<span class="xlc ${(p.data.xulosaFiles || []).length ? 'linkchip' : ''}" ${(p.data.xulosaFiles || []).length ? `data-act="get-xulosa" data-id="${esc(p.id)}" title="Bosing — xulosani olish"` : 'title="Xulosa olindi"'}>📄 Xulosa${(p.data.xulosaFiles || []).length ? ' ⬇' : ''}</span>` : '';
function getXulosa(pid) {
  const p = getDoc(pid); const fl = (p && p.data.xulosaFiles) || []; if (!fl.length) { toast('Xulosa fayli yuklanmagan'); return; }
  if (fl.length === 1) { openXulosa(0, false, pid); return; }
  const ov = modal(`<h2 style="margin:0 0 10px">📝 Xulosa — ${esc(p.data.short || p.data.name)}</h2>${fl.map((f, i) => `<div class="xrow2" data-i="${i}">📄 <b>${esc(f.name)}</b><small>${fmtSize(f.size || 0)}</small></div>`).join('')}<div class="actions" style="justify-content:flex-end"><button class="btn" data-a="close">Yopish</button></div>`);
  ov.onclick = e => { const r = e.target.closest('.xrow2'); if (r) { openXulosa(+r.dataset.i, false, pid); ov.remove(); } else if (e.target.closest('[data-a]')) ov.remove(); };
}
async function askLink(p) {
  const cur = (p.data.accepted && p.data.accepted.url) || '';
  return new Promise(res => {
    const ov = modal(`<h2 style="margin:0 0 6px">🌐 Sayt havolasi</h2><div class="small muted" style="margin-bottom:10px">Ish saytga yuklangan sahifa manzili. Ekspertlar «Saytda» belgisini bossa shu sahifa ochiladi.</div>
      <input class="inp" id="lnk" placeholder="https://..." value="${esc(cur)}">
      <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="skip">${cur ? 'Bekor qilish' : 'Keyinroq'}</button><button class="btn primary" data-a="ok">Saqlash</button></div>`);
    setTimeout(() => { const i = ov.querySelector('#lnk'); i && i.focus(); }, 30);
    ov.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return; const v = ov.querySelector('#lnk').value.trim(); ov.remove(); res(a.dataset.a === 'ok' ? v : null); };
  });
}
async function setSiteLink() {
  const p = getDoc(S.projectId); if (!p || !canEditFin()) return;
  const url = await askLink(p); if (url == null) return;
  await saveDoc('project', p.id, { ...p.data, accepted: { ...(p.data.accepted || { at: Date.now(), by: S.user.shortName }), url } }); render();
}
// ---- eslatma: Rahbar zamechaniya bermagan ekspertga eslatadi ----
async function nudge(pid, uid) {
  const p = getDoc(pid); const u = userById(uid); if (!p || !u || !canEditFin()) return;
  if (!await confirmBox(`${u.fullName || u.shortName} ga «${p.data.short || p.data.name}» ishiga zamechaniya berish haqida eslatma yuborilsinmi?`, '🔔 Eslatma yuborish')) return;
  await saveDoc('project', pid, { ...p.data, nudges: { ...(p.data.nudges || {}), [uid]: { at: Date.now(), by: S.user.shortName } } });
  await sendSysMemo(pid, null, [uid], `Hurmatli ${u.fullName || u.shortName}, «${p.data.short || p.data.name}» loyihasini tekshirib, xulosa (zamechaniya) berishingiz kerak.`);
  render(); toast(`🔔 ${u.shortName} ga eslatma yuborildi`);
}
const nudgeKey = () => 'nudgeSeen:' + (S.user ? S.user.id : '');
function checkNudges() {
  if (!S.user || !canRemark()) return;
  let seen = {}; try { seen = JSON.parse(LS.getItem(nudgeKey()) || '{}'); } catch (e) {}
  let ch = false;
  for (const p of docs('project')) {
    const n = (p.data.nudges || {})[S.user.id]; if (!n || (seen[p.id] || 0) >= n.at) continue;
    const st = readyState(p); const me = st.list.find(x => x.u && x.u.id === S.user.id); if (me && me.on) { seen[p.id] = n.at; ch = true; continue; }
    seen[p.id] = n.at; ch = true;
    toast(`🔔 ${n.by || 'Rahbar'}: «${String(p.data.short || p.data.name).slice(0, 50)}» ishiga zamechaniya bering`, 8000);
    // endi Rahbar eslatmasi «✉ eslatma» bo‘lib ham keladi — ikki marta bildirishnoma chiqmasin
    try { if (false && 'Notification' in window && Notification.permission === 'granted') { const N = new Notification('Zamechaniya berish kerak', { body: `${p.data.short || p.data.name}\nEslatdi: ${n.by || 'Rahbar'}`, icon: 'icon.png', tag: 'nudge-' + p.id }); N.onclick = () => { try { DESKTOP && DESKTOP.focus && DESKTOP.focus(); window.focus(); } catch (e) {} go({ view: 'project', projectId: p.id, roundView: null }); }; } } catch (e) {}
  }
  if (ch) try { LS.setItem(nudgeKey(), JSON.stringify(seen)); } catch (e) {}
}
// ---- 24 soatlik qoida: summa va foizlar kiritilgach, 24 soatdan keyin faqat sabab bilan o'zgaradi ----
const DAY = 24 * 3600 * 1000;
const finLocked = (f, pid = S.projectId) => ROLE() !== 'admin' && Number(f.contract) > 0 && Date.now() - (f.setAt || 0) > DAY && S.finUnlock !== pid;
async function finUnlock() {
  const p = getDoc(S.projectId); const fd = getDoc('fin:' + S.projectId); if (!p || !fd || !canEditFin()) return;
  const r = await askReason('✏️ Summa yoki foizlarni o‘zgartirish', 'Ma’lumot kiritilganiga 24 soatdan oshdi. O‘zgartirish sababini yozing — u tarixda saqlanadi.'); if (!r) return;
  const f = finNorm(fd.data);
  const before = { contract: Number(f.contract) || 0, poolPct: Number(f.poolPct) || 0, workers: f.workers.filter(w => w.userId).map(w => ({ userId: w.userId, pct: Number(w.pct) || 0 })) };
  await saveDoc('finance', fd.id, { ...fd.data, log: [...(fd.data.log || []), { at: Date.now(), by: S.user.shortName, reason: r.reason, before }] });
  S.finUnlock = S.projectId; render(); toast('✏️ Endi o‘zgartirishingiz mumkin');
}
const docNo = p => p.data.number ? `<span class="docno" title="Hujjat (xulosa) raqami">№ ${esc(p.data.number)}</span>` : '';
const dayKey = t => new Date(t).toLocaleDateString('ru-RU');
function payBatches() {
  const m = {};
  for (const p of docs('project')) {
    const fd = getDoc('fin:' + p.id); if (!fd || !fd.data.paid) continue;
    const f = finNorm(fd.data); const key = dayKey(f.paid.at || 0);
    const b = m[key] = m[key] || { key, at: 0, items: [], total: 0 };
    const amt = f.workers.reduce((t, w) => t + finAmount(f, w), 0);
    b.items.push({ p, f, amt }); b.total += amt; b.at = Math.max(b.at, f.paid.at || 0);
  }
  return Object.values(m).sort((a, b) => b.at - a.at);
}
function batchWorkers(b) {
  const per = {};
  for (const { p, f } of b.items) for (const w of f.workers) { if (!w.userId) continue; const r = per[w.userId] = per[w.userId] || { sum: 0, n: 0 }; r.sum += finAmount(f, w); r.n++; }
  return Object.entries(per).sort((a, c) => c[1].sum - a[1].sum);
}
const staffTabs = cur => `<div class="stabs"><button class="${cur === 'staff' ? 'on' : ''}" data-act="staff-tab" data-t="staff">💰 Avans berish</button><button class="${cur === 'pays' ? 'on' : ''}" data-act="staff-tab" data-t="pays">💸 To‘lovlar (kunlar bo‘yicha)</button></div>`;
function viewPays() {
  return `<main class="mreport">${staffTabs('pays')}<div class="rhead"><h1>Ishchilarga to‘lovlar</h1><span class="grow"></span><span class="small muted">belgi qo‘yilgan kun bo‘yicha papkalar</span></div>
    ${payBatches().length ? batchPanel(true) : `<div class="empty">Hali to‘lov yo‘q.${canPay() ? ' Ishlar ro‘yxatida ishning chap tomonidagi katakchaga belgi qo‘ysangiz, shu kun belgilangan ishlar bitta papkaga yig‘iladi.' : ''}</div>`}</main>`;
}
function batchPanel(all) {
  const B = payBatches(); if (!B.length) return canPay() ? `<div class="batches empty-b small muted">💸 Ishchilarga pul berilganda ishning chap tomonidagi katakchaga belgi qo‘ying — shu kun belgilangan ishlar bitta papkaga yig‘iladi.</div>` : '';
  const show = all || S.batchAll ? B : B.slice(0, 2);
  return `<section class="batches">
    <div class="bh"><b>💸 Ishchilarga to‘lovlar</b><small class="muted">belgi qo‘yilgan kun bo‘yicha</small><span class="grow"></span>${!all && B.length > 2 ? `<button class="btn sm ghost" data-act="batch-more">${S.batchAll ? 'Yig‘ish' : 'Hammasi (' + B.length + ')'}</button>` : ''}</div>
    ${show.map(b => { const ow = S.batchOpen === b.key + ':w', oj = S.batchOpen === b.key + ':j'; return `<div class="batch">
      <div class="b1"><span class="bd">📁 <b>${b.key}</b></span><span class="muted">${b.items.length} ta ish</span><b class="bs">${fmtSum(b.total)}</b><span class="grow"></span>
        <button class="btn sm ${ow ? 'primary' : ''}" data-act="batch-tab" data-d="${b.key}" data-t="w">👥 Ishchilar</button>
        <button class="btn sm ${oj ? 'primary' : ''}" data-act="batch-tab" data-d="${b.key}" data-t="j">📋 Ishlar</button>
        <button class="btn sm" data-act="batch-xlsx" data-d="${b.key}" title="Excel">⬇ Excel</button></div>
      ${ow ? (LG => `<div class="blist">${batchWorkers(b).map(([id, r]) => { const u = userById(id); const wh = b.items.reduce((t, x) => t + (LG.perWork[x.p.id + ':' + id] || 0), 0); return `<div class="bi">${avaHtml(u || { shortName: '?' }, 22)}<span>${esc(u ? u.fullName : 'O‘chirilgan xodim')}</span><small>${r.n} ta ish${wh ? ` · <em class="advw">avansdan −${fmtN(wh)}</em>` : ''}</small><b>${wh ? `<s class="old">${fmtN(r.sum)}</s> ` + fmtSum(r.sum - wh) : fmtSum(r.sum)}</b></div>`; }).join('')}</div>`)(advLedger()) : ''}
      ${oj ? `<div class="blist light">${b.items.map(x => `<div class="bi" data-act="dist" data-id="${esc(x.p.id)}"><span>${esc(x.p.data.short || x.p.data.name)}</span><small>shartnoma ${fmtN(x.f.contract)}</small><b>${fmtSum(x.amt)}</b></div>`).join('')}</div>` : ''}
    </div>`; }).join('')}
  </section>`;
}
function payBanner(pi) {
  if (!pi.any) return '';
  return `<div class="paybanner">
    <div class="pb1"><span>${pi.mine ? 'Jarayondagi ishlardan' : 'Jarayondagi ishlar'}</span><b>${fmtSum(pi.sum.work)}</b></div>
    <div class="pb1"><span>${pi.mine ? 'Yakunlangan ishlardan olishingiz kerak' : 'Yakunlangan, hali berilmagan'}</span><b>${fmtSum(pi.sum.done)}</b></div>
    <div class="pb1 faded"><span>${pi.mine ? 'Shu paytgacha olgansiz' : 'Shu paytgacha berilgan'}</span><b>${fmtSum(pi.sum.paid)}</b></div>
    ${pi.mine ? (A => { if (!A.length) return ''; const tot = A.reduce((t, a) => t + a.amt, 0), back = A.reduce((t, a) => t + a.back, 0), left = Math.max(0, tot - back);
      return `<div class="pb1 adv ${left ? '' : 'faded'}" title="${esc(A.map(a => dayOf(a.d.at) + ': ' + fmtSum(a.amt) + (a.d.deduct ? '' : ' (hali ushlab qolinmaydi)')).join('\n'))}"><span>Olingan avans</span><b>${fmtSum(tot)}</b><small>to‘langan ${fmtN(back)} · ${left ? `qoldiq <em>−${fmtN(left)}</em>` : '✓ to‘liq qaytgan'}</small></div>`; })(advLedger().byU[S.user.id] || []) : ''}
  </div>`;
}

// ================= ish ma'lumotlari va moliya (hisobchi, rais, xulosa yozuvchi) =================
// Moliya: ishchilar (ekspertlar) foizi — shartnoma summasidan; hammasining yig'indisi "ishchilarga ulush" (masalan 30%) ga teng bo'lishi kerak.
// Pul berilgani butun ish bo'yicha bitta belgi (f.paid).
function finNorm(f0) {
  const f = JSON.parse(JSON.stringify(f0 || {})); f.workers = f.workers || [];
  if (f.model !== 2) { // eski yozuvlar: foiz ishchilar summasidan edi, "berildi" har bir ishchida edi
    const pool = Number(f.poolPct) || 0;
    const allPaid = f.workers.length > 0 && f.workers.every(w => w.paid);
    f.workers = f.workers.map(w => ({ userId: w.userId, pct: +((Number(w.pct) || 0) * pool / 100).toFixed(4) }));
    f.paid = f.paid || (allPaid ? { at: Math.max(...f0.workers.map(w => w.paidAt || 0)) || Date.now(), by: f0.workers[0].paidBy || '' } : null);
    f.model = 2;
  }
  return f;
}
const finAmount = (f, w) => (Number(f.contract) || 0) * (Number(w.pct) || 0) / 100;
// Ish bo'yicha pul oqimi: shartnoma → subpodryadchik (umumiy summadan %) → xodimlar (umumiy summadan %) → qo'shimcha xarajat → sof foyda
function finCalc(f) {
  const c = Number(f.contract) || 0;
  const workers = (f.workers || []).reduce((t, w) => t + finAmount(f, w), 0);
  const extra = Number(f.extra) || 0;
  const rest = Math.max(0, c - workers - extra);                  // subpodryadchik shu qoldiqdan foiz oladi
  const sub = rest * (Number(f.subPct) || 0) / 100;
  return { contract: c, workers, extra, rest, sub, subPct: Number(f.subPct) || 0, profit: c - workers - extra - sub };
}
const parseNum = v => Number(String(v || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
function finDefault(p) { return { projectId: p.id, contract: 0, poolPct: 30, model: 2, paid: null, workers: (p.data.experts || []).map(id => ({ userId: id, pct: 0 })) }; }
const finOf = p => { const fd = getDoc('fin:' + p.id); return fd ? finNorm(fd.data) : finDefault(p); };
async function finEdit(fn, pid = S.projectId) {
  if (!canEditFin()) return;
  const p = getDoc(pid); if (!p) return;
  const f = finOf(p);
  const was = Number(f.contract) || 0; fn(f); if (!f.setAt && !was && Number(f.contract) > 0) f.setAt = Date.now(); await saveDoc('finance', 'fin:' + pid, f); render();
}
const fmtNum = v => v ? Number(v).toLocaleString('ru-RU').replace(/[\s,  ]/g, ' ') : '';
const fmtN = v => _nsp(_nf.format(Math.round(Number(v) || 0)));
const wsumHtml = v => `${fmtN(v)}<span class="su"> so‘m</span>`;
const dayOf = t => fmtDate(t).slice(0, 10);
function viewWork() {
  const p = getDoc(S.projectId);
  if (!p) return `<main><div class="empty">Ish topilmadi</div></main>`;
  const n = p.data.currentRound || 1; const st = readyState(p);
  const f = finOf(p); const k = finCalc(f);
  const pool = k.contract * (Number(f.poolPct) || 0) / 100;
  const sumPct = f.workers.reduce((a, w) => a + (Number(w.pct) || 0), 0);
  const left = (Number(f.poolPct) || 0) - sumPct; const okPct = Math.abs(left) < 0.01;
  const FE = canEditFin(); const E = FE && (!f.paid || ROLE() === 'admin');
  const experts = S.users.filter(isPayee);
  const canWord = p.data.ready || canRemark() || isWriter();
  const head = `<div class="phead2"><div class="ptitle"><h1>${docNo(p)}${esc(p.data.short || p.data.name)}</h1>
      ${p.data.short ? `<div class="psub" title="${esc(p.data.name)}">${esc(p.data.name)}</div>` : ''}
      <div class="psub">${n}-zamechaniya · yangilangan ${fmtDate(projectLastChange(p))}${p.data.customer ? ' · ' + esc(p.data.customer) : ''}</div></div>
      <div class="pbtns">${canRemark() ? '<button class="btn sm" data-act="go-remarks" title="Zamechaniyalar">📝 Zamechaniya</button>' : ''}${canCreate() ? '<button class="btn sm" data-act="edit-project" title="Ish ma’lumotlari va ekspertlar">✏️</button>' : ''}
        <button class="btn sm" ${canWord ? `data-act="word-any" data-n="${n}"` : 'disabled'} title="${canWord ? 'Word yuklab olish' : 'Hamma ekspert tayyor bo‘lgandan keyin yuklab olish mumkin'}">⬇ Word</button></div></div>
    <div class="readybar ${p.data.ready ? 'done' : ''}">
      ${p.data.ready ? `<b>✓ Zamechaniya tayyor</b><span class="small">Word yuklab olish mumkin</span>` : `<b>Jarayonda</b><span class="small">${st.list.filter(x => x.on).length} / ${st.list.length} ekspert tayyor</span>`}
      <span class="grow"></span>${readyAvatars(p, 24)}</div>`;
  if (!canSeeFin()) return `<main class="mwork">${head}<div class="card" style="margin-top:14px"><div class="muted">Bu bo‘limda siz uchun ish holati va Word fayl ko‘rinadi.</div></div></main>`;
  const files = p.data.xulosaFiles || [];
  const mand = new Set(p.data.experts || []);
  if (E && [...mand].some(id => !f.workers.some(w => w.userId === id)) && S._ensureFin !== p.id) { S._ensureFin = p.id; setTimeout(() => finEdit(ff => { for (const id of mand) if (!ff.workers.some(w => w.userId === id)) ff.workers.push({ userId: id, pct: 0 }); }, p.id), 0); }
  const ico = x => /pdf/i.test(x.mime + x.name) ? '📕' : /word|\.docx?$/i.test(x.mime + x.name) ? '📘' : /sheet|\.xlsx?$/i.test(x.mime + x.name) ? '📗' : '📄';
  const status = `<section class="card wcard stcard">
      <div class="st-row">
        <label class="ck ${p.data.accepted ? 'on' : ''} ${FE ? '' : 'dis'}" ${FE ? 'data-act="flag" data-f="accepted"' : ''} title="${p.data.accepted ? esc('Belgilangan: ' + fmtDate(p.data.accepted.at) + (p.data.accepted.by ? ' · ' + p.data.accepted.by : '')) : ''}"><span class="box">${p.data.accepted ? '✓' : ''}</span><span>🌐 Saytga yuklandi</span>${p.data.accepted ? `<small>${dayOf(p.data.accepted.at)}</small>` : ''}</label>
        ${p.data.accepted ? (p.data.accepted.url ? `<span class="xchip"><a data-act="open-link" data-id="${esc(p.id)}" title="${esc(p.data.accepted.url)}">🔗 Saytda ochish</a>${FE ? '<button class="xb" data-act="site-link" title="Havolani o‘zgartirish">✏️</button>' : ''}</span>` : (FE ? '<button class="btn sm xup" data-act="site-link">🔗 Havola qo‘shish</button>' : '')) : ''}
        <span class="st-x">
          ${files.map((x, i) => `<span class="xchip"><a data-act="x-open" data-i="${i}" title="${esc(x.name)} — ochish">${ico(x)} Xulosa${files.length > 1 ? ' ' + (i + 1) : ''}</a>${DESKTOP && DESKTOP.showFile ? `<button class="xb" data-act="x-folder" data-i="${i}" title="Papkada ko‘rsatish">🗂</button>` : ''}${FE ? `<button class="xb" data-act="x-del" data-i="${i}" title="O‘chirish">✕</button>` : ''}</span>`).join('')}
          ${files.length ? `<small class="ok">olindi ${p.data.uploaded ? dayOf(p.data.uploaded.at) : ''}</small>` : p.data.uploaded ? `<small class="ok">📝 xulosa olindi ${dayOf(p.data.uploaded.at)}</small>` : '<small class="muted">xulosa olinmagan</small>'}
          ${FE ? '<label class="btn sm xup" title="Xulosa faylini yuklash (PDF, Word…)">⬆ Xulosani yuklash<input type="file" id="xulosaFile" multiple hidden></label>' : ''}
        </span>
        <label class="ck ${f.paid ? 'on' : ''} ${canPay() && k.contract ? '' : 'dis'} st-pay" ${canPay() && k.contract ? `data-act="pay-tick" data-id="${esc(p.id)}"` : ''} title="${f.paid ? esc('Berilgan: ' + fmtDate(f.paid.at) + (f.paid.by ? ' · ' + f.paid.by : '')) : ''}"><span class="box">${f.paid ? '✓' : ''}</span><span>💸 Pul berildi</span>${f.paid ? `<small>${dayOf(f.paid.at)}</small>` : '<small>hali yo‘q</small>'}</label>
      </div>
      <div class="st-wr">${writerStatusHtml(p)}</div>
      ${FE ? `<div class="st-cancel">${p.data.cancel ? '<button class="btn sm" data-act="cancel-reason">✏️ Sababini to‘g‘rilash</button><button class="btn sm" data-act="cancel-off">↩ «Отказ»ni olib tashlash</button>' : '<button class="btn sm danger-l" data-act="cancel-on" title="Ish bekor bo‘ldi — sababini yozasiz">⛔ Отказ</button>'}</div>` : ''}
      ${files.length && DESKTOP && DESKTOP.saveFile ? `<div class="xpath">Kompyuterda: C:\\Ekspertiza\\Xulosalar\\${esc(xFolder(p))}</div>` : ''}
    </section>`;
  const L = E && finLocked(f, p.id); const EM = E && !L;   // EM — summa va foizlarni o'zgartirish mumkin
  const inpM = (id, val, ph, cls = '', mode = 'numeric') => EM ? `<input class="inp ${cls}" id="${id}" inputmode="${mode}" value="${val}" placeholder="${ph}">` : `<span class="roval ${cls}">${val || '0'}</span>`;
  const inp = (id, val, ph, cls = '', mode = 'numeric') => EM ? `<input class="inp ${cls}" id="${id}" inputmode="${mode}" value="${val}" placeholder="${ph}">` : `<span class="roval ${cls}">${val || '0'}</span>`;
  const zeroExp = f.workers.filter(w => mand.has(w.userId) && !(Number(w.pct) > 0)).map(w => (userById(w.userId) || {}).shortName || '?');
  const fin = `<section class="card wcard fincard ${E ? '' : 'ro'}">
      ${L ? `<div class="lockbar">🔒 Summa kiritilganiga 24 soatdan oshdi — o‘zgartirish uchun avval tugmani bosib sababini yozing. <button class="btn sm primary" data-act="fin-unlock">✏️ Summani o‘zgartirish</button></div>` : ''}
      ${S.finUnlock === p.id && E ? '<div class="lockbar open">✏️ O‘zgartirish ochiq (sabab yozildi). Sahifadan chiqqaningizda yana qulflanadi.</div>' : ''}
      <div class="wch">Pul taqsimoti ${f.paid ? `<span class="tag">${ROLE() === 'admin' ? 'pul berilgan — faqat admin o‘zgartira oladi' : 'pul berilgan — o‘zgartirib bo‘lmaydi'}</span>` : ''}</div>
      <div class="frow"><label>Shartnoma summasi</label><div class="fc">${f.change ? `<s class="old">${fmtN(f.change.prev)}</s>` : ''}${inpM('finContract', fmtNum(f.contract), '0', 'w-money')}<span class="u">so‘m</span>${EM && Number(f.contract) ? '<button class="btn sm ghost" data-act="sum-change" title="Summa kamaydi yoki o‘zgardi — sababi bilan">📉 O‘zgartirish</button>' : ''}</div><div class="fs"></div></div>
      ${f.change ? `<div class="chgline">📉 Summa o‘zgardi: <s>${fmtSum(f.change.prev)}</s> → <b>${fmtSum(f.contract)}</b> · <i>${esc(f.change.reason || '')}</i> <small>${dayOf(f.change.at)}${f.change.by ? ' · ' + esc(f.change.by) : ''}</small>${FE ? ' <button class="xb" data-act="sum-edit" title="To‘g‘rilash (summa yoki sabab)">✏️</button>' : ''}${E ? '<button class="xb" data-act="sum-undo" title="Eski summaga qaytarish">↩</button>' : ''}</div>` : ''}
      <div class="frow"><label>Ishchilarga</label><div class="fc">${inpM('finPool', f.poolPct ?? '', '30', 'w-pct', 'decimal')}<span class="u">% shartnomadan</span></div><div class="fs b" id="finPoolSum">${fmtSum(pool)}</div></div>
      <div class="wl-head"><span>Kim qancha oladi <small class="muted hn">(% — shartnoma summasidan)</small></span>
        <span class="pctpill ${okPct ? 'ok' : 'bad'}" id="finPctSum">${+sumPct.toFixed(2)}% / ${+(Number(f.poolPct) || 0)}%</span>
        ${EM && f.workers.length ? '<button class="btn sm" data-act="fin-even" title="Ishchilar foizini hammaga teng bo‘lib berish">⚖ Teng bo‘lish</button>' : ''}</div>
      <div class="wlist">${f.workers.map((w, i) => { const u = userById(w.userId); const fixed = mand.has(w.userId); return `<div class="wrow ${EM ? '' : 'ro'} ${fixed && !(Number(w.pct) > 0) ? 'need' : ''}">
        ${avaHtml(u || { shortName: '?' }, 24)}
        <div class="wname">${EM && !fixed ? `<select class="inp fin-user" data-i="${i}"><option value="">— xodimni tanlang —</option>${experts.concat(u && !experts.includes(u) ? [u] : []).map(x => `<option value="${esc(x.id)}" ${x.id === w.userId ? 'selected' : ''}>${esc(x.fullName)}</option>`).join('')}</select>` : `<span>${esc(u ? u.fullName : '—')}</span>${fixed ? '<small class="muted"> · zamechaniya beradi</small>' : ''}`}</div>
        <div class="wpct">${EM ? `<input class="inp fin-pct" data-i="${i}" inputmode="decimal" value="${w.pct || ''}" placeholder="0">` : `<span>${+(Number(w.pct) || 0).toFixed(2)}</span>`}<span>%</span></div>
        <div class="wsum">${f.change && Number(w.pct) > 0 ? `<s class="old">${fmtN(f.change.prev * Number(w.pct) / 100)}</s>` : ''}<span data-wsum="${i}">${wsumHtml(finAmount(f, w))}</span>${f.paid && finAmount(f, w) > 0 ? `<small class="paidon">berildi ${dayOf(f.paid.at)}</small>` : ''}</div>
        ${EM ? (fixed ? '<span class="wlock" title="Zamechaniya beruvchi ekspert — foiz berish majburiy">🔒</span>' : `<button class="xb wdel" data-act="fin-del" data-i="${i}" title="Olib tashlash">✕</button>`) : ''}
      </div>`; }).join('') || '<div class="muted small">Hali hech kim qo‘shilmagan</div>'}</div>
      ${zeroExp.length ? `<div class="small warnc">Foiz kiritilmagan: ${esc(zeroExp.join(', '))} — zamechaniya beruvchi ekspertlarga foiz berish majburiy</div>` : ''}
      <div class="small warnc" id="finPctWarn" ${okPct || !f.workers.length ? 'hidden' : ''}>${left > 0 ? `Yana ${+left.toFixed(2)}% taqsimlanmagan` : `${+(-left).toFixed(2)}% ortiqcha taqsimlangan`}</div>
      ${EM ? '<button class="btn sm ghost" data-act="fin-add" style="margin-top:8px">＋ Xodim qo‘shish (xulosa yozuvchi va b.)</button>' : ''}
      <div class="frow" style="margin-top:12px"><label>Qo‘shimcha xarajat</label><div class="fc">${inp('finExtra', fmtNum(f.extra), '0', 'w-money')}<span class="u">so‘m</span></div><div class="fs"></div></div>
      <div class="frow"><label>Subpodryadchik</label><div class="fc">${EM ? `<input class="inp w-name" id="finSubName" value="${esc(f.subName || '')}" placeholder="tashkilot nomi (bo‘lmasa bo‘sh)">` : `<span class="roval">${esc(f.subName || 'yo‘q')}</span>`}${inp('finSubPct', f.subPct || '', '0', 'w-pct', 'decimal')}<span class="u">% qoldiqdan</span></div><div class="fs" id="finSubSum">${fmtSum(k.sub)}</div></div>
      <div class="fhint small muted" id="finRestHint">Qoldiq = shartnoma − ishchilar − qo‘shimcha xarajat = <b>${fmtSum(k.rest)}</b>. Subpodryadchik foizi shu qoldiqdan olinadi.</div>
      ${(fd => { const log = (fd && fd.log) || []; if (!log.length) return ''; return `<details class="flog"><summary>🕘 O‘zgarishlar tarixi (${log.length})</summary>${log.slice().reverse().map(x => `<div class="fl1"><b>${dayOf(x.at)} ${new Date(x.at).toLocaleTimeString('ru-RU').slice(0, 5)}</b> · ${esc(x.by || '')} — <i>${esc(x.reason || '')}</i>${x.before ? `<small>oldin: shartnoma ${fmtN(x.before.contract)}, ishchilarga ${x.before.poolPct}%${(x.before.workers || []).length ? ' (' + x.before.workers.map(w => esc((userById(w.userId) || {}).shortName || '?') + ' ' + w.pct + '%').join(', ') + ')' : ''}</small>` : ''}</div>`).join('')}</details>`; })((getDoc('fin:' + p.id) || {}).data)}
    </section>`;
  return `<main class="mwork ${p.data.cancel ? 'is-cancel' : ''}">${cancelBanner(p, 'big')}${head}${custInfoHtml(p)}
    ${status}
    ${secAssignCard(p)}
    <div class="wgrid"><div class="wmain">${fin}</div>
      <aside class="wside"><section class="card wcard"><div class="wch">Natija</div><div class="profitbox" id="finProfitBox">${profitBox(k)}</div></section></aside></div>
    ${canDeleteProject(p) ? '<div class="actions bottom-acts"><button class="btn ghost sm del-link" data-act="delete-project">🗑 Ishni o‘chirish</button></div>' : ''}
  </main>`;
}
function profitBox(k) {
  const pc = v => k.contract && v ? `<small>${+(v / k.contract * 100).toFixed(1)}%</small>` : '';
  return `<div class="pfl"><span>Shartnoma summasi</span><b>${fmtSum(k.contract)}</b></div>
    <div class="pfl minus"><span>− Xodimlarga ${pc(k.workers)}</span><b>${fmtSum(k.workers)}</b></div>
    <div class="pfl minus"><span>− Qo‘shimcha xarajat ${pc(k.extra)}</span><b>${fmtSum(k.extra)}</b></div>
    <div class="pfl rest"><span>Qoldiq</span><b>${fmtSum(k.rest)}</b></div>
    <div class="pfl minus"><span>− Subpodryadchikka ${k.subPct ? `<small>${+k.subPct.toFixed(2)}% qoldiqdan</small>` : ''}</span><b>${fmtSum(k.sub)}</b></div>
    <div class="pfl total ${k.profit < 0 ? 'neg' : ''}"><span>Sof foyda</span><b>${fmtSum(k.profit)}</b></div>`;
}
// Rahbar: ishchilarga pul berildi (faqat "paid" belgisi o'zgaradi — boshqa ma'lumotlarga tegmaydi)
async function setPaid(pid) {
  if (!canPay()) return;
  const p = getDoc(pid); const fd = getDoc('fin:' + pid); if (!p || !fd) return;
  const f = finNorm(fd.data); const tot = f.workers.reduce((t, w) => t + finAmount(f, w), 0);
  if (fd.data.paid) { if (!await confirmBox(`«${p.data.short || p.data.name}»: «pul berildi» belgisi olib tashlansinmi?`, 'Ha, olib tashlash')) return; }
  else if (!tot) { toast('Bu ishda ishchilarga summa taqsimlanmagan'); return; }
  await saveDoc('finance', 'fin:' + pid, { ...fd.data, paid: fd.data.paid ? null : { at: Date.now(), by: S.user.shortName } });
  render();
}
function distHtml(p) {
  const f = finOf(p); const k = finCalc(f); const mand = new Set(p.data.experts || []);
  return `${cancelBanner(p)}<h2 style="margin:0 0 4px">${esc(p.data.short || p.data.name)}</h2><div class="small muted" style="margin-bottom:12px">${esc(p.data.name)}</div>
    <div class="dlist">${f.workers.filter(w => w.userId).map(w => { const u = userById(w.userId); return `<div class="drow">${avaHtml(u || { shortName: '?' }, 24)}<span><b>${esc(u ? u.fullName : '—')}</b><small>${mand.has(w.userId) ? 'zamechaniya beradi' : roleName(u && u.role)}</small></span><em>${+(Number(w.pct) || 0).toFixed(2)}%</em><b class="r">${fmtSum(finAmount(f, w))}${f.paid && finAmount(f, w) > 0 ? `<small class="paidon">berildi ${dayOf(f.paid.at)}</small>` : ''}</b></div>`; }).join('') || '<div class="muted small">Taqsimlanmagan</div>'}</div>
    ${f.change ? `<div class="chgline">📉 Summa o‘zgardi: <s>${fmtSum(f.change.prev)}</s> → <b>${fmtSum(f.contract)}</b> · <i>${esc(f.change.reason || '')}</i></div>` : ''}
    <div class="profitbox" style="margin-top:12px">${profitBox(k)}</div>
    <div class="small muted" style="margin-top:8px">${f.paid ? '💸 Ishchilarga pul berilgan: ' + dayOf(f.paid.at) : 'Ishchilarga pul hali berilmagan'}</div>
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="open">Ishni ochish</button><button class="btn primary" data-a="close">Yopish</button></div>`;
}
function showDist(pid) {
  const p = getDoc(pid); if (!p) return;
  const ov = modal(distHtml(p));
  ov.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return; ov.remove(); if (a.dataset.a === 'open') go({ view: 'project', projectId: pid, roundView: null }); };
}
function finLive() {
  // yozish paytida summalarni qayta chizmasdan yangilash
  const p = getDoc(S.projectId); if (!p) return;
  const f = finOf(p);
  if ($('#finContract')) f.contract = parseNum($('#finContract').value);
  if ($('#finPool')) f.poolPct = parseNum($('#finPool').value);
  if ($('#finSubPct')) f.subPct = parseNum($('#finSubPct').value);
  if ($('#finSubName')) f.subName = $('#finSubName').value.trim();
  if ($('#finExtra')) f.extra = parseNum($('#finExtra').value);
  document.querySelectorAll('.fin-pct').forEach(el => { f.workers[+el.dataset.i].pct = parseNum(el.value); });
  const k = finCalc(f); if ($('#finSubSum')) $('#finSubSum').textContent = fmtSum(k.sub); if ($('#finProfitBox')) $('#finProfitBox').innerHTML = profitBox(k);
  if ($('#finPoolSum')) $('#finPoolSum').textContent = fmtSum(f.contract * f.poolPct / 100);
  f.workers.forEach((w, i) => { const el = document.querySelector(`[data-wsum="${i}"]`); if (el) el.innerHTML = wsumHtml(finAmount(f, w)); });
  const sp = f.workers.reduce((a, w) => a + (Number(w.pct) || 0), 0); const lf = (Number(f.poolPct) || 0) - sp; const ok = Math.abs(lf) < 0.01;
  const e2 = $('#finPctSum'); if (e2) { e2.textContent = `${+sp.toFixed(2)}% / ${+(Number(f.poolPct) || 0)}%`; e2.className = 'pctpill ' + (ok ? 'ok' : 'bad'); }
  const e4 = $('#finRestHint b'); if (e4) e4.textContent = fmtSum(k.rest);
  if (!f.setAt && Number(f.contract) > 0 && !Number(((getDoc('fin:' + S.projectId) || {}).data || {}).contract)) f.setAt = Date.now();
  const e3 = $('#finPctWarn'); if (e3) { e3.hidden = ok || !f.workers.length; e3.textContent = lf > 0 ? `Yana ${+lf.toFixed(2)}% taqsimlanmagan` : `${+(-lf).toFixed(2)}% ortiqcha taqsimlangan`; }
  return f;
}
let finTimer = null;
function finSaveSoon() { clearTimeout(finTimer); finTimer = setTimeout(async () => { const f = finLive(); if (f && canEditFin()) await saveDoc('finance', 'fin:' + S.projectId, f); }, 600); }

const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const ymOf = t => { const d = new Date(t); return d.getFullYear() * 100 + d.getMonth() + 1; };
const ymName = k => `${MONTHS[k % 100 - 1]} ${Math.floor(k / 100)}`;
// har bir ish: moliya va yakunlangan sana (xulosa olingan kun)
function finRows() {
  return docs('project').map(p => { const fd = getDoc('fin:' + p.id); const f = fd ? finNorm(fd.data) : null; const k = f && Number(f.contract) ? finCalc(f) : null;
    return { p, f, k, doneAt: p.data.uploaded ? (p.data.uploaded.at || p.data.createdAt || 0) : p.data.cancel ? (p.data.cancel.at || 0) : null }; })
    .sort((a, b) => (b.doneAt || b.p.data.createdAt || 0) - (a.doneAt || a.p.data.createdAt || 0));
}
const sumUp = rows => rows.reduce((T, x) => { T.n++; if (x.k) { for (const key of ['contract', 'sub', 'workers', 'extra', 'profit']) T[key] += x.k[key]; } else T.nofin++; return T; }, { n: 0, nofin: 0, contract: 0, sub: 0, workers: 0, extra: 0, profit: 0 });
function reportPeriods(R) {
  const now = new Date(); const cm = ymOf(now); const pm = ymOf(new Date(now.getFullYear(), now.getMonth() - 1, 1)); const py = now.getFullYear() - 1;
  const done = R.filter(x => x.doneAt);
  return [
    { key: 'work', title: 'Yakunlanmagan ishlar', sub: 'xulosa hali olinmagan — kutilayotgan', rows: R.filter(x => !x.doneAt), cls: 'w' },
    { key: 'cm', title: `Shu oy — ${ymName(cm)}`, sub: 'xulosa olingan ishlar', rows: done.filter(x => ymOf(x.doneAt) === cm) },
    { key: 'pm', title: `O‘tgan oy — ${ymName(pm)}`, sub: 'xulosa olingan ishlar', rows: done.filter(x => ymOf(x.doneAt) === pm) },
    { key: 'py', title: `O‘tgan yil — ${py}`, sub: 'xulosa olingan ishlar', rows: done.filter(x => new Date(x.doneAt).getFullYear() === py) },
    { key: 'all', title: 'Jami', sub: 'barcha yakunlangan ishlar', rows: done, cls: 'g' },
  ].map(c => { const T = sumUp(c.rows);
    const fn = c.key === 'cm' ? (e => ymOf(e.data.at) === cm) : c.key === 'pm' ? (e => ymOf(e.data.at) === pm) : c.key === 'py' ? (e => new Date(e.data.at).getFullYear() === py) : c.key === 'all' ? (() => true) : null;
    if (fn) { T.exp = expSum(fn); T.profit -= T.exp; }
    return { ...c, T }; });
}
function periodCard(c) {
  const T = c.T;
  return `<section class="pcard ${c.cls || ''} ${S.repPeriod === c.key ? 'sel' : ''}" data-act="rep-period" data-k="${c.key}" title="Bosing — shu davrdagi ishlar ro‘yxati">
    <div class="pc-h"><b>${esc(c.title)}</b><small>${T.n} ta ish · ${esc(c.sub)}</small></div>
    <div class="pc-r"><span>Shartnoma summasi</span><b>${fmtSum(T.contract)}</b></div>
    <div class="pc-r m"><span>− Ishchilarga</span><b>${fmtSum(T.workers)}</b></div>
    <div class="pc-r m"><span>− Qo‘shimcha xarajatlar</span><b>${fmtSum(T.extra)}</b></div>
    <div class="pc-r m"><span>− Subpodryadchiklarga</span><b>${fmtSum(T.sub)}</b></div>
    ${T.exp != null ? `<div class="pc-r m"><span>− Umumiy chiqimlar</span><b>${fmtSum(T.exp)}</b></div>` : ''}
    <div class="pc-r tot ${T.profit < 0 ? 'neg' : ''}"><span>${c.key === 'work' ? 'Kutilayotgan foyda' : 'Sof foyda'}</span><b>${fmtSum(T.profit)}</b></div>
    ${T.nofin ? `<div class="pc-note">${T.nofin} ta ishga summa kiritilmagan</div>` : ''}
  </section>`;
}
function viewReport() {
  const R = finRows(); const P = reportPeriods(R);
  const months = {}; for (const x of R) if (x.doneAt) (months[ymOf(x.doneAt)] = months[ymOf(x.doneAt)] || []).push(x);
  for (const e of expenses()) { const k = ymOf(e.data.at); if (!months[k]) months[k] = []; }
  const mk = Object.keys(months).map(Number).sort((a, b) => b - a);
  return `<main class="mreport">
    <div class="rhead"><h1>Hisobot</h1>${repPanelBtns()}<span class="grow"></span>
      ${canEditFin() ? '<button class="btn sm" data-act="report-pdf" title="Hisobotni PDF faylga">📄 PDF</button>' : ''}
      <button class="btn sm" data-act="report-xlsx" title="Excel faylga (oyma-oy)">⬇ Excel</button></div>
    ${S.repPanel === 'exp' ? expPanel() : ''}
    <div class="pcards">${P.map(periodCard).join('')}</div>
    ${(() => { const c = P.find(x => x.key === S.repPeriod); if (!c) return ''; return `<section class="plist-sel">
      <div class="ps-h"><b>${esc(c.title)}</b><span class="muted small">${c.rows.length} ta ish</span><span class="grow"></span><button class="btn sm ghost" data-act="rep-period" data-k="${c.key}">✕ Yopish</button></div>
      <div class="rt mt"><div class="rt-h"><span>Ish</span><span>Sana</span><span>Shartnoma</span><span>Ishchilarga</span><span>Xarajat</span><span>Subpodryadchik</span><span>Sof foyda</span></div>
      ${c.rows.map(({ p, k, doneAt }) => `<div class="rt-r" data-act="dist" data-id="${esc(p.id)}"><span class="rt-name"><i class="dot ${doneAt ? 'done' : ''}"></i><span><b>${esc(p.data.short || p.data.name)}</b><small>${esc(p.data.name)}</small></span></span><span class="n"><small>${doneAt ? dayOf(doneAt) : 'jarayonda'}${p.data.cancel ? ' · ⛔ отказ' : ''}</small></span>${k ? `<span class="n">${fmtN(k.contract)}</span><span class="n">${fmtN(k.workers)}</span><span class="n">${fmtN(k.extra)}</span><span class="n">${fmtN(k.sub)}</span><span class="n pr ${k.profit < 0 ? 'neg' : ''}">${fmtN(k.profit)}</span><span class="rt-mini">shartnoma ${fmtN(k.contract)} · ishchilarga ${fmtN(k.workers)}</span>` : '<span class="n none">summa yo‘q</span><span class="n"></span><span class="n"></span><span class="n"></span><span class="n pr none">—</span><span class="rt-mini">summa kiritilmagan</span>'}</div>`).join('') || '<div class="empty">Bu davrda ish yo‘q</div>'}</div></section>`; })()}
    <h2 class="rh2">Oyma-oy <small class="muted">(xulosa olingan oy bo‘yicha, summalar so‘mda)</small></h2>
    <div class="rt mt">
      <div class="rt-h"><span>Oy</span><span>Ishlar</span><span>Shartnoma</span><span>Ishchilarga</span><span title="Qo‘shimcha xarajat + umumiy chiqimlar">Xarajat</span><span>Subpodryadchik</span><span>Sof foyda</span></div>
      ${mk.map(m => { const T = sumUp(months[m]); const ex = expSum(e => ymOf(e.data.at) === m); T.extra += ex; T.profit -= ex; const open = String(S.repMonth) === String(m); return `
        <div class="rt-r ${open ? 'open' : ''}" data-act="rep-month" data-m="${m}"><span class="rt-name"><span><b>${open ? '▾' : '▸'} ${ymName(m)}</b></span></span><span class="n">${T.n}</span><span class="n">${fmtN(T.contract)}</span><span class="n">${fmtN(T.workers)}</span><span class="n">${fmtN(T.extra)}</span><span class="n">${fmtN(T.sub)}</span><span class="n pr ${T.profit < 0 ? 'neg' : ''}">${fmtN(T.profit)}</span><span class="rt-mini">${T.n} ta ish · shartnoma ${fmtN(T.contract)} · ishchilarga ${fmtN(T.workers)}</span></div>
        ${open ? months[m].map(({ p, k, doneAt }) => `<div class="rt-r sub ${p.data.cancel ? 'cx' : ''}" data-act="dist" data-id="${esc(p.id)}"><span class="rt-name"><span><b>${esc(p.data.short || p.data.name)}</b><small>${dayOf(doneAt)}${p.data.cancel ? ' · ⛔ отказ' : ''}</small></span></span><span class="n"></span>${k ? `<span class="n">${fmtN(k.contract)}</span><span class="n">${fmtN(k.workers)}</span><span class="n">${fmtN(k.extra)}</span><span class="n">${fmtN(k.sub)}</span><span class="n pr ${k.profit < 0 ? 'neg' : ''}">${fmtN(k.profit)}</span><span class="rt-mini">shartnoma ${fmtN(k.contract)} · ishchilarga ${fmtN(k.workers)}</span>` : '<span class="n none">summa yo‘q</span><span class="n"></span><span class="n"></span><span class="n"></span><span class="n pr none">—</span><span class="rt-mini">summa kiritilmagan</span>'}</div>`).join('') : ''}`; }).join('') || '<div class="empty">Hali yakunlangan ish yo‘q</div>'}
    </div>
  </main>`;
}
function staffData() {
  const per = {};
  for (const u of S.users.filter(isPayee)) per[u.id] = { total: 0, paid: 0, pending: 0, items: [] };
  for (const { p, f } of finRows()) {
    if (!f) continue; const mand = new Set(p.data.experts || []);
    for (const w of f.workers) {
      if (!w.userId) continue; const amt = finAmount(f, w); if (!amt) continue;
      const r = per[w.userId] = per[w.userId] || { total: 0, paid: 0, pending: 0, items: [] };
      r.total += amt; if (f.paid) r.paid += amt; else r.pending += amt;
      r.items.push({ p, f, w, amt, task: mand.has(w.userId) ? 'Zamechaniya bergan' : roleName((userById(w.userId) || {}).role) });
    }
  }
  const L = advLedger();
  for (const id in per) { const A = L.byU[id] || []; per[id].adv = A; per[id].advTot = A.reduce((t, a) => t + a.amt, 0); per[id].advBack = A.reduce((t, a) => t + a.back, 0); per[id].advLeft = Math.max(0, per[id].advTot - per[id].advBack); }
  for (const id in L.byU) if (!per[id]) { const A = L.byU[id]; const t = A.reduce((x, a) => x + a.amt, 0), bk = A.reduce((x, a) => x + a.back, 0); per[id] = { total: 0, paid: 0, pending: 0, items: [], adv: A, advTot: t, advBack: bk, advLeft: Math.max(0, t - bk) }; }
  return Object.entries(per).filter(([, r]) => r.total || r.adv.length || canEditFin()).sort((a, b) => b[1].total - a[1].total || b[1].advLeft - a[1].advLeft);
}
function advUserHtml(u, r) {
  const E = canEditFin();
  return `<div class="sf-adv">
    <div class="sfa-h"><b>💵 Avanslar</b>${r.adv.length ? `<span class="small muted">berilgan ${fmtN(r.advTot)} · to‘langan ${fmtN(r.advBack)}</span>` : '<span class="small muted">avans berilmagan</span>'}
      ${E ? `<span class="grow"></span><span class="av-f"><input class="inp av-sum" data-u="${esc(u.id)}" inputmode="numeric" placeholder="Avans summasi"><label class="xb" title="Chek qo‘shish">📎<input type="file" class="av-file" data-u="${esc(u.id)}" accept="image/*,.pdf" multiple hidden></label><button class="btn sm primary" data-act="adv-add" data-u="${esc(u.id)}">➕ Avans berish</button></span>` : ''}</div>
    ${r.adv.length ? `<div class="av-rows">${r.adv.slice().reverse().map(a => { const rest = Math.max(0, a.amt - a.back); const done = a.amt > 0 && rest <= 0; return `<div class="av-r ${done ? 'done' : ''}">
      <label class="ck sm ${a.d.deduct ? 'on' : ''} ${E && !a.back ? '' : 'dis'}" ${E && !a.back ? `data-act="adv-tick" data-id="${esc(a.id)}"` : ''} title="${a.d.deduct ? esc('Ishlaridan ushlab qolinmoqda · ' + fmtDate(a.d.deduct.at)) : 'Belgi qo‘ysangiz, avans xodimning ishlaridan ushlab qolinadi'}"><span class="box">${a.d.deduct ? '✓' : ''}</span></label>
      <span class="av-d">${dayOf(a.d.at)}</span><b class="av-a">${fmtSum(a.amt)}</b>
      ${a.back ? `<span class="av-back">to‘langan ${fmtN(a.back)}</span>` : ''}
      ${done ? '<span class="av-ok">✓ to‘liq qaytgan</span>' : `<span class="av-rest">qoldiq <b>−${fmtN(rest)}</b></span>`}
      ${S.chkOpen ? chkChips(a.d.receipts, 'adv', a.id) : (a.d.receipts || []).length ? `<span class="chk" data-act="chk-tog" title="Cheklarni ko‘rsatish">🧾 ${(a.d.receipts || []).length}</span>` : ''}
      <span class="grow"></span>${E && !a.back ? `<button class="xb" data-act="adv-del" data-id="${esc(a.id)}" title="O‘chirish">✕</button>` : ''}
    </div>`; }).join('')}</div>` : ''}
  </div>`;
}
function viewStaff() {
  const D = staffData();
  return `<main class="mreport">
    ${staffTabs('staff')}<div class="rhead"><h1>Avans berish</h1>${(t => t ? `<span class="sf-tot" title="Barcha xodimlarning to‘lanmagan avanslari">avanslar qoldig‘i <b>−${fmtN(t)}</b></span>` : '')(D.reduce((x, [, r]) => x + r.advLeft, 0))}<span class="grow"></span><span class="small muted">eng ko‘p olganidan boshlab</span></div>
    <div class="stf">${D.map(([id, r], i) => { const u = userById(id); const open = S.reportUser === id; return `
      <div class="sf-r ${open ? 'open' : ''}" data-act="rep-user" data-id="${esc(id)}">
        <span class="sf-n">${i + 1}</span>${avaHtml(u || { shortName: '?' }, 34)}
        <span class="sf-name"><b>${esc(u ? u.fullName : 'O‘chirilgan xodim')}</b><small>${u ? roleName(u.role) : ''} · ${r.items.length} ta ishda</small></span>
        ${r.advLeft ? `<span class="sf-advl" title="Avans qoldig‘i (hali to‘lanmagan)">−${fmtN(r.advLeft)}<small>avans qoldig‘i${r.advBack ? ' · to‘langan ' + fmtN(r.advBack) : ''}</small></span>` : r.adv.length ? '<span class="sf-advl ok"><small>avans to‘liq qaytgan</small></span>' : ''}
        <span class="sf-sum"><b>${fmtSum(r.total)}</b><small>berilgan ${fmtN(r.paid)} · berilmagan ${fmtN(r.pending)}</small></span>
      </div>
      ${open ? `<div class="sf-list">${advUserHtml(u || { id }, r)}${r.items.map(x => `<div class="sf-w" data-act="dist" data-id="${esc(x.p.id)}" title="Shu ish qanday taqsimlangan">
          <span><b>${esc(x.p.data.short || x.p.data.name)}</b><small>${esc(x.task)} · ${+(Number(x.w.pct) || 0).toFixed(2)}%</small></span>
          <em class="${x.f.paid ? 'okc' : ''}">${x.f.paid ? 'berilgan ' + dayOf(x.f.paid.at) : 'berilmagan'}</em><b>${fmtSum(x.amt)}</b></div>`).join('')}</div>` : ''}`; }).join('') || '<div class="empty">Hali hech kimga pul taqsimlanmagan</div>'}</div>
  </main>`;
}

// ================= hisobotni PDF'ga (Rahbar, Boshqaruvchi, admin) =================
function reportPdfHtml() {
  const R = finRows(); const P = reportPeriods(R); const st = settings(); const n = v => fmtN(v);
  const months = {}; for (const x of R) if (x.doneAt) (months[ymOf(x.doneAt)] = months[ymOf(x.doneAt)] || []).push(x);
  for (const e of expenses()) { const k = ymOf(e.data.at); if (!months[k]) months[k] = []; }
  const mk = Object.keys(months).map(Number).sort((a, b) => b - a);
  const cm = ymOf(Date.now()); const ex = expenses().filter(e => ymOf(e.data.at) === cm);
  const D = staffData();
  const th = a => `<tr>${a.map(x => `<th>${x}</th>`).join('')}</tr>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Hisobot</title><style>
    @page{size:A4 landscape;margin:12mm}body{font-family:Calibri,'Segoe UI',Arial,sans-serif;font-size:10.5pt;color:#1f2a3a;margin:0}
    h1{font-size:17pt;margin:0;color:#2f6fde}h2{font-size:12.5pt;margin:16px 0 6px;color:#2f6fde;border-bottom:1.5px solid #2f6fde;padding-bottom:3px}
    .sub{color:#6b7789;font-size:9.5pt;margin:2px 0 8px}table{width:100%;border-collapse:collapse;page-break-inside:auto}tr{page-break-inside:avoid}
    th{background:#2f6fde;color:#fff;font-weight:700;padding:5px 6px;text-align:left;font-size:9.5pt}td{padding:4px 6px;border-bottom:1px solid #d3dae4}
    td.n,th.n{text-align:right;white-space:nowrap}tr:nth-child(even) td{background:#f5f8fc}.tot td{font-weight:700;background:#eaf1fd!important}
    .pos{color:#1f9d55;font-weight:700}.neg{color:#d93b30;font-weight:700}
  </style></head><body>
  <h1>${esc(st.orgName || 'Ekspertiza')} — moliyaviy hisobot</h1><div class="sub">Tuzilgan: ${fmtDate(Date.now())} · ${esc(S.user.fullName || S.user.shortName)} · summalar so‘mda</div>
  <h2>Davrlar bo‘yicha</h2><table>${th(['Davr', 'Ishlar', 'Shartnoma', 'Ishchilarga', 'Qo‘sh. xarajat', 'Subpodryadchik', 'Umumiy chiqimlar', 'Sof foyda']).replace(/<th>(Ishlar|Shartnoma|Ishchilarga|Qo‘sh. xarajat|Subpodryadchik|Umumiy chiqimlar|Sof foyda)<\/th>/g, '<th class="n">$1</th>')}
    ${P.map(c => `<tr><td><b>${esc(c.title)}</b></td><td class="n">${c.T.n}</td><td class="n">${n(c.T.contract)}</td><td class="n">${n(c.T.workers)}</td><td class="n">${n(c.T.extra)}</td><td class="n">${n(c.T.sub)}</td><td class="n">${c.T.exp != null ? n(c.T.exp) : '—'}</td><td class="n ${c.T.profit < 0 ? 'neg' : 'pos'}">${n(c.T.profit)}</td></tr>`).join('')}</table>
  <h2>Oyma-oy</h2><table>${th(['Oy', 'Ishlar', 'Shartnoma', 'Ishchilarga', 'Xarajat (+chiqim)', 'Subpodryadchik', 'Sof foyda']).replace(/<th>(?!Oy)/g, '<th class="n">')}
    ${mk.map(m => { const T = sumUp(months[m]); const e = expSum(x => ymOf(x.data.at) === m); return `<tr><td>${ymName(m)}</td><td class="n">${T.n}</td><td class="n">${n(T.contract)}</td><td class="n">${n(T.workers)}</td><td class="n">${n(T.extra + e)}</td><td class="n">${n(T.sub)}</td><td class="n ${T.profit - e < 0 ? 'neg' : 'pos'}">${n(T.profit - e)}</td></tr>`; }).join('') || '<tr><td colspan="7">—</td></tr>'}</table>
  <h2>Umumiy chiqimlar — ${ymName(cm)}</h2><table>${th(['Sana', 'Chiqim', 'Kiritgan', 'Summa']).replace('<th>Summa', '<th class="n">Summa')}
    ${ex.map(e => `<tr><td>${dayOf(e.data.at)}</td><td>${esc(e.data.name)}</td><td>${esc(e.data.by || '')}</td><td class="n">${n(e.data.amount)}</td></tr>`).join('') || '<tr><td colspan="4">Bu oyda chiqim yo‘q</td></tr>'}
    <tr class="tot"><td></td><td>Jami</td><td></td><td class="n">${n(ex.reduce((t, e) => t + (Number(e.data.amount) || 0), 0))}</td></tr></table>
  <h2>Xodimlar</h2><table>${th(['Xodim', 'Lavozim', 'Ishlar', 'Jami', 'Berilgan', 'Berilmagan', 'Olingan avans', 'Avans qoldig‘i']).replace(/<th>(?!Xodim|Lavozim)/g, '<th class="n">')}
    ${D.map(([id, r]) => { const u = userById(id) || {}; return `<tr><td>${esc(u.fullName || '—')}</td><td>${esc(roleName(u.role))}</td><td class="n">${r.items.length}</td><td class="n">${n(r.total)}</td><td class="n">${n(r.paid)}</td><td class="n">${n(r.pending)}</td><td class="n">${r.advTot ? n(r.advTot) : ''}</td><td class="n ${r.advLeft ? 'neg' : ''}">${r.advLeft ? '−' + n(r.advLeft) : ''}</td></tr>`; }).join('')}</table>
  </body></html>`;
}
async function exportReportPdf() {
  const html = reportPdfHtml(); const name = `Hisobot ${todayStr()}.pdf`;
  if (DESKTOP && DESKTOP.htmlPdf) {   // Windows dasturi: to'g'ridan-to'g'ri PDF fayl
    try { toast('PDF tayyorlanmoqda…'); const b = await DESKTOP.htmlPdf(ALF.on() ? ALF.html(html) : html, true);
      if (DESKTOP.saveDownload) { const f = await DESKTOP.saveDownload(name, b); toast('📄 PDF saqlandi: ' + f, 6000); } else downloadBlob(new Blob([b], { type: 'application/pdf' }), name); return; } catch (e) { console.warn(e); }
  }
  // Brauzer va telefon: chop etish oynasi — «PDF sifatida saqlash» ni tanlang
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
  toast('Chop etish oynasida «PDF sifatida saqlash» (Save as PDF) ni tanlang', 6000);
  setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) {} setTimeout(() => f.remove(), 60000); }, 400);
}

// ================= hisobotni Excel'ga yuklab olish =================
const _ls = {};
function loadScript(src) {   // har bir kutubxona bir marta yuklanadi
  return _ls[src] || (_ls[src] = new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = e => { delete _ls[src]; s.remove(); no(new Error('Fayl yuklanmadi: ' + src)); }; document.head.appendChild(s); }));
}
// Excel uchun umumiy uslublar
// Hamma kataklarga bir xil shrift (Calibri) — nomi yozilmagan kataklarni Excel boshqa shriftda ko'rsatardi
function xlsFonts(wb) {
  const F = 'Calibri';
  wb.eachSheet(ws => {
    ws.properties.defaultRowHeight = 18;
    ws.eachRow({ includeEmpty: false }, row => row.eachCell({ includeEmpty: true }, c => {
      c.font = { size: 11, ...(c.font || {}), name: F, family: 2 };
      const v = c.value; if (v && v.richText) c.value = { richText: v.richText.map(r => ({ ...r, font: { size: 11, ...(r.font || {}), name: F, family: 2 } })) };
      if (!c.alignment || !c.alignment.vertical) c.alignment = { ...(c.alignment || {}), vertical: 'middle' };
    }));
  });
}
function xlsKit(wb) {
  const BLUE = 'FF2F6FDE', LIGHT = 'FFEAF1FD', GREY = 'FF8A94A6', GREEN = 'FF1F9D55';
  const thin = { style: 'thin', color: { argb: 'FFD3DAE4' } }; const border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
  return { BLUE, LIGHT, GREY, GREEN, border, fill, money: '#,##0', pctf: '0.##"%"',
    head: row => { row.height = 28; row.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill(BLUE); c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }; c.border = border; }); },
    box: row => row.eachCell({ includeEmpty: true }, c => { c.border = border; c.alignment = { ...(c.alignment || {}), vertical: 'top', wrapText: true }; }),
    title: (ws, text, cols, sub) => { ws.mergeCells(1, 1, 1, cols); const c = ws.getCell(1, 1); c.value = text; c.font = { bold: true, size: 14, color: { argb: BLUE } }; ws.getRow(1).height = 22;
      ws.mergeCells(2, 1, 2, cols); const d = ws.getCell(2, 1); d.value = (sub ? sub + ' · ' : '') + 'tuzilgan: ' + new Date().toLocaleDateString('ru-RU') + ' · summalar so‘mda'; d.font = { italic: true, color: { argb: GREY } }; },
    save: async (wb, name) => { xlsFonts(wb); const buf = await wb.xlsx.writeBuffer(); downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name); } };
}
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Guruh qatori (yig'indi) + uning ichidagi yashirin qatorlar: chapdagi [+] tugmasi bilan ochiladi / yopiladi
function xlsGroup(ws, X, rn, summary, items, cols, opt = {}) {
  const r = ws.getRow(rn); r.values = summary; r.height = 22;
  for (let c = 1; c <= cols; c++) { const cell = r.getCell(c); cell.font = { bold: true, color: { argb: c === 1 ? X.BLUE : 'FF1F2A3A' }, size: c === 1 ? 12 : 11 }; cell.fill = X.fill(opt.fill || X.LIGHT); cell.border = X.border; cell.alignment = { vertical: 'middle', wrapText: c === 1 }; if (opt.money && opt.money.includes(c)) cell.numFmt = X.money; }
  if (opt.green) { const g = r.getCell(opt.green); g.font = { bold: true, size: 12, color: { argb: X.GREEN } }; }
  rn++;
  for (const it of items) {
    const row = ws.getRow(rn++); row.values = it.values; row.outlineLevel = 1; row.hidden = true;
    for (let c = 1; c <= cols; c++) { const cell = row.getCell(c); cell.border = X.border; cell.alignment = { vertical: 'top', wrapText: true, indent: c === 1 ? 1 : 0 }; if (opt.money && opt.money.includes(c)) cell.numFmt = X.money; if (it.grey) cell.font = { color: { argb: X.GREY } }; }
    if (opt.date) opt.date.forEach(c => row.getCell(c).numFmt = 'dd.mm.yyyy');
    if (opt.pct) row.getCell(opt.pct).numFmt = X.pctf;
    if (opt.green) row.getCell(opt.green).font = { bold: true, color: { argb: X.GREEN } };
  }
  return rn;
}
async function exportReportXlsx() {
  toast('Excel tayyorlanmoqda…');
  try {
    await loadScript('vendor/exceljs.min.js');
    const wb = new ExcelJS.Workbook(); wb.creator = 'Ekspertiza'; wb.created = new Date(); const X = xlsKit(wb);
    const R = finRows(); const uName = id => (userById(id) || {}).fullName || 'O‘chirilgan xodim';
    const workVals = ({ p, f, k, doneAt }) => [(p.data.short || p.data.name) + (p.data.cancel ? ' — ОТКАЗ: ' + (p.data.cancel.reason || '') : '') + (f && f.change ? ` (summa ${fmtN(f.change.prev)} → ${fmtN(f.contract)}: ${f.change.reason || ''})` : ''), doneAt ? new Date(doneAt) : 'jarayonda', k ? k.contract : null, k ? Math.round(k.workers) : null, k ? Math.round(k.extra) : null, k ? Math.round(k.sub) : null, k ? Math.round(k.profit) : null, f && f.paid ? 'berildi ' + dayOf(f.paid.at) : (k && k.workers ? 'berilmagan' : '')];
    const HDR = ['Davr / ish', 'Ishlar / sana', 'Shartnoma', 'Ishchilarga', 'Qo‘sh. xarajat', 'Subpodryadchik', 'Sof foyda', 'Ishchilar puli'];
    const setup = (ws, title, sub) => { ws.columns = [{ width: 44 }, { width: 13 }, { width: 15 }, { width: 15 }, { width: 14 }, { width: 15 }, { width: 16 }, { width: 18 }];
      ws.properties.outlineProperties = { summaryBelow: false, summaryRight: false }; ws.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
      X.title(ws, title, 8, sub); const h = ws.getRow(4); h.values = HDR; X.head(h); };
    const sumVals = (label, T) => [label, `${T.n} ta ish`, T.contract, Math.round(T.workers), Math.round(T.extra), Math.round(T.sub), Math.round(T.profit), ''];
    const gopt = { money: [3, 4, 5, 6, 7], date: [2], green: 7 };
    // 1) Umumiy — davrlar (har biri yopiq, [+] bilan ochiladi)
    const ws1 = wb.addWorksheet('Umumiy'); setup(ws1, 'Ekspertiza — moliyaviy hisobot', 'chapdagi [+] tugmasi — ishlar ro‘yxatini ochadi');
    let rn = 5;
    for (const c of reportPeriods(R)) rn = xlsGroup(ws1, X, rn, sumVals(c.title, c.T), c.rows.map(r => ({ values: workVals(r) })), 8, { ...gopt, fill: c.cls === 'g' ? 'FFE3F6EA' : c.cls === 'w' ? 'FFFFF3D6' : X.LIGHT });
    // 2) Oyma-oy
    const ws2 = wb.addWorksheet('Oyma-oy'); setup(ws2, 'Qilingan ishlar — oyma-oy', 'xulosa olingan oy bo‘yicha · [+] — oy ishlari');
    rn = 5;
    const months = {}; for (const r of R) if (r.doneAt) (months[ymOf(r.doneAt)] = months[ymOf(r.doneAt)] || []).push(r);
    for (const m of Object.keys(months).map(Number).sort((a, b) => b - a)) rn = xlsGroup(ws2, X, rn, sumVals(ymName(m), sumUp(months[m])), months[m].map(r => ({ values: workVals(r) })), 8, gopt);
    const open = R.filter(r => !r.doneAt); if (open.length) rn = xlsGroup(ws2, X, rn, sumVals('Yakunlanmagan ishlar', sumUp(open)), open.map(r => ({ values: workVals(r) })), 8, { ...gopt, fill: 'FFFFF3D6' });
    // 3) Xodimlar
    const ws3 = wb.addWorksheet('Xodimlar');
    ws3.columns = [{ width: 40 }, { width: 22 }, { width: 10 }, { width: 16 }, { width: 20 }, { width: 15 }, { width: 15 }, { width: 15 }];
    ws3.properties.outlineProperties = { summaryBelow: false, summaryRight: false }; ws3.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
    X.title(ws3, 'Xodimlar — kim qancha oladi', 8, 'eng ko‘p olganidan boshlab · [+] — xodimning ishlari va avanslari');
    const h3 = ws3.getRow(4); h3.values = ['Xodim / ish', 'Lavozim / vazifa', 'Ishlar / %', 'Summa', 'Berilgan', 'Olingan avans', 'Avansdan to‘langan', 'Avans qoldig‘i']; X.head(h3);
    rn = 5;
    for (const [id, r] of staffData()) { const r0 = rn;
      rn = xlsGroup(ws3, X, rn, [uName(id), roleName((userById(id) || {}).role), `${r.items.length} ta`, Math.round(r.total), `berilgan ${fmtN(r.paid)}\nberilmagan ${fmtN(r.pending)}`, Math.round(r.advTot), Math.round(r.advBack), r.advLeft ? -Math.round(r.advLeft) : 0],
        [...r.adv.map(a => ({ values: [`Avans ${dayOf(a.d.at)}${a.d.deduct ? ' (ishlaridan ushlanadi)' : ''}`, 'avans', '', '', '', Math.round(a.amt), Math.round(a.back), -Math.round(Math.max(0, a.amt - a.back))], grey: a.amt - a.back <= 0 })),
         ...r.items.map(it => ({ values: [it.p.data.short || it.p.data.name, it.task, Number(it.w.pct) || 0, Math.round(it.amt), it.f.paid ? 'berildi ' + dayOf(it.f.paid.at) : 'berilmagan', '', '', ''], grey: !!it.f.paid }))], 8, { money: [4, 6, 7, 8], pct: 3 });
      for (const c of [4, 6, 7, 8]) ws3.getRow(r0).getCell(c).numFmt = X.money;
      if (r.advLeft) ws3.getRow(r0).getCell(8).font = { bold: true, size: 11, color: { argb: 'FFD93B30' } }; }
    // Chiqimlar va avanslar
    const ws4 = wb.addWorksheet('Chiqimlar va avanslar'); ws4.columns = [{ width: 14 }, { width: 40 }, { width: 16 }, { width: 18 }, { width: 16 }, { width: 16 }];
    X.title(ws4, 'Umumiy chiqimlar va avanslar', 6, '');
    let rr = 4; const h4 = ws4.getRow(rr++); h4.values = ['Sana', 'Chiqim nomi', 'Summa', 'Kiritgan', 'Chek', '']; X.head(h4);
    for (const e of expenses()) { const r = ws4.getRow(rr++); r.values = [dayOf(e.data.at), e.data.name, Number(e.data.amount) || 0, e.data.by || '', (e.data.receipts || []).length ? 'bor' : '', '']; r.getCell(3).numFmt = X.money; X.box(r); }
    const tr = ws4.getRow(rr++); tr.values = ['', 'Jami chiqimlar', expSum(), '', '', '']; tr.font = { bold: true }; tr.getCell(3).numFmt = X.money; rr++;
    const LG = advLedger(); const h5 = ws4.getRow(rr++); h5.values = ['Sana', 'Xodim (avans)', 'Avans', 'Ushlab qolinadi', 'Qaytgan', 'Qolgan']; X.head(h5);
    for (const a of advances()) { const x = (LG.byU[a.data.userId] || []).find(y => y.id === a.id) || { back: 0, amt: Number(a.data.amount) || 0 };
      const r = ws4.getRow(rr++); r.values = [dayOf(a.data.at), uName(a.data.userId), x.amt, a.data.deduct ? 'ha' : 'yo‘q', Math.round(x.back), Math.round(Math.max(0, x.amt - x.back))]; [3, 5, 6].forEach(c => r.getCell(c).numFmt = X.money); X.box(r); }
    await X.save(wb, `Hisobot ${todayStr()}.xlsx`);
  } catch (e) { console.error(e); toast('⚠️ Excel yasashda xato: ' + e.message, 5000); }
}
// To'lov papkasi: shu kuni belgilangan ishlar × ishchilar (har katakda summa va kichik qilib foiz)
async function exportBatchXlsx(key) {
  const b = payBatches().find(x => x.key === key); if (!b) return;
  toast('Excel tayyorlanmoqda…');
  try {
    await loadScript('vendor/exceljs.min.js');
    const wb = new ExcelJS.Workbook(); const X = xlsKit(wb);
    const W = batchWorkers(b); const ws = wb.addWorksheet('To‘lov ' + key.replace(/\./g, '-'));
    const cols = 4 + W.length;
    ws.columns = [{ width: 5 }, { width: 38 }, { width: 15 }, { width: 15 }, ...W.map(() => ({ width: 16 }))];
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 4, showGridLines: false }];
    X.title(ws, `Ishchilarga to‘lov — ${key}`, Math.max(cols, 6), `${b.items.length} ta ish · jami ${fmtSum(b.total)}`);
    const h = ws.getRow(4); h.values = ['№', 'Ish', 'Shartnoma', 'Ishchilarga', ...W.map(([id]) => { const u = userById(id) || {}; return (u.fullName || u.shortName || '?'); })]; X.head(h); h.height = 36;
    const tot = W.map(() => 0); let tc = 0, tw = 0;
    b.items.forEach(({ p, f, amt }, n) => {
      const r = ws.getRow(5 + n); r.height = 34; const odd = n % 2 === 1;
      r.getCell(1).value = n + 1; r.getCell(2).value = { richText: [{ text: (p.data.short || p.data.name) + '\n', font: { bold: true, size: 11 } }, { text: (p.data.name || '').slice(0, 90), font: { size: 8, color: { argb: X.GREY } } }] };
      r.getCell(3).value = Number(f.contract) || 0; r.getCell(4).value = Math.round(amt); tc += Number(f.contract) || 0; tw += Math.round(amt);
      W.forEach(([id], i) => { const w = f.workers.find(x => x.userId === id); const v = w ? Math.round(finAmount(f, w)) : 0; const c = r.getCell(5 + i);
        if (v) { tot[i] += v; c.value = { richText: [{ text: fmtN(v) + '\n', font: { bold: true, size: 11 } }, { text: `${+(Number(w.pct) || 0).toFixed(2)}%`, font: { size: 8, color: { argb: X.GREY } } }] }; }
        else c.value = '—'; c.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true }; });
      [3, 4].forEach(c => { r.getCell(c).numFmt = X.money; r.getCell(c).alignment = { horizontal: 'right', vertical: 'middle' }; });
      r.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' }; r.getCell(2).alignment = { vertical: 'middle', wrapText: true };
      for (let c = 1; c <= cols; c++) { r.getCell(c).border = X.border; if (odd) r.getCell(c).fill = X.fill('FFF5F8FC'); }
    });
    const t = ws.getRow(5 + b.items.length); t.height = 24;
    t.values = ['', 'JAMI', tc, tw, ...tot];
    for (let c = 1; c <= cols; c++) { const cell = t.getCell(c); cell.font = { bold: true, size: 12, color: { argb: c >= 4 ? X.BLUE : 'FF1F2A3A' } }; cell.fill = X.fill(X.LIGHT); cell.border = X.border; if (c >= 3) { cell.numFmt = X.money; cell.alignment = { horizontal: 'right', vertical: 'middle' }; } }
    const LG = advLedger(); const wh = W.map(([id]) => b.items.reduce((t, x) => t + (LG.perWork[x.p.id + ':' + id] || 0), 0));
    if (wh.some(v => v > 0)) {
      const ra = ws.getRow(6 + b.items.length); ra.values = ['', 'Avansdan ushlab qolindi', '', '', ...wh.map(v => v ? -Math.round(v) : '')];
      const rq = ws.getRow(7 + b.items.length); rq.values = ['', 'Qo‘liga beriladi', '', '', ...W.map(([, r], i) => Math.round(tot[i] - wh[i]))];
      for (const [row, col] of [[ra, 'FFD93B30'], [rq, 'FF1F9D55']]) for (let c = 1; c <= cols; c++) { const cell = row.getCell(c); cell.border = X.border; cell.font = { bold: true, color: { argb: c >= 5 ? col : 'FF1F2A3A' } }; if (c >= 5) { cell.numFmt = X.money; cell.alignment = { horizontal: 'right' }; } }
    }
    await X.save(wb, `Tolov ${key}.xlsx`);
  } catch (e) { console.error(e); toast('⚠️ Excel yasashda xato: ' + e.message, 5000); }
}
// ================= ovozli yozish (faqat Windows dasturida) =================
let MIC = null, micBusy = 0, micErrShown = false, MIC_LAST = 0;
// 1 daqiqa davomida hech qanday gap yozib olinmasa — mikrofon o'zi o'chadi
setInterval(() => { if (MIC && MIC.on && !micBusy && Date.now() - MIC_LAST > 60000) { stopMic(); toast('🎙 1 daqiqa ovoz bo‘lmagani uchun mikrofon o‘chirildi', 4000); } }, 3000);
const micAvailable = () => !!(DESKTOP && DESKTOP.recognize && window.ZamOvoz);
function micStatusText() { return micBusy ? '⏳ Tanib olinmoqda…' : '🎙 Gapiring — har bir gap pauzadan keyin yoziladi. «nuqta», «vergul», «yangi qator» deyish mumkin.'; }
const MIC_LANGS = { auto: ['uz-UZ', 'ru-RU'], uz: ['uz-UZ'], ru: ['ru-RU'] };
const micMode = () => { const m = LS.getItem('micLang'); return MIC_LANGS[m] ? m : 'auto'; };
function micBtnHtml() {
  if (!micAvailable()) return '';
  const on = MIC && MIC.on; const m = micMode();
  return `<span class="miclang" title="Ovozli yozish tili">${[['auto', 'UZ+RU'], ['uz', 'UZ'], ['ru', 'RU']].map(([k, l]) => `<b class="${k === m ? 'on' : ''}" data-act="mic-lang" data-m="${k}">${l}</b>`).join('')}</span><button class="btn mic ${on ? 'on' : 'off'}" data-act="mic" title="${on ? 'Ovozli yozishni to‘xtatish' : 'Ovoz bilan yozish (o‘zbek / rus)'}"><span class="lvl" id="micLvl"></span><svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 1 0-7 0v6A3.5 3.5 0 0 0 12 15zm6-3.5a1 1 0 1 1 2 0A8 8 0 0 1 13 19.45V22h-2v-2.55A8 8 0 0 1 4 11.5a1 1 0 1 1 2 0 6 6 0 0 0 12 0z"/></svg></button>`;
}
function micRefresh() {
  const b = document.querySelector('[data-act="mic"]'); if (b) { const on = MIC && MIC.on; b.classList.toggle('on', !!on); b.classList.toggle('off', !on); }
  const st = $('#micStatus'); if (st) st.textContent = MIC && MIC.on ? micStatusText() : '';
}
function micAppend(text) {
  MIC_LAST = Date.now();
  const ta = $('#editText') && document.activeElement === $('#editText') ? $('#editText') : $('#newText');
  if (!ta || !text) return;
  let v = ta.value; const endSentence = !v.trim() || /[.!?\n]\s*$/.test(v);
  if (endSentence) text = text.charAt(0).toLocaleUpperCase('uz') + text.slice(1);
  ta.value = v ? v.replace(/[ \t]+$/, '') + (/\n$/.test(v) ? '' : ' ') + text : text;
  ta.scrollTop = ta.scrollHeight;
  if (SM) sendTyping(S.projectId, SM.sectionId);
}
async function toggleMic() {
  if (!micAvailable()) return;
  if (MIC && MIC.on) { stopMic(); return; }
  if (!navigator.onLine) return toast('🎙 Ovozli yozish uchun internet kerak');
  micErrShown = false;
  MIC = new ZamOvoz.Ovoz({
    send: (flac, lang) => DESKTOP.recognize(flac, lang),
    langs: MIC_LANGS[micMode()],
    onText: micAppend,
    onBusy: n => { micBusy = n; micRefresh(); },
    onLevel: v => { const l = $('#micLvl'); if (l) l.style.transform = `scale(${1 + v * 0.9})`; },
    onError: () => { if (!micErrShown) { micErrShown = true; toast('⚠️ Ovozni tanib bo‘lmadi — internetni tekshiring'); } },
  });
  try { await MIC.start(); MIC_LAST = Date.now(); } catch (e) { MIC = null; toast('🎙 Mikrofon topilmadi yoki ruxsat berilmagan'); }
  micRefresh();
  const ta = $('#newText'); if (ta) ta.focus({ preventScroll: true });
}
function stopMic() { if (MIC) { MIC.stop(); MIC.on = false; } micRefresh(); }


// ================= xulosa fayllari (saytda va C: diskda saqlanadi) =================
const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const safeName = t => String(t || 'ish').replace(/[\\/:*?"<>|«»“”\n\r\t]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'ish';
const xFolder = p => safeName(p.data.short || p.data.name);
function xulosaBlock(p) {
  const files = p.data.xulosaFiles || []; const E = canEditFin();
  return `<div class="card xfiles" style="margin-top:14px">
    <div class="row" style="justify-content:space-between;gap:10px;flex-wrap:wrap"><h2 style="margin:0">📄 Xulosa fayllari</h2>
      ${E ? `<label class="btn sm primary">⬆ Xulosani yuklash<input type="file" id="xulosaFile" multiple hidden></label>` : ''}</div>
    <div class="small muted" style="margin:4px 0 10px">Fayllar saytda (bazada) saqlanadi${DESKTOP && DESKTOP.saveFile ? ' va shu kompyuterda <b>C:\\Ekspertiza\\Xulosalar\\' + esc(xFolder(p)) + '</b> papkasida ham' : ''}.</div>
    <div class="xlist">${files.map((f, i) => `<div class="xrow">
      <span class="xico">${/pdf/i.test(f.mime) || /\.pdf$/i.test(f.name) ? '📕' : /word|docx?$/i.test(f.mime + f.name) ? '📘' : /sheet|xlsx?$/i.test(f.mime + f.name) ? '📗' : '📄'}</span>
      <div class="grow"><b>${esc(f.name)}</b><div class="small muted">${fmtSize(f.size || 0)} · ${fmtDate(f.at)}${f.by ? ' · ' + esc(f.by) : ''}</div></div>
      <button class="btn sm" data-act="x-open" data-i="${i}">📂 Ochish</button>
      ${DESKTOP && DESKTOP.showFile ? `<button class="btn sm ghost" data-act="x-folder" data-i="${i}" title="Papkada ko‘rsatish">🗂</button>` : ''}
      ${E ? `<button class="btn sm ghost" data-act="x-del" data-i="${i}" title="O‘chirish">✕</button>` : ''}
    </div>`).join('') || '<div class="muted small">Hali xulosa yuklanmagan</div>'}</div>
  </div>`;
}
function b64FromBuf(buf) { const b = new Uint8Array(buf); let s2 = ''; for (let i = 0; i < b.length; i += 0x8000) s2 += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s2); }
async function uploadXulosa(fileList) {
  const p = getDoc(S.projectId); if (!p || !canEditFin()) return;
  const added = [];
  for (const file of fileList) {
    if (file.size > 25 * 1048576) { toast(`⚠️ ${file.name}: 25 MB dan katta fayl yuklanmaydi`, 4000); continue; }
    const buf = await file.arrayBuffer();
    const rec = { id: nid('xf'), mime: file.type || 'application/octet-stream', w: null, h: null, data: b64FromBuf(buf) };
    await IDB.put('images', rec.id, rec); await IDB.put('imgout', rec.id, rec); S.imgCache.set(rec.id, rec);
    added.push({ id: rec.id, name: file.name, mime: rec.mime, size: file.size, at: Date.now(), by: S.user.shortName });
    if (DESKTOP && DESKTOP.saveFile) { try { await DESKTOP.saveFile(xFolder(p), file.name, new Uint8Array(buf)); } catch (e) {} }
  }
  if (!added.length) return;
  const cur = getDoc(p.id);
  await saveDoc('project', p.id, { ...cur.data, xulosaFiles: [...(cur.data.xulosaFiles || []), ...added], uploaded: cur.data.uploaded || { at: Date.now(), by: S.user.shortName }, updatedBy: S.user.id, updatedByName: S.user.shortName });
  render(); toast(`📄 ${added.length} ta xulosa yuklandi${DESKTOP && DESKTOP.saveFile ? ' va C: diskka saqlandi' : ''}`, 4000);
}
async function xulosaBytes(f) {
  const rec = await getImage(f.id); if (!rec) throw new Error('Fayl topilmadi (internet kerak bo‘lishi mumkin)');
  return b64ToBytes(rec.data);
}
async function openXulosa(i, folderOnly, pid = S.projectId) {
  const p = getDoc(pid); const f = (p.data.xulosaFiles || [])[i]; if (!f) return;
  try {
    if (DESKTOP && DESKTOP.saveFile) {
      let path = await DESKTOP.fileExists(xFolder(p), f.name);
      if (!path) { toast('Yuklanmoqda…'); path = await DESKTOP.saveFile(xFolder(p), f.name, await xulosaBytes(f)); }
      folderOnly ? DESKTOP.showFile(path) : DESKTOP.openFile(path);
    } else {
      downloadBlob(new Blob([await xulosaBytes(f)], { type: f.mime }), f.name);
    }
  } catch (e) { toast('⚠️ ' + e.message, 4000); }
}



// ================= XULOSA YOZUVCHI =================
// Xulosa Word'da dasturdan tashqarida yoziladi; bu yerda: zamechaniyalarni (Word) ko'rish, xulosani yuklash, «Men tayyorman»
const writerDoc = pid => getDoc('wr:' + pid);
const writerFiles = pid => ((writerDoc(pid) || {}).data || {}).files || [];
async function storedFileOpen(f, p, folderOnly) {
  try {
    if (DESKTOP && DESKTOP.saveFile) {
      let path = await DESKTOP.fileExists(xFolder(p), f.name);
      if (!path) { toast('Yuklanmoqda…'); path = await DESKTOP.saveFile(xFolder(p), f.name, await xulosaBytes(f)); }
      folderOnly ? DESKTOP.showFile(path) : DESKTOP.openFile(path);
    } else downloadBlob(new Blob([await xulosaBytes(f)], { type: f.mime }), f.name);
  } catch (e) { toast('⚠️ ' + e.message, 4000); }
}
async function uploadWriter(fileList, pid = S.projectId) {
  const p = getDoc(pid); if (!p || !(isWriter() || canEditFin())) return;
  const added = [];
  for (const file of fileList) {
    if (file.size > 25 * 1048576) { toast(`⚠️ ${file.name}: 25 MB dan katta fayl yuklanmaydi`, 5000); continue; }
    const buf = await file.arrayBuffer();
    const rec = { id: nid('wf'), mime: file.type || 'application/octet-stream', w: null, h: null, data: b64FromBuf(buf) };
    await IDB.put('images', rec.id, rec); await IDB.put('imgout', rec.id, rec); S.imgCache.set(rec.id, rec);
    added.push({ id: rec.id, name: file.name, mime: rec.mime, size: file.size, at: Date.now(), by: S.user.shortName, userId: S.user.id });
    if (DESKTOP && DESKTOP.saveFile) { try { await DESKTOP.saveFile(xFolder(p), file.name, new Uint8Array(buf)); } catch (e) {} }
  }
  if (!added.length) return;
  const cur = (writerDoc(pid) || {}).data || { projectId: pid };
  await saveDoc('writer', 'wr:' + pid, { ...cur, projectId: pid, files: [...(cur.files || []), ...added] });
  render(); toast(`✅ Xulosa yuklandi (${added.length} ta fayl)`, 5000); scheduleSync(300);
}
async function writerReady(on) {
  const pid = S.projectId; const cur = (writerDoc(pid) || {}).data || { projectId: pid };
  if (on && !(cur.files || []).length) { toast('⚠️ Avval xulosa faylini yuklang', 5000); return; }
  if (!on && !await confirmBox('«Tayyor» belgisi olib tashlansinmi?', 'Ha, olib tashlash')) return;
  await saveDoc('writer', 'wr:' + pid, { ...cur, projectId: pid, ready: on ? { at: Date.now(), by: S.user.shortName, userId: S.user.id } : null });
  render(); if (on) toast('✅ Rahmat! Xulosa tayyor deb belgilandi', 5000); scheduleSync(300);
}
const fileIco = x => /pdf/i.test(x.mime + x.name) ? '📕' : /word|\.docx?$/i.test(x.mime + x.name) ? '📘' : /sheet|\.xlsx?$/i.test(x.mime + x.name) ? '📗' : '📄';
function writerStatusHtml(p) {
  const w = (writerDoc(p.id) || {}).data || {}; const fl = w.files || [];
  if (!fl.length) return '<span class="small muted">✍️ Xulosa yozuvchi hali xulosa yuklamagan</span>';
  return `<span class="wrst">✍️ <b>Yozilgan xulosa:</b> ${fl.map((f, i) => `<a class="xchip" data-act="wr-open" data-id="${esc(p.id)}" data-i="${i}" title="${esc(f.name)} — ${esc(f.by || '')} ${dayOf(f.at)}">${fileIco(f)} ${esc(f.name.length > 28 ? f.name.slice(0, 26) + '…' : f.name)}</a>`).join('')}${w.ready ? `<small class="ok">✓ tayyor ${dayOf(w.ready.at)}</small>` : '<small class="muted">hali «tayyor» emas</small>'}</span>`;
}
function viewWriter() {
  const p = getDoc(S.projectId);
  if (!p) return `<main><div class="empty">Ish topilmadi</div></main>`;
  const n = p.data.currentRound || 1; const st = readyState(p);
  const w = (writerDoc(p.id) || {}).data || {}; const fl = w.files || [];
  return `<main class="mwriter">
    ${cancelBanner(p, 'big')}
    <div class="phead2"><div class="ptitle"><h1>${docNo(p)}${esc(p.data.short || p.data.name)}</h1>
      ${p.data.short ? `<div class="psub">${esc(p.data.name)}</div>` : ''}<div class="psub">${n}-zamechaniya${p.data.customer ? ' · ' + esc(p.data.customer) : ''}</div></div>
      <div class="pbtns"><button class="btn" data-act="word-any" data-n="${n}" title="Ekspertlar bergan zamechaniyalarni Word faylda ko‘rish">⬇ Zamechaniyalar (Word)</button></div></div>
    <div class="readybar ${p.data.ready ? 'done' : ''}">${p.data.ready ? '<b>✓ Zamechaniyalar tayyor</b><span class="small">hamma ekspert tugatdi</span>' : `<b>Ekspertlar ishlamoqda</b><span class="small">${st.list.filter(x => x.on).length} / ${st.list.length} ekspert tayyor — Word’da hozircha berilganlari chiqadi</span>`}<span class="grow"></span>${readyAvatars(p, 24)}</div>
    <section class="card wrcard">
      <div class="wr-step"><span class="wr-n">1</span><span>Ekspertlarning zamechaniyalarini yuqoridagi <b>«⬇ Zamechaniyalar (Word)»</b> tugmasi bilan yuklab ko‘ring.</span></div>
      <div class="wr-step"><span class="wr-n">2</span><span>Xulosani Word’da yozing va shu yerga yuklang:</span></div>
      <label class="dropz ${fl.length ? 'has' : ''}" id="wrDrop">
        <input type="file" id="writerFile" multiple hidden>
        <span class="dz-ico">📄</span><b>Xulosa faylini shu yerga tashlang</b><span>yoki bosib kompyuterdan tanlang (Word, PDF)</span>
      </label>
      ${fl.length ? `<div class="wr-files">${fl.map((f, i) => `<div class="wr-f">${fileIco(f)} <a data-act="wr-open" data-id="${esc(p.id)}" data-i="${i}"><b>${esc(f.name)}</b></a><small>${fmtSize(f.size || 0)} · ${dayOf(f.at)} ${fmtTime(f.at)}${f.by ? ' · ' + esc(f.by) : ''}</small>${!w.ready && (f.userId === S.user.id || ROLE() === 'admin') ? `<button class="xb" data-act="wr-del" data-i="${i}" title="O‘chirish">✕</button>` : ''}</div>`).join('')}</div>` : ''}
      <div class="wr-step"><span class="wr-n">3</span><span>Xulosa yuklangach — <b>«Men tayyorman»</b> tugmasini bosing.</span></div>
      <div class="wr-ready">${w.ready ? `<span class="wr-done">✓ Siz tayyorsiz · ${dayOf(w.ready.at)} ${fmtTime(w.ready.at)}</span><button class="btn sm ghost" data-act="wr-ready-off">Bekor qilish</button>`
        : `<button class="btn green big" data-act="wr-ready" ${fl.length ? '' : 'disabled title="Avval xulosani yuklang"'}>✓ Men tayyorman</button>${fl.length ? '' : '<span class="small muted">avval xulosani yuklang</span>'}`}</div>
    </section>
  </main>`;
}

// ================= O'CHIRILGAN ISHLAR (admin): to'liq nusxasi zaxira kompyuterda, qaytarish ham o'sha yerdan =================
const trashList = () => [...S.docs.values()].filter(d => d.kind === 'project' && d.deleted && d.data).sort((a, b) => (b.data.deletedAt || b.updatedAt || 0) - (a.data.deletedAt || a.updatedAt || 0));
function trashHtml() {
  const list = trashList(); const cnt = {};
  for (const it of docs('item')) cnt[it.data.projectId] = (cnt[it.data.projectId] || 0) + 1;
  return `<div class="card"><h2>O‘chirilgan ishlar (${list.length})</h2><div class="small muted">O‘chirilgan ish zaxira kompyuterda to‘liq saqlanadi, bulutda faqat nomi qoladi. Qaytarish: ofisdagi «Ekspertiza Zaxira» dasturi → «O‘chirilgan ishlar» → admin login va paroli.</div></div>
    <div class="ulist" style="margin-top:18px">${list.map(d => `<div class="ucard">
      <div class="row wrap" style="gap:8px"><b class="grow" style="overflow-wrap:anywhere">${d.data.number ? '№' + esc(d.data.number) + ' ' : ''}${esc(d.data.name || 'Nomsiz ish')}</b><span class="pill ${d.data._purged ? 'on' : ''}">${d.data._purged ? 'Faqat zaxirada' : 'Zaxirani kutmoqda'}</span></div>
      <div class="small muted" style="margin-top:8px;overflow-wrap:anywhere">${d.data.customer ? esc(d.data.customer) + ' · ' : ''}${d.data._purged ? '' : (cnt[d.id] || 0) + ' ta zamechaniya · '}o‘chirilgan: ${fmtDate(d.data.deletedAt || d.updatedAt)}${d.data.createdByName ? ' · yaratgan: ' + esc(d.data.createdByName) : ''}</div></div>`).join('') || '<div class="muted">O‘chirilgan ish yo‘q.</div>'}</div>`;
}

// ================= ZAXIRA KOMPYUTER holati (admin) =================
async function loadBkUsage() { try { S.bkUsage = { t: Date.now(), ...(await trpc('zam_bk_usage', {})) }; if (S.view === 'admin' && S.adminTab === 'org') softRender(); } catch (e) { S.bkUsage = { t: Date.now(), err: e.message }; } }
function bkCardHtml() {
  const u = S.bkUsage; const bs = ((getDoc('backup-status') || {}).data) || {};
  const MB = v => (Number(v || 0) / 1048576).toFixed(1) + ' MB';
  const lim = Number(bs.limitMB || 300) * 1048576; const pct = u && u.files ? Math.min(100, u.files / lim * 100) : 0;
  const ago = bs.at ? Math.round((Date.now() - bs.at) / 60000) : null;
  return `<div class="card bkcard" style="margin-top:14px"><h2>💾 Zaxira kompyuter</h2>
    ${bs.at ? `<div class="${ago > 130 ? 'warnc' : 'okc'}"><b>Oxirgi zaxira: ${fmtDate(bs.at)}</b> (${ago < 1 ? 'hozirgina' : ago + ' daqiqa oldin'})${ago > 130 ? ' — 2 soatdan oshdi, zaxira kompyuter o‘chiq bo‘lishi mumkin' : ''}</div>
      <div class="small muted">${esc(bs.pc || '')} · D: ${bs.dOk ? '✓' : '✗'} · fleshka ${bs.flashOk ? '✓ ' + esc(bs.flash || '') : '✗ ulanmagan'} · zaxirada ${bs.files || 0} ta fayl</div>` : '<div class="muted">Zaxira kompyuter hali ulanmagan. Ofis kompyuteriga «Ekspertiza Zaxira» dasturini o‘rnating.</div>'}
    ${u && !u.err ? `<div style="margin-top:10px">Bulutdagi fayllar: <b>${MB(u.files)}</b> / ${MB(lim)} · ${u.filesN} ta fayl${u.archivedN ? ` · arxivda (faqat zaxira kompyuterda) ${u.archivedN} ta` : ''}</div><div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="small muted">Butun baza: ${MB(u.db)} / 500 MB (bepul tarif). Chegara to‘lsa, zaxirada borligi tasdiqlangan eng eski fayllar bulutdan bo‘shatiladi; kerak bo‘lganda zaxira kompyuterdan avtomatik qaytadi.</div>` : ''}
  </div>`;
}

// ================= CHIQIMLAR va AVANSLAR (hisobot) =================
const expenses = () => docs('expense').sort((a, b) => (b.data.at || 0) - (a.data.at || 0));
const advances = () => docs('advance').sort((a, b) => (a.data.at || 0) - (b.data.at || 0));
const expSum = (fn = () => true) => expenses().filter(fn).reduce((t, e) => t + (Number(e.data.amount) || 0), 0);
const fIco = x => /pdf/i.test(x.mime + x.name) ? '📕' : /image/i.test(x.mime) ? '🖼' : /word|\.docx?$/i.test(x.mime + x.name) ? '📘' : '📄';
// Fayllarni (chek) bazaga saqlash — rasm yoki PDF
async function storeFiles(fileList) {
  const out = [];
  for (const file of fileList || []) {
    if (file.size > 25 * 1048576) { toast(`⚠️ ${file.name}: 25 MB dan katta fayl yuklanmaydi`, 5000); continue; }
    const buf = await file.arrayBuffer();
    const rec = { id: nid('cf'), mime: file.type || 'application/octet-stream', w: null, h: null, data: b64FromBuf(buf) };
    await IDB.put('images', rec.id, rec); await IDB.put('imgout', rec.id, rec); S.imgCache.set(rec.id, rec);
    out.push({ id: rec.id, name: file.name, mime: rec.mime, size: file.size, at: Date.now(), by: S.user.shortName });
  }
  return out;
}
async function openCheck(f) {
  try {
    const bytes = await xulosaBytes(f);
    if (DESKTOP && DESKTOP.saveFile) { const path = await DESKTOP.saveFile('Cheklar', f.name, bytes); DESKTOP.openFile(path); }
    else downloadBlob(new Blob([bytes], { type: f.mime }), f.name);
  } catch (e) { toast('⚠️ ' + e.message, 4000); }
}
const chkChips = (list, kind, id) => (list || []).map((f, i) => `<a class="chk" data-act="chk-open" data-k="${kind}" data-id="${esc(id)}" data-i="${i}" title="${esc(f.name)} — ochish">${fIco(f)}<span>chek${list.length > 1 ? ' ' + (i + 1) : ''}</span></a>`).join('');

// Avans hisob-kitobi: belgi (galochka) qo'yilgan avans — belgidan keyin «pul berildi» bo'lgan ishlardagi xodim ulushidan ushlab qolinadi (FIFO)
function advLedger() {
  const byU = {}; const perWork = {};
  for (const a of advances()) (byU[a.data.userId] = byU[a.data.userId] || []).push({ id: a.id, d: a.data, amt: Number(a.data.amount) || 0, back: 0 });
  const pays = [];
  if (canSeeFin()) {
    for (const p of docs('project')) {
      const fd = getDoc('fin:' + p.id); if (!fd || !fd.data.paid) continue; const f = finNorm(fd.data);
      for (const w of f.workers) if (w.userId && byU[w.userId]) pays.push({ pid: p.id, uid: w.userId, at: f.paid.at || 0, amt: finAmount(f, w) });
    }
  } else if (S.user) { // xodimning o'zi: faqat o'z avanslari va o'z to'lovlari (zam_my_pay)
    for (const x of S.myPay || []) if (x.paid && byU[S.user.id]) pays.push({ pid: x.projectId, uid: S.user.id, at: +x.paidAt || 0, amt: +x.amount || 0 });
  }
  pays.sort((a, b) => a.at - b.at);
  for (const x of pays) {
    let left = x.amt;
    for (const a of byU[x.uid]) {
      if (left <= 0) break; if (!a.d.deduct || (a.d.deduct.at || 0) > x.at) continue;
      const t = Math.min(a.amt - a.back, left); if (t <= 0) continue;
      a.back += t; left -= t; perWork[x.pid + ':' + x.uid] = (perWork[x.pid + ':' + x.uid] || 0) + t;
    }
  }
  return { byU, perWork };
}
const advLeftOf = L => Object.values(L.byU).flat().reduce((t, a) => t + Math.max(0, a.amt - a.back), 0);
function repPanelBtns() {
  const cm = ymOf(Date.now()); const L = advLedger();
  const advM = advances().filter(a => ymOf(a.data.at) === cm).reduce((t, a) => t + (Number(a.data.amount) || 0), 0);
  return `<span class="rbtns">
    <button class="btn sm rbtn ${S.repPanel === 'exp' ? 'primary' : ''}" data-act="rep-panel" data-k="exp" title="Chiqimlar — ${esc(ymName(cm))} oyidagi umumiy chiqimlar"><span class="rb-i">🧾</span><span class="rb-s">${fmtN(expSum(e => ymOf(e.data.at) === cm))}</span></button>
  </span>`;
}
function expPanel() {
  const E = canEditFin(); const cm = ymOf(Date.now());
  const months = [...new Set([cm, ...expenses().map(e => ymOf(e.data.at))])].sort((a, b) => b - a);
  const m = S.expMonth && months.includes(S.expMonth) ? S.expMonth : cm;
  const list = expenses().filter(e => ymOf(e.data.at) === m);
  return `<section class="xpanel">
    <div class="xp-h"><b>🧾 Umumiy chiqimlar</b>
      <select class="inp xp-m" id="expMonth">${months.map(k => `<option value="${k}" ${k === m ? 'selected' : ''}>${ymName(k)}</option>`).join('')}</select>
      <button class="btn sm ghost" data-act="chk-tog" title="Cheklarni ko‘rsatish / yashirish">${S.chkOpen ? '🙈 Cheklarni yashirish' : '🧾 Cheklarni ko‘rsatish'}</button>
      <span class="grow"></span><span class="xp-t">jami: <b>${fmtSum(list.reduce((t, e) => t + (Number(e.data.amount) || 0), 0))}</b></span>
      <button class="btn sm ghost" data-act="rep-panel" data-k="exp" title="Yopish">✕</button></div>
    ${E ? `<div class="xp-form">
      <input class="inp xp-name" id="expName" placeholder="Chiqim nomi (masalan: ijara, internet, qog‘oz…)">
      <input class="inp xp-sum" id="expSum" inputmode="numeric" placeholder="Summasi">
      <label class="btn sm xp-file" title="Chek rasmini yoki PDF faylini tanlang">📎 <span id="expFileL">Chek</span><input type="file" id="expFile" accept="image/*,.pdf" multiple hidden></label>
      <button class="btn primary sm" data-act="exp-add">➕ Qo‘shish</button>
      <div class="small muted xp-hint">Vaqti avtomatik yoziladi.</div></div>` : ''}
    <div class="xp-list">${list.map(e => `<div class="xp-r">
      <span class="xp-d">${dayOf(e.data.at)} <small>${new Date(e.data.at).toLocaleTimeString('ru-RU').slice(0, 5)}</small></span>
      <span class="xp-n"><b>${esc(e.data.name)}</b><small>${esc(e.data.by || '')}</small></span>
      <span class="xp-c">${S.chkOpen ? chkChips(e.data.receipts, 'exp', e.id) : (e.data.receipts || []).length ? `<span class="chk" data-act="chk-tog" title="Cheklarni ko‘rsatish">🧾 ${(e.data.receipts || []).length}</span>` : ''}${E ? `<label class="xb" title="Chek qo‘shish">📎<input type="file" class="exp-more" data-id="${esc(e.id)}" accept="image/*,.pdf" multiple hidden></label>` : ''}</span>
      <b class="xp-a">${fmtSum(e.data.amount)}</b>
      ${E ? `<button class="xb" data-act="exp-del" data-id="${esc(e.id)}" title="O‘chirish">✕</button>` : ''}
    </div>`).join('') || '<div class="muted small" style="padding:10px 4px">Bu oyda chiqim kiritilmagan</div>'}</div>
  </section>`;
}
function advPanel() {
  const E = canEditFin(); const L = advLedger();
  const staff = S.users.filter(isPayee).sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));
  const tot = Object.values(L.byU).flat().reduce((t, a) => t + a.amt, 0);
  return `<section class="xpanel adv">
    <div class="xp-h"><b>💵 Avanslar</b><span class="small muted">galochka qo‘yilgan avans xodimning keyingi ishlaridan («pul berildi» belgisida) ushlab qolinadi</span>
      <span class="grow"></span><span class="xp-t">berilgan: <b>${fmtSum(tot)}</b> · qolgan: <b class="red">${fmtSum(advLeftOf(L))}</b></span>
      <button class="btn sm ghost" data-act="rep-panel" data-k="adv" title="Yopish">✕</button></div>
    <div class="av-list">${staff.map(u => { const A = L.byU[u.id] || []; const left = A.reduce((t, a) => t + Math.max(0, a.amt - a.back), 0); return `<div class="av-u">
      <div class="av-h">${avaHtml(u, 28)}<span class="av-nm"><b>${esc(u.fullName)}</b><small>${esc(roleName(u.role))}${left ? ` · qarzi <b class="red">${fmtSum(left)}</b>` : A.length ? ' · avanslar to‘liq qaytgan' : ''}</small></span>
        ${E ? `<span class="av-f"><input class="inp av-sum" data-u="${esc(u.id)}" inputmode="numeric" placeholder="Avans summasi"><label class="xb" title="Chek qo‘shish">📎<input type="file" class="av-file" data-u="${esc(u.id)}" accept="image/*,.pdf" multiple hidden></label><button class="btn sm primary" data-act="adv-add" data-u="${esc(u.id)}">➕</button></span>` : ''}</div>
      ${A.length ? `<div class="av-rows">${A.slice().reverse().map(a => { const rest = Math.max(0, a.amt - a.back); const done = a.amt > 0 && rest <= 0; return `<div class="av-r ${done ? 'done' : ''}">
        <label class="ck sm ${a.d.deduct ? 'on' : ''} ${E && !a.back ? '' : 'dis'}" ${E && !a.back ? `data-act="adv-tick" data-id="${esc(a.id)}"` : ''} title="${a.d.deduct ? esc('Ishdan ushlab qolinmoqda · belgi: ' + fmtDate(a.d.deduct.at)) : 'Belgi qo‘ysangiz, avans xodimning ishlaridan ushlab qolinadi'}"><span class="box">${a.d.deduct ? '✓' : ''}</span></label>
        <span class="av-d">${dayOf(a.d.at)}</span>
        <b class="av-a">${fmtSum(a.amt)}</b>
        ${a.back ? `<span class="av-back">qaytgan ${fmtN(a.back)}</span>` : ''}
        ${done ? '<span class="av-ok">✓ to‘liq qaytgan</span>' : `<span class="av-rest">qolgan <b>${fmtN(rest)}</b></span>`}
        ${chkChips(a.d.receipts, 'adv', a.id)}
        <span class="grow"></span>${E && !a.back ? `<button class="xb" data-act="adv-del" data-id="${esc(a.id)}" title="O‘chirish">✕</button>` : ''}
      </div>`; }).join('')}</div>` : ''}
    </div>`; }).join('') || '<div class="muted small">Xodimlar yo‘q</div>'}</div>
  </section>`;
}
async function expAdd() {
  if (!canEditFin()) return;
  const name = ($('#expName').value || '').trim(); const amount = parseNum($('#expSum').value);
  if (!name) { toast('⚠️ Chiqim nomini yozing'); $('#expName').focus(); return; }
  if (!(amount > 0)) { toast('⚠️ Summani kiriting'); $('#expSum').focus(); return; }
  const receipts = await storeFiles($('#expFile').files);
  await saveDoc('expense', nid('ex'), { name, amount, at: Date.now(), by: S.user.shortName, userId: S.user.id, receipts });
  S.expMonth = null; render(); toast('✅ Chiqim qo‘shildi'); scheduleSync(300);
}
async function advAdd(uid) {
  if (!canEditFin()) return;
  const inp = document.querySelector(`.av-sum[data-u="${uid}"]`); const amount = parseNum(inp && inp.value);
  if (!(amount > 0)) { toast('⚠️ Avans summasini kiriting'); inp && inp.focus(); return; }
  const fi = document.querySelector(`.av-file[data-u="${uid}"]`);
  const receipts = await storeFiles(fi && fi.files);
  await saveDoc('advance', nid('av'), { userId: uid, amount, at: Date.now(), by: S.user.shortName, receipts, deduct: null });
  render(); toast(`✅ Avans yozildi: ${(userById(uid) || {}).shortName || ''} — ${fmtSum(amount)}`); scheduleSync(300);
}

// ================= CHASTLAR: mas'ul ekspert, QMQ/SHNQ, eslatmalar =================
// Rahbar/Boshqaruvchi chast ekspertini o'zgartirganda — ekspertga eslatma bo'lib boradi
async function sendSysMemo(pid, sid, to, text) {
  to = (to || []).filter(Boolean); if (!to.length) return;
  const p = getDoc(pid);
  await saveDoc('memo', nid('mm'), { projectId: pid, sectionId: sid, round: (p && p.data.currentRound) || 1, text, to, userId: S.user.id, authorName: S.user.shortName, at: Date.now(), sys: true });
  scheduleSync(300);
}
// Ishning ekspertlari = chastlarga biriktirilganlar + allaqachon zamechaniya yozganlar
async function syncProjectExperts(pid) {
  const p = getDoc(pid); if (!p) return;
  const fromSec = sections().flatMap(sc => secCands(pid, sc.id));
  const wrote = docs('item').filter(i => i.data.projectId === pid).map(i => i.data.authorId);
  const ex = [...new Set([...fromSec, ...wrote])].filter(id => { const u = userById(id); return u && isRemarker(u); });
  const old = p.data.experts || [];
  if (ex.length === old.length && ex.every(x => old.includes(x))) return;
  await saveDoc('project', pid, { ...p.data, experts: ex, updatedBy: S.user.id, updatedByName: S.user.shortName }); scheduleSync(300);
}
const secAs = (pid, sid) => getDoc(`sa:${pid}:${sid}`);
// Rahbar/Boshqaruvchi har bir chast uchun ekspertlarni bir marta belgilaydi (standart) — yangi ishlarda avtomatik biriktiriladi.
// Ishning o'zida o'zgartirilsa (override) — shu ish uchun alohida saqlanadi.
const secDef = sid => ((getDoc('sd:' + sid) || {}).data || {}).cands || [];
// Ish yaratilgan paytdagi standart ekspertlar (keyingi o'zgarishlar eski ishlarga ta'sir qilmaydi)
function secDefAt(sid, t) {
  const d = (getDoc('sd:' + sid) || {}).data; if (!d) return [];
  const H = (d.hist && d.hist.length ? d.hist : [{ at: 0, cands: d.cands || [] }]).slice().sort((a, b) => a.at - b.at);
  // 15 daqiqa ichidagi ketma-ket o'zgarishlar — bitta sozlash (ekspertlar birma-bir qo'shiladi)
  const G = []; for (const h of H) { const g = G[G.length - 1]; if (g && h.at - g.last <= 15 * 60000) { g.cands = h.cands; g.last = h.at; } else G.push({ at: h.at, last: h.at, cands: h.cands }); }
  let r = G[0].cands; for (const g of G) if (g.at <= t) r = g.cands; return r || [];
}
const secCands = (pid, sid) => {
  const d = (secAs(pid, sid) || {}).data || {}; if (Array.isArray(d.cands)) return d.cands;
  const p = getDoc(pid); const ex = (p && p.data.experts) || [];
  return secDefAt(sid, (p && (p.data.createdAt || p.updatedAt)) || Date.now()).filter(id => !ex.length || ex.includes(id));
};
function secOwner(pid, sid) { const d = (secAs(pid, sid) || {}).data || {}; const c = secCands(pid, sid); return d.owner && c.includes(d.owner) ? d.owner : (c.length === 1 ? c[0] : null); }
function secDone(p, sid, uid, n = p.data.currentRound || 1) {
  if (itemsOf(p.id, n).some(i => i.data.sectionId === sid && i.data.authorId === uid)) return 'items';
  const d = (secAs(p.id, sid) || {}).data || {}; return d.none && d.none[n] ? 'none' : '';
}
const mySecs = (p, uid = S.user.id) => sections().filter(s => secOwner(p.id, s.id) === uid);
const mySecsTodo = (p, uid = S.user.id) => mySecs(p, uid).filter(s => !secDone(p, s.id, uid));
const canAssign = () => ROLE() === 'admin' || isMgr();
async function saSave(sid, fn, pid = S.projectId) {
  const cur = (secAs(pid, sid) || {}).data || { projectId: pid, sectionId: sid, owner: null, none: {} };
  const d = JSON.parse(JSON.stringify(cur)); d.projectId = pid; d.sectionId = sid; d.none = d.none || {}; d.eff = secCands(pid, sid);
  if (!Array.isArray(d.cands)) d.cands = d.eff.slice();   // shu ish uchun qotiriladi (standart keyin o'zgarsa ham saqlanib qoladi)
  fn(d); delete d.eff;
  const eff = Array.isArray(d.cands) ? d.cands : secCands(pid, sid);
  if (d.owner && !eff.includes(d.owner)) d.owner = null;
  d.by = S.user.shortName; d.at = Date.now();
  await saveDoc('secas', `sa:${pid}:${sid}`, d); if (SM && $('#sm')) refreshSectionModal(); else render(); scheduleSync(300);
}
async function sdSave(sid, fn) {
  if (!canAssign()) return;
  const cur = (getDoc('sd:' + sid) || {}).data || { sectionId: sid, cands: [] }; const d = { ...cur, cands: [...(cur.cands || [])] }; fn(d);
  d.cands = [...new Set(d.cands)].slice(0, 3); d.by = S.user.shortName; d.at = Date.now();
  d.hist = [...(cur.hist && cur.hist.length ? cur.hist : (cur.cands || []).length ? [{ at: 0, cands: cur.cands }] : []), { at: d.at, cands: d.cands }].slice(-50);
  await saveDoc('secdef', 'sd:' + sid, d); render(); scheduleSync(300);
}
const saChip = (u, own, rm) => `<span class="sb-c ${own ? 'own' : ''}" title="${esc(u.fullName || u.shortName)}${own ? ' — chast unga biriktirilgan' : ''}">${avaHtml(u, 20)}<span>${esc(u.shortName)}</span>${own ? '<i>✓</i>' : ''}${rm || ''}</span>`;
function saRowsHtml(list, getC, getOwn, A, attrs, addCls, pool) {
  return list.map((s, i) => { const c = getC(s.id); const own = getOwn ? getOwn(s.id) : null; const ex = pool.filter(u => !c.includes(u.id));
    return `<div class="sa-r"><span class="sno">${i + 1}</span><span class="sa-n">${esc(s.data.name)}</span>
      <span class="sa-cs">${c.map(id => saChip(userById(id) || { shortName: '?' }, own === id, A ? `<b class="sb-x" data-act="${addCls === 'sd-add' ? 'sd-rm' : 'sa-rm'}" data-u="${esc(id)}" data-s="${esc(s.id)}" ${attrs} title="Olib tashlash">×</b>` : '')).join('') || '<span class="muted small">—</span>'}</span>
      ${A && c.length < 3 && ex.length ? `<select class="inp sb-add ${addCls}" data-s="${esc(s.id)}" ${attrs}><option value="">＋ ekspert</option>${ex.map(u => `<option value="${esc(u.id)}">${esc(u.fullName)}</option>`).join('')}</select>` : ''}
      ${A && c.length >= 3 ? '<small class="muted">3 ta — ko‘pi bilan</small>' : ''}
      ${A && addCls === 'sa-add' && Array.isArray(((secAs(attrs.match(/data-p="([^"]+)"/)[1], s.id) || {}).data || {}).cands) ? `<button class="xb" data-act="sa-reset" data-s="${esc(s.id)}" ${attrs} title="Chastlar sahifasidagi (standart) ekspertlarga qaytarish">↺</button>` : ''}
    </div>`; }).join('');
}
function viewSecDef() {
  const A = canAssign();
  return `<main class="mreport"><div class="rhead"><h1>🧩 Chastlar va ekspertlar</h1><span class="grow"></span></div>
    <div class="small muted" style="margin:-6px 0 12px">Har bir chastga 3 tagacha ekspert belgilang. Yangi ishda shu ekspertlar (ishning ekspertlari ichida bo‘lsa) chastga avtomatik biriktiriladi. 2–3 ekspert bo‘lsa, ulardan biri chast ichida «Men qabul qildim» bosadi.</div>
    <div class="card sadef">${saRowsHtml(sections(), secDef, null, A, '', 'sd-add', S.users.filter(isRemarker)) || '<div class="empty">Chastlar (bo‘limlar) hali qo‘shilmagan</div>'}</div></main>`;
}
function secAssignCard(p) {
  const A = canAssign(); const pool = S.users.filter(u => isRemarker(u) && u.active !== false);
  const set = sections().filter(s => secCands(p.id, s.id).length).length;
  return `<details class="card wcard sacard" ${S.saOpen ? 'open' : ''}><summary data-act="sa-tog">🧩 Chastlar bo‘yicha ekspertlar <small class="muted">${set} / ${sections().length} chastga biriktirilgan${A ? ' · o‘zgartirish shu ish uchun' : ''}</small></summary>
    <div class="sa-list">${saRowsHtml(sections(), sid => secCands(p.id, sid), sid => secOwner(p.id, sid), A, `data-p="${esc(p.id)}"`, 'sa-add', pool)}</div></details>`;
}
const secRefDoc = (pid, sid, uid = S.user.id) => getDoc(`sr:${pid}:${sid}:${uid}`);
async function secRefSave(fn) {
  const pid = S.projectId, sid = SM.sectionId; const cur = (secRefDoc(pid, sid) || {}).data || { projectId: pid, sectionId: sid, userId: S.user.id, refs: [] };
  const d = { ...cur, refs: [...(cur.refs || [])] }; fn(d); await saveDoc('secref', `sr:${pid}:${sid}:${S.user.id}`, d); refreshSectionModal(); scheduleSync(300);
}
const memos = () => docs('memo').sort((a, b) => (b.data.at || 0) - (a.data.at || 0));
const memoSeen = (mid, uid) => getDoc(`ms:${mid}:${uid}`);
const myMemosIn = () => memos().filter(m => (m.data.to || []).includes(S.user.id));
const myMemosUnseen = () => myMemosIn().filter(m => !memoSeen(m.id, S.user.id));
async function markMemosSeen(list) {
  let k = 0; for (const m of list) if (!memoSeen(m.id, S.user.id)) { await saveDoc('memoseen', `ms:${m.id}:${S.user.id}`, { memoId: m.id, userId: S.user.id, at: Date.now() }); k++; }
  if (k) scheduleSync(300); return k;
}
function secBarHtml(p, RO) {
  const sid = SM.sectionId; const c = secCands(p.id, sid); const own = secOwner(p.id, sid); const me = S.user.id; const n = SM.round;
  const exps = S.users.filter(u => isRemarker(u) && u.active !== false && !c.includes(u.id));
  const A = canAssign() && !RO; const sa = (secAs(p.id, sid) || {}).data || {};
  const done = own === me ? secDone(p, sid, me, n) : '';
  const inMemo = memos().filter(m => m.data.projectId === p.id && m.data.sectionId === sid && (m.data.to || []).includes(me));
  const unseen = inMemo.filter(m => !memoSeen(m.id, me)).length;
  return `<div class="secbar">
    <span class="sb-l">👤 Mas’ul ekspert${c.length > 1 && !own ? 'lar' : ''}:</span>
    ${c.map(id => { const u = userById(id) || { shortName: '?' }; return `<span class="sb-c ${own === id ? 'own' : ''}" title="${esc(u.fullName || u.shortName)}${own === id ? ' — shu chast unga biriktirilgan' : ' — hali qabul qilmagan'}">${avaHtml(u, 20)}<span>${esc(u.shortName)}</span>${own === id ? '<i>✓</i>' : ''}${A ? `<b class="sb-x" data-act="sa-rm" data-u="${esc(id)}" data-s="${esc(sid)}" data-p="${esc(p.id)}" title="Olib tashlash">×</b>` : ''}</span>`; }).join('') || `<span class="muted small">belgilanmagan${A ? '' : ' — Rahbar belgilaydi'}</span>`}
    ${A && c.length < 3 && exps.length ? `<select class="inp sb-add sa-add" data-s="${esc(sid)}" data-p="${esc(p.id)}"><option value="">＋ ekspert belgilash…</option>${exps.map(u => `<option value="${esc(u.id)}">${esc(u.fullName)}</option>`).join('')}</select>` : ''}
    ${A && c.length >= 3 ? '<span class="small muted">(ko‘pi bilan 3 ta)</span>' : ''}
    ${!RO && !own && c.length > 1 && c.includes(me) ? '<button class="btn sm green pulse" data-act="sa-accept">✋ Men qabul qildim</button>' : ''}
    ${!RO && own === me && c.length > 1 && sa.owner === me ? '<button class="btn sm ghost" data-act="sa-unaccept" title="Qabul qilishni bekor qilish">↩</button>' : ''}
    <span class="grow"></span>
    ${own === me && inMemo.length ? `<button class="btn sm ${unseen ? 'attn' : ''}" data-act="memo-list" data-s="${esc(sid)}" title="Boshqa ekspertlar shu chast uchun qoldirgan eslatmalar">✉ Eslatmalar <b class="lbadge ${unseen ? '' : 'z'}">${inMemo.length}</b></button>` : ''}
    ${!RO && own === me ? (done === 'items' ? '<span class="sb-ok">✓ zamechaniya berilgan</span>' : done === 'none' ? '<span class="sb-ok">∅ Zamechaniya yo‘q <button class="xb" data-act="sa-none" data-v="0" title="Bekor qilish">↩</button></span>' : '<button class="btn sm" data-act="sa-none" data-v="1" title="Bu chastga zamechaniya yo‘q — «Men tayyorman» uchun kerak">∅ Zamechaniya yo‘q</button>') : ''}
    ${!RO && canRemark() && c.length && own !== me && !(c.includes(me) && !own) ? `<button class="btn sm" data-act="memo-new" title="${esc('Mas’ul ekspertga eslatma — faqat u ko‘radi')}">✉ Eslatma qoldirish</button>` : ''}
  </div>`;
}
function normBarHtml(p, RO) {
  if (!canRemark()) return '';
  const refs = ((secRefDoc(p.id, SM.sectionId) || {}).data || {}).refs || [];
  return `<div class="normbar">
    <span class="nb-l" title="Faqat siz ko‘rasiz">📘 Mening QMQ / SHNQ larim:</span>
    ${refs.map(r => `<span class="nb-c" title="${esc(r.note || '')}">${r.url ? `<a data-act="nb-open" data-u="${esc(r.url)}">${esc(r.code)} ↗</a>` : `<b>${esc(r.code)}</b>`}${r.note ? `<small>${esc(r.note.length > 60 ? r.note.slice(0, 60) + '…' : r.note)}</small>` : ''}${!RO ? `<b class="sb-x" data-act="nb-del" data-id="${esc(r.id)}" title="O‘chirish">×</b>` : ''}</span>`).join('') || '<span class="muted small">hali kiritilmagan</span>'}
    ${!RO ? (S.nbForm ? `<div class="nb-form">
      <input class="inp" id="nbCode" placeholder="Masalan: ShNQ 2.07.01-23">
      <input class="inp" id="nbUrl" placeholder="Havola (https://lex.uz/…)">
      <textarea class="inp" id="nbNote" placeholder="Tafsilot: qaysi band, nima haqida…"></textarea>
      <div class="row"><button class="btn sm primary" data-act="nb-add">Saqlash</button><button class="btn sm" data-act="nb-form">Bekor</button></div></div>` : '<button class="btn sm ghost" data-act="nb-form">＋ QMQ/SHNQ qo‘shish</button>') : ''}
  </div>`;
}
function memoNew() {
  const p = getDoc(S.projectId); const sid = SM.sectionId; const own = secOwner(p.id, sid); const to = own ? [own] : secCands(p.id, sid);
  const sec = getDoc(sid);
  const ov = modal(`<h2 style="margin:0 0 6px">✉ Eslatma qoldirish</h2>
    <div class="small muted" style="margin-bottom:10px">«${esc(sec ? sec.data.name : '')}» chasti uchun. Eslatmani faqat ${to.map(id => esc((userById(id) || {}).shortName || '?')).join(', ')} ko‘radi.</div>
    <textarea class="inp" id="mmTxt" style="min-height:110px" placeholder="Nimani ko‘rib qoldingiz? Masalan: 3-varaqda yong‘in chiqish yo‘li ko‘rsatilmagan…"></textarea>
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="no">Bekor qilish</button><button class="btn primary" data-a="ok">✉ Yuborish</button></div>`);
  setTimeout(() => ov.querySelector('#mmTxt').focus(), 30);
  ov.onclick = async e => { const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'no') { ov.remove(); return; }
    const text = ov.querySelector('#mmTxt').value.trim(); if (!text) { toast('⚠️ Eslatma matnini yozing'); return; }
    ov.remove();
    await saveDoc('memo', nid('mm'), { projectId: p.id, sectionId: sid, round: p.data.currentRound || 1, text, to, userId: S.user.id, authorName: S.user.shortName, at: Date.now() });
    refreshSectionModal(); toast('✉ Eslatma yuborildi'); scheduleSync(300); };
}
function memoListHtml(tab, sid) {
  const me = S.user.id; const secN = Object.fromEntries(sections().map(s => [s.id, s.data.name]));
  let L = tab === 'out' ? memos().filter(m => m.data.userId === me) : myMemosIn();
  if (sid) L = L.filter(m => m.data.sectionId === sid && m.data.projectId === S.projectId);
  return L.map(m => { const p = getDoc(m.data.projectId); const au = userById(m.data.userId) || { shortName: m.data.authorName };
    const seenBy = (m.data.to || []).map(id => ({ id, s: memoSeen(m.id, id) }));
    const allSeen = seenBy.length && seenBy.every(x => x.s);
    return `<div class="mm-r ${tab !== 'out' && !memoSeen(m.id, me) ? 'new' : ''}">
      ${avaHtml(au, 26)}<div class="mm-b">
        <div class="mm-h"><b>${esc(tab === 'out' ? '→ ' + seenBy.map(x => (userById(x.id) || {}).shortName || '?').join(', ') : au.shortName || '')}</b><small>${fmtDate(m.data.at)}</small></div>
        <div class="mm-w" ${p ? `data-act="memo-go" data-p="${esc(p.id)}" data-s="${esc(m.data.sectionId || '')}"` : ''} title="Ochish">📁 ${esc(p ? (p.data.short || p.data.name) : 'o‘chirilgan ish')}${secN[m.data.sectionId] ? ` › <b>${esc(secN[m.data.sectionId])}</b>` : ''}</div>
        ${(q => q ? `<div class="mm-q">↩ ${esc(q.data.text.length > 90 ? q.data.text.slice(0, 90) + '…' : q.data.text)}</div>` : '')(m.data.replyTo && getDoc(m.data.replyTo))}
        <div class="mm-t">${esc(m.data.text)}</div>
        ${tab !== 'out' && m.data.userId && m.data.userId !== me ? (S.memoReply === m.id ? `<div class="mm-rf"><textarea class="inp" id="mmRe" placeholder="${esc((au.shortName || '') + ' ga javob…')}"></textarea><div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn sm" data-a="re-no">Bekor</button><button class="btn sm primary" data-a="re-send" data-id="${esc(m.id)}">↩ Yuborish</button></div></div>` : `<button class="btn sm mm-rb" data-a="reply" data-id="${esc(m.id)}">↩ Javob yozish</button>`) : ''}
        ${tab === 'out' ? `<div class="mm-s ${allSeen ? 'seen' : ''}" title="${esc(seenBy.map(x => ((userById(x.id) || {}).shortName || '?') + (x.s ? ' — ko‘rdi ' + fmtDate(x.s.data.at) : ' — hali ko‘rmadi')).join('\n'))}">${allSeen ? '✓✓ ko‘rildi' : '✓ yuborildi'}${seenBy.filter(x => x.s).map(x => ` · ${esc((userById(x.id) || {}).shortName || '')} ${fmtDate(x.s.data.at).slice(11)}`).join('')}</div>` : ''}
        ${tab === 'out' ? `<button class="xb mm-del" data-act="memo-del" data-id="${esc(m.id)}" title="O‘chirish">✕</button>` : ''}
      </div></div>`; }).join('') || `<div class="muted small" style="padding:16px 4px">${tab === 'out' ? 'Siz hali eslatma qoldirmagansiz' : 'Eslatmalar yo‘q'}</div>`;
}
function openMemos(sid) {
  S.memoTab = S.memoTab || 'in';
  const ov = modal(`<div id="mmBox"></div>`, 'memo');
  ov.id = 'mmov';
  const draw = async () => {
    const inN = myMemosIn().length, outN = memos().filter(m => m.data.userId === S.user.id).length;
    ov.querySelector('#mmBox').innerHTML = `<div class="mm-top"><h2>✉ Eslatmalar</h2><span class="grow"></span><button class="btn sm" data-a="close">Yopish</button></div>
      ${sid ? '' : `<div class="mm-tabs"><button class="${S.memoTab === 'in' ? 'on' : ''}" data-a="tab" data-t="in">Menga (${inN})</button><button class="${S.memoTab === 'out' ? 'on' : ''}" data-a="tab" data-t="out">Men qoldirganlar (${outN})</button></div>`}
      <div class="mm-list">${memoListHtml(sid ? 'in' : S.memoTab, sid)}</div>`;
    if ((sid || S.memoTab === 'in')) { const L = sid ? myMemosIn().filter(m => m.data.sectionId === sid && m.data.projectId === S.projectId) : myMemosIn(); setTimeout(async () => { if (await markMemosSeen(L)) { const b = $('#mmBox'); if (!b) return; refreshMemoBadge(); if (SM) refreshSectionModal(); } }, 1200); }
  };
  ov.onclick = async e => { const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'close') { S.memoReply = null; ov.remove(); }
    else if (a.dataset.a === 'tab') { S.memoTab = a.dataset.t; S.memoReply = null; draw(); }
    else if (a.dataset.a === 'reply') { S.memoReply = a.dataset.id; draw(); setTimeout(() => { const t = ov.querySelector('#mmRe'); if (t) t.focus(); }, 30); }
    else if (a.dataset.a === 're-no') { S.memoReply = null; draw(); }
    else if (a.dataset.a === 're-send') {
      const m = getDoc(a.dataset.id); const t = ov.querySelector('#mmRe'); const text = t ? t.value.trim() : '';
      if (!m || !text) { toast('⚠️ Javob matnini yozing'); return; }
      const p = getDoc(m.data.projectId);
      await saveDoc('memo', nid('mm'), { projectId: m.data.projectId, sectionId: m.data.sectionId || null, round: (p && p.data.currentRound) || 1, text, to: [m.data.userId], replyTo: m.id, userId: S.user.id, authorName: S.user.shortName, at: Date.now() });
      S.memoReply = null; draw(); refreshMemoBadge(); toast(`↩ Javob ${(userById(m.data.userId) || { shortName: m.data.authorName }).shortName} ga yuborildi`); scheduleSync(300);
    } };
  ov._draw = draw; draw();
}
function refreshMemoBadge() { const b = $('.memobtn'); if (!b) return; const n = myMemosUnseen().length; b.classList.toggle('attn', !!n); const bb = b.querySelector('.lbadge'); if (bb) { bb.textContent = n; bb.hidden = !n; } }
function memoBtnHtml() {
  if (!S.user) return '';
  const any = myMemosIn().length || memos().some(m => m.data.userId === S.user.id); if (!any) return '';
  const n = myMemosUnseen().length;
  return `<button class="btn memobtn ${n ? 'attn' : ''}" data-act="memo-list" title="${n ? n + ' ta yangi eslatma' : 'Eslatmalar'}">✉<span class="lbl">Eslatmalar</span><b class="lbadge" ${n ? '' : 'hidden'}>${n}</b></button>`;
}

// ================= LINIYA ISHLARI =================
// Rahbar/Boshqaruvchi havolalarni yuklaydi; har bir ekspert har birini ochib «ko'rdim» deb tasdiqlaydi
// liniya ishlari faqat ekspert va bosh ekspertlarga (mutaxassislarga emas)
const isLineUser = u => !!u && u.active !== false && ['bosh', 'expert'].includes(u.role);
const mustConfirmLines = (u = S.user) => !!u && isLineUser(userById(u.id) || u);
// qaysi ekspertlar ko'rishi kerak: Rahbar belgilaganlar (eski ishlarda — hamma ekspert)
const lineReq = l => { const ids = l.data.experts; return S.users.filter(u => isLineUser(u) && (!Array.isArray(ids) || ids.includes(u.id))); };
const lineForMe = l => !mustConfirmLines() || lineReq(l).some(u => u.id === S.user.id);
const canSeeLines = () => !!S.user && (canEditFin() || ROLE() === 'rais' || docs('line').some(lineForMe) && mustConfirmLines());
const lineDocs = () => docs('line').sort((a, b) => (b.data.bat || b.data.at || 0) - (a.data.bat || a.data.at || 0) || (a.data.at || 0) - (b.data.at || 0));
function lineSeenMap() { const m = {}; for (const d of docs('lineseen')) (m[d.data.lineId] = m[d.data.lineId] || {})[d.data.userId] = d.data.at; return m; }
function myUnseenLines() { if (!mustConfirmLines()) return []; const m = lineSeenMap(); return lineDocs().filter(l => lineForMe(l) && !(m[l.id] || {})[S.user.id]); }
function notifyLines(n) {
  toast(`🔗 ${n} ta yangi liniya ishi qo‘shildi — ko‘rib tasdiqlang`, 7000);
  try { if ('Notification' in window && Notification.permission === 'granted') { const N = new Notification('Yangi liniya ishlari', { body: `${n} ta yangi ish. Ochib ko‘rib tasdiqlang.`, icon: 'icon.png', tag: 'lines' }); N.onclick = () => { try { DESKTOP && DESKTOP.focus && DESKTOP.focus(); window.focus(); } catch (e) {} go({ view: 'lines' }); }; } } catch (e) {}
}
const lineHost = u => { try { const x = new URL(/^https?:/i.test(u) ? u : 'https://' + u); return x.host + (x.pathname.length > 1 ? x.pathname.slice(0, 40) : ''); } catch (e) { return u; } };
const fmtTime = t => new Date(t).toLocaleTimeString('ru-RU').slice(0, 5);
function siteBanner() {
  if (!S.user || canEditFin() || ROLE() === 'rais') return '';
  const n = docs('project').filter(linkFresh).length; if (!n) return '';
  return `<div class="lslim attn site" data-act="filter" data-f="site"><span>🌐 <b>Saytga yuklangan ishlar</b></span><span class="lb-t2"><b>${n} ta ish saytga yuklandi</b> — har birini ochib ko‘ring</span><span class="grow"></span><span class="lb-go2">${S.filter === 'site' ? 'Hammasini ko‘rsatish' : 'Ko‘rsatish ›'}</span></div>`;
}
function linesBanner() {
  if (!canSeeLines()) return '';
  const n = myUnseenLines().length;
  if (n) return `<div class="lslim attn" data-act="go-lines"><span>🔗 <b>Liniya ishlari</b></span><span class="lb-t2"><b>Sizda ko‘rilmagan ${n} ta ish bor</b> — bosing va har birini ochib ko‘ring</span><span class="grow"></span><span class="lb-go2">Ko‘rish ›</span></div>`;
  const L = lineDocs().filter(lineForMe); const M = lineSeenMap();
  const today = L.filter(l => dayKey(l.data.at || 0) === dayKey(Date.now())).length;
  const open = canEditFin() ? L.filter(l => lineReq(l).some(u => !(M[l.id] || {})[u.id])).length : 0;
  return `<div class="lslim" data-act="go-lines"><span>🔗 <b>Liniya ishlari</b></span><span class="muted">${L.length} ta${today ? ` · bugun ${today} ta` : ''}${open ? ` · <b class="warnc">${open} tasini hali hamma ko‘rmagan</b>` : ''}</span><span class="grow"></span><span class="lb-go2">Ochish ›</span></div>`;
}
function viewLines() {
  const M = lineSeenMap(); const me = S.user.id; const mine = mustConfirmLines(); const mgr = canEditFin();
  let L = lineDocs().filter(lineForMe); const unseen = mine ? L.filter(l => !(M[l.id] || {})[me]) : [];
  const flt = S.lineFlt || 'all';
  if (flt === 'new' && mine) L = unseen;
  const q = norm(S.lineQ || ''); if (q) L = L.filter(l => norm((l.data.title || '') + ' ' + (l.data.url || '')).includes(q));
  const lim = S.lineLim || 300; const shown = L.slice(0, lim);
  const groups = []; for (const l of shown) { const k = dayKey(l.data.at || 0); let g = groups[groups.length - 1]; if (!g || g.k !== k) groups.push(g = { k, items: [] }); g.items.push(l); }
  const row = (l, n) => { const seen = M[l.id] || {}; const myAt = seen[me]; const req = lineReq(l);
    const cnt = req.filter(u => seen[u.id]).length;
    return `<div class="ln ${mine ? (myAt ? 'done' : 'todo') : ''}" data-lid="${esc(l.id)}" ${mine ? `data-act="line-open" data-id="${esc(l.id)}"` : ''}>
      <span class="ln-n">${n}</span>
      <span class="ln-t"><b>${esc(l.data.title || lineHost(l.data.url))}</b>${l.data.title ? `<small>${esc(lineHost(l.data.url))}</small>` : ''}</span>
      ${mine ? (myAt ? `<span class="ln-ok">✓ Ko‘rildi<small>${dayKey(myAt)} ${fmtTime(myAt)}</small></span>` : '<span class="ln-btn">👁 Ochish<i class="lring"></i></span>') : ''}
      ${mgr ? `<span class="ln-who" title="${esc('Ko‘rgan: ' + (req.filter(u => seen[u.id]).map(u => u.shortName).join(', ') || '—') + '\nKo‘rmagan: ' + (req.filter(u => !seen[u.id]).map(u => u.shortName).join(', ') || '—'))}">${req.map(u => `<span class="rv1 ${seen[u.id] ? 'on' : 'no'}" title="${esc(u.shortName + (seen[u.id] ? ' — ko‘rdi ' + dayKey(seen[u.id]) + ' ' + fmtTime(seen[u.id]) : ' — hali ko‘rmagan'))}">${avaHtml(u, 18)}${seen[u.id] ? '<i>✓</i>' : ''}</span>`).join('')}<em class="${cnt === req.length && req.length ? 'okc' : ''}">${cnt}/${req.length}</em></span>` : ''}
      ${!mine ? `<button class="btn sm ghost" data-act="line-go" data-id="${esc(l.id)}" title="Saytda ochish">↗</button>` : ''}
      ${mgr ? `<button class="xb" data-act="line-del" data-id="${esc(l.id)}" title="O‘chirish">✕</button>` : ''}
    </div>`; };
  let n = 0;
  return `<main class="mlines">
    <div class="rhead"><h1>🔗 Liniya ishlari</h1></div>
    ${mgr ? lineAddPanel() : ''}
    ${mgr ? '' : mine ? (unseen.length ? `<div class="lhint">👉 Har bir ishni <b>bosing</b> — sayt ochiladi va siz ko‘rganingiz <b>o‘zi tasdiqlanadi</b>. Qolgan: <b>${unseen.length} ta</b></div>` : '<div class="lhint ok">✅ Hamma liniya ishlarini ko‘rib chiqdingiz. Rahmat!</div>') : `<div class="lhint">Ekspertlar har bir ishni ochib ko‘rganda shu yerda belgilanadi (✓). Jami ${lineDocs().length} ta ish.</div>`}
    ${mgr ? `<h2 class="rh2">Qo‘shilgan ishlar <small class="muted">(${lineDocs().length} ta) · rasm yonida ✓ — ko‘rgan, oqish — hali ko‘rmagan</small></h2>` : ''}
    <div class="toolbar"><input class="inp" id="lineQ" placeholder="🔍 Qidirish…" value="${esc(S.lineQ || '')}">
      ${mine ? `<div class="segs"><button class="btn sm ${flt === 'new' ? 'primary' : ''}" data-act="line-flt" data-f="new">Ko‘rilmagan (${unseen.length})</button><button class="btn sm ${flt === 'all' ? 'primary' : ''}" data-act="line-flt" data-f="all">Hammasi</button></div>` : ''}</div>
    ${groups.map((g, gi) => {
      const todo = mine ? g.items.filter(l => !(M[l.id] || {})[me]).length : 0;
      const notAll = mgr ? g.items.filter(l => lineReq(l).some(u => !(M[l.id] || {})[u.id])).length : 0;
      if (!S.lineOpen) S.lineOpen = {};
      if (S.lineOpen[g.k] === undefined) S.lineOpen[g.k] = mgr && gi === 0 && g.k === dayKey(Date.now());
      const open = !!(q || S.lineOpen[g.k]);
      return `<div class="lday ${open ? 'open' : ''}">
        <div class="lfold ${todo ? 'attn' : ''}" data-act="line-fold" data-d="${g.k}">
          <span class="lf-ico">${open ? '📂' : '📁'}</span><b>${g.k}</b><span class="muted">${g.items.length} ta ish</span>
          ${todo ? `<span class="lf-todo">${todo} ta ko‘rilmagan</span>` : mine ? '<span class="lf-ok">✓ hammasi ko‘rildi</span>' : ''}
          ${mgr ? (notAll ? `<span class="lf-wait">${notAll} tasini hali hamma ko‘rmagan</span>` : '<span class="lf-ok">✓ hamma ko‘rdi</span>') : ''}
          <span class="grow"></span><span class="lf-arr">${open ? '▾' : '▸'}</span></div>
        ${open ? g.items.map(l => row(l, ++n)).join('') : (n += g.items.length, '')}
      </div>`; }).join('') || `<div class="empty">${flt === 'new' ? 'Ko‘rilmagan ish yo‘q' : 'Hali liniya ishi qo‘shilmagan'}</div>`}
    ${L.length > lim ? '<div style="text-align:center;margin:14px"><button class="btn" data-act="line-more">Yana ko‘rsatish</button></div>' : ''}
  </main>`;
}
// papka ochilganda — bosilishi kerak bo'lgan birinchi havola o'zi ko'rinadi va «chaqiradi»
function showNextLine(dayK) {
  setTimeout(() => {
    const el = [...document.querySelectorAll('.lday.open .ln.todo')].find(x => { const l = getDoc(x.dataset.lid); return l && dayKey(l.data.at || 0) === dayK; });
    if (!el) return; el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('call'); void el.offsetWidth; el.classList.add('call');
  }, 60);
}
async function lineOpen(id) {
  const l = getDoc(id); if (!l) return;
  let url = String(l.data.url || '').trim(); if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  window.open(url, '_blank', 'noopener');
  if (mustConfirmLines()) { const sid = `ls:${id}:${S.user.id}`; if (!getDoc(sid)) await saveDoc('lineseen', sid, { lineId: id, userId: S.user.id, at: Date.now() }); }
  render(); showNextLine(dayKey(l.data.at || 0));
}
const LSEL_KEY = 'zamLineExperts';
function lineSel() { if (S.lineSel) return S.lineSel; try { const v = JSON.parse(LS.getItem(LSEL_KEY) || 'null'); if (Array.isArray(v)) return (S.lineSel = v.filter(id => userById(id))); } catch (e) {} return (S.lineSel = []); }
function lineParse(txt) { return String(txt || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 200).map(x => { const m = x.split(/\s*[|\t]\s*/); const url = (m.length > 1 ? m[m.length - 1] : m[0]).trim(); const title = m.length > 1 ? m.slice(0, -1).join(' ').trim() : ''; return { title, url }; }).filter(x => x.url); }
function lineAddPanel() {
  const sel = new Set(lineSel()); const ex = S.users.filter(isLineUser);
  return `<section class="card laddp">
    <div class="la-h"><b>＋ Yangi liniya ishlari</b><small class="muted">har qatorga bitta: havola yoki <b>Nomi | havola</b> (200 tagacha)</small></div>
    <textarea class="inp" id="lnBulk" placeholder="Toshkent sh., 10-kV liniya | https://new-ekspertiza.mc.uz/obj/101&#10;https://new-ekspertiza.mc.uz/obj/102">${esc(S.lineDraft || '')}</textarea>
    <div class="la-ex"><span class="la-l">Kim ko‘rib chiqadi:</span>${ex.map(u => `<button class="exsel ${sel.has(u.id) ? 'on' : ''}" data-act="line-exp" data-id="${esc(u.id)}" title="${esc(u.fullName)}">${avaHtml(u, 18)}<span>${esc(u.shortName)}</span>${sel.has(u.id) ? '<i>✓</i>' : ''}</button>`).join('')}
      <button class="btn sm ghost" data-act="line-exp-all">${ex.length && ex.every(u => sel.has(u.id)) ? 'Hammasini olib tashlash' : 'Hammasi'}</button></div>
    <div class="la-f"><span class="small muted" id="lnCnt">${lineParse(S.lineDraft).length} ta ish</span><span class="grow"></span><button class="btn primary" data-act="line-save">＋ Qo‘shish</button></div>
  </section>`;
}
async function lineSave() {
  const L = lineParse(($('#lnBulk') || {}).value); const ex = lineSel();
  if (!L.length) { toast('⚠️ Kamida bitta havola yozing'); $('#lnBulk') && $('#lnBulk').focus(); return; }
  if (!ex.length) { toast('⚠️ Ko‘rib chiqadigan ekspertlarni belgilang'); return; }
  const t0 = Date.now();
  for (let i = 0; i < L.length; i++) await saveDoc('line', nid('ln'), { title: L[i].title, url: L[i].url, at: t0 + i, bat: t0, by: S.user.shortName, experts: ex.slice() });
  S.lineDraft = ''; render(); toast(`✅ ${L.length} ta liniya ishi qo‘shildi`); scheduleSync(300);
}

// ================= hodisalar =================
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id;
  if (a === 'nav-back') history.back();
  else if (a === 'nav-fwd') history.forward();
  else if (a === 'nav-home') go({ view: 'projects', projectId: null, roundView: null });
  else if (a === 'go-public') { S.view = 'public'; S.search = ''; loadPublic(); }
  else if (a === 'go-login') { S.view = 'login'; render(); }
  else if (a === 'show-cfg') openCfgModal();
  else if (a === 'save-cfg') {}
  else if (a === 'pub-refresh') loadPublic();
  else if (a === 'pub-dl') publicDownload(id);
  else if (a === 'go-register') { S.view = 'register'; render(); }
  else if (a === 'go-login') { S.view = 'login'; render(); }
  else if (a === 'cu-new') cuOpen({ custNew: true });
  else if (a === 'cu-home') cuClose();
  else if (a === 'cu-f') { S.custF = id; render(); }
  else if (a === 'cu-prof') { const nf = $('#cuNewForm'); S.cuDraft = nf ? Object.fromEntries(new FormData(nf)) : null; cuOpen({ custProf: true }); }
  else if (a === 'cu-open') { cuOpen({ custPid: id }); custMarkSeen(id); }
  else if (a === 'cu-copy') { copyText(el.dataset.code || ''); }
  else if (a === 'cu-word') { if (S.custPid) { makePdf(+el.dataset.n, S.custPid); custMarkSeen(S.custPid, +el.dataset.n, true); } }
  else if (a === 'cu-filessent') { custFilesSent(+el.dataset.n || 1); }
  else if (a === 'cu-tg') { clip(el.dataset.code || ''); }
  else if (a === 'cu-xfile') { if (S.custPid) xfileDownload(S.custPid); }
  else if (a === 'ariza-ok') { arizaAccept(id); }
  else if (a === 'ariza-rad') { arizaReject(id); }
  else if (a === 'xf-get') { xfileDownload(id || S.projectId); }
  else if (a === 'xf-del') { const xf = xfileDoc(S.projectId); if (xf && await confirmBox('Xulosa fayli o‘chirilsinmi? Loyihachi endi ko‘rmaydi.', 'O‘chirish', true)) { await saveDoc('xfile', xf.id, xf.data, true); scheduleSync(100); render(); } }
  else if (a === 'work-folder') { workFolder(+el.dataset.n); }
  else if (a === 'logout') { S.custInfo = undefined;
    if (S.outboxCount + S.imgOutCount) await syncAll();
    if (S.outboxCount + S.imgOutCount && !await confirmBox('Ba’zi o‘zgarishlar hali bulutga yuklanmagan. Ular shu kompyuterda saqlanib qoladi va keyingi kirishda yuklanadi. Chiqilsinmi?', 'Chiqish')) return;
    rpc('zam_logout', { p_token: S.token }).catch(() => {}); disconnectLive(); S.token = null; S.user = null; await IDB.del('kv', 'session'); S.view = 'login'; render();
  }
  else if (a === 'save-now') { await syncAll(); await loadUsers(); await loadMyPay(); render(); const pend = S.outboxCount + S.imgOutCount; toast(!S.online ? '📴 Internet yo‘q — ish kompyuterda saqlandi, internet ulanganda yuklanadi' : pend ? `🕓 ${pend} ta o‘zgarish hali yuklanmoqda…` : '✅ Hammasi bulutga saqlandi', 4000); }
  else if (a === 'profile') openProfile();
  else if (a === 'go-custs') { go({ view: 'custs' }); loadUsers().then(render); }
  else if (a === 'cl-link') { copyText(custPageUrl()); }
  else if (a === 'cl-open') { S.clOpen = S.clOpen === id ? null : id; S.clF = 'all'; render(); }
  else if (a === 'cl-f') { S.clF = id; render(); }
  else if (a === 'cl-pdf') makePdf(+el.dataset.n, id);
  else if (a === 'cl-word') makeWord(+el.dataset.n, id);
  else if (a === 'cl-go') go({ view: 'project', projectId: id, roundView: null });
  else if (a === 'cl-del') custDelete(id);
  else if (a === 'cu-del') custSelfDelete();
  else if (a === 'cl-add') custAdd();
  else if (a === 'cl-pass') custNewPass(id);
  else if (a === 'cl-toggle') { const u = userById(id); if (u) custUpd(id, { active: !u.active }, u.active ? 'Bloklandi' : 'Faollashtirildi'); }
  else if (a === 'cl-edit') { custEdit(id); }
  else if (a === 'go-people') { go({ view: 'people' }); loadUsers().then(render); }
  else if (a === 'u-grant') { e.preventDefault(); grantStaff(id); }
  else if (a === 'u-create') { e.preventDefault(); toggleCreator(id); }
  else if (a === 'go-admin') { go({ view: 'admin' }); loadUsers().then(render); }
  else if (a === 'admin-tab') go({ view: 'admin', adminTab: el.dataset.t });
  else if (a === 'back') go({ view: 'projects', projectId: null, roundView: null });
  else if (a === 'filter') { S.filter = el.dataset.f === 'site' && S.filter === 'site' ? 'all' : el.dataset.f; render(); }
  else if (a === 'new-project') { if (canCreate()) openProjectModal(null); }
  else if (a === 'open-project') { markSeen(id); go({ view: isWriter() ? 'writer' : canRemark() && !isLead() ? 'project' : 'work', projectId: id, roundView: null }); }
  else if (a === 'admin-mode') { S.adminMode = el.dataset.m; try { LS.setItem('zamAdminMode', S.adminMode); } catch (e) {} go({ view: 'projects', projectId: null }); toast(adminLead() ? '🏢 Boshqaruv ko‘rinishi' : '📝 Ekspert ko‘rinishi'); }
  else if (a === 'flag') {
    if (!canEditFin()) return; const p = getDoc(S.projectId); const k = el.dataset.f;
    let val = p.data[k] ? null : { at: Date.now(), by: S.user.shortName };
    if (val && k === 'accepted') { const url = await askLink(p); if (url) val.url = url; }
    await saveDoc('project', p.id, { ...getDoc(p.id).data, [k]: val, updatedBy: S.user.id, updatedByName: S.user.shortName }); render();
  }
  else if (a === 'report-xlsx') { if (canSeeFin()) exportReportXlsx(); }
  else if (a === 'ext-site') { let url = ROLE() === 'admin' ? 'https://supabase.com/' : extSite(); if (!/^https?:\/\//i.test(url)) url = 'https://' + url; window.open(url, '_blank', 'noopener'); }
  else if (a === 'open-work') { markSeen(id); go({ view: 'work', projectId: id, roundView: null }); }
  else if (a === 'toggle-people') { S.showPeople = !S.showPeople; render(); }
  else if (a === 'rep-filter') { S.repFilter = el.dataset.f; render(); }
  else if (a === 'fin-even') { finEdit(f => { const ws = f.workers.filter(w => w.userId); const n = ws.length; if (!n) return; const pool = Number(f.poolPct) || 0; const each = Math.floor(pool / n * 100) / 100; ws.forEach((w, i) => { w.pct = i === n - 1 ? +(pool - each * (n - 1)).toFixed(2) : each; }); }); }
  else if (a === 'x-open') openXulosa(+el.dataset.i, false);
  else if (a === 'x-folder') openXulosa(+el.dataset.i, true);
  else if (a === 'x-del') { const p = getDoc(S.projectId); const f = (p.data.xulosaFiles || [])[+el.dataset.i]; if (f && await confirmBox(`«${f.name}» ro‘yxatdan o‘chirilsinmi?`, 'O‘chirish', true)) { { const rest = p.data.xulosaFiles.filter((x, k) => k !== +el.dataset.i); await saveDoc('project', p.id, { ...p.data, xulosaFiles: rest, uploaded: rest.length ? p.data.uploaded : null }); } render(); } }
  else if (a === 'go-work') go({ view: 'work', projectId: S.projectId, roundView: null });
  else if (a === 'go-remarks') go({ view: 'project', projectId: S.projectId, roundView: null });
  else if (a === 'go-report') { if (S.view === 'report') go({ view: 'projects', projectId: null }); else go({ view: 'report', projectId: null, reportUser: null }); }
  else if (a === 'go-staff') { if (S.view === 'staff') go({ view: 'report' }); else go({ view: 'staff', reportUser: null }); }
  else if (a === 'cancel-on') setCancel(true);
  else if (a === 'cancel-off') setCancel(false);
  else if (a === 'sum-change') changeSum();
  else if (a === 'sum-undo') undoSumChange();
  else if (a === 'cancel-reason') editCancel();
  else if (a === 'sum-edit') editSumChange();
  else if (a === 'zoom' && el.dataset.d) { setZoom(+el.dataset.d); }
  else if (a === 'theme') { setTheme(!isDark()); }
  else if (a === 'alifbo') { toggleAlifbo(); }
  else if (a === 'more') { S.moreOpen = !S.moreOpen; render(); placeMore(); }
  else if (a === 'open-link') { e.stopPropagation(); openLink(id); }
  else if (a === 'go-lines') { if (S.view === 'lines') go({ view: 'projects', projectId: null }); else go({ view: 'lines', lineFlt: null, lineLim: null }); }
  else if (a === 'line-open') lineOpen(id);
  else if (a === 'line-go') { const l = getDoc(id); if (l) { let u = String(l.data.url || ''); if (!/^https?:\/\//i.test(u)) u = 'https://' + u; window.open(u, '_blank', 'noopener'); } }
  else if (a === 'line-save') lineSave();
  else if (a === 'wr-open') { e.stopPropagation(); const p = getDoc(id); const f = writerFiles(id)[+el.dataset.i]; if (p && f) storedFileOpen(f, p); }
  else if (a === 'wr-ready') writerReady(true);
  else if (a === 'wr-ready-off') writerReady(false);
  else if (a === 'wr-del') { const pid = S.projectId; const cur = writerDoc(pid).data; const f = cur.files[+el.dataset.i]; if (f && await confirmBox(`«${f.name}» o‘chirilsinmi?`, 'O‘chirish', true)) { await saveDoc('writer', 'wr:' + pid, { ...cur, files: cur.files.filter((x, k) => k !== +el.dataset.i) }); render(); } }
  else if (a === 'line-fold') { const k = el.dataset.d; S.lineOpen = S.lineOpen || {}; S.lineOpen[k] = !S.lineOpen[k]; render(); if (S.lineOpen[k]) showNextLine(k); }
  else if (a === 'line-exp') { S.lineDraft = ($('#lnBulk') || {}).value || ''; const st = new Set(lineSel()); st.has(id) ? st.delete(id) : st.add(id); S.lineSel = [...st]; try { LS.setItem(LSEL_KEY, JSON.stringify(S.lineSel)); } catch (e) {} render(); }
  else if (a === 'line-exp-all') { S.lineDraft = ($('#lnBulk') || {}).value || ''; const ex = S.users.filter(isRemarker).map(u => u.id); const all = ex.every(id => lineSel().includes(id)); S.lineSel = all ? [] : ex; try { LS.setItem(LSEL_KEY, JSON.stringify(S.lineSel)); } catch (e) {} render(); }
  else if (a === 'line-flt') { S.lineFlt = el.dataset.f; render(); }
  else if (a === 'line-more') { S.lineLim = (S.lineLim || 300) + 300; render(); }
  else if (a === 'line-del') { const l = getDoc(id); if (l && await confirmBox(`«${l.data.title || lineHost(l.data.url)}» liniya ishi o‘chirilsinmi?`, 'O‘chirish', true)) { await saveDoc('line', id, l.data, true); render(); } }
  else if (a === 'get-xulosa') { e.stopPropagation(); getXulosa(id); }
  else if (a === 'site-link') setSiteLink();
  else if (a === 'nudge') { e.stopPropagation(); nudge(id, el.dataset.u); }
  else if (a === 'fin-unlock') finUnlock();
  else if (a === 'pmore') { PLIM += 120; softRender(); }
  else if (a === 'chk-tog') { S.chkOpen = !S.chkOpen; render(); }
  else if (a === 'report-pdf') { el.disabled = true; try { await exportReportPdf(); } finally { el.disabled = false; } }
  else if (a === 'rep-panel') { S.repPanel = S.repPanel === el.dataset.k ? null : el.dataset.k; render(); }
  else if (a === 'exp-add') { el.disabled = true; try { await expAdd(); } finally { el.disabled = false; } }
  else if (a === 'exp-del') { const d = getDoc(id); if (d && await confirmBox(`«${d.data.name}» — ${fmtSum(d.data.amount)} chiqimi o‘chirilsinmi?`, 'O‘chirish', true)) { await saveDoc('expense', id, d.data, true); render(); scheduleSync(300); } }
  else if (a === 'chk-open') { const d = getDoc(id); const f = d && (d.data.receipts || [])[+el.dataset.i]; if (f) openCheck(f); }
  else if (a === 'adv-add') { el.disabled = true; try { await advAdd(el.dataset.u); } finally { el.disabled = false; } }
  else if (a === 'adv-tick') { const d = getDoc(id); if (!d || !canEditFin()) return; const on = !d.data.deduct; const u = userById(d.data.userId) || {};
    if (on && !await confirmBox(`${u.shortName || ''}: ${fmtSum(d.data.amount)} avans ishlaridan ushlab qolinsinmi?`, 'Ha, ushlab qolish')) return;
    await saveDoc('advance', id, { ...d.data, deduct: on ? { at: Date.now(), by: S.user.shortName } : null }); render(); scheduleSync(300); }
  else if (a === 'adv-del') { const d = getDoc(id); if (d && await confirmBox(`${(userById(d.data.userId) || {}).shortName || ''}: ${fmtSum(d.data.amount)} avans o‘chirilsinmi?`, 'O‘chirish', true)) { await saveDoc('advance', id, d.data, true); render(); scheduleSync(300); } }
  else if (a === 'sa-rm') { if (!canAssign()) return; const u = el.dataset.u; const sid = el.dataset.s || SM.sectionId, pid = el.dataset.p || S.projectId;
    const sec = getDoc(sid); const who = userById(u) || {};
    const r = await askReason(`«${esc(sec ? sec.data.name : '')}» chastidan ${esc(who.shortName || '')} olinsinmi?`, 'Sababi ekspertga shu chastga yozilgan eslatma bo‘lib boradi.'); if (!r) return;
    await saSave(sid, d => { d.cands = d.eff.filter(x => x !== u); }, pid);
    await sendSysMemo(pid, sid, [u], `🔄 Sizdan «${sec ? sec.data.name : ''}» chasti olindi. Sababi: ${r.reason}`);
    await syncProjectExperts(pid); }
  else if (a === 'sa-reset') { if (!canAssign()) return; await saSave(el.dataset.s, d => { delete d.cands; }, el.dataset.p || S.projectId); toast('↺ Standart ekspertlar qaytarildi'); }
  else if (a === 'sa-tog') { S.saOpen = !el.parentElement.open; }
  else if (a === 'sd-rm') { const u = el.dataset.u; await sdSave(el.dataset.s, d => { d.cands = d.cands.filter(x => x !== u); }); }
  else if (a === 'go-secdef') go({ view: S.view === 'secdef' ? 'projects' : 'secdef', projectId: null });
  else if (a === 'sa-accept') { await saSave(SM.sectionId, d => { d.owner = S.user.id; d.ownerAt = Date.now(); }); toast('✋ Chast sizga biriktirildi'); }
  else if (a === 'sa-unaccept') { await saSave(SM.sectionId, d => { d.owner = null; }); }
  else if (a === 'sa-none') { const v = el.dataset.v === '1'; const n = SM.round; await saSave(SM.sectionId, d => { if (v) d.none[n] = Date.now(); else delete d.none[n]; }); if (v) toast('∅ «Zamechaniya yo‘q» deb belgilandi'); }
  else if (a === 'memo-new') memoNew();
  else if (a === 'memo-list') { askNotifyPermission(); openMemos(el.dataset.s || null); }
  else if (a === 'memo-go') { const ov = $('#mmov'); if (ov) ov.remove(); const pid = el.dataset.p, sid = el.dataset.s; if (SM) closeSection(); go({ view: 'project', projectId: pid, roundView: null }); if (sid) setTimeout(() => openSection(sid), 80); }
  else if (a === 'memo-del') { const d = getDoc(id); if (d && d.data.userId === S.user.id && await confirmBox('Eslatma o‘chirilsinmi?', 'O‘chirish', true)) { await saveDoc('memo', id, d.data, true); const ov = $('#mmov'); if (ov && ov._draw) ov._draw(); render(); scheduleSync(300); } }
  else if (a === 'nb-form') { S.nbForm = !S.nbForm; refreshSectionModal(); if (S.nbForm) setTimeout(() => $('#nbCode') && $('#nbCode').focus(), 30); }
  else if (a === 'nb-add') { const code = $('#nbCode').value.trim(); let url = $('#nbUrl').value.trim(); const note = $('#nbNote').value.trim();
    if (!code) { toast('⚠️ QMQ yoki SHNQ raqamini yozing'); $('#nbCode').focus(); return; }
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    S.nbForm = false; await secRefSave(d => { d.refs.push({ id: nid('r'), code, url, note, at: Date.now() }); }); }
  else if (a === 'nb-del') { if (await confirmBox('O‘chirilsinmi?', 'O‘chirish', true)) await secRefSave(d => { d.refs = d.refs.filter(r => r.id !== id); }); }
  else if (a === 'nb-open') { const u = el.dataset.u; if (/^https?:\/\//i.test(u)) window.open(u, '_blank', 'noopener'); }
  else if (a === 'sound') { SND.set(!SND.on); if (SND.on) SND.play('on'); render(); }
  else if (a === 'dock-staff') { if (['staff', 'pays'].includes(S.view)) go({ view: 'projects', projectId: null }); else go({ view: S.staffTab === 'pays' ? 'pays' : 'staff', reportUser: null }); }
  else if (a === 'staff-tab') { S.staffTab = el.dataset.t; go({ view: el.dataset.t, reportUser: null }); }
  else if (a === 'dock-pays') { if (S.view === 'pays') go({ view: 'projects', projectId: null }); else go({ view: 'pays' }); }
  else if (a === 'rep-period') { S.repPeriod = S.repPeriod === el.dataset.k ? null : el.dataset.k; render(); }
  else if (a === 'rep-month') { S.repMonth = S.repMonth === el.dataset.m ? null : el.dataset.m; render(); }
  else if (a === 'dist') showDist(id);
  else if (a === 'pay-tick') { e.stopPropagation(); setPaid(id); }
  else if (a === 'batch-tab') { const k = el.dataset.d + ':' + el.dataset.t; S.batchOpen = S.batchOpen === k ? null : k; render(); }
  else if (a === 'batch-xlsx') exportBatchXlsx(el.dataset.d);
  else if (a === 'batch-more') { S.batchAll = !S.batchAll; render(); }
  else if (a === 'rep-user') { S.reportUser = S.reportUser === id ? null : id; render(); }
  else if (a === 'fin-add') { finEdit(f => { f.workers.push({ userId: '', pct: 0 }); }); }
  else if (a === 'fin-del') { const i = +el.dataset.i; finEdit(f => { f.workers.splice(i, 1); }); }
  else if (a === 'fin-paid-all') {
    if (!canEditFin()) return;
    const p = getDoc(S.projectId); const f = finOf(p);
    if (!f.paid) {
      const tot = f.workers.reduce((a2, w) => a2 + finAmount(f, w), 0);
      if (!await confirmBox(`Bu ish bo‘yicha ekspertlarga jami ${fmtSum(tot)} pul berildi deb tasdiqlansinmi?`, 'Ha, berildi')) return;
    }
    finEdit(x => { x.paid = x.paid ? null : { at: Date.now(), by: S.user.shortName }; });
  }
  else if (a === 'edit-project') { if (canCreate()) openProjectModal(getDoc(S.projectId)); }
  else if (a === 'round') { const n = +el.dataset.n; const p = getDoc(S.projectId); S.roundView = n === (p.data.currentRound || 1) ? null : n; render(); }
  else if (a === 'my-ready') {
    const p = getDoc(S.projectId); const n = p.data.currentRound || 1; const did = `ready:${p.id}:r${n}:${S.user.id}`; const cur = getDoc(did);
    const on = !(cur && cur.data.ready);
    if (on) { const todo = mySecsTodo(p); if (todo.length) { toast(`⚠️ Avval sizga biriktirilgan chastlarga zamechaniya bering yoki ichiga kirib «Zamechaniya yo‘q» bosing: ${todo.map(s => s.data.name).join(', ')}`, 7000); return; } }
    if (!on && p.data.ready && !canForceReady()) return toast('Zamechaniya tayyor bo‘lgan — bekor qilishni bosh ekspert yoki admin qiladi');
    await saveDoc('ready', did, { projectId: p.id, round: n, userId: S.user.id, ready: on, at: Date.now() });
    await reconcileReady(getDoc(p.id)); render(); toast(on ? '✓ Siz tayyor deb belgiladingiz' : 'Bekor qilindi');
  }
  else if (a === 'force-ready') {
    const p = getDoc(S.projectId); if (!canForceReady()) return;
    const on = !readyState(p).forced;
    if (on && !await confirmBox('Hamma ekspertni kutmasdan zamechaniya tayyor deb tasdiqlansinmi? Parolsiz kirganlar ham Word yuklab olishi mumkin bo‘ladi.', 'Tasdiqlash')) return;
    await saveDoc('project', p.id, { ...p.data, forcedReady: on, forcedBy: on ? S.user.shortName : null, updatedBy: S.user.id, updatedByName: S.user.shortName });
    await reconcileReady(getDoc(p.id)); render();
  }
  else if (a === 'cust-send') {
    const p = getDoc(S.projectId); if (!p || !canForceReady()) return; const n = p.data.currentRound || 1;
    const cs = { ...(p.data.custSent || {}) }; const on = !cs[n];
    const cnt = itemsOf(p.id, n).length;
    if (on && !await confirmBox(`${n}-zamechaniya (${cnt} ta) loyihachiga yuborilsinmi? Shundan keyin loyihachi ularni kabinetida ko‘radi va PDF yuklab oladi.`, '📤 Yuborish')) return;
    if (!on && !await confirmBox('Loyihachiga yuborish bekor qilinsinmi? Loyihachi bu zamechaniyalarni boshqa ko‘rmaydi.', 'Bekor qilish', true)) return;
    if (on) cs[n] = { at: Date.now(), by: S.user.shortName }; else delete cs[n];
    await saveDoc('project', p.id, { ...p.data, custSent: cs, forcedReady: on ? true : false, forcedBy: on ? S.user.shortName : null, updatedBy: S.user.id, updatedByName: S.user.shortName });
    await reconcileReady(getDoc(p.id)); scheduleSync(100); render(); toast(on ? '📤 Loyihachiga yuborildi' : 'Bekor qilindi');
  }
  else if (a === 'toggle-ready') { const p = getDoc(S.projectId); if (p.data.ready && S.user.role !== 'admin') return toast('Faqat admin o‘zgartira oladi'); await saveDoc('project', p.id, { ...p.data, ready: !p.data.ready, readyAt: p.data.ready ? null : Date.now(), updatedBy: S.user.id, updatedByName: S.user.shortName }); render(); }
  else if (a === 'word') makeWord(+el.dataset.n);
  else if (a === 'word-any') { const p = getDoc(S.projectId); if (p && !p.data.ready && !canRemark() && !isWriter()) return toast('Word hamma ekspert tayyor bo‘lgandan keyin ochiladi'); makeWord(+el.dataset.n); }
  else if (a === 'open-section') openSection(id);
  else if (a === 'status') {
    const it = getDoc(id); const s = el.dataset.s; if (!it) return;
    if (!canMark(it)) return toast(`Bu zamechaniyani faqat muallifi (${it.data.authorName || '—'}) tekshiradi`, 4000);
    await saveDoc('item', id, { ...it.data, status: it.data.status === s ? null : s, checkedBy: S.user.shortName, checkedAt: Date.now() });
    await touchProject(it.data.projectId); render();
  }
  else if (a === 'copy') { const it = getDoc(id); try { await navigator.clipboard.writeText(it.data.text); toast('📋 Nusxa olindi'); } catch (er) { toast('Nusxa olib bo‘lmadi'); } }
  else if (a === 'zoom') lightbox(el.src);
  else if (a === 'sign') {
    const p = getDoc(S.projectId); const did = `sign:${p.id}:${el.dataset.uid}`; const cur = getDoc(did);
    await saveDoc('sign', did, { projectId: p.id, userId: el.dataset.uid, signed: !(cur && cur.data.signed), at: Date.now() }); render();
  }
  else if (a === 'next-round') { if (canNewRound()) nextRound(); }
  else if (a === 'undo-round') undoRound();
  else if (a === 'delete-project') {
    const p = getDoc(S.projectId);
    if (!canDeleteProject(p)) return toast('Bu loyihani faqat admin o‘chira oladi');
    if (await confirmBox('Ish va undagi zamechaniyalar o‘chirilsinmi? To‘liq nusxasi zaxira kompyuterda qoladi, uni faqat admin qaytara oladi.', 'O‘chirish', true)) { await saveDoc('project', p.id, p.data, true); S.view = 'projects'; render(); }
  }
  // bo'lim oynasi
  else if (a === 'sm-close') { const t = $('#newText'); if (t && t.value.trim() && !await confirmBox('Yozilgan matn qo‘shilmagan. Yopilsinmi?', 'Yopish')) return; closeSection(); }
  else if (a === 'add-item') addItem();
  else if (a === 'mic') toggleMic();
  else if (a === 'mic-lang') { LS.setItem('micLang', el.dataset.m); if (MIC) MIC.o.langs = MIC_LANGS[el.dataset.m]; document.querySelectorAll('.miclang b').forEach(b => b.classList.toggle('on', b.dataset.m === el.dataset.m)); }
  else if (a === 'use-tpl') {
    if (e.target.closest('[data-act="del-tpl"]')) return;
    const t = getDoc(id); const ta = $('#newText');
    ta.value = ta.value.trim() ? ta.value.trimEnd() + '\n' + t.data.text : t.data.text; ta.focus(); if (innerWidth <= 760) ta.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  else if (a === 'del-tpl') { e.stopPropagation(); const t = getDoc(id); if (await confirmBox('Bu namuna ro‘yxatdan o‘chirilsinmi?', 'O‘chirish', true)) { await saveDoc('template', id, t.data, true); refreshSectionModal(); } }
  else if (a === 'tpl-all') { SM.allTpl = el.checked; refreshSectionModal(); }
  else if (a === 'rm-pending') { SM.pending.splice(+el.dataset.i, 1); refreshSectionModal(); }
  else if (a === 'move-item') {
    const it = getDoc(id); const list = itemsOf(it.data.projectId, it.data.round).filter(x => x.data.sectionId === it.data.sectionId);
    const i = list.findIndex(x => x.id === id); const j = i + Number(el.dataset.dir); if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const base = Math.min(...list.map(x => x.data.order || 0));
    for (let k = 0; k < list.length; k++) if (list[k].data.order !== base + k) await saveDoc('item', list[k].id, { ...list[k].data, order: base + k });
    refreshSectionModal();
  }
  else if (a === 'edit-item') { SM.editing = id; refreshSectionModal(true); }
  else if (a === 'cancel-edit') { SM.editing = null; refreshSectionModal(true); }
  else if (a === 'save-edit') { const it = getDoc(id); await saveDoc('item', id, { ...it.data, text: $('#editText').value.trim(), editedBy: S.user.shortName }); await touchProject(it.data.projectId); SM.editing = null; refreshSectionModal(true); }
  else if (a === 'rm-item-img') { const it = getDoc(id); await saveDoc('item', id, { ...it.data, images: (it.data.images || []).filter(x => x !== el.dataset.imgId) }); refreshSectionModal(); }
  else if (a === 'del-item') { const it = getDoc(id); if (await confirmBox('Zamechaniya o‘chirilsinmi?', 'O‘chirish', true)) { await saveDoc('item', id, it.data, true); await touchProject(it.data.projectId); refreshSectionModal(true); } }
  // admin
  else if (a === 'pw-show') { const b = el.previousElementSibling; b.textContent = b.textContent.startsWith('•') ? b.dataset.pw : '••••••'; }
  else if (a === 'u-edit') openUserEdit(userById(id));
  else if (a === 'tpl-sec') { S.tplSec = id; render(); }
  else if (a === 'tpl-del') { const t2 = getDoc(id); if (await confirmBox('Bu namuna zamechaniya o‘chirilsinmi?', 'O‘chirish', true)) { await saveDoc('template', id, t2.data, true); render(); } }
  else if (a === 'tpl-edit') openTplEdit(getDoc(id));
  else if (a === 'u-pass') { const v = prompt('Yangi parol:'); if (v) { try { await trpc('zam_user_update', { p_id: id, p_patch: { password: v } }); toast('Parol almashtirildi'); } catch (er) { toast('⚠️ ' + er.message); } } }
  else if (a === 'u-toggle') { const u = userById(id); try { await trpc('zam_user_update', { p_id: id, p_patch: { active: !u.active } }); live.send('users'); await loadUsers(); render(); } catch (er) { toast('⚠️ ' + er.message); } }
  else if (a === 'u-del') { const u = userById(id); if (await confirmBox(`${u.fullName} saytdan butunlay o‘chirilsinmi?`, 'O‘chirish', true)) { try { await trpc('zam_user_delete', { p_id: id }); live.send('users'); await loadUsers(); render(); } catch (er) { toast('⚠️ ' + er.message); } } }
  else if (a === 'sec-up' || a === 'sec-down') {
    const list = sections(); const i = list.findIndex(s => s.id === id); const j = a === 'sec-up' ? i - 1 : i + 1;
    [list[i], list[j]] = [list[j], list[i]];
    for (let k = 0; k < list.length; k++) if (list[k].data.order !== k) await saveDoc('section', list[k].id, { ...list[k].data, order: k });
    render();
  }
  else if (a === 'sec-rename') { const s = getDoc(id); const v = prompt('Bo‘lim nomi:', s.data.name); if (v && v.trim()) { await saveDoc('section', id, { ...s.data, name: v.trim() }); render(); } }
  else if (a === 'sec-del') { const s = getDoc(id); if (await confirmBox(`“${s.data.name}” bo‘limi o‘chirilsinmi? (Oldin berilgan zamechaniyalar saqlanib qoladi)`, 'O‘chirish', true)) { await saveDoc('section', id, s.data, true); render(); } }
});
document.addEventListener('submit', async e => {
  if (e.target.id === 'custLoginForm') { e.preventDefault(); custLogin(Object.fromEntries(new FormData(e.target))); }
  if (e.target.id === 'regForm') { e.preventDefault(); doRegister(Object.fromEntries(new FormData(e.target))); }
  if (e.target.id === 'cuNewForm') { e.preventDefault(); custNewSubmit(e.target); }
  if (e.target.id === 'cuProfForm') { e.preventDefault(); custProfSave(e.target); }
  if (e.target.id === 'loginForm') { e.preventDefault(); const f = new FormData(e.target); doLogin(String(f.get('login')).trim(), String(f.get('password'))); }
  if (e.target.id === 'userForm') {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    if (!f.shortName) { const parts = f.fullName.trim().split(/\s+/); f.shortName = parts[0] + (parts[1] ? '.' + parts[1][0].toUpperCase() + '.' : ''); }
    try { await trpc('zam_user_create', { p_login: f.login, p_password: f.password, p_full_name: f.fullName, p_short_name: f.shortName, p_role: f.role }); live.send('users'); await loadUsers(); render(); toast('Xodim qo‘shildi: ' + f.login); } catch (er) { toast('⚠️ ' + er.message); }
  }
  if (e.target.id === 'tplForm') { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); if (!f.text.trim()) return; await saveDoc('template', nid('t'), { sectionId: f.sectionId, text: f.text.trim(), authorId: S.user.id, authorName: S.user.shortName, createdAt: Date.now(), uses: 0 }); S.tplSec = f.sectionId; render(); toast('Qo‘shildi'); }
  if (e.target.id === 'secForm') { e.preventDefault(); const name = new FormData(e.target).get('name').trim(); await saveDoc('section', nid('sec:'), { name, order: sections().length }); render(); }
  if (e.target.id === 'orgForm') { e.preventDefault(); await saveDoc('settings', 'settings', { ...settings(), ...Object.fromEntries(new FormData(e.target)) }); render(); toast('Saqlandi'); }
});
let commentTimer = null;
document.addEventListener('input', e => {
  if (e.target.id === 'finContract') { const pos = e.target.value.length - e.target.selectionStart; const v = parseNum(e.target.value); e.target.value = v ? v.toLocaleString('ru-RU').replace(/[\s,\u00a0\u202f]/g, ' ') : ''; const np = Math.max(0, e.target.value.length - pos); e.target.setSelectionRange(np, np); }
  if (e.target.id === 'finExtra') { const pos = e.target.value.length - e.target.selectionStart; const v = parseNum(e.target.value); e.target.value = v ? v.toLocaleString('ru-RU').replace(/[\s,\u00a0\u202f]/g, ' ') : ''; const np = Math.max(0, e.target.value.length - pos); e.target.setSelectionRange(np, np); }
  if (['finContract', 'finPool', 'finSubPct', 'finSubName', 'finExtra'].includes(e.target.id) || e.target.classList.contains('fin-pct')) { finLive(); finSaveSoon(); return; }
  if (e.target.id === 'projSearch' || e.target.id === 'pubSearch') {
    S.search = e.target.value; const pos = e.target.selectionStart; const id = e.target.id; render(); const el = $('#' + id); el.focus(); el.setSelectionRange(pos, pos);
  }
  if (e.target.id === 'tplQ') { S.tplQ = e.target.value; const pos = e.target.selectionStart; render(); const el = $('#tplQ'); el.focus(); el.setSelectionRange(pos, pos); }
  if (e.target.id === 'lnBulk') { S.lineDraft = e.target.value; const c = $('#lnCnt'); if (c) c.textContent = lineParse(e.target.value).length + ' ta ish'; return; }
  if (e.target.id === 'lineQ') { S.lineQ = e.target.value; clearTimeout(S._lqT); S._lqT = setTimeout(() => { const pos = e.target.selectionStart; render(); const i = $('#lineQ'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 250); return; }
  if (e.target.id === 'tplSearch') { SM.q = e.target.value; const L = $('#tplList'); if (L) L.innerHTML = tplListHtml(); return; }
  if ((e.target.id === 'newText' || e.target.id === 'editText') && SM) sendTyping(S.projectId, SM.sectionId);
  if (e.target.id === 'roundComment') {
    sendTyping(S.projectId, null);
    clearTimeout(commentTimer); const v = e.target.value;
    commentTimer = setTimeout(async () => { const p = getDoc(S.projectId); const n = p.data.currentRound || 1; const rd = roundDoc(p.id, n); await saveDoc('round', `${p.id}:r${n}`, { ...(rd ? rd.data : { projectId: p.id, n, createdAt: Date.now() }), comment: v }); }, 700);
  }
});
document.addEventListener('input', e => { if (e.target.id === 'custQ') { S.custQ = e.target.value; const pos = e.target.selectionStart; render(); const el = $('#custQ'); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (er) {} } } });
document.addEventListener('change', e => {
  if (e.target.id === 'custSort') { S.custSort = e.target.value; render(); return; }
  if (e.target.id === 'xfInput' && e.target.files && e.target.files[0]) { xfileUpload(e.target.files[0]); e.target.value = ''; return; }
  if (e.target.id === 'expMonth') { S.expMonth = +e.target.value; render(); return; }
  if (e.target.classList.contains('sa-add')) { const v = e.target.value; const sid = e.target.dataset.s, pid = e.target.dataset.p || S.projectId; e.target.value = '';
    if (v && canAssign()) (async () => { const sec = getDoc(sid); const prev = secCands(pid, sid);
      const r = prev.length ? await askReason(`«${esc(sec ? sec.data.name : '')}» chastiga ${esc((userById(v) || {}).shortName || '')} qo‘shilsinmi?`, 'Chastda allaqachon ekspert bor. Sababini yozing — u ekspertlarga eslatma bo‘lib boradi.') : { reason: '' };
      if (!r) return;
      await saSave(sid, d => { const c = [...d.eff]; if (!c.includes(v) && c.length < 3) c.push(v); d.cands = c; }, pid);
      await sendSysMemo(pid, sid, [v], `📌 Sizga «${sec ? sec.data.name : ''}» chasti biriktirildi.${r.reason ? ' Izoh: ' + r.reason : ''}`);
      if (r.reason && prev.length) await sendSysMemo(pid, sid, prev, `🔄 «${sec ? sec.data.name : ''}» chastiga ${(userById(v) || {}).shortName || ''} ham qo‘shildi. Sababi: ${r.reason}`);
      await syncProjectExperts(pid); })();
    return; }
  if (e.target.classList.contains('sd-add')) { const v = e.target.value; if (v) sdSave(e.target.dataset.s, d => { if (!d.cands.includes(v) && d.cands.length < 3) d.cands.push(v); }); return; }
  if (e.target.id === 'expFile') { const L = $('#expFileL'); if (L) L.textContent = e.target.files.length ? `Chek (${e.target.files.length})` : 'Chek'; return; }
  if (e.target.classList.contains('av-file')) { e.target.closest('label').classList.toggle('has', !!e.target.files.length); return; }
  if (e.target.classList.contains('exp-more')) { const id = e.target.dataset.id; const fl = [...e.target.files]; e.target.value = ''; (async () => { const d = getDoc(id); if (!d) return; const add = await storeFiles(fl); if (add.length) { await saveDoc('expense', id, { ...d.data, receipts: [...(d.data.receipts || []), ...add] }); render(); toast('📎 Chek qo‘shildi'); scheduleSync(300); } })(); return; }
  if (e.target.id === 'writerFile') { const fl = [...e.target.files]; e.target.value = ''; uploadWriter(fl); return; }
  if (e.target.id === 'xulosaFile') { const fl = [...e.target.files]; e.target.value = ''; uploadXulosa(fl); return; }
  if (e.target.classList.contains('fin-user')) { const i = +e.target.dataset.i; const v = e.target.value; finEdit(f => { f.workers[i].userId = v; }); return; }
  if (['finContract', 'finPool', 'finSubPct', 'finSubName', 'finExtra'].includes(e.target.id) || e.target.classList.contains('fin-pct')) { clearTimeout(finTimer); const f = finLive(); if (f && canEditFin()) saveDoc('finance', 'fin:' + S.projectId, f); return; }
  if (e.target.id === 'tplSec') { S.tplSec = e.target.value; render(); }
  if (e.target.id === 'tplSort') { S.tplSort = e.target.value; render(); }
});
document.addEventListener('paste', async e => {
  const t = e.target;
  if (!t || (t.id !== 'newText' && t.id !== 'editText')) return;
  const f = fileFromPaste(e); if (!f) return;
  e.preventDefault();
  const rec = await storeImage(f);
  if (t.id === 'newText') { SM.pending.push(rec); const th = $('#pendThumbs'); th.insertAdjacentHTML('beforeend', `<div class="th"><img src="${imgSrc(rec)}"><b data-act="rm-pending" data-i="${SM.pending.length - 1}">×</b></div>`); }
  else { const it = getDoc(SM.editing); const txt = $('#editText').value; await saveDoc('item', it.id, { ...it.data, images: [...(it.data.images || []), rec.id] }); refreshSectionModal(); $('#editText').value = txt; }
  toast('📷 Rasm qo‘shildi');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.ctrlKey && e.target.id === 'newText') { e.preventDefault(); addItem(); }
  if (e.key === 'Escape') {
    const lb = $('.lightbox'); if (lb) { lb.remove(); return; }
    if (S.user && isCust() && !document.querySelector('.ov')) { cuClose(); return; }
    const ov = document.querySelectorAll('.ov'); if (ov.length) { const top = ov[ov.length - 1]; const no = top.querySelector('[data-a=no],[data-a=close]'); if (no) no.click(); else top.remove(); return; }
    if (S.view === 'staff') { if (dockStaff()) go({ view: 'projects', projectId: null }); else go({ view: 'report' }); }
    else if (['report', 'pays', 'lines'].includes(S.view)) go({ view: 'projects', projectId: null });
  }
});


// ---------- zamechaniyalarni sichqoncha bilan surib joyini almashtirish ----------
document.addEventListener('pointerdown', e => {
  const h = e.target.closest('#sm .no.drag'); if (!h || e.button !== 0) return;
  const item = h.closest('.item'); const box = item.parentElement;
  e.preventDefault();
  const r0 = item.getBoundingClientRect(); const startY = e.clientY;
  const ph = document.createElement('div'); ph.className = 'drag-ph'; ph.style.height = r0.height + 'px';
  item.after(ph);
  Object.assign(item.style, { position: 'fixed', left: r0.left + 'px', top: r0.top + 'px', width: r0.width + 'px', zIndex: 200, pointerEvents: 'none' });
  item.classList.add('dragging');
  const scroller = item.closest('.mleft');
  const move = ev => {
    item.style.top = (r0.top + ev.clientY - startY) + 'px';
    const others = [...box.querySelectorAll('.item[data-item]')].filter(x => x !== item);
    let placed = false;
    for (const o of others) { const r = o.getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { o.before(ph); placed = true; break; } }
    if (!placed && others.length) others[others.length - 1].after(ph);
    if (scroller) { const sr = scroller.getBoundingClientRect(); if (ev.clientY < sr.top + 40) scroller.scrollTop -= 12; else if (ev.clientY > sr.bottom - 40) scroller.scrollTop += 12; }
  };
  const up = async () => {
    document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
    ph.replaceWith(item); item.removeAttribute('style'); item.classList.remove('dragging');
    const ids = [...box.querySelectorAll('.item[data-item]')].map(x => x.dataset.item);
    const list = ids.map(getDoc).filter(Boolean);
    const base = Math.min(...list.map(x => x.data.order || 0));
    let changed = false;
    for (let k = 0; k < list.length; k++) if (list[k].data.order !== base + k) { changed = true; await saveDoc('item', list[k].id, { ...list[k].data, order: base + k }); }
    if (changed) { const it = list[0]; await touchProject(it.data.projectId); }
    refreshSectionModal();
  };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
});

// ================= dasturdan chiqish (Windows dasturi) =================
if (DESKTOP) {
  if (DESKTOP.onNotifyClick) DESKTOP.onNotifyClick(k => { if (k === 'memo' && S.user) openMemos(null); });
  DESKTOP.onCloseRequest(async () => {
    if (document.querySelector('#exitMsg')) return;
    const ov = modal(`<h2>💾 Ishni saqlang</h2><div id="exitMsg" class="muted">O‘zgarishlar tekshirilmoqda…</div>
      <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="cancel">Bekor qilish</button><button class="btn" data-a="quit">Chiqish</button><button class="btn primary" data-a="save">💾 Saqlash va chiqish</button></div>`);
    const msg = ov.querySelector('#exitMsg');
    const pend = () => S.outboxCount + S.imgOutCount;
    msg.textContent = pend() ? `${pend()} ta o‘zgarish hali bulutga yuklanmagan.` : 'Barcha ish bulutda saqlangan.';
    ov.onclick = async e => {
      const a = e.target.closest('[data-a]'); if (!a) return;
      if (a.dataset.a === 'cancel') return ov.remove();
      if (a.dataset.a === 'save') {
        msg.textContent = 'Bulutga yuklanmoqda…'; await syncAll();
        if (pend()) { msg.innerHTML = '📴 Internet yo‘q. Ish shu kompyuterda saqlandi va keyingi safar internet bo‘lganda avtomatik yuklanadi.'; await new Promise(r => setTimeout(r, 2200)); }
      }
      DESKTOP.quit();
    };
  });
}

// ================= ishga tushish =================
(async function start() {
  await IDB.open();
  for (const d of await IDB.all('docs')) S.docs.set(d.id, d);
  S.lastRev = (await IDB.get('kv', 'lastRev')) || 0;
  S.outboxCount = (await myOut()).length; S.imgOutCount = (await IDB.all('imgout')).length;
  // dizayn fayli boshqa versiyadan kelgan bo'lsa — qayta yuklash
  try { const cv = getComputedStyle(document.documentElement).getPropertyValue('--zamver').replace(/["'\s]/g, ''); if (cv !== String(window.ZAM_VERSION)) { const l = document.getElementById('appcss') || document.querySelector('link[rel=stylesheet]'); if (l) l.href = 'app.css?r=' + Date.now(); } } catch (e) {}
  const sess = await IDB.get('kv', 'session');
  if (sess && sess.token) { S.token = sess.token; S.user = sess.user; await afterLogin(); }
  else render();
})();
// ================= XODIM QO'SHISH HUQUQI (admin → Rahbar / Boshqaruvchi) =================
function grantStaff(uid) {
  const u = userById(uid); if (!u || ROLE() !== 'admin') return;
  const on = !u.canAddUsers;
  const ov = modal(`<h2>${on ? '👥 Xodim qo‘shish huquqini berish' : 'Xodim qo‘shish huquqini olish'}</h2>
    <p class="muted">${on ? `<b>${esc(u.fullName)}</b> (${roleName(u.role)}) yangi bosh ekspert, ekspert, mutaxassis va xulosa yozuvchilarni qo‘sha oladi. Admin hisobi unga ko‘rinmaydi.` : `<b>${esc(u.fullName)}</b> endi xodim qo‘sha olmaydi.`}</p>
    <label class="fl">Tasdiqlash uchun admin paroli</label>
    <input class="inp" type="password" id="grantPw" autocomplete="current-password">
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="no">Bekor qilish</button><button class="btn primary" data-a="ok">Tasdiqlash</button></div>`);
  const pw = ov.querySelector('#grantPw'); setTimeout(() => pw.focus(), 50);
  const ok = async () => {
    try { await trpc('zam_user_grant', { p_id: uid, p_on: on, p_password: pw.value }); }
    catch (er) { toast('⚠️ ' + (/function|schema cache|zam_user_grant/i.test(er.message) ? 'Bazaga 1.7.23 qo‘shimcha SQL hali qo‘yilmagan' : er.message), 5000); pw.select(); return; }
    ov.remove(); live.send('users'); await loadUsers(); render();
    toast(on ? `✅ ${u.fullName} endi xodim qo‘sha oladi` : `${u.fullName} dan huquq olindi`, 4000);
  };
  pw.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
  ov.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'ok') ok(); else ov.remove(); };
}
async function toggleCreator(uid) {
  const u = userById(uid); if (!u || ROLE() !== 'admin' || !CREATE_ROLES.includes(u.role)) return;
  // birinchi marta: hozir ish qo'sha oladiganlar ro'yxatga olinadi, keyin shu xodim o'zgartiriladi
  const cur = creatorsList() || S.users.filter(x => x.role !== 'admin' && CREATE_ROLES.includes(x.role) && canCreateOld(x.role)).map(x => x.id);
  const on = !userCanCreate(u);
  const next = on ? [...new Set([...cur, uid])] : cur.filter(x => x !== uid);
  await saveDoc('settings', 'settings', { ...settings(), creators: next });
  render(); toast(on ? `✅ ${u.fullName} endi yangi ish qo‘sha oladi` : `${u.fullName} endi yangi ish qo‘sha olmaydi`, 3500);
}
function viewPeople() {
  const list = S.users.filter(u => u.role !== 'admin' && u.role !== 'buyurtmachi');
  return `<div class="wrap">
    <div class="card"><h2>👥 Yangi xodim qo‘shish</h2>
      <form id="userForm" class="form-grid">
        <div><label class="fl">F.I.Sh. *</label><input class="inp" name="fullName" required placeholder="Matsapayev Otabek"></div>
        <div><label class="fl">Qisqa nomi (Word’da chiqadi)</label><input class="inp" name="shortName" placeholder="Matsapayev.O."></div>
        <div><label class="fl">Login *</label><input class="inp" name="login" required autocomplete="off"></div>
        <div><label class="fl">Parol *</label><input class="inp" name="password" required autocomplete="new-password"></div>
        <div><label class="fl">Xodim lavozimi</label><select class="inp" name="role">${staffRoleOptions()}</select></div>
        <div style="display:flex;align-items:flex-end"><button class="btn primary">➕ Qo‘shish</button></div>
      </form>
      <p class="muted small" style="margin-top:8px">Login va parolni yangi xodimga o‘zingiz yetkazing.</p></div>
    <h2 style="margin-top:22px">Xodimlar (${list.length})</h2>
    <div class="ulist">${list.map(u => `<div class="ucard">
      <div class="row wrap" style="gap:8px">${avaHtml(u, 40)}<b class="grow">${esc(u.fullName)}</b><span class="pill">${roleName(u.role)}</span>${u.active ? '<span class="pill on">Faol</span>' : '<span class="pill off">Bloklangan</span>'}</div>
      <div class="ugrid"><span class="muted">Qisqa nomi</span><span>${esc(u.shortName)}</span><span class="muted">Login</span><span><b>${esc(u.login)}</b></span></div>
      ${STAFF_ROLES.includes(u.role) ? `<div class="row wrap" style="gap:8px;margin-top:10px">
        <button class="btn sm" data-act="u-edit" data-id="${esc(u.id)}">✏️ Tahrirlash</button>
        <button class="btn sm" data-act="u-toggle" data-id="${esc(u.id)}">${u.active ? '⛔ Bloklash' : '✅ Faollashtirish'}</button></div>` : ''}
    </div>`).join('')}</div>
  </div>`;
}

// ================= 1.8: BUYURTMACHILAR =================
// Loyihachi o'zi ro'yxatdan o'tadi, ariza yuboradi (fayllar — Telegram orqali), ish tartibini my.gov kabi kuzatadi,
// zamechaniyani Word qilib va xulosani yuklab oladi. Xodimlar arizani raqam berib qabul qiladi.
const cuDay = t => t ? new Date(t).toLocaleDateString('ru-RU') : '';
const cuDate = t => t ? cuDay(t) + ', ' + new Date(t).toLocaleTimeString('ru-RU').slice(0, 5) : '';
const isCust = () => !!S.user && ROLE() === 'buyurtmachi';
const isAriza = p => !!(p && p.data.customerId && !p.data.qabul);
const customers = () => S.users.filter(u => u.role === 'buyurtmachi' && u.active !== false).sort((a, b) => (a.custNo || 1e9) - (b.custNo || 1e9));
const tgUrl = () => {
  let t = String(settings().telegram || '').trim(); if (!t) return '';
  if (t.startsWith('@')) t = 'https://t.me/' + t.slice(1);
  else if (!/^https?:\/\//i.test(t)) t = 'https://' + t.replace(/^\/+/, '');
  return t;
};
// Telegram havolasi: xabar matni oldindan yozilgan holda ochiladi (t.me/<nom>?text=…); loyihachi faqat fayllarni biriktirib «Yuborish» ni bosadi
function tgLink(text) {
  const t = tgUrl(); if (!t || !text) return t;
  if (!/^https?:\/\/(www\.)?(t|telegram)\.me\/[A-Za-z0-9_]+\/?$/i.test(t)) return t;
  return t.replace(/\/$/, '') + '?text=' + encodeURIComponent(text);
}
function tgText(p, n) {
  const d = p.data; const no = d.number ? `Hujjat № ${d.number}` : `Ariza kodi: ${d.code || ''}`;
  return `${no}${d.number && d.code ? ` (ariza ${d.code})` : ''}\n${n > 1 ? `${n}-bosqich: tuzatilgan hujjatlar` : 'Ekspertizaga hujjatlar'}\nObyekt: ${d.short || d.name || ''}${d.basisName || d.basisNo ? `\nAsos: ${[d.basisName, d.basisNo ? '№ ' + d.basisNo : ''].filter(Boolean).join(' ')}` : ''}${d.customer && !(S.user && d.customer === S.user.fullName) ? `\nBuyurtmachi: ${d.customer}` : ''}\nLoyihachi: ${S.user ? S.user.fullName : ''}`;
}
// ishdagi loyihachi tashkilot (kabinet egasi) va buyurtmachi (obyekt egasi). 1.8.3 gacha yaratilgan ishlarda customer = kabinet egasi edi
const designerOf = p => (userById(p.data.customerId) || {}).fullName || p.data.designOrg || '';
const ownerOf = p => { const c = String(p.data.customer || '').trim(); return c && c !== designerOf(p) ? c : ''; };
const custCode = () => 'A-' + Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, '7');
const cresDoc = (pid, n) => getDoc(`cres:${pid}:${n}`);
const xfileDoc = pid => getDoc(`xf:${pid}`);
// loyihachi zamechaniyani bosh ekspert «📤 Loyihachiga yuborish» ni bosgandan keyin ko'radi
const released = (p, r) => { const cur = p.data.currentRound || 1; return r < cur || (r === cur && (p.data.customerId && custOn() ? !!(p.data.custSent || {})[r] : !!p.data.ready)); };
// Ish raqami: 001/01 — «/» dan oldin ishning umumiy tartib raqami, keyin loyihachining tartib raqami
const noTaken = (no, exceptId) => { const k = String(no || '').replace(/\s+/g, '').split('/')[0].replace(/^0+/, ''); return !!k && allProjects().some(p => p.id !== exceptId && /^\s*\d+\s*\//.test(String(p.data.number || '')) && String(p.data.number).replace(/\s+/g, '').split('/')[0].replace(/^0+/, '') === k); };
function nextWorkNo(customerId) {
  let mx = 0;
  for (const p of allProjects()) { const m = /^(\d+)\s*\//.exec(String(p.data.number || '')); if (m) mx = Math.max(mx, +m[1]); }
  const c = userById(customerId); const cn = c && c.custNo ? String(c.custNo).padStart(2, '0') : '00';
  return String(mx + 1).padStart(3, '0') + '/' + cn;
}
// tashkilotning bog'lanish telefoni (admin kiritadi)
const contactHtml = (big) => { const t = String(settings().contactPhone || '').trim(); if (!t) return '';
  return `<a class="cu-tel ${big ? 'big' : ''}" href="tel:${esc(t.replace(/[^\d+]/g, ''))}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg><span>${esc(t)}</span></a>`; };
const clip = t => { try { const r = navigator.clipboard && navigator.clipboard.writeText(t); if (r && r.catch) r.catch(() => {}); return !!r; } catch (e) { return false; } };
const copyText = t => { if (clip(t)) toast('📋 Nusxalandi: ' + t, 2500); else toast(t, 5000); };

// ---- ish tartibi (my.gov kabi bosqichlar) ----
function custSteps(p) {
  const L = []; const cur = p.data.currentRound || 1; const xf = xfileDoc(p.id);
  L.push({ st: 'done', t: 'Ariza yuborildi', sub: `${cuDate(p.data.createdAt)}${p.data.code ? ' · Ariza kodi: ' + p.data.code : ''}` });
  if (p.data.rad) { L.push({ st: 'cur', bad: true, t: 'Ariza rad etildi', sub: `${cuDate(p.data.rad.at)}${p.data.rad.reason ? ' · ' + p.data.rad.reason : ''}` }); return L; }
  if (!p.data.qabul) {
    if (!p.data.filesSent) L.push({ st: 'cur', warn: true, t: 'Hujjat fayllarini yuboring', sub: 'Telegram’da xabar tayyor turadi — fayllarni biriktirib «Yuborish» ni bosing, so‘ng shu yerga qaytib «Yubordim» ni bosing.', act: 'tg' });
    else { L.push({ st: 'done', t: 'Hujjatlar yuborildi', sub: cuDate(p.data.filesSent) }); L.push({ st: 'cur', t: 'Ariza ko‘rib chiqilmoqda', sub: 'Tashkilot hujjatlarni tekshirib, ishga raqam beradi' }); }
    L.push({ st: 'next', t: 'Qabul qilish', sub: 'Ishga hujjat raqami beriladi' });
    L.push({ st: 'next', t: 'Ekspertiza', sub: 'Ekspertlar loyiha qismlarini ko‘rib chiqadi' });
    L.push({ st: 'next', t: 'Xulosa', sub: 'Xulosani shu yerdan yuklab olasiz' });
    return L;
  }
  L.push({ st: 'done', t: 'Qabul qilindi', sub: `${cuDate(p.data.qabul.at)} · Hujjat raqami: № ${p.data.number || '—'}` });
  if (p.data.cancel) { L.push({ st: 'cur', bad: true, t: 'Ish to‘xtatilgan (отказ)', sub: `${cuDate(p.data.cancel.at)} · Batafsil ma’lumot uchun tashkilot bilan bog‘laning` }); if (xf) L.push({ st: 'done', ok: true, t: 'Xulosa', sub: cuDate(xf.data.at), act: 'xfile' }); return L; }
  let open = false;
  for (let r = 1; r <= cur; r++) {
    if (r > 1) { const c = cresDoc(p.id, r); L.push({ st: 'done', t: `Tuzatilgan hujjatlar qabul qilindi (${r}-bosqich)`, sub: c ? cuDate(c.data.at) : '' }); }
    if (!released(p, r)) { L.push({ st: 'cur', t: r === 1 ? 'Ekspertizada' : `${r}-bosqich ekspertizasi`, sub: 'Ekspertlar loyiha qismlarini ko‘rib chiqmoqda' }); open = true; break; }
    const its = itemsOf(p.id, r);
    if (its.length) {
      const last = r === cur; const sent = cresDoc(p.id, r + 1); const need = last && !sent && !xf;
      L.push({ st: need ? 'cur' : 'done', warn: need, t: `${r}-zamechaniya berildi`, sub: `${its.length} ta zamechaniya`, act: 'word', n: r, resend: need ? r + 1 : 0 });
      if (last && sent && !xf) { L.push({ st: 'cur', t: `Tuzatilgan hujjatlar yuborildi (${r + 1}-bosqich)`, sub: `${cuDate(sent.data.at)} · Tez orada ekspertlar ko‘rib chiqadi` }); open = true; }
      if (need) open = true;
    } else L.push({ st: 'done', ok: true, t: r === 1 ? 'Ekspertiza: zamechaniya yo‘q' : 'Zamechaniyalar bartaraf etildi', sub: 'Ekspertlar tasdiqladi' });
  }
  if (xf) L.push({ st: 'done', ok: true, t: 'Xulosa tayyor', sub: cuDate(xf.data.at), act: 'xfile' });
  else L.push({ st: open ? 'next' : 'cur', t: 'Xulosa', sub: open ? 'Xulosani shu yerdan yuklab olasiz' : 'Xulosa tayyorlanmoqda' });
  return L;
}
// loyihachi zamechaniyani ko'rdi / yuklab oldi — faqat admin, Rahbar, Boshqaruvchiga ko'rinadi
async function custMarkSeen(pid, onlyN, dl) {
  const p = getDoc(pid); if (!p || !p.data.qabul) return;
  const cur = p.data.currentRound || 1; let any = false;
  for (let r = 1; r <= cur; r++) {
    if (onlyN && r !== onlyN) continue;
    if (!released(p, r) || !itemsOf(p.id, r).length) continue;
    const id = `cseen:${pid}:${r}`; const o = (getDoc(id) || { data: {} }).data;
    if (dl ? o.dlAt : o.seenAt) continue;
    await saveDoc('cseen', id, { ...o, projectId: pid, n: r, userId: S.user.id, seenAt: o.seenAt || Date.now(), ...(dl ? { dlAt: Date.now() } : {}) }); any = true;
  }
  if (any) scheduleSync(300);
}
function seenChip(p) {
  if (!custOn() || !p.data.customerId || !canManageCust()) return '';
  for (let r = p.data.currentRound || 1; r >= 1; r--) { const c = getDoc(`cseen:${p.id}:${r}`); if (c) return `<span class="seenchip" title="Loyihachi ${r}-zamechaniyani ${c.data.dlAt ? 'yuklab oldi: ' + fmtDate(c.data.dlAt) : 'ko‘rdi: ' + fmtDate(c.data.seenAt)}">${c.data.dlAt ? '⬇' : '👁'}${r}</span>`; }
  return '';
}
function custState(p) {
  const L = custSteps(p); const c = L.find(x => x.st === 'cur') || L[L.length - 1];
  const need = !!(c.resend || c.act === 'tg');
  return { label: need ? 'Sizdan harakat kutilmoqda' : c.t, cls: c.bad ? 'bad' : need ? 'warn' : c.ok ? 'ok' : '' };
}

// ---- sahifalar ----
const cuIco = {
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>',
  down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  up: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V9M7 14l5-5 5 5M5 4h14"/></svg>',
  tg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3l-3.2 15.1c-.2 1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13 1.4 11.5c-1-.3-1-1 .2-1.5L20.5 2.8c.9-.3 1.6.2 1.4 1.5z"/></svg>',
};
function cuCat(p) { const s = custState(p); return s.cls === 'warn' ? 'act' : s.cls === 'ok' ? 'done' : s.cls === 'bad' ? 'rad' : 'work'; }
function viewCust() {
  const st = settings();
  const my = docs('project').sort((a, b) => (b.data.createdAt || 0) - (a.data.createdAt || 0));
  const open = !!(S.custNew || S.custSent || S.custPid || S.custProf);
  const head = `<header class="cu-top"><div class="cu-brand"><img src="icon.png" alt=""><div><b>${esc(st.company || 'Ekspertiza')}</b><span>Loyihachi kabineti</span></div></div>
    <div class="cu-right"><button class="cu-mine ${open ? '' : 'on'}" data-act="cu-home" title="Ishlar ro‘yxati (Esc)">📋 <span>Mening ishlarim</span> <b>${my.length}</b></button>${contactHtml()}<button class="cu-prof" data-act="cu-prof" title="Ma’lumotlarim: nom, telefon, login, parol">👤 <span>Profil</span></button><button class="cu-out" data-act="logout">Chiqish</button></div></header>`;
  const cnt = { all: my.length, act: 0, work: 0, done: 0, rad: 0 }; my.forEach(p => cnt[cuCat(p)]++);
  const f = cnt[S.custF] ? S.custF : 'all';
  const list = f === 'all' ? my : my.filter(p => cuCat(p) === f);
  const tab = (k, t) => (k === 'all' || cnt[k]) ? `<button class="cu-tab ${f === k ? 'on' : ''} ${k}" data-act="cu-f" data-id="${k}">${t} <b>${cnt[k]}</b></button>` : '';
  let modalHtml = '';
  if (S.custProf) modalHtml = viewCustProf();
  else if (S.custNew) modalHtml = viewCustNew();
  else { const sent = S.custSent && getDoc(S.custSent); if (sent) modalHtml = viewCustSent(sent); else { const p = S.custPid && getDoc(S.custPid); if (p) modalHtml = viewCustWork(p); } }
  return head + `<main class="cu cu-list">
    <div class="cu-hello"><h1>Mening ishlarim</h1><span>${esc(S.user.fullName || '')}</span></div>
    <button class="cu-btn big" data-act="cu-new">＋ Yangi ish yuborish</button>
    ${my.length ? `<div class="cu-tabs">${tab('all', 'Hammasi')}${tab('act', '⚠️ Sizdan kutilmoqda')}${tab('work', 'Jarayonda')}${tab('done', '✅ Tayyor')}${tab('rad', 'Rad etilgan')}</div>
    <div class="cu-rows">${list.map(p => { const s = custState(p); return `<button class="cu-r ${S.custPid === p.id ? 'sel' : ''}" data-act="cu-open" data-id="${esc(p.id)}">
      <span class="cu-no ${p.data.number ? '' : 'ar'}" title="${p.data.number ? 'Hujjat raqami' : 'Ariza kodi (raqam hali berilmagan)'}">${p.data.number ? esc(p.data.number) : esc(p.data.code || '—')}</span>
      <span class="cu-rn"><b>${esc(p.data.short || p.data.name || '')}</b><small>${p.data.short && p.data.name ? esc(p.data.name) + ' · ' : ''}${ownerOf(p) ? esc(ownerOf(p)) + ' · ' : ''}${esc(cuDay(p.data.createdAt))}</small></span>
      <span class="cu-chip ${s.cls}">${esc(s.label)}</span><span class="cu-go">›</span></button>`; }).join('')}</div>`
      : '<div class="cu-empty">Hali ish yubormagansiz. «Yangi ish yuborish» tugmasini bosing.</div>'}
  </main>${modalHtml ? `<div class="cu-ov"><div class="cu-modal" role="dialog" aria-modal="true"><button class="cu-x" data-act="cu-home" title="Yopish (Esc)" aria-label="Yopish">✕</button>${modalHtml}</div></div>` : ''}`;
}
document.addEventListener('click', e => { if (e.target.classList && e.target.classList.contains('cu-ov')) cuClose(); });
// loyihachi oynasi: ochish/yopish — Esc va sichqonchaning «orqaga» tugmasi ham yopadi
function cuOpen(st) {
  const was = !!(S.custNew || S.custSent || S.custPid || S.custProf);
  Object.assign(S, { custNew: false, custSent: null, custPid: null, custProf: false }, st);
  try { was ? history.replaceState({ cu: 1 }, '') : history.pushState({ cu: 1 }, ''); } catch (e) {}
  render(); const m = $('.cu-modal'); if (m) m.scrollTop = 0;
}
function cuClose(fromHistory) {
  if (!(S.custNew || S.custSent || S.custPid || S.custProf)) return;
  if (!fromHistory && history.state && history.state.cu) { history.back(); return; }
  S.custNew = false; S.custSent = null; S.custPid = null; S.custProf = false; render();
}
// loyihachi o'z ma'lumotlarini o'zgartiradi (joriy parol bilan tasdiqlanadi)
function viewCustProf() {
  const u = S.user;
  return `<main class="cu">
    <h1 class="cu-h1">Mening ma’lumotlarim</h1>
    <form id="cuProfForm" class="cu-box" autocomplete="off">
      <label class="fl">Loyiha tashkiloti nomi *</label><input class="inp" name="org" required maxlength="200" value="${esc(u.fullName || '')}">
      <label class="fl">Mas’ul shaxs (F.I.Sh.)</label><input class="inp" name="person" maxlength="120" value="${esc(u.shortName && u.shortName !== u.fullName ? u.shortName : '')}">
      <div class="cu-2"><div><label class="fl">Telefon raqami *</label><input class="inp" name="phone" type="tel" required maxlength="30" value="${esc(u.phone || '')}"></div>
      <div><label class="fl">INN (STIR)</label><input class="inp" name="inn" maxlength="20" value="${esc(u.inn || '')}"></div></div>
      <div class="cu-2"><div><label class="fl">Login *</label><input class="inp" name="login" required maxlength="40" value="${esc(u.login || '')}" autocomplete="off"></div>
      <div><label class="fl">Yangi parol <small class="muted">(o‘zgartirmasangiz bo‘sh qoldiring)</small></label><input class="inp" name="newPass" type="password" minlength="4" autocomplete="new-password"></div></div>
      <label class="fl">Joriy parolingiz * <small class="muted">(o‘zgarishlarni tasdiqlash uchun)</small></label><input class="inp" name="oldPass" type="password" required autocomplete="current-password">
      <div class="err" id="cuProfErr"></div>
      <button class="cu-btn">Saqlash</button>
    </form>
    <button type="button" class="cu-delacc" data-act="cu-del">🗑 Hisobimni o‘chirish</button></main>`;
}
// loyihachi o'z hisobini o'chiradi (joriy parol bilan)
function custSelfDelete() {
  const n = docs('project').filter(p => p.data.qabul).length, w = docs('project').length - n;
  const ov = modal(`<h2>🗑 Hisobni o‘chirish</h2>
    <p>Hisobingiz bazadan butunlay o‘chadi, bu login va parol bilan boshqa kira olmaysiz. Buni ortga qaytarib bo‘lmaydi.</p>
    ${n ? `<p><b>${n} ta ishingiz ekspertizaga qabul qilingan.</b> Ular ekspertiza tashkilotida qoladi, lekin siz ularni ko‘rmaysiz — kerakli zamechaniya va xulosalarni avval yuklab oling.</p>` : ''}
    ${w ? `<p>Hali qabul qilinmagan ${w} ta arizangiz o‘chiriladi.</p>` : ''}
    <form id="cuDelForm"><label class="fl">Tasdiqlash uchun parolingiz</label><input class="inp" name="pw" type="password" required autocomplete="current-password"><div class="err" id="cuDelErr"></div>
    <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Bekor qilish</button><button class="btn red">Hisobni o‘chirish</button></div></form>`);
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  ov.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const err = ov.querySelector('#cuDelErr'); err.textContent = '';
    try { await trpc('zam_cust_delete', { p_id: S.user.id, p_password: ov.querySelector('[name=pw]').value }); }
    catch (x) { err.textContent = x.status ? x.message : 'Serverga ulanib bo‘lmadi — internetni tekshiring'; return; }
    ov.remove(); S.token = null; S.user = null; S.custInfo = undefined; S.custProf = false; S.custNew = false; S.custPid = null; S.custSent = null;
    await IDB.del('kv', 'session'); await IDB.del('kv', 'docsOwner'); await IDB.clear('docs'); await IDB.clear('outbox'); await IDB.put('kv', 'lastRev', 0); S.docs.clear(); S.lastRev = 0; S.outboxCount = 0;
    S.view = 'login'; render(); toast('Hisobingiz o‘chirildi', 5000);
  };
}
async function custProfSave(form) {
  const f = Object.fromEntries(new FormData(form)); const err = $('#cuProfErr'); if (err) err.textContent = '';
  if (f.newPass && String(f.newPass).length < 4) { if (err) err.textContent = 'Yangi parol kamida 4 belgi bo‘lsin'; return; }
  try {
    const u = await trpc('zam_cust_self', { p_org: String(f.org || '').trim(), p_person: String(f.person || '').trim(), p_phone: String(f.phone || '').trim(),
      p_inn: String(f.inn || '').trim(), p_login: String(f.login || '').trim(), p_old: String(f.oldPass || ''), p_new: String(f.newPass || '') });
    S.user = { ...S.user, ...u }; await IDB.put('kv', 'session', { token: S.token, user: S.user });
    scheduleSync(100); toast('✅ Ma’lumotlaringiz saqlandi', 4000);
    // yangi ish formasidan kelgan bo'lsa — yozilganlari bilan o'sha formaga qaytamiz
    const dr = S.cuDraft; S.cuDraft = null;
    if (dr) { cuOpen({ custNew: true }); const nf = $('#cuNewForm'); if (nf) for (const [k, v] of Object.entries(dr)) if (nf.elements[k]) nf.elements[k].value = v; }
    else cuClose();
  } catch (e) { if (err) err.textContent = e.status ? e.message : 'Serverga ulanib bo‘lmadi — internetni tekshiring'; }
}
function viewCustNew() {
  return `<main class="cu">
    <h1 class="cu-h1">Yangi ish</h1>
    <form id="cuNewForm" class="cu-box">
      <label class="fl">Obyekt nomi *</label><textarea class="inp" name="name" required style="min-height:84px" placeholder="Viloyat, tuman, manzil … qurilishi loyihasi"></textarea>
      <label class="fl">Qisqacha nomi</label><input class="inp" name="short" placeholder="Masalan: savdo do‘koni">
      <label class="fl">Buyurtmachi nomi *</label><input class="inp" name="customer" required maxlength="200" placeholder="Obyekt egasi: tashkilot yoki shaxs nomi">
      <div class="cu-2"><div><label class="fl">Asos hujjat nomi *</label><input class="inp" name="basisName" required placeholder="Masalan: shartnoma, ariza, xat"></div>
      <div><label class="fl">Asos hujjat raqami *</label><input class="inp" name="basisNo" required placeholder="Masalan: 15/2026 yoki 15.12.2026 dagi 245-son"></div></div>
      <div class="cu-me">Loyihachi: <b>${esc(S.user.fullName || '')}</b>${S.user.phone ? ` · ${esc(S.user.phone)}` : ''} <button type="button" class="cu-link" data-act="cu-prof">o‘zgartirish</button></div>
      <p class="cu-note">Hujjat raqamini tashkilot beradi. «Yuborish» ni bosganingizda Telegram ochiladi — xabar o‘zi yozilgan bo‘ladi, hujjat fayllarini o‘sha yerga yuborasiz.</p>
      <button class="cu-btn">${cuIco.tg} Yuborish</button>
    </form></main>`;
}
function tgSteps(p, n = 1) {
  const tg = tgLink(tgText(p, n)); const done = n > 1 ? !!cresDoc(p.id, n) : !!p.data.filesSent;
  return `<ol class="cu-ol"><li>«Telegram’ni ochish» ni bosing — xabar matni (hujjat raqami) o‘zi yozilgan bo‘ladi</li><li>Hujjat fayllarini biriktiring va <b>Yuborish</b> ni bosing</li><li>Shu yerga qaytib, <b>«✅ Hujjatlarni yubordim»</b> ni bosing</li></ol>
    <div class="cu-row">
      ${tg ? `<a class="cu-btn tg" href="${esc(tg)}" target="_blank" rel="noopener" data-act="cu-tg" data-code="${esc(p.data.number || p.data.code || '')}">${cuIco.tg} Telegram’ni ochish</a>` : '<div class="cu-warn">Telegram manzili hali kiritilmagan — tashkilot bilan bog‘laning.</div>'}
      ${done ? '<div class="cu-done">✅ Yuborildi deb belgilangan</div>' : `<button class="cu-btn ok" data-act="cu-filessent" data-n="${n}">✅ Hujjatlarni yubordim</button>`}
    </div>`;
}
function viewCustSent(p) {
  return `<main class="cu">
    <div class="cu-box cu-okbox">
      <div class="cu-okic">${cuIco.check}</div>
      <h1 class="cu-h1">Ariza yuborildi</h1>
      <div class="cu-code">Ariza kodingiz: <b>${esc(p.data.code || '')}</b></div>
      <div class="cu-tgnote">📎 Telegram’da xabar yozilgan holda ochildi.<br><b>Endi hujjat fayllarini shu Telegram chatiga yuboring</b>, so‘ng shu yerga qaytib «✅ Hujjatlarni yubordim» ni bosing.</div>
      ${tgSteps(p)}
    </div>
    <button class="cu-btn light" data-act="cu-open" data-id="${esc(p.id)}">Ish tartibini ko‘rish ›</button>
    <button class="cu-back" data-act="cu-home">‹ Ishlar ro‘yxatiga qaytish</button>
  </main>`;
}
function viewCustWork(p) {
  const L = custSteps(p);
  const row = (x, i) => {
    const last = i === L.length - 1;
    const dot = x.st === 'done' ? `<span class="cu-dot ${x.ok ? 'ok' : ''}">${cuIco.check}</span>` : x.st === 'cur' ? `<span class="cu-dot cur ${x.bad ? 'bad' : ''}"><i></i></span>` : '<span class="cu-dot next"></span>';
    const line = last ? '' : `<span class="cu-line ${x.st === 'done' ? 'done' : ''}"></span>`;
    let act = '';
    if (x.act === 'tg' && x.st === 'cur') act = `<div class="cu-act">${tgSteps(p)}</div>`;
    if (x.act === 'word') act += `<button class="cu-btn" data-act="cu-word" data-n="${x.n}">${cuIco.down} ${x.n}-zamechaniyani yuklab olish (PDF)</button>`;
    if (x.resend) act += `<div class="cu-up"><b>Tuzatilgan hujjatlarni yuboring</b><span>Zamechaniyalarni tuzatib, fayllarni Telegram orqali yuboring.</span>${tgSteps(p, x.resend)}</div>`;
    if (x.act === 'xfile') act += `<button class="cu-btn ok" data-act="cu-xfile">${cuIco.down} Xulosani yuklab olish</button>`;
    return `<div class="cu-step ${x.st} ${x.warn ? 'warn' : ''}"><div class="cu-rail">${dot}${line}</div>
      <div class="cu-body"><b>${esc(x.t)}</b>${x.sub ? `<span>${esc(x.sub)}</span>` : ''}${act}</div></div>`;
  };
  const s = custState(p);
  return `<main class="cu">
    <section class="cu-box">
      <span class="cu-chip ${s.cls}">${esc(s.label)}</span>
      <h1 class="cu-h1">${esc(p.data.name || '')}</h1>
      <div class="cu-kv"><div><span>Hujjat raqami</span><b>${p.data.number ? '№ ' + esc(p.data.number) : '—'}</b></div><div><span>Yuborilgan</span><b>${esc(cuDay(p.data.createdAt))}</b></div>
      ${ownerOf(p) ? `<div><span>Buyurtmachi</span><b>${esc(ownerOf(p))}</b></div>` : ''}
      ${p.data.code ? `<div><span>Ariza kodi</span><b>${esc(p.data.code)}</b></div>` : ''}</div>
    </section>
    <section class="cu-box"><h2>Ish tartibi</h2>${L.map(row).join('')}</section>
    ${settings().contactPhone ? `<div class="cu-box cu-help"><span>Savollaringiz bo‘lsa, qo‘ng‘iroq qiling</span>${contactHtml(true)}</div>` : ''}
    <p class="cu-foot">Holat har bir o‘zgarishda shu yerda yangilanadi</p>
  </main>`;
}
// kirish sahifasi: kabinet ochiqmi va tashkilot nomi serverdan olinadi (kirishdan oldin)
function loadCustInfo() {
  if (S.custInfoLoading) return; S.custInfoLoading = true;
  rpc('zam_cust_info', {}, 15000).then(r => { S.custInfo = r || { open: false }; }).catch(() => { S.custInfo = S.custInfo || null; })
    .finally(() => { S.custInfoLoading = false; if (!S.user) render(); });
}
const custOrgName = () => (S.custInfo && S.custInfo.company) || settings().company || '«SMART BUILDING ENGINEERS» MChJ';
function viewCustLogin() {
  if (S.custInfo === undefined && !cfgMissing()) loadCustInfo();
  if (S.custInfo && S.custInfo.open === false) return `<div class="login-wrap"><div class="login">
    <img class="logo" src="icon.png" alt="">
    <div class="cu-org"><b>${esc(custOrgName())}</b><span>Ekspertiza tashkiloti</span></div>
    <h1>Loyihachi kabineti</h1>
    <div class="cu-closed">Loyihachilar kabineti hozircha yopiq.<br>Savollar bo‘yicha tashkilot bilan bog‘laning${S.custInfo.phone ? `: <a href="tel:${esc(String(S.custInfo.phone).replace(/[^\d+]/g, ''))}">${esc(S.custInfo.phone)}</a>` : '.'}</div>
  </div></div>`;
  return `<div class="login-wrap"><div class="login">
    <img class="logo" src="icon.png" alt=""><div class="ver">v${esc(window.ZAM_VERSION || '')}</div>
    <div class="cu-org"><b>${esc(custOrgName())}</b><span>Ekspertiza tashkiloti</span></div>
    <h1>Loyihachi kabineti</h1>
    <div class="muted small">Ishlaringiz holatini kuzating, zamechaniya va xulosani yuklab oling</div>
    <form id="custLoginForm">
      <label class="fl">Login</label><input class="inp" name="login" autocomplete="username" required>
      <label class="fl">Parol</label><input class="inp" name="password" type="password" autocomplete="current-password" required>
      <div class="err" id="loginErr"></div>
      <button class="btn primary" style="width:100%;justify-content:center;margin-top:6px">Kirish</button>
    </form>
    <div class="cu-reg"><span>Birinchi marta kelyapsizmi?</span><button class="btn" data-act="go-register">Yangi loyihachi — ro‘yxatdan o‘tish</button></div>
  </div></div>`;
}
async function custLogin(f) {
  const err = $('#loginErr'); err.textContent = '';
  try {
    const r = await rpc('zam_cust_login', { p_login: String(f.login || '').trim(), p_password: String(f.password || '') });
    S.token = r.token; S.user = r.user; S.online = true;
    await IDB.put('kv', 'session', { token: r.token, user: r.user });
    await afterLogin();
  } catch (e) { err.textContent = e.status ? e.message : 'Serverga ulanib bo‘lmadi — internetni tekshiring'; }
}
function viewRegister() {
  return `<div class="login-wrap"><div class="login">
    <img class="logo" src="icon.png" alt="">
    <div class="cu-org"><b>${esc(custOrgName())}</b><span>Ekspertiza tashkiloti</span></div>
    <h1>Ro‘yxatdan o‘tish</h1>
    <div class="muted small">Loyihachilar uchun. Login va parolni o‘zingiz tanlang — keyingi safar shu bilan kirasiz.</div>
    <form id="regForm">
      <label class="fl">Loyiha tashkiloti nomi *</label><input class="inp" name="org" required autocomplete="organization">
      <label class="fl">Telefon raqami *</label><input class="inp" name="phone" type="tel" required placeholder="+998 __ ___ __ __" autocomplete="tel">
      <label class="fl">Mas’ul shaxs (F.I.Sh.)</label><input class="inp" name="person" autocomplete="name">
      <label class="fl">INN (STIR)</label><input class="inp" name="inn" inputmode="numeric">
      <label class="fl">Login *</label><input class="inp" name="login" required autocomplete="username">
      <label class="fl">Parol * <span class="muted small">(kamida 4 belgi)</span></label><input class="inp" name="password" type="password" required minlength="4" autocomplete="new-password">
      <label class="fl">Parolni takrorlang *</label><input class="inp" name="password2" type="password" required minlength="4" autocomplete="new-password">
      <div class="err" id="regErr"></div>
      <button class="btn primary" style="width:100%;justify-content:center;margin-top:6px">Ro‘yxatdan o‘tish</button>
    </form>
    <div style="margin-top:14px"><button class="btn ghost sm" data-act="go-login">‹ Kirish sahifasiga qaytish</button></div>
  </div></div>`;
}
async function doRegister(f) {
  const err = $('#regErr'); err.textContent = '';
  if (f.password !== f.password2) { err.textContent = 'Parollar bir xil emas'; return; }
  try {
    const r = await rpc('zam_cust_register', { p_login: f.login.trim(), p_password: f.password, p_org: f.org.trim(), p_phone: f.phone.trim(), p_person: (f.person || '').trim(), p_inn: (f.inn || '').trim() });
    S.token = r.token; S.user = r.user; S.online = true;
    await IDB.put('kv', 'session', { token: r.token, user: r.user });
    await afterLogin();
    toast('✅ Ro‘yxatdan o‘tdingiz. Keyingi safar shu login va parol bilan kiring.', 6000);
  } catch (e) { err.textContent = e.message || 'Xato'; }
}
async function custNewSubmit(form) {
  const fd = new FormData(form); const name = String(fd.get('name') || '').trim(); if (!name) return;
  const code = custCode(); const id = nid('p'); const now = Date.now();
  const data = { name, short: String(fd.get('short') || '').trim(), designOrg: S.user.fullName, customer: String(fd.get('customer') || '').trim(), phone: S.user.phone || '', basisName: String(fd.get('basisName') || '').trim(), basisNo: String(fd.get('basisNo') || '').trim(),
    customerId: S.user.id, code, experts: [], currentRound: 1, ready: false, createdAt: now, createdBy: S.user.id, createdByName: S.user.shortName };
  // Telegram'ni darhol ochamiz (keyin ochilsa brauzer to'sib qo'yadi) — xabar matni tayyor holda
  const tg = tgLink(tgText({ data }, 1));
  if (tg) { try { window.open(tg, '_blank', 'noopener'); } catch (e) {} }
  clip(code);
  await saveDoc('project', id, data);
  scheduleSync(100);
  cuOpen({ custSent: id });
}
// loyihachi Telegram'da fayllarni yuborib qaytgach «Yubordim» ni bosadi
async function custFilesSent(n) {
  const p = getDoc(S.custPid || S.custSent); if (!p) return;
  if (n > 1) await saveDoc('cres', `cres:${p.id}:${n}`, { projectId: p.id, n, at: Date.now(), userId: S.user.id });
  else if (!p.data.qabul) await saveDoc('project', p.id, { ...p.data, filesSent: Date.now() });
  scheduleSync(100); render(); toast('✅ Rahmat! Tashkilotga yuborildi deb belgilandi', 5000);
}
async function xfileDownload(pid) {
  const xf = xfileDoc(pid); if (!xf) return;
  toast('Yuklab olinmoqda…');
  const r = await getImage(xf.data.imgId);
  if (!r || !r.data) { toast('⚠️ Fayl topilmadi', 4000); return; }
  downloadBlob(new Blob([b64ToBytes(r.data)], { type: xf.data.mime || r.mime || 'application/octet-stream' }), xf.data.name || 'Xulosa');
}

// ---- loyihachilar ro'yxati va shaxsiy havolalar (admin, Rahbar, Boshqaruvchi) ----
const SITE_URL = 'https://smbe3058335364-boop.github.io/Zamechaniya/';
// loyihachilar sahifasi: …/ekspertiza18/?loyihachi (xodimlar sahifasidan alohida)
S.custMode = (() => { try { const q = new URLSearchParams(location.search); return q.has('loyihachi') || q.has('mijoz'); } catch (e) { return false; } })();
function siteBase() {
  const st = String(settings().siteUrl || '').trim(); if (st) return st.replace(/[?#].*$/, '').replace(/\/*$/, '/');
  if (/^https?:$/.test(location.protocol)) return location.origin + location.pathname.replace(/[^/]*$/, '');
  return SITE_URL;
}
const custPageUrl = () => siteBase() + '?loyihachi';
// sodiqlik darajasi: yuborgan ishlar soniga qarab (keyinchalik chegirma berish uchun)
const TIERS = [[10, 'VIP', '💎'], [5, 'Sodiq', '⭐'], [3, 'Doimiy', '👍'], [0, 'Yangi', '🌱']];
const custTier = n => TIERS.find(t => n >= t[0]);
function custStats() {
  const m = {};
  for (const p of allProjects()) {
    const c = p.data.customerId; if (!c) continue;
    const x = m[c] || (m[c] = { all: 0, work: 0, done: 0, rad: 0, wait: 0, last: 0 });
    x.all++; x.last = Math.max(x.last, p.data.createdAt || 0);
    if (p.data.rad || p.data.cancel) x.rad++;
    else if (!p.data.qabul) x.wait++;
    else if (xfileDoc(p.id) || p.data.uploaded) x.done++;
    else x.work++;
  }
  return m;
}
// bitta loyihachining ishlari: holati, xulosasi va hamma bosqich zamechaniyalari shu yerdan olinadi
const CLF = [['all', 'Hammasi'], ['wait', '📥 Ariza'], ['work', '🔵 Jarayonda'], ['done', '✅ O‘tgan'], ['rad', '⛔ Отказ']];
const clCat = p => p.data.rad || p.data.cancel ? 'rad' : !p.data.qabul ? 'wait' : (xfileDoc(p.id) || p.data.uploaded) ? 'done' : 'work';
function custWorksHtml(uid) {
  const all = allProjects().filter(p => p.data.customerId === uid).sort((a, b) => (b.data.createdAt || 0) - (a.data.createdAt || 0));
  if (!all.length) return '<div class="cl-works"><div class="muted small">Hali ish yuklamagan</div></div>';
  const cnt = {}; all.forEach(p => { const c = clCat(p); cnt[c] = (cnt[c] || 0) + 1; }); const f = cnt[S.clF] ? S.clF : 'all';
  const row = p => {
    const d = p.data; const c = clCat(p); const cur = d.currentRound || 1; const xf = xfileDoc(p.id);
    const why = d.rad ? d.rad.reason : d.cancel ? d.cancel.reason : '';
    const st = d.rad ? `Ariza rad etilgan · ${cuDay(d.rad.at)}` : d.cancel ? `Отказ · ${cuDay(d.cancel.at)}` : c === 'wait' ? 'Qabul kutilmoqda' : c === 'done' ? `O‘tgan — xulosa berilgan · ${cuDay(xf ? xf.data.at : d.uploaded.at)}` : `Jarayonda · ${cur}-zamechaniya`;
    const rounds = d.qabul ? Array.from({ length: cur }, (_, i) => i + 1).map(n => {
      const k = itemsOf(p.id, n).length; const lock = n === cur && !d.ready && !(d.custSent || {})[n] && !canRemark();
      return `<span class="cl-z ${k ? '' : 'no'}"><b>${n}-zamechaniya</b><small>${lock ? 'hali tayyor emas' : k ? k + ' ta' : 'zamechaniya yo‘q'}</small>${k && !lock ? `<button class="btn sm" data-act="cl-pdf" data-id="${esc(p.id)}" data-n="${n}" title="${n}-zamechaniyani PDF yuklab olish">⬇ PDF</button><button class="btn sm" data-act="cl-word" data-id="${esc(p.id)}" data-n="${n}" title="${n}-zamechaniyani Word yuklab olish">⬇ Word</button>` : ''}</span>`; }).join('') : '';
    const xul = [xf ? `<button class="btn sm green" data-act="xf-get" data-id="${esc(p.id)}" title="${esc(xf.data.name || '')}">📄 Xulosa ⬇</button>` : '', (d.xulosaFiles || []).length ? `<button class="btn sm green" data-act="get-xulosa" data-id="${esc(p.id)}">📄 ${xf ? 'Imzolangan xulosa' : 'Xulosa'} ⬇</button>` : ''].join('');
    return `<div class="cl-w ${c}"><div class="cl-w1"><span class="cu-no">${esc(d.number || d.code || '—')}</span><span class="grow"><b>${esc(d.short || d.name || '')}</b><small>${[d.short ? esc(d.name || '') : '', ownerOf(p) ? 'Buyurtmachi: ' + esc(ownerOf(p)) : '', 'yuklangan: ' + esc(cuDay(d.createdAt))].filter(Boolean).join(' · ')}</small></span>
      <span class="cl-stt ${c}">${esc(st)}</span></div>
      ${why ? `<div class="cl-why">Sababi: ${esc(why)}</div>` : ''}
      ${rounds || xul || d.qabul ? `<div class="cl-files">${rounds}${xul}${d.qabul ? `<button class="btn ghost sm" data-act="cl-go" data-id="${esc(p.id)}">Ishni ochish ›</button>` : ''}</div>` : ''}</div>`;
  };
  return `<div class="cl-works">${Object.keys(cnt).length > 1 ? `<div class="cl-f">${CLF.filter(([k]) => k === 'all' || cnt[k]).map(([k, t]) => `<button class="btn sm ${f === k ? 'primary' : ''}" data-act="cl-f" data-id="${k}">${t} ${k === 'all' ? all.length : cnt[k]}</button>`).join('')}</div>` : ''}
    ${all.filter(p => f === 'all' || clCat(p) === f).map(row).join('')}</div>`;
}
async function custDelete(id) {
  const u = userById(id); if (!u || ROLE() !== 'admin') return;
  const n = allProjects().filter(p => p.data.customerId === id && p.data.qabul).length;
  if (!await confirmBox(`«${u.fullName}» bazadan butunlay o‘chirilsinmi? Login va paroli ishlamay qoladi, qabul qilinmagan arizalari o‘chadi.${n ? ` Qabul qilingan ${n} ta ishi, zamechaniya va xulosalari sizda qoladi (Ishlar ro‘yxatida).` : ''} Buni ortga qaytarib bo‘lmaydi.`, '🗑 O‘chirish', true)) return;
  try { await trpc('zam_cust_delete', { p_id: id, p_password: '' }); if (S.clOpen === id) S.clOpen = null; live.send('users'); await syncAll(); await loadUsers(); render(); toast(`«${u.fullName}» o‘chirildi`, 4000); }
  catch (e) { toast('⚠️ ' + e.message, 6000); }
}
function viewCusts() {
  const M = custStats(); const E = canManageCust();
  const L = S.users.filter(u => u.role === 'buyurtmachi').map(u => ({ u, st: M[u.id] || { all: 0, work: 0, done: 0, rad: 0, wait: 0, last: 0 } }));
  const sort = S.custSort || 'all';
  L.sort((a, b) => sort === 'no' ? (a.u.custNo || 1e9) - (b.u.custNo || 1e9) : (b.st.all - a.st.all) || (b.st.done - a.st.done) || ((a.u.custNo || 0) - (b.u.custNo || 0)));
  const q = norm(S.custQ || ''); const list = q ? L.filter(({ u }) => norm(`${u.fullName} ${u.inn || ''} ${u.phone || ''} ${u.custNo || ''}`).includes(q)) : L;
  const T = L.reduce((a, { st }) => ({ all: a.all + st.all, work: a.work + st.work, done: a.done + st.done, rad: a.rad + st.rad }), { all: 0, work: 0, done: 0, rad: 0 });
  return `<main>
    <div class="row wrap" style="justify-content:space-between;gap:10px;align-items:center;margin-bottom:14px"><h1 style="margin:0">🏢 Loyihachilar</h1>${E ? '<button class="btn primary" data-act="cl-add">＋ Loyihachi qo‘shish</button>' : ''}</div>
    <div class="card cl-linkcard"><div class="grow"><b>Loyihachilar uchun kirish havolasi</b><div class="small muted">${esc(custPageUrl())} — shu havolani loyihachiga yuboring. U o‘zi ro‘yxatdan o‘tadi yoki siz bergan login va parol bilan kiradi.</div></div>
      <button class="btn sm primary" data-act="cl-link">📋 Nusxalash</button></div>
    <div class="cl-sum"><span><b>${L.length}</b> loyihachi</span><span><b>${T.all}</b> ish</span><span class="w"><b>${T.work}</b> jarayonda</span><span class="d"><b>${T.done}</b> tayyor</span><span class="r"><b>${T.rad}</b> rad etilgan</span></div>
    <div class="cl-head"><input class="inp" id="custQ" placeholder="🔍 Tashkilot, INN yoki telefon…" value="${esc(S.custQ || '')}">
      <select class="inp" id="custSort"><option value="all" ${sort === 'all' ? 'selected' : ''}>Ko‘p ish yuborganlar oldinda</option><option value="no" ${sort === 'no' ? 'selected' : ''}>Raqam bo‘yicha</option></select></div>
    <div class="cl-list">${list.map(({ u, st }, i) => { const t = custTier(st.all); const op = S.clOpen === u.id; return `<div class="cl-item ${op ? 'open' : ''}"><div class="cl-row ${u.active === false ? 'off' : ''}" data-act="cl-open" data-id="${esc(u.id)}" title="${op ? 'Yopish' : 'Bosing — yuklagan ishlari ro‘yxati'}">
      <span class="cl-arr">${op ? '▾' : '▸'}</span>
      <span class="cl-no" title="Loyihachi raqami">${esc(String(u.custNo || '–').padStart(2, '0'))}</span>
      <span class="cl-name"><b>${esc(u.fullName)}</b><small>${[u.inn ? 'INN ' + esc(u.inn) : '', u.phone ? esc(u.phone) : '', E && u.login ? 'login: <span class="nolat">' + esc(u.login) + '</span>' : '', st.last ? 'oxirgi ish ' + esc(dayOf(st.last)) : '', u.active === false ? '<i>bloklangan</i>' : ''].filter(Boolean).join(' · ')}</small></span>
      <span class="cl-tier t${TIERS.indexOf(t)}" title="Sodiqlik darajasi: ${st.all} ta ish">${t[2]} ${t[1]}</span>
      <span class="cl-st" title="Jami / jarayonda / tayyor / rad etilgan${st.wait ? ' / qabul kutilmoqda' : ''}"><b>${st.all}</b><i class="w">${st.work}</i><i class="d">${st.done}</i><i class="r">${st.rad}</i>${st.wait ? `<i class="n">+${st.wait}</i>` : ''}</span>
      ${E ? `<button class="btn sm icon" data-act="cl-pass" data-id="${esc(u.id)}" title="Yangi parol berish" aria-label="Yangi parol berish">🔑</button>
      <button class="btn sm icon" data-act="cl-edit" data-id="${esc(u.id)}" title="Tahrirlash" aria-label="Tahrirlash">✏️</button>
      <button class="btn sm icon" data-act="cl-toggle" data-id="${esc(u.id)}" title="${u.active === false ? 'Faollashtirish' : 'Bloklash'}" aria-label="${u.active === false ? 'Faollashtirish' : 'Bloklash'}">${u.active === false ? '✅' : '⛔'}</button>` : ''}
      ${ROLE() === 'admin' ? `<button class="btn sm icon" data-act="cl-del" data-id="${esc(u.id)}" title="Bazadan o‘chirish" aria-label="Bazadan o‘chirish">🗑</button>` : ''}
    </div>${op ? custWorksHtml(u.id) : ''}</div>`; }).join('') || '<div class="empty">Hali loyihachi ro‘yxatdan o‘tmagan</div>'}</div>
    <div class="small muted" style="margin-top:8px">Sodiqlik darajasi yuborilgan ishlar soniga qarab: 🌱 Yangi · 👍 Doimiy (3+) · ⭐ Sodiq (5+) · 💎 VIP (10+)</div>
  </main>`;
}
async function custUpd(id, patch, msg) {
  try { await trpc('zam_cust_update', { p_id: id, p_patch: patch }); live.send('users'); await loadUsers(); render(); toast(msg || 'Saqlandi', 3000); }
  catch (e) { toast('⚠️ ' + e.message, 5000); }
}
// o'qilishi oson tasodifiy parol (0/O, 1/l kabi chalkash belgilarsiz)
function genPass(n = 8) { const A = 'abcdefghkmnpqrstuvwxyz23456789'; const r = new Uint32Array(n); crypto.getRandomValues(r); return [...r].map(x => A[x % A.length]).join(''); }
function custAccessText(o) { return `${custOrgName()}\nLoyihachi kabinetiga kirish:\n${custPageUrl()}\nLogin: ${o.login}\nParol: ${o.password}`; }
// parol faqat shu yerda bir marta ko'rinadi — bazada ochiq holda saqlanmaydi
function custAccessCard(o) {
  const ov = modal(`<h2>✅ Kirish ma’lumotlari tayyor</h2>
    <div class="cl-acc"><div><span>Loyihachi</span><b>${esc(o.org)}</b></div><div><span>Havola</span><b class="nolat">${esc(custPageUrl())}</b></div>
      <div><span>Login</span><b class="nolat" id="accLogin">${esc(o.login)}</b></div><div><span>Parol</span><b class="nolat" id="accPass">${esc(o.password)}</b></div></div>
    <div class="small muted">Nusxalab, loyihachiga Telegram yoki SMS orqali yuboring. Parol keyin ko‘rinmaydi — kerak bo‘lsa, 🔑 orqali yangisini berasiz.</div>
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-close>Yopish</button><button class="btn primary" data-copy>📋 Hammasini nusxalash</button></div>`);
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  ov.querySelector('[data-copy]').onclick = () => toast(clip(custAccessText(o)) ? '📋 Nusxalandi — endi loyihachiga yuboring' : 'Nusxa olib bo‘lmadi — qo‘lda ko‘chiring', 4000);
}
function custAdd() {
  if (!canManageCust()) return;
  const ov = modal(`<h2>Yangi loyihachi</h2><form id="clAdd" autocomplete="off">
    <label class="fl">Loyiha tashkiloti nomi *</label><input class="inp" name="org" required maxlength="200">
    <label class="fl">Telefon *</label><input class="inp" name="phone" type="tel" required maxlength="30" placeholder="+998 __ ___ __ __">
    <label class="fl">Mas’ul shaxs (F.I.Sh.)</label><input class="inp" name="person" maxlength="120">
    <label class="fl">INN (STIR)</label><input class="inp" name="inn" inputmode="numeric" maxlength="20">
    <label class="fl">Login *</label><input class="inp" name="login" required maxlength="40" autocomplete="off">
    <label class="fl">Parol * <span class="muted small">(kamida 4 belgi)</span></label><div class="row" style="gap:8px"><input class="inp grow" name="password" required minlength="4" autocomplete="new-password" value="${genPass()}"><button type="button" class="btn" data-gen title="Boshqa parol yaratish">🎲</button></div>
    <div class="err" id="clAddErr"></div>
    <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Bekor qilish</button><button class="btn primary">Qo‘shish</button></div></form>`);
  const F = ov.querySelector('form'); let touched = false;
  F.elements.login.oninput = () => { touched = true; };
  // login taklifi: firma nomidan
  F.elements.org.oninput = () => { if (touched) return; const w = F.elements.org.value.toLowerCase().replace(/[ʻʼ‘’'`"«»]/g, '').replace(/\b(mchj|ooo|xk|aj|ok|yatt|qmj|llc)\b/g, ' ').match(/[a-z0-9]+/g) || [];
    let l = (w[0] || '').slice(0, 14); if (l && S.users.some(u => String(u.login || '').toLowerCase() === l)) l += Math.floor(10 + Math.random() * 90); F.elements.login.value = l; };
  ov.querySelector('[data-gen]').onclick = () => { F.elements.password.value = genPass(); };
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  F.onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(F)); const err = ov.querySelector('#clAddErr'); err.textContent = ''; const btn = F.querySelector('.btn.primary'); btn.disabled = true;
    try {
      const u = await trpc('zam_cust_create', { p_login: f.login.trim(), p_password: f.password, p_org: f.org.trim(), p_phone: f.phone.trim(), p_person: (f.person || '').trim(), p_inn: (f.inn || '').trim() });
      ov.remove(); live.send('users'); await loadUsers(); render();
      custAccessCard({ org: u.fullName, login: u.login, password: f.password });
    } catch (x) { btn.disabled = false; err.textContent = x.status ? x.message : 'Serverga ulanib bo‘lmadi — internetni tekshiring'; }
  };
}
async function custNewPass(id) {
  const u = userById(id); if (!u || !canManageCust()) return;
  if (!await confirmBox(`«${u.fullName}» uchun yangi parol yaratilsinmi? Eski paroli ishlamay qoladi va u kabinetga yangi parol bilan qayta kiradi.`, '🔑 Yangi parol')) return;
  const password = genPass();
  try { const r = await trpc('zam_cust_update', { p_id: id, p_patch: { password } }); custAccessCard({ org: r.fullName, login: r.login, password }); }
  catch (e) { toast('⚠️ ' + e.message, 5000); }
}
function custEdit(id) {
  const u = userById(id); if (!u) return;
  const ov = modal(`<h2>Loyihachi</h2><form id="clEdit" autocomplete="off">
    <label class="fl">Loyiha tashkiloti nomi *</label><input class="inp" name="org" required maxlength="200" value="${esc(u.fullName)}">
    <label class="fl">Mas’ul shaxs (F.I.Sh.)</label><input class="inp" name="person" maxlength="120" value="${esc(u.shortName && u.shortName !== u.fullName ? u.shortName : '')}">
    <label class="fl">Telefon</label><input class="inp" name="phone" type="tel" maxlength="30" value="${esc(u.phone || '')}">
    <label class="fl">INN (STIR)</label><input class="inp" name="inn" maxlength="20" value="${esc(u.inn || '')}">
    <label class="fl">Login *</label><input class="inp" name="login" required maxlength="40" value="${esc(u.login || '')}" autocomplete="off">
    <div class="err" id="clEditErr"></div>
    <div class="actions"><button type="button" class="btn" data-pass>🔑 Yangi parol berish</button><span class="grow"></span><button type="button" class="btn" data-close>Bekor qilish</button><button class="btn primary">Saqlash</button></div></form>`);
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  ov.querySelector('[data-pass]').onclick = () => { ov.remove(); custNewPass(id); };
  ov.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const err = ov.querySelector('#clEditErr'); err.textContent = '';
    try { await trpc('zam_cust_update', { p_id: id, p_patch: { org: f.org, person: f.person, inn: f.inn, phone: f.phone, login: f.login } }); ov.remove(); live.send('users'); await loadUsers(); render(); toast('Saqlandi', 3000); }
    catch (x) { err.textContent = x.status ? x.message : 'Serverga ulanib bo‘lmadi — internetni tekshiring'; }
  };
}
// ---- xodimlar tomoni ----
function arizaBanner() {
  if (!custOn() || !(ROLE() === 'admin' || isMgr())) return '';
  const L = allProjects().filter(p => isAriza(p) && !p.data.rad).sort((a, b) => (a.data.createdAt || 0) - (b.data.createdAt || 0));
  if (!L.length) return '';
  return `<div class="card ariza-card"><h2>📥 Loyihachilardan yangi arizalar (${L.length})</h2>
    ${L.map(p => `<div class="ariza-row"><div class="grow"><b>${esc(p.data.name || '')}</b>
      <div class="small muted">Ariza <b>${esc(p.data.code || '')}</b> · Loyihachi: <b>${esc(designerOf(p))}</b>${ownerOf(p) ? ' · Buyurtmachi: ' + esc(ownerOf(p)) : ''} · ${esc(p.data.phone || '')} · ${esc(cuDate(p.data.createdAt))}</div>
      ${p.data.basisName || p.data.basisNo ? `<div class="small">📄 Asos hujjat: <b>${esc(p.data.basisName || '')}</b>${p.data.basisNo ? ' № ' + esc(p.data.basisNo) : ''}</div>` : ''}
      <div class="small">${p.data.filesSent ? `📎 Loyihachi hujjatlarni Telegram’ga yubordi: ${esc(cuDate(p.data.filesSent))}` : '⏳ Hujjat fayllari hali yuborilmagan'}</div></div>
      <button class="btn sm primary" data-act="ariza-ok" data-id="${esc(p.id)}">✅ Qabul qilish</button>
      <button class="btn sm" data-act="ariza-rad" data-id="${esc(p.id)}">Rad etish</button></div>`).join('')}
    <div class="small muted" style="margin-top:6px">Hujjat fayllari Telegram orqali keladi — ariza kodi bo‘yicha toping.</div></div>`;
}
// yangi ish uchun ekspertlar chastlarga biriktirilganlardan olinadi (yangi loyiha qo'shishdagi kabi)
async function startWork(id, data) {
  const now = Date.now();
  const asg = sections().map(sc => ({ sid: sc.id, c: secDefAt(sc.id, now).filter(x => userById(x)) })).filter(x => x.c.length);
  const experts = [...new Set(asg.flatMap(x => x.c))];
  await saveDoc('project', id, { ...data, experts, currentRound: 1, ready: false, updatedBy: S.user.id, updatedByName: S.user.shortName });
  await saveDoc('round', `${id}:r1`, { projectId: id, n: 1, comment: '', createdAt: now, closed: false });
  for (const x of asg) await saveDoc('secas', `sa:${id}:${x.sid}`, { projectId: id, sectionId: x.sid, cands: x.c, owner: null, none: {}, by: S.user.shortName, at: now });
  if (!experts.length) toast('⚠️ Chastlarga hali ekspert biriktirilmagan — «🧩 Chastlar» sahifasida belgilang', 7000);
  scheduleSync(300);
}
function arizaAccept(pid) {
  const p = getDoc(pid) || S.docs.get(pid); if (!p) return;
  const ov = modal(`<h2>Arizani qabul qilish</h2>
    <div class="small muted" style="margin-bottom:8px">Loyihachi: ${esc(designerOf(p))}${ownerOf(p) ? ' · Buyurtmachi: ' + esc(ownerOf(p)) : ''} · ariza ${esc(p.data.code || '')}</div>
    <form id="arizaForm">
      <label class="fl">Obyekt nomi</label><textarea class="inp" name="name" style="min-height:70px">${esc(p.data.name || '')}</textarea>
      <label class="fl">Hujjat raqami *</label><input class="inp" name="number" required value="${esc(nextWorkNo(p.data.customerId))}">
      <div class="small muted">Shakl: ishning tartib raqami / loyihachining tartib raqami</div>
      <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Bekor qilish</button><button class="btn primary">Qabul qilish</button></div>
    </form>`);
  ov.querySelector('[data-close]').onclick = () => ov.remove();
  ov.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    const number = String(fd.get('number') || '').trim(); if (!number) return;
    const now = S.docs.get(pid) || p;   // oyna ochiq turganda boshqa rahbar qabul qilgan yoki loyihachi o'zgartirgan bo'lishi mumkin
    if (now.data.qabul || now.data.rad) { ov.remove(); render(); return toast(now.data.qabul ? 'Bu ariza allaqachon qabul qilingan' : 'Bu ariza rad etilgan', 5000); }
    if (noTaken(number, pid)) return toast(`⚠️ № ${number} raqami boshqa ishga berilgan. Bo‘sh raqam: ${nextWorkNo(p.data.customerId)}`, 6000);
    await startWork(pid, { ...now.data, designOrg: designerOf(now), name: String(fd.get('name') || '').trim() || p.data.name, number, qabul: { at: Date.now(), by: S.user.id, byName: S.user.shortName } });
    ov.remove(); toast(`✅ Qabul qilindi: № ${number}`); go({ view: 'project', projectId: pid, roundView: null });
  };
}
function arizaReject(pid) {
  const p = S.docs.get(pid); if (!p) return;
  const ov = modal(`<h2>Arizani rad etish</h2><div class="small muted">${esc(p.data.name || '')}</div>
    <label class="fl">Sababi (loyihachi ko‘radi)</label><input class="inp" id="radWhy" placeholder="Masalan: hujjatlar to‘liq emas">
    <div class="actions" style="justify-content:flex-end"><button class="btn" data-a="no">Bekor qilish</button><button class="btn red" data-a="ok">Rad etish</button></div>`);
  ov.onclick = async e => { const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'ok') { const now = S.docs.get(pid) || p; if (now.data.qabul) { ov.remove(); return toast('Bu ariza allaqachon qabul qilingan', 5000); } await saveDoc('project', pid, { ...now.data, rad: { at: Date.now(), by: S.user.id, reason: ov.querySelector('#radWhy').value.trim() } }); scheduleSync(200); render(); } ov.remove(); };
}
function custInfoHtml(p) {
  if (!custOn() || !(p.data.customerId || p.data.exCustomerId)) return '';
  const gone = !p.data.customerId; const u = userById(p.data.customerId); const cur = p.data.currentRound || 1; const mgr = ROLE() === 'admin' || isMgr();
  const res = []; for (let r = 2; r <= cur + 1; r++) { const c = cresDoc(p.id, r); if (c) res.push(`📨 ${r}-bosqich: loyihachi tuzatilgan hujjatlarni yubordi (${cuDate(c.data.at)}) — Telegram’dan oling`); }
  const xf = xfileDoc(p.id);
  return `<div class="card cust-info">
    <div><b>👤 Loyihachi:</b> ${esc(designerOf(p))}${gone ? ' <span class="muted small">(hisobi o‘chirilgan)</span>' : ''}${(p.data.phone || (u && u.phone)) ? ' · ' + esc(p.data.phone || u.phone) : ''}${p.data.code ? ' · ariza ' + esc(p.data.code) : ''}</div>
    ${ownerOf(p) ? `<div class="small">🏢 Buyurtmachi: <b>${esc(ownerOf(p))}</b></div>` : ''}
    ${p.data.basisName || p.data.basisNo ? `<div class="small">📄 Asos hujjat: <b>${esc(p.data.basisName || '')}</b>${p.data.basisNo ? ' № ' + esc(p.data.basisNo) : ''}</div>` : ''}
    ${res.map(x => `<div class="cust-res">${esc(x)}</div>`).join('')}
    ${mgr ? (() => { const L = []; for (let r = 1; r <= cur; r++) { const c = getDoc(`cseen:${p.id}:${r}`); if (c) L.push(`${r}-zamechaniya: ${c.data.dlAt ? '⬇ yuklab oldi ' + cuDate(c.data.dlAt) : '👁 ko‘rdi ' + cuDate(c.data.seenAt)}`); } return L.length ? `<div class="small muted" style="margin-top:6px">${esc(L.join(' · '))}</div>` : ''; })() : ''}
    <div class="row wrap" style="gap:8px;margin-top:8px">
      ${xf ? `<button class="btn sm" data-act="xf-get">📄 Xulosa: ${esc(xf.data.name || '')}</button>` : ''}
      ${mgr && !gone ? `<label class="btn sm primary">📤 ${xf ? 'Xulosani almashtirish' : 'Xulosani yuklash (loyihachi ko‘radi)'}<input type="file" id="xfInput" hidden></label>` : ''}
      ${mgr && xf ? `<button class="btn sm red" data-act="xf-del">O‘chirish</button>` : ''}
    </div></div>`;
}
async function xfileUpload(file) {
  const p = getDoc(S.projectId); if (!p || !file) return;
  if (file.size > 20 * 1024 * 1024) { toast('⚠️ Fayl 20 MB dan katta bo‘lmasin', 5000); return; }
  toast('Yuklanmoqda…');
  const b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = no; r.readAsDataURL(file); });
  const id = nid('xf'); const mime = file.type || 'application/octet-stream';
  try { await trpc('zam_image_put', { p_id: id, p_mime: mime, p_w: 0, p_h: 0, p_data: b64 }, 120000); }
  catch (e) { toast('⚠️ Yuklab bo‘lmadi: ' + e.message, 6000); return; }
  await IDB.put('images', id, { id, mime, w: 0, h: 0, data: b64 });
  await saveDoc('xfile', `xf:${p.id}`, { projectId: p.id, imgId: id, name: file.name, mime, size: file.size, at: Date.now(), by: S.user.id, byName: S.user.shortName });
  scheduleSync(100); render(); toast('✅ Xulosa yuklandi — loyihachi endi ko‘radi');
}
async function workFolder(n) {
  const p = getDoc(S.projectId); if (!p || !DESKTOP || !DESKTOP.workFolder) return;
  const dir = await DESKTOP.workFolder([`${String(p.data.number || '').replace(/\//g, '-')} ${p.data.customer || ''}`.trim() || p.data.short || 'Ish', `${n}-zamechaniya`]);
  if (dir) toast('📁 ' + dir, 5000);
}

// ================= Yangi o'zbek alifbosi (O'RQ-1184): Oʻ→Ö, Gʻ→Ğ, Sh→Ş, Ch→Ç; «ng» o'zgarmaydi =================
// Bazadagi matnlar o'zgartirilmaydi: admin «Yangi alifbo» ni yoqsa, butun ilova va Word/PDF xulosalar yangi alifboda
// ko'rsatiladi va chiqariladi. «Amaldagi alifbo» ga qaytarilsa — hammasi avvalgidek.
const ALF = (() => {
  const AP = "ʻ‘'`’ʼ";
  const isL = c => !!c && /[A-Za-zÀ-ÖØ-öø-ÿĀ-ž]/.test(c);
  const isUp = c => !!c && c !== c.toLowerCase() && c === c.toUpperCase();
  function tr(t) {
    let out = '';
    for (let i = 0; i < t.length; i++) {
      const c = t[i], n = t[i + 1], lc = c.toLowerCase();
      if ((lc === 'o' || lc === 'g') && n && AP.includes(n)) {
        const strong = n === 'ʻ' || n === '‘';
        // «oʻ» har doim harf oldidan keladi; «gʻ» so'z oxirida ham bo'ladi (bogʻ, togʻ). Yopuvchi qo'shtirnoq ('Bino') — tegilmaydi
        if (strong || isL(t[i + 2]) || (lc === 'g' && isL(t[i - 1]))) {
          out += lc === 'o' ? (isUp(c) ? 'Ö' : 'ö') : (isUp(c) ? 'Ğ' : 'ğ'); i++; continue;
        }
      }
      if ((lc === 's' || lc === 'c') && (n === 'h' || n === 'H')) {
        out += lc === 's' ? (isUp(c) ? 'Ş' : 'ş') : (isUp(c) ? 'Ç' : 'ç'); i++; continue;
      }
      out += c;
    }
    return out;
  }
  // Havola, e-pochta va fayl nomlari o'zgartirilmaydi
  const RAW = /:\/\/|www\.|@|\.(pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|zip|rar|7z|dwg|dxf|txt|exe|js|css|html?)\b/i;
  function conv(s) {
    if (typeof s !== 'string' || !s || !/[oOgGsScC]/.test(s)) return s;
    if (!RAW.test(s)) return tr(s);
    return s.split(/(\s+)/).map(tok => RAW.test(tok) ? tok : tr(tok)).join('');
  }
  const mode = () => (settings().alifbo === 'yangi' ? 'yangi' : 'amaldagi');
  const on = () => mode() === 'yangi';
  // Word/PDF uchun: ichma-ich obyektdagi matnlar (rasm, imzo, id va havolalar bundan mustasno)
  const SKIPK = /^(id|.*Id|ids|signature.*|data|images?|src|url|link|email|login|phone|mime|type|logo|w|h|createdBy|updatedBy|userId|role)$/;
  function deep(v, k) {
    if (typeof v === 'string') return k && SKIPK.test(k) ? v : conv(v);
    if (Array.isArray(v)) return v.map(x => deep(x, k && /^(experts|items|lines|rows)$/.test(k) ? '' : k));
    if (v && Object.getPrototypeOf(v) === Object.prototype) { const o = {}; for (const [kk, vv] of Object.entries(v)) o[kk] = SKIPK.test(kk) && typeof vv !== 'object' ? vv : deep(vv, kk); return o; }
    return v;
  }
  const html = h => typeof h === 'string' ? h.replace(/>([^<]+)</g, (m, t) => '>' + conv(t) + '<') : h;
  // ---- ekrandagi yozuvlar ----
  const SKIPTAG = /^(SCRIPT|STYLE|INPUT|SELECT|CODE|PRE|NOSCRIPT)$/;
  const ATTRS = ['title', 'placeholder', 'aria-label'];
  const bad = el => !el || SKIPTAG.test(el.tagName) || el.isContentEditable || (el.classList && el.classList.contains('nolat'));
  function text(n) { const v = n.nodeValue, c = conv(v); if (c !== v) n.nodeValue = c; }
  function el(e) { for (const a of ATTRS) { const v = e.getAttribute && e.getAttribute(a); if (v) { const c = conv(v); if (c !== v) e.setAttribute(a, c); } } }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { if (!bad(root.parentElement) && !(root.parentElement && root.parentElement.closest('.nolat'))) text(root); return; }
    if (root.nodeType !== 1 || bad(root) || root.closest('.nolat')) return;
    el(root);
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeType === 1 && bad(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    for (let n = tw.nextNode(); n; n = tw.nextNode()) n.nodeType === 3 ? text(n) : el(n);
  }
  let mo = null, cur = null;
  function apply() {
    const m = mode(); if (m === cur) return; const was = cur; cur = m;
    document.documentElement.dataset.alifbo = m;
    if (m === 'yangi') {
      walk(document.body); document.title = conv(document.title);
      mo = mo || new MutationObserver(recs => {
        for (const r of recs) {
          if (r.type === 'characterData') { if (!bad(r.target.parentElement)) text(r.target); }
          else if (r.type === 'attributes') { if (!bad(r.target)) el(r.target); }
          else for (const n of r.addedNodes) walk(n);
        }
      });
      mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    } else {
      if (mo) mo.disconnect();
      if (was === 'yangi') { try { render(); if (typeof SM !== 'undefined' && SM) refreshSectionModal(true); } catch (e) {} }
    }
  }
  return { conv, deep, html, on, mode, apply };
})();
// sozlama boshqa kompyuterdan o'zgarsa ham darhol qo'llanadi
setInterval(() => { try { ALF.apply(); } catch (e) {} }, 1000);
async function toggleAlifbo() {
  if (!S.user || S.user.role !== 'admin') return;
  const toNew = !ALF.on();
  const ok = await confirmBox(toNew
    ? 'Yangi alifboga o‘tkazilsinmi? (Ö ö, Ğ ğ, Ş ş, Ç ç) — barcha xodimlarda ilova yozuvlari va Word xulosalar yangi alifboda bo‘ladi. Bazadagi matnlar o‘zgarmaydi, istalgan vaqtda qaytarish mumkin.'
    : 'Amaldagi alifboga (oʻ, gʻ, sh, ch) qaytarilsinmi? Barcha xodimlarda avvalgi yozuv tiklanadi.', toNew ? 'Ha, yangi alifbo' : 'Ha, amaldagi alifbo');
  if (!ok) return;
  await saveDoc('settings', 'settings', { ...settings(), alifbo: toNew ? 'yangi' : 'amaldagi' });
  ALF.apply(); render();
  toast(toNew ? 'Yangi alifbo yoqildi' : 'Amaldagi alifbo tiklandi', 3500);
}
})();
