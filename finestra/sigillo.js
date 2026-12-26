// Sigillo: lo strato dell'uscita. Tutto quello che esce verso il pubblico esce sigillato, mai in chiaro.
//
//   contenuto ──► RT1 (src/rt1.js) con una chiave casuale nuova per ogni messaggio
//                 └─ la chiave del messaggio esce AVVOLTA per la chiave pubblica della porta: X25519 (RFC 7748) con una
//                    chiave effimera, HKDF-SHA256 (RFC 5869), AES-KW (RFC 3394). Solo la porta (Cloudflare) la sa
//                    svolgere, e la consegna solo a chi sta cercando. Misurato: 0,09 ms a chiave (RSA-OAEP 3072: 1,6 ms,
//                    troppo per i 10 ms di calcolo di una richiesta sul piano gratuito)
//   tutto il messaggio ──► firmato con la nostra chiave di firma (Ed25519): nessuno può spacciare per nostro un
//                          messaggio alterato, e chiunque con la chiave pubblica verifica che i creatori siamo noi
//
// Formato "RS1":
//   prima = "RS1" | formato (1) | chiave della porta (1) | chiave di firma (1)
//           | lunghezza intestazione (2) | intestazione JSON (nome, serie, tipo: pubblica, è già nel percorso)
//           | lunghezza chiave avvolta (2) | chiave avvolta (chiave pubblica effimera 32 + chiave AES-KW 40)
//   corpo = lunghezza (4) | file RT1, cifrato con la chiave del messaggio e LEGATO a "prima" (extra di RT1)
//   firma = Ed25519 su prima | corpo (64 byte)
//
// La firma si controlla PRIMA di toccare il contenuto. Se qualcuno cambia anche un bit (intestazione, chiave
// avvolta, contenuto, firma), il messaggio è rifiutato; se scambia l'intestazione di due messaggi, anche senza la
// firma il contenuto non si apre (è legato alla sua intestazione).
// Stesso file in Node, nei Worker e nel telefono; solo crypto.subtle.

(function (radice, fabbrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabbrica(require('./rt1'));
  else radice.Sigillo = fabbrica(radice.RT1);
})(typeof self !== 'undefined' ? self : this, function (RT1) {
  'use strict';
  const { cifra, decifra, daBase64, aBase64, unisci } = RT1;
  const MAGIA = [0x52, 0x53, 0x31];            // "RS1"
  const FORMATO = 1, LUNG_FIRMA = 64;
  const X = { name: 'X25519' }, LUNG_EFF = 32;
  const INFO = new TextEncoder().encode('RS1 avvolgi');

  // chiave per avvolgere: dal segreto condiviso X25519, legata alla chiave effimera (sale) e allo scopo (info)
  async function chiaveAvvolgi(privata, pubblica, effRaw, uso) {
    const bits = await crypto.subtle.deriveBits({ name: 'X25519', public: pubblica }, privata, 256);
    const h = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: effRaw, info: INFO }, h, { name: 'AES-KW', length: 256 }, false, [uso]);
  }

  const u16 = n => Uint8Array.from([n >> 8 & 255, n & 255]);
  const u32 = n => Uint8Array.from([n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255]);
  const leggi16 = (b, i) => b[i] << 8 | b[i + 1];
  const leggi32 = (b, i) => (b[i] << 24 >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];

  // --- chiavi (sempre da fuori: segreti o file pubblici; le private non sono mai esportabili una volta dentro)
  const importaPortaPubblica = b64 => crypto.subtle.importKey('raw', daBase64(b64), X, false, []);
  const importaPortaPrivata = b64 => crypto.subtle.importKey('pkcs8', daBase64(b64), X, false, ['deriveBits']);
  const importaFirmaPubblica = b64 => crypto.subtle.importKey('raw', daBase64(b64), { name: 'Ed25519' }, false, ['verify']);
  const importaFirmaPrivata = b64 => crypto.subtle.importKey('pkcs8', daBase64(b64), { name: 'Ed25519' }, false, ['sign']);

  /** testo -> messaggio sigillato (Uint8Array) */
  async function sigilla(testo, { intestazione, porta, idPorta, firma, idFirma }) {
    const int = new TextEncoder().encode(JSON.stringify(intestazione));
    if (int.length > 65535) throw new Error('intestazione troppo lunga');
    const chiave = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const eff = await crypto.subtle.generateKey(X, true, ['deriveBits']);
    const effRaw = new Uint8Array(await crypto.subtle.exportKey('raw', eff.publicKey));
    const kek = await chiaveAvvolgi(eff.privateKey, porta, effRaw, 'wrapKey');
    const avvolta = unisci(effRaw, new Uint8Array(await crypto.subtle.wrapKey('raw', chiave, kek, 'AES-KW')));
    const prima = unisci(Uint8Array.from([...MAGIA, FORMATO, idPorta, idFirma]), u16(int.length), int, u16(avvolta.length), avvolta);
    const rt1 = await cifra(testo, chiave, 1, prima);
    const corpo = unisci(u32(rt1.length), rt1);
    const f = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, firma, unisci(prima, corpo)));
    return unisci(prima, corpo, f);
  }

  /** Smonta un messaggio e controlla la firma. chiaviFirma: { id: CryptoKey pubblica }. Non apre il contenuto. */
  async function leggi(messaggio, chiaviFirma) {
    const b = messaggio instanceof Uint8Array ? messaggio : new Uint8Array(messaggio);
    const rifiuta = m => { throw new Error(`messaggio rifiutato: ${m}`); };
    if (b.length < 10 + LUNG_FIRMA || b[0] !== MAGIA[0] || b[1] !== MAGIA[1] || b[2] !== MAGIA[2]) rifiuta('non è un messaggio sigillato');
    if (b[3] !== FORMATO) rifiuta(`formato ${b[3]} non conosciuto`);
    const idPorta = b[4], idFirma = b[5];
    let i = 6;
    const li = leggi16(b, i); i += 2;
    if (i + li + 2 > b.length) rifiuta('intestazione tronca');
    const intB = b.subarray(i, i + li); i += li;
    const la = leggi16(b, i); i += 2;
    if (i + la + 4 > b.length) rifiuta('chiave avvolta tronca');
    const avvolta = b.subarray(i, i + la); i += la;
    const prima = b.subarray(0, i);
    const lr = leggi32(b, i);
    if (i + 4 + lr + LUNG_FIRMA !== b.length) rifiuta('lunghezze incoerenti');
    const rt1 = b.subarray(i + 4, i + 4 + lr);
    const firmato = b.subarray(0, i + 4 + lr), f = b.subarray(i + 4 + lr);
    const pubblica = chiaviFirma[idFirma];
    if (!pubblica) rifiuta(`firma di una chiave non nostra (${idFirma})`);
    if (!(await crypto.subtle.verify({ name: 'Ed25519' }, pubblica, f, firmato))) rifiuta('firma non valida: alterato o non nostro');
    let intestazione;
    try { intestazione = JSON.parse(new TextDecoder().decode(intB)); } catch { rifiuta('intestazione illeggibile'); }
    return { intestazione, idPorta, idFirma, avvolta: Uint8Array.from(avvolta), prima: Uint8Array.from(prima), rt1: Uint8Array.from(rt1) };
  }

  /** Apre un messaggio già letto (firma controllata) con la chiave consegnata dalla porta (32 byte, base64). */
  async function apri(letto, chiaveBase64) {
    const chiave = await crypto.subtle.importKey('raw', daBase64(chiaveBase64), { name: 'AES-GCM' }, false, ['decrypt']);
    return decifra(letto.rt1, chiave, letto.prima);
  }

  /** Porta: svolge una chiave avvolta (base64) con la chiave privata della porta e la restituisce (base64). */
  async function svolgi(avvoltaBase64, portaPrivata) {
    const a = daBase64(avvoltaBase64);
    if (a.length !== LUNG_EFF + 40) throw new Error('chiave avvolta non valida');
    let raw;
    try {
      const effRaw = a.subarray(0, LUNG_EFF);
      const eff = await crypto.subtle.importKey('raw', effRaw, X, false, []);
      const kek = await chiaveAvvolgi(portaPrivata, eff, effRaw, 'unwrapKey');
      const k = await crypto.subtle.unwrapKey('raw', a.subarray(LUNG_EFF), kek, 'AES-KW', { name: 'AES-GCM' }, true, ['decrypt']);
      raw = new Uint8Array(await crypto.subtle.exportKey('raw', k));
    } catch { throw new Error('chiave avvolta non svolgibile da questa porta'); }
    return aBase64(raw);
  }

  return { sigilla, leggi, apri, svolgi, importaPortaPubblica, importaPortaPrivata, importaFirmaPubblica, importaFirmaPrivata, aBase64, daBase64 };
});
