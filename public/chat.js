// LETTURA DELLA CHAT: dal file di testo di WhatsApp ai messaggi da indovinare

// riconosce l'inizio di un messaggio: data, ora e tutto il resto
const INIZIO_MESSAGGIO = /^\[?(\d{1,2}\/\d{1,2}\/\d{2,4}),? (\d{1,2}[:.]\d{2}(?:[:.]\d{2})?)\]?(?: -)? (.*)$/;

// messaggi inutili per il gioco: link, media, eliminati, avvisi
const DA_SCARTARE = /https?:\/\/|<Media|file multimediale|(immagine|video|audio|GIF|sticker|documento) (omess|non inclus)|(Questo|Hai eliminato questo) messaggio|crittografat|<allegato/i;

// restituisce una lista di { autore, testo }
function leggiChat(contenutoFile) {
  // toglie i caratteri invisibili che WhatsApp aggiunge
  const pulito = contenutoFile.replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '');
  const messaggi = [];
  let ultimo = null;

  for (const riga of pulito.split(/\r?\n/)) {
    const inizio = riga.match(INIZIO_MESSAGGIO);

    if (!inizio) {
      // la riga continua il messaggio precedente
      if (ultimo) ultimo.testo += '\n' + riga;
      continue;
    }

    // inizio[3] è "Nome: testo"; gli avvisi di sistema non hanno il nome
    const parti = inizio[3].match(/^([^:]+): (.*)$/);
    if (parti) {
      ultimo = { autore: parti[1], testo: parti[2] };
      messaggi.push(ultimo);
    } else {
      ultimo = null;
    }
  }
  return messaggi;
}

// raggruppa i messaggi adatti al gioco: autore -> lista di testi
function raggruppaPerAutore(messaggi) {
  const gruppi = new Map();

  for (const { autore, testo } of messaggi) {
    const testoPulito = testo.replace(/<Questo messaggio è stato modificato>/, '').trim();
    const troppoCorto = testoPulito.split(/\s+/).length < 5;
    const troppoLungo = testoPulito.length > 500;
    if (troppoCorto || troppoLungo || DA_SCARTARE.test(testoPulito)) continue;

    if (!gruppi.has(autore)) gruppi.set(autore, []);
    gruppi.get(autore).push(testoPulito);
  }
  return gruppi;
}
