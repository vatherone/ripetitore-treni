# ripetitore-treni

Come sta la linea ferroviaria adesso: la pagina è su https://vatherone.github.io/ripetitore-treni/

Questo repository è il canale da cui la pagina legge i dati. I dati sono **sigillati e firmati**: non si leggono
senza le chiavi, e le chiavi si danno solo a chi sta cercando, poche alla volta.

- `finestra/` — la pagina
- `uscita/cartina/` — la foto della rete, sigillata (formato RS1)
- `dati/stato.rp1`, `dati/storico.rp1` — lo stato dei treni e lo storico, sigillati (formato RP1); le chiavi
  dello stato scadono dopo due giorni

Le nostre firme (Ed25519). Chiunque può verificare che un file viene da noi e non è stato alterato:

- foto della rete (firma 1): `zU9y0iiE6TkUQxV6RRkR4ZHUXc6Ok80K/XOk86QD49o=`
- stato e storico (firma 2): `sv2rCTjyjITKhOfpY1dk3xBO4F0SLR3ON6htJm4oyK4=`

Tutti i diritti riservati. Nessun dato personale.
