const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
app.use(express.static(__dirname + '/public'));
const server = http.createServer(app);
const io = new Server(server);
const stanze = new Map();

const pulisci = (v, max) => String(v ?? '').trim().slice(0, max);

function nuovoCodice() {
  const lettere = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do c = Array.from({ length: 4 }, () => lettere[Math.floor(Math.random() * lettere.length)]).join('');
  while (stanze.has(c));
  return c;
}

// quello che vedono tutti: l'autore resta segreto finché il turno è aperto
function invia(s) {
  const r = s.round;
  io.to(s.codice).emit('stato', {
    codice: s.codice,
    giocatori: [...s.giocatori.values()]
      .map(g => ({ nome: g.nome, punti: g.punti, guadagno: g.guadagno, online: g.online, votato: g.voto !== null }))
      .sort((a, b) => b.punti - a.punti),
    round: r && { n: s.n, testo: r.testo, opzioni: r.opzioni, aperto: r.aperto, autore: r.aperto ? null : r.autore }
  });
}

function chiudi(s) {
  if (!s.round?.aperto) return;
  s.round.aperto = false;
  for (const g of s.giocatori.values()) {
    if (g.voto !== s.round.autore) continue;
    // 100 punti, più un bonus fino a 50 che si azzera in 20 secondi
    g.guadagno = 100 + Math.max(0, Math.round(50 * (1 - (g.quando - s.round.inizio) / 20000)));
    g.punti += g.guadagno;
  }
  invia(s);
}

function chiudiSeTuttiHannoVotato(s) {
  const online = [...s.giocatori.values()].filter(g => g.online);
  if (online.length && online.every(g => g.voto !== null)) chiudi(s);
}

io.on('connection', socket => {
  let s = null, id = null;

  function entra(stanza, idGiocatore, nome, rispondi) {
    let g = stanza.giocatori.get(idGiocatore);
    if (!g) {
      if (!nome) return rispondi({ errore: 'Scrivi il tuo nome.' });
      if ([...stanza.giocatori.values()].some(x => x.nome.toLowerCase() === nome.toLowerCase()))
        return rispondi({ errore: 'Questo nome è già preso.' });
      g = { nome, punti: 0, guadagno: 0, voto: null, quando: 0 };
      stanza.giocatori.set(idGiocatore, g);
    }
    s = stanza;
    id = idGiocatore;
    g.online = true;
    g.socket = socket.id;
    clearTimeout(s.timer);
    socket.join(s.codice);
    rispondi({ codice: s.codice, host: s.host === id, voto: g.voto });
    invia(s);
  }

  socket.on('crea', (d, rispondi) => {
    const nome = pulisci(d?.nome, 20), gid = pulisci(d?.id, 40);
    if (!nome || !gid || typeof rispondi !== 'function') return rispondi?.({ errore: 'Scrivi il tuo nome.' });
    const stanza = { codice: nuovoCodice(), host: gid, giocatori: new Map(), round: null, n: 0 };
    stanze.set(stanza.codice, stanza);
    entra(stanza, gid, nome, rispondi);
  });

  socket.on('entra', (d, rispondi) => {
    if (typeof rispondi !== 'function') return;
    const stanza = stanze.get(pulisci(d?.codice, 4).toUpperCase());
    const gid = pulisci(d?.id, 40);
    if (!stanza || !gid) return rispondi({ errore: 'Stanza non trovata.' });
    entra(stanza, gid, pulisci(d?.nome, 20), rispondi);
  });

  socket.on('round', d => {
    if (!s || s.host !== id || s.round?.aperto || !Array.isArray(d?.opzioni)) return;
    s.round = {
      testo: pulisci(d.testo, 500),
      autore: pulisci(d.autore, 60),
      opzioni: d.opzioni.slice(0, 100).map(o => pulisci(o, 60)),
      inizio: Date.now(),
      aperto: true
    };
    s.n++;
    for (const g of s.giocatori.values()) { g.voto = null; g.guadagno = 0; }
    invia(s);
  });

  socket.on('vota', scelta => {
    const g = s?.giocatori.get(id);
    if (!g || !s.round?.aperto || g.voto !== null || !s.round.opzioni.includes(scelta)) return;
    g.voto = scelta;
    g.quando = Date.now();
    invia(s);
    chiudiSeTuttiHannoVotato(s);
  });

  socket.on('rivela', () => { if (s && s.host === id) chiudi(s); });

  socket.on('disconnect', () => {
    const g = s?.giocatori.get(id);
    if (!g || g.socket !== socket.id) return;
    g.online = false;
    invia(s);
    if ([...s.giocatori.values()].every(x => !x.online))
      s.timer = setTimeout(() => stanze.delete(s.codice), 10 * 60 * 1000);
  });
});

const porta = process.env.PORT || 3000;
server.listen(porta, () => console.log(`Apri http://localhost:${porta}`));
