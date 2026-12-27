// sync.js: login Google, projetos na nuvem (Firestore) e fotos/vídeos no Google Drive.
// O app continua funcionando 100% local; este módulo só espelha os dados quando há internet e login.
const FB = {
  apiKey: "AIzaSyBi-RA58cd_Jh4GOIyzgSbH7hjaNp6O04Y",
  authDomain: "planta-f3533.firebaseapp.com",
  projectId: "planta-f3533",
  messagingSenderId: "775818250122",
  appId: "1:775818250122:web:48021b142e13e95a2c2a73"
};
const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
const DR = 'https://www.googleapis.com/drive/v3/';
const UP = 'https://www.googleapis.com/upload/drive/v3/files';

const el = s => document.querySelector(s);
const ls = k => hub.ls(k), st = (k, v) => hub.st(k, v);
const getIdx = () => ls('planta-idx') || [], setIdx = x => st('planta-idx', x);
const hsh = s => { let a = 5381; for (let i = 0; i < s.length; i++) a = (a * 33) ^ s.charCodeAt(i); return (a >>> 0).toString(36) + s.length; };
const sigOf = (n, d, m) => hsh((n || '') + '\u0001' + d + '\u0001' + m);

let auth, db, A, F, user = null, busy = false, dbusy = false, timer = null, unsub = null, ready = false;
const pushing = new Set(), remote = {};
let tok = null, tokExp = 0;
(() => { const s = ls('planta-dtok'); if (s && s.exp > Date.now()) { tok = s.t; tokExp = s.exp; } })();
const getTok = () => (tok && tokExp > Date.now() ? tok : null);
const dirtyCount = () => Object.keys(ls('planta-dirty') || {}).length + (ls('planta-dels') || []).length;
const mediaPending = () => getIdx().reduce((n, p) => n + (ls('planta-m-' + p.id) || []).filter(m => !m.d).length, 0);

/* ---------- barra de conta na tela inicial ---------- */
function paint() {
  const a = el('#acct'); if (!a) return;
  if (!ready) { a.innerHTML = ''; return; }
  if (!user) {
    a.innerHTML = '<button class="pri" data-ac="in">Entrar com Google</button><span>para sincronizar seus projetos entre aparelhos</span>';
    return;
  }
  let s;
  if (!navigator.onLine) s = 'Sem internet. Alterações guardadas no aparelho';
  else if (busy || dbusy) s = 'Sincronizando…';
  else if (dirtyCount()) s = 'Aguardando envio';
  else if (mediaPending() && !getTok()) s = mediaPending() + ' arquivo(s) esperando o Drive';
  else if (mediaPending()) s = 'Enviando fotos e vídeos…';
  else s = 'Tudo sincronizado';
  a.innerHTML = '<span class="who">' + esc(user.email || 'Conta Google') + '</span><span>' + s + '</span>' +
    (getTok() ? '' : '<button class="pri" data-ac="drive">Conectar ao Drive</button>') +
    '<button data-ac="out">Sair</button>';
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ac]'); if (!b || !ready) return;
  const k = b.dataset.ac;
  if (k === 'in') signIn(); else if (k === 'drive') connectDrive(); else if (k === 'out') signOut();
});

/* ---------- login ---------- */
const provider = () => { const p = new A.GoogleAuthProvider(); p.addScope('https://www.googleapis.com/auth/drive.file'); return p; };
function grab(r) {
  const c = A.GoogleAuthProvider.credentialFromResult(r);
  if (c && c.accessToken) { tok = c.accessToken; tokExp = Date.now() + 3500e3; st('planta-dtok', { t: tok, exp: tokExp }); }
}
function signIn() {
  A.signInWithPopup(auth, provider()).then(grab).then(() => { paint(); kick(); })
    .catch(e => { if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') toast('Não foi possível entrar (' + (e.code || e.message) + ').'); });
}
function connectDrive() {
  A.reauthenticateWithPopup(user, provider()).then(grab).then(() => { paint(); kick(); })
    .catch(e => { if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') toast('Não foi possível conectar ao Drive (' + (e.code || e.message) + ').'); });
}
function signOut() {
  A.signOut(auth).then(() => { tok = null; tokExp = 0; st('planta-dtok', null); });
}

/* ---------- aplicar mudanças vindas da nuvem ---------- */
function shouldApply(id, d) {
  if (pushing.has(id)) return false;
  if ((ls('planta-dels') || []).some(x => x.id === id)) return false;
  const p = getIdx().find(q => q.id === id);
  if (p && (p.crev || 0) >= (d.rev || 0)) return false;
  if (p && (ls('planta-dirty') || {})[id]) return false; // conflito é resolvido ao enviar
  return true;
}
async function withPhotos(id, data) {
  const S2 = JSON.parse(data), jobs = [];
  (S2.ops || []).forEach(o => {
    if (o.p === '@') jobs.push(F.getDoc(F.doc(db, 'users', user.uid, 'projects', id, 'ph', o.id)).then(s => { o.p = s.exists() ? s.data().p : ''; }).catch(() => { o.p = ''; }));
  });
  await Promise.all(jobs);
  return S2;
}
async function applyRemote(id, d) {
  remote[id] = d;
  if (!shouldApply(id, d)) return;
  if (d.del) {
    if (!getIdx().some(q => q.id === id)) return;
    await removeLocal(id); toast('Um projeto foi excluído em outro aparelho.'); return;
  }
  let S2; try { S2 = await withPhotos(id, d.data); } catch (e) { console.warn(e); return; }
  if (!shouldApply(id, d)) return;
  const local = JSON.stringify(S2), media = d.media || '[]';
  try { localStorage.setItem('planta-p-' + id, local); localStorage.setItem('planta-m-' + id, media); }
  catch (e) { toast('Sem espaço no aparelho para sincronizar.'); return; }
  let th = []; try { th = JSON.parse(d.th || '[]'); } catch (e) { }
  const phs = {}; (S2.ops || []).forEach(o => { if (o.p) phs[o.id] = hsh(o.p); });
  const x = getIdx(); let p = x.find(q => q.id === id);
  if (!p) { p = { id }; x.push(p); }
  Object.assign(p, { name: d.name, ts: d.ts || Date.now(), w: d.w || 0, r: d.r || 0, th, crev: d.rev || 0, sig: sigOf(d.name, local, media), df: d.df || '', phs });
  setIdx(x);
  if (PID === id) { reloadP(); toast('Projeto atualizado por outro aparelho.'); }
  else if (!PID) home();
  try { if (el('#gal').style.display === 'block') { if (gs.v === 'room') galRoom(gs.rid, gs.name); else galList(); } } catch (e) { }
}
async function removeLocal(id) {
  try { await mdelAll(id); } catch (e) { }
  try { localStorage.removeItem('planta-p-' + id); } catch (e) { }
  setIdx(getIdx().filter(p => p.id !== id));
  const d = ls('planta-dirty') || {}; delete d[id]; st('planta-dirty', d);
  if (PID === id) closeP(); else if (!PID) home();
}
function makeCopy(rd) {
  const id = uid(), media = JSON.parse(rd.media || '[]').map(m => ({ ...m, sh: 1 }));
  let th = []; try { th = JSON.parse(rd.th || '[]'); } catch (e) { }
  try {
    localStorage.setItem('planta-p-' + id, rd.data); localStorage.setItem('planta-m-' + id, JSON.stringify(media));
  } catch (e) { return; }
  // a cópia guarda as fotos das aberturas como estão na nuvem (marcador @ é refeito ao baixar)
  withPhotos(rd.__id || '', rd.data).then(S2 => { try { localStorage.setItem('planta-p-' + id, JSON.stringify(S2)); } catch (e) { } hub.emit('touch', id); }).catch(() => hub.emit('touch', id));
  const x = getIdx(); x.push({ id, name: (rd.name || 'Projeto') + ' (do outro aparelho)', ts: Date.now(), w: rd.w || 0, r: rd.r || 0, th, crev: 0 });
  setIdx(x);
  if (!PID) home();
}
function listen() {
  stopListen();
  const col = F.collection(db, 'users', user.uid, 'projects');
  unsub = F.onSnapshot(col, snap => {
    snap.docChanges().forEach(ch => { if (ch.type !== 'removed') applyRemote(ch.doc.id, ch.doc.data()); });
    paint();
  }, err => console.warn('snapshot', err));
}
function stopListen() { if (unsub) { unsub(); unsub = null; } }

/* ---------- enviar mudanças locais ---------- */
async function pushOne(id, seq) {
  const clear = () => { const d = ls('planta-dirty') || {}; if (d[id] === seq) { delete d[id]; st('planta-dirty', d); } };
  const p = getIdx().find(q => q.id === id);
  if (!p) { clear(); return; }
  const data = localStorage.getItem('planta-p-' + id) || '{"walls":[],"ops":[],"pe":""}', media = localStorage.getItem('planta-m-' + id) || '[]';
  const sg = sigOf(p.name, data, media);
  if (sg === p.sig) { clear(); if (remote[id]) applyRemote(id, remote[id]); return; }
  const S2 = JSON.parse(data), ph = {};
  (S2.ops || []).forEach(o => { if (o.p && o.p.startsWith('data:')) { ph[o.id] = o.p; o.p = '@'; } });
  const dataC = JSON.stringify(S2);
  if (dataC.length + media.length > 800000) { toast('Projeto grande demais para sincronizar: ' + p.name); clear(); return; }
  pushing.add(id);
  try {
    const phs = p.phs || {}, np = {};
    for (const [oid, u] of Object.entries(ph)) {
      const h = hsh(u); np[oid] = h;
      if (phs[oid] !== h) await F.setDoc(F.doc(db, 'users', user.uid, 'projects', id, 'ph', oid), { p: u });
    }
    const ref = F.doc(db, 'users', user.uid, 'projects', id);
    const res = await F.runTransaction(db, async tx => {
      const s = await tx.get(ref), cr = s.exists() ? (s.data().rev || 0) : 0;
      if (cr !== (p.crev || 0)) return { conflict: true, remote: s.exists() ? s.data() : null, rev: cr };
      tx.set(ref, { name: p.name, ts: p.ts || Date.now(), w: p.w || 0, r: p.r || 0, th: JSON.stringify(p.th || []), data: dataC, media, df: p.df || '', del: false, rev: cr + 1 });
      return { rev: cr + 1 };
    });
    const y = getIdx(), q = y.find(z => z.id === id);
    if (res.conflict) {
      if (res.remote && !res.remote.del) { res.remote.__id = id; makeCopy(res.remote); }
      if (q) { q.crev = res.rev; setIdx(y); }
      toast('Dois aparelhos editaram "' + p.name + '". A versão do outro foi salva como cópia.');
    } else if (q) { q.crev = res.rev; q.sig = sg; q.phs = np; setIdx(y); clear(); }
  } finally { pushing.delete(id); }
}
async function flushDels() {
  let q = ls('planta-dels') || [];
  while (q.length) {
    const e = q[0], ref = F.doc(db, 'users', user.uid, 'projects', e.id);
    await F.runTransaction(db, async tx => {
      const s = await tx.get(ref), cr = s.exists() ? (s.data().rev || 0) : 0;
      tx.set(ref, { del: true, rev: cr + 1, name: '', data: '', media: '[]', th: '[]', ts: Date.now() });
    });
    const dd = ls('planta-ddel') || [];
    (e.media || []).forEach(m => dd.push(m)); if (e.df) dd.push(e.df);
    st('planta-ddel', dd);
    q = ls('planta-dels') || []; q.shift(); st('planta-dels', q);
  }
}
async function flush() {
  if (busy || !user || !navigator.onLine) return;
  busy = true; paint();
  try {
    await flushDels();
    for (let guard = 0; guard < 50; guard++) {
      const dirty = ls('planta-dirty') || {}, ids = Object.keys(dirty);
      if (!ids.length) break;
      for (const id of ids) await pushOne(id, dirty[id]);
    }
  } catch (e) { console.warn('flush', e); setTimeout(kick, 15000); }
  busy = false; paint();
}

/* ---------- Google Drive ---------- */
async function dfetch(url, opt = {}) {
  const t = getTok(); if (!t) throw new Error('notok');
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + t } });
  if (r.status === 401) { tok = null; tokExp = 0; st('planta-dtok', null); paint(); throw new Error('notok'); }
  return r;
}
const jf = async r => { if (!r.ok) throw new Error('drive ' + r.status); return r.json(); };
async function findOrCreate(name, key, val, parent) {
  const q = "appProperties has { key='" + key + "' and value='" + val + "' } and trashed=false and mimeType='application/vnd.google-apps.folder'" + (parent ? " and '" + parent + "' in parents" : '');
  const r = await jf(await dfetch(DR + 'files?fields=files(id)&q=' + encodeURIComponent(q)));
  if (r.files && r.files[0]) return r.files[0].id;
  const body = { name, mimeType: 'application/vnd.google-apps.folder', appProperties: { [key]: val } };
  if (parent) body.parents = [parent];
  return (await jf(await dfetch(DR + 'files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))).id;
}
async function projFolder(id) {
  let x = getIdx(), p = x.find(q => q.id === id);
  if (p && p.df) return p.df;
  let root = ls('planta-droot');
  if (!root) { root = await findOrCreate('Planta', 'plantaRoot', '1'); st('planta-droot', root); }
  const f = await findOrCreate((p && p.name) || 'Projeto', 'plantaProj', id, root);
  x = getIdx(); p = x.find(q => q.id === id); if (p) { p.df = f; setIdx(x); hub.emit('touch', id); }
  return f;
}
async function upload(blob, name, mime, parent) {
  const meta = { name, parents: [parent] };
  if (blob.size > 4 * 1024 * 1024) {
    try {
      const init = await dfetch(UP + '?uploadType=resumable&fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(blob.size) }, body: JSON.stringify(meta) });
      const loc = init.headers.get('Location');
      if (init.ok && loc) { const r = await fetch(loc, { method: 'PUT', headers: { 'Content-Type': mime }, body: blob }); if (r.ok) return (await r.json()).id; }
    } catch (e) { if (e.message === 'notok') throw e; }
  }
  const bd = 'planta' + uid() + uid();
  const body = new Blob(['--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: ' + mime + '\r\n\r\n', blob, '\r\n--' + bd + '--']);
  return (await jf(await dfetch(UP + '?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + bd }, body }))).id;
}
const safe = s => String(s || '').replace(/[\\/:*?"<>|]/g, '-').trim();
async function driveSync() {
  if (dbusy || !user || !getTok() || !navigator.onLine) return 0;
  dbusy = true; paint(); let n = 0;
  try {
    let dd = ls('planta-ddel') || [];
    while (dd.length) {
      const r = await dfetch(DR + 'files/' + dd[0], { method: 'DELETE' });
      if (!r.ok && r.status !== 404 && r.status !== 403) throw new Error('drive ' + r.status);
      dd = ls('planta-ddel') || []; dd.shift(); st('planta-ddel', dd);
    }
    for (const p of getIdx()) {
      for (const m of (ls('planta-m-' + p.id) || [])) {
        if (m.d) continue;
        let b = null; try { b = await idbGet(m.id); } catch (e) { }
        if (!b) continue;
        const folder = await projFolder(p.id);
        let rn = 'Cômodo'; try { const r = (JSON.parse(localStorage.getItem('planta-p-' + p.id)).rooms || []).find(z => z.id === m.rid); if (r && r.n) rn = r.n; } catch (e) { }
        const ext = m.t === 'p' ? 'jpg' : ((b.type.split('/')[1] || 'mp4').replace('quicktime', 'mov'));
        const nm = safe(rn) + ' - ' + (m.t === 'p' ? 'foto' : 'video') + ' - ' + new Date(m.ts).toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.' + ext;
        const fid = await upload(b, nm, b.type || (m.t === 'p' ? 'image/jpeg' : 'video/mp4'), folder);
        const cur = ls('planta-m-' + p.id) || [], t = cur.find(z => z.id === m.id);
        if (t) { t.d = fid; st('planta-m-' + p.id, cur); hub.emit('touch', p.id); n++; } else hub.emit('mdel', fid);
        paint();
      }
    }
  } catch (e) { if (e.message !== 'notok') { console.warn('drive', e); setTimeout(kick, 30000); } }
  dbusy = false; paint(); return n;
}
hub.fetchMedia = async x => {
  if (!x.d || !getTok() || !navigator.onLine) return null;
  const r = await dfetch(DR + 'files/' + x.d + '?alt=media'); if (!r.ok) return null;
  const b = await r.blob(); try { await idbPut(x.id, b); } catch (e) { }
  return b;
};

/* ---------- agendamento ---------- */
async function run() { await flush(); if (await driveSync() > 0) await flush(); paint(); }
function kick() { clearTimeout(timer); timer = setTimeout(run, 1200); }
hub.on = kick;
addEventListener('online', () => { paint(); kick(); });
addEventListener('offline', paint);
document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
setInterval(() => { if (!document.hidden) kick(); }, 60000);

/* ---------- início ---------- */
(async () => {
  try {
    const [a, au, fs] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]);
    A = au; F = fs;
    const app = a.initializeApp(FB); auth = A.getAuth(app); db = F.getFirestore(app);
  } catch (e) { console.warn('Sincronização indisponível agora (sem internet?)', e); return; }
  ready = true;
  A.onAuthStateChanged(auth, u => {
    user = u; paint();
    if (!u) { stopListen(); return; }
    const last = localStorage.getItem('planta-uid');
    if (last && last !== u.uid && getIdx().length && !confirm('Este aparelho tem projetos de outra conta. Enviar para esta conta também?')) { A.signOut(auth); return; }
    try { localStorage.setItem('planta-uid', u.uid); } catch (e) { }
    getIdx().forEach(p => { if (p.sig === undefined) hub.emit('touch', p.id); });
    listen(); kick();
  });
})();
