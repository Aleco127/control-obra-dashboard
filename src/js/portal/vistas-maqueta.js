/**
 * Maqueta 3D (4-dic-2026, migración 079): el modelo de la obra agrupado por concepto del presupuesto y ligado al
 * programa. El cliente elige un concepto o una actividad y se resalta en la maqueta; tres modos de color:
 *   · Avance real      terminado en su color, en curso ámbar, lo que sigue azul, atrasado rojo, lo demás traslúcido
 *   · Programado       lo mismo según las fechas del programa a la fecha del deslizador (con reproducción)
 *   · Obra terminada   todo en su color (es el modo con el que abre)
 * Además: botones por departamento (lo aísla y lo muestra por dentro), rótulo de la calle, brújula, frase en lenguaje
 * de cliente por concepto, fotos de la actividad, reparto por nivel de las actividades que abarcan varios y tono de
 * «construido, falta acabado» para muros y losas (grupos[].fa en el archivo, v2).
 * El archivo .mq3d (cabecera JSON + geometría cuantizada) se pide una vez por obra con enlace firmado
 * (PortalAPI.pedirArchivo {modelo:true}); nunca trae precios. three.js se carga sólo al abrir esta sección.
 */
(function () {
  'use strict';
  const E = window.PortalEstado, API = window.PortalAPI, V = (window.PortalVistas = window.PortalVistas || {}), C = window.PortalCalc;
  const { esc, fecha, nombreAct, chipEstado, miniatura } = window.PortalUI;
  const BASE = (document.currentScript && document.currentScript.src || '').replace(/[^/]*$/, '');   // …/js/portal/
  const VER = '20261204a';   // versión de three.js en vendor/

  const COLOR = { curso: '#f59e0b', sigue: '#0284c7', atraso: '#dc2626', sel: '#7c3aed', pend: '#94a3b8' };
  const NEGRA = '#8d8f8b';   // obra negra: construido, falta acabado
  const LEYENDA = [['hecho', 'Terminado', '#e8e2d6'], ['negra', 'Construido, falta acabado', NEGRA], ['curso', 'En curso', COLOR.curso], ['sigue', 'Lo que sigue', COLOR.sigue], ['atraso', 'Atrasado', COLOR.atraso], ['pend', 'Después', '#dbe2ea']];
  const DIA = 86400000;
  const utc = (f) => Date.UTC(+f.slice(0, 4), +f.slice(5, 7) - 1, +f.slice(8, 10));
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

  // Lo que sobrevive entre visitas a la sección (el modelo ya descargado y las preferencias de vista)
  const M = { obraId: null, modelo: null, cargando: null, error: '', THREE: null, Orbit: null,
    modo: 'final', depto: null, fechaPlan: null, niveles: null, capas: null, sel: null, tab: 'conceptos', q: '', vivo: null, play: null };

  /* ---------- Carga ---------- */
  async function cargarLibreria() {
    if (M.THREE) return;
    const [t, o] = await Promise.all([import(BASE + 'vendor/three.module.min.js?v=' + VER), import(BASE + 'vendor/OrbitControls.js?v=' + VER)]);
    M.THREE = t; M.Orbit = o.OrbitControls;
  }
  async function cargarModelo() {
    const j = await API.pedirArchivo({ token: E.token, sesion: E.sesion, modelo: true, obra_id: E.ctx.o.id, previa: E.previa || undefined });
    if (!j || !j.url) throw new Error((j && j.error) || 'No se pudo abrir la maqueta.');
    const r = await fetch(j.url);
    if (!r.ok) throw new Error('No se pudo descargar la maqueta.');
    const buf = await r.arrayBuffer(), dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x4433514d) throw new Error('El archivo de la maqueta no es válido.');   // 'MQ3D'
    const jl = dv.getUint32(8, true), pl = dv.getUint32(12, true);
    const cab = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 16, jl)));
    cab.pos = new Uint16Array(buf.slice(16 + jl, 16 + jl + cab.nv * 6));
    cab.idx = new Uint32Array(buf.slice(16 + jl + pl, 16 + jl + pl + cab.ni * 4));
    cab.borrador = !!j.borrador; cab.actualizado = j.actualizado;
    // índices de consulta
    cab.concepto = {}; cab.partidas.forEach(p => p.conceptos.forEach(c => { c.p = p.t; cab.concepto[c.id] = c; }));
    cab.conceptosDeGrupo = cab.grupos.map(() => []);
    cab.partidas.forEach(p => p.conceptos.forEach(c => c.g.forEach(i => cab.conceptosDeGrupo[i].push(c.id))));
    cab.prog = cab.prog ? new Set(cab.prog) : null; cab.deptos = cab.deptos || []; cab.rotulos = cab.rotulos || [];
    // niveles (de abajo hacia arriba) en los que trabaja cada actividad: sirve para repartirla por nivel
    const ordenN = cab.niveles.map(n => n.k); cab.nivAct = {};
    cab.grupos.forEach(g => { if (g.a && !g.ctx) (cab.nivAct[g.a] = cab.nivAct[g.a] || new Set()).add(g.n); });
    Object.keys(cab.nivAct).forEach(k => { cab.nivAct[k] = ordenN.filter(n => cab.nivAct[k].has(n)); });
    return cab;
  }
  // Sólo las actividades del programa de construcción (la etapa de proyecto no se dibuja en la maqueta)
  function tareasMq() { const m = M.modelo, t = E.ctx.tareas; return m && m.prog ? t.filter(a => m.prog.has(a.id)) : t; }
  function asegurar() {
    const id = E.ctx.o.id;
    if (M.obraId !== id) { M.obraId = id; M.modelo = null; M.cargando = null; M.error = ''; M.sel = null; M.depto = null; M.niveles = null; M.capas = null; M.fechaPlan = null; }
    if (M.modelo || M.cargando) return M.cargando || Promise.resolve();
    M.cargando = Promise.all([cargarLibreria(), cargarModelo()]).then(([, m]) => { if (M.obraId === id) { M.modelo = m; M.niveles = new Set(m.niveles.map(n => n.k)); M.capas = new Set(m.disciplinas.map(d => d.k)); } })
      .catch(e => { M.error = (e && e.message) || 'No se pudo abrir la maqueta.'; }).then(() => { M.cargando = null; });
    return M.cargando;
  }

  /* ---------- Estado de cada grupo según el programa ---------- */
  function limites() {
    const ts = tareasMq(); const fs = ts.filter(a => a.inicio).map(a => String(a.inicio).slice(0, 10)), ff = ts.map(a => String(a.fin || a.inicio || '').slice(0, 10)).filter(Boolean);
    const ini = fs.sort()[0] || E.ctx.hoy, fin = ff.sort().pop() || E.ctx.hoy;
    return { ini, fin, dias: Math.max(1, Math.round((utc(fin) - utc(ini)) / DIA)) };
  }
  // Las que «siguen»: empiezan en los próximos 14 días; si no hay ninguna, las 3 más cercanas
  function siguientes(fechaRef, real) {
    const c = E.ctx, lim = iso(utc(fechaRef) + 14 * DIA);
    const prox = tareasMq().filter(a => a.inicio && (real ? c.estado[a.id] === 'proxima' : String(a.inicio).slice(0, 10) > fechaRef)).sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
    let s = prox.filter(a => String(a.inicio).slice(0, 10) <= lim);
    if (!s.length) s = prox.slice(0, 3);
    return s;
  }
  function estadoAct(a, sig) {
    if (!a) return null;
    const c = E.ctx;
    if (M.modo === 'plan') {
      const f = M.fechaPlan, ini = String(a.inicio || '').slice(0, 10), fin = String(a.fin || a.inicio || '').slice(0, 10);
      if (fin && fin < f) return 'hecho';
      if (ini && ini <= f) return 'curso';
      return sig.has(a.id) ? 'sigue' : 'pend';
    }
    const e = c.estado[a.id];
    if (e === 'terminada') return 'hecho';
    if (e === 'atrasada') return 'atraso';
    if (e === 'en_curso') return 'curso';
    return sig.has(a.id) ? 'sigue' : 'pend';
  }
  // Una actividad que abarca varios niveles (p. ej. la canalización eléctrica) avanza de abajo hacia arriba:
  // su plazo (o su % de avance) se reparte en partes iguales entre sus niveles.
  function estadoActNivel(a, sig, n) {
    const ns = a && M.modelo.nivAct[a.id], i = ns ? ns.indexOf(n) : -1;
    if (!a || !ns || ns.length < 2 || i < 0) return estadoAct(a, sig);
    const k = ns.length;
    if (M.modo === 'plan') {
      const ini = String(a.inicio || '').slice(0, 10), fin = String(a.fin || a.inicio || '').slice(0, 10);
      if (!ini || !fin) return estadoAct(a, sig);
      const t0 = utc(ini), t1 = utc(fin) + DIA, f = utc(M.fechaPlan) + DIA / 2, paso = (t1 - t0) / k;
      if (f < t0) return sig.has(a.id) && i === 0 ? 'sigue' : 'pend';
      if (f >= t0 + paso * (i + 1)) return 'hecho';
      return f >= t0 + paso * i ? 'curso' : 'pend';
    }
    const e = E.ctx.estado[a.id], av = Number(a.avance || 0);
    if (e === 'terminada') return 'hecho';
    if (e !== 'atrasada' && e !== 'en_curso') return sig.has(a.id) && i === 0 ? 'sigue' : 'pend';
    if (av >= (i + 1) * 100 / k - 0.01) return 'hecho';
    const primero = Math.min(k - 1, Math.floor(av * k / 100 + 1e-6));   // primer nivel sin terminar
    if (i === primero) return e === 'atrasada' ? 'atraso' : 'curso';
    return 'pend';
  }
  const CON_TONO = { est: 1, alb: 1, aca: 1 };
  function estadosGrupos() {
    const c = E.ctx, m = M.modelo, sig = new Set(siguientes(M.modo === 'plan' ? M.fechaPlan : c.hoy, M.modo !== 'plan').map(a => a.id));
    const fin = M.modo === 'plan' ? M.fechaPlan >= limites().fin : c.real >= 100;
    M.frac = [];
    return m.grupos.map((g, i) => {
      if (M.modo === 'final') return g.ctx ? 'ctx' : 'hecho';
      // etapas que se aplican sobre el elemento (excavación, aplanado, pintura, piso…)
      const a = g.a ? c.actPorId[g.a] : null;
      const fa = (g.fa || []).map(id => c.actPorId[id]).filter(Boolean);
      const activa = (l) => { const s = l.map(x => estadoAct(x, sig)); return ['atraso', 'curso', 'sigue'].find(x => s.includes(x)); };
      if (g.ctx) return activa(fa) || 'ctx';
      const e0 = a ? estadoActNivel(a, sig, g.n) : (fin ? 'hecho' : 'pend');
      if (!fa.length || e0 === 'atraso' || e0 === 'curso') return e0;
      // sin construir todavía: sólo cuentan los trabajos previos (excavación, relleno…)
      if (e0 !== 'hecho') return (a && activa(fa.filter(x => String(x.inicio || '') < String(a.inicio || '')))) || e0;
      const es = fa.map(x => estadoAct(x, sig)), viva = activa(fa);
      if (viva) return viva;
      const hechas = es.filter(x => x === 'hecho').length;
      if (hechas === es.length || !CON_TONO[g.d]) return 'hecho';
      M.frac[i] = hechas / es.length; return 'negra';
    });
  }

  /* ---------- Escena ---------- */
  function montar() {
    const cv = document.getElementById('mqCanvas');
    if (!cv || !M.modelo || !M.THREE) return;
    if (M.vivo) desmontar();
    const T = M.THREE, m = M.modelo, caja = cv.parentElement;
    const rend = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    rend.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const escena = new T.Scene();
    escena.add(new T.HemisphereLight(0xffffff, 0x8a8f98, 1.9));
    const sol = new T.DirectionalLight(0xffffff, 1.6); sol.position.set(-30, 45, 25); escena.add(sol);
    const cam = new T.PerspectiveCamera(40, 1, 0.3, 600);
    // Revit (x, y, z) -> three (x, z, -y), centrado en el edificio
    const ed = m.grupos.filter(g => g.d === 'est' || g.d === 'alb');
    const mn = [0, 1, 2].map(i => Math.min.apply(null, ed.map(g => g.bb[0][i]))), mx = [0, 1, 2].map(i => Math.max.apply(null, ed.map(g => g.bb[1][i])));
    const cx = (mn[0] + mx[0]) / 2, cy = (mn[1] + mx[1]) / 2;
    const P = (x, y, z) => new T.Vector3(x - cx, z, -(y - cy));
    const mallas = m.grupos.map((g, i) => {
      const pos = new Float32Array(g.nv * 3), q = m.pos, o = m.origen, e = m.escala;
      for (let k = 0, s = g.v0 * 3; k < g.nv; k++, s += 3) {
        pos[k * 3] = o[0] + q[s] * e - cx; pos[k * 3 + 1] = o[2] + q[s + 2] * e; pos[k * 3 + 2] = -(o[1] + q[s + 1] * e - cy);
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3));
      geo.setIndex(new T.BufferAttribute(m.idx.subarray(g.i0, g.i0 + g.ni), 1));
      const mat = new T.MeshLambertMaterial({ color: g.c, flatShading: true, side: T.DoubleSide });
      const malla = new T.Mesh(geo, mat); malla.userData.i = i;
      escena.add(malla); return malla;
    });
    const ctl = new M.Orbit(cam, cv);
    ctl.enableDamping = false; ctl.maxPolarAngle = Math.PI * 0.94; ctl.minDistance = 2; ctl.maxDistance = 220;
    const centro = P(cx, cy, (mn[2] + mx[2]) / 2), tam = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
    // piso de cada departamento (sólo se ve al elegirlo)
    const pisos = {};
    m.deptos.forEach(d => {
      const gr = new T.Group();
      d.salas.forEach(sa => {
        const sh = new T.Shape(sa.l.map(q => new T.Vector2(q[0] - cx, q[1] - cy)));
        const geo = new T.ShapeGeometry(sh); geo.rotateX(-Math.PI / 2);
        gr.add(new T.Mesh(geo, new T.MeshBasicMaterial({ color: COLOR.sel, transparent: true, opacity: 0.42, depthWrite: false, side: T.DoubleSide })));
      });
      gr.position.y = d.z + 0.05; gr.visible = false; gr.renderOrder = 2; escena.add(gr); pisos[d.k] = gr;
    });
    const vivo = M.vivo = { cv, caja, rend, escena, cam, ctl, mallas, P, centro, tam, pisos, pend: false, ro: null };
    // distancia a la que cabe algo de tamaño t (cuenta el formato vertical del teléfono)
    vivo.dist = (t) => Math.min(200, Math.max(t * 1.9, t * 0.74 / (Math.tan(cam.fov * Math.PI / 360) * (cam.aspect || 1))));
    { const w = caja.clientWidth, h = caja.clientHeight; if (w && h) cam.aspect = w / h; }
    ctl.target.copy(centro); cam.position.copy(centro).add(new T.Vector3(-0.95, 0.62, 0.72).normalize().multiplyScalar(vivo.dist(tam))); ctl.update();
    const pinta = () => { vivo.pend = false; if (!cv.isConnected) return desmontar(); rend.render(escena, cam); rotular(); };
    vivo.pedir = () => { if (!vivo.pend) { vivo.pend = true; requestAnimationFrame(pinta); } };
    const ajusta = () => { const w = caja.clientWidth, h = caja.clientHeight; if (!w || !h) return; rend.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); vivo.pedir(); };
    vivo.ro = new ResizeObserver(ajusta); vivo.ro.observe(caja);
    ctl.addEventListener('change', vivo.pedir);
    // toque o clic sin arrastre = elegir el elemento
    let abajo = null;
    cv.addEventListener('pointerdown', (ev) => { abajo = { x: ev.clientX, y: ev.clientY }; });
    cv.addEventListener('pointerup', (ev) => {
      if (!abajo || Math.hypot(ev.clientX - abajo.x, ev.clientY - abajo.y) > 6) return;
      const r = cv.getBoundingClientRect(), ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), cam);
      if (M.depto) return;
      const visibles = mallas.filter(x => x.visible && !M.modelo.grupos[x.userData.i].ctx && x.material.opacity > 0.3);
      const hit = ray.intersectObjects(visibles.length ? visibles : mallas.filter(x => x.visible && !M.modelo.grupos[x.userData.i].ctx), false)[0];
      if (hit) mqElegir('g', hit.object.userData.i); else if (M.sel) mqElegir(null);
    });
    ajusta(); aplicar();
    const carga = document.getElementById('mqCarga'); if (carga) carga.hidden = true;
  }
  function desmontar() {
    const v = M.vivo; if (!v) return;
    M.vivo = null; pausar();
    try { v.ro && v.ro.disconnect(); v.ctl.dispose(); v.mallas.forEach(x => { x.geometry.dispose(); x.material.dispose(); }); v.rend.dispose(); } catch (e) { }
  }

  // Rótulos (calle, habitaciones del departamento elegido) y brújula: HTML encima del lienzo, recolocado en cada cuadro
  function rotular() {
    const v = M.vivo, m = M.modelo, caja = document.getElementById('mqRotulos'); if (!v || !caja) return;
    const T = M.THREE, w = v.caja.clientWidth, h = v.caja.clientHeight;
    const dep = M.depto && m.deptos.find(d => d.k === M.depto);
    const items = m.rotulos.map(r => ({ t: r.t, p: r.p, c: 'mq-rot-calle' })).concat(dep ? dep.salas.map(s => ({ t: s.t, p: [s.p[0], s.p[1], dep.z + 0.1], c: '' })) : []);
    const firma = (M.depto || '') + '|' + items.length;
    if (caja.dataset.firma !== firma) { caja.dataset.firma = firma; caja.innerHTML = items.map(x => `<span class="mq-rot ${x.c}">${esc(x.t)}</span>`).join(''); }
    items.forEach((x, i) => {
      const el = caja.children[i], q = v.P(x.p[0], x.p[1], x.p[2]).project(v.cam);
      const fuera = q.z > 1 || q.x < -1.05 || q.x > 1.05 || q.y < -1.05 || q.y > 1.05;
      el.style.display = fuera ? 'none' : '';
      if (!fuera) el.style.transform = `translate(-50%,-50%) translate(${((q.x + 1) / 2 * w).toFixed(1)}px,${((1 - q.y) / 2 * h).toFixed(1)}px)`;
    });
    const br = document.getElementById('mqNorte');
    if (br) {   // norte del proyecto = +Y de Revit = −Z de la escena
      const a = v.centro.clone().project(v.cam), b = v.centro.clone().add(new T.Vector3(0, 0, -5)).project(v.cam);
      br.style.transform = `rotate(${(Math.atan2((b.x - a.x) * w, (b.y - a.y) * h) * 180 / Math.PI).toFixed(1)}deg)`;
    }
  }
  const TECHO = /^(plafon|faldon)/;
  function mezcla(a, b, t) { const T = M.THREE, x = new T.Color(a); return x.lerp(new T.Color(b), t); }
  // Color, opacidad y visibilidad de cada grupo según modo, capas, niveles y selección
  function aplicar() {
    const v = M.vivo, m = M.modelo; if (!v || !m) return;
    const est = estadosGrupos(), sel = M.sel ? M.sel.grupos : null;
    const dep = M.depto ? m.deptos.find(d => d.k === M.depto) : null;
    const ordenN = m.niveles.map(n => n.k), arriba = new Set(dep ? ordenN.filter(n => n !== 'ext' && ordenN.indexOf(n) > ordenN.indexOf(dep.n)) : []);
    Object.keys(v.pisos).forEach(k => { v.pisos[k].visible = k === M.depto; });
    m.grupos.forEach((g, i) => {
      const malla = v.mallas[i], mat = malla.material;
      malla.visible = dep ? (M.capas.has(g.d) && !arriba.has(g.n) && !(g.n === dep.n && TECHO.test(g.k))) : (M.niveles.has(g.n) && M.capas.has(g.d));
      let color = g.c, op = g.o;
      const e = est[i];
      if (e === 'curso' || e === 'sigue' || e === 'atraso') { color = COLOR[e]; op = g.ctx ? 0.85 : 1; }
      else if (e === 'negra') { color = mezcla(NEGRA, g.c, 0.6 * (M.frac[i] || 0)); op = 1; }
      else if (e === 'pend') { color = COLOR.pend; op = 0.09; }
      if (sel) { if (sel.has(i)) { color = COLOR.sel; op = 1; } else if (!g.ctx) { op = Math.min(op, 0.05); } else op = Math.min(op, 0.12); }   // muy tenue: las capas traslúcidas se suman y taparían lo elegido
      mat.color.set(color);
      const tr = op < 0.999;
      if (mat.transparent !== tr) { mat.transparent = tr; mat.needsUpdate = true; }
      mat.opacity = op; mat.depthWrite = op > 0.5; malla.renderOrder = op > 0.5 ? 0 : 1;
    });
    v.pedir();
  }
  function encuadrar(indices) {
    const v = M.vivo, m = M.modelo; if (!v) return;
    const gs = (indices && indices.length ? indices : m.grupos.map((g, i) => i).filter(i => m.grupos[i].d === 'est' || m.grupos[i].d === 'alb')).map(i => m.grupos[i]);
    const mn = [0, 1, 2].map(i => Math.min.apply(null, gs.map(g => g.bb[0][i]))), mx = [0, 1, 2].map(i => Math.max.apply(null, gs.map(g => g.bb[1][i])));
    const c = v.P((mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2), tam = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2], 3);
    const dir = v.cam.position.clone().sub(v.ctl.target).normalize();
    v.ctl.target.copy(c); v.cam.position.copy(c).add(dir.multiplyScalar(Math.min(Math.max(v.dist(tam) * 0.8 + 6, v.dist(v.tam) * 0.6), 200)));   // nunca dentro del edificio
    v.ctl.update(); v.pedir();
  }

  /* ---------- Paneles ---------- */
  function puntoEstado(e) { return `<i class="mq-pt mq-${e || 'nada'}" aria-hidden="true"></i>`; }
  function estadoConcepto(c, estG, sig) {
    // un concepto toma el estado más «activo» de sus actividades
    const orden = ['atraso', 'curso', 'sigue', 'pend', 'hecho'];
    const es = c.a.map(id => estadoAct(E.ctx.actPorId[id], sig)).filter(Boolean);
    if (!es.length) return c.g.length ? (estG[c.g[0]] || 'pend') : '';
    if (es.every(x => x === 'hecho')) return 'hecho';
    return orden.find(o => es.includes(o)) || 'pend';
  }
  function listaConceptos() {
    const m = M.modelo, q = M.q.trim().toLowerCase(), estG = estadosGrupos();
    const sig = new Set(siguientes(M.modo === 'plan' ? M.fechaPlan : E.ctx.hoy, M.modo !== 'plan').map(a => a.id));
    const sel = M.sel && M.sel.tipo === 'c' ? M.sel.id : null;
    const html = m.partidas.map((p, pi) => {
      const cs = p.conceptos.filter(c => !q || (c.t + ' ' + c.clave + ' ' + c.d).toLowerCase().includes(q));
      if (!cs.length) return '';
      const abierta = q || cs.some(c => c.id === sel) || (M.partAb && M.partAb.has(pi));
      return `<details class="mq-partida"${abierta ? ' open' : ''} ontoggle="mqPartida(${pi},this.open)"><summary>${esc(p.t)} <span class="meta">${cs.length}</span></summary>
        ${cs.map(c => `<button type="button" class="mq-fila${c.id === sel ? ' activa' : ''}${c.g.length ? '' : ' sin'}" onclick="mqElegir('c',${c.id})">${puntoEstado(M.modo === 'final' ? '' : estadoConcepto(c, estG, sig))}<span class="mq-fila-t">${esc(c.t)}<small>${esc(c.clave)}${c.g.length ? '' : ' · sin elemento en la maqueta'}</small></span></button>`).join('')}</details>`;
    }).join('');
    return html || '<p class="vacio">Ningún concepto coincide con la búsqueda.</p>';
  }
  function filaAct(a, e) {
    const sel = M.sel && M.sel.tipo === 'a' && M.sel.id === a.id;
    const tiene = M.modelo.grupos.some(g => g.a === a.id || (g.fa && g.fa.includes(a.id)));
    return `<button type="button" class="mq-fila${sel ? ' activa' : ''}${tiene ? '' : ' sin'}" onclick="mqElegir('a',${a.id})">${puntoEstado(e)}<span class="mq-fila-t">${nombreAct(a)}<small>${fecha(a.inicio)}${a.fin && a.fin !== a.inicio ? ' a ' + fecha(a.fin) : ''}${M.modo !== 'plan' && Number(a.avance) > 0 ? ' · ' + Math.round(a.avance) + ' %' : ''}</small></span></button>`;
  }
  function listaPrograma() {
    const c = E.ctx, ref = M.modo === 'plan' ? M.fechaPlan : c.hoy;
    const sig = new Set(siguientes(ref, M.modo !== 'plan').map(a => a.id));
    const cubos = { atraso: [], curso: [], sigue: [], pend: [], hecho: [] };
    tareasMq().slice().sort((a, b) => String(a.inicio).localeCompare(String(b.inicio))).forEach(a => { const e = (M.modo === 'final' ? 'pend' : estadoAct(a, sig)) || 'pend'; cubos[e].push(a); });
    const bloque = (k, t, abierto) => cubos[k].length ? `<details class="mq-partida"${abierto ? ' open' : ''}><summary>${t} <span class="meta">${cubos[k].length}</span></summary>${cubos[k].map(a => filaAct(a, k)).join('')}</details>` : '';
    if (M.modo === 'final') return bloque('pend', 'Actividades del programa', true);
    return bloque('atraso', 'Atrasadas', true) + bloque('curso', M.modo === 'plan' ? 'En curso ese día' : 'En curso', true) + bloque('sigue', 'Lo que sigue', true) + bloque('pend', 'Después', false) + bloque('hecho', 'Terminadas', false);
  }
  function infoAct(a) {
    const c = E.ctx, e = c.estado[a.id], av = Math.round(Number(a.avance || 0));
    return `<div class="mq-act"><div class="mq-act-n">${nombreAct(a)} ${chipEstado(e)}</div>
      <div class="meta">${fecha(a.inicio)}${a.fin && a.fin !== a.inicio ? ' a ' + fecha(a.fin) : ''} · avance ${av} %</div>
      <div class="bar"><i style="width:${Math.min(100, Math.max(0, av))}%"></i></div>
      <button type="button" class="txt" onclick="irA('act-${a.id}','avance')">Ver en el programa</button></div>`;
  }
  function infoHtml() {
    const s = M.sel, m = M.modelo, c = E.ctx;
    if (!s) return '';
    let titulo = '', sub = '', cuerpo = '';
    if (s.tipo === 'c') {
      const k = m.concepto[s.id]; titulo = k.t; sub = k.clave + ' · ' + k.p;
      const acts = k.a.map(id => c.actPorId[id]).filter(Boolean);
      const fotos = c.fotos.filter(f => f.actividad_id && k.a.includes(f.actividad_id)).sort((x, y) => String(y.fecha || '').localeCompare(String(x.fecha || ''))).slice(0, 4);
      cuerpo = (k.s ? `<p class="mq-frase">${esc(k.s)}</p><details class="mq-tec"><summary>Especificación técnica</summary><p class="mq-desc">${esc(k.d)}</p></details>` : `<p class="mq-desc">${esc(k.d)}</p>`)
        + (fotos.length ? '<h3>Fotos de la obra</h3><div class="mq-fotos">' + fotos.map(miniatura).join('') + '</div>' : '')
        + (k.g.length ? '' : '<p class="meta">Este concepto no tiene un elemento dibujado en la maqueta (son trabajos como pruebas, limpieza o piezas pequeñas).</p>')
        + (k.n === 1 ? '<p class="meta">Este trabajo no está dibujado como una pieza aparte: se resalta el elemento donde se aplica o se instala.</p>' : k.n === 2 ? '<p class="meta">Este trabajo abarca toda la obra.</p>' : '')
        + (acts.length ? '<h3>En el programa de obra</h3>' + acts.map(infoAct).join('') : '<p class="meta">Sin actividad ligada en el programa de obra.</p>');
    } else if (s.tipo === 'a') {
      const a = c.actPorId[s.id]; titulo = a ? a.nombre : ''; sub = 'Actividad del programa';
      const ks = [].concat.apply([], m.partidas.map(p => p.conceptos)).filter(k => k.a.includes(s.id));
      cuerpo = (a ? infoAct(a) : '')
        + (s.grupos.size ? '' : `<p class="meta">${ks.length && ks.every(k => k.n === 2) ? 'Esta actividad abarca toda la obra.' : 'Esta actividad no tiene elementos dibujados en la maqueta.'}</p>`)
        + (ks.length ? '<h3>Conceptos del presupuesto</h3>' + ks.map(k => `<button type="button" class="mq-liga" onclick="mqElegir('c',${k.id})">${esc(k.t)}</button>`).join('') : '');
    } else {
      const g = m.grupos[s.id]; titulo = g.t; sub = (m.niveles.find(n => n.k === g.n) || {}).t || '';
      const a = g.a ? c.actPorId[g.a] : null, ks = m.conceptosDeGrupo[s.id].map(id => m.concepto[id]);
      cuerpo = (a ? '<h3>En el programa de obra</h3>' + infoAct(a) : '<p class="meta">Sin actividad ligada en el programa de obra.</p>')
        + (ks.length ? '<h3>Conceptos del presupuesto</h3>' + ks.map(k => `<button type="button" class="mq-liga" onclick="mqElegir('c',${k.id})">${esc(k.t)}</button>`).join('') : '');
    }
    return `<div class="mq-info-cab"><div><strong>${esc(titulo)}</strong><div class="meta">${esc(sub)}</div></div><button type="button" class="mq-x" onclick="mqElegir(null)" aria-label="Quitar la selección">×</button></div>${cuerpo}`;
  }
  function resumenHtml() {
    const c = E.ctx;
    if (M.modo === 'final') return 'Así queda la obra terminada.';
    if (M.modo === 'plan') return `Según el programa, al ${fecha(M.fechaPlan)} la obra va en <strong>${Math.round(C.planeadoALaFecha(c.acts, M.fechaPlan))} %</strong>.`;
    const sig = siguientes(c.hoy, true);
    return `Avance real <strong>${c.avance} %</strong> · programado a hoy ${Math.round(c.planeado)} %` + (sig.length ? ` · sigue: <button type="button" class="txt" onclick="mqElegir('a',${sig[0].id})">${nombreAct(sig[0])}</button>` : '');
  }
  function repintarPaneles() {
    const l = document.getElementById('mqLista'); if (l && M.modelo) l.innerHTML = M.tab === 'conceptos' ? listaConceptos() : listaPrograma();
    const i = document.getElementById('mqInfo'); if (i) { i.innerHTML = infoHtml(); i.hidden = !M.sel; }
    const r = document.getElementById('mqResumen'); if (r && M.modelo) r.innerHTML = resumenHtml();
    const p = document.getElementById('mqPlan'); if (p) p.hidden = M.modo !== 'plan';
    const f = document.getElementById('mqFecha'); if (f && M.fechaPlan) f.textContent = fecha(M.fechaPlan);
    const bus = document.querySelector('.mq-buscar'); if (bus) bus.hidden = M.tab !== 'conceptos';
    const ley = document.getElementById('mqLeyenda'); if (ley) ley.hidden = M.modo === 'final' && !M.sel;
    document.querySelectorAll('#mqLeyenda [data-ley]').forEach(x => { x.hidden = M.modo === 'final'; });
    document.querySelectorAll('[data-mq-modo]').forEach(b => { const on = b.dataset.mqModo === M.modo; b.classList.toggle('activa', on); b.setAttribute('aria-pressed', String(on)); });
    document.querySelectorAll('[data-mq-tab]').forEach(b => { const on = b.dataset.mqTab === M.tab; b.classList.toggle('activa', on); b.setAttribute('aria-selected', String(on)); });
    document.querySelectorAll('[data-mq-dep]').forEach(b => { const on = b.dataset.mqDep === M.depto; b.classList.toggle('activa', on); b.setAttribute('aria-pressed', String(on)); });
    const nv = document.getElementById('mqNivelesFila'); if (nv) nv.classList.toggle('mq-apagado', !!M.depto);
    document.querySelectorAll('[data-mq-niv]').forEach(b => { const on = M.niveles.has(b.dataset.mqNiv); b.classList.toggle('activa', on); b.setAttribute('aria-pressed', String(on)); });
  }

  /* ---------- Acciones ---------- */
  function mqElegir(tipo, id) {
    const m = M.modelo; if (!m) return;
    if (!tipo || (M.sel && M.sel.tipo === tipo && M.sel.id === id)) M.sel = null;
    else {
      let gs = [];
      if (tipo === 'c') gs = (m.concepto[id] || { g: [] }).g;
      else if (tipo === 'a') gs = m.grupos.map((g, i) => (g.a === id || (g.fa && g.fa.includes(id))) ? i : -1).filter(i => i >= 0);
      else gs = [id];
      M.sel = { tipo, id, grupos: new Set(gs) }; M.depto = null;
      // lo elegido debe verse: se encienden su nivel y su capa
      gs.forEach(i => { M.niveles.add(m.grupos[i].n); M.capas.add(m.grupos[i].d); });
      if (tipo !== 'g' && gs.length) encuadrar(gs);
      document.querySelectorAll('[data-mq-capa]').forEach(x => { x.checked = M.capas.has(x.dataset.mqCapa); });
      window.portalEvento && window.portalEvento('maqueta_elegir', { tipo, id, obra_id: E.obraActual });
    }
    aplicar(); repintarPaneles();
  }
  function mqModo(k) {
    M.modo = k; pausar();
    if (k === 'plan' && !M.fechaPlan) M.fechaPlan = E.ctx.hoy < limites().ini ? limites().ini : (E.ctx.hoy > limites().fin ? limites().fin : E.ctx.hoy);
    const r = document.getElementById('mqRango'); if (r && k === 'plan') r.value = Math.round((utc(M.fechaPlan) - utc(limites().ini)) / DIA);
    aplicar(); repintarPaneles();
  }
  // Aísla un departamento: quita lo que tiene encima (niveles superiores y plafones), pinta su piso y lo mira desde arriba
  function mqDepto(k) {
    const m = M.modelo, v = M.vivo; if (!m) return;
    M.depto = M.depto === k ? null : k; M.sel = null;
    const d = M.depto && m.deptos.find(x => x.k === M.depto);
    if (v && d) {
      const T = M.THREE, c = v.P((d.bb[0][0] + d.bb[1][0]) / 2, (d.bb[0][1] + d.bb[1][1]) / 2, d.z + 1), t = Math.max(d.bb[1][0] - d.bb[0][0], d.bb[1][1] - d.bb[0][1]);
      v.ctl.target.copy(c); v.cam.position.copy(c).add(new T.Vector3(-0.22, 1, 0.34).normalize().multiplyScalar(v.dist(t) * 1.15)); v.ctl.update();
      window.portalEvento && window.portalEvento('maqueta_depto', { depto: k, obra_id: E.obraActual });
    } else if (v) mqVista('todo');
    aplicar(); repintarPaneles();
  }
  function mqTab(k) { M.tab = k; repintarPaneles(); }
  function mqBuscar(v) { M.q = v; const l = document.getElementById('mqLista'); if (l) l.innerHTML = M.tab === 'conceptos' ? listaConceptos() : listaPrograma(); }
  function mqPartida(i, ab) { M.partAb = M.partAb || new Set(); if (ab) M.partAb.add(i); else M.partAb.delete(i); }
  function mqNivel(k) {
    if (k === '*') { const todos = M.modelo.niveles.every(n => M.niveles.has(n.k)); M.niveles = new Set(todos ? [] : M.modelo.niveles.map(n => n.k)); }
    else if (M.niveles.has(k)) M.niveles.delete(k); else M.niveles.add(k);
    aplicar(); repintarPaneles();
  }
  function mqCapa(k, on) { if (on) M.capas.add(k); else M.capas.delete(k); aplicar(); }
  function mqDia(n) { M.fechaPlan = iso(utc(limites().ini) + Number(n) * DIA); aplicar(); repintarPaneles(); }
  function pausar() { if (M.play) { clearInterval(M.play); M.play = null; } const b = document.getElementById('mqPlay'); if (b) { b.textContent = 'Reproducir'; b.setAttribute('aria-pressed', 'false'); } }
  function mqPlay() {
    if (M.play) return pausar();
    const L = limites(), r = document.getElementById('mqRango'), b = document.getElementById('mqPlay');
    if (M.fechaPlan >= L.fin) { M.fechaPlan = L.ini; }
    if (b) { b.textContent = 'Pausar'; b.setAttribute('aria-pressed', 'true'); }
    M.play = setInterval(() => {
      if (!M.vivo) return pausar();
      const d = Math.min(L.dias, Math.round((utc(M.fechaPlan) - utc(L.ini)) / DIA) + 2);
      M.fechaPlan = iso(utc(L.ini) + d * DIA); if (r) r.value = d;
      aplicar(); repintarPaneles();
      if (d >= L.dias) pausar();
    }, 110);
  }
  function mqVista(k) {
    const v = M.vivo; if (!v) return;
    if (k === 'todo') { M.sel = null; M.depto = null; aplicar(); repintarPaneles(); }
    const T = M.THREE, dir = k === 'planta' ? new T.Vector3(0.001, 1, 0.001) : new T.Vector3(-0.95, 0.62, 0.72);
    v.ctl.target.copy(v.centro); v.cam.position.copy(v.centro).add(dir.normalize().multiplyScalar(v.dist(v.tam))); v.ctl.update(); v.pedir();
  }

  /* ---------- Vista ---------- */
  function vistaMaqueta() {
    const c = E.ctx;
    asegurar().then(() => { if (E.seccion !== 'maqueta') return; if (M.error || !M.modelo) { const x = document.getElementById('mqCarga'); if (x) x.textContent = M.error || 'No se pudo abrir la maqueta.'; return; } pintarControles(); montar(); repintarPaneles(); });
    const L = limites();
    return `<div class="card mq">
      <h2>Maqueta 3D de tu obra</h2>
      ${E.previa ? '<p class="mq-previa">Vista previa: tu cliente todavía no ve esta sección.</p>' : ''}
      <p class="meta-linea" id="mqResumen">Elige un concepto o una actividad para verlo resaltado en la maqueta.</p>
      <div class="mq-barra">
        <div class="mq-fila-ctl"><span class="mq-rotulo" id="mqRotVer">Ver</span><div class="mq-grupo" role="group" aria-labelledby="mqRotVer">
          <button type="button" class="pill" data-mq-modo="final" onclick="mqModo('final')">Obra terminada</button>
          <button type="button" class="pill" data-mq-modo="real" onclick="mqModo('real')">Avance real</button>
          <button type="button" class="pill" data-mq-modo="plan" onclick="mqModo('plan')">Programado</button>
        </div></div>
        <div class="mq-fila-ctl" id="mqNivelesFila"><span class="mq-rotulo" id="mqRotNiv">Niveles</span><div class="mq-grupo" id="mqNiveles" role="group" aria-labelledby="mqRotNiv"></div>
          <details class="mq-capas"><summary class="pill">Capas</summary><div class="mq-capas-caja" id="mqCapas"></div></details></div>
        <div class="mq-fila-ctl" id="mqDeptosFila" hidden><span class="mq-rotulo" id="mqRotDep">Departamentos</span><div class="mq-grupo" id="mqDeptos" role="group" aria-labelledby="mqRotDep"></div></div>
      </div>
      <div class="mq-cuerpo">
        <div class="mq-visor">
          <canvas id="mqCanvas" aria-label="Maqueta 3D de la obra. Arrastra para girarla."></canvas>
          <div class="mq-carga" id="mqCarga">Cargando la maqueta…</div>
          <div class="mq-vistas"><button type="button" class="pill" onclick="mqVista('todo')">Ver todo</button><button type="button" class="pill" onclick="mqVista('planta')">Desde arriba</button></div>
          <div class="mq-rotulos" id="mqRotulos" aria-hidden="true"></div>
          <div class="mq-norte" title="Norte" aria-hidden="true"><span id="mqNorte"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 2l5 12h-10z" fill="currentColor"/><path d="M12 22l-5-8h10z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></span><b>N</b></div>
          <details class="mq-leyenda" id="mqLeyenda" open><summary>Colores</summary>${LEYENDA.map(l => `<span data-ley><i style="background:${l[2]}"></i>${l[1]}</span>`).join('')}<span><i style="background:${COLOR.sel}"></i>Lo que elegiste</span></details>
          <div class="mq-plan" id="mqPlan" hidden>
            <button type="button" class="pill" id="mqPlay" aria-pressed="false" onclick="mqPlay()">Reproducir</button>
            <input type="range" id="mqRango" min="0" max="${L.dias}" step="1" value="0" aria-label="Fecha del programa" oninput="mqDia(this.value)">
            <strong id="mqFecha"></strong>
          </div>
        </div>
        <aside class="mq-panel">
          <div class="mq-info" id="mqInfo" hidden></div>
          <div class="mq-tabs" role="tablist"><button type="button" role="tab" class="pill" data-mq-tab="conceptos" onclick="mqTab('conceptos')">Conceptos</button><button type="button" role="tab" class="pill" data-mq-tab="programa" onclick="mqTab('programa')">Programa</button></div>
          <input type="text" class="mq-buscar" placeholder="Buscar un concepto" aria-label="Buscar un concepto" value="${esc(M.q)}" oninput="mqBuscar(this.value)">
          <div class="mq-lista" id="mqLista"><p class="vacio">Cargando…</p></div>
        </aside>
      </div>
      <p class="mq-ayuda">Arrastra para girar, usa la rueda o pellizca para acercar y toca un elemento para saber qué es. Elige un departamento para verlo por dentro. La maqueta es una representación del proyecto; pueden existir diferencias menores con lo construido.</p>
    </div>`;
  }
  function pintarControles() {
    const m = M.modelo, n = document.getElementById('mqNiveles'), cp = document.getElementById('mqCapas');
    if (n) n.innerHTML = m.niveles.map(x => `<button type="button" class="pill" data-mq-niv="${esc(x.k)}" onclick="mqNivel('${esc(x.k)}')">${esc(x.t)}</button>`).join('');
    const dp = document.getElementById('mqDeptos'), df = document.getElementById('mqDeptosFila');
    if (dp && m.deptos.length) { df.hidden = false; dp.innerHTML = m.deptos.map(d => `<button type="button" class="pill" data-mq-dep="${esc(d.k)}" onclick="mqDepto('${esc(d.k)}')" title="${esc((m.niveles.find(n => n.k === d.n) || {}).t || '')}">${esc(d.t)}</button>`).join(''); }
    const ley = document.getElementById('mqLeyenda'); if (ley && window.matchMedia('(max-width:559px)').matches) ley.open = false;
    const usadas = new Set(m.grupos.map(g => g.d));
    if (cp) cp.innerHTML = m.disciplinas.filter(d => usadas.has(d.k)).map(d => `<label><input type="checkbox" data-mq-capa="${esc(d.k)}" ${M.capas.has(d.k) ? 'checked' : ''} onchange="mqCapa('${esc(d.k)}',this.checked)"> ${esc(d.t)}</label>`).join('');
  }

  V.maqueta = vistaMaqueta;
  window.PortalMaqueta = M;   // para las pruebas de humo
  Object.assign(window, { mqDepto, mqElegir, mqModo, mqTab, mqBuscar, mqPartida, mqNivel, mqCapa, mqDia, mqPlay, mqVista });
})();
