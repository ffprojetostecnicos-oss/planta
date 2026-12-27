// sync.js: login por e-mail e senha (Firebase Auth) e projetos na nuvem (Firestore).
// O app continua funcionando local; este módulo espelha os dados quando há internet e login.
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

let auth, db, A, F, user = null, busy = false, mbusy = false, dbusy = false, timer = null, unsub = null, ready = false;
const pushing = new Set(), remote = {};
let tok = null, tokExp = 0;
(() => { const s = ls('planta-dtok'); if (s && s.exp > Date.now()) { tok = s.t; tokExp = s.exp; } })();
const getTok = () => (tok && tokExp > Date.now() ? tok : null);
const dirtyCount = () => Object.keys(ls('planta-dirty') || {}).length + (ls('planta-dels') || []).length;
function mediaPend() {
  let p = 0, d = 0;
  for (const q of getIdx()) for (const m of (ls('planta-m-' + q.id) || [])) { if (m.sh) continue; if (m.t === 'p' && !m.c) p++; if (!m.d) d++; }
  return [p, d];
}

/* ---------- barra de conta na tela inicial ---------- */
function paint() {
  const a = el('#acct'); if (!a) return;
  if (!ready) { a.innerHTML = ''; return; }
  if (!user) {
    a.innerHTML = '<button class="pri" data-ac="gate">Entrar</button><span>para sincronizar seus projetos entre aparelhos</span>';
    return;
  }
  const [pf, dv] = mediaPend(), tk = !!getTok();
  let s;
  if (!navigator.onLine) s = 'Sem internet. Alterações guardadas no aparelho';
  else if (busy || mbusy || dbusy) s = 'Sincronizando…';
  else if (dirtyCount()) s = 'Aguardando envio';
  else if (pf) s = 'Enviando fotos…';
  else if (dv && !tk) s = dv + ' arquivo(s) esperando o Drive';
  else if (dv) s = 'Enviando para o Drive…';
  else s = 'Tudo sincronizado';
  a.innerHTML = '<span class="who">' + esc(user.email || 'Conta') + '</span><span>' + s + '</span>' +
    (tk ? '' : '<button class="pri" data-ac="drive">Conectar ao Drive</button>') + '<button data-ac="out">Sair</button>';
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ac]'); if (!b || !ready) return;
  const k = b.dataset.ac;
  if (k === 'in') doLogin();
  else if (k === 'gate') gate.set({ text: 'Entre com o seu e-mail e senha.', btn: true, skip: true });
  else if (k === 'drive') connectDrive();
  else if (k === 'out') { tok = null; tokExp = 0; st('planta-dtok', null); A.signOut(auth); }
});
['#lge', '#lgp'].forEach(i => el(i).addEventListener('keydown', e => { if (e.key === 'Enter' && ready) doLogin(); }));

/* ---------- login ---------- */
function msgErr(c) {
  if (c === 'auth/invalid-credential' || c === 'auth/wrong-password' || c === 'auth/user-not-found' || c === 'auth/invalid-email') return 'E-mail ou senha incorretos.';
  if (c === 'auth/network-request-failed') return 'Sem conexão com a internet.';
  if (c === 'auth/too-many-requests') return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
  if (c === 'auth/operation-not-allowed') return 'O login por e-mail e senha ainda não foi ativado no Firebase.';
  if (c === 'auth/user-disabled') return 'Este usuário está desativado.';
  return 'Não foi possível entrar (' + c + ').';
}
function doLogin() {
  const e = el('#lge').value.trim(), p = el('#lgp').value;
  if (!e || !p) { gate.set({ text: 'Preencha e-mail e senha.', btn: true, skip: true }); return; }
  const b = el('#lgb'); b.disabled = true;
  A.signInWithEmailAndPassword(auth, e, p)
    .then(() => { el('#lgp').value = ''; })
    .catch(er => gate.set({ text: msgErr(er.code || er.message), btn: true, skip: true }))
    .finally(() => { b.disabled = false; });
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
  Object.assign(p, { name: d.name, ts: d.ts || Date.now(), w: d.w || 0, r: d.r || 0, th, crev: d.rev || 0, sig: sigOf(d.name + '|' + (d.df || ''), local, media), phs, df: d.df || '', dfn: d.name });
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
  const id = uid(), media = JSON.parse(rd.media || '[]').map(m => ({ ...m, sh: 1, sp: rd.__id }));
  let th = []; try { th = JSON.parse(rd.th || '[]'); } catch (e) { }
  try { localStorage.setItem('planta-p-' + id, rd.data); localStorage.setItem('planta-m-' + id, JSON.stringify(media)); } catch (e) { return; }
  withPhotos(rd.__id || '', rd.data)
    .then(S2 => { try { localStorage.setItem('planta-p-' + id, JSON.stringify(S2)); } catch (e) { } hub.emit('touch', id); })
    .catch(() => hub.emit('touch', id));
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
  const sg = sigOf(p.name + '|' + (p.df || ''), data, media);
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
    for (const sub of ['ph', 'media']) {
      const s = await F.getDocs(F.collection(db, 'users', user.uid, 'projects', e.id, sub));
      await Promise.all(s.docs.map(d => F.deleteDoc(d.ref)));
    }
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

/* ---------- fotos dos cômodos (Firestore); vídeos ficam só no aparelho ---------- */
function smallDataUrl(b) {
  return new Promise((ok, no) => {
    const im = new Image(), u = URL.createObjectURL(b);
    im.onload = () => {
      URL.revokeObjectURL(u);
      let k = Math.min(1, 1280 / Math.max(im.width, im.height)), q = .72, out = '';
      for (let i = 0; i < 4; i++) {
        const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        out = c.toDataURL('image/jpeg', q);
        if (out.length < 850000) break;
        k *= .75; q -= .1;
      }
      ok(out);
    };
    im.onerror = () => { URL.revokeObjectURL(u); no(new Error('img')); };
    im.src = u;
  });
}
async function mediaSync() {
  if (mbusy || !user || !navigator.onLine) return 0;
  mbusy = true; paint(); let n = 0;
  try {
    let dd = ls('planta-ddel') || [];
    while (dd.length) {
      const m = dd[0];
      if (m && m.pid && m.id) await F.deleteDoc(F.doc(db, 'users', user.uid, 'projects', m.pid, 'media', m.id));
      dd = ls('planta-ddel') || []; dd.shift(); st('planta-ddel', dd);
    }
    for (const p of getIdx()) {
      for (const m of (ls('planta-m-' + p.id) || [])) {
        if (m.c || m.t !== 'p') continue;
        let b = null; try { b = await idbGet(m.id); } catch (e) { }
        if (!b) continue;
        let u; try { u = await smallDataUrl(b); } catch (e) { continue; }
        await F.setDoc(F.doc(db, 'users', user.uid, 'projects', p.id, 'media', m.id), { p: u, ts: m.ts || Date.now() });
        const cur = ls('planta-m-' + p.id) || [], t = cur.find(z => z.id === m.id);
        if (t) { t.c = 1; st('planta-m-' + p.id, cur); hub.emit('touch', p.id); n++; } else hub.emit('mdel', { pid: p.id, id: m.id });
        paint();
      }
    }
  } catch (e) { console.warn('media', e); setTimeout(kick, 30000); }
  mbusy = false; paint(); return n;
}
hub.fetchMedia = async x => {
  if (!x.c || !user || !navigator.onLine) return null;
  const s = await F.getDoc(F.doc(db, 'users', user.uid, 'projects', x.sp || PID, 'media', x.id));
  if (!s.exists()) return null;
  const b = await (await fetch(s.data().p)).blob();
  try { await idbPut(x.id, b); } catch (e) { }
  return b;
};


/* ---------- Google Drive: pasta automática por projeto ---------- */
function grab(r) {
  const c = A.GoogleAuthProvider.credentialFromResult(r);
  if (c && c.accessToken) { tok = c.accessToken; tokExp = Date.now() + 3500e3; st('planta-dtok', { t: tok, exp: tokExp }); }
}
function connectDrive() {
  const pr = new A.GoogleAuthProvider(); pr.addScope('https://www.googleapis.com/auth/drive.file');
  const linked = user.providerData.some(p => p.providerId === 'google.com');
  (linked ? A.reauthenticateWithPopup(user, pr) : A.linkWithPopup(user, pr))
    .then(r => { grab(r); paint(); kick(); })
    .catch(e => {
      const c = e.code || e.message;
      if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return;
      toast(c === 'auth/user-mismatch' ? 'Use a mesma conta Google que você conectou antes.'
        : c === 'auth/credential-already-in-use' ? 'Essa conta Google já está ligada a outro usuário do app.'
        : c === 'auth/operation-not-allowed' ? 'O login com Google não está ativado no Firebase.'
        : 'Não foi possível conectar ao Drive (' + c + ').');
    });
}
async function dfetch(url, opt = {}) {
  const t = getTok(); if (!t) throw new Error('notok');
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + t } });
  if (r.status === 401) { tok = null; tokExp = 0; st('planta-dtok', null); paint(); throw new Error('notok'); }
  return r;
}
const jf = async r => { if (!r.ok) throw new Error('drive ' + r.status); return r.json(); };
const safe = s => String(s || '').replace(/[\\/:*?"<>|]/g, '-').trim();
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
  const f = await findOrCreate(safe(p && p.name) || 'Projeto', 'plantaProj', id, root);
  x = getIdx(); p = x.find(q => q.id === id); if (p) { p.df = f; p.dfn = p.name; setIdx(x); hub.emit('touch', id); }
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
async function driveSync() {
  if (dbusy || !user || !getTok() || !navigator.onLine) return 0;
  dbusy = true; paint(); let n = 0;
  try {
    for (const p0 of getIdx()) {
      const pid = p0.id;
      if (p0.df && p0.dfn !== p0.name) { // projeto renomeado: renomeia a pasta
        const r = await dfetch(DR + 'files/' + p0.df + '?fields=id', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: safe(p0.name) || 'Projeto' }) });
        const x = getIdx(), q = x.find(z => z.id === pid);
        if (q) { if (r.status === 404) { q.df = ''; q.dfn = ''; } else if (r.ok) q.dfn = q.name; setIdx(x); }
      }
      for (const m of (ls('planta-m-' + pid) || [])) {
        if (m.d || m.sh) continue;
        let b = null; try { b = await idbGet(m.id); } catch (e) { }
        if (!b) continue;
        try {
          const folder = await projFolder(pid);
          let rn = 'Cômodo'; try { const r = (JSON.parse(localStorage.getItem('planta-p-' + pid)).rooms || []).find(z => z.id === m.rid); if (r && r.n) rn = r.n; } catch (e) { }
          const ext = m.t === 'p' ? ((b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')) : ((b.type.split('/')[1] || 'mp4').replace('quicktime', 'mov'));
          const nm = safe(rn) + ' - ' + (m.t === 'p' ? 'foto' : 'video') + ' - ' + new Date(m.ts).toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.' + ext;
          const fid = await upload(b, nm, b.type || (m.t === 'p' ? 'image/jpeg' : 'video/mp4'), folder);
          const cur = ls('planta-m-' + pid) || [], t = cur.find(z => z.id === m.id);
          if (t) { t.d = fid; st('planta-m-' + pid, cur); hub.emit('touch', pid); n++; }
          paint();
        } catch (e) {
          if (e.message === 'notok') throw e;
          if (e.message === 'drive 404') { const x = getIdx(), q = x.find(z => z.id === pid); if (q) { q.df = ''; q.dfn = ''; setIdx(x); } setTimeout(kick, 3000); break; }
          throw e;
        }
      }
    }
  } catch (e) { if (e.message !== 'notok') { console.warn('drive', e); setTimeout(kick, 30000); } }
  dbusy = false; paint(); return n;
}
const fm0 = hub.fetchMedia;
hub.fetchMedia = async x => {
  let b = null; try { b = await fm0(x); } catch (e) { }
  if (b) return b;
  if (x.d && getTok() && navigator.onLine) {
    const r = await dfetch(DR + 'files/' + x.d + '?alt=media'); if (!r.ok) return null;
    b = await r.blob(); try { await idbPut(x.id, b); } catch (e) { }
    return b;
  }
  return null;
};

/* ---------- agendamento ---------- */
async function run() { await flush(); let n = await mediaSync(); n += await driveSync(); if (n > 0) await flush(); paint(); }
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
  } catch (e) {
    console.warn('Sincronização indisponível agora (sem internet?)', e);
    gate.set({ text: 'Não foi possível carregar o login (' + (e.message || e) + '). Verifique a internet.', skip: true });
    return;
  }
  ready = true;
  A.onAuthStateChanged(auth, u => {
    user = u; paint();
    if (!u) {
      stopListen();
      if (!window.__skip) gate.set({ text: 'Entre com o seu e-mail e senha para acessar seus projetos.', btn: true });
      return;
    }
    gate.hide();
    const last = localStorage.getItem('planta-uid');
    if (last && last !== u.uid && getIdx().length && !confirm('Este aparelho tem projetos de outra conta. Enviar para esta conta também?')) { A.signOut(auth); return; }
    try { localStorage.setItem('planta-uid', u.uid); } catch (e) { }
    getIdx().forEach(p => { if (p.sig === undefined) hub.emit('touch', p.id); });
    listen(); kick();
  });
})();
