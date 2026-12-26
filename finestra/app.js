// Strato dell'uscita: la cartina arriva in messaggi sigillati e firmati (sigillo.js). La pagina verifica la firma di
// ogni messaggio, poi chiede alla porta le chiavi dei fogli che servono MESCOLATI con fogli a caso (anche l'ordine in
// cui scarica è mescolato): né la porta né chi serve i file sanno quale tratta cerchi. Un messaggio che non passa la
// firma non si mostra mai. config.js (scritto da src/prepara-finestra.js) dà gli indirizzi e le chiavi pubbliche.
const C = self.CONFIG, BASE = C.BASE;
const norm = s => String(s).toUpperCase().replace(/[’'`]+/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
// come src/nomi.js: senza accenti, così "Alì" e "ALI'" si trovano uguali
const senzaAccenti = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const normNome = s => norm(senzaAccenti(s));
const titolo = s => s.toLowerCase().replace(/(^|[\s\-\/])([a-zà-ü])/g, (m, a, b) => a + b.toUpperCase());
const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
const minuti = (s, g = 0) => { const [h, m] = s.split(':').map(Number); return h * 60 + m + g * 1440; };
const adessoRoma = () => minuti(new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()));
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function testo(percorso) {
  const r = await fetch(BASE + percorso, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  return r.text();
}
async function binario(percorso) {
  const r = await fetch(BASE + percorso, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  return new Uint8Array(await r.arrayBuffer());
}

// un problema da dire così com'è a chi cerca
class Fermo extends Error {}
const caso = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const mescola = a => { for (let i = a.length - 1; i > 0; i--) { const j = caso(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
let FIRME = null, SERIE = null;
const firme = () => FIRME = FIRME || (async () => {
  const o = {};
  try { for (const [id, b] of Object.entries(C.CHIAVI.firme)) o[id] = await Sigillo.importaFirmaPubblica(b); }
  catch { throw new Fermo('Questo browser non sa verificare le nostre firme (Ed25519): aggiornalo per usare la pagina.'); }
  return o;
})();

// scarica e verifica i messaggi (in ordine mescolato); se uno non passa la firma o non è quello chiesto, niente si mostra
async function leggiSigillati(voci) {
  const f = await firme();
  const out = new Array(voci.length);
  await Promise.all(mescola(voci.map((_, i) => i)).map(async i => {
    let l;
    try { l = await Sigillo.leggi(await binario(voci[i].percorso), f); }
    catch (e) { throw new Fermo(/rifiutato/.test(e.message) ? 'Dati non verificati: non mostrati.' : 'Dati non raggiungibili: riprova tra poco.'); }
    const h = l.intestazione;
    if (h.serie !== SERIE || h.tipo !== voci[i].tipo || (voci[i].id && h.id !== voci[i].id)) throw new Fermo('Dati non verificati: non mostrati.');
    out[i] = l;
  }));
  return out;
}
// chiede alla porta le chiavi dei messaggi letti, in ordine mescolato
async function chiavi(letti) {
  const ordine = mescola(letti.map((_, i) => i));
  let r;
  try { r = await fetch(`${C.PORTA}/chiavi`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chiavi: ordine.map(i => `${letti[i].idPorta}.${Sigillo.aBase64(letti[i].avvolta)}`) }) }); }
  catch { throw new Fermo('La porta delle chiavi non risponde: riprova tra poco.'); }
  if (r.status === 429) { const j = await r.json().catch(() => ({})); throw new Fermo(`Troppe ricerche da questo indirizzo: riprova tra ${Math.max(1, Math.ceil((j.attesa || 60) / 60))} minuti.`); }
  if (!r.ok) throw new Fermo('La porta delle chiavi non risponde: riprova tra poco.');
  const k = (await r.json()).chiavi, out = new Array(letti.length);
  ordine.forEach((i, j) => { out[i] = k[j]; });
  if (out.some(x => !x)) throw new Fermo('Dati non verificati: non mostrati.');
  return out;
}
function csv(t) {
  const [testa, ...righe] = t.trim().split('\n');
  const k = testa.split(',');
  return righe.filter(Boolean).map(r => { const v = r.split(','); const o = {}; k.forEach((c, i) => o[c] = v[i] ?? ''); return o; });
}
const giorniTra = (da, a) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(da + 'T12:00:00Z')) / 86400000);
// percorso: NOME@HH:MM, con @AAAA-MM-GG in coda se la fermata cade in un giorno diverso da quello della corsa
function percorso(p, corsa) {
  return p.split(';').filter(Boolean).map(x => { const [n, o, d] = x.split('@'); return [n, minuti(o, d ? giorniTra(corsa, d) : 0)]; });
}
function daFoglio(t) {
  const m = new Map();
  for (const r of csv(t)) m.set(r.treno, { n: r.treno, c: r.compagnia, k: r.categoria, verso: r.verso, t: minuti(r.ora, giorniTra(r.data_corsa, r.data)), route: percorso(r.percorso, r.data_corsa), corsa: r.data_corsa });
  return m;
}
// i fogli di A e di B, chiesti insieme a C.ESCHE fogli a caso; si aprono solo i due veri
async function fogli(A, B) {
  const veri = [A, B].map(n => (NOMI.get(n) || {}).file);
  if (veri.some(x => !x)) return veri.map(x => x ? true : null);
  const altri = [...new Set([...NOMI.values()].map(n => n.file))].filter(x => x && !veri.includes(x));
  const esche = [];
  while (esche.length < C.ESCHE && altri.length) esche.push(altri.splice(caso(altri.length), 1)[0]);
  const voci = [...veri, ...esche].map(id => ({ tipo: 'foglio', id, percorso: `uscita/cartina/${SERIE}/${id}.rs1` }));
  const letti = await leggiSigillati(voci);
  const k = await chiavi(letti);
  return Promise.all([0, 1].map(async i => daFoglio(await Sigillo.apri(letti[i], k[i]))));
}

let STATO = new Map(), STORICO = new Map();
// stato e storico arrivano in pacchi da 64 secchi sigillati (pacco.js): si aprono solo i secchi dei treni e delle
// stazioni di cambio che si mostrano, mescolati con secchi a caso fino a 16 chiavi per richiesta
const SECCHI = 64, PER_RICHIESTA = 16;
let PACCHI = { stato: null, storico: null }, APERTI = { stato: new Set(), storico: new Set() };
async function apriSecchi(richiesti) {
  const f = await firme(), out = [];
  for (const { tipo, i } of richiesti) {
    const p = PACCHI[tipo];
    let l;
    try { l = await Sigillo.leggi(p.messaggi[i], f); } catch { throw new Fermo('Dati non verificati: non mostrati.'); }
    const h = l.intestazione;
    if (h.tipo !== tipo || h.serie !== p.intestazione.serie || h.secchio !== i) throw new Fermo('Dati non verificati: non mostrati.');
    out.push(l);
  }
  return out;
}
// i secchi che servono a queste opzioni (in ordine di partenza), poi richieste da 16 con secchi a caso; al massimo 4
// (misurato: Roma Termini -> Napoli Centrale per il resto del giorno ha 46 treni in 39 secchi + 1 di storico)
async function caricaStato(opzioni) {
  const servono = [];
  const aggiungi = (tipo, chiave) => { if (!PACCHI[tipo]) return; const i = Pacco.secchio(chiave, SECCHI);
    if (!APERTI[tipo].has(i) && !servono.some(x => x.tipo === tipo && x.i === i)) servono.push({ tipo, i }); };
  for (const o of opzioni) { for (const t of o.tratti) aggiungi('stato', t.n); if (o.cambio) aggiungi('storico', o.cambio); }
  for (let r = 0; r < 4 && servono.length; r++) {
    const veri = servono.splice(0, PER_RICHIESTA - 4);
    const tutti = [...veri];
    while (tutti.length < PER_RICHIESTA) {
      const tipo = PACCHI.storico && caso(4) === 0 ? 'storico' : 'stato', i = caso(SECCHI);
      if (PACCHI[tipo] && !tutti.some(x => x.tipo === tipo && x.i === i)) tutti.push({ tipo, i });
    }
    const letti = await apriSecchi(tutti), k = await chiavi(letti);
    for (let j = 0; j < veri.length; j++) {
      const { tipo, i } = veri[j];
      for (const r of csv(await Sigillo.apri(letti[j], k[j]))) (tipo === 'stato' ? STATO.set(r.treno, r) : STORICO.set(r.stazione, r));
      APERTI[tipo].add(i);
    }
  }
}
// la vista 3D (vista3d.js): lo scheletro di Blender arriva sigillato con la foto della rete, una volta per apertura
let SCHELETRO = null;
function caricaScheletro() {
  if (!SCHELETRO) SCHELETRO = (async () => {
    const letti = await leggiSigillati([{ tipo: 'scheletro', percorso: `uscita/cartina/${SERIE}/scheletro.rs1` }]);
    Vista3D.prepara(JSON.parse(await Sigillo.apri(letti[0], (await chiavi(letti))[0])));
  })().catch(e => { SCHELETRO = null; throw e; });
  return SCHELETRO;
}
// sulla mappa: i treni delle prossime opzioni non ancora arrivate (al massimo 12), le stazioni di partenza, arrivo e cambio
async function mostraMappa(opzioni, A, B) {
  try { await caricaScheletro(); } catch { $('mappa').hidden = true; return; }
  const adesso = adessoRoma(), treni = new Map(), cambi = new Set();
  for (const o of opzioni.filter(o => o.arriva + ritardo(o.tratti[o.tratti.length - 1].n) >= adesso).slice(0, 12)) {
    if (o.cambio) cambi.add(o.cambio);
    for (const t of o.tratti) if (!treni.has(t.n)) treni.set(t.n, { n: t.n, route: t.route, corsa: t.corsa, ritardo: ritardo(t.n), cancellato: cancellato(t.n) });
  }
  Vista3D.mostra($('mappa'), [...treni.values()], [A, B, ...cambi].map(nome => ({ nome, mostra: mostra(nome) })));
}
const statoCaricato = n => !PACCHI.stato || APERTI.stato.has(Pacco.secchio(n, SECCHI));
// NOMI: nome della cartina -> voce di cartina/nomi.json; CERCABILI: le stazioni che si possono scegliere
let NOMI = new Map(), ANCHE = new Map(), CERCABILI = [];
// il nome da mostrare: per intero se la cartina lo conosce (anche dall'abbreviazione già provata), altrimenti come lo scrive RFI
const mostra = nome => { const k = norm(nome), v = NOMI.get(k) || ANCHE.get(k); return v && v.mostra ? v.mostra : titolo(nome); };

function preparaNomi(voci) {
  NOMI = new Map(voci.map(n => [n.nome, n]));
  ANCHE = new Map(voci.flatMap(n => (n.anche || []).map(a => [a, n])));
  // vecchie cartine senza "cerca": si cercano le sole stazioni col nome ufficiale
  CERCABILI = voci.filter(n => n.cerca ?? n.ufficiale).map(n => {
    const bello = n.mostra || titolo(n.nome);
    return { n, bello, inizio: normNome(bello),
      parole: [...new Set([bello, n.nome, ...(n.anche || [])].flatMap(x => normNome(x).split(' ')).filter(Boolean))] };
  });
}

async function carica() {
  try {
    SERIE = JSON.parse(await testo('uscita/cartina/attuale.json')).serie;
    const letti = await leggiSigillati([{ tipo: 'indice', percorso: `uscita/cartina/${SERIE}/indice.rs1` }]);
    const nomi = JSON.parse(await Sigillo.apri(letti[0], (await chiavi(letti))[0]));
    preparaNomi(nomi.nomi);
    $('freschezza').dataset.cartina = `Cartina: ${CERCABILI.length} stazioni, foto della rete del ${new Date(nomi.compilata).toLocaleDateString('it-IT')}, sigillata e firmata.`;
  } catch (e) { $('freschezza').dataset.cartina = e instanceof Fermo ? e.message : 'Cartina non raggiungibile: riprova tra poco.'; }
  const [ps, pt] = await Promise.all(['dati/stato.rp1', 'dati/storico.rp1'].map(p => binario(p).then(b => Pacco.spacchetta(b)).catch(() => null)));
  PACCHI = { stato: ps && ps.intestazione.secchi === SECCHI ? ps : null, storico: pt && pt.intestazione.secchi === SECCHI ? pt : null };
  const ora = PACCHI.stato ? new Date(PACCHI.stato.intestazione.serie.replace(/^stato-/, '')) : null;
  $('freschezza').textContent = `${$('freschezza').dataset.cartina} ` + (ora && !isNaN(ora)
    ? `Stato dei treni delle ${ora.toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' })}, sigillato e firmato.`
    : 'Stato dei treni non raggiungibile.');
}

// "2026-12-16 10:58" -> "alle 10:58" se è oggi, altrimenti "il 15/12 alle 23:40"
function quando(t) {
  const [d, h] = String(t).split(' ');
  if (!h) return `alle ${t}`;
  const oggi = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
  return d === oggi ? `alle ${h}` : `il ${d.slice(8, 10)}/${d.slice(5, 7)} alle ${h}`;
}
function ritardo(n) { const s = STATO.get(n); return s && s.ritardo !== '' ? +s.ritardo : 0; }
// stato scritto da RFI al posto del ritardo ("Cancellato", "RITARDO"): si mostra com'è, mai come "nessun ritardo"
const cancellato = n => { const s = STATO.get(n); return !!(s && s.stato && /cancell/i.test(s.stato)); };
function chip(n) {
  const s = STATO.get(n);
  if (!s && !statoCaricato(n)) return `<span class="chip">stato non caricato</span>`;
  if (!s) return `<span class="chip ok">non ancora visto oggi</span>`;
  if (s.stato) return `<span class="chip rit" title="visto a ${esc(mostra(s.stazione))} ${esc(quando(s.rilevato))}">${/cancell/i.test(s.stato) ? 'Cancellato' : /^ritardo$/i.test(s.stato) ? 'in ritardo, minuti non indicati' : esc(s.stato)}</span>`;
  if (s.ritardo === '') return `<span class="chip ok" title="visto a ${esc(mostra(s.stazione))} ${esc(quando(s.rilevato))}">nessun ritardo scritto</span>`;
  return `<span class="chip rit" title="visto a ${esc(mostra(s.stazione))} ${esc(quando(s.rilevato))}">+${esc(s.ritardo)} min</span>`;
}
function dove(n) { const s = STATO.get(n); return s ? ` · visto a ${esc(mostra(s.stazione))} ${esc(quando(s.rilevato))}` : ''; }
function tratto(x, da, a) {
  return `<div class="tratto"><div><div class="chi">${esc(titolo(x.c))} ${esc(x.n)} <span class="dove">verso ${esc(mostra(x.verso))}</span></div>
    <div class="dove">${esc(mostra(da))} ${hhmm(x.tDa)} → ${esc(mostra(a))} ${hhmm(x.tA)}${dove(x.n)}</div></div>${chip(x.n)}</div>`;
}

function cerca(fa, fb, A, B) {
  const opzioni = [];
  // diretti
  for (const [n, x] of fa) { const y = fb.get(n); if (y && x.t < y.t) opzioni.push({ parte: x.t, arriva: y.t, tratti: [{ ...x, tDa: x.t, tA: y.t, da: A, a: B }] }); }
  // un cambio: dopo A il treno X passa da C; prima di B il treno Y passa da C, e riparte dopo l'arrivo di X
  const indice = new Map();
  for (const [, y] of fb) for (const [c, t] of y.route) if (t < y.t && c !== A && c !== B) { if (!indice.has(c)) indice.set(c, []); indice.get(c).push({ y, t }); }
  const migliore = new Map();
  for (const [, x] of fa) for (const [c, aC] of x.route) {
    if (aC <= x.t || c === A || c === B || !indice.has(c)) continue;
    for (const { y, t: dC } of indice.get(c)) {
      if (y.n === x.n || dC < aC) continue;
      const o = { parte: x.t, arriva: y.t, cambio: c, margine: dC - aC,
        tratti: [{ ...x, tDa: x.t, tA: aC, da: A, a: c }, { ...y, tDa: dC, tA: y.t, da: c, a: B }] };
      const k = x.n;
      const m = migliore.get(k);
      if (!m || o.arriva < m.arriva || (o.arriva === m.arriva && o.margine > m.margine)) migliore.set(k, o);
    }
  }
  opzioni.push(...migliore.values());
  // tieni solo le opzioni non battute: nessun'altra parte dopo e arriva prima
  const tenute = opzioni.filter(o => !opzioni.some(p => p !== o && p.parte >= o.parte && p.arriva <= o.arriva && (p.parte > o.parte || p.arriva < o.arriva)));
  return tenute.sort((p, q) => p.parte - q.parte || p.arriva - q.arriva);
}

function disegna(opzioni, A, B) {
  const adesso = adessoRoma();
  const future = opzioni.filter(o => o.parte + ritardo(o.tratti[0].n) >= adesso);
  if (!future.length) { $('esito').innerHTML = `<p class="avviso">Nessun treno da ${esc(mostra(A))} a ${esc(mostra(B))} nella cartina da adesso in poi.</p>`; return; }
  $('esito').innerHTML = future.map(o => {
    let cambio = '', classe = '';
    if (o.cambio) {
      const [x, y] = o.tratti;
      const vivo = o.margine + ritardo(y.n) - ritardo(x.n);
      const st = STORICO.get(o.cambio);
      const storico = st ? `<div class="storico">Storico di ${esc(mostra(o.cambio))}: in ritardo ${esc(st.in_ritardo)} treni su ${esc(st.treni_osservati)} osservati.</div>` : '';
      if (cancellato(x.n) || cancellato(y.n)) { classe = 'rischio'; cambio = `<div class="cambio salta">Cambio a ${esc(mostra(o.cambio))}: un treno di questo viaggio risulta cancellato.</div>`; }
      else if (vivo < 0) { classe = 'rischio'; cambio = `<div class="cambio salta">Cambio a ${esc(mostra(o.cambio))}: con i ritardi di adesso la coincidenza salta (${vivo} min).</div>`; }
      else if (vivo !== o.margine) cambio = `<div class="cambio stretto">Cambio a ${esc(mostra(o.cambio))}: ${o.margine} min da orario, ${vivo} min con i ritardi di adesso.</div>`;
      else cambio = `<div class="cambio bene">Cambio a ${esc(mostra(o.cambio))}: ${o.margine} min.</div>`;
      cambio += storico;
    }
    return `<article class="opzione ${classe}">
      <div class="orari">${hhmm(o.parte)} → ${hhmm(o.arriva)}<small>${o.cambio ? '1 cambio' : 'diretto'}</small></div>
      ${o.tratti.map(t => tratto(t, t.da, t.a)).join('')}
      ${cambio}
    </article>`;
  }).join('');
}

// ---- ricerca mentre scrivi: "bolo" -> le stazioni con una parola che comincia per BOLO ----
// prima i nomi che cominciano con quello che hai scritto, poi gli altri; a parità, prima le stazioni con più treni
function trova(testo) {
  const q = normNome(testo).split(' ').filter(Boolean);
  if (!q.length) return [];
  const qq = q.join(' ');
  return CERCABILI
    .filter(v => q.every(t => v.parole.some(p => p.startsWith(t))))
    .map(v => ({ v, inizio: v.inizio.startsWith(qq) ? 0 : 1 }))
    .sort((x, y) => x.inizio - y.inizio || y.v.n.treni - x.v.n.treni || x.v.bello.localeCompare(y.v.bello, 'it'))
    .map(x => x.v);
}
// in grassetto l'inizio delle parole che corrispondono a quello che hai scritto
function evidenzia(bello, testo) {
  const q = normNome(testo).split(' ').filter(Boolean);
  return bello.split(/([\s\-'’\/()]+)/).map(pezzo => {
    const p = normNome(pezzo), t = q.filter(t => p.startsWith(t)).sort((a, b) => b.length - a.length)[0];
    return t ? `<b>${esc(pezzo.slice(0, t.length))}</b>${esc(pezzo.slice(t.length))}` : esc(pezzo);
  }).join('');
}
function campo(id) {
  const input = $(id), lista = $(`scelte-${id}`);
  let voci = [], attiva = -1;
  const chiudi = () => { lista.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); attiva = -1; };
  const evidenziaAttiva = () => {
    [...lista.children].forEach((li, i) => li.setAttribute('aria-selected', i === attiva ? 'true' : 'false'));
    if (attiva >= 0) { input.setAttribute('aria-activedescendant', `${id}-s${attiva}`); lista.children[attiva].scrollIntoView({ block: 'nearest' }); }
  };
  const scegli = v => { input.value = v.bello; input.dataset.nome = v.n.nome; chiudi(); };
  const apri = () => {
    delete input.dataset.nome;
    voci = trova(input.value);
    if (!input.value.trim()) { chiudi(); return; }
    lista.innerHTML = voci.length
      ? voci.map((v, i) => `<li role="option" id="${id}-s${i}" data-i="${i}"><span>${evidenzia(v.bello, input.value)}</span>${v.n.fuoriRfi ? '<span class="nota">fuori rete RFI</span>' : ''}</li>`).join('')
      : `<li class="vuoto">${CERCABILI.length ? 'Nessuna stazione con questo nome' : 'Carico le stazioni…'}</li>`;
    lista.hidden = false; input.setAttribute('aria-expanded', 'true');
    attiva = voci.length ? 0 : -1; evidenziaAttiva();
  };
  input.addEventListener('input', apri);
  input.addEventListener('focus', () => { if (input.value.trim() && !input.dataset.nome) apri(); });
  input.addEventListener('blur', chiudi);
  input.addEventListener('keydown', e => {
    if (lista.hidden) { if (e.key === 'ArrowDown' && input.value.trim()) { apri(); e.preventDefault(); } return; }
    if (e.key === 'ArrowDown') { attiva = Math.min(voci.length - 1, attiva + 1); evidenziaAttiva(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { attiva = Math.max(0, attiva - 1); evidenziaAttiva(); e.preventDefault(); }
    else if (e.key === 'Enter' && attiva >= 0) { scegli(voci[attiva]); e.preventDefault(); }
    else if (e.key === 'Escape') chiudi();
  });
  // mousedown e non click: arriva prima che il campo perda il fuoco e chiuda l'elenco
  lista.addEventListener('mousedown', e => {
    const li = e.target.closest('li[data-i]'); e.preventDefault();
    if (li) scegli(voci[+li.dataset.i]);
  });
  // la stazione del campo: quella scelta dall'elenco, oppure quella scritta per intero, oppure l'unica che corrisponde
  return () => {
    if (input.dataset.nome) return input.dataset.nome;
    const q = normNome(input.value), r = trova(input.value);
    const esatta = r.filter(v => v.inizio === q || normNome(v.n.nome) === q || (v.n.anche || []).some(a => normNome(a) === q));
    if (esatta.length === 1) { scegli(esatta[0]); return esatta[0].n.nome; }
    if (r.length === 1) { scegli(r[0]); return r[0].n.nome; }
    return null;
  };
}
const stazioneDa = campo('da'), stazioneA = campo('a');

$('scambia').onclick = () => {
  const [v, n] = [$('da').value, $('da').dataset.nome];
  $('da').value = $('a').value; if ($('a').dataset.nome) $('da').dataset.nome = $('a').dataset.nome; else delete $('da').dataset.nome;
  $('a').value = v; if (n) $('a').dataset.nome = n; else delete $('a').dataset.nome;
};
$('ricerca').onsubmit = async e => {
  e.preventDefault();
  const A = stazioneDa(), B = stazioneA();
  if (!A || !B) {
    const quale = !A ? 'da' : 'a';
    $('esito').innerHTML = `<p class="avviso">Scegli la stazione ${quale === 'da' ? 'di partenza' : "d'arrivo"} dall'elenco che si apre mentre scrivi.</p>`;
    $(quale).focus(); $(quale).dispatchEvent(new Event('input'));
    return;
  }
  $('esito').innerHTML = '<p class="avviso">Cerco…</p>';
  let fa, fb;
  try { [fa, fb] = await fogli(A, B); }
  catch (err) { $('esito').innerHTML = `<p class="avviso">${esc(err instanceof Fermo ? err.message : 'Dati non raggiungibili: riprova tra poco.')}</p>`; return; }
  if (!fa || !fb) { $('esito').innerHTML = `<p class="avviso">${esc(mostra(!fa ? A : B))} non è ancora nella cartina.</p>`; return; }
  const opzioni = cerca(fa, fb, A, B), adesso = adessoRoma();
  try { await caricaStato(opzioni.filter(o => o.parte >= adesso - 180)); }
  catch (err) { if (err instanceof Fermo && /Troppe/.test(err.message)) { $('esito').innerHTML = `<p class="avviso">${esc(err.message)}</p>`; return; } }
  disegna(opzioni, A, B);
  mostraMappa(opzioni, A, B);
};
carica();
