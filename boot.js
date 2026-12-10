// 1501호 인테리어 점검 — Firebase 연결부
// 자동 연결(익명) → 처음 한 번 이름 묻기 → (처음이면) 기본 데이터 넣기 → 앱 시작
import { initializeApp } from 'fb/app';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'fb/auth';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, getDoc, getDocs, query, limit, writeBatch
} from 'fb/firestore';

const $ = s => document.querySelector(s);
const gate = $('#gate'), gmsg = $('#gmsg'), gerr = $('#gerr'), nform = $('#nform');
const cfg = window.FIREBASE_CONFIG || {};

function showGate(msg, form) {
  gate.hidden = false; gmsg.textContent = msg; gerr.textContent = '';
  nform.hidden = form !== 'name';
}

if (!cfg.apiKey || String(cfg.apiKey).includes('여기에')) {
  showGate('firebase-config.js에 Firebase 설정값을 아직 넣지 않았어요. 사용설명서 3단계를 봐 주세요.', null);
  throw new Error('no firebase config');
}

const app = initializeApp(cfg);
const auth = getAuth(app);
let fs;
try {
  fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch (e) {
  fs = initializeFirestore(app, {});
}

const KO = {
  'auth/operation-not-allowed': 'Firebase에서 "익명" 로그인을 아직 켜지 않았어요. 사용설명서 2단계를 봐 주세요.',
  'auth/admin-restricted-operation': 'Firebase에서 "익명" 로그인을 아직 켜지 않았어요. 사용설명서 2단계를 봐 주세요.',
  'auth/network-request-failed': '인터넷 연결을 확인해 주세요.',
  'permission-denied': '데이터베이스 규칙을 확인해 주세요 (사용설명서 4단계).'
};
const ko = e => KO[e && e.code] || ('문제가 생겼어요 (' + ((e && e.code) || e) + ')');


// ---- 사진: photos/{id} 문서에 작은 JPEG(dataURL)로 저장 ----
const cache = window.__photoCache;
const pending = new Map();
window.__loadPhoto = id => {
  if (cache.has(id)) return Promise.resolve(cache.get(id));
  if (!pending.has(id)) pending.set(id, getDoc(doc(fs, 'photos', id)).then(s => {
    const u = s.exists() ? s.data().d : null; if (u) cache.set(id, u); return u;
  }).catch(() => null));
  return pending.get(id);
};
function hydrate(root) {
  root.querySelectorAll('img[data-pid]').forEach(img => {
    const id = img.dataset.pid;
    if (cache.has(id)) { if (img.src !== cache.get(id)) img.src = cache.get(id); return; }
    window.__loadPhoto(id).then(u => { if (u && img.dataset.pid === id) img.src = u; });
  });
}
new MutationObserver(() => hydrate(document)).observe(document.body, { childList: true, subtree: true });

const toDataURL = b => new Promise((r, j) => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = j; f.readAsDataURL(b); });
async function smaller(dataUrl, max, q) {
  const img = await new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = dataUrl; });
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}

// ---- claude.use('db' | 'user' | 'assets') 와 같은 모양으로 감싸기 ----
function makeApi(uid) {
  const db = {
    collection: c => ({
      onSnapshot: (cb, err) => onSnapshot(collection(fs, c), cb, err),
      doc: () => { const r = doc(collection(fs, c)); return { set: d => setDoc(r, d) }; }
    }),
    doc: p => { const r = doc(fs, p); return { update: x => updateDoc(r, x), set: x => setDoc(r, x), delete: () => deleteDoc(r) }; }
  };
  const user = {
    id: async () => uid,
    profiles: async ids => {
      const out = {};
      await Promise.all(ids.map(async id => { try { const s = await getDoc(doc(fs, 'users', id)); if (s.exists()) out[id] = { name: s.data().name || '' }; } catch (e) {} }));
      return out;
    }
  };
  const assets = {
    upload: async blob => {
      let d = await toDataURL(blob);
      if (d.length > 900000) d = await smaller(d, 1024, 0.6);
      if (d.length > 900000) d = await smaller(d, 800, 0.5);
      const r = doc(collection(fs, 'photos'));
      await setDoc(r, { d, by: uid, at: Date.now() });
      cache.set(r.id, d);
      return { id: r.id };
    }
  };
  return { db, user, assets };
}

// ---- 처음 한 번: 기본 일정·체크·자재 데이터 넣기 ----
async function seedIfEmpty() {
  const any = await getDocs(query(collection(fs, 'items'), limit(1)));
  if (!any.empty) return;
  const meta = await getDoc(doc(fs, 'meta', 'seed'));
  if (meta.exists()) return;
  gmsg.textContent = '처음 실행이라 공사 일정과 체크 목록을 넣는 중이에요…';
  const seed = await (await fetch('seed.json', { cache: 'no-store' })).json();
  const b = writeBatch(fs);
  for (const [k, v] of Object.entries(seed.groups)) b.set(doc(fs, 'groups', k), v);
  for (const [k, v] of Object.entries(seed.items)) b.set(doc(fs, 'items', k), v);
  for (const [k, v] of Object.entries(seed.days)) b.set(doc(fs, 'days', k), v);
  b.set(doc(fs, 'meta', 'seed'), { at: Date.now() });
  await b.commit();
}

let started = false;
onAuthStateChanged(auth, async u => {
  if (!u) {
    try { await signInAnonymously(auth); } catch (err) { showGate(ko(err), null); }
    return;
  }
  try {
    showGate('불러오는 중…', null);
    const me = await getDoc(doc(fs, 'users', u.uid));
    if (!me.exists() || !me.data().name) {
      showGate('처음 오셨네요. 체크한 사람 이름으로 보일 이름을 적어 주세요.', 'name');
      await new Promise(res => nform.onsubmit = async e => {
        e.preventDefault();
        const name = $('#gname').value.trim(); if (!name) return;
        try { await setDoc(doc(fs, 'users', u.uid), { name, email: u.email || '' }); res(); }
        catch (err) { gerr.textContent = ko(err); }
      });
    }
    await seedIfEmpty();
    gate.hidden = true;
    if (!started) { started = true; window.__fbReady(makeApi(u.uid)); }
  } catch (err) {
    showGate(ko(err), null);
  }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
