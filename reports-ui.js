// reports-ui.js — Dashboard, รายงาน, กลับรายการ, ส่งออก
(function () {
  'use strict';
  const { h, page, run, toast, dialog, table, pager, field, empty, button, money, qty, format } = App;
  const act = (task) => run(task).catch(() => {});
  const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/';
  const valueOf = (el) => el.querySelector('input, select').value;
  const dateFields = (onchange) => [field('ตั้งแต่', { type: 'date', onchange }), field('ถึง', { type: 'date', onchange })];
  const wasteField = (wastes, onchange) => field('ประเภทขยะ', { onchange }, [['', 'ทั้งหมด'], ...wastes.map((w) => [w.id, w.name])]);
  let charts = [];

  /* ---------- Dashboard ---------- */
  page('dashboard', { title: 'ภาพรวม', roles: ['admin', 'staff'], order: 1.5, async render(box, alive) {
    const catalog = await Api.call('catalog.list');
    await App.loadScript(CDN + 'Chart.js/4.4.1/chart.umd.min.js');
    const body = h('div', {});
    let latest = 0;
    const reload = () => act(load);
    const [from, to] = dateFields(reload);
    const waste = wasteField(catalog.wastes, reload);

    async function load() {
      const mine = ++latest;
      const d = await Api.call('dashboard.get', { from: valueOf(from), to: valueOf(to), wasteId: valueOf(waste) });
      if (!alive() || mine !== latest) return;
      charts.forEach((c) => c.destroy());
      charts = [];
      const stat = (label, value) => h('div', { class: 'stat' }, h('small', {}, label), h('strong', {}, value));
      const stockQty = d.stock.reduce((s, x) => s + x.qty, 0);
      body.replaceChildren(h('div', { class: 'stats' },
        stat('สมาชิกทั้งหมด / มีธุรกรรม', `${d.members} / ${d.activeMembers}`),
        stat('ปริมาณรับฝาก', qty(d.depositQty)), stat('คลังคงเหลือ', qty(stockQty)),
        stat('มูลค่าฝาก (บาท)', money(d.depositSatang)), stat('ยอดขาย (บาท)', money(d.salesSatang)),
        stat('เงินคงเหลือสมาชิก', money(d.balanceSatang)), stat('คะแนนรวม', format.int(d.points))));
      const grid = h('div', { class: 'grid' });
      body.append(grid);
      const chart = (title, type, labels, datasets) => {
        const canvas = h('canvas', { role: 'img', 'aria-label': title });
        grid.append(h('div', { class: 'card' }, h('h2', {}, title),
          labels.length ? h('div', { class: 'chart' }, canvas) : empty()));
        if (labels.length) charts.push(new Chart(canvas, { type, data: { labels, datasets },
          options: { animation: false, maintainAspectRatio: false } }));
      };
      const colors = ['#0f7a57', '#e0a100', '#1d5fa8', '#b3261e', '#7b52ab', '#6b7c74'];
      chart('ขยะแยกหมวด', 'doughnut', Object.keys(d.byCategory),
        [{ data: Object.values(d.byCategory).map((v) => v / 1000), backgroundColor: colors }]);
      chart('ฝากเทียบขายรายเดือน (บาท)', 'bar', d.monthly.map((m) => m.month), [
        { label: 'ฝาก', data: d.monthly.map((m) => m.deposit / 100), backgroundColor: colors[0] },
        { label: 'ขาย', data: d.monthly.map((m) => m.sale / 100), backgroundColor: colors[1] }]);
      chart('ประเภทที่ฝากมากสุด', 'bar', d.top.map((t) => t.name),
        [{ label: 'ปริมาณ', data: d.top.map((t) => t.qty / 1000), backgroundColor: colors[2] }]);
    }
    box.append(h('div', { class: 'toolbar' }, from, to, waste), body);
    await load();
  } });

  /* ---------- ส่งออก ---------- */
  const plain = (c, r) => (c.type === 'money' ? r[c.key] / 100 : c.type === 'qty' ? r[c.key] / 1000 : r[c.key] ?? '');
  const matrix = (d) => [d.columns.map((c) => c.label), ...d.rows.map((r) => d.columns.map((c) => plain(c, r)))];

  function downloadCsv(d, name) {
    const cell = (v) => {
      let s = String(v);
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const csv = '\uFEFF' + matrix(d).map((row) => row.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    h('a', { href: url, download: name + '.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function downloadExcel(d, name) {
    await App.loadScript(CDN + 'xlsx/0.18.5/xlsx.full.min.js');
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(matrix(d)), 'report');
    XLSX.writeFile(book, name + '.xlsx');
  }
  function printReport(d, title) {
    document.querySelector('#print-area').replaceChildren(
      h('h2', {}, document.querySelector('#bank-name').textContent), h('p', {}, `${title} พิมพ์เมื่อ ${Api.today()}`),
      table(d.columns, d.rows, d.totals));
    document.body.classList.add('printing-report');
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-report'), { once: true });
    window.print();
  }

  /* ---------- รายงาน ---------- */
  const TYPES = [['deposit', 'รับฝาก'], ['withdraw', 'ถอน/แลก'], ['sale', 'ขายออก'], ['stock', 'คลัง'],
    ['members', 'ยอดสมาชิก'], ['statement', 'Statement รายบุคคล'], ['audit', 'Audit Log']];

  page('reports', { title: 'รายงาน', roles: ['admin', 'staff', 'member'], order: 5.5, async render(box, alive) {
    const role = Api.user.role;
    const types = TYPES.filter(([t]) => role === 'admin' || (role === 'staff' ? ['deposit', 'stock'].includes(t) : t === 'statement'));
    const [catalog, members] = await Promise.all([
      Api.call('catalog.list'), role === 'admin' ? Api.call('member.options') : []]);
    const list = h('div', {});
    let latest = 0;
    let n = 1;
    const reload = () => { n = 1; update(); act(load); };
    const type = field('รายงาน', { onchange: reload }, types);
    const [from, to] = dateFields(reload);
    const waste = wasteField(catalog.wastes, reload);
    const group = field('สรุป', { onchange: reload }, [['', 'รายการ'], ['day', 'รายวัน'], ['month', 'รายเดือน'], ['year', 'รายปี']]);
    const member = field('สมาชิก', { onchange: reload }, [['', 'เลือกสมาชิก'], ...members.map((m) => [m.id, `${m.name} (${m.username})`])]);

    function update() {
      const t = valueOf(type);
      waste.hidden = !['deposit', 'sale', 'stock'].includes(t);
      group.hidden = !['deposit', 'withdraw', 'sale'].includes(t);
      member.hidden = !(t === 'statement' && role === 'admin');
    }
    const params = () => ({ type: valueOf(type), from: valueOf(from), to: valueOf(to), group: group.hidden ? '' : valueOf(group),
      wasteId: waste.hidden ? '' : valueOf(waste), memberId: valueOf(member) });

    const reverse = (txId) => act(async () => {
      const requestId = Api.newId();
      const f = await dialog('กลับรายการ', [h('p', {}, 'จะกลับทุกบรรทัดของธุรกรรม ' + txId),
        field('เหตุผล', { name: 'reason', required: true, maxlength: 300 })], 'ยืนยันกลับรายการ');
      if (!f) return;
      await Api.call('tx.reverse', { txId, reason: f.get('reason') }, requestId);
      toast('กลับรายการแล้ว');
      await load();
    });
    const image = (txId) => act(async () => {
      await dialog('รูปหลักฐาน', h('img', { src: await Api.call('tx.image', { txId }), alt: 'รูปหลักฐาน' }), 'ปิด');
    });
    function actions(r) {
      // รายการรับรางวัลเข้าสต็อกกลับได้จาก Audit Log
      const id = r.txId || (r.action === 'rewardin' ? JSON.parse(r.detail).id : '');
      if (!id) return '';
      return h('span', {}, r.hasImage ? button('รูป', () => image(id)) : '',
        role === 'admin' && !r.reversal && r.name !== 'กลับรายการ' ? button('กลับรายการ', () => reverse(id), 'btn-danger') : '');
    }

    async function load() {
      const mine = ++latest;
      const p = params();
      if (p.type === 'statement' && role === 'admin' && !p.memberId) return list.replaceChildren(empty('กรุณาเลือกสมาชิก'));
      const d = await Api.call('report.get', Object.assign(p, { page: n }));
      if (!alive() || mine !== latest) return;
      const columns = d.rows.some((r) => r.txId || r.action === 'rewardin')
        ? [...d.columns, { key: 'x', label: '', render: actions }] : d.columns;
      list.replaceChildren(table(columns, d.rows, d.totals), pager(d, (next) => { n = next; act(load); }));
    }
    const exportAs = (save) => act(async () => {
      const d = await Api.call('report.get', Object.assign(params(), { all: true }));
      if (!d.rows.length) return toast('ไม่มีข้อมูลให้ส่งออก', 'warn');
      const title = TYPES.find(([t]) => t === valueOf(type))[1];
      await save(d, title);
    });
    update();
    box.append(h('div', { class: 'toolbar' }, type, from, to, waste, group, member),
      h('div', { class: 'actions' },
        button('CSV', () => exportAs((d) => downloadCsv(d, valueOf(type) + '_' + Api.today()))),
        button('Excel', () => exportAs((d) => downloadExcel(d, valueOf(type) + '_' + Api.today()))),
        button('พิมพ์ / PDF', () => exportAs(printReport))),
      h('div', { class: 'card' }, list));
    await load();
  } });
})();
