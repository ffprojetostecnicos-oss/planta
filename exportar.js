// exportar.js: gera DXF (AutoCAD) e PDF em escala a partir da planta aberta. Funciona sem internet.
// Geometria em centímetros, com o eixo Y para cima.
(function () {
  const rad = d => d * Math.PI / 180, br = v => (v / 100).toFixed(2).replace('.', ',');
  const vazio = v => v === '' || v == null;

  /* ---------- paredes em linha dupla, com cantos unidos e vãos recortados ---------- */
  function retParede(w, t, paredes) {
    const x1 = w.x1, y1 = -w.y1, x2 = w.x2, y2 = -w.y2, L = Math.hypot(x2 - x1, y2 - y1); if (L < 1) return null;
    const ux = (x2 - x1) / L, uy = (y2 - y1) / L, nx = -uy * t / 2, ny = ux * t / 2;
    const unida = (x, y) => paredes.some(o => o !== w && (Math.hypot(o.x1 - x, o.y1 - y) < 1 || Math.hypot(o.x2 - x, o.y2 - y) < 1));
    const a = unida(w.x1, w.y1) ? t / 2 : 0, b = unida(w.x2, w.y2) ? t / 2 : 0;
    const p = [x1 - ux * a, y1 - uy * a], q = [x2 + ux * b, y2 + uy * b];
    return [[p[0] - nx, p[1] - ny], [q[0] - nx, q[1] - ny], [q[0] + nx, q[1] + ny], [p[0] + nx, p[1] + ny]]; // anti-horário
  }
  function local(o) { // ponto local da porta/janela -> coordenada do desenho
    const a = rad(o.a || 0), c = Math.cos(a), s = Math.sin(a);
    return (x, y) => [o.x + x * c - y * s, -(o.y + x * s + y * c)];
  }
  function retVao(o, t) {
    const P = local(o), w = (+o.w || 80) / 2, h = t / 2 + 0.3;
    return [P(-w, h), P(w, h), P(w, -h), P(-w, -h)];
  }
  // trecho [t0,t1] do segmento AB que está estritamente dentro do retângulo convexo R
  function dentro(A, B, R) {
    let t0 = 0, t1 = 1;
    let area = 0; for (let i = 0; i < 4; i++) { const p = R[i], q = R[(i + 1) % 4]; area += p[0] * q[1] - q[0] * p[1]; }
    const s = area > 0 ? 1 : -1;
    for (let i = 0; i < 4; i++) {
      const p = R[i], q = R[(i + 1) % 4], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const nx = -s * (q[1] - p[1]) / L, ny = s * (q[0] - p[0]) / L; // normal para dentro
      const d0 = (A[0] - p[0]) * nx + (A[1] - p[1]) * ny - 0.05, d1 = (B[0] - p[0]) * nx + (B[1] - p[1]) * ny - 0.05;
      if (d0 <= 0 && d1 <= 0) return null;
      if (d0 <= 0) t0 = Math.max(t0, d0 / (d0 - d1)); else if (d1 <= 0) t1 = Math.min(t1, d0 / (d0 - d1));
    }
    return t1 - t0 > 1e-6 ? [t0, t1] : null;
  }
  function sobras(A, B, rets) {
    let vivos = [[0, 1]];
    for (const R of rets) {
      const c = dentro(A, B, R); if (!c) continue;
      const novo = [];
      for (const [a, b] of vivos) { if (c[0] > a) novo.push([a, Math.min(b, c[0])]); if (c[1] < b) novo.push([Math.max(a, c[1]), b]); }
      vivos = novo.filter(([a, b]) => b - a > 1e-5);
    }
    const P = k => [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k];
    return vivos.map(([a, b]) => [P(a), P(b)]);
  }
  function juntar(segs) { // une trechos colineares repetidos ou encostados
    const g = new Map();
    for (const [a, b] of segs) {
      let dx = b[0] - a[0], dy = b[1] - a[1]; const L = Math.hypot(dx, dy); if (L < 0.2) continue;
      dx /= L; dy /= L; if (dx < -1e-6 || (Math.abs(dx) <= 1e-6 && dy < 0)) { dx = -dx; dy = -dy; }
      const off = -dy * a[0] + dx * a[1], k = [dx.toFixed(3), dy.toFixed(3), off.toFixed(1)].join();
      if (!g.has(k)) g.set(k, { dx, dy, off, i: [] });
      const t = p => p[0] * dx + p[1] * dy; g.get(k).i.push([Math.min(t(a), t(b)), Math.max(t(a), t(b))]);
    }
    const out = [];
    for (const { dx, dy, off, i } of g.values()) {
      i.sort((p, q) => p[0] - q[0]); const m = [i[0].slice()];
      for (const [a, b] of i.slice(1)) { const u = m[m.length - 1]; if (a <= u[1] + 0.2) u[1] = Math.max(u[1], b); else m.push([a, b]); }
      const P = t => [dx * t - dy * off, dy * t + dx * off];
      for (const [a, b] of m) out.push([P(a), P(b)]);
    }
    return out;
  }

  /* ---------- monta a lista de linhas, arcos e textos ---------- */
  function montar(S, comodos, t) {
    const E = [], linha = (cam, a, b) => E.push({ k: 'L', cam, a, b });
    const texto = (cam, p, s, h, ang) => { let g = ang || 0; g = ((g % 360) + 360) % 360; if (g > 90.5 && g <= 270.5) g -= 180; E.push({ k: 'T', cam, p, s, h, g }); };
    const rets = S.walls.map(w => retParede(w, t, S.walls)).filter(Boolean);
    const vaos = S.ops.map(o => retVao(o, t));
    const faces = [];
    rets.forEach((R, i) => { for (let e = 0; e < 4; e++) faces.push(...sobras(R[e], R[(e + 1) % 4], rets.filter((_, j) => j !== i).concat(vaos))); });
    juntar(faces).forEach(([a, b]) => linha('PAREDES', a, b));
    let np = 0, nj = 0;
    S.ops.forEach(o => {
      const P = local(o), w = +o.w || 80, m = w / 2, porta = o.k === 'd', cam = porta ? 'PORTAS' : 'JANELAS';
      const noMuro = rets.some(R => dentro(P(0, -0.1), P(0, 0.1), R));
      if (noMuro) { linha('PAREDES', P(-m, -t / 2), P(-m, t / 2)); linha('PAREDES', P(m, -t / 2), P(m, t / 2)); }
      const med = (vazio(o.w) ? '?' : br(o.w)) + 'x' + (vazio(o.h) ? '?' : br(o.h));
      if (porta) {
        const hg = o.hg || 1, sv = o.sw || 1, hx = -hg * m, y0 = noMuro ? -sv * t / 2 : 0, ponta = [hx, y0 - sv * w];
        linha(cam, P(hx, y0), P(...ponta));
        const pts = []; for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI / 2; pts.push(P(hx + hg * w * Math.sin(a), y0 - sv * w * Math.cos(a))); }
        for (let i = 0; i < 24; i++) linha(cam, pts[i], pts[i + 1]);
        texto(cam, P(0, sv * (t / 2 + 16)), 'P' + (++np) + ' ' + med, 11, -(o.a || 0));
      } else {
        const d = noMuro ? t / 2 : 6;
        [-d, -d / 4, d / 4, d].forEach(y => linha(cam, P(-m, y), P(m, y)));
        linha(cam, P(-m, -d), P(-m, d)); linha(cam, P(m, -d), P(m, d));
        const s = 'J' + (++nj) + ' ' + med + ' peit. ' + (vazio(o.s) ? '?' : br(o.s));
        texto(cam, P(0, -(t / 2 + 16)), s, 11, -(o.a || 0));
      }
    });
    // cotas por parede, para o lado de fora do desenho
    const xs = S.walls.flatMap(w => [w.x1, w.x2]), ys = S.walls.flatMap(w => [-w.y1, -w.y2]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    S.walls.forEach(w => {
      const a = [w.x1, -w.y1], b = [w.x2, -w.y2], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1) return;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L; let nx = -uy, ny = ux;
      if (nx * ((a[0] + b[0]) / 2 - cx) + ny * ((a[1] + b[1]) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
      const d = t / 2 + 40, A = [a[0] + nx * d, a[1] + ny * d], B = [b[0] + nx * d, b[1] + ny * d];
      linha('COTAS', A, B);
      for (const [p, q] of [[a, A], [b, B]]) {
        linha('COTAS', [p[0] + nx * (t / 2 + 4), p[1] + ny * (t / 2 + 4)], [q[0] + nx * 6, q[1] + ny * 6]);
        linha('COTAS', [q[0] - (ux + nx) * 4, q[1] - (uy + ny) * 4], [q[0] + (ux + nx) * 4, q[1] + (uy + ny) * 4]);
      }
      texto('COTAS', [(A[0] + B[0]) / 2 + nx * 10, (A[1] + B[1]) / 2 + ny * 10], br(L), 12, Math.atan2(uy, ux) * 180 / Math.PI);
    });
    comodos.forEach((r, i) => {
      const pd = r.m && !vazio(r.m.pe) ? r.m.pe : S.pe;
      texto('TEXTOS', [r.x, -r.y + 10], (r.m && r.m.n) || 'Cômodo ' + (i + 1), 16);
      texto('TEXTOS', [r.x, -r.y - 14], 'PD ' + (vazio(pd) ? '?' : br(pd)), 11);
    });
    return E;
  }

  /* ---------- DXF R12 ---------- */
  const CORES = { PAREDES: 7, PORTAS: 3, JANELAS: 5, COTAS: 1, TEXTOS: 2 };
  function dxf(E, unid) {
    const k = unid === 'm' ? 0.01 : 1, o = [], g = (c, v) => o.push(c, v), n = v => (v * k).toFixed(unid === 'm' ? 4 : 2);
    const uni = s => String(s).replace(/[^\x20-\x7e]/g, c => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, unid === 'm' ? 6 : 5); g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES');
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1); g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid'); g(72, 65); g(73, 0); g(40, 0); g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'LAYER'); g(70, 5);
    for (const [nome, cor] of Object.entries(CORES)) { g(0, 'LAYER'); g(2, nome); g(70, 0); g(62, cor); g(6, 'CONTINUOUS'); }
    g(0, 'ENDTAB'); g(0, 'ENDSEC'); g(0, 'SECTION'); g(2, 'ENTITIES');
    for (const e of E) {
      if (e.k === 'L') { g(0, 'LINE'); g(8, e.cam); g(10, n(e.a[0])); g(20, n(e.a[1])); g(11, n(e.b[0])); g(21, n(e.b[1])); }
      else { g(0, 'TEXT'); g(8, e.cam); g(10, n(e.p[0])); g(20, n(e.p[1])); g(40, n(e.h)); g(1, uni(e.s)); g(50, e.g.toFixed(2)); g(72, 1); g(73, 2); g(11, n(e.p[0])); g(21, n(e.p[1])); }
    }
    g(0, 'ENDSEC'); g(0, 'EOF');
    return o.join('\r\n') + '\r\n';
  }

  /* ---------- PDF vetorial em escala ---------- */
  function pdf(E, folha, nome, rodape) {
    const mm = 72 / 25.4, xs = [], ys = [];
    E.forEach(e => (e.k === 'L' ? [e.a, e.b] : [e.p]).forEach(p => { xs.push(p[0]); ys.push(p[1]); }));
    const x0 = Math.min(...xs) - 40, x1 = Math.max(...xs) + 40, y0 = Math.min(...ys) - 25, y1 = Math.max(...ys) + 25;
    let [W, H] = folha === 'A3' ? [297, 420] : [210, 297];
    if (x1 - x0 > y1 - y0) [W, H] = [H, W];
    const uw = W - 20, uh = H - 34; // área útil em mm
    const nec = Math.max((x1 - x0) * 10 / uw, (y1 - y0) * 10 / uh);
    const esc = [20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 1000].find(v => v >= nec) || Math.ceil(nec);
    const k = 10 / esc * mm, ox = W / 2 * mm - (x0 + x1) / 2 * k, oy = (24 + uh / 2) * mm - (y0 + y1) / 2 * k;
    const X = v => (ox + v * k).toFixed(2), Y = v => (oy + v * k).toFixed(2);
    const latin = s => String(s).replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, '\\$&');
    const larg = (s, h) => [...s].reduce((a, c) => a + (/[ .,:]/.test(c) ? .28 : /[0-9]/.test(c) ? .556 : /[A-Z]/.test(c) ? .68 : .5), 0) * h;
    let c = '';
    const tx = (x, y, s, h) => { c += `BT /F1 ${h} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${latin(s)}) Tj ET\n`; };
    for (const e of E) {
      if (e.k === 'L') c += `${e.cam === 'PAREDES' ? 1.1 : e.cam === 'COTAS' ? 0.35 : 0.6} w ${X(e.a[0])} ${Y(e.a[1])} m ${X(e.b[0])} ${Y(e.b[1])} l S\n`;
      else {
        const h = Math.max(5, e.h * k), a = rad(e.g), co = Math.cos(a), si = Math.sin(a), w = larg(e.s, h);
        const px = +X(e.p[0]) - co * w / 2 + si * h * .35, py = +Y(e.p[1]) - si * w / 2 - co * h * .35;
        c += `BT /F1 ${h.toFixed(2)} Tf ${co.toFixed(4)} ${si.toFixed(4)} ${(-si).toFixed(4)} ${co.toFixed(4)} ${px.toFixed(2)} ${py.toFixed(2)} Tm (${latin(e.s)}) Tj ET\n`;
      }
    }
    c += `0.8 w ${10 * mm} ${8 * mm} ${(W - 20) * mm} ${13 * mm} re S\n`;
    tx(13 * mm, 15.5 * mm, nome, 12); tx(13 * mm, 10.5 * mm, rodape + '   Escala 1:' + esc + '   Folha ' + folha + '   Medidas em metros', 8);
    const obj = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(W * mm).toFixed(2)} ${(H * mm).toFixed(2)}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      `<< /Length ${c.length} >>\nstream\n${c}endstream`];
    let out = '%PDF-1.4\n'; const pos = [];
    obj.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xr = out.length;
    out += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n` + pos.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF`;
    return Uint8Array.from(out, ch => ch.charCodeAt(0) & 255);
  }

  if (typeof module !== 'undefined') { module.exports = { montar, dxf, pdf }; return; }

  /* ---------- botão e janela ---------- */
  const botao = document.createElement('button'); botao.id = 'ex'; botao.textContent = 'Exportar';
  document.querySelector('#vg').after(botao);
  const jan = document.createElement('div'); jan.className = 'nd';
  const sel = (id, rot, ops) => `<label class="f"><span>${rot}</span><select id="${id}">${ops.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  jan.innerHTML = '<div class="nb"><h2>Exportar planta</h2><label class="f"><span>Espessura das paredes (cm)</span><input id="exe" type="number" inputmode="numeric" value="15" min="5" max="50"></label>' +
    sel('exu', 'Unidade do DXF', [['m', 'Metros'], ['cm', 'Centímetros']]) + sel('exf', 'Folha do PDF', [['A4', 'A4'], ['A3', 'A3']]) +
    '<div class="row"><button id="exc">Fechar</button><button id="exd" class="pri">Baixar DXF</button><button id="exp" class="pri">Baixar PDF</button></div></div>';
  document.body.appendChild(jan);
  async function entregar(dados, nome, tipo) {
    const arq = new File([dados], nome, { type: tipo });
    if (/iphone|ipad|ipod/i.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [arq] })) { try { await navigator.share({ files: [arq] }); } catch (e) { } return; }
    const u = URL.createObjectURL(arq), a = document.createElement('a'); a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  function gerar(tipo) {
    if (!S.walls.length) { toast('Desenhe as paredes antes de exportar.'); return; }
    const t = clamp(+document.querySelector('#exe').value || 15, 5, 50), E = montar(S, rl(), t);
    const p = idx().find(q => q.id === PID), nome = (p && p.name) || 'Projeto', arq = nome.replace(/[\\/:*?"<>|]/g, '-');
    if (tipo === 'dxf') entregar(dxf(E, document.querySelector('#exu').value), arq + '.dxf', 'application/dxf');
    else entregar(pdf(E, document.querySelector('#exf').value, nome, new Date().toLocaleDateString('pt-BR')), arq + '.pdf', 'application/pdf');
  }
  botao.onclick = () => { jan.style.display = 'flex'; };
  jan.querySelector('#exc').onclick = () => { jan.style.display = 'none'; };
  jan.querySelector('#exd').onclick = () => gerar('dxf');
  jan.querySelector('#exp').onclick = () => gerar('pdf');
})();
