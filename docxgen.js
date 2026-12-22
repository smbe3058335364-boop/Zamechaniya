// Zamechaniya Word (.docx) faylini yasash. Brauzerda ham (window.DocxGen), serverda ham (require) ishlaydi.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DocxGen = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
  const BOLD_WORDS = ['Genplan', 'Genplanda', 'Genplanga', 'Genplanni', 'AP', 'АР', 'AC', 'АС', 'AС', 'КЖ', 'KJ', 'КМ', 'ЭО', 'ЭС', 'ВК', 'ВK', 'NVK', 'ОВ', 'OВ',
    'ФЭС', 'ОПС', 'ПС', 'ПОС', 'NBSH', 'Smeta', 'Smetasi', 'ZIP', 'APZ', 'Elektr', 'Suv', 'Eslatma:', 'ESLATMA:', 'Geologiya', 'Teplotexnik'];

  function uzDate(ts) {
    const d = new Date(ts || Date.now());
    const dd = String(d.getDate()).padStart(2, '0');
    return `«${dd}» ${MONTHS[d.getMonth()]} ${d.getFullYear()} y.`;
  }

  function splitBold(text) {
    const t = String(text || '');
    const m = t.match(/^\s*((?:\d+-blok(?:ni)?\s+)?[^\s,.;:()]+:?)/);
    if (m) {
      const word = m[1].trim().replace(/^\d+-blok(?:ni)?\s+/, '');
      if (BOLD_WORDS.includes(word) || BOLD_WORDS.includes(word.replace(/:$/, ''))) {
        return [m[0], t.slice(m[0].length)];
      }
    }
    return ['', t];
  }

  function fit(w, h, maxW, maxH) {
    w = w || 600; h = h || 400;
    const k = Math.min(1, maxW / w, maxH / h);
    return { width: Math.round(w * k), height: Math.round(h * k) };
  }

  async function build(docx, data) {
    const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle,
      ImageRun, TabStopType, VerticalAlign } = docx;
    const FONT = 'Times New Roman';
    const S = data.settings || {};
    const P = data.project || {};
    const R = data.round || { n: 1 };
    const run = (text, o = {}) => new TextRun({ text: String(text ?? ''), font: FONT, size: o.size || 24, bold: !!o.bold, italics: !!o.italics, underline: o.underline ? {} : undefined, color: o.color });
    const para = (children, o = {}) => new Paragraph({ children: Array.isArray(children) ? children : [children], alignment: o.align, spacing: { before: o.before || 0, after: o.after ?? 60, line: o.line }, indent: o.indent, border: o.border, tabStops: o.tabStops, keepNext: o.keepNext });
    const thin = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
    const borders = { top: thin, bottom: thin, left: thin, right: thin };
    const cell = (children, o = {}) => new TableCell({ children: Array.isArray(children) ? children : [children], width: o.width ? { size: o.width, type: WidthType.DXA } : undefined, borders, verticalAlign: o.vAlign || VerticalAlign.TOP, margins: { top: 40, bottom: 40, left: 80, right: 80 } });

    const body = [];
    // Sarlavha (tashkilot)
    body.push(para(run(S.company || '«SMART BUILDING ENGINEERS» MCHJ', { bold: true, size: 26 }), { align: AlignmentType.CENTER, after: 120, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: '000000', space: 4 } } }));
    if (S.address) body.push(para(run(S.address, { size: 22 }), { after: 0 }));
    if (S.license) body.push(para(run(S.license, { size: 22 }), { align: AlignmentType.RIGHT, after: 360 }));

    body.push(para(run(uzDate(P.date || Date.now()), { underline: true }), { after: 240 }));
    body.push(para([run('Lokal ekspertiza xulosa № ' + (P.number || ''), { bold: true })], { align: AlignmentType.CENTER, after: 0 }));
    body.push(para([run(`${R.n}-zamechaniya`, { bold: true, size: 22, italics: true })], { align: AlignmentType.CENTER, after: 0 }));
    body.push(para([run('Obekt nomi: «' + (P.name || '') + '»', { bold: true })], { align: AlignmentType.CENTER, after: 200 }));

    // Ma'lumotlar jadvali
    const info = [
      ['Loyiha tashkiloti', P.designOrg], ['Subloyiha tashkiloti', P.subOrg || '----------'], ['Buyurtmachi', P.customer],
      ['Ekspert tomonidan ko’rib chiqilgan bo’limlar', P.reviewed || 'Barcha hujjatlari'], ['Ekspert hulosa holati', P.status || 'Lokal xulosa'],
      ['Bosh ekspert', P.chiefExpert], ['Mutahasis', P.specialist], ['Bog’lanish uchun tel.', P.phone],
    ];
    body.push(new Table({
      width: { size: 9600, type: WidthType.DXA }, columnWidths: [4800, 4800],
      rows: info.map(([k, v]) => new TableRow({ children: [cell(para(run(k, { bold: true }), { after: 0 }), { width: 4800 }), cell(para(run(v || ''), { align: AlignmentType.CENTER, after: 0 }), { width: 4800 })] })),
    }));
    body.push(para(run(''), { after: 120 }));

    // Zamechaniyalar jadvali
    const W = [600, 6200, 2800];
    const rows = [new TableRow({ tableHeader: true, children: [cell(para(run('№'), { align: AlignmentType.CENTER, after: 0 }), { width: W[0] }), cell(para(run('Hujjatlar'), { align: AlignmentType.CENTER, after: 0 }), { width: W[1] }), cell(para(run('Javoblar'), { align: AlignmentType.CENTER, after: 0 }), { width: W[2] })] })];
    // Bir bo'limning barcha zamechaniyalari bitta katakda, boshida bo'lim nomi qalin harfda
    const groups = [];
    (data.items || []).forEach(it => {
      const key = it.section || it.title || '';
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, title: it.title || '', items: [] }; groups.push(g); }
      g.items.push(it);
    });
    groups.forEach((g, gi) => {
      const children = [];
      if (g.title) children.push(para(run(g.title, { bold: true }), { after: 40 }));
      g.items.forEach((it, ii) => {
        String(it.text || '').split(/\r?\n/).forEach((line, li) => {
          children.push(para(run(line), { align: AlignmentType.JUSTIFIED, after: 0, before: li === 0 && ii > 0 ? 80 : 0 }));
        });
        (it.images || []).forEach(im => {
          if (!im || !im.data) return;
          const sz = fit(im.w, im.h, 390, 320);
          children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80, after: 80 }, children: [new ImageRun({ type: im.type || 'jpg', data: im.data, transformation: sz })] }));
        });
      });
      rows.push(new TableRow({ children: [cell(para(run(String(gi + 1)), { align: AlignmentType.CENTER, after: 0 }), { width: W[0] }), cell(children, { width: W[1] }), cell(para(run(''), { after: 0 }), { width: W[2] })] }));
    });
    body.push(new Table({ width: { size: 9600, type: WidthType.DXA }, columnWidths: W, rows }));

    // Izoh — nozik, kursiv, kichik shrift
    if (R.comment && String(R.comment).trim()) {
      String(R.comment).trim().split(/\r?\n/).forEach((line, i) => {
        body.push(para(run(line, { italics: true, size: 19, color: '444444' }), { before: i === 0 ? 160 : 0, after: 0, align: AlignmentType.JUSTIFIED }));
      });
    }

    // Ekspertlar va imzolar
    body.push(para(run(''), { after: 120 }));
    (data.experts || []).forEach(ex => {
      const children = [run('Ekspert:', { bold: true }), new TextRun({ text: '\t', font: FONT })];
      if (ex.signed && ex.signature && ex.signature.data) {
        const sz = fit(ex.signature.w, ex.signature.h, 110, 45);
        children.push(new ImageRun({ type: ex.signature.type || 'png', data: ex.signature.data, transformation: sz }));
        children.push(new TextRun({ text: '\t', font: FONT }));
      } else if (ex.signed) {
        children.push(run('✓ imzolandi', { italics: true, size: 20, color: '1a7f37' }));
        children.push(new TextRun({ text: '\t', font: FONT }));
      } else {
        children.push(run('____________'));
        children.push(new TextRun({ text: '\t', font: FONT }));
      }
      children.push(run(ex.shortName || ex.name || ''));
      body.push(para(children, { after: 120, tabStops: [{ type: TabStopType.LEFT, position: 3600 }, { type: TabStopType.LEFT, position: 6400 }] }));
    });

    const doc = new Document({
      creator: 'Zamechaniya dasturi', title: `${R.n}-Zamechaniya ${P.customer || ''}`,
      styles: { default: { document: { run: { font: FONT, size: 24 } } } },
      sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 850, bottom: 850, left: 1418, right: 850 } } }, children: body }],
    });
    if (typeof Buffer !== 'undefined' && Packer.toBuffer && typeof window === 'undefined') return Packer.toBuffer(doc);
    return Packer.toBlob(doc);
  }

  function fileName(project, n) {
    const c = String((project && (project.customer || project.name)) || 'loyiha').replace(/[\\/:*?"<>|«»“”]/g, '').trim().slice(0, 80);
    return `${n}-Zamechaniya ${c}.docx`;
  }

  return { build, fileName, uzDate };
});
