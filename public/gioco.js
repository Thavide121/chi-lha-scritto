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
let mioNome = '';
let durata = 10;
let miaScelta = null;
let ultimoTurno = 0;
let turnoMostrato = 0;               // ultimo turno di cui ho visto la soluzione
let messaggiPerAutore = new Map(); // solo l'host: messaggi non ancora usati
let autori = [];                   // solo l'host: nomi tra cui votare

// ---------- Menu ----------

function tornaAlMenu(avviso = '') {
  codice = '';
  delete sessionStorage.codice;
  sonoHost = false;
  miaScelta = null;
  ultimoTurno = 0;
  turnoMostrato = 0;
  $('dialogSoluzione').close();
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
  mioNome = risposta.nome;
  miaScelta = risposta.voto;
  $('errore').textContent = '';
  $('menu').hidden = true;
  $('stanza').hidden = false;
}

$('crea').onclick = () => {
  const scelta = Number(document.querySelector('input[name=durata]:checked').value);
  socket.emit('crea', { nome: $('nome').value, id: mioId, durata: scelta }, dopoIngresso);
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
  let totale = 0;
  for (const testi of messaggiPerAutore.values()) totale += testi.length;
  if (totale < durata) {
    messaggiPerAutore.clear();
    $('errore').textContent = `La chat ha solo ${totale} messaggi adatti, ne servono ${durata}.`;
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
}

function disegnaClassifica(classifica, turno) {
  const righe = classifica.map(giocatore => {
    // a sinistra: nome e stato
    let nome = giocatore.nome;
    if (giocatore.streak >= 2) nome += ` 🔥${giocatore.streak}`;
    if (turno?.aperto && giocatore.haVotato) nome += ' ✓';
    if (!giocatore.online) nome += ' (disconnesso)';

    // a destra: punti, più quelli appena guadagnati
    let punti = `${giocatore.punti} punti`;
    if (turno && !turno.aperto && giocatore.guadagno) punti = `+${giocatore.guadagno} · ${punti}`;

    const colonnaNome = document.createElement('span');
    colonnaNome.textContent = nome;
    const colonnaPunti = document.createElement('span');
    colonnaPunti.className = 'punti';
    colonnaPunti.textContent = punti;

    const riga = document.createElement('li');
    riga.append(colonnaNome, colonnaPunti);
    return riga;
  });
  $('classifica').replaceChildren(...righe);
}

// ---------- Finestra della soluzione ----------

function aggiornaDialog(turno) {
  const dialog = $('dialogSoluzione');

  // mentre si vota la finestra resta chiusa
  if (!turno || turno.aperto) {
    dialog.close();
    return;
  }

  $('soluzione').textContent = `L’ha scritto ${turno.autore}`;
  $('attesa').hidden = sonoHost;
  $('prossima').hidden = !sonoHost;
  // dopo l'ultimo turno si va al podio; senza chat caricata si può solo chiudere
  if (turno.ultimo) $('prossima').textContent = 'Vai al podio';
  else $('prossima').textContent = messaggiPerAutore.size > 0 ? 'Prossima' : 'Chiudi';

  // la apro una volta sola per ogni turno
  if (turno.numero !== turnoMostrato) {
    turnoMostrato = turno.numero;
    dialog.showModal();
  }
}

$('prossima').onclick = () => {
  const azione = $('prossima').textContent;
  $('dialogSoluzione').close();
  if (azione === 'Prossima') $('prossimo').click();
  if (azione === 'Vai al podio') socket.emit('mostraPodio');
};

$('esciDialog').onclick = () => $('esci').click();

// il tasto Esc non deve chiudere la finestra
$('dialogSoluzione').oncancel = evento => evento.preventDefault();

// ---------- Podio ----------

// 1 + quanti giocatori hanno più punti: a pari punti, stessa posizione
function posizione(giocatore, classifica) {
  return 1 + classifica.filter(altro => altro.punti > giocatore.punti).length;
}

function disegnaPodio(classifica) {
  const gradini = classifica.slice(0, 3).map(giocatore => {
    const posto = posizione(giocatore, classifica);
    const gradino = document.createElement('div');
    gradino.className = 'gradino posto' + posto;
    gradino.innerHTML = '<svg class="coppa"><use href="#coppa"/></svg><strong></strong><span></span><div class="base"></div>';
    // il nome va inserito come testo, mai come HTML
    gradino.querySelector('strong').textContent = giocatore.nome;
    gradino.querySelector('span').textContent = giocatore.punti + ' punti';
    gradino.querySelector('.base').textContent = posto + '°';
    return gradino;
  });
  $('podio').replaceChildren(...gradini);

  const io = classifica.find(giocatore => giocatore.nome === mioNome);
  $('miaPosizione').textContent = io
    ? `Sei arrivato ${posizione(io, classifica)}° su ${classifica.length}`
    : '';
}

// ---------- Messaggi ricevuti dal server ----------

socket.on('stato', stato => {
  const { codice, classifica, turno, finita } = stato;
  durata = stato.durata;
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
    $('numeroTurno').textContent = `Messaggio ${turno.numero} di ${durata}`;
    $('messaggio').textContent = turno.testo;
    disegnaOpzioni(turno);
  }
  disegnaClassifica(classifica, turno);
  aggiornaDialog(finita ? null : turno);

  // a partita finita restano solo podio e classifica
  $('finale').hidden = !finita;
  if (finita) {
    for (const id of ['caricamento', 'turno', 'prossimo', 'rivela']) $(id).hidden = true;
    disegnaPodio(classifica);
  }
});

socket.on('chiusa', () => tornaAlMenu('L’host ha chiuso la stanza.'));

// rientra da solo dopo un blocco schermo o un ricaricamento
socket.on('connect', () => {
  if (codice) socket.emit('entra', { codice, id: mioId }, dopoIngresso);
});