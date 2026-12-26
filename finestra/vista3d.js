// Vista 3D della ricerca: lo scheletro fatto da Blender (scheletro.rs1, sigillato con la foto della rete) disegnato nel
// telefono, e sopra i treni della tratta cercata in movimento. Le posizioni le calcola lo stesso codice della cinghia 1
// (posizioni.js) sulle stesse coordinate di Blender: x verso est, y in su, z verso sud, 1 unità = 10 km.
// Si ricalcolano ogni secondo dall'ultima foto di ogni treno: niente si accumula, niente da recuperare.
// Nessuna libreria esterna: proiezione e disegno qui, su una tela 2D.
//   trascinare = spostare la mappa; rotella o due dita = avvicinare; tasto destro, Maiusc o due dita = ruotare e inclinare

(function (radice) {
  'use strict';
  const P = radice.Posizioni;
  let G = null, NODO = {}, tela = null, ctx = null, treni = [], fermate = [], cam = null, timer = null, nota = null, dpr = 1;

  function prepara(dati) {
    G = P.grafo(dati.scheletro);
    G.linee = dati.scheletro.linee; G.scorciatoie = dati.scheletro.scorciatoie || [];
    NODO = dati.nodoPerNome || {};
  }
  const nodoDi = nome => (NODO[nome] !== undefined ? NODO[nome] : -1);

  // camera: centro sul terreno, scala (pixel per unità), rotazione (yaw) e inclinazione (pitch)
  function proietta(p) {
    const vx = p[0] - cam.cx, vz = p[2] - cam.cz, y = p[1] || 0;
    const c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
    const x1 = vx * c - vz * s, z1 = vx * s + vz * c;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const ys = z1 * cp - y * sp * 8;                       // le quote di Blender sono piccole: si esagerano un poco
    const prof = 60 - z1 * sp;                             // più lontano chi sta in alto sullo schermo
    const f = 60 / Math.max(10, prof);
    return [tela.width / 2 + cam.s * x1 * f, tela.height / 2 + cam.s * ys * f];
  }

  function adatta(nodi) {
    const pts = nodi.filter(n => n >= 0).map(n => G.nodi[n].p);
    if (!pts.length) pts.push([0, 0, 0]);
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[2]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const ampio = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 4);
    cam = { cx, cz, s: Math.min(tela.width, tela.height) / (ampio * 1.6), yaw: 0, pitch: 0.55 };
  }

  const colore = t => (t.cancellato ? '#b3261e' : t.ritardo >= 5 ? '#8a5a00' : '#1f6b3a');
  const minutiRoma = () => { const [h, m] = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':').map(Number); return h * 60 + m; };
  const oggiRoma = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
  const giorni = (da, a) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(da + 'T12:00:00Z')) / 86400000);

  // l'orario sullo scheletro, con lo stesso codice della cinghia 1: si parte dall'origine del percorso, ore come le scrive RFI
  function orarioTreno(t) {
    const r = t.route, base = r[0][1] - (r[0][1] % 1440);
    const ora = P.orario({ stazione: r[0][0], t: r[0][1] % 1440, r: t.ritardo, f: r.slice(1).map(([n, m]) => [n, m % 1440]) }, r[0][1] % 1440, nodoDi);
    return { ora, base };
  }

  function disegna() {
    if (!tela || !G || !cam) return;                       // la camera si mette quando arriva la tratta
    const W = tela.width, H = tela.height;
    ctx.clearRect(0, 0, W, H);
    ctx.lineWidth = dpr; ctx.strokeStyle = '#b9b5ab';
    for (const l of G.linee) { ctx.beginPath(); l.forEach((n, i) => { const [x, y] = proietta(G.nodi[n].p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); }
    ctx.setLineDash([3 * dpr, 4 * dpr]); ctx.strokeStyle = '#dedad2';
    for (const [a, b] of G.scorciatoie) { const [x1, y1] = proietta(G.nodi[a].p), [x2, y2] = proietta(G.nodi[b].p); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.font = `${13 * dpr}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    for (const f of fermate) {
      if (f.nodo < 0) continue;
      const [x, y] = proietta(G.nodi[f.nodo].p);
      ctx.fillStyle = '#1d1d1b'; ctx.beginPath(); ctx.arc(x, y, 4 * dpr, 0, 7); ctx.fill();
      ctx.fillText(f.nome, x + 7 * dpr, y - 6 * dpr);
    }
    const T0 = minutiRoma() + (Date.now() / 1000 % 60) / 60, oggi = oggiRoma();
    let inViaggio = 0, inStazione = 0, fuori = 0;
    for (const t of treni) {
      const T = T0 + giorni(t.corsa, oggi) * 1440 - t.base;
      const p = P.posizione(G, t.ora, T);
      if (p.stato === 'in viaggio') inViaggio++; else if (p.stato === 'in stazione') inStazione++;
      else { if (p.stato !== 'arrivato') fuori++; continue; }
      if (!p.p) continue;
      const [x, y] = proietta(p.p);
      ctx.fillStyle = colore(t); ctx.beginPath(); ctx.arc(x, y, (p.stato === 'in viaggio' ? 6 : 4) * dpr, 0, 7); ctx.fill();
      if (p.stato === 'in viaggio') { ctx.fillStyle = '#1d1d1b'; ctx.fillText(t.n, x + 9 * dpr, y + 4 * dpr); }
    }
    if (nota) nota.textContent = `Sulla mappa: ${inViaggio} treni in viaggio e ${inStazione} in stazione di questa tratta, ricalcolati ogni secondo ` +
      `dall'ultima foto e dal ritardo scritto da RFI${fuori ? `; ${fuori} con un tratto che lo scheletro non ha` : ''}.`;
  }

  // trascinare, avvicinare, ruotare: mouse e dita
  function comandi() {
    const dita = new Map(); let ultimo = null, distanza = null, angolo = null;
    tela.addEventListener('contextmenu', e => e.preventDefault());
    tela.addEventListener('pointerdown', e => { tela.setPointerCapture(e.pointerId); dita.set(e.pointerId, [e.clientX, e.clientY, e.button === 2 || e.shiftKey]); ultimo = [e.clientX, e.clientY]; });
    const fine = e => { dita.delete(e.pointerId); distanza = angolo = null; ultimo = dita.size ? [...dita.values()][0].slice(0, 2) : null; };
    tela.addEventListener('pointerup', fine); tela.addEventListener('pointercancel', fine);
    tela.addEventListener('pointermove', e => {
      if (!dita.has(e.pointerId)) return;
      const d = dita.get(e.pointerId); d[0] = e.clientX; d[1] = e.clientY;
      if (dita.size === 2) {
        const [a, b] = [...dita.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (distanza) { cam.s *= dist / distanza; cam.yaw += ang - angolo; }
        distanza = dist; angolo = ang;
      } else if (ultimo) {
        const dx = e.clientX - ultimo[0], dy = e.clientY - ultimo[1];
        if (d[2]) { cam.yaw += dx * 0.01; cam.pitch = Math.max(0, Math.min(1.2, cam.pitch + dy * 0.01)); }
        else { const c = Math.cos(cam.yaw), s = Math.sin(cam.yaw), k = (tela.width / tela.clientWidth) / cam.s;
          cam.cx -= (dx * c + dy * s / Math.max(0.3, Math.cos(cam.pitch))) * k; cam.cz -= (-dx * s + dy * c / Math.max(0.3, Math.cos(cam.pitch))) * k; }
        ultimo = [e.clientX, e.clientY];
      }
      requestAnimationFrame(disegna);
    });
    tela.addEventListener('wheel', e => { e.preventDefault(); cam.s *= Math.exp(-e.deltaY * 0.0015); requestAnimationFrame(disegna); }, { passive: false });
  }

  // mostra la tratta: treni [{ n, route: [[nome, minuto della corsa]], corsa, ritardo, cancellato }], fermate [{ nome, mostra }]
  function mostra(sezione, elencoTreni, elencoFermate) {
    if (!G) return;
    if (!tela) {
      tela = sezione.querySelector('canvas'); ctx = tela.getContext('2d'); nota = sezione.querySelector('.nota-mappa');
      const misura = () => { const r = tela.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); tela.width = Math.round(r.width * dpr); tela.height = Math.round(r.height * dpr); disegna(); };
      window.addEventListener('resize', misura); sezione.hidden = false; misura(); comandi();
    }
    sezione.hidden = false;
    treni = elencoTreni.filter(t => t.route && t.route.length).map(t => ({ ...t, ...orarioTreno(t) }));
    fermate = elencoFermate.map(f => ({ nome: f.mostra, nodo: nodoDi(f.nome) }));
    adatta(fermate.map(f => f.nodo));
    disegna();
    clearInterval(timer); timer = setInterval(disegna, 1000);
  }

  radice.Vista3D = { prepara, mostra, pronta: () => !!G };
})(self);
