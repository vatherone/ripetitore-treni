// Pacco: un file con N secchi, ciascuno un messaggio sigillato e firmato (src/sigillo.js). Per lo stato dei treni e
// lo storico, che cambiano spesso e si pubblicano in UN file: chi scarica il pacco ha tutti i secchi, ma ne apre solo
// quelli di cui la porta gli dà la chiave (i secchi dei treni o delle stazioni che sta guardando, mescolati con altri).
//
// Formato "RP1": "RP1" | formato (1) | lunghezza intestazione (2) | intestazione JSON {tipo, serie, secchi}
//                | per ogni secchio: lunghezza (4) | messaggio RS1 con intestazione {tipo, serie, secchio, secchi}
// L'intestazione del pacco non è firmata: ogni secchio lo è, e chi legge controlla che tipo, serie e numero del
// secchio scritti DENTRO la firma siano quelli attesi. Anche QUANTI sono è dentro la firma: senza, chi toglie dei secchi e
// riscrive l'intestazione del pacco toglierebbe dei treni di nascosto (trovato il 29/12/2026 dalla sessione rendering).

(function (radice, fabbrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabbrica(require('./sigillo'));
  else radice.Pacco = fabbrica(radice.Sigillo);
})(typeof self !== 'undefined' ? self : this, function (Sigillo) {
  'use strict';
  const MAGIA = [0x52, 0x50, 0x31];            // "RP1"

  /** secchio di una chiave (numero del treno, nome della stazione): FNV-1a a 32 bit, modulo n */
  function secchio(chiave, n) {
    let h = 0x811c9dc5;
    for (const c of new TextEncoder().encode(String(chiave))) { h ^= c; h = Math.imul(h, 0x01000193) >>> 0; }
    return h % n;
  }

  /** testo CSV (prima riga = intestazione) -> pacco. colonna: indice della colonna che decide il secchio */
  async function impacchetta(testo, { tipo, serie, secchi, colonna, ...opzSigillo }) {
    const [testa, ...righe] = testo.replace(/\n$/, '').split('\n');
    const gruppi = Array.from({ length: secchi }, () => []);
    for (const r of righe) if (r) gruppi[secchio(r.split(',')[colonna], secchi)].push(r);
    const messaggi = [];
    for (let i = 0; i < secchi; i++) {
      messaggi.push(await Sigillo.sigilla([testa, ...gruppi[i]].join('\n') + '\n', { ...opzSigillo, intestazione: { tipo, serie, secchio: i, secchi } }));
    }
    const int = new TextEncoder().encode(JSON.stringify({ tipo, serie, secchi }));
    const parti = [Uint8Array.from([...MAGIA, 1, int.length >> 8, int.length & 255]), int];
    for (const m of messaggi) parti.push(Uint8Array.from([m.length >>> 24 & 255, m.length >>> 16 & 255, m.length >>> 8 & 255, m.length & 255]), m);
    const out = new Uint8Array(parti.reduce((n, p) => n + p.length, 0));
    let k = 0; for (const p of parti) { out.set(p, k); k += p.length; }
    return out;
  }

  /** pacco -> { intestazione, messaggi: [Uint8Array RS1 per secchio] }. Non verifica: lo fa Sigillo.leggi su ogni secchio. */
  function spacchetta(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b.length < 6 || b[0] !== MAGIA[0] || b[1] !== MAGIA[1] || b[2] !== MAGIA[2] || b[3] !== 1) throw new Error('non è un pacco');
    const li = b[4] << 8 | b[5];
    const intestazione = JSON.parse(new TextDecoder().decode(b.subarray(6, 6 + li)));
    const messaggi = [];
    let i = 6 + li;
    while (i < b.length) {
      if (i + 4 > b.length) throw new Error('pacco tronco');
      const l = (b[i] << 24 >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
      if (i + 4 + l > b.length) throw new Error('pacco tronco');
      messaggi.push(b.subarray(i + 4, i + 4 + l)); i += 4 + l;
    }
    if (messaggi.length !== intestazione.secchi) throw new Error('pacco incompleto');
    return { intestazione, messaggi };
  }

  return { secchio, impacchetta, spacchetta };
});
