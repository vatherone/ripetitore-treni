const BASE = 'https://raw.githubusercontent.com/vatherone/ripetitore-treni/main/';
const norm = s => String(s).toUpperCase().replace(/[’'`]+/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
// come src/nomi.js: senza accenti, così "Alì" e "ALI'" si trovano uguali
const senzaAccenti = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const normNome = s => norm(senzaAccenti(s));
const chiave = s => norm(s).replace(/ /g, '_');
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
async function foglio(nome) {
  try {
    const righe = csv(await testo(`cartina/fermate/${(NOMI.get(nome) || {}).file || chiave(nome)}.csv`));
    const m = new Map();
    for (const r of righe) m.set(r.treno, { n: r.treno, c: r.compagnia, k: r.categoria, verso: r.verso, t: minuti(r.ora, giorniTra(r.data_corsa, r.data)), route: percorso(r.percorso, r.data_corsa) });
    return m;
  } catch { return null; }
}

let STATO = new Map(), STORICO = new Map();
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
    const nomi = JSON.parse(await testo('cartina/nomi.json'));
    preparaNomi(nomi.nomi);
    $('freschezza').dataset.cartina = `Cartina: ${CERCABILI.length} stazioni, compilata il ${new Date(nomi.compilata).toLocaleDateString('it-IT')}.`;
  } catch { $('freschezza').dataset.cartina = 'Cartina non ancora compilata.'; }
  try {
    const s = csv(await testo('dati/stato.csv'));
    STATO = new Map(s.map(r => [r.treno, r]));
    const ultimo = s.map(r => r.rilevato).sort().pop();
    $('freschezza').textContent = `${$('freschezza').dataset.cartina} Stato dei treni: ${s.length} in viaggio${ultimo ? `, ultimo rilevamento ${quando(ultimo)}` : ''}.`;
  } catch { $('freschezza').textContent = $('freschezza').dataset.cartina; }
  try { STORICO = new Map(csv(await testo('dati/previsioni_stazioni.csv')).map(r => [r.stazione, r])); } catch {}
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
  const [fa, fb] = await Promise.all([foglio(A), foglio(B)]);
  if (!fa || !fb) { $('esito').innerHTML = `<p class="avviso">${esc(mostra(!fa ? A : B))} non è ancora nella cartina.</p>`; return; }
  disegna(cerca(fa, fb, A, B), A, B);
};
carica();
