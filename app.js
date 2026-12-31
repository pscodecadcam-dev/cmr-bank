// app.js — แกนกลาง: ตัวช่วย UI, เส้นทาง, เข้าสู่ระบบ และหน้าแรก
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const pages = {};
  let info = {};
  let seq = 0;
  let busy = 0;

  // สร้าง DOM ด้วย textContent เสมอ (ป้องกัน XSS)
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    el.append(...children.flat().filter((c) => c != null && c !== false));
    return el;
  }
  const money = (s) => (Number(s || 0) / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const qty = (m) => (Number(m || 0) / 1000).toLocaleString('th-TH', { maximumFractionDigits: 3 });
  const format = { money, qty, int: (n) => Number(n || 0).toLocaleString('th-TH') };

  function toast(message, type = 'ok') {
    const el = h('div', { class: 'toast toast-' + type }, message);
    $('#toasts').append(el);
    setTimeout(() => el.remove(), 5000);
  }
  async function run(task) {
    busy++;
    $('#loading').hidden = false;
    try {
      return await task();
    } catch (e) {
      toast(e.message, 'error');
      throw e;
    } finally {
      if (!--busy) $('#loading').hidden = true;
    }
  }

  const field = (label, attrs, options) => h('label', { class: 'field' }, label, options
    ? h('select', attrs, options.map(([value, text]) => h('option', { value }, text)))
    : h(attrs.rows ? 'textarea' : 'input', attrs));
  const empty = (text = 'ยังไม่มีข้อมูล') => h('div', { class: 'empty' }, text);
  const STATUS = { active: 'ใช้งาน', pending: 'รออนุมัติ', suspended: 'ระงับ', queued: 'รอซิงก์', error: 'ซิงก์ไม่สำเร็จ' };
  const badge = (status) => h('span', { class: 'badge badge-' + status }, STATUS[status] || status);
  const button = (text, onclick, kind = '') => h('button', { type: 'button', class: 'btn ' + kind, onclick }, text);

  function table(columns, rows, totals) {
    if (!rows.length) return empty();
    const cls = (c) => (format[c.type] ? 'num' : c.key === 'detail' ? 'wrap' : '');
    const cell = (c, r) => c.render ? c.render(r) : format[c.type] ? format[c.type](r[c.key]) : String(r[c.key] ?? '');
    return h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: cls(c) }, c.label)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, columns.map((c) => h('td', { class: cls(c) }, cell(c, r)))))),
      totals && Object.keys(totals).length ? h('tfoot', {}, h('tr', {}, columns.map((c, i) =>
        h('td', { class: cls(c) }, c.key in totals ? format[c.type](totals[c.key]) : i ? '' : 'รวม')))) : null));
  }
  function pager(result, go) {
    const last = Math.max(1, Math.ceil(result.total / result.pageSize));
    return h('div', { class: 'pager' },
      h('button', { type: 'button', class: 'btn', disabled: result.page <= 1, onclick: () => go(result.page - 1) }, 'ก่อนหน้า'),
      `${result.page} / ${last}`,
      h('button', { type: 'button', class: 'btn', disabled: result.page >= last, onclick: () => go(result.page + 1) }, 'ถัดไป'));
  }

  // กล่องโต้ตอบ: คืน FormData เมื่อยืนยัน, null เมื่อยกเลิก
  function dialog(title, body, okText = 'ยืนยัน') {
    const box = $('#dialog');
    return new Promise((resolve) => {
      let result = null;
      const form = h('form', {
        onsubmit: (e) => { e.preventDefault(); result = new FormData(form); box.close(); }
      }, h('h2', {}, title), body, h('div', { class: 'actions' },
        h('button', { type: 'submit', class: 'btn btn-primary' }, okText),
        button('ยกเลิก', () => box.close())));
      box.replaceChildren(form);
      box.addEventListener('close', () => resolve(result), { once: true });
      box.showModal();
    });
  }

  const scripts = {};
  function loadScript(url) {
    scripts[url] = scripts[url] || new Promise((resolve, reject) => {
      document.head.append(h('script', {
        src: url, onload: resolve,
        onerror: () => { delete scripts[url]; reject(new Error('โหลดไลบรารีไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ต')); }
      }));
    });
    return scripts[url];
  }
  // ย่อรูปเป็น JPEG ก่อนอัปโหลด
  async function resizeImage(file, max = 1000) {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = h('canvas', { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.75);
  }

  /* ---------- เส้นทางและโครงหน้า ---------- */
  function page(name, def) { pages[name] = def; }
  const go = (name) => { if (location.hash === '#/' + name) render(); else location.hash = '#/' + name; };

  async function render() {
    const mine = ++seq;
    const user = Api.user;
    let name = location.hash.replace(/^#\//, '') || 'home';
    if (!user) name = name === 'register' ? 'register' : 'login';
    else if (user.mustChange) name = 'password';
    let def = pages[name];
    if (!def || (user && def.roles && !def.roles.includes(user.role))) { name = 'home'; def = pages.home; }
    nav(name);
    const box = h('div', {}, h('h1', {}, def.title));
    $('#view').replaceChildren(box);
    $('#dialog').close();
    try {
      await run(() => def.render(box, () => mine === seq));
    } catch (e) {
      box.append(h('div', { class: 'error-box' }, e.message), button('ลองใหม่', render));
    }
  }

  function nav(current) {
    const user = Api.user;
    const items = user && !user.mustChange
      ? Object.entries(pages).filter(([, p]) => p.order && p.roles.includes(user.role)).sort((a, b) => a[1].order - b[1].order)
      : [];
    const link = ([name, p]) => h('a', { href: '#/' + name, 'aria-current': name === current && 'page' }, p.title);
    for (const id of ['#sidebar', '#bottomnav']) {
      $(id).replaceChildren(...items.map(link));
      $(id).hidden = !items.length;
    }
    $('#quick-menu').replaceChildren(...(user ? [
      user.role !== 'member' && pages.deposit ? button('+ รับฝาก', () => go('deposit'), 'btn-primary') : '',
      button('ออกจากระบบ', logout)
    ] : []));
  }

  async function logout() {
    const waiting = (await Api.queueList()).length;
    const note = waiting ? `มี ${waiting} รายการรอซิงก์ จะถูกส่งเมื่อเข้าสู่ระบบบัญชีนี้อีกครั้ง` : 'ต้องการออกจากระบบหรือไม่';
    if (!await dialog('ออกจากระบบ', h('p', {}, note))) return;
    await run(Api.logout);
    go('login');
  }

  async function loadInfo() {
    try { info = await Api.cached('public.info'); } catch (e) { toast(e.message, 'warn'); }
    $('#bank-name').textContent = document.title = info.bankName || CONFIG.APP_NAME;
    $('#logo').hidden = !info.logo;
    if (info.logo) $('#logo').src = info.logo;
  }

  async function queueBadge() {
    const n = Api.user ? (await Api.queueList()).length : 0;
    $('#queue-status').hidden = !n;
    $('#queue-status').textContent = 'รอซิงก์ ' + n;
  }

  /* ---------- หน้า: เข้าสู่ระบบ / สมัคร / รหัสผ่าน ---------- */
  function formCard(box, fields, submitText, submit) {
    const form = h('form', { class: 'card login', onsubmit: async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try { await run(() => submit(Object.fromEntries(new FormData(form)))); }
      catch (err) { /* run แสดงข้อความแล้ว */ }
      finally { btn.disabled = false; }
    } }, fields, h('button', { type: 'submit', class: 'btn btn-primary' }, submitText));
    box.append(form);
    return form;
  }
  const password = (label, name, auto) => field(label, { name, type: 'password', required: true, autocomplete: auto, maxlength: 100 });

  page('login', { title: 'เข้าสู่ระบบ', render(box) {
    formCard(box, [
      field('ชื่อผู้ใช้', { name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none' }),
      password('รหัสผ่าน', 'password', 'current-password')
    ], 'เข้าสู่ระบบ', async (d) => {
      await Api.login(d.username, d.password);
      queueBadge();
      go('home');
    }).append(h('p', {}, h('a', { href: '#/register' }, 'สมัครสมาชิก')));
  } });

  page('register', { title: 'สมัครสมาชิก', render(box) {
    formCard(box, [
      field('ชื่อ-สกุล', { name: 'name', required: true, maxlength: 100 }),
      field('เบอร์โทร', { name: 'phone', type: 'tel', required: true, pattern: '0[0-9]{8,9}' }),
      field('ชื่อผู้ใช้ (a-z, 0-9)', { name: 'username', required: true, pattern: '[a-z0-9_.]{4,30}', autocapitalize: 'none' }),
      password('รหัสผ่าน (8 ตัวขึ้นไป)', 'password', 'new-password'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'consent', required: true }),
        'ยินยอมให้ธนาคารขยะเก็บและใช้ชื่อ เบอร์โทร และประวัติธุรกรรม เพื่อบริหารบัญชีสมาชิกตาม PDPA')
    ], 'ส่งใบสมัคร', async (d) => {
      await Api.call('auth.register', Object.assign(d, { consent: d.consent === 'on' }));
      toast('ส่งใบสมัครแล้ว กรุณารอผู้ดูแลอนุมัติ');
      go('login');
    }).append(h('p', {}, h('a', { href: '#/login' }, 'กลับหน้าเข้าสู่ระบบ')));
  } });

  page('password', { title: 'เปลี่ยนรหัสผ่าน', roles: ['admin', 'staff', 'member'], order: 90, render(box) {
    formCard(box, [
      password('รหัสผ่านเดิม', 'oldPassword', 'current-password'),
      password('รหัสผ่านใหม่ (8 ตัวขึ้นไป)', 'newPassword', 'new-password'),
      password('ยืนยันรหัสผ่านใหม่', 'again', 'new-password')
    ], 'บันทึก', async (d) => {
      if (d.newPassword !== d.again) throw new Error('รหัสผ่านใหม่ไม่ตรงกัน');
      await Api.call('auth.changePassword', d);
      Api.updateUser({ mustChange: false });
      toast('เปลี่ยนรหัสผ่านแล้ว');
      go('home');
    });
  } });

  /* ---------- หน้าแรกและคิวรอซิงก์ ---------- */
  page('home', { title: 'หน้าแรก', roles: ['admin', 'staff', 'member'], order: 1, async render(box, alive) {
    const user = Api.user;
    box.append(h('p', {}, 'สวัสดี ' + user.name));
    if (info.announcement) box.append(h('div', { class: 'card' }, h('h2', {}, 'ประกาศ'), info.announcement));
    if (user.role === 'member') {
      const [b, catalog] = await Promise.all([Api.cached('member.balance'), Api.cached('catalog.list')]);
      if (!alive()) return;
      const stat = (label, value) => h('div', { class: 'stat' }, h('small', {}, label), h('strong', {}, value));
      box.append(
        h('div', { class: 'stats' }, stat('ยอดเงิน (บาท)', money(b.satang)), stat('แต้ม', format.int(b.points))),
        h('div', { class: 'card' }, h('h2', {}, 'ราคาปัจจุบัน'), table([
          { key: 'name', label: 'ขยะ' }, { key: 'unit', label: 'หน่วย' },
          { key: 'priceSatang', label: 'บาท', type: 'money' }, { key: 'points', label: 'แต้ม', type: 'int' }
        ], catalog.wastes.filter((w) => w.priceSatang !== null))));
      return;
    }
    const queue = await Api.queueList();
    if (!alive() || !queue.length) return;
    box.append(h('div', { class: 'card' }, h('h2', {}, 'รายการรับฝากรอซิงก์'),
      table([
        { key: 'summary', label: 'รายการ' },
        { key: 'error', label: 'สถานะ', render: (q) => h('span', {}, badge(q.error ? 'error' : 'queued'), ' ' + q.error) },
        { key: 'x', label: '', render: (q) => button('ลบ', async () => {
          if (await dialog('ลบรายการรอซิงก์', h('p', {}, 'รายการนี้จะไม่ถูกบันทึกเข้าระบบ'))) await Api.queueRemove(q.requestId);
        }, 'btn-danger') }
      ], queue),
      button('ซิงก์ตอนนี้', () => run(() => Api.sync(true)), 'btn-primary')));
  } });

  document.addEventListener('DOMContentLoaded', async () => {
    const dark = localStorage.getItem('wb_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = dark;
    $('#theme-btn').onclick = () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('wb_theme', next);
    };
    $('#contact-btn').onclick = () => dialog('ติดต่อเรา', h('p', {}, info.contact || 'ยังไม่ได้ระบุข้อมูลติดต่อ'), 'ปิด');
    $('#credit').textContent = 'พัฒนาโดย ' + CONFIG.DEVELOPER;
    $('#footer-links').replaceChildren(...CONFIG.FOOTER_LINKS.map((l) => h('a', {
      class: 'btn', href: /^https?:\/\//.test(l.url) ? l.url : false, target: '_blank', rel: 'noopener'
    }, l.label)));
    window.addEventListener('hashchange', render);
    window.addEventListener('auth-expired', () => { toast('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่', 'warn'); render(); });
    window.addEventListener('queue-changed', () => { queueBadge(); if (/^(#\/home)?$/.test(location.hash)) render(); });
    await loadInfo();
    queueBadge();
    render();
  });

  window.App = { h, page, go, render, run, toast, dialog, table, pager, field, empty, badge, button,
    money, qty, format, loadScript, resizeImage, loadInfo };
})();
