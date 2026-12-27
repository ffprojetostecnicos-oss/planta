// trena.js: medir distâncias, marcar porta/janela a partir de um canto e ajustar as distâncias até os cantos.
(function () {
  let on = false, A = null, B = null, hover = null, down = null, larg = { d: 80, j: 120 };
  const dist = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);
  const proj = (w, p) => { const t = clamp(along(w, p) / len(w), 0, 1); return { x: w.x1 + (w.x2 - w.x1) * t, y: w.y1 + (w.y2 - w.y1) * t }; };

  // gruda em cantos e bordas de portas/janelas, depois na linha da parede, depois na grade
  function ima(p) {
    const tol = 22 / V.s, pts = S.walls.flatMap(w => [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]);
    S.ops.forEach(o => { const a = (o.a || 0) * Math.PI / 180, m = (+o.w || 80) / 2; for (const s of [-m, m]) pts.push({ x: o.x + Math.cos(a) * s, y: o.y + Math.sin(a) * s }); });
    let q = null, d = tol;
    for (const x of pts) if (dist(p, x) < d) { d = dist(p, x); q = x; }
    if (q) return { ...q };
    for (const w of S.walls) { if (len(w) < 1) continue; const x = proj(w, p); if (dist(p, x) < d) { d = dist(p, x); q = x; } }
    if (q) { const w = parede(q), L = len(w), t = Math.round(along(w, q)); return { x: w.x1 + (w.x2 - w.x1) * t / L, y: w.y1 + (w.y2 - w.y1) * t / L }; }
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }
  function parede(p, q) { // parede que contém os pontos
    return S.walls.find(w => len(w) >= 1 && dist(p, proj(w, p)) < 1.5 && (!q || dist(q, proj(w, q)) < 1.5));
  }

  function colocar(k) {
    const w = parede(A, B) || parede(B) || parede(A); if (!w) { toast('Meça em cima de uma parede.'); return; }
    let u = { x: (w.x2 - w.x1) / len(w), y: (w.y2 - w.y1) / len(w) };
    if ((B.x - A.x) * u.x + (B.y - A.y) * u.y < 0) u = { x: -u.x, y: -u.y };
    const l = larg[k], x = B.x + u.x * l / 2, y = B.y + u.y * l / 2;
    mark();
    const o = { id: uid(), k, x: r1(x), y: r1(y), a: Math.atan2(w.y2 - w.y1, w.x2 - w.x1) * 180 / Math.PI, w: l, h: '', s: '', n: '', p: '', hg: 1, sw: 1 };
    S.ops.push(o); save(); setTool('mi'); select(o.id);
  }

  /* ----- distâncias da porta/janela até os cantos ----- */
  function vao(o) {
    const c = { x: o.x, y: o.y }, a = (o.a || 0) * Math.PI / 180;
    const w = S.walls.filter(w => len(w) >= 1 && dist(c, proj(w, c)) < 12 && Math.abs(Math.sin(a - Math.atan2(w.y2 - w.y1, w.x2 - w.x1))) < 0.1)
      .sort((p, q) => dist(c, proj(p, c)) - dist(c, proj(q, c)))[0];
    if (!w) return null;
    const L = len(w), pos = along(w, c), m = (+o.w || 80) / 2;
    const marcas = [0, L, ...S.walls.filter(x => x !== w).flatMap(x => [{ x: x.x1, y: x.y1 }, { x: x.x2, y: x.y2 }]).filter(p => dist(p, proj(w, p)) < 1.5).map(p => along(w, p))];
    let ini = Math.max(0, ...marcas.filter(v => v <= pos)), fim = Math.min(L, ...marcas.filter(v => v > pos));
    let inv = Math.abs(w.x2 - w.x1) >= Math.abs(w.y2 - w.y1) ? w.x2 < w.x1 : w.y2 < w.y1;
    const nomes = Math.abs(w.x2 - w.x1) >= Math.abs(w.y2 - w.y1) ? ['esquerda', 'direita'] : ['de cima', 'de baixo'];
    const d = [pos - m - ini, fim - pos - m]; if (inv) d.reverse();
    return { nomes, d, mover(lado, v) {
      const doInicio = (lado === 0) !== inv, p = doInicio ? ini + v + m : fim - v - m;
      o.x = r1(w.x1 + (w.x2 - w.x1) * p / L); o.y = r1(w.y1 + (w.y2 - w.y1) * p / L);
    } };
  }

  /* ----- painel e desenho ----- */
  const campo = (id, rot, val) => `<label class="f"><span>${rot}</span><input id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${val}"></label>`;
  const p0 = panel;
  panel = function () {
    p0();
    if (on) {
      let h = '<h2>Trena</h2>';
      if (!A) h += '<p class="hint">Toque no canto de onde quer medir.</p>';
      else if (!B) h += '<p class="hint">Toque no segundo ponto. Para marcar uma distância exata, toque na direção desejada e depois digite a medida.</p>';
      else h += campo('tmed', 'Distância (m)', mv(dist(A, B))) + campo('tld', 'Largura da porta (m)', mv(larg.d)) + campo('tlj', 'Largura da janela (m)', mv(larg.j)) +
        '<p class="hint">A porta ou janela começa no segundo ponto e segue na direção da medida.</p><div class="row" style="margin:0 0 8px"><button id="tpd">Colocar porta</button><button id="tpj">Colocar janela</button></div><button id="tnv">Nova medida</button>';
      pn.innerHTML = h; return;
    }
    const o = S.ops.find(x => x.id === sel), v = o && vao(o);
    if (v) pn.querySelector('h2').insertAdjacentHTML('afterend', campo('td0', 'Distância até o canto da ' + v.nomes[0].replace('de ', 'parte de ') + ' (m)', mv(Math.round(v.d[0]))) + campo('td1', 'Distância até o canto da ' + v.nomes[1].replace('de ', 'parte de ') + ' (m)', mv(Math.round(v.d[1]))));
  };
  const r0 = render;
  render = function () {
    r0(); if (!on || !A) return;
    const q = B || hover, f = 13 / V.s;
    let h = `<circle cx="${A.x}" cy="${A.y}" r="${6 / V.s}" fill="var(--red)"/>`;
    if (q) h += `<line x1="${A.x}" y1="${A.y}" x2="${q.x}" y2="${q.y}" stroke="var(--red)" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/><circle cx="${q.x}" cy="${q.y}" r="${6 / V.s}" fill="var(--red)"/><text x="${(A.x + q.x) / 2}" y="${(A.y + q.y) / 2 - f}" font-size="${f * 1.3}" font-weight="700" text-anchor="middle" fill="var(--red)" stroke="var(--paper)" stroke-width="${f * .35}" paint-order="stroke">${fmt(dist(A, q))}</text>`;
    c.insertAdjacentHTML('beforeend', `<g pointer-events="none">${h}</g>`);
  };

  /* ----- botão e toques (arrastar e pinça continuam movendo a tela) ----- */
  const st0 = setTool;
  setTool = function (t) {
    A = B = hover = null; on = t === 'tr';
    st0(on ? 'move' : t);
    if (on) { document.querySelectorAll('#tl button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === 'tr')); if ($('.work').classList.contains('min')) setMin(false); panel(); }
  };
  $('#tl').insertAdjacentHTML('afterbegin', '<button data-t="tr" title="Trena"><svg viewBox="0 0 24 24"><path d="M3 8h18v8H3zM7 8v3M11 8v4M15 8v3M19 8v4"/></svg><span>Trena</span></button>');
  const dedos = new Set();
  c.addEventListener('pointerdown', e => { dedos.add(e.pointerId); down = on && dedos.size === 1 ? { x: e.clientX, y: e.clientY } : null; });
  c.addEventListener('pointermove', e => {
    if (!on) return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) down = null;
    if (e.pointerType === 'mouse' && !e.buttons && A && !B) { hover = ima(pt(e)); render(); }
  });
  addEventListener('pointercancel', e => { dedos.delete(e.pointerId); down = null; });
  addEventListener('pointerup', e => {
    dedos.delete(e.pointerId);
    if (!on || !down) return; down = null;
    const p = ima(pt(e));
    if (!A || B) { A = p; B = null; } else if (dist(A, p) >= 1) B = p;
    hover = null; panel(); render();
  });
  pn.addEventListener('change', e => {
    const id = e.target.id, v = pm(e.target.value);
    if (on && B) {
      if (id === 'tmed' && v > 0) { const k = v / dist(A, B); B = { x: A.x + (B.x - A.x) * k, y: A.y + (B.y - A.y) * k }; panel(); render(); }
      if (id === 'tld' && v > 0) larg.d = v;
      if (id === 'tlj' && v > 0) larg.j = v;
      return;
    }
    if (id === 'td0' || id === 'td1') {
      const o = S.ops.find(x => x.id === sel), g = o && vao(o); if (!g || v === '' || v < 0) return;
      mark(); g.mover(id === 'td0' ? 0 : 1, v); save(); panel(); render();
    }
  });
  pn.addEventListener('click', e => {
    const id = e.target.id; if (!on) return;
    if (id === 'tpd') colocar('d'); else if (id === 'tpj') colocar('j'); else if (id === 'tnv') { A = B = null; panel(); render(); }
  });
})();
