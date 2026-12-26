// Cinghia 1 sullo scheletro: dove si trova un treno, adesso o in un altro istante, sulle linee disegnate da Blender.
// Codice puro (niente disco, niente rete): lo possono usare il Worker, la pagina e le prove, con lo stesso risultato.
//
// Dalla foto di un tabellone si sa, per ogni treno: l'orario di partenza da quella stazione, il ritardo scritto da RFI
// e le fermate successive con l'orario di arrivo (src/lettore.js). L'orario del treno è quello, spostato del ritardo
// (RFI scrive i ritardi solo da 5 minuti in su: sotto, il treno conta in orario). Tra due fermate il treno sta sul
// percorso dello scheletro che le unisce (il più corto sulle linee disegnate: un diretto che salta le stazioni corre
// sui binari di quelle, non in linea d'aria), alla frazione di strada pari alla frazione di tempo passata.
// Le fermate che non hanno posizione sullo scheletro si saltano: si va dalla precedente alla successiva che ce l'ha,
// ma solo se la strada sullo scheletro si fa nel tempo scritto sotto i 300 km/h (massima dell'alta velocità): se no la
// posizione è "tratto non noto", dichiarata. Prima il treno girava attorno alla rete (Magliano-Vicoforte per 220 km
// invece di 12,6, a 1.000 km/h: misurato il 18/12/2026).
//
// Lo scheletro è scena/anteprima/scheletro.json (scena/costruisci.py): stesse coordinate del modello .glb. I nodi hanno
// l'identità dell'anagrafe (src/anagrafe.js): nodoDi passa da un nome scritto, risolto per quel treno, al nodo.

// Gira uguale in Node (require), nei Worker e nel telefono (self.Posizioni): la pagina 3D muove i treni con questo.
(function (radice, fabbrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabbrica();
  else radice.Posizioni = fabbrica();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const V_MAX = 300;                                         // km/h, massima dell'alta velocità italiana

// lo scheletro come grafo: i collegamenti sono i tratti delle linee e le scorciatoie, lunghi quanto sono sul disegno
function grafo(scheletro) {
  const nodi = scheletro.nodi, indice = new Map();
  nodi.forEach((n, i) => { if (n.id) indice.set(n.id, i); if (!indice.has(n.nome)) indice.set(n.nome, i); });
  const adiac = nodi.map(() => []);
  const dist = (a, b) => Math.hypot(nodi[a].p[0] - nodi[b].p[0], nodi[a].p[2] - nodi[b].p[2]);
  const lega = (a, b) => { if (a === b) return; const w = dist(a, b); adiac[a].push([b, w]); adiac[b].push([a, w]); };
  for (const l of scheletro.linee || []) for (let i = 1; i < l.length; i++) lega(l[i - 1], l[i]);
  for (const [a, b] of scheletro.scorciatoie || []) lega(a, b);
  return { nodi, indice, adiac, memo: new Map() };
}

// il percorso più corto tra due nodi sulle linee dello scheletro: nodi attraversati e strada fatta a ogni nodo
function percorso(g, a, b) {
  const k = a < b ? `${a}|${b}` : `${b}|${a}`;
  if (!g.memo.has(k)) {
    const d = new Map([[a, 0]]), prec = new Map(), fatti = new Set();
    const coda = [[0, a]];
    while (coda.length) {
      let m = 0; for (let i = 1; i < coda.length; i++) if (coda[i][0] < coda[m][0]) m = i;
      const [du, u] = coda.splice(m, 1)[0];
      if (fatti.has(u)) continue; fatti.add(u);
      if (u === b) break;
      for (const [v, w] of g.adiac[u]) if (!d.has(v) || du + w < d.get(v)) { d.set(v, du + w); prec.set(v, u); coda.push([du + w, v]); }
    }
    if (!d.has(b)) g.memo.set(k, null);
    else { const nodi = [b]; while (nodi[nodi.length - 1] !== a) nodi.push(prec.get(nodi[nodi.length - 1])); nodi.reverse(); g.memo.set(k, nodi); }
  }
  const p = g.memo.get(k);
  if (!p) return null;
  const nodi = p[0] === a ? p : [...p].reverse();
  const strada = [0];
  for (let i = 1; i < nodi.length; i++) strada.push(strada[i - 1] + Math.hypot(g.nodi[nodi[i]].p[0] - g.nodi[nodi[i - 1]].p[0], g.nodi[nodi[i]].p[2] - g.nodi[nodi[i - 1]].p[2]));
  return { nodi, strada };
}

// l'orario di un treno da una foto: [{ nome, nodo (indice sullo scheletro o -1), minuto }] in minuti dalla mezzanotte
// del giorno della foto (oltre 1440 = dopo la mezzanotte). minutoFoto: il minuto in cui è stata fatta la foto.
// nodoDi: nome scritto dal treno -> indice sullo scheletro (nome uguale o abbreviazione provata), -1 se non c'è.
// nodoStazione: il nodo della stazione del tabellone, se si conosce già (la sua identità RFI è certa)
function orario({ stazione, t, r, f }, minutoFoto, nodoDi, nodoStazione) {
  const ritardo = typeof r === 'number' && r > 0 ? r : 0;
  let partenza = t;
  if (partenza < minutoFoto - 180) partenza += 1440;         // foto prima di mezzanotte, partenza dopo
  const out = [{ nome: stazione, nodo: nodoStazione !== undefined ? nodoStazione : nodoDi(stazione), minuto: partenza + ritardo }];
  // le fermate sono in ordine di percorso: un orario minore del precedente vuol dire che è passata la mezzanotte
  let prec = partenza;
  for (const [nome, min] of f || []) {
    if (typeof min !== 'number') continue;
    let ass = min + Math.floor(prec / 1440) * 1440;
    while (ass < prec) ass += 1440;
    prec = ass;
    out.push({ nome, nodo: nodoDi(nome), minuto: ass + ritardo });
  }
  return out;
}

// dove sta il treno al minuto T (stessa scala dell'orario):
//   prima della partenza: alla stazione della foto; dopo l'ultima fermata: arrivato;
//   in mezzo: tra le due fermate sullo scheletro, alla frazione di strada pari alla frazione di tempo.
function posizione(g, ora, T) {
  const su = ora.filter(x => x.nodo >= 0);
  if (!su.length) return { stato: 'fuori scheletro' };
  if (T <= su[0].minuto) return { stato: 'in stazione', nodo: su[0].nodo, p: g.nodi[su[0].nodo].p };
  const ultimo = su[su.length - 1];
  if (T >= ultimo.minuto) return { stato: 'arrivato', nodo: ultimo.nodo, p: g.nodi[ultimo.nodo].p };
  let i = 0; while (su[i + 1].minuto <= T) i++;
  const A = su[i], B = su[i + 1];
  const c = percorso(g, A.nodo, B.nodo);
  if (!c) return { stato: 'tratto non sullo scheletro', da: A.nodo, a: B.nodo };
  // due fermate che sullo scheletro sono la stessa stazione (scritta con due nomi: "S CANDIDO", "S CANDIDO INNICHEN")
  if (c.nodi.length < 2) return { stato: 'in viaggio', da: A.nodo, a: B.nodo, frazione: 1, p: g.nodi[A.nodo].p };
  const totale = c.strada[c.strada.length - 1];
  // la strada si fa nel tempo scritto? (1 unità = 10 km)
  if (!(B.minuto > A.minuto) || 10 * totale > V_MAX * (B.minuto - A.minuto) / 60) return { stato: 'tratto non noto', da: A.nodo, a: B.nodo };
  const frazione = (T - A.minuto) / (B.minuto - A.minuto), s = frazione * totale;
  let j = 0; while (j < c.strada.length - 2 && c.strada[j + 1] < s) j++;
  const tratto = c.strada[j + 1] - c.strada[j], q = tratto > 0 ? (s - c.strada[j]) / tratto : 0;
  const P = g.nodi[c.nodi[j]].p, Q = g.nodi[c.nodi[j + 1]].p;
  return { stato: 'in viaggio', da: A.nodo, a: B.nodo, frazione, p: [P[0] + (Q[0] - P[0]) * q, P[1], P[2] + (Q[2] - P[2]) * q] };
}

// distanza sul disegno in km (1 unità = 10 km, src/scheletro.js)
const km = (p, q) => 10 * Math.hypot(p[0] - q[0], p[2] - q[2]);

return { grafo, percorso, orario, posizione, km };
});
