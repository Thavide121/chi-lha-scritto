// SERVER: tiene le stanze, raccoglie i voti e assegna i punti
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
app.use(express.static(__dirname + '/public'));
const server = http.createServer(app);
const io = new Server(server);

// tutte le stanze aperte: codice -> stanza
const stanze = new Map();

// ---------- Funzioni di supporto ----------

// trasforma un valore ricevuto dal browser in un testo di lunghezza limitata
function pulisci(valore, lunghezzaMassima) {
  return String(valore ?? '').trim().slice(0, lunghezzaMassima);
}

function nuovoCodice() {
  const lettere = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let codice;
  do {
    codice = '';
    for (let i = 0; i < 4; i++) {
      codice += lettere[Math.floor(Math.random() * lettere.length)];
    }
  } while (stanze.has(codice));
  return codice;
}

function giocatoriOnline(stanza) {
  return [...stanza.giocatori.values()].filter(giocatore => giocatore.online);
}

// manda a tutti la situazione aggiornata della stanza
function aggiornaTutti(stanza) {
  const classifica = [...stanza.giocatori.values()]
    .map(giocatore => ({
      nome: giocatore.nome,
      punti: giocatore.punti,
      guadagno: giocatore.guadagno,
      streak: giocatore.streak,
      online: giocatore.online,
      haVotato: giocatore.voto !== null
    }))
    .sort((a, b) => b.punti - a.punti);

  let turno = null;
  if (stanza.turno) {
    turno = {
      numero: stanza.numeroTurno,
      ultimo: stanza.numeroTurno >= stanza.durata,
      testo: stanza.turno.testo,
      opzioni: stanza.turno.opzioni,
      aperto: stanza.turno.aperto,
      // l'autore resta segreto finché si vota
      autore: stanza.turno.aperto ? null : stanza.turno.autore
    };
  }

  io.to(stanza.codice).emit('stato', {
    codice: stanza.codice,
    durata: stanza.durata,
    finita: stanza.finita,
    classifica,
    turno
  });
}

// ---------- Regole del gioco ----------

// streak: +20 dalla seconda risposta giusta di fila, fino a un massimo di +100
function bonusStreak(streak) {
  return Math.min(100, 20 * (streak - 1));
}

// 100 punti, più un bonus fino a 50 che si azzera in 20 secondi
function calcolaPunti(millisecondiImpiegati) {
  const bonus = Math.round(50 * (1 - millisecondiImpiegati / 20000));
  return 100 + Math.max(0, bonus);
}

function chiudiTurno(stanza) {
  const turno = stanza.turno;
  if (!turno || !turno.aperto) return;
  turno.aperto = false;

  for (const giocatore of stanza.giocatori.values()) {
    if (giocatore.voto === turno.autore) {
      giocatore.streak++;
      giocatore.guadagno = calcolaPunti(giocatore.oraVoto - turno.oraInizio)
        + bonusStreak(giocatore.streak);
      giocatore.punti += giocatore.guadagno;
    } else {
      // risposta sbagliata o non data: la streak riparte da zero
      giocatore.streak = 0;
    }
  }
  aggiornaTutti(stanza);
}

function chiudiSeTuttiHannoVotato(stanza) {
  const online = giocatoriOnline(stanza);
  if (online.length > 0 && online.every(giocatore => giocatore.voto !== null)) {
    chiudiTurno(stanza);
  }
}

// una stanza senza nessuno online viene cancellata dopo 10 minuti
function programmaCancellazione(stanza) {
  if (giocatoriOnline(stanza).length > 0) return;
  clearTimeout(stanza.timer);
  stanza.timer = setTimeout(() => stanze.delete(stanza.codice), 10 * 60 * 1000);
}

// ---------- Messaggi ricevuti dai browser ----------

io.on('connection', socket => {
  // chi è questo browser e in quale stanza si trova
  let mioId = null;
  let miaStanza = null;

  // vero solo se sono ancora dentro una stanza esistente
  function sonoInStanza() {
    return miaStanza !== null && stanze.has(miaStanza.codice);
  }

  function sonoHost() {
    return sonoInStanza() && miaStanza.host === mioId;
  }

  function faiEntrare(stanza, idGiocatore, nome, rispondi) {
    let giocatore = stanza.giocatori.get(idGiocatore);

    // giocatore nuovo (se invece esiste già, sta rientrando)
    if (!giocatore) {
      if (!nome) return rispondi({ errore: 'Scrivi il tuo nome.' });
      const nomeGiaPreso = [...stanza.giocatori.values()]
        .some(altro => altro.nome.toLowerCase() === nome.toLowerCase());
      if (nomeGiaPreso) return rispondi({ errore: 'Questo nome è già preso.' });

      giocatore = { nome, punti: 0, guadagno: 0, streak: 0, voto: null, oraVoto: 0 };
      stanza.giocatori.set(idGiocatore, giocatore);
    }

    giocatore.online = true;
    giocatore.socket = socket.id;
    mioId = idGiocatore;
    miaStanza = stanza;
    clearTimeout(stanza.timer);
    socket.join(stanza.codice);

    rispondi({ codice: stanza.codice, nome: giocatore.nome, host: stanza.host === mioId, voto: giocatore.voto });
    aggiornaTutti(stanza);
  }

  socket.on('crea', (dati, rispondi) => {
    if (typeof rispondi !== 'function') return;
    const nome = pulisci(dati?.nome, 20);
    const id = pulisci(dati?.id, 40);
    if (!nome || !id) return rispondi({ errore: 'Scrivi il tuo nome.' });

    const stanza = {
      codice: nuovoCodice(),
      host: id,
      giocatori: new Map(),
      turno: null,
      numeroTurno: 0,
      durata: [10, 15, 20].includes(dati.durata) ? dati.durata : 10,
      finita: false
    };
    stanze.set(stanza.codice, stanza);
    faiEntrare(stanza, id, nome, rispondi);
  });

  socket.on('entra', (dati, rispondi) => {
    if (typeof rispondi !== 'function') return;
    const stanza = stanze.get(pulisci(dati?.codice, 4).toUpperCase());
    const id = pulisci(dati?.id, 40);
    if (!stanza || !id) return rispondi({ errore: 'Stanza non trovata.' });
    faiEntrare(stanza, id, pulisci(dati?.nome, 20), rispondi);
  });

  // l'host lancia un nuovo messaggio da indovinare
  socket.on('nuovoTurno', dati => {
    if (!sonoHost() || miaStanza.turno?.aperto || miaStanza.numeroTurno >= miaStanza.durata || !Array.isArray(dati?.opzioni)) return;

    miaStanza.turno = {
      testo: pulisci(dati.testo, 500),
      autore: pulisci(dati.autore, 60),
      opzioni: dati.opzioni.slice(0, 100).map(opzione => pulisci(opzione, 60)),
      oraInizio: Date.now(),
      aperto: true
    };
    miaStanza.numeroTurno++;

    for (const giocatore of miaStanza.giocatori.values()) {
      giocatore.voto = null;
      giocatore.guadagno = 0;
    }
    aggiornaTutti(miaStanza);
  });

  socket.on('vota', scelta => {
    if (!sonoInStanza()) return;
    const giocatore = miaStanza.giocatori.get(mioId);
    const turno = miaStanza.turno;
    if (!giocatore || !turno?.aperto) return;
    if (giocatore.voto !== null || !turno.opzioni.includes(scelta)) return;

    giocatore.voto = scelta;
    giocatore.oraVoto = Date.now();
    aggiornaTutti(miaStanza);
    chiudiSeTuttiHannoVotato(miaStanza);
  });

  socket.on('rivela', () => {
    if (sonoHost()) chiudiTurno(miaStanza);
  });

  // dopo l'ultimo turno l'host mostra il podio a tutti
  socket.on('mostraPodio', () => {
    if (!sonoHost() || miaStanza.turno?.aperto) return;
    if (miaStanza.numeroTurno < miaStanza.durata) return;
    miaStanza.finita = true;
    aggiornaTutti(miaStanza);
  });

  socket.on('esci', () => {
    if (!sonoInStanza()) return;
    const stanza = miaStanza;
    socket.leave(stanza.codice);
    miaStanza = null;

    // se esce l'host la stanza si chiude per tutti
    if (stanza.host === mioId) {
      io.to(stanza.codice).emit('chiusa');
      io.socketsLeave(stanza.codice);
      clearTimeout(stanza.timer);
      stanze.delete(stanza.codice);
      return;
    }

    stanza.giocatori.delete(mioId);
    aggiornaTutti(stanza);
    chiudiSeTuttiHannoVotato(stanza);
    programmaCancellazione(stanza);
  });

  // connessione persa (schermo bloccato, pagina chiusa...)
  socket.on('disconnect', () => {
    if (!sonoInStanza()) return;
    const giocatore = miaStanza.giocatori.get(mioId);
    // ignora se il giocatore è già rientrato con una nuova connessione
    if (!giocatore || giocatore.socket !== socket.id) return;

    giocatore.online = false;
    aggiornaTutti(miaStanza);
    programmaCancellazione(miaStanza);
  });
});

const porta = process.env.PORT || 3000;
server.listen(porta, () => console.log(`Apri http://localhost:${porta}`));