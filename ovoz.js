/* Ovozli yozish: mikrofon → gaplarga ajratish → FLAC → Google nutq xizmati (o'zbek + rus) → matn.
   "Ovozli Yozuv" dasturidagi usul bilan bir xil. Faqat Windows dasturi ichida ishlaydi (so'rov asosiy jarayon orqali yuboriladi). */
(function (root) {
  'use strict';
  const RATE = 16000;

  // ---------- FLAC (siqilmagan "verbatim" kadrlar bilan, oddiy va ishonchli) ----------
  function crc8(bytes, n) { let c = 0; for (let i = 0; i < n; i++) { c ^= bytes[i]; for (let k = 0; k < 8; k++) c = (c & 0x80) ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; } return c; }
  function crc16(bytes, n) { let c = 0; for (let i = 0; i < n; i++) { c ^= bytes[i] << 8; for (let k = 0; k < 8; k++) c = (c & 0x8000) ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff; } return c; }
  function utf8Num(v) {
    if (v < 0x80) return [v];
    if (v < 0x800) return [0xc0 | (v >> 6), 0x80 | (v & 0x3f)];
    if (v < 0x10000) return [0xe0 | (v >> 12), 0x80 | ((v >> 6) & 0x3f), 0x80 | (v & 0x3f)];
    return [0xf0 | (v >> 18), 0x80 | ((v >> 12) & 0x3f), 0x80 | ((v >> 6) & 0x3f), 0x80 | (v & 0x3f)];
  }
  function encodeFlac(pcm /* Int16Array */) {
    const BS = 4096, total = pcm.length;
    const out = [];
    // "fLaC" + STREAMINFO
    const si = new Uint8Array(4 + 4 + 34);
    si.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34]);
    const v = new DataView(si.buffer, 8);
    v.setUint16(0, BS); v.setUint16(2, BS);
    // 6 bayt: min/max kadr hajmi = 0 (noma'lum)
    // namuna chastotasi (20 bit) | kanallar-1 (3 bit) | bit-1 (5 bit) | jami namunalar (36 bit)
    const b = 10; // si ichidagi offset (8+10=18)
    const rate = RATE, ch = 0, bps = 15;
    si[8 + b] = (rate >> 12) & 0xff;
    si[8 + b + 1] = (rate >> 4) & 0xff;
    si[8 + b + 2] = ((rate & 0x0f) << 4) | (ch << 1) | (bps >> 4);
    si[8 + b + 3] = ((bps & 0x0f) << 4) | (Math.floor(total / 2 ** 32) & 0x0f);
    si[8 + b + 4] = (total >>> 24) & 0xff; si[8 + b + 5] = (total >>> 16) & 0xff; si[8 + b + 6] = (total >>> 8) & 0xff; si[8 + b + 7] = total & 0xff;
    out.push(si);
    let frameNo = 0;
    for (let off = 0; off < total; off += BS, frameNo++) {
      const n = Math.min(BS, total - off);
      const fr = new Uint8Array(16 + 1 + n * 2 + 2);
      let p = 0;
      fr[p++] = 0xff; fr[p++] = 0xf8;           // sinxron + qat'iy blok
      fr[p++] = (0x7 << 4) | 0x5;                // blok hajmi: oxirida 16 bit; chastota: 16 kHz
      fr[p++] = (0x0 << 4) | (0x4 << 1);         // mono, 16 bit
      for (const x of utf8Num(frameNo)) fr[p++] = x;
      fr[p++] = ((n - 1) >> 8) & 0xff; fr[p++] = (n - 1) & 0xff;
      fr[p] = crc8(fr, p); p++;
      fr[p++] = 0x02;                            // subkadr: VERBATIM
      for (let i = 0; i < n; i++) { const s = pcm[off + i]; fr[p++] = (s >> 8) & 0xff; fr[p++] = s & 0xff; }
      const c = crc16(fr, p); fr[p++] = c >> 8; fr[p++] = c & 0xff;
      out.push(fr.subarray(0, p));
    }
    const len = out.reduce((a, x) => a + x.length, 0); const all = new Uint8Array(len); let o = 0;
    for (const x of out) { all.set(x, o); o += x.length; }
    return all;
  }

  // ---------- Google javobini o'qish ----------
  function parseGoogle(text) {
    let best = null;
    for (const line of String(text || '').split('\n')) {
      if (!line.trim()) continue;
      let j; try { j = JSON.parse(line); } catch (e) { continue; }
      for (const r of j.result || []) {
        const alts = r.alternative || [];
        if (alts.length) { const a = alts[0]; const conf = typeof a.confidence === 'number' ? a.confidence : 0.55; if (!best || conf > best.conf) best = { text: a.transcript, conf }; }
      }
    }
    return best;
  }

  // ---------- tilni tanlash ("Ovozli Yozuv"dagi qoida, o'zbekchaga ustunlik bilan) ----------
  const CYR = /[\u0400-\u04FF]/;
  function choose(uz, ru) {
    const tu = uz && uz.text, tr = ru && ru.text;
    if (!tu) return tr ? ru : null;
    if (!tr) return uz;
    if (CYR.test(tu) && !CYR.test(tr)) return ru;           // o'zbekcha natija kirillda chiqsa — bu ruscha gap
    if (ru.conf - uz.conf > 0.15) return ru;                  // ruscha aniq ishonchliroq bo'lsagina
    return uz;
  }
  // Faqat o'zbek (lotin) va rus harflari qolsin: boshqa tillarning harflarini o'zbekchaga almashtirish
  const MAP = { 'ş': 'sh', 'Ş': 'Sh', 'ç': 'ch', 'Ç': 'Ch', 'ğ': "g'", 'Ğ': "G'", 'ı': 'i', 'İ': 'I', 'ö': "o'", 'Ö': "O'", 'ü': 'u', 'Ü': 'U', 'â': 'a', 'î': 'i', 'û': 'u', 'é': 'e', 'è': 'e', 'ä': 'a', 'ñ': 'n', 'õ': "o'", 'ō': "o'", 'ḡ': "g'", 'ǵ': "g'", 'ó': "o'", 'ò': 'o', 'à': 'a', 'á': 'a', 'í': 'i', 'ú': 'u', 'ý': 'y' };
  function cleanText(t) {
    let s = String(t || '').replace(/[şŞçÇğĞıİöÖüÜâîûéèäñõōḡǵóòàáíúý]/g, c => MAP[c] || c);
    s = s.replace(/[‘’ʼʻ`´\u02BB\u02BC\u2018\u2019]/g, "'");
    // lotin, kirill, raqam, tinish belgilari va bo'shliqdan boshqa hamma narsani olib tashlash
    s = s.replace(/[^A-Za-z\u0400-\u04FF0-9 \n.,!?:;'"()\-–—%№/+=]/g, '');
    return s.replace(/[ \t]+/g, ' ').trim();
  }

  // ---------- ovozli buyruqlar ----------
  // Harf chegarasi (kirill uchun ham): oldin/keyin harf bo'lmasin
  const W = w => new RegExp('\\s*(?<![\\p{L}\'‘’ʼ])(?:' + w + ')(?![\\p{L}])', 'giu');
  const CMDS = [
    [W("ikki nuqta|двоеточие"), ':'],
    [W("so['‘’ʼ`]?roq belgisi|вопросительный знак"), '?'],
    [W("undov belgisi|восклицательный знак"), '!'],
    [W("yangi qator|новая строка|с новой строки"), '\n'],
    [W("nuqta|точка"), '.'],
    [W("vergul|запятая"), ','],
  ];
  function applyCommands(t) {
    let s = ' ' + t + ' ';
    for (const [re, rep] of CMDS) s = s.replace(re, rep);
    s = s.replace(/[ \t]+/g, ' ').replace(/ ([.,!?:])/g, '$1').replace(/\n /g, '\n').replace(/ \n/g, '\n').trim();
    return s;
  }

  // ---------- mikrofon va gaplarga ajratish ----------
  class Ovoz {
    constructor(opts) { this.o = opts; this.on = false; }
    async start() {
      if (this.on) return;
      // Eski "Ovozli Yozuv" kabi toza ovoz: shovqin tozalagich va avtomatik kuchaytirgichsiz
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.inRate = this.ctx.sampleRate; this.carry = new Float32Array(0); this.pos = 0;
      this.src = this.ctx.createMediaStreamSource(this.stream);
      this.proc = this.ctx.createScriptProcessor(2048, 1, 1);
      this.noise = 0.004; this.speech = false; this.silenceMs = 0; this.cur = []; this.pre = []; this.curLen = 0;
      this.proc.onaudioprocess = e => this.feed(this.resample(e.inputBuffer.getChannelData(0)));
      this.src.connect(this.proc); this.proc.connect(this.ctx.destination);
      this.on = true; this.pending = 0;
    }
    // Mikrofon chastotasidan (odatda 48 kHz) 16 kHz ga: o'rtacha qiymat bilan (aliasingsiz) kamaytirish
    resample(input) {
      if (this.inRate === RATE) return new Float32Array(input);
      const ratio = this.inRate / RATE;
      const buf = new Float32Array(this.carry.length + input.length); buf.set(this.carry); buf.set(input, this.carry.length);
      const outLen = Math.floor((buf.length - this.pos) / ratio);
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const a = this.pos + i * ratio, b = a + ratio; let sum = 0, cnt = 0;
        for (let k = Math.floor(a); k < Math.min(buf.length, Math.ceil(b)); k++) { sum += buf[k]; cnt++; }
        out[i] = cnt ? sum / cnt : 0;
      }
      const used = this.pos + outLen * ratio; const keep = Math.floor(used);
      this.carry = buf.slice(keep); this.pos = used - keep;
      return out;
    }
    feed(f32) {
      if (!f32.length) return;
      const frameMs = f32.length / RATE * 1000;
      let sum = 0; for (let i = 0; i < f32.length; i++) sum += f32[i] * f32[i];
      const rms = Math.sqrt(sum / f32.length);
      if (this.o.onLevel) this.o.onLevel(Math.min(1, rms * 12));
      const thr = Math.max(0.012, this.noise * 3.2);
      const chunk = new Float32Array(f32);
      if (!this.speech) {
        this.noise = this.noise * 0.95 + rms * 0.05;
        this.pre.push(chunk); if (this.pre.length > 5) this.pre.shift();   // ~320 ms oldingi ovoz
        if (rms > thr) { this.o.onSpeech && this.o.onSpeech(); this.speech = true; this.cur = this.pre.slice(); this.curLen = this.cur.length; this.pre = []; this.silenceMs = 0; }
      } else {
        this.cur.push(chunk); this.curLen++;
        if (rms < thr * 0.8) this.silenceMs += frameMs; else this.silenceMs = 0;
        const durMs = this.curLen * frameMs;
        if (this.silenceMs > 750 || durMs > 14000) this.flush();
      }
    }
    flush() {
      const chunks = this.cur; this.cur = []; this.curLen = 0; this.speech = false; this.silenceMs = 0;
      const n = chunks.reduce((a, c) => a + c.length, 0);
      if (n < RATE * 0.35) return;               // juda qisqa — shovqin
      const pcm = new Int16Array(n); let o = 0;
      for (const c of chunks) for (let i = 0; i < c.length; i++) { const v = Math.max(-1, Math.min(1, c[i])); pcm[o++] = v < 0 ? v * 0x8000 : v * 0x7fff; }
      this.recognize(pcm);
    }
    async recognize(pcm) {
      const flac = encodeFlac(pcm);
      this.pending++; this.o.onBusy && this.o.onBusy(this.pending);
      try {
        const langs = this.o.langs || ['uz-UZ', 'ru-RU'];
        let fails = 0;
        const res = await Promise.all(langs.map(l => this.o.send(flac, l).then(parseGoogle).catch(() => { fails++; return null; })));
        if (fails === langs.length) throw new Error('tarmoq');
        let best;
        if (langs.length === 1) best = res[0];
        else best = choose(res[0], res[1]);
        if (best && best.text) { const t = cleanText(applyCommands(best.text)); if (t) this.o.onText(t); }
      } catch (e) { this.o.onError && this.o.onError(e); }
      finally { this.pending--; this.o.onBusy && this.o.onBusy(this.pending); }
    }
    stop() {
      if (!this.on) return;
      this.on = false;
      if (this.speech) this.flush();
      try { this.proc.disconnect(); this.src.disconnect(); } catch (e) {}
      try { this.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
      try { this.ctx.close(); } catch (e) {}
      if (this.o.onLevel) this.o.onLevel(0);
    }
  }
  root.ZamOvoz = { Ovoz, encodeFlac, parseGoogle, applyCommands, choose, cleanText };
})(typeof self !== 'undefined' ? self : this);
