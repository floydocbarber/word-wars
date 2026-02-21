(() => {
  'use strict';

  // --- Premium Square Layout ---
  const TW = new Set(['0,0','0,7','0,14','7,0','7,14','14,0','14,7','14,14']);
  const DW = new Set(['1,1','2,2','3,3','4,4','10,10','11,11','12,12','13,13','1,13','2,12','3,11','4,10','10,4','11,3','12,2','13,1','7,7']);
  const TL = new Set(['1,5','1,9','5,1','5,5','5,9','5,13','9,1','9,5','9,9','9,13','13,5','13,9']);
  const DL = new Set(['0,3','0,11','2,6','2,8','3,0','3,7','3,14','6,2','6,6','6,8','6,12','7,3','7,11','8,2','8,6','8,8','8,12','11,0','11,7','11,14','12,6','12,8','14,3','14,11']);
  const LABELS = { tw: 'TW', dw: 'DW', tl: 'TL', dl: 'DL' };

  const LETTER_VALUES = {
    A:1,B:3,C:3,D:2,E:1,F:4,G:2,H:4,I:1,J:8,K:5,L:1,M:3,N:1,O:1,P:3,Q:10,R:1,
    S:1,T:1,U:1,V:4,W:4,X:8,Y:4,Z:10,' ':0
  };

  function getPremium(r, c) {
    const key = `${r},${c}`;
    if (TW.has(key)) return 'tw';
    if (DW.has(key)) return 'dw';
    if (TL.has(key)) return 'tl';
    if (DL.has(key)) return 'dl';
    return null;
  }

  // --- Player ID ---
  function getPlayerId() {
    let id = localStorage.getItem('ww_playerId');
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : 
        'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
          const r = Math.random() * 16 | 0;
          return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
      localStorage.setItem('ww_playerId', id);
    }
    return id;
  }
  const playerId = getPlayerId();

  // --- State ---
  let rack = [];
  let boardTiles = {};
  let serverBoard = [];
  let lastPlayedCells = [];
  let dragState = null;
  let exchangeMode = false;
  let exchangeSelected = new Set();
  let socket = null;
  let myTurn = false;
  let gameOver = false;
  let tileIdCounter = 0;
  let currentDifficulty = 'medium';
  let gameStarted = false;
  let moveNumber = 0;
  let playedWordsLog = [];
  let gameMode = null;
  let myIndex = 0;
  let currentRoomCode = null;
  let currentGameId = null;
  let playerNames = [];
  let playerScores = [];

  // --- Zoom/Pan State ---
  let zoomLevel = 1;
  let panX = 0, panY = 0;
  let isPanning = false;
  let panStartX = 0, panStartY = 0;
  let panStartPanX = 0, panStartPanY = 0;
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastDoubleTap = 0;

  // --- Sound Engine ---
  let audioCtx = null;
  let soundMuted = JSON.parse(localStorage.getItem('ww_muted') || 'false');

  function getAudioCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
  }

  function playSound(type) {
    if (soundMuted) return;
    try {
      const ctx = getAudioCtx();
      const now = ctx.currentTime;
      switch (type) {
        case 'place': {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(800, now);
          osc.frequency.exponentialRampToValueAtTime(400, now + 0.08);
          gain.gain.setValueAtTime(0.15, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
          osc.connect(gain).connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.1);
          break;
        }
        case 'error': {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(200, now);
          osc.frequency.setValueAtTime(150, now + 0.1);
          gain.gain.setValueAtTime(0.12, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
          osc.connect(gain).connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.25);
          break;
        }
        case 'score': {
          [0, 0.08, 0.16].forEach((delay, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime([523, 659, 784][i], now + delay);
            gain.gain.setValueAtTime(0.12, now + delay);
            gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.15);
            osc.connect(gain).connect(ctx.destination);
            osc.start(now + delay);
            osc.stop(now + delay + 0.15);
          });
          break;
        }
        case 'bingo': {
          [0, 0.1, 0.2, 0.3, 0.4].forEach((delay, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime([523, 587, 659, 784, 1047][i], now + delay);
            gain.gain.setValueAtTime(0.15, now + delay);
            gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.2);
            osc.connect(gain).connect(ctx.destination);
            osc.start(now + delay);
            osc.stop(now + delay + 0.2);
          });
          break;
        }
        case 'win': {
          [0, 0.15, 0.3, 0.45, 0.6, 0.75].forEach((delay, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime([523, 659, 784, 1047, 784, 1047][i], now + delay);
            gain.gain.setValueAtTime(0.15, now + delay);
            gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.2);
            osc.connect(gain).connect(ctx.destination);
            osc.start(now + delay);
            osc.stop(now + delay + 0.2);
          });
          break;
        }
        case 'lose': {
          [0, 0.2, 0.4].forEach((delay, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime([392, 330, 262][i], now + delay);
            gain.gain.setValueAtTime(0.12, now + delay);
            gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.3);
            osc.connect(gain).connect(ctx.destination);
            osc.start(now + delay);
            osc.stop(now + delay + 0.3);
          });
          break;
        }
        case 'turn': {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(660, now);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
          osc.connect(gain).connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.12);
          break;
        }
        case 'chat': {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(880, now);
          gain.gain.setValueAtTime(0.06, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
          osc.connect(gain).connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.08);
          break;
        }
      }
    } catch {}
  }

  // --- Haptic ---
  function haptic(ms) {
    try { navigator.vibrate?.(ms || 10); } catch {}
  }

  // --- Leaderboard ---
  function getStats() {
    try { return JSON.parse(localStorage.getItem('ww_stats') || '{}'); } catch { return {}; }
  }
  function saveStats(stats) {
    localStorage.setItem('ww_stats', JSON.stringify(stats));
  }
  function recordGame(result, mode, difficulty, score) {
    const stats = getStats();
    if (!stats.total) stats.total = { wins: 0, losses: 0, ties: 0, highScore: 0, games: 0 };
    if (!stats.ai) stats.ai = {};
    stats.total.games++;
    if (result === 'win') stats.total.wins++;
    else if (result === 'loss') stats.total.losses++;
    else stats.total.ties++;
    if (score > (stats.total.highScore || 0)) stats.total.highScore = score;
    
    if (mode === 'ai') {
      if (!stats.ai[difficulty]) stats.ai[difficulty] = { wins: 0, losses: 0, ties: 0, highScore: 0, games: 0 };
      const d = stats.ai[difficulty];
      d.games++;
      if (result === 'win') d.wins++;
      else if (result === 'loss') d.losses++;
      else d.ties++;
      if (score > (d.highScore || 0)) d.highScore = score;
    }
    saveStats(stats);
  }

  // --- Confetti ---
  function showConfetti() {
    const canvas = document.createElement('canvas');
    canvas.className = 'confetti-canvas';
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    document.getElementById('app').appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const particles = [];
    const colors = ['#f0c040', '#e8922a', '#27ae60', '#3498db', '#e74c3c', '#9b59b6'];
    for (let i = 0; i < 120; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: -20 - Math.random() * 200,
        vx: (Math.random() - 0.5) * 6,
        vy: 2 + Math.random() * 4,
        rot: Math.random() * 360,
        rotV: (Math.random() - 0.5) * 10,
        w: 6 + Math.random() * 6,
        h: 4 + Math.random() * 4,
        color: colors[Math.floor(Math.random() * colors.length)],
        alpha: 1,
      });
    }
    let frame = 0;
    function animate() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.1;
        p.rot += p.rotV;
        if (frame > 60) p.alpha -= 0.015;
        if (p.alpha <= 0) continue;
        alive = true;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot * Math.PI / 180);
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      frame++;
      if (alive && frame < 200) requestAnimationFrame(animate);
      else canvas.remove();
    }
    requestAnimationFrame(animate);
  }

  // --- Socket.IO ---
  function connectSocket() {
    socket = io({ path: '/socket.io' });
    socket.on('connect', () => {
      // Register player ID with server
      socket.emit('registerPlayer', { playerId });
      
      // Don't show start menu if game is already in progress (e.g. app switch reconnect)
      if (gameStarted && !gameOver && currentGameId) {
        // Re-register and resume current game
        socket.emit('resumeGame', { gameId: currentGameId });
        return;
      }
      // Check URL for room code
      const match = window.location.pathname.match(/\/room\/([A-Z0-9]+)/i);
      if (match) {
        showJoinFromLink(match[1].toUpperCase());
      } else {
        showStartMenu();
      }
    });

    socket.on('gameState', (state) => {
      document.getElementById('skip-turn-banner')?.remove();
      
      // Save pre-placed tiles for conflict resolution
      const prePlaced = { ...boardTiles };
      
      serverBoard = state.board;
      moveNumber = state.moveNumber;
      myIndex = state.myIndex;
      gameMode = state.mode;
      currentRoomCode = state.roomCode;
      currentGameId = state.gameId;
      playerNames = state.playerNames;
      playerScores = state.scores;
      gameStarted = state.started;
      
      rack = [];
      for (let i = 0; i < 7; i++) {
        if (state.rack[i]) rack.push({ ...state.rack[i], id: ++tileIdCounter, rackIndex: i });
        else rack.push(null);
      }
      boardTiles = {};
      lastPlayedCells = state.lastPlayedCells || [];
      myTurn = state.currentPlayer === myIndex;
      gameOver = state.gameOver;
      currentDifficulty = state.difficulty || 'medium';

      // Hide menus
      document.querySelector('.start-overlay')?.remove();
      document.querySelector('.lobby-overlay')?.remove();

      updateScoreboard(state);
      updateBagCount(state.bagCount);
      buildBoard();
      renderServerBoard();
      
      // Restore pre-placed tiles that don't conflict with the new board
      if (Object.keys(prePlaced).length > 0) {
        let conflicts = 0;
        for (const [key, tile] of Object.entries(prePlaced)) {
          const [r, c] = key.split(',').map(Number);
          if (serverBoard[r]?.[c]) {
            // Cell is now occupied — conflict, tile stays in rack (server rack already has it)
            conflicts++;
          } else {
            // Cell is still free — find matching tile in rack and re-place it
            const rackIdx = rack.findIndex(t => t && t.letter === tile.letter && t.points === tile.points);
            if (rackIdx !== -1) {
              const rackTile = rack[rackIdx];
              rackTile.rackIndex = rackIdx;
              if (tile.isBlank && tile.chosenLetter) {
                rackTile.isBlank = true;
                rackTile.chosenLetter = tile.chosenLetter;
              }
              boardTiles[key] = rackTile;
              rack[rackIdx] = null;
            }
          }
        }
        if (conflicts > 0) {
          showMessage(`${conflicts} tile${conflicts > 1 ? 's' : ''} returned — cell${conflicts > 1 ? 's' : ''} taken`, 'info');
        }
      }
      
      renderRack();
      renderBoardTiles();
      updateTurnIndicator(state);
      exitExchangeMode();
      updateScorePreview();
      updateCenterHint();

      if (state.gameOver) {
        const myResult = state.winner === -1 ? 'tie' : state.winner === myIndex ? 'win' : 'loss';
        recordGame(myResult, state.mode, state.difficulty, state.scores[myIndex]);
        showGameOver(state);
      }
      
      if (state.bagEmpty && !state._bagNotified) {
        state._bagNotified = true;
        showMessage('Tile bag empty — final rounds!', 'info');
      }
    });

    socket.on('playResult', (result) => {
      if (!result.valid) {
        showMessage(result.error, 'error');
        playSound('error');
      } else {
        showScorePopup(result);
        playSound(result.bingo ? 'bingo' : 'score');
        haptic(30);
        if (result.cells) {
          for (const c of result.cells) {
            const cell = getCell(c.row, c.col);
            if (cell) {
              const tile = cell.querySelector('.tile');
              if (tile) { tile.classList.add('score-glow'); setTimeout(() => tile.classList.remove('score-glow'), 1500); }
            }
          }
        }
      }
    });

    socket.on('exchangeResult', (result) => {
      if (!result.valid) showMessage(result.error, 'error');
      else showMessage(`Exchanged ${result.count} tile(s)`, 'info');
    });

    socket.on('passResult', () => showMessage('Turn passed', 'info'));

    socket.on('aiPlayed', (info) => {
      if (info.exchanged) showMessage(`${info.playerName || 'Computer'} exchanged tiles`, 'info');
      else if (info.passed) showMessage(`${info.playerName || 'Computer'} passed`, 'info');
      else {
        const wordList = info.allWords && info.allWords.length > 1 ? info.allWords.join(', ') : info.mainWord;
        showMessage(`${info.playerName || 'Computer'} played ${wordList} for +${info.score}`, 'info');
      }
    });

    socket.on('opponentPlayed', (info) => {
      if (info.exchanged) showMessage(`${info.playerName} exchanged tiles`, 'info');
      else if (info.passed) showMessage(`${info.playerName} passed`, 'info');
      else {
        const wordList = info.words && info.words.length > 1 ? info.words.join(', ') : info.words?.[0];
        showMessage(`${info.playerName} played ${wordList} for +${info.score}`, 'info');
      }
      playSound('turn');
    });

    socket.on('wordDefinitions', (words) => {
      if (!words.length) return;
      const totalScore = words.reduce((sum, w) => sum + w.score, 0);
      playedWordsLog.unshift({ player: words[0].player, totalScore, words });
      renderWordsList();
    });

    socket.on('roomCreated', (data) => {
      currentRoomCode = data.roomCode;
      showLobby();
    });

    socket.on('lobbyUpdate', (data) => {
      if (data.roomCode) currentRoomCode = data.roomCode;
      // If game is in progress, just update connection indicators — don't show lobby
      if (gameStarted && !gameOver && data.started) {
        updatePlayerConnStatus(data.players);
        return;
      }
      updateLobby(data);
    });

    socket.on('gameStarted', () => {
      // Game state will follow
    });

    socket.on('joinError', (data) => {
      showMessage(data.error, 'error');
      playSound('error');
    });

    socket.on('chatMessage', (msg) => {
      addChatMessage(msg);
      if (msg.sender !== 'System') playSound('chat');
    });

    socket.on('skipAvailable', (data) => {
      // Show a non-intrusive skip button
      if (data.playerIndex === myIndex) return; // Don't show to the disconnected player themselves
      const existing = document.getElementById('skip-turn-banner');
      if (existing) existing.remove();
      const banner = document.createElement('div');
      banner.id = 'skip-turn-banner';
      banner.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:var(--bg-surface,#1a1a2e);border:1px solid var(--glass-border,rgba(255,255,255,0.08));color:var(--text,#e8e8f0);padding:10px 16px;border-radius:12px;z-index:300;display:flex;align-items:center;gap:12px;box-shadow:0 4px 20px rgba(0,0,0,0.4);font-size:0.85rem;';
      banner.innerHTML = `<span>${data.playerName} is still away</span><button id="btn-skip-turn" style="padding:6px 14px;border:none;border-radius:8px;background:var(--accent,#00d2d3);color:var(--bg,#0f0f1a);font-family:inherit;font-weight:700;font-size:0.8rem;cursor:pointer;">Skip Turn</button>`;
      document.getElementById('app').appendChild(banner);
      document.getElementById('btn-skip-turn').addEventListener('click', () => {
        socket.emit('skipTurn');
        banner.remove();
      });
    });

    socket.on('bagEmpty', () => {
      showMessage('Tile bag empty — final rounds!', 'info');
    });
  }

  // --- Start Menu ---
  function showStartMenu() {
    document.querySelector('.start-overlay')?.remove();
    document.querySelector('.lobby-overlay')?.remove();
    const stats = getStats();
    const total = stats.total || {};
    
    const overlay = document.createElement('div');
    overlay.className = 'start-overlay';
    overlay.innerHTML = `
      <div class="start-box">
        <h1 class="start-title">WORD WARS</h1>
        <p class="start-sub">Scrabble-style word game</p>
        ${total.games ? `<div class="stats-mini">
          <span>🏆 ${total.wins || 0}W</span>
          <span>💀 ${total.losses || 0}L</span>
          <span>⭐ ${total.highScore || 0}</span>
        </div>` : ''}
        <div class="my-games-section" style="display:none"></div>
        <div class="start-buttons">
          <button class="start-btn start-ai-btn">🤖 Play vs AI</button>
          <button class="start-btn start-mp-btn">👥 Multiplayer</button>
        </div>
        <div class="ai-options" style="display:none">
          <div class="difficulty-select">
            <label>Difficulty</label>
            <div class="diff-buttons">
              <button class="diff-btn" data-diff="easy">Easy</button>
              <button class="diff-btn selected" data-diff="medium">Medium</button>
              <button class="diff-btn" data-diff="hard">Hard</button>
            </div>
          </div>
          ${renderAIStats(stats)}
          <button class="start-play-btn">Play</button>
          <button class="start-back-btn">← Back</button>
        </div>
        <div class="mp-options" style="display:none">
          <input type="text" class="name-input" placeholder="Your name" maxlength="16" value="${localStorage.getItem('ww_name') || ''}">
          <button class="start-btn mp-create-btn">Create Room</button>
          <div class="mp-create-options" style="display:none">
            <label>Players</label>
            <div class="diff-buttons">
              <button class="diff-btn selected" data-count="2">2</button>
              <button class="diff-btn" data-count="3">3</button>
              <button class="diff-btn" data-count="4">4</button>
            </div>
            <button class="start-play-btn mp-create-go">Create</button>
          </div>
          <div class="mp-join-section">
            <input type="text" class="room-input" placeholder="Room code (e.g. ABCDE)" maxlength="6">
            <button class="start-btn mp-join-btn">Join Room</button>
          </div>
          <button class="start-back-btn mp-back">← Back</button>
        </div>
      </div>`;
    document.getElementById('app').appendChild(overlay);

    // Load My Games
    loadMyGames(overlay);

    let selectedDiff = 'medium';
    let selectedPlayers = 2;

    overlay.querySelector('.start-ai-btn').addEventListener('click', () => {
      overlay.querySelector('.start-buttons').style.display = 'none';
      overlay.querySelector('.stats-mini')?.style && (overlay.querySelector('.stats-mini').style.display = 'none');
      overlay.querySelector('.my-games-section').style.display = 'none';
      overlay.querySelector('.ai-options').style.display = 'block';
    });

    overlay.querySelector('.start-mp-btn').addEventListener('click', () => {
      overlay.querySelector('.start-buttons').style.display = 'none';
      overlay.querySelector('.stats-mini')?.style && (overlay.querySelector('.stats-mini').style.display = 'none');
      overlay.querySelector('.my-games-section').style.display = 'none';
      overlay.querySelector('.mp-options').style.display = 'block';
    });

    overlay.querySelectorAll('.start-back-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        overlay.querySelector('.ai-options').style.display = 'none';
        overlay.querySelector('.mp-options').style.display = 'none';
        overlay.querySelector('.start-buttons').style.display = 'flex';
        if (overlay.querySelector('.stats-mini')) overlay.querySelector('.stats-mini').style.display = 'flex';
        // Re-show my games
        loadMyGames(overlay);
      });
    });

    overlay.querySelectorAll('.ai-options .diff-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        overlay.querySelectorAll('.ai-options .diff-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        selectedDiff = btn.dataset.diff;
      });
    });

    overlay.querySelector('.ai-options .start-play-btn').addEventListener('click', () => {
      currentDifficulty = selectedDiff;
      gameMode = 'ai';
      gameStarted = true;
      playedWordsLog = [];
      renderWordsList();
      overlay.remove();
      socket.emit('newAIGame', { difficulty: selectedDiff });
    });

    overlay.querySelector('.mp-create-btn').addEventListener('click', () => {
      overlay.querySelector('.mp-create-btn').style.display = 'none';
      overlay.querySelector('.mp-create-options').style.display = 'block';
    });

    overlay.querySelectorAll('.mp-create-options .diff-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        overlay.querySelectorAll('.mp-create-options .diff-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        selectedPlayers = parseInt(btn.dataset.count);
      });
    });

    overlay.querySelector('.mp-create-go').addEventListener('click', () => {
      const name = overlay.querySelector('.name-input').value.trim() || 'Player';
      localStorage.setItem('ww_name', name);
      gameMode = 'multiplayer';
      playedWordsLog = [];
      renderWordsList();
      socket.emit('createRoom', { maxPlayers: selectedPlayers, name });
    });

    overlay.querySelector('.mp-join-btn').addEventListener('click', () => {
      const code = overlay.querySelector('.room-input').value.trim().toUpperCase();
      if (!code) { showMessage('Enter a room code', 'error'); return; }
      const name = overlay.querySelector('.name-input').value.trim() || 'Player';
      localStorage.setItem('ww_name', name);
      gameMode = 'multiplayer';
      playedWordsLog = [];
      renderWordsList();
      socket.emit('joinRoom', { roomCode: code, name });
    });
  }

  function loadMyGames(overlay) {
    const section = overlay.querySelector('.my-games-section');
    if (!section || !socket?.connected) return;
    
    socket.emit('getMyGames', {}, (games) => {
      // Only show active (non-finished) games
      const activeGames = games.filter(g => !g.gameOver);
      if (activeGames.length === 0) {
        section.style.display = 'none';
        return;
      }
      
      section.style.display = 'block';
      section.innerHTML = `
        <div class="my-games-header">
          <span>📋 My Games (${activeGames.length})</span>
        </div>
        <div class="my-games-list">
          ${activeGames.map(g => `
            <div class="my-game-card ${g.isMyTurn ? 'my-turn' : ''}" data-game-id="${g.gameId}">
              <div class="my-game-info">
                <div class="my-game-opponent">${g.mode === 'ai' ? '🤖' : '👥'} vs ${escapeHtml(g.opponent)}</div>
                <div class="my-game-score">${g.scores.map(s => s.score).join(' - ')}</div>
                <div class="my-game-turn">${g.isMyTurn ? '🟢 Your turn' : '⏳ Waiting'}</div>
              </div>
              <div class="my-game-actions">
                <button class="my-game-resume">Play</button>
                <button class="my-game-abandon">✕</button>
              </div>
            </div>
          `).join('')}
        </div>`;
      
      // Attach event handlers
      section.querySelectorAll('.my-game-card').forEach(card => {
        const gameId = card.dataset.gameId;
        card.querySelector('.my-game-resume').addEventListener('click', (e) => {
          e.stopPropagation();
          resumeGame(gameId);
        });
        card.querySelector('.my-game-abandon').addEventListener('click', (e) => {
          e.stopPropagation();
          if (confirm('Abandon this game?')) {
            socket.emit('abandonGame', { gameId }, () => {
              loadMyGames(overlay);
            });
          }
        });
        // Click anywhere on card to resume
        card.addEventListener('click', () => {
          resumeGame(gameId);
        });
      });
    });
  }

  function resumeGame(gameId) {
    gameStarted = true;
    currentGameId = gameId;
    playedWordsLog = [];
    renderWordsList();
    socket.emit('resumeGame', { gameId });
  }

  function renderAIStats(stats) {
    if (!stats.ai) return '';
    const diffs = ['easy', 'medium', 'hard'];
    let html = '<div class="ai-stats">';
    for (const d of diffs) {
      const s = stats.ai[d];
      if (!s || !s.games) continue;
      html += `<div class="ai-stat-row"><span class="ai-stat-diff">${d}</span><span>${s.wins}W/${s.losses}L</span><span>⭐${s.highScore}</span></div>`;
    }
    html += '</div>';
    return html;
  }

  function showJoinFromLink(roomCode) {
    document.querySelector('.start-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'start-overlay';
    overlay.innerHTML = `
      <div class="start-box">
        <h1 class="start-title">WORD WARS</h1>
        <p class="start-sub">Join room <strong>${roomCode}</strong></p>
        <input type="text" class="name-input" placeholder="Your name" maxlength="16" value="${localStorage.getItem('ww_name') || ''}">
        <button class="start-play-btn join-go-btn">Join Game</button>
        <button class="start-back-btn">← Main Menu</button>
      </div>`;
    document.getElementById('app').appendChild(overlay);
    
    overlay.querySelector('.join-go-btn').addEventListener('click', () => {
      const name = overlay.querySelector('.name-input').value.trim() || 'Player';
      localStorage.setItem('ww_name', name);
      gameMode = 'multiplayer';
      playedWordsLog = [];
      socket.emit('joinRoom', { roomCode, name });
    });
    overlay.querySelector('.start-back-btn').addEventListener('click', () => {
      window.history.pushState({}, '', '/');
      overlay.remove();
      showStartMenu();
    });
  }

  // --- Lobby ---
  function showLobby() {
    document.querySelector('.start-overlay')?.remove();
    document.querySelector('.lobby-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'lobby-overlay';
    overlay.innerHTML = `
      <div class="lobby-box">
        <h2>Room: <span class="lobby-code">${currentRoomCode}</span></h2>
        <div class="lobby-link-row">
          <input type="text" class="lobby-link" readonly value="${window.location.origin}/room/${currentRoomCode}">
          <button class="lobby-copy-btn">📋</button>
        </div>
        <div class="lobby-players"></div>
        <div class="lobby-waiting">Waiting for players...</div>
        <button class="lobby-start-btn start-play-btn" style="display:none">Start Game</button>
        <button class="lobby-leave-btn start-back-btn">Leave</button>
      </div>`;
    document.getElementById('app').appendChild(overlay);

    overlay.querySelector('.lobby-copy-btn').addEventListener('click', () => {
      const link = overlay.querySelector('.lobby-link').value;
      navigator.clipboard?.writeText(link).then(() => showMessage('Link copied!', 'info'));
    });

    overlay.querySelector('.lobby-start-btn').addEventListener('click', () => {
      socket.emit('startGame');
    });

    overlay.querySelector('.lobby-leave-btn').addEventListener('click', () => {
      overlay.remove();
      window.history.pushState({}, '', '/');
      showStartMenu();
    });
  }

  function updateLobby(data) {
    if (data.roomCode) currentRoomCode = data.roomCode;
    const overlay = document.querySelector('.lobby-overlay');
    if (!overlay) {
      // Only show lobby if game hasn't started yet
      if (!gameStarted || gameOver) showLobby();
      return;
    }
    
    const playersDiv = overlay.querySelector('.lobby-players');
    playersDiv.innerHTML = data.players.map((p, i) => 
      `<div class="lobby-player ${p.connected ? '' : 'disconnected'}">
        <span class="lobby-player-num">${i + 1}.</span>
        <span>${p.name}</span>
        ${i === 0 ? '<span class="lobby-host">👑</span>' : ''}
        ${!p.connected ? '<span class="lobby-dc">disconnected</span>' : ''}
      </div>`
    ).join('');
    
    const waiting = overlay.querySelector('.lobby-waiting');
    waiting.textContent = data.players.length < data.maxPlayers 
      ? `Waiting for players... (${data.players.length}/${data.maxPlayers})`
      : 'Room full!';
    
    const startBtn = overlay.querySelector('.lobby-start-btn');
    if (data.players.length >= 2 && !data.started) startBtn.style.display = 'block';
    else startBtn.style.display = 'none';
  }

  // --- Player connection status (in-game, no overlay) ---
  let playerConnected = [];
  
  function updatePlayerConnStatus(players) {
    playerConnected = players.map(p => p.connected);
    // Update scoreboard indicators
    const scoreboard = document.getElementById('scoreboard');
    const playerDivs = scoreboard.querySelectorAll('.player');
    playerDivs.forEach((div, i) => {
      if (i < players.length) {
        div.classList.toggle('disconnected', !players[i].connected);
      }
    });
  }

  // --- Scoreboard ---
  function updateScoreboard(state) {
    const scoreboard = document.getElementById('scoreboard');
    const numPlayers = state.playerNames.length;
    
    if (numPlayers > 2) {
      scoreboard.innerHTML = '';
      const title = document.createElement('div');
      title.className = 'game-title-sm';
      title.textContent = 'WW';
      scoreboard.appendChild(title);
      for (let i = 0; i < numPlayers; i++) {
        const div = document.createElement('div');
        const isMe = i === state.myIndex;
        div.className = `player ${state.currentPlayer === i ? 'active' : ''}`;
        div.innerHTML = `<span class="player-name">${isMe ? state.playerNames[i] + ' (you)' : state.playerNames[i]}</span><span class="player-score">${state.scores[i]}</span>`;
        scoreboard.appendChild(div);
      }
    } else {
      const p1 = state.playerNames[0];
      const p2 = state.playerNames[1];
      const isMe0 = state.myIndex === 0;
      const isMe1 = state.myIndex === 1;
      scoreboard.innerHTML = `
        <div class="player ${state.currentPlayer === 0 ? 'active' : ''}">
          <span class="player-name">${isMe0 ? p1 + ' (you)' : p1}</span>
          <span class="player-score">${state.scores[0]}</span>
        </div>
        <div class="game-title">WORD WARS</div>
        <div class="player ${state.currentPlayer === 1 ? 'active' : ''}">
          <span class="player-name">${isMe1 ? p2 + ' (you)' : p2}</span>
          <span class="player-score">${state.scores[1]}</span>
        </div>`;
    }
  }

  function updateBagCount(count) {
    document.getElementById('bag-count').textContent = count;
  }

  function updateTurnIndicator(state) {
    const el = document.getElementById('turn-indicator');
    el.style.display = 'none';
    if (!state.gameOver && state.currentPlayer === state.myIndex) {
      playSound('turn');
    }
  }

  function updateCenterHint() {
    const centerCell = document.querySelector('.cell[data-row="7"][data-col="7"]');
    if (!centerCell) return;
    if (moveNumber === 0 && !serverBoard[7]?.[7]) centerCell.classList.add('center-hint-pulse');
    else centerCell.classList.remove('center-hint-pulse');
  }

  // --- Messages & Popups ---
  function showMessage(text, type) {
    const el = document.getElementById('message');
    el.textContent = text;
    el.className = `message ${type}`;
    el.style.display = 'block';
    clearTimeout(el._timeout);
    el._timeout = setTimeout(() => { el.style.display = 'none'; }, 3000);
  }

  function showScorePopup(result) {
    const popup = document.createElement('div');
    popup.className = 'score-popup';
    const wordTexts = result.words.map(w => `${w.word} (+${w.score})`).join('  ');
    popup.innerHTML = `<div class="score-points">+${result.score}</div><div class="score-words">${wordTexts}</div>${result.bingo ? '<div class="score-bingo">🎯 BINGO! +50</div>' : ''}`;
    document.getElementById('app').appendChild(popup);
    requestAnimationFrame(() => popup.classList.add('show'));
    setTimeout(() => { popup.classList.add('fade'); setTimeout(() => popup.remove(), 400); }, 2200);
  }

  function showGameOver(state) {
    document.querySelector('.game-over-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'game-over-overlay';
    const iWon = state.winner === myIndex;
    const isTie = state.winner === -1;
    let msg = isTie ? "It's a tie!" : iWon ? 'You win! 🎉' : `${state.playerNames[state.winner]} wins!`;
    
    if (iWon) { playSound('win'); showConfetti(); }
    else if (!isTie) playSound('lose');
    
    let scoresHtml = state.playerNames.map((n, i) => 
      `<div>${i === myIndex ? n + ' (you)' : n}: <strong>${state.scores[i]}</strong> ${state.rackPenalties[i] ? `<span class="penalty">(-${state.rackPenalties[i]})</span>` : ''}</div>`
    ).join('');
    
    overlay.innerHTML = `
      <div class="game-over-box">
        <h2>${msg}</h2>
        <p class="go-reason">${state.endReason}</p>
        <div class="go-scores">${scoresHtml}</div>
        <button id="btn-new-game" class="action-btn primary">New Game</button>
      </div>`;
    document.getElementById('app').appendChild(overlay);
    document.getElementById('btn-new-game').addEventListener('click', () => {
      overlay.remove();
      currentGameId = null;
      window.history.pushState({}, '', '/');
      showStartMenu();
    });
  }

  // --- Cell lookup cache ---
  const cellCache = {};
  function getCell(r, c) {
    const key = `${r},${c}`;
    if (!cellCache[key]) cellCache[key] = document.querySelector(`.cell[data-row="${r}"][data-col="${c}"]`);
    return cellCache[key];
  }
  function clearCellCache() { for (const k in cellCache) delete cellCache[k]; }

  // Debounce helper
  let _scorePreviewTimer = null;
  function debouncedScorePreview() {
    if (_scorePreviewTimer) cancelAnimationFrame(_scorePreviewTimer);
    _scorePreviewTimer = requestAnimationFrame(() => { _scorePreviewTimer = null; updateScorePreview(); });
  }

  // Track cells with highlight classes for fast cleanup
  let _highlightedCells = [];

  // --- Board ---
  function buildBoard() {
    const board = document.getElementById('board');
    board.innerHTML = '';
    clearCellCache();
    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 15; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.row = r;
        cell.dataset.col = c;
        const key = `${r},${c}`;
        let type = '';
        if (TW.has(key)) type = 'tw';
        else if (DW.has(key)) type = 'dw';
        else if (TL.has(key)) type = 'tl';
        else if (DL.has(key)) type = 'dl';
        if (type) {
          cell.classList.add(type);
          cell.innerHTML = key === '7,7' ? '<span class="cell-label">★</span>' : `<span class="cell-label">${LABELS[type]}</span>`;
          if (key === '7,7') cell.classList.add('center');
        }
        board.appendChild(cell);
      }
    }
  }

  function renderServerBoard() {
    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 15; c++) {
        const tile = serverBoard[r]?.[c];
        if (!tile) continue;
        const cell = getCell(r, c);
        if (!cell) continue;
        const el = document.createElement('div');
        el.className = 'tile committed';
        const isLastPlayed = lastPlayedCells.some(lp => lp.row === r && lp.col === c);
        const lastPlayerIdx = lastPlayedCells.find(lp => lp.row === r && lp.col === c)?.playerIdx;
        if (isLastPlayed) {
          if (lastPlayerIdx === myIndex) el.classList.add('last-played');
          else el.classList.add('ai-played');
        }
        if (tile.isBlank) el.classList.add('blank-tile');
        el.innerHTML = `<span class="tile-letter">${tile.letter}</span><span class="tile-points">${tile.isBlank ? '' : (tile.points || '')}</span>`;
        cell.appendChild(el);
      }
    }
  }

  function renderRack() {
    const rackEl = document.getElementById('rack');
    rackEl.innerHTML = '';
    for (let i = 0; i < 7; i++) {
      const slot = document.createElement('div');
      slot.className = 'rack-slot';
      slot.dataset.index = i;
      if (rack[i]) {
        const tile = rack[i];
        const el = document.createElement('div');
        el.className = 'tile';
        el.dataset.source = 'rack';
        el.dataset.index = i;
        if (tile.letter === ' ') el.classList.add('blank-tile');
        el.innerHTML = `<span class="tile-letter">${tile.letter === ' ' ? '' : tile.letter}</span><span class="tile-points">${tile.points || ''}</span>`;
        if (exchangeMode) {
          if (exchangeSelected.has(i)) el.classList.add('exchange-selected');
          el.addEventListener('pointerdown', (e) => { e.preventDefault(); toggleExchangeSelect(i); });
        } else {
          el.addEventListener('pointerdown', onPointerDown);
        }
        slot.appendChild(el);
      }
      rackEl.appendChild(slot);
    }
  }

  function renderBoardTiles() {
    document.querySelectorAll('.cell .tile:not(.committed)').forEach(t => t.remove());
    for (const [key, tile] of Object.entries(boardTiles)) {
      const [r, c] = key.split(',').map(Number);
      const cell = getCell(r, c);
      if (!cell || cell.querySelector('.tile.committed')) continue;
      const el = document.createElement('div');
      el.className = 'tile pending';
      el.dataset.source = 'board';
      el.dataset.index = key;
      if (tile.isBlank) el.classList.add('blank-tile');
      const displayLetter = tile.isBlank && tile.chosenLetter ? tile.chosenLetter : (tile.letter === ' ' ? '' : tile.letter);
      el.innerHTML = `<span class="tile-letter">${displayLetter}</span><span class="tile-points">${tile.isBlank ? '' : (tile.points || '')}</span>`;
      if (!exchangeMode) el.addEventListener('pointerdown', onPointerDown);
      cell.appendChild(el);
    }
    debouncedScorePreview();
  }

  // --- Word checking ---
  const wordCheckCache = new Map();
  
  async function checkWordValid(word) {
    const w = word.toUpperCase();
    if (wordCheckCache.has(w)) return wordCheckCache.get(w);
    return new Promise(resolve => {
      socket.emit('checkWord', { word: w }, (result) => {
        wordCheckCache.set(w, result.valid);
        resolve(result.valid);
      });
    });
  }

  // --- Score Preview ---
  function clearHighlights() {
    for (const c of _highlightedCells) c.classList.remove('word-highlight', 'word-valid', 'word-invalid');
    _highlightedCells = [];
  }

  function updateScorePreview() {
    const previewEl = document.getElementById('score-preview');
    document.querySelector('.board-score-tag')?.remove();
    
    const placed = Object.entries(boardTiles);
    if (placed.length === 0) {
      previewEl.style.display = 'none';
      clearHighlights();
      return;
    }
    clearHighlights();
    
    const tempBoard = serverBoard.map(r => r ? r.slice() : Array(15).fill(null));
    const placedTiles = [];
    for (const [key, tile] of placed) {
      const [r, c] = key.split(',').map(Number);
      const displayLetter = tile.isBlank && tile.chosenLetter ? tile.chosenLetter : (tile.letter === ' ' ? '' : tile.letter);
      tempBoard[r][c] = { letter: displayLetter, points: tile.isBlank ? 0 : tile.points, isBlank: tile.isBlank || false };
      placedTiles.push({ row: r, col: c });
    }
    const rows = new Set(placedTiles.map(t => t.row));
    const cols = new Set(placedTiles.map(t => t.col));
    let isHorizontal;
    if (placedTiles.length === 1) {
      // Single tile: check adjacent committed tiles to infer direction
      const { row, col } = placedTiles[0];
      const hasHorizNeighbor = (col > 0 && tempBoard[row][col-1]) || (col < 14 && tempBoard[row][col+1]);
      const hasVertNeighbor = (row > 0 && tempBoard[row-1]?.[col]) || (row < 14 && tempBoard[row+1]?.[col]);
      isHorizontal = hasHorizNeighbor || !hasVertNeighbor;
    } else {
      isHorizontal = rows.size === 1;
    }
    
    const allWordCells = [];
    const mainWord = getWordCells(tempBoard, placedTiles[0].row, placedTiles[0].col, isHorizontal);
    if (mainWord && mainWord.length >= 2) allWordCells.push(mainWord);
    
    for (const t of placedTiles) {
      const crossWord = getWordCells(tempBoard, t.row, t.col, !isHorizontal);
      if (crossWord && crossWord.length >= 2) allWordCells.push(crossWord);
    }
    
    const wordStrings = allWordCells.map(wc => wc.map(c => c.letter).join(''));
    
    Promise.all(wordStrings.map(w => checkWordValid(w))).then(validities => {
      clearHighlights();
      document.querySelector('.board-score-tag')?.remove();
      
      let allValid = true;
      for (let i = 0; i < allWordCells.length; i++) {
        const isValid = validities[i];
        if (!isValid) allValid = false;
        const cssClass = isValid ? 'word-valid' : 'word-invalid';
        for (const c of allWordCells[i]) {
          const cell = getCell(c.row, c.col);
          if (cell) {
            cell.classList.add(cssClass);
            if (!isValid) cell.classList.remove('word-valid');
            _highlightedCells.push(cell);
          }
        }
      }
      
      const score = calculatePreviewScore(tempBoard, placedTiles, isHorizontal);
      previewEl.style.display = 'none';
      
      if (score !== null && mainWord && mainWord.length >= 2) {
        // Anchor tag to first placed tile for stability (doesn't jump as you add tiles)
        const anchorCell = placedTiles[0];
        const cellEl = getCell(anchorCell.row, anchorCell.col);
        if (cellEl) {
          const tag = document.createElement('div');
          tag.className = 'board-score-tag' + (allValid ? ' tag-valid' : ' tag-invalid');
          if (allValid) {
            tag.textContent = `+${score}`;
          } else {
            const invalidWords = wordStrings.filter((w, i) => !validities[i]);
            tag.textContent = invalidWords.map(w => w).join(', ') + ' ✗';
          }
          
          const boardContainer = document.getElementById('board-container');
          const cellRect = cellEl.getBoundingClientRect();
          const containerRect = boardContainer.getBoundingClientRect();
          
          let tagLeft, tagTop;
          if (isHorizontal) {
            // Horizontal word: place tag above or below the word (not to the right where next letter goes)
            tagLeft = cellRect.left - containerRect.left + (cellRect.width / 2);
            // Try above first
            tagTop = cellRect.top - containerRect.top - 4;
            tag.style.transform = 'translate(-50%, -100%)';
            // If above would go off-screen, place below
            if (tagTop < 20) {
              tagTop = cellRect.bottom - containerRect.top + 4;
              tag.style.transform = 'translateX(-50%)';
            }
          } else {
            // Vertical word: place tag to the left or right (not below where next letter goes)
            tagTop = cellRect.top - containerRect.top + (cellRect.height / 2);
            // Try right first
            tagLeft = cellRect.right - containerRect.left + 4;
            tag.style.transform = 'translateY(-50%)';
            // If right would go off-screen, place left
            if (tagLeft + 60 > containerRect.width) {
              tagLeft = cellRect.left - containerRect.left - 4;
              tag.style.transform = 'translate(-100%, -50%)';
            }
          }
          
          tag.style.left = tagLeft + 'px';
          tag.style.top = tagTop + 'px';
          boardContainer.appendChild(tag);
        }
      }
    });
  }

  function getWordCells(board, row, col, horizontal) {
    const cells = [];
    if (horizontal) {
      let c = col;
      while (c > 0 && board[row][c - 1] !== null) c--;
      while (c < 15 && board[row][c] !== null) { cells.push({ row, col: c, letter: board[row][c].letter, points: board[row][c].points }); c++; }
    } else {
      let r = row;
      while (r > 0 && board[r - 1][col] !== null) r--;
      while (r < 15 && board[r][col] !== null) { cells.push({ row: r, col, letter: board[r][col].letter, points: board[r][col].points }); r++; }
    }
    return cells.length >= 2 ? cells : null;
  }

  function calculatePreviewScore(tempBoard, placedTiles, isHorizontal) {
    const placedSet = new Set(placedTiles.map(t => `${t.row},${t.col}`));
    let totalScore = 0;
    const mainWord = getWordCells(tempBoard, placedTiles[0].row, placedTiles[0].col, isHorizontal);
    if (!mainWord || mainWord.length < 2) return null;
    let ws = 0, wm = 1;
    for (const c of mainWord) {
      let ls = c.points;
      if (placedSet.has(`${c.row},${c.col}`)) {
        const prem = getPremium(c.row, c.col);
        if (prem === 'dl') ls *= 2; else if (prem === 'tl') ls *= 3;
        else if (prem === 'dw') wm *= 2; else if (prem === 'tw') wm *= 3;
      }
      ws += ls;
    }
    totalScore += ws * wm;
    for (const t of placedTiles) {
      const cw = getWordCells(tempBoard, t.row, t.col, !isHorizontal);
      if (!cw || cw.length < 2) continue;
      let cs = 0, cm = 1;
      for (const c of cw) {
        let ls = c.points;
        if (c.row === t.row && c.col === t.col) {
          const prem = getPremium(t.row, t.col);
          if (prem === 'dl') ls *= 2; else if (prem === 'tl') ls *= 3;
          else if (prem === 'dw') cm *= 2; else if (prem === 'tw') cm *= 3;
        }
        cs += ls;
      }
      totalScore += cs * cm;
    }
    if (placedTiles.length === 7) totalScore += 50;
    return totalScore;
  }

  // --- Words Panel ---
  function renderWordsList() {
    const list = document.getElementById('words-list');
    if (!list) return;
    list.innerHTML = '';
    for (const turn of playedWordsLog) {
      const entry = document.createElement('div');
      entry.className = 'word-entry';
      const isMe = turn.player === playerNames[myIndex];
      const playerClass = isMe ? 'word-player-you' : 'word-player-cpu';
      let html = `<div class="word-header"><span class="word-player ${playerClass}">${turn.player}</span><span class="word-score">+${turn.totalScore}</span></div>`;
      for (const w of turn.words) {
        html += `<div class="word-sub-entry"><span class="word-text">${w.word}</span><span class="word-sub-score">(+${w.score})</span><span class="word-def">${w.definition || '...'}</span></div>`;
      }
      entry.innerHTML = html;
      list.appendChild(entry);
    }
  }

  // --- Chat ---
  function addChatMessage(msg) {
    const list = document.getElementById('chat-messages');
    if (!list) return;
    const div = document.createElement('div');
    div.className = `chat-msg ${msg.sender === 'System' ? 'chat-system' : ''}`;
    div.innerHTML = `<strong>${msg.sender}:</strong> ${escapeHtml(msg.text)}`;
    list.appendChild(div);
    list.scrollTop = list.scrollHeight;
    
    const panel = document.getElementById('chat-panel');
    if (panel && panel.style.display === 'none') {
      const btn = document.getElementById('btn-chat');
      if (btn) btn.classList.add('has-unread');
    }
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // --- Drag & Drop ---
  function onPointerDown(e) {
    if (gameOver || exchangeMode) return;
    e.preventDefault();
    e.stopPropagation();
    const tileEl = e.currentTarget;
    const source = tileEl.dataset.source;
    const index = tileEl.dataset.index;
    let tile, rackIdx;
    if (source === 'rack') {
      rackIdx = parseInt(index);
      tile = rack[rackIdx];
      if (!tile) return;
      rack[rackIdx] = null;
    } else {
      tile = boardTiles[index];
      if (!tile) return;
      rackIdx = tile.rackIndex;
      delete boardTiles[index];
    }
    const ghost = document.createElement('div');
    ghost.className = 'tile-ghost';
    const displayLetter = tile.isBlank && tile.chosenLetter ? tile.chosenLetter : (tile.letter === ' ' ? '' : tile.letter);
    ghost.innerHTML = `<span class="tile-letter">${displayLetter}</span><span class="tile-points">${tile.isBlank ? '' : (tile.points || '')}</span>`;
    document.body.appendChild(ghost);
    ghost.style.left = e.clientX + 'px';
    ghost.style.top = e.clientY + 'px';
    dragState = { tile, rackIdx, ghost, source, fromRackIdx: source === 'rack' ? rackIdx : -1, lastHoverSlot: -1 };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    renderRack();
    renderBoardTiles();
  }

  function onPointerMove(e) {
    if (!dragState) return;
    dragState.ghost.style.left = e.clientX + 'px';
    dragState.ghost.style.top = e.clientY + 'px';
    document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (target) {
      const cell = target.closest('.cell');
      const slot = target.closest('.rack-slot');
      if (cell && !cell.querySelector('.tile')) cell.classList.add('drag-over');
      else if (slot) {
        slot.classList.add('drag-over');
        // Live rack reordering: shift tiles as you drag over
        if (dragState.source === 'rack') {
          const hoverIdx = parseInt(slot.dataset.index);
          if (hoverIdx !== dragState.lastHoverSlot) {
            dragState.lastHoverSlot = hoverIdx;
            // Find current empty slot (where dragged tile was removed)
            const emptyIdx = rack.findIndex(t => t === null);
            if (emptyIdx !== -1 && emptyIdx !== hoverIdx) {
              // Shift tiles to make space at hoverIdx
              const removed = rack.splice(emptyIdx, 1); // remove the null
              rack.splice(hoverIdx, 0, removed[0]); // insert null at hover position
              renderRack();
            }
          }
        }
      }
    }
  }

  function onPointerUp(e) {
    if (!dragState) return;
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    const { tile, rackIdx, ghost } = dragState;
    ghost.remove();
    dragState = null;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    let placed = false;
    const wasFirstPlacement = Object.keys(boardTiles).length === 0;
    if (target) {
      const cell = target.closest('.cell');
      const slot = target.closest('.rack-slot');
      if (cell && !cell.querySelector('.tile')) {
        const r = parseInt(cell.dataset.row);
        const c = parseInt(cell.dataset.col);
        if (tile.letter === ' ' && !tile.chosenLetter) {
          tile.isBlank = true; tile.rackIndex = rackIdx;
          boardTiles[`${r},${c}`] = tile; placed = true;
          playSound('place'); haptic();
          if (wasFirstPlacement) zoomToCell(r, c);
          renderRack(); renderBoardTiles();
          promptBlankLetter((letter) => { tile.chosenLetter = letter; renderBoardTiles(); });
          return;
        }
        tile.rackIndex = rackIdx;
        boardTiles[`${r},${c}`] = tile; placed = true;
        playSound('place'); haptic();
        if (wasFirstPlacement) zoomToCell(r, c);
      } else if (slot) {
        const idx = parseInt(slot.dataset.index);
        if (tile.isBlank) delete tile.chosenLetter;
        // Place tile in the null slot (already shifted by live reorder)
        const emptyIdx = rack.findIndex(t => t === null);
        if (emptyIdx !== -1) rack[emptyIdx] = tile;
        else rack[idx] = tile;
        placed = true;
      }
    }
    if (!placed) {
      const boardEl = document.getElementById('board');
      const boardRect = boardEl.getBoundingClientRect();
      const cellSize = boardRect.width / 15;
      const relX = e.clientX - boardRect.left;
      const relY = e.clientY - boardRect.top;
      const snapCol = Math.round(relX / cellSize - 0.5);
      const snapRow = Math.round(relY / cellSize - 0.5);
      const maxSnapDist = cellSize * 1.5;
      if (snapRow >= 0 && snapRow < 15 && snapCol >= 0 && snapCol < 15 &&
          relX >= -maxSnapDist && relX <= boardRect.width + maxSnapDist &&
          relY >= -maxSnapDist && relY <= boardRect.height + maxSnapDist) {
        const snapCell = document.querySelector(`.cell[data-row="${snapRow}"][data-col="${snapCol}"]`);
        if (snapCell && !snapCell.querySelector('.tile') && !boardTiles[`${snapRow},${snapCol}`]) {
          if (tile.letter === ' ' && !tile.chosenLetter) {
            tile.isBlank = true; tile.rackIndex = rackIdx;
            boardTiles[`${snapRow},${snapCol}`] = tile; placed = true;
            playSound('place'); haptic();
            if (wasFirstPlacement) zoomToCell(snapRow, snapCol);
            renderRack(); renderBoardTiles();
            promptBlankLetter((letter) => { tile.chosenLetter = letter; renderBoardTiles(); });
            return;
          }
          tile.rackIndex = rackIdx;
          boardTiles[`${snapRow},${snapCol}`] = tile; placed = true;
          playSound('place'); haptic();
          if (wasFirstPlacement) zoomToCell(snapRow, snapCol);
        }
      }
    }
    if (!placed) {
      if (tile.isBlank) delete tile.chosenLetter;
      const emptyIdx = rack.findIndex(t => t === null);
      if (emptyIdx !== -1) rack[emptyIdx] = tile;
    }
    renderRack();
    renderBoardTiles();
  }

  function promptBlankLetter(callback) {
    const overlay = document.createElement('div');
    overlay.className = 'blank-overlay';
    overlay.innerHTML = `<div class="blank-dialog"><h3>Choose a letter</h3><div class="blank-letters">${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(l => `<button class="blank-letter-btn">${l}</button>`).join('')}</div></div>`;
    document.getElementById('app').appendChild(overlay);
    overlay.querySelectorAll('.blank-letter-btn').forEach(btn => {
      btn.addEventListener('click', () => { overlay.remove(); callback(btn.textContent); });
    });
  }

  // --- Exchange ---
  function enterExchangeMode() {
    if (gameOver || !myTurn) return;
    recallTiles();
    exchangeMode = true;
    exchangeSelected = new Set();
    document.getElementById('btn-exchange').textContent = 'Confirm';
    document.getElementById('btn-exchange').classList.replace('secondary', 'primary');
    document.getElementById('exchange-hint').style.display = 'block';
    renderRack();
  }

  function exitExchangeMode() {
    exchangeMode = false;
    exchangeSelected = new Set();
    const btn = document.getElementById('btn-exchange');
    btn.textContent = 'Exchange';
    btn.classList.replace('primary', 'secondary');
    document.getElementById('exchange-hint').style.display = 'none';
    renderRack();
  }

  function toggleExchangeSelect(i) {
    if (exchangeSelected.has(i)) exchangeSelected.delete(i);
    else if (rack[i]) exchangeSelected.add(i);
    renderRack();
  }

  function confirmExchange() {
    if (exchangeSelected.size === 0) { showMessage('Select tiles to exchange', 'error'); return; }
    const indices = Array.from(exchangeSelected).map(i => rack[i]?.rackIndex).filter(i => i !== undefined);
    socket.emit('exchange', { rackIndices: indices });
  }

  function recallTiles() {
    for (const tile of Object.values(boardTiles)) {
      if (tile.isBlank) delete tile.chosenLetter;
      const emptyIdx = rack.findIndex(t => t === null);
      if (emptyIdx !== -1) rack[emptyIdx] = tile;
    }
    boardTiles = {};
    renderRack();
    renderBoardTiles();
  }

  function shuffleRack() {
    const tiles = rack.filter(t => t !== null);
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    rack = [];
    for (let i = 0; i < 7; i++) rack.push(tiles[i] || null);
    renderRack();
  }

  function playTiles() {
    if (gameOver || !myTurn) { if (!myTurn) showMessage('Wait for your turn', 'info'); return; }
    const tiles = [];
    for (const [key, tile] of Object.entries(boardTiles)) {
      const [r, c] = key.split(',').map(Number);
      const isBlank = tile.letter === ' ' || tile.isBlank;
      tiles.push({ row: r, col: c, letter: tile.letter, isBlank, chosenLetter: isBlank ? (tile.chosenLetter || 'A') : tile.letter });
    }
    if (tiles.length === 0) { showMessage('Place some tiles first', 'error'); return; }
    for (const t of tiles) {
      if (t.isBlank && !t.chosenLetter) { showMessage('Choose a letter for blank tile', 'error'); return; }
    }
    socket.emit('play', { tiles });
  }

  // --- Zoom / Pan ---
  function applyTransform() {
    const wrapper = document.getElementById('board-wrapper');
    if (!wrapper) return;
    wrapper.style.transform = `translate(${panX}px, ${panY}px) scale(${zoomLevel})`;
    const resetBtn = document.getElementById('btn-reset-zoom');
    if (resetBtn) resetBtn.style.display = zoomLevel > 1.05 ? 'block' : 'none';
  }

  function showZoomIndicator() {
    const el = document.getElementById('zoom-indicator');
    el.textContent = `${zoomLevel.toFixed(1)}x`;
    el.style.display = 'block';
    clearTimeout(el._timeout);
    el._timeout = setTimeout(() => { el.style.display = 'none'; }, 800);
  }

  function resetZoom() {
    zoomLevel = 1; panX = 0; panY = 0;
    applyTransform();
    showZoomIndicator();
  }

  function zoomToCell(row, col) {
    const container = document.getElementById('board-container');
    const board = document.getElementById('board');
    if (!container || !board) return;
    const boardRect = board.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const cellSize = boardRect.width / 15;
    // Target zoom level
    const targetZoom = 2.2;
    // Cell center in board-local coordinates (0-1 range)
    const cellCenterX = (col + 0.5) / 15;
    const cellCenterY = (row + 0.5) / 15;
    // Offset to center the cell in the container
    const boardWidth = boardRect.width;
    const boardHeight = boardRect.height;
    const containerCenterX = containerRect.width / 2;
    const containerCenterY = containerRect.height / 2;
    // Board center offset from cell
    const boardCenterX = boardRect.left + boardWidth / 2 - containerRect.left;
    const boardCenterY = boardRect.top + boardHeight / 2 - containerRect.top;
    // Pan to center the cell
    panX = (containerCenterX - boardCenterX) + (0.5 - cellCenterX) * boardWidth * targetZoom;
    panY = (containerCenterY - boardCenterY) + (0.5 - cellCenterY) * boardHeight * targetZoom;
    zoomLevel = targetZoom;
    clampPan();
    applyTransform();
    showZoomIndicator();
  }

  function clampPan() {
    const container = document.getElementById('board-container');
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const maxPan = (rect.width * (zoomLevel - 1)) / 2;
    panX = Math.max(-maxPan, Math.min(maxPan, panX));
    panY = Math.max(-maxPan, Math.min(maxPan, panY));
  }

  function setupZoomPan() {
    const container = document.getElementById('board-container');
    container.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.15 : 0.15;
      zoomLevel = Math.max(1, Math.min(3, zoomLevel + delta));
      if (zoomLevel <= 1.05) { zoomLevel = 1; panX = 0; panY = 0; }
      clampPan(); applyTransform(); showZoomIndicator();
    }, { passive: false });

    container.addEventListener('touchstart', (e) => {
      if (e.target.closest('.tile')) return;
      if (e.touches.length === 2) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy);
        pinchStartZoom = zoomLevel;
      } else if (e.touches.length === 1 && zoomLevel > 1.05) {
        isPanning = true;
        panStartX = e.touches[0].clientX; panStartY = e.touches[0].clientY;
        panStartPanX = panX; panStartPanY = panY;
      }
      if (e.touches.length === 1) {
        const now = Date.now();
        if (now - lastDoubleTap < 350) { resetZoom(); lastDoubleTap = 0; }
        else lastDoubleTap = now;
      }
    }, { passive: false });

    container.addEventListener('touchmove', (e) => {
      if (e.target.closest('.tile')) return;
      if (e.touches.length === 2) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        zoomLevel = Math.max(1, Math.min(3, pinchStartZoom * (Math.hypot(dx, dy) / pinchStartDist)));
        if (zoomLevel <= 1.05) { zoomLevel = 1; panX = 0; panY = 0; }
        clampPan(); applyTransform(); showZoomIndicator();
      } else if (e.touches.length === 1 && isPanning && zoomLevel > 1.05) {
        e.preventDefault();
        panX = panStartPanX + (e.touches[0].clientX - panStartX);
        panY = panStartPanY + (e.touches[0].clientY - panStartY);
        clampPan(); applyTransform();
      }
    }, { passive: false });

    container.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) pinchStartDist = 0;
      if (e.touches.length === 0) isPanning = false;
    });

    document.getElementById('btn-reset-zoom').addEventListener('click', resetZoom);
  }

  // --- Init ---
  // Fix mobile viewport height (dvh not always reliable)
  function setVH() {
    document.documentElement.style.setProperty('--real-vh', window.innerHeight + 'px');
  }
  setVH();
  window.addEventListener('resize', setVH);
  window.visualViewport?.addEventListener('resize', setVH);

  function init() {
    buildBoard();
    connectSocket();
    setupZoomPan();

    document.getElementById('btn-shuffle').addEventListener('click', shuffleRack);
    document.getElementById('btn-recall').addEventListener('click', recallTiles);
    document.getElementById('btn-play').addEventListener('click', playTiles);
    document.getElementById('btn-exchange').addEventListener('click', () => {
      if (exchangeMode) confirmExchange();
      else enterExchangeMode();
    });
    document.getElementById('btn-pass').addEventListener('click', () => {
      if (exchangeMode) { exitExchangeMode(); return; }
      if (gameOver || !myTurn) return;
      recallTiles();
      socket.emit('pass');
    });

    document.getElementById('btn-words').addEventListener('click', () => {
      const panel = document.getElementById('words-panel');
      panel.style.display = panel.style.display === 'none' ? 'flex' : 'none';
    });
    document.getElementById('btn-close-words').addEventListener('click', () => {
      document.getElementById('words-panel').style.display = 'none';
    });

    document.getElementById('btn-chat').addEventListener('click', () => {
      const panel = document.getElementById('chat-panel');
      panel.style.display = panel.style.display === 'none' ? 'flex' : 'none';
      document.getElementById('btn-chat').classList.remove('has-unread');
      if (panel.style.display === 'flex') {
        document.getElementById('chat-messages').scrollTop = document.getElementById('chat-messages').scrollHeight;
      }
    });
    document.getElementById('btn-close-chat').addEventListener('click', () => {
      document.getElementById('chat-panel').style.display = 'none';
    });
    document.getElementById('chat-send').addEventListener('click', sendChat);
    document.getElementById('chat-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendChat();
    });

    document.getElementById("btn-menu").addEventListener("click", () => {
      if (gameStarted && !gameOver) {
        if (!confirm("Leave current game? You can resume it later from My Games.")) return;
      }
      gameStarted = false;
      gameOver = false;
      currentGameId = null;
      window.history.pushState({}, "", "/");
      showStartMenu();
    });
    const muteBtn = document.getElementById('btn-mute');
    updateMuteBtn();
    muteBtn.addEventListener('click', () => {
      soundMuted = !soundMuted;
      localStorage.setItem('ww_muted', JSON.stringify(soundMuted));
      updateMuteBtn();
    });
  }

  function sendChat() {
    const input = document.getElementById('chat-input');
    const text = input.value.trim();
    if (!text) return;
    socket.emit('chatMessage', { text });
    input.value = '';
  }

  function updateMuteBtn() {
    const btn = document.getElementById('btn-mute');
    btn.textContent = soundMuted ? '🔇' : '🔊';
  }

  init();
})();
