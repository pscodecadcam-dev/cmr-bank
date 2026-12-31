// tx.js — สมาชิก รับฝาก ถอน/แลก คลังและขายออก
(function () {
  'use strict';
  const { h, page, render, run, toast, dialog, table, pager, field, badge, button, money, qty, format } = App;
  const crew = ['admin', 'staff'];
  const act = (task) => run(task).catch(() => {}); // run แสดงข้อความผิดพลาดแล้ว
  const isAdmin = () => Api.user.role === 'admin';
  const card = (title, ...children) => h('div', { class: 'card' }, h('h2', {}, title), ...children);
  const confirmBox = (title, ...lines) => dialog(title, lines.map((t) => h('p', {}, t)));
  const showPassword = (p) => dialog('รหัสผ่านชั่วคราว',
    h('p', {}, 'แจ้งเจ้าของบัญชี รหัสนี้แสดงครั้งเดียว: ', h('strong', {}, p)), 'จดแล้ว');
  function done(result, message) {
    toast(result.duplicate ? 'รายการนี้บันทึกไปแล้ว กรุณาตรวจประวัติ' : message, result.duplicate ? 'warn' : 'ok');
  }

  function memberPicker(members, onPick) {
    const label = (m) => `${m.name} (${m.username})`;
    const picker = { id: '', name: '' };
    picker.el = h('div', {},
      field('สมาชิก (พิมพ์ค้นหา)', { list: 'member-list', autocomplete: 'off', oninput: (e) => {
        const m = members.find((x) => label(x) === e.target.value);
        picker.id = m ? m.id : '';
        picker.name = m ? m.name : '';
        if (onPick) onPick(picker.id);
      } }),
      h('datalist', { id: 'member-list' }, members.map((m) => h('option', { value: label(m) }))));
    picker.require = () => { if (!picker.id) toast('กรุณาเลือกสมาชิกจากรายการ', 'warn'); return picker.id; };
    return picker;
  }

  // แถวรายการหลายบรรทัด ใช้ร่วมกันทั้งรับฝากและขาย
  function lineEditor(options, withPrice, onChange) {
    const box = h('div', {});
    const read = () => [...box.children].map((row) => {
      const [w, q, p] = row.querySelectorAll('select, input');
      return { wasteId: w.value, qty: Number(q.value), price: p ? Number(p.value) : 0 };
    }).filter((l) => l.wasteId && l.qty > 0);
    const add = () => {
      const row = h('div', { class: 'line-item', oninput: () => onChange(read()) },
        field('ประเภทขยะ', {}, [['', 'เลือก'], ...options]),
        field('ปริมาณ', { type: 'number', min: '0.001', step: '0.001', inputmode: 'decimal' }),
        withPrice ? field('ราคาขายต่อหน่วย', { type: 'number', min: '0.01', step: '0.01', inputmode: 'decimal' }) : h('span', {}),
        button('ลบ', () => { row.remove(); onChange(read()); }, 'btn-danger'));
      box.append(row);
    };
    add();
    return { el: h('div', {}, box, button('+ เพิ่มรายการ', add)), read };
  }

  function printSlip(title, member, lines, total, points) {
    document.querySelector('#print-area').replaceChildren(
      h('h2', {}, document.querySelector('#bank-name').textContent), h('p', {}, title),
      h('p', {}, `วันที่ ${Api.today()} สมาชิก ${member}`),
      table([{ key: 'name', label: 'ขยะ' }, { key: 'qty', label: 'ปริมาณ', type: 'qty' },
        { key: 'amount', label: 'บาท', type: 'money' }], lines),
      h('p', {}, `รวม ${money(total)} บาท / ${points} แต้ม`), h('p', {}, 'ผู้รับฝาก ' + Api.user.name));
    document.body.classList.add('printing-slip');
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-slip'), { once: true });
    window.print();
  }

  /* ---------- สมาชิก ---------- */
  async function signupLink() {
    const url = location.origin + location.pathname + '#/register';
    await App.loadScript('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js');
    const qr = h('div', {});
    new QRCode(qr, { text: url, width: 220, height: 220 });
    await dialog('สมัครสมาชิก', h('div', {}, qr, h('p', {}, h('a', { href: url }, url))), 'ปิด');
  }

  page('members', { title: 'สมาชิก', roles: crew, order: 2, async render(box, alive) {
    const filter = { q: '', status: '', page: 1 };
    const list = h('div', {});
    async function load(n = 1) {
      filter.page = n;
      const r = await Api.call('member.list', filter);
      if (!alive()) return;
      const columns = [
        { key: 'name', label: 'ชื่อ' }, { key: 'username', label: 'ชื่อผู้ใช้' }, { key: 'phone', label: 'เบอร์โทร' },
        { key: 'status', label: 'สถานะ', render: (m) => badge(m.status) },
        { key: 'satang', label: 'เงิน', type: 'money' }, { key: 'points', label: 'แต้ม', type: 'int' }
      ];
      if (isAdmin()) columns.push({ key: 'x', label: '', render: (m) => h('span', {},
        button(m.status === 'active' ? 'ระงับ' : m.status === 'pending' ? 'อนุมัติ' : 'เปิดใช้', () => act(async () => {
          const status = m.status === 'active' ? 'suspended' : 'active';
          if (!await confirmBox('เปลี่ยนสถานะ', m.name)) return;
          await Api.call('user.update', { id: m.id, status });
          await load(n);
        })),
        button('แก้ไข', () => edit(m, n)),
        button('รีเซ็ตรหัส', () => act(async () => {
          if (await confirmBox('รีเซ็ตรหัสผ่าน', m.name)) await showPassword((await Api.call('user.resetPassword', { id: m.id })).tempPassword);
        }))) });
      list.replaceChildren(table(columns, r.rows), pager(r, (p) => act(() => load(p))));
    }
    const edit = (m, n) => act(async () => {
      const nameField = field('ชื่อ-สกุล', { name: 'name', required: true });
      const phoneField = field('เบอร์โทร', { name: 'phone', type: 'tel' });
      nameField.querySelector('input').value = m.name;
      phoneField.querySelector('input').value = m.phone;
      const f = await dialog('แก้ไขสมาชิก', [nameField, phoneField], 'บันทึก');
      if (!f) return;
      await Api.call('user.update', Object.assign({ id: m.id }, Object.fromEntries(f)));
      await load(n);
    });
    const add = () => act(async () => {
      const f = await dialog('เพิ่มสมาชิก', [
        field('ชื่อ-สกุล', { name: 'name', required: true }),
        field('เบอร์โทร', { name: 'phone', type: 'tel' }),
        field('ชื่อผู้ใช้ (a-z, 0-9)', { name: 'username', required: true, pattern: '[a-z0-9_.]{4,30}' }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', required: true }), 'สมาชิกยินยอมตาม PDPA แล้ว')
      ], 'บันทึก');
      if (!f) return;
      const r = await Api.call('member.create', Object.assign(Object.fromEntries(f), { consent: true }));
      await showPassword(r.tempPassword);
      await load();
    });
    box.append(h('div', { class: 'toolbar' },
      field('ค้นหา', { type: 'search', onchange: (e) => { filter.q = e.target.value; act(load); } }),
      field('สถานะ', { onchange: (e) => { filter.status = e.target.value; act(load); } },
        [['', 'ทั้งหมด'], ['active', 'ใช้งาน'], ['pending', 'รออนุมัติ'], ['suspended', 'ระงับ']]),
      button('+ เพิ่มสมาชิก', add, 'btn-primary'), button('ลิงก์/QR สมัคร', () => act(signupLink))), list);
    await load();
  } });

  /* ---------- รับฝาก ---------- */
  page('deposit', { title: 'รับฝาก', roles: crew, order: 3, async render(box) {
    const [members, catalog] = await Promise.all([Api.cached('member.options'), Api.cached('catalog.list')]);
    const wastes = catalog.wastes.filter((w) => w.active && w.priceSatang !== null);
    const picker = memberPicker(members);
    const summary = h('h2', {}, 'รวม 0.00 บาท');
    let requestId = Api.newId();
    const calc = (lines) => lines.map((l) => {
      const w = wastes.find((x) => x.id === l.wasteId);
      const milli = Math.round(l.qty * 1000);
      return { name: w.name, qty: milli, amount: Math.round(w.priceSatang * milli / 1000),
        points: Math.floor(w.points * milli / 1000 + 1e-9) };
    });
    const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);
    const editor = lineEditor(wastes.map((w) => [w.id, `${w.name} ${money(w.priceSatang)}/${w.unit}`]), false, (lines) => {
      const rows = calc(lines);
      summary.textContent = `รวม ${money(sum(rows, 'amount'))} บาท / ${sum(rows, 'points')} แต้ม`;
    });
    const file = field('รูปหลักฐาน (ถ้ามี)', { type: 'file', accept: 'image/*' });
    const save = button('บันทึกรับฝาก', () => act(async () => {
      const lines = editor.read();
      if (!picker.require()) return;
      if (!lines.length) return toast('กรุณาเพิ่มรายการขยะ', 'warn');
      const rows = calc(lines);
      save.disabled = true;
      try {
        if (!await confirmBox('ยืนยันรับฝาก', picker.name, `${money(sum(rows, 'amount'))} บาท / ${sum(rows, 'points')} แต้ม`)) return;
        const data = { memberId: picker.id, items: lines.map((l) => ({ wasteId: l.wasteId, qty: l.qty })) };
        const photo = file.querySelector('input').files[0];
        if (photo) data.image = await App.resizeImage(photo);
        const r = await Api.deposit(data, requestId, `${picker.name} ${money(sum(rows, 'amount'))} บาท`);
        requestId = Api.newId();
        done(r, r.queued ? 'เน็ตหลุด บันทึกไว้แล้ว รอซิงก์' : 'บันทึกรับฝากแล้ว');
        const saved = r.queued ? rows : r.items.map((i) => ({ name: i.name, qty: i.qty, amount: i.amountSatang }));
        const total = r.queued ? sum(rows, 'amount') : r.satang;
        const points = r.queued ? sum(rows, 'points') : r.points;
        if (await confirmBox('พิมพ์สลิป', 'ต้องการพิมพ์สลิปหรือไม่')) {
          printSlip(r.queued ? 'สลิปรับฝาก (รอซิงก์ ยอดประมาณการ)' : 'สลิปรับฝาก เลขที่ ' + r.id, picker.name, saved, total, points);
        }
        render();
      } finally {
        save.disabled = false;
      }
    }), 'btn-primary');
    if (!wastes.length) {
      save.disabled = true;
      box.append(h('div', { class: 'error-box' }, 'ยังไม่มีประเภทขยะที่เปิดใช้และมีราคามีผลวันนี้ ',
        isAdmin() ? h('a', { href: '#/catalog' }, 'ไปกำหนดราคา') : 'กรุณาแจ้งผู้ดูแล'));
    }
    box.append(h('div', { class: 'card' }, picker.el, editor.el, file, summary, save));
  } });

  /* ---------- ถอนเงิน / แลกรางวัล ---------- */
  page('withdraw', { title: 'ถอน/แลก', roles: ['admin'], order: 4, async render(box) {
    const [members, catalog] = await Promise.all([Api.call('member.options'), Api.call('catalog.list')]);
    const balance = h('p', {}, 'เลือกสมาชิกเพื่อดูยอด');
    let picked = '';
    const picker = memberPicker(members, (id) => {
      picked = id;
      balance.textContent = 'เลือกสมาชิกเพื่อดูยอด';
      if (id) act(async () => {
        const b = await Api.call('member.balance', { memberId: id });
        if (picked === id) balance.textContent = `คงเหลือ ${money(b.satang)} บาท / ${format.int(b.points)} แต้ม`;
      });
    });
    let withdrawId = Api.newId();
    let redeemId = Api.newId();
    const amount = field('จำนวนเงิน (บาท)', { type: 'number', min: '0.01', step: '0.01' });
    const reward = field('รางวัล', {}, [['', 'เลือก'], ...catalog.rewards.filter((r) => r.active && r.stock > 0)
      .map((r) => [r.id, `${r.name} (${r.points} แต้ม เหลือ ${r.stock})`])]);
    const count = field('จำนวนชิ้น', { type: 'number', min: '1', step: '1', value: '1' });
    const value = (el) => el.querySelector('input, select').value;
    box.append(h('div', { class: 'card' }, picker.el, balance),
      h('div', { class: 'grid' },
        card('ถอนเงิน', amount, button('ยืนยันถอน', () => act(async () => {
          const n = Number(value(amount));
          if (!picker.require() || !(n > 0)) return;
          if (!await confirmBox('ยืนยันถอนเงิน', picker.name, money(Math.round(n * 100)) + ' บาท')) return;
          done(await Api.call('tx.withdraw', { memberId: picker.id, amount: n }, withdrawId), 'บันทึกการถอนแล้ว');
          withdrawId = Api.newId();
          render();
        }), 'btn-primary')),
        card('แลกรางวัล', reward, count, button('ยืนยันแลก', () => act(async () => {
          const rewardId = value(reward);
          if (!picker.require() || !rewardId) return;
          if (!await confirmBox('ยืนยันแลกรางวัล', picker.name, 'จำนวน ' + value(count) + ' ชิ้น')) return;
          done(await Api.call('tx.redeem', { memberId: picker.id, rewardId, qty: Number(value(count)) }, redeemId), 'บันทึกการแลกแล้ว');
          redeemId = Api.newId();
          render();
        }), 'btn-primary'))));

    const editReward = (r) => act(async () => {
      const name = field('ชื่อรางวัล', { name: 'name', required: true, value: r.name || '' });
      const points = field('ใช้แต้ม', { name: 'points', type: 'number', min: 1, required: true, value: r.points || '' });
      const f = await dialog('รางวัล', [name, points,
        field('สถานะ', { name: 'active' }, r.active === false ? [['0', 'ปิด'], ['1', 'เปิด']] : [['1', 'เปิด'], ['0', 'ปิด']])], 'บันทึก');
      if (!f) return;
      await Api.call('reward.save', { id: r.id, name: f.get('name'), points: Number(f.get('points')), active: f.get('active') === '1' });
      render();
    });
    const stockIn = (r) => act(async () => {
      const id = Api.newId();
      const f = await dialog('รับรางวัลเข้าสต็อก: ' + r.name, field('จำนวน', { name: 'qty', type: 'number', min: 1, required: true }), 'บันทึก');
      if (!f) return;
      done(await Api.call('tx.rewardStock', { rewardId: r.id, qty: Number(f.get('qty')) }, id), 'เพิ่มสต็อกแล้ว');
      render();
    });
    box.append(card('รายการรางวัล', button('+ เพิ่มรางวัล', () => editReward({})), table([
      { key: 'name', label: 'รางวัล' }, { key: 'points', label: 'แต้ม', type: 'int' }, { key: 'stock', label: 'สต็อก', type: 'int' },
      { key: 'x', label: '', render: (r) => h('span', {}, button('แก้ไข', () => editReward(r)), button('รับเข้า', () => stockIn(r))) }
    ], catalog.rewards)));
  } });

  /* ---------- คลังและขายออก ---------- */
  page('stock', { title: 'คลัง/ขาย', roles: crew, order: 5, async render(box) {
    const stock = await Api.call('stock.list');
    box.append(card('คลังคงเหลือ', table([
      { key: 'name', label: 'ขยะ' }, { key: 'qty', label: 'คงเหลือ', type: 'qty' }, { key: 'unit', label: 'หน่วย' },
      { key: 'valueSatang', label: 'ต้นทุนรวม', type: 'money' }
    ], stock)));
    if (!isAdmin()) return;
    const summary = h('p', {}, '');
    let requestId = Api.newId();
    let totals = { revenue: 0, cost: 0 };
    const editor = lineEditor(stock.filter((s) => s.qty > 0).map((s) => [s.wasteId, `${s.name} (${qty(s.qty)} ${s.unit})`]), true, (lines) => {
      totals = lines.reduce((t, l) => {
        const s = stock.find((x) => x.wasteId === l.wasteId);
        const milli = Math.round(l.qty * 1000);
        t.revenue += Math.round(Math.round(l.price * 100) * milli / 1000);
        t.cost += Math.round(s.valueSatang * milli / s.qty);
        return t;
      }, { revenue: 0, cost: 0 });
      summary.textContent = describe();
    });
    const describe = () => `ยอดขาย ${money(totals.revenue)} ต้นทุนเฉลี่ย ${money(totals.cost)} กำไร/ขาดทุน ${money(totals.revenue - totals.cost)} บาท`;
    const buyer = field('ผู้รับซื้อ', { maxlength: 100 });
    box.append(card('ขายออก', editor.el, buyer, summary, button('ยืนยันขาย', () => act(async () => {
      const items = editor.read();
      if (!items.length || items.some((i) => !(i.price > 0))) return toast('กรุณากรอกรายการและราคาให้ครบ', 'warn');
      if (!await confirmBox('ยืนยันขายออก', describe())) return;
      done(await Api.call('tx.sale', { items, buyer: buyer.querySelector('input').value }, requestId), 'บันทึกการขายแล้ว');
      requestId = Api.newId();
      render();
    }), 'btn-primary')));
  } });
})();
