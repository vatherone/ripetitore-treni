// RT1: il cuore del cifrario (src/cifrario.js), lo stesso file in Node, nei Worker di Cloudflare e nel telefono.
//
// Cifratura vera: AES-256-GCM (standard NIST SP 800-38D), chiave casuale da 256 bit.
//   - prima si comprime (gzip), poi si cifra: un dato cifrato non si comprime più
//   - ogni file ha un vettore iniziale casuale da 96 bit, mai riusato
//   - GCM aggiunge un'etichetta di integrità: un file alterato anche di un solo bit NON si decifra
//   - l'intestazione (formato + versione della chiave) è protetta anch'essa dall'etichetta; chi lo usa può legare
//     al file altri byte (extra): se cambiano, il file non si decifra (lo usa il sigillo, src/sigillo.js)
//
// Formato di un file cifrato:  "RT1" | versione chiave (1 byte) | IV (12 byte) | testo cifrato + etichetta
//
// Solo strumenti standard (crypto.subtle, CompressionStream). La chiave NON sta mai nel codice né nel deposito.

(function (radice, fabbrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabbrica();
  else radice.RT1 = fabbrica();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAGIA = [0x52, 0x54, 0x31];            // "RT1"
  const LUNG_TESTA = 4, LUNG_IV = 12;
  const VUOTO = new Uint8Array(0);

  async function trasforma(bytes, flusso) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(flusso)).arrayBuffer());
  }
  const comprimi = b => trasforma(b, new CompressionStream('gzip'));
  const decomprimi = b => trasforma(b, new DecompressionStream('gzip'));

  function daBase64(s) { const bin = atob(String(s).trim()); return Uint8Array.from(bin, c => c.charCodeAt(0)); }
  function aBase64(u) { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
  function unisci(...parti) {
    const out = new Uint8Array(parti.reduce((n, p) => n + p.length, 0));
    let i = 0; for (const p of parti) { out.set(p, i); i += p.length; }
    return out;
  }

  /** Importa la chiave (32 byte in base64). Non esportabile: una volta dentro, il programma non la può più leggere. */
  async function importaChiave(base64) {
    const raw = daBase64(base64);
    if (raw.length !== 32) throw new Error(`la chiave deve essere di 32 byte, ne ha ${raw.length}`);
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  /** testo (o byte) -> file cifrato (Uint8Array). extra: byte legati al file (non scritti dentro). */
  async function cifra(testo, chiave, versioneChiave = 1, extra = VUOTO) {
    const testa = Uint8Array.from([...MAGIA, versioneChiave]);
    const iv = crypto.getRandomValues(new Uint8Array(LUNG_IV));
    const dati = await comprimi(testo instanceof Uint8Array ? testo : new TextEncoder().encode(testo));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: unisci(testa, extra) }, chiave, dati));
    return unisci(testa, iv, c);
  }

  /** file cifrato -> testo. Se il file (o i byte extra) è stato alterato o la chiave è sbagliata, si ferma. */
  async function decifraByte(file, chiave, extra = VUOTO) {
    const b = file instanceof Uint8Array ? file : new Uint8Array(file);
    if (b[0] !== MAGIA[0] || b[1] !== MAGIA[1] || b[2] !== MAGIA[2]) throw new Error('non è un file del cifrario');
    const testa = b.subarray(0, LUNG_TESTA), iv = b.subarray(LUNG_TESTA, LUNG_TESTA + LUNG_IV);
    let dati;
    try { dati = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: unisci(testa, extra) }, chiave, b.subarray(LUNG_TESTA + LUNG_IV)); }
    catch { throw new Error('file alterato o chiave sbagliata: non si decifra'); }
    return decomprimi(new Uint8Array(dati));
  }
  const decifra = async (file, chiave, extra = VUOTO) => new TextDecoder().decode(await decifraByte(file, chiave, extra));
  const versioneChiave = file => (file instanceof Uint8Array ? file : new Uint8Array(file))[3];

  return { cifra, decifra, decifraByte, importaChiave, versioneChiave, daBase64, aBase64, unisci };
});
