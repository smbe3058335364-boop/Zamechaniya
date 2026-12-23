// Zamechaniya PDF fayli (buyurtmachi uchun). Ko'rinishi Word (docxgen.js) bilan bir xil.
(function (root) {
  'use strict';
  const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
  function uzDate(ts) {
    const d = new Date(ts || Date.now());
    return `«${String(d.getDate()).padStart(2, '0')}» ${MONTHS[d.getMonth()]} ${d.getFullYear()} y.`;
  }
  // pdfmake faqat PNG/JPEG ni qabul qiladi — boshqa turdagi rasmni JPEG ga aylantiramiz
  function toPdfImage(dataUrl) {
    return new Promise(resolve => {
      if (!dataUrl) return resolve(null);
      if (/^data:image\/(png|jpe?g);base64,/i.test(dataUrl)) return resolve(dataUrl);
      const im = new Image();
      im.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = im.naturalWidth || 600; c.height = im.naturalHeight || 400;
          const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0);
          resolve(c.toDataURL('image/jpeg', 0.9));
        } catch (e) { resolve(null); }
      };
      im.onerror = () => resolve(null);
      im.src = dataUrl;
    });
  }
  const fit = (w, h, maxW, maxH) => { w = w || 600; h = h || 400; const k = Math.min(1, maxW / w, maxH / h); return [Math.round(w * k), Math.round(h * k)]; };

  async function build(data) {
    const S = data.settings || {}; const P = data.project || {}; const R = data.round || { n: 1 };
    const W = 595.28 - 70.9 - 42.5; // A4 eni − chap va o'ng chekka
    const content = [];
    content.push({ text: S.company || '«SMART BUILDING ENGINEERS» MCHJ', bold: true, fontSize: 13, alignment: 'center', margin: [0, 0, 0, 4] });
    content.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: W, y2: 0, lineWidth: 1.2 }], margin: [0, 0, 0, 6] });
    if (S.address) content.push({ text: S.address, fontSize: 11 });
    if (S.license) content.push({ text: S.license, fontSize: 11, alignment: 'right', margin: [0, 0, 0, 18] });
    else content.push({ text: '', margin: [0, 0, 0, 12] });
    content.push({ text: uzDate(P.date || Date.now()), decoration: 'underline', margin: [0, 0, 0, 12] });
    content.push({ text: 'Lokal ekspertiza xulosa № ' + (P.number || ''), bold: true, alignment: 'center' });
    content.push({ text: `${R.n}-zamechaniya`, bold: true, italics: true, fontSize: 11, alignment: 'center' });
    content.push({ text: 'Obekt nomi: «' + (P.name || '') + '»', bold: true, alignment: 'center', margin: [0, 0, 0, 10] });

    const info = [
      ['Loyiha tashkiloti', P.designOrg], ['Subloyiha tashkiloti', P.subOrg || '----------'], ['Buyurtmachi', P.customer],
      ['Ekspert tomonidan ko’rib chiqilgan bo’limlar', P.reviewed || 'Barcha hujjatlari'], ['Ekspert hulosa holati', P.status || 'Lokal xulosa'],
      ['Bosh ekspert', P.chiefExpert], ['Mutahasis', P.specialist], ['Bog’lanish uchun tel.', P.phone],
    ];
    content.push({ table: { widths: ['50%', '50%'], body: info.map(([k, v]) => [{ text: k, bold: true }, { text: v || '', alignment: 'center' }]) }, margin: [0, 0, 0, 8] });

    const groups = [];
    (data.items || []).forEach(it => {
      const key = it.section || it.title || '';
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, title: it.title || '', items: [] }; groups.push(g); }
      g.items.push(it);
    });
    const body = [[{ text: '№', alignment: 'center' }, { text: 'Hujjatlar', alignment: 'center' }, { text: 'Javoblar', alignment: 'center' }]];
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi]; const stack = [];
      if (g.title) stack.push({ text: g.title, bold: true, margin: [0, 0, 0, 2] });
      for (let ii = 0; ii < g.items.length; ii++) {
        const it = g.items[ii];
        String(it.text || '').split(/\r?\n/).forEach((line, li) => stack.push({ text: line || ' ', alignment: 'justify', margin: [0, li === 0 && ii > 0 ? 4 : 0, 0, 0] }));
        for (const im of it.images || []) {
          const src = await toPdfImage(im && im.src); if (!src) continue;
          const [w, h] = fit(im.w, im.h, 292, 240);
          stack.push({ image: src, width: w, height: h, alignment: 'center', margin: [0, 4, 0, 4] });
        }
      }
      body.push([{ text: String(gi + 1), alignment: 'center' }, { stack }, { text: '' }]);
    }
    content.push({ table: { headerRows: 1, widths: [28, '*', 130], body } });

    if (R.comment && String(R.comment).trim()) {
      String(R.comment).trim().split(/\r?\n/).forEach((line, i) => content.push({ text: line || ' ', italics: true, fontSize: 9.5, color: '#444444', alignment: 'justify', margin: [0, i === 0 ? 8 : 0, 0, 0] }));
    }

    content.push({ text: '', margin: [0, 0, 0, 6] });
    for (const ex of data.experts || []) {
      let mid;
      if (ex.signed && ex.signature) {
        const src = await toPdfImage(ex.signature.src);
        if (src) { const [w, h] = fit(ex.signature.w, ex.signature.h, 82, 34); mid = { image: src, width: w, height: h }; }
      }
      if (!mid) mid = ex.signed ? { text: 'imzolandi', italics: true, fontSize: 10, color: '#1a7f37' } : { text: '____________' };
      content.push({ columns: [{ text: 'Ekspert:', bold: true, width: 180 }, Object.assign({ width: 140 }, mid), { text: ex.shortName || ex.name || '', width: '*' }], margin: [0, 0, 0, 8] });
    }

    return {
      pageSize: 'A4', pageMargins: [70.9, 42.5, 42.5, 42.5],
      info: { title: `${R.n}-Zamechaniya ${P.customer || ''}`, creator: 'Zamechaniya dasturi' },
      defaultStyle: { font: 'Times', fontSize: 12, lineHeight: 1.05 },
      content,
    };
  }
  function fileName(project, n) {
    const c = String((project && (project.customer || project.name)) || 'loyiha').replace(/[\\/:*?"<>|«»“”]/g, '').trim().slice(0, 80);
    return `${n}-Zamechaniya ${c}.pdf`;
  }
  root.PdfGen = { build, fileName };
})(typeof self !== 'undefined' ? self : this);
