// BINGO Signaling Server — run with: node server.js
// Works on local network (same WiFi) and internet
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  res.writeHead(200, {'Content-Type': 'text/plain'});
  res.end('BINGO signaling server running');
});

const wss = new WebSocketServer({ server });

// rooms: { roomCode: { host: ws, players: [ws, ws, ws, ws], maxPlayers: N, started: bool } }
const rooms = {};

function broadcast(room, msg, excludeWs = null) {
  room.players.forEach(p => {
    if (p !== excludeWs && p.readyState === 1) {
      p.send(JSON.stringify(msg));
    }
  });
}

wss.on('connection', (ws) => {
  ws.roomCode = null;
  ws.playerIndex = -1;

  ws.on('message', (raw) => {
    let data;
    try { data = JSON.parse(raw); } catch { return; }

    if (data.type === 'create') {
      const code = data.code;
      const max = Math.min(Math.max(parseInt(data.maxPlayers) || 2, 2), 4);
      if (rooms[code]) { ws.send(JSON.stringify({ type: 'error', msg: 'Room already exists' })); return; }
      rooms[code] = { host: ws, players: [ws], maxPlayers: max, started: false, boards: {} };
      ws.roomCode = code;
      ws.playerIndex = 0;
      ws.send(JSON.stringify({ type: 'created', code, playerIndex: 0, maxPlayers: max }));
    }

    else if (data.type === 'join') {
      const code = data.code;
      const room = rooms[code];
      if (!room) { ws.send(JSON.stringify({ type: 'error', msg: 'Room not found' })); return; }
      if (room.started) { ws.send(JSON.stringify({ type: 'error', msg: 'Game already started' })); return; }
      if (room.players.length >= room.maxPlayers) { ws.send(JSON.stringify({ type: 'error', msg: 'Room is full' })); return; }
      ws.roomCode = code;
      ws.playerIndex = room.players.length;
      room.players.push(ws);
      ws.send(JSON.stringify({ type: 'joined', code, playerIndex: ws.playerIndex, maxPlayers: room.maxPlayers }));
      broadcast(room, { type: 'player_joined', count: room.players.length, maxPlayers: room.maxPlayers }, ws);
      // If room full, tell host to start
      if (room.players.length === room.maxPlayers) {
        room.host.send(JSON.stringify({ type: 'room_full', count: room.players.length }));
      }
    }

    else if (data.type === 'start_game') {
      const room = rooms[ws.roomCode];
      if (!room || ws !== room.host) return;
      room.started = true;
      // Host sends boards for all players
      const boards = data.boards; // array of boards, one per player
      room.players.forEach((p, i) => {
        p.send(JSON.stringify({ type: 'game_start', board: boards[i], playerIndex: i, totalPlayers: room.players.length }));
      });
    }

    else if (data.type === 'ready') {
      const room = rooms[ws.roomCode];
      if (!room) return;
      if (!room.readyCount) room.readyCount = 0;
      room.readyCount++;
      if (room.readyCount === room.players.length) {
        // All ready — tell everyone to begin, host goes first
        room.players.forEach((p, i) => {
          p.send(JSON.stringify({ type: 'begin', currentTurn: 0 }));
        });
      }
    }

    else if (data.type === 'mark') {
      const room = rooms[ws.roomCode];
      if (!room) return;
      // Relay mark to all other players
      broadcast(room, { type: 'mark', num: data.num, playerIndex: ws.playerIndex, nextTurn: data.nextTurn }, ws);
    }

    else if (data.type === 'win') {
      const room = rooms[ws.roomCode];
      if (!room) return;
      broadcast(room, { type: 'player_won', playerIndex: ws.playerIndex });
    }
  });

  ws.on('close', () => {
    const room = rooms[ws.roomCode];
    if (!room) return;
    broadcast(room, { type: 'player_left', playerIndex: ws.playerIndex });
    room.players = room.players.filter(p => p !== ws);
    if (room.players.length === 0) delete rooms[ws.roomCode];
    else if (ws === room.host && room.players.length > 0) room.host = room.players[0];
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const { networkInterfaces } = require('os');
  const nets = networkInterfaces();
  console.log(`\n🎲 BINGO Server running!\n`);
  console.log(`  Local:   http://localhost:${PORT}`);
  Object.values(nets).flat().filter(n => n.family === 'IPv4' && !n.internal).forEach(n => {
    console.log(`  Network: http://${n.address}:${PORT}  ← share this with players on same WiFi`);
  });
  console.log('\nKeep this terminal open while playing.\n');
});
