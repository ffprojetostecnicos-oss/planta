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

  /* ---------- medidas internas: abre espaço para a espessura sem encolher os cômodos ---------- */
  function eixo(S, t, c, o) { // c = 'x' ou 'y'; o = coordenada perpendicular
    const vals = [];
    S.walls.flatMap(w => [w[c + '1'], w[c + '2']]).sort((a, b) => a - b).forEach(v => { if (!vals.length || v - vals[vals.length - 1] > 1) vals.push(v); });
    const no = v => vals.reduce((m, x, i) => Math.abs(x - v) < Math.abs(vals[m] - v) ? i : m, 0);
    const retas = S.walls.filter(w => Math.abs(w[c + '1'] - w[c + '2']) <= 1)
      .map(w => ({ i: no(w[c + '1']), a: Math.min(w[o + '1'], w[o + '2']), b: Math.max(w[o + '1'], w[o + '2']) }));
    const pares = [];
    for (const p of retas) for (const q of retas) if (p.i < q.i && Math.min(p.b, q.b) - Math.max(p.a, q.a) > 1) pares.push([p, q]);
    const novo = vals.slice();
    for (let j = 1; j < vals.length; j++) {
      novo[j] = novo[j - 1] + vals[j] - vals[j - 1];
      for (const [p, q] of pares) if (q.i === j) novo[j] = Math.max(novo[j], novo[p.i] + vals[j] - vals[p.i] + t);
    }
    // vãos entre paredes vizinhas que precisaram crescer além do medido
    let sobra = 0;
    for (const [p, q] of pares) {
      const meio = retas.some(r => r.i > p.i && r.i < q.i && Math.min(r.b, p.b, q.b) - Math.max(r.a, p.a, q.a) > 1);
      if (!meio && novo[q.i] - novo[p.i] - (vals[q.i] - vals[p.i]) - t > 0.5) sobra++;
    }
    const mapa = (v, folga) => {
      let i = 0; while (i < vals.length - 1 && vals[i + 1] <= v + 1) i++;
      if (Math.abs(v - vals[i]) <= 1 || v < vals[0] || i === vals.length - 1) return novo[i] + v - vals[i];
      if (folga) return Math.min(novo[i] + folga + v - vals[i], novo[i + 1]);
      return novo[i] + (v - vals[i]) * (novo[i + 1] - novo[i]) / (vals[i + 1] - vals[i]);
    };
    return { mapa, sobra };
  }
  function interno(S, comodos, t) {
    const X = eixo(S, t, 'x', 'y'), Y = eixo(S, t, 'y', 'x');
    return {
      S: { ...S, walls: S.walls.map(w => ({ ...w, x1: X.mapa(w.x1), y1: Y.mapa(w.y1), x2: X.mapa(w.x2), y2: Y.mapa(w.y2) })), ops: S.ops.map(o => ({ ...o, x: X.mapa(o.x, t / 2), y: Y.mapa(o.y, t / 2) })) },
      comodos: comodos.map(r => ({ ...r, x: X.mapa(r.x), y: Y.mapa(r.y) })),
      sobra: X.sobra + Y.sobra,
      tortas: S.walls.filter(w => Math.abs(w.x1 - w.x2) > 1 && Math.abs(w.y1 - w.y2) > 1).length
    };
  }

  /* ---------- monta a lista de linhas, arcos e textos ---------- */
  function montar(S, comodos, t, dentroDasParedes) {
    const E = [], linha = (cam, a, b) => E.push({ k: 'L', cam, a, b });
    const texto = (cam, p, s, h, ang) => { let g = ang || 0; g = ((g % 360) + 360) % 360; if (g > 90.5 && g <= 270.5) g -= 180; if (g > 269) g -= 360; if (g === -90) g = 90; E.push({ k: 'T', cam, p, s, h, g }); };
    const rets = S.walls.map(w => retParede(w, t, S.walls)).filter(Boolean);
    const vaos = S.ops.map(o => retVao(o, t));
    const faces = [];
    rets.forEach((R, i) => { for (let e = 0; e < 4; e++) faces.push(...sobras(R[e], R[(e + 1) % 4], rets.filter((_, j) => j !== i).concat(vaos))); });
    juntar(faces).forEach(([a, b]) => linha('PAREDES', a, b));
    const pt = v => vazio(v) ? '?' : (v / 100).toFixed(2);
    S.ops.forEach(o => {
      const P = local(o), w = +o.w || 80, m = w / 2, porta = o.k === 'd';
      const noMuro = rets.some(R => dentro(P(0, -0.1), P(0, 0.1), R));
      if (noMuro) { linha('PAREDES', P(-m, -t / 2), P(-m, t / 2)); linha('PAREDES', P(m, -t / 2), P(m, t / 2)); }
      const med = pt(o.w) + 'X' + pt(o.h), g = -(o.a || 0);
      const etiqueta = (y, abaixo) => { // medida sublinhada e, nas janelas, o peitoril embaixo
        const c = P(0, y), a = rad(g); let h = ((g % 360) + 360) % 360; const v = (h > 90.5 && h <= 270.5) ? -1 : 1;
        const up = [-Math.sin(a) * v, Math.cos(a) * v], em = d => [c[0] + up[0] * d, c[1] + up[1] * d];
        texto('ETIQUETAS', em(abaixo ? 6 : 0), '%%u' + med, 8.3, g);
        if (abaixo) texto('ETIQUETAS', em(-6), abaixo, 8.3, g);
      };
      if (porta) {
        const hg = o.hg || 1, sv = o.sw || 1, hx = -hg * m, y0 = noMuro ? -sv * t / 2 : 0;
        const c = P(hx, y0), ponta = P(hx, y0 - sv * w), outra = P(hx + hg * w, y0);
        linha('PORTAS', c, ponta);
        const ang = p => (Math.atan2(p[1] - c[1], p[0] - c[0]) * 180 / Math.PI + 360) % 360;
        let a0 = ang(ponta), a1 = ang(outra); if ((a1 - a0 + 360) % 360 > 180) [a0, a1] = [a1, a0];
        E.push({ k: 'A', cam: 'PORTAS', c, r: w, a0, a1 });
        etiqueta(sv * (t / 2 + 18));
      } else {
        const d = noMuro ? t / 2 : 7.5;
        for (const [y, cor] of [[-d, 1], [-d * .4, 2], [d * .4, 2], [d, 1]]) E.push({ k: 'L', cam: 'JANELAS', a: P(-m, y), b: P(m, y), cor });
        etiqueta(-(t / 2 + 22), pt(o.s));
      }
    });

    /* ----- células entre as faces das paredes: áreas e cotas exatas em plantas retas ----- */
    const unicos = v => v.sort((a, b) => a - b).filter((x, i, l) => !i || x - l[i - 1] > 0.05);
    const gx = unicos(rets.flatMap(R => R.map(p => p[0]))), gy = unicos(rets.flatMap(R => R.map(p => p[1])));
    const naParede = (x, y) => rets.some(R => dentro([x - 0.06, y], [x + 0.06, y], R));
    const torta = S.walls.some(w => Math.abs(w.x1 - w.x2) > 1 && Math.abs(w.y1 - w.y2) > 1);
    function area(px, py) {
      const i0 = gx.findIndex((x, i) => x <= px && gx[i + 1] > px), j0 = gy.findIndex((y, j) => y <= py && gy[j + 1] > py);
      if (i0 < 0 || j0 < 0 || torta) return null;
      const fila = [[i0, j0]], visto = new Set(); let soma = 0;
      while (fila.length) {
        const [i, j] = fila.pop(); if (i < 0 || j < 0 || i >= gx.length - 1 || j >= gy.length - 1) return null;
        const k = i + ',' + j; if (visto.has(k)) continue; visto.add(k);
        if (naParede((gx[i] + gx[i + 1]) / 2, (gy[j] + gy[j + 1]) / 2)) continue;
        soma += (gx[i + 1] - gx[i]) * (gy[j + 1] - gy[j]);
        fila.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
      }
      return soma / 10000;
    }
    // trechos ao longo de uma linha de varredura: e = 0 horizontal (em y = v), e = 1 vertical (em x = v)
    function cortes(e, v) {
      const c = [];
      for (const R of rets) {
        const xs = [];
        for (let i = 0; i < 4; i++) { const p = R[i], q = R[(i + 1) % 4]; if ((p[1 - e] - v) * (q[1 - e] - v) < 0) xs.push(p[e] + (q[e] - p[e]) * (v - p[1 - e]) / (q[1 - e] - p[1 - e])); }
        if (xs.length === 2) c.push(...xs);
      }
      return unicos(c);
    }
    // cota: p1 e p2 são os pontos medidos, d é um ponto da linha de cota
    const cota = (p1, p2, d, ang) => { if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > 1) E.push({ k: 'D', cam: 'COTAS', p1, p2, d, ang }); };

    comodos.forEach((r, i) => {
      const px = r.x, py = -r.y, pd = r.m && !vazio(r.m.pe) ? r.m.pe : S.pe, m2 = area(px, py);
      texto('TEXTOS', [px, py + 14], ((r.m && r.m.n) || 'CÔMODO ' + (i + 1)).toUpperCase(), 15);
      if (m2 != null) texto('TEXTOS', [px, py - 8], m2.toFixed(2) + 'm²', 15);
      texto('PD', [px, py - 28], 'PD ' + (vazio(pd) ? '?' : (pd / 100).toFixed(2)), 10);
      for (const e of [0, 1]) { // largura e altura internas
        const base = e ? px : py, c = cortes(e, base);
        const q = e ? py : px, a = c.filter(v => v < q).pop(), b = c.find(v => v > q); if (a == null || b == null) continue;
        let pos = base + (e ? 1 : -1) * 60; // afastada dos textos
        const outro = cortes(1 - e, q), lim0 = outro.filter(v => v < base).pop(), lim1 = outro.find(v => v > base);
        if (lim0 != null && lim1 != null) pos = e ? lim1 - 30 : lim0 + 65;
        const P = v => e ? [pos, v] : [v, pos];
        cota(P(a), P(b), P(a), e ? 90 : 0);
      }
    });

    // cadeias externas (com as espessuras) e cota total nos quatro lados
    const ax = rets.flatMap(R => R.map(p => p[0])), ay = rets.flatMap(R => R.map(p => p[1]));
    const lim = [[Math.min(...ax), Math.max(...ax)], [Math.min(...ay), Math.max(...ay)]];
    for (const e of [0, 1]) for (const lado of [0, 1]) {
      const sinal = lado ? 1 : -1, borda = lim[1 - e][lado];
      const c = cortes(e, borda - sinal * (t + 3));
      const pos = [...new Set([lim[e][0], ...c, lim[e][1]])].sort((a, b) => a - b).filter((v, i, l) => !i || v - l[i - 1] > 0.5);
      const P = (v, o) => e ? [o, v] : [v, o];
      for (let i = 0; i + 1 < pos.length; i++) cota(P(pos[i], borda), P(pos[i + 1], borda), P(pos[i], borda + sinal * 70), e ? 90 : 0);
      if (pos.length > 2) cota(P(lim[e][0], borda), P(lim[e][1], borda), P(lim[e][0], borda + sinal * 105), e ? 90 : 0);
    }
    S.walls.forEach(w => { // paredes inclinadas recebem cota alinhada
      if (Math.abs(w.x1 - w.x2) <= 1 || Math.abs(w.y1 - w.y2) <= 1) return;
      const a = [w.x1, -w.y1], b = [w.x2, -w.y2], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
      cota(a, b, [a[0] + n[0] * 40, a[1] + n[1] * 40], Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI);
    });
    return E;
  }

  // geometria de uma cota: pés das linhas de chamada, texto e risquinhos
  function partes(c) {
    const a = rad(c.ang), u = [Math.cos(a), Math.sin(a)], n = [-u[1], u[0]];
    const pe = p => { const k = (c.d[0] - p[0]) * n[0] + (c.d[1] - p[1]) * n[1]; return [p[0] + n[0] * k, p[1] + n[1] * k]; };
    const q1 = pe(c.p1), q2 = pe(c.p2), med = Math.abs((c.p2[0] - c.p1[0]) * u[0] + (c.p2[1] - c.p1[1]) * u[1]);
    const linhas = [[q1, q2]];
    for (const [p, q] of [[c.p1, q1], [c.p2, q2]]) {
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]), d = L > 0.1 ? [(q[0] - p[0]) / L, (q[1] - p[1]) / L] : n;
      if (L > 8) linhas.push([[p[0] + d[0] * 5, p[1] + d[1] * 5], [q[0] + d[0] * 6, q[1] + d[1] * 6]]);
      linhas.push([[q[0] - (u[0] + n[0]) * 3.5, q[1] - (u[1] + n[1]) * 3.5], [q[0] + (u[0] + n[0]) * 3.5, q[1] + (u[1] + n[1]) * 3.5]]);
    }
    const txt = (med / 100).toFixed(2).replace(/^0/, '').replace('.', ',');
    return { q1, q2, med, linhas, txt, pt: [(q1[0] + q2[0]) / 2 + n[0] * 9, (q1[1] + q2[1]) / 2 + n[1] * 9] };
  }

  /* ---------- DXF R12 no padrão do escritório: camadas -5 e TEXTO, cotas de verdade ---------- */
  const CAMADA = { PAREDES: '-5', PORTAS: '-5', JANELAS: '-5', COTAS: '-5', TEXTOS: 'TEXTO', ETIQUETAS: 'TEXTO', PD: 'PD' };
  const ESTILO = { TEXTOS: '50_2mm', PD: '50_2mm', ETIQUETAS: 'STYLE1' };
  function dxf(E, unid, reais) {
    const k = unid === 'm' ? 0.01 : 1, o = [], g = (c, v) => o.push(c, v), n = v => (v * k).toFixed(4);
    const uni = s => String(s).replace(/[^\x20-\x7e]/g, c => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    const pto = (c, p) => { g(10 + c, n(p[0])); g(20 + c, n(p[1])); g(30 + c, 0); };
    const linha = (cam, a, b, cor) => { g(0, 'LINE'); g(8, cam); if (cor) g(62, cor); pto(0, a); pto(1, b); };
    const texto = (cam, p, s, h, ang, est, cor) => { g(0, 'TEXT'); g(8, cam); if (cor) g(62, cor); pto(0, p); g(40, n(h)); g(1, uni(s)); g(50, ang.toFixed(2)); g(7, est); g(72, 1); pto(1, p); g(73, 2); };
    const todas = E.filter(e => e.k === 'D').map((c, i) => ({ ...c, ...partes(c), nome: '*D' + (i + 1) })), cotas = reais ? todas : [];
    g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); const todos = E.flatMap(e => e.k === 'D' ? partes(e).linhas.flat() : e.k === 'L' ? [e.a, e.b] : e.k === 'T' ? [e.p] : [[e.c[0] - e.r, e.c[1] - e.r], [e.c[0] + e.r, e.c[1] + e.r]]);
    for (const [v, f] of [['$EXTMIN', Math.min], ['$EXTMAX', Math.max]]) { g(9, v); pto(0, [f(...todos.map(p => p[0])), f(...todos.map(p => p[1]))]); } g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES');
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1); g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid'); g(72, 65); g(73, 0); g(40, 0); g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'LAYER'); g(70, 3);
    for (const [nome, cor] of [['-5', 7], ['TEXTO', 7], ['PD', 8]]) { g(0, 'LAYER'); g(2, nome); g(70, 0); g(62, cor); g(6, 'CONTINUOUS'); }
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'STYLE'); g(70, 3);
    for (const [nome, fonte] of [['50_2mm', 'times.ttf'], ['STYLE1', 'txt.shx'], ['ROMANS', 'romans.shx']]) { g(0, 'STYLE'); g(2, nome); g(70, 0); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, n(10)); g(3, fonte); g(4, ''); }
    g(0, 'ENDTAB');
    if (reais) {
  g(0, 'TABLE'); g(2, 'DIMSTYLE'); g(70, 1); g(0, 'DIMSTYLE'); g(2, 'COTAS_75'); g(70, 0); g(3, ''); g(4, ''); g(5, ''); g(6, ''); g(7, '');
    for (const [c, v] of [[40, 1], [41, n(5)], [42, n(5)], [43, n(38)], [44, n(6)], [140, n(10.5)], [147, n(3)], [73, 0], [74, 0], [77, 1], [78, 4], [176, 10], [177, 10], [178, 1]]) g(c, v);
      g(0, 'ENDTAB');
    }
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'BLOCKS');
    for (const c of cotas) {
      g(0, 'BLOCK'); g(8, '0'); g(2, c.nome); g(70, 1); pto(0, [0, 0]); g(3, c.nome);
      for (const [a, b] of c.linhas) linha('-5', a, b, 10);
      texto('-5', c.pt, c.txt, 10.5, c.ang, 'ROMANS', 1);
      g(0, 'ENDBLK'); g(8, '0');
    }
    g(0, 'ENDSEC'); g(0, 'SECTION'); g(2, 'ENTITIES');
    for (const e of E) {
      if (e.k === 'L') linha(CAMADA[e.cam], e.a, e.b, e.cor);
      else if (e.k === 'A') { g(0, 'ARC'); g(8, CAMADA[e.cam]); pto(0, e.c); g(40, n(e.r)); g(50, e.a0.toFixed(2)); g(51, e.a1.toFixed(2)); }
      else if (e.k === 'T') texto(CAMADA[e.cam], e.p, e.s, e.h, e.g, ESTILO[e.cam]);
    }
    if (!reais) for (const c of todas) { for (const [a, b] of c.linhas) linha('-5', a, b, 1); texto('-5', c.pt, c.txt, 10.5, c.ang, 'ROMANS', 1); }
    for (const c of cotas) { g(0, 'DIMENSION'); g(8, '-5'); g(2, c.nome); pto(0, c.q2); pto(1, c.pt); g(70, 0); g(1, ''); g(3, 'COTAS_75'); pto(3, c.p1); pto(4, c.p2); g(50, c.ang.toFixed(2)); }
    g(0, 'ENDSEC'); g(0, 'EOF');
    return o.join('\r\n') + '\r\n';
  }

  /* ---------- PDF vetorial em escala ---------- */
  function pdf(E, folha, nome, rodape) {
    const mm = 72 / 25.4, xs = [], ys = [];
    E = E.flatMap(e => {
      if (e.k === 'A') { const p = i => { const a = rad(e.a0 + ((e.a1 - e.a0 + 360) % 360) * i / 20); return [e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)]; }; return Array.from({ length: 20 }, (_, i) => ({ k: 'L', cam: e.cam, a: p(i), b: p(i + 1) })); }
      if (e.k === 'D') { const c = partes(e); return [...c.linhas.map(([a, b]) => ({ k: 'L', cam: 'COTAS', a, b })), { k: 'T', cam: 'COTAS', p: c.pt, s: c.txt, h: 11, g: e.ang }]; }
      return [e];
    });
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
        const h = Math.max(5, e.h * k), a = rad(e.g), co = Math.cos(a), si = Math.sin(a), w = larg(e.s.replace('%%u', ''), h);
        const px = +X(e.p[0]) - co * w / 2 + si * h * .35, py = +Y(e.p[1]) - si * w / 2 - co * h * .35;
        c += `BT /F1 ${h.toFixed(2)} Tf ${co.toFixed(4)} ${si.toFixed(4)} ${(-si).toFixed(4)} ${co.toFixed(4)} ${px.toFixed(2)} ${py.toFixed(2)} Tm (${latin(e.s.replace('%%u', ''))}) Tj ET\n`;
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

  if (typeof module !== 'undefined') { module.exports = { interno, montar, dxf, pdf }; return; }

  /* ---------- botão e janela ---------- */
  const botao = document.createElement('button'); botao.id = 'ex'; botao.textContent = 'Exportar';
  document.querySelector('#vg').after(botao);
  const jan = document.createElement('div'); jan.className = 'nd';
  const sel = (id, rot, ops) => `<label class="f"><span>${rot}</span><select id="${id}">${ops.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  jan.innerHTML = '<div class="nb"><h2>Exportar planta</h2><label class="f"><span>Espessura das paredes (cm)</span><input id="exe" type="number" inputmode="numeric" value="15" min="5" max="50"></label>' +
    sel('exm', 'Como você mediu', [['i', 'Por dentro dos cômodos'], ['e', 'Pelo eixo das paredes']]) +
    sel('exu', 'Unidade do DXF', [['m', 'Metros'], ['cm', 'Centímetros']]) + sel('exc2', 'Cotas do DXF', [['s', 'Compatíveis (linhas e textos)'], ['r', 'Cotas do AutoCAD (em teste)']]) +
    sel('exf', 'Folha do PDF', [['A4', 'A4'], ['A3', 'A3']]) +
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
    const t = clamp(+document.querySelector('#exe').value || 15, 5, 50), int = document.querySelector('#exm').value === 'i', G = int ? interno(S, rl(), t) : { S, comodos: rl() }, E = montar(G.S, G.comodos, t, int);
    if (G.sobra || G.tortas) toast('Confira no desenho: ' + (G.sobra ? G.sobra + ' vão(s) não fecharam com as medidas. ' : '') + (G.tortas ? G.tortas + ' parede(s) inclinada(s) são aproximadas.' : ''));
    const p = idx().find(q => q.id === PID), nome = (p && p.name) || 'Projeto', arq = nome.replace(/[\\/:*?"<>|]/g, '-');
    if (tipo === 'dxf') entregar(dxf(E, document.querySelector('#exu').value, document.querySelector('#exc2').value === 'r'), arq + '.dxf', 'application/dxf');
    else entregar(pdf(E, document.querySelector('#exf').value, nome, new Date().toLocaleDateString('pt-BR')), arq + '.pdf', 'application/pdf');
  }
  botao.onclick = () => { jan.style.display = 'flex'; };
  jan.querySelector('#exc').onclick = () => { jan.style.display = 'none'; };
  jan.querySelector('#exd').onclick = () => gerar('dxf');
  jan.querySelector('#exp').onclick = () => gerar('pdf');
})();
