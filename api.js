// api.js — เรียก Backend, เก็บ session, แคช และคิวรับฝากออฟไลน์
(function () {
  'use strict';
  const TIMEOUT_MS = 45000;
  const RETRY_CODES = ['OFFLINE', 'BUSY', 'AUTH', 'MUST_CHANGE'];
  let token = localStorage.getItem('wb_token') || '';
  let user = JSON.parse(localStorage.getItem('wb_user') || 'null');
  let syncing = false;
  let dbPromise;

  const emit = (name) => window.dispatchEvent(new CustomEvent(name));
  const today = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
    (b) => b.toString(16).padStart(2, '0')).join('');
  const error = (message, code) => Object.assign(new Error(message), { code });

  function setSession(t, u) {
    token = t || '';
    user = u || null;
    if (token) {
      localStorage.setItem('wb_token', token);
      localStorage.setItem('wb_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('wb_token');
      localStorage.removeItem('wb_user');
    }
  }

  // ธุรกรรมที่ลองซ้ำต้องส่ง requestId เดิม
  async function call(action, data = {}, requestId = newId()) {
    if (!window.CONFIG.API_URL) throw error('ยังไม่ได้ตั้งค่า API_URL ใน config.js', 'CONFIG');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let body;
    try {
      const res = await fetch(window.CONFIG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, data, requestId, token }),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(res.status);
      body = await res.json();
    } catch (e) {
      throw error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจอินเทอร์เน็ต', 'OFFLINE');
    } finally {
      clearTimeout(timer);
    }
    if (!body.ok) {
      if (body.code === 'AUTH') {
        setSession();
        emit('auth-expired');
      }
      throw error(body.error, body.code);
    }
    return body.data;
  }

  /* ---------- IndexedDB ---------- */
  function db() {
    dbPromise = dbPromise || new Promise((resolve, reject) => {
      const req = indexedDB.open('wastebank', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('queue', { keyPath: 'requestId' });
        req.result.createObjectStore('cache');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function store(name, mode, run) {
    const conn = await db();
    return new Promise((resolve, reject) => {
      const tx = conn.transaction(name, mode);
      const req = run(tx.objectStore(name));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  // อ่านข้อมูล: ออนไลน์ก่อน ถ้าเน็ตหลุดใช้ของที่แคชไว้
  async function cached(action, data = {}) {
    const key = [user && user.id, action, JSON.stringify(data)].join('|');
    try {
      const result = await call(action, data);
      await store('cache', 'readwrite', (s) => s.put(result, key));
      return result;
    } catch (e) {
      if (e.code !== 'OFFLINE') throw e;
      const old = await store('cache', 'readonly', (s) => s.get(key));
      if (old === undefined) throw e;
      return old;
    }
  }

  /* ---------- คิวรับฝาก (เฉพาะรายการฝากเท่านั้น) ---------- */
  async function queueList() {
    const all = await store('queue', 'readonly', (s) => s.getAll());
    return all.filter((q) => user && q.userId === user.id);
  }
  const queuePut = (item) => store('queue', 'readwrite', (s) => s.put(item));
  const queueRemove = async (id) => {
    await store('queue', 'readwrite', (s) => s.delete(id));
    emit('queue-changed');
  };

  // summary ใช้แสดงในรายการรอซิงก์เท่านั้น ไม่ส่งไป Backend
  async function deposit(data, requestId, summary) {
    const payload = Object.assign({}, data, { date: data.date || today() });
    try {
      return await call('tx.deposit', payload, requestId);
    } catch (e) {
      if (e.code !== 'OFFLINE') throw e;
      await queuePut({ requestId, userId: user.id, data: payload, summary, createdAt: Date.now(), error: '' });
      emit('queue-changed');
      return { queued: true };
    }
  }

  async function sync(retryFailed = false) {
    if (syncing || !token || !navigator.onLine) return;
    syncing = true;
    try {
      const items = (await queueList()).sort((a, b) => a.createdAt - b.createdAt);
      for (const item of items) {
        if (item.error && !retryFailed) continue;
        try {
          await call('tx.deposit', item.data, item.requestId);
          await queueRemove(item.requestId);
        } catch (e) {
          if (RETRY_CODES.includes(e.code)) break;
          await queuePut(Object.assign(item, { error: e.message }));
          emit('queue-changed');
        }
      }
    } finally {
      syncing = false;
    }
  }

  async function login(username, password) {
    const result = await call('auth.login', { username, password });
    setSession(result.token, result.user);
    sync();
    return result.user;
  }
  async function logout() {
    try {
      await call('auth.logout');
    } catch (e) {
      // ออกจากระบบในเครื่องต่อได้แม้เน็ตหลุด
    }
    await store('cache', 'readwrite', (s) => s.clear());
    setSession();
  }
  function updateUser(patch) { setSession(token, Object.assign({}, user, patch)); }

  window.addEventListener('online', () => sync());
  setInterval(() => sync(), 60000);
  sync();

  window.Api = {
    call, cached, deposit, sync, queueList, queueRemove, login, logout, updateUser, newId, today,
    get user() { return user; }
  };
})();
