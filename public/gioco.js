// GIOCO: quello che succede nel browser di ogni giocatore

const $ = id => document.getElementById(id);
const socket = io();

// identificativo di questa scheda, serve per rientrare dopo una disconnessione
if (!sessionStorage.id) {
  sessionStorage.id = Math.random().toString(36).slice(2) + Date.now().toString(36);
}
const mioId = sessionStorage.id;

// ---------- Cosa ricorda il browser ----------
let codice = sessionStorage.codice || '';
let sonoHost = false;
let miaScelta = null;
let ultimoTurno = 0;
let messaggiPerAutore = new Map(); // solo l'host: messaggi non ancora usati
let autori = [];                   // solo l'host: nomi tra cui votare

// ---------- Menu ----------

function tornaAlMenu(avviso = '') {
  codice = '';
  delete sessionStorage.codice;
  sonoHost = false;
  miaScelta = null;
  ultimoTurno = 0;
  messaggiPerAutore = new Map();
  autori = [];
  $('file').value = '';
  $('codice').value = '';
  $('errore').textContent = avviso;
  $('stanza').hidden = true;
  $('menu').hidden = false;
}

// risposta del server dopo "crea" o "entra"
function dopoIngresso(risposta) {
  if (risposta.errore) return tornaAlMenu(risposta.errore);

  codice = sessionStorage.codice = risposta.codice;
  sonoHost = risposta.host;
  miaScelta = risposta.voto;
  $('errore').textContent = '';
  $('menu').hidden = true;
  $('stanza').hidden = false;
}

$('crea').onclick = () => {
  socket.emit('crea', { nome: $('nome').value, id: mioId }, dopoIngresso);
};

$('entra').onclick = () => {
  socket.emit('entra', { codice: $('codice').value, nome: $('nome').value, id: mioId }, dopoIngresso);
};

$('esci').onclick = () => {
  const domanda = sonoHost
    ? 'Se esci, la stanza si chiude per tutti. Vuoi uscire?'
    : 'Vuoi uscire? Perderai i tuoi punti.';
  if (!confirm(domanda)) return;
  socket.emit('esci');
  tornaAlMenu();
};

// ---------- Comandi dell'host ----------

$('file').onchange = async evento => {
  const file = evento.target.files[0];
  if (!file) return;

  messaggiPerAutore = raggruppaPerAutore(leggiChat(await file.text()));
  autori = [...messaggiPerAutore.keys()].sort();

  if (autori.length < 2) {
    messaggiPerAutore.clear();
    $('errore').textContent = 'Servono messaggi di almeno due persone. Controlla il file.';
    return;
  }
  $('errore').textContent = '';
  $('caricamento').hidden = true;
  $('prossimo').hidden = false;
};

function numeroACaso(limite) {
  return Math.floor(Math.random() * limite);
}

$('prossimo').onclick = () => {
  if (messaggiPerAutore.size === 0) {
    $('errore').textContent = 'Messaggi finiti: partita conclusa.';
    return;
  }
  // prima l'autore, poi il messaggio: così non vince sempre chi scrive di più
  const rimasti = [...messaggiPerAutore.keys()];
  const autore = rimasti[numeroACaso(rimasti.length)];
  const testi = messaggiPerAutore.get(autore);
  const [testo] = testi.splice(numeroACaso(testi.length), 1); // lo toglie dalla lista
  if (testi.length === 0) messaggiPerAutore.delete(autore);

  socket.emit('nuovoTurno', { testo, autore, opzioni: autori });
};

$('rivela').onclick = () => socket.emit('rivela');

// ---------- Disegno della schermata ----------

function disegnaOpzioni(turno) {
  const pulsanti = turno.opzioni.map(nome => {
    const pulsante = document.createElement('button');
    pulsante.textContent = nome;
    pulsante.disabled = !turno.aperto || miaScelta !== null;
    if (nome === miaScelta) pulsante.className = 'scelto';
    pulsante.onclick = () => {
      miaScelta = nome;
      socket.emit('vota', nome);
      disegnaOpzioni(turno);
    };
    return pulsante;
  });
  $('opzioni').replaceChildren(...pulsanti);
  $('soluzione').textContent = turno.aperto ? '' : `L’ha scritto ${turno.autore}.`;
}

function disegnaClassifica(classifica, turno) {
  const righe = classifica.map(giocatore => {
    let testo = `${giocatore.nome}: ${giocatore.punti} punti`;
    if (turno?.aperto && giocatore.haVotato) testo += ' (ha votato)';
    if (turno && !turno.aperto && giocatore.guadagno) testo += ` (+${giocatore.guadagno})`;
    if (!giocatore.online) testo += ' (disconnesso)';

    const riga = document.createElement('li');
    riga.textContent = testo;
    return riga;
  });
  $('classifica').replaceChildren(...righe);
}

// ---------- Messaggi ricevuti dal server ----------

socket.on('stato', ({ codice, classifica, turno }) => {
  // è iniziato un turno nuovo: azzero la mia scelta
  if (turno && turno.numero !== ultimoTurno) {
    ultimoTurno = turno.numero;
    const nessunVoto = !classifica.some(giocatore => giocatore.haVotato);
    if (turno.aperto && nessunVoto) miaScelta = null;
  }

  const chatCaricata = messaggiPerAutore.size > 0;
  const siVota = turno !== null && turno.aperto;

  $('codiceStanza').textContent = codice;
  $('caricamento').hidden = !sonoHost || chatCaricata;
  $('prossimo').hidden = !sonoHost || !chatCaricata || siVota;
  $('rivela').hidden = !sonoHost || !siVota;
  $('turno').hidden = !turno;

  if (turno) {
    $('numeroTurno').textContent = 'Messaggio ' + turno.numero;
    $('messaggio').textContent = turno.testo;
    disegnaOpzioni(turno);
  }
  disegnaClassifica(classifica, turno);
});

socket.on('chiusa', () => tornaAlMenu('L’host ha chiuso la stanza.'));

// rientra da solo dopo un blocco schermo o un ricaricamento
socket.on('connect', () => {
  if (codice) socket.emit('entra', { codice, id: mioId }, dopoIngresso);
});
