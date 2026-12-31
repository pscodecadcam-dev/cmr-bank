// admin-ui.js — ประเภทขยะและราคา ผู้ใช้ ตั้งค่า
(function () {
  'use strict';
  const { h, page, render, run, toast, dialog, table, pager, field, badge, button, money } = App;
  const act = (task) => run(task).catch(() => {});
  const roles = ['admin'];
  // ช่องกรอกที่ใส่ค่าเดิม (รองรับ textarea และ select)
  function input(label, attrs, value, options) {
    const el = field(label, attrs, options);
    if (value !== undefined && value !== null) el.querySelector('input, select, textarea').value = value;
    return el;
  }
  const fileOf = (form, name) => { const f = form.get(name); return f && f.size ? f : null; };

  /* ---------- ประเภทขยะและราคา ---------- */
  const editWaste = (w) => act(async () => {
    const isNew = !w.id;
    const f = await dialog(isNew ? 'เพิ่มประเภทขยะ' : 'แก้ไขประเภทขยะ', [
      input('รหัส', { name: 'code', required: true, maxlength: 20 }, w.code),
      input('หมวด', { name: 'category', required: true, maxlength: 50 }, w.category),
      input('ชื่อขยะ', { name: 'name', required: true, maxlength: 100 }, w.name),
      input('หน่วย', { name: 'unit', required: true, maxlength: 20 }, w.unit || 'กก.'),
      input('ราคารับซื้อต่อหน่วย (บาท)', { name: 'price', type: 'number', min: 0, step: '0.01', required: isNew },
        w.priceSatang == null ? '' : w.priceSatang / 100),
      input('แต้มต่อหน่วย', { name: 'points', type: 'number', min: 0, step: '0.01', required: true }, w.points ?? 1),
      input('ราคา/แต้มใหม่มีผลวันที่', { name: 'effectiveDate', type: 'date', min: Api.today(), required: true }, Api.today()),
      input('สถานะ', { name: 'active' }, w.active === false ? '0' : '1', [['1', 'เปิดใช้'], ['0', 'ปิด']]),
      field('รูป (ถ้าต้องการเปลี่ยน)', { name: 'photo', type: 'file', accept: 'image/*' })
    ], 'บันทึก');
    if (!f) return;
    const data = { id: w.id, code: f.get('code'), category: f.get('category'), name: f.get('name'),
      unit: f.get('unit'), active: f.get('active') === '1' };
    const photo = fileOf(f, 'photo');
    if (photo) data.image = await App.resizeImage(photo, 600);
    const saved = await Api.call('waste.save', data);
    const price = f.get('price');
    const points = Number(f.get('points'));
    // เพิ่มประวัติราคาเฉพาะเมื่อราคาหรือแต้มเปลี่ยน
    const changed = price !== '' && (Math.round(Number(price) * 100) !== w.priceSatang || points !== w.points);
    try {
      if (changed) await Api.call('price.add', { wasteId: saved.id, price: Number(price), points, effectiveDate: f.get('effectiveDate') });
      toast('บันทึกแล้ว');
    } finally {
      render(); // ประเภทขยะบันทึกแล้ว แม้บันทึกราคาไม่สำเร็จ
    }
  });

  const setPrice = (w) => act(async () => {
    const f = await dialog('กำหนดราคา: ' + w.name, [
      input('ราคารับซื้อต่อหน่วย (บาท)', { name: 'price', type: 'number', min: 0, step: '0.01', required: true },
        w.priceSatang === null ? '' : w.priceSatang / 100),
      input('แต้มต่อหน่วย', { name: 'points', type: 'number', min: 0, step: '0.01', required: true }, w.points ?? 0),
      input('วันที่มีผล', { name: 'effectiveDate', type: 'date', min: Api.today(), required: true }, Api.today())
    ], 'บันทึก');
    if (!f) return;
    await Api.call('price.add', Object.assign({ wasteId: w.id }, Object.fromEntries(f)));
    toast('บันทึกราคาแล้ว');
    render();
  });

  const history = (w) => act(async () => {
    const rows = await Api.call('price.history', { wasteId: w.id });
    await dialog('ประวัติราคา: ' + w.name, table([
      { key: 'effectiveDate', label: 'วันที่มีผล' }, { key: 'priceSatang', label: 'บาท', type: 'money' },
      { key: 'points', label: 'แต้ม' }, { key: 'createdAt', label: 'บันทึกเมื่อ' }
    ], rows), 'ปิด');
  });

  const showImage = (w) => act(async () => {
    const src = await Api.call('waste.image', { wasteId: w.id });
    await dialog(w.name, h('img', { src, alt: w.name }), 'ปิด');
  });

  page('catalog', { title: 'ขยะ/ราคา', roles, order: 6, async render(box) {
    const catalog = await Api.call('catalog.list');
    box.append(h('div', { class: 'card' },
      h('div', { class: 'toolbar' }, button('+ เพิ่มประเภทขยะ', () => editWaste({}), 'btn-primary')),
      table([
        { key: 'code', label: 'รหัส' }, { key: 'category', label: 'หมวด' }, { key: 'name', label: 'ชื่อ' }, { key: 'unit', label: 'หน่วย' },
        { key: 'price', label: 'ราคา', render: (w) => (w.priceSatang === null ? 'ยังไม่กำหนด' : money(w.priceSatang)) },
        { key: 'points', label: 'แต้ม' },
        { key: 'active', label: 'สถานะ', render: (w) => badge(w.active ? 'active' : 'suspended') },
        { key: 'x', label: '', render: (w) => h('span', {},
          button('ราคา', () => setPrice(w)), button('ประวัติ', () => history(w)), button('แก้ไข', () => editWaste(w)),
          w.hasImage ? button('รูป', () => showImage(w)) : '') }
      ], catalog.wastes)));
  } });

  /* ---------- ผู้ใช้ระบบ (admin / staff) ---------- */
  const showPassword = (p) => dialog('รหัสผ่านชั่วคราว', h('p', {}, 'แสดงครั้งเดียว: ', h('strong', {}, p)), 'จดแล้ว');

  page('users', { title: 'ผู้ใช้', roles, order: 7, async render(box, alive) {
    const list = h('div', {});
    async function load(n = 1) {
      const r = await Api.call('user.list', { page: n });
      if (!alive()) return;
      list.replaceChildren(table([
        { key: 'name', label: 'ชื่อ' }, { key: 'username', label: 'ชื่อผู้ใช้' }, { key: 'role', label: 'บทบาท' },
        { key: 'status', label: 'สถานะ', render: (u) => badge(u.status) },
        { key: 'x', label: '', render: (u) => (u.id === Api.user.id ? 'บัญชีของคุณ' : h('span', {},
          button(u.status === 'active' ? 'ระงับ' : 'เปิดใช้', () => act(async () => {
            if (!await dialog('เปลี่ยนสถานะ', h('p', {}, u.name))) return;
            await Api.call('user.update', { id: u.id, status: u.status === 'active' ? 'suspended' : 'active' });
            await load(n);
          })),
          button('รีเซ็ตรหัส', () => act(async () => {
            if (!await dialog('รีเซ็ตรหัสผ่าน', h('p', {}, u.name))) return;
            await showPassword((await Api.call('user.resetPassword', { id: u.id })).tempPassword);
          })))) }
      ], r.rows), pager(r, (p) => act(() => load(p))));
    }
    const add = () => act(async () => {
      const f = await dialog('เพิ่มผู้ใช้', [
        field('ชื่อ-สกุล', { name: 'name', required: true }),
        field('เบอร์โทร', { name: 'phone', type: 'tel' }),
        field('ชื่อผู้ใช้ (a-z, 0-9)', { name: 'username', required: true, pattern: '[a-z0-9_.]{4,30}' }),
        field('บทบาท', { name: 'role' }, [['staff', 'เจ้าหน้าที่'], ['admin', 'ผู้ดูแล']])
      ], 'บันทึก');
      if (!f) return;
      await showPassword((await Api.call('user.create', Object.fromEntries(f))).tempPassword);
      await load();
    });
    box.append(h('div', { class: 'card' }, h('div', { class: 'toolbar' }, button('+ เพิ่มผู้ใช้', add, 'btn-primary')), list));
    await load();
  } });

  /* ---------- ตั้งค่า ---------- */
  page('settings', { title: 'ตั้งค่า', roles, order: 8, async render(box) {
    const info = await Api.call('public.info');
    const form = h('form', { class: 'card', onsubmit: (e) => {
      e.preventDefault();
      act(async () => {
        const f = new FormData(form);
        const data = { bankName: f.get('bankName'), contact: f.get('contact'), announcement: f.get('announcement') };
        const logo = fileOf(f, 'logo');
        if (logo) data.logo = await App.resizeImage(logo, 160);
        await Api.call('settings.save', data);
        await App.loadInfo();
        toast('บันทึกการตั้งค่าแล้ว');
      });
    } },
      input('ชื่อธนาคาร', { name: 'bankName', maxlength: 100 }, info.bankName),
      field('โลโก้', { name: 'logo', type: 'file', accept: 'image/*' }),
      input('ข้อมูลติดต่อ', { name: 'contact', rows: 3, maxlength: 500 }, info.contact),
      input('ประกาศข่าว', { name: 'announcement', rows: 5, maxlength: 2000 }, info.announcement),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'บันทึก'));
    box.append(form);
  } });
})();
