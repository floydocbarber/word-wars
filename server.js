const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const BASE_PATH = '';
const PORT = 3001;

const app = express();
const server = http.createServer(app);
const io = new Server(server, { path: `${BASE_PATH}/socket.io` });

app.use(BASE_PATH, express.static(path.join(__dirname, 'public')));
app.get(`${BASE_PATH}/*`, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// --- Load Dictionary ---
const dictPath = path.join(__dirname, 'twl06.txt');
const wordList = fs.readFileSync(dictPath, 'utf-8').split(/\r?\n/).map(w => w.trim().toUpperCase()).filter(w => w.length >= 2);
const dictionary = new Set(wordList);
console.log(`Dictionary loaded: ${dictionary.size} words`);

// --- Definition Cache ---
const definitionCache = new Map();

async function fetchDefinition(word) {
  const key = word.toUpperCase();
  if (definitionCache.has(key)) return definitionCache.get(key);
  const fallback = 'Valid Scrabble word.';
  try {
    const resp = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${word.toLowerCase()}`);
    if (resp.ok) {
      const data = await resp.json();
      const meaning = data?.[0]?.meanings?.[0]?.definitions?.[0]?.definition;
      if (meaning) { definitionCache.set(key, meaning); return meaning; }
    }
    try {
      const resp2 = await fetch(`https://api.datamuse.com/words?sp=${word.toLowerCase()}&md=d&max=1`);
      if (resp2.ok) {
        const data2 = await resp2.json();
        const defs = data2?.[0]?.defs;
        if (defs && defs.length > 0) {
          const def = defs[0].split('\t').slice(1).join(' ').trim();
          if (def) { definitionCache.set(key, def); return def; }
        }
      }
    } catch {}
    definitionCache.set(key, fallback);
    return fallback;
  } catch {
    definitionCache.set(key, fallback);
    return fallback;
  }
}

// --- Build Trie ---
class TrieNode {
  constructor() { this.children = {}; this.isWord = false; }
}

const trieRoot = new TrieNode();
for (const word of wordList) {
  let node = trieRoot;
  for (const ch of word) {
    if (!node.children[ch]) node.children[ch] = new TrieNode();
    node = node.children[ch];
  }
  node.isWord = true;
}
console.log('Trie built');

function trieHasWord(word) {
  let node = trieRoot;
  for (const ch of word) {
    if (!node.children[ch]) return false;
    node = node.children[ch];
  }
  return node.isWord;
}

// --- Tile Distribution ---
const TILE_DIST = {
  A:[1,9],B:[3,2],C:[3,2],D:[2,4],E:[1,12],F:[4,2],G:[2,3],H:[4,2],I:[1,9],
  J:[8,1],K:[5,1],L:[1,4],M:[3,2],N:[1,6],O:[1,8],P:[3,2],Q:[10,1],R:[1,6],
  S:[1,4],T:[1,6],U:[1,4],V:[4,2],W:[4,2],X:[8,1],Y:[4,2],Z:[10,1],' ':[0,2]
};

const LETTER_VALUES = {};
for (const [letter, [pts]] of Object.entries(TILE_DIST)) {
  LETTER_VALUES[letter] = pts;
}

// --- Premium Squares ---
const TW = new Set(['0,0','0,7','0,14','7,0','7,14','14,0','14,7','14,14']);
const DW = new Set(['1,1','2,2','3,3','4,4','10,10','11,11','12,12','13,13','1,13','2,12','3,11','4,10','10,4','11,3','12,2','13,1','7,7']);
const TL = new Set(['1,5','1,9','5,1','5,5','5,9','5,13','9,1','9,5','9,9','9,13','13,5','13,9']);
const DL = new Set(['0,3','0,11','2,6','2,8','3,0','3,7','3,14','6,2','6,6','6,8','6,12','7,3','7,11','8,2','8,6','8,8','8,12','11,0','11,7','11,14','12,6','12,8','14,3','14,11']);

function getPremium(r, c) {
  const key = `${r},${c}`;
  if (TW.has(key)) return 'tw';
  if (DW.has(key)) return 'dw';
  if (TL.has(key)) return 'tl';
  if (DL.has(key)) return 'dl';
  return null;
}

// --- Utility ---
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function drawFromBag(bag, n) {
  const drawn = [];
  for (let i = 0; i < n && bag.length > 0; i++) drawn.push(bag.pop());
  return drawn;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function generateGameId() {
  return crypto.randomUUID();
}

// --- Game Storage ---
// All games indexed by gameId
const allGames = new Map(); // gameId -> game state
// Player to games mapping
const playerGameIds = new Map(); // playerId -> Set<gameId>
// Socket to player mapping
const socketToPlayer = new Map(); // socketId -> playerId
// Socket to active game
const socketActiveGame = new Map(); // socketId -> gameId (which game they're currently viewing)

// Legacy compat
const rooms = {}; // roomCode -> gameId (for multiplayer room joining)

function getPlayerGames(playerId) {
  if (!playerGameIds.has(playerId)) playerGameIds.set(playerId, new Set());
  return playerGameIds.get(playerId);
}

function addGameForPlayer(playerId, gameId) {
  getPlayerGames(playerId).add(gameId);
}

function removeGameForPlayer(playerId, gameId) {
  const games = playerGameIds.get(playerId);
  if (games) games.delete(gameId);
}

// Cleanup finished games after 1 hour
setInterval(() => {
  const now = Date.now();
  for (const [gameId, game] of allGames) {
    if (game.gameOver && game.endedAt && (now - game.endedAt > 3600000)) {
      // Remove from all player mappings
      for (const p of game.players) {
        if (p.playerId) removeGameForPlayer(p.playerId, gameId);
      }
      if (game.roomCode && rooms[game.roomCode] === gameId) delete rooms[game.roomCode];
      allGames.delete(gameId);
      console.log(`Cleaned up finished game ${gameId}`);
    }
  }
}, 60000);

// Also clean up abandoned multiplayer games (all disconnected for 5+ min)
setInterval(() => {
  const now = Date.now();
  for (const [gameId, game] of allGames) {
    if (game.gameOver) continue;
    if (game.mode === 'multiplayer' && game.allDisconnectedAt && (now - game.allDisconnectedAt > 300000)) {
      game.gameOver = true;
      game.endReason = 'All players disconnected';
      game.endedAt = Date.now();
      console.log(`Cleaned up abandoned multiplayer game ${gameId}`);
    }
  }
}, 60000);

function createBag() {
  const bag = [];
  for (const [letter, [pts, count]] of Object.entries(TILE_DIST)) {
    for (let i = 0; i < count; i++) bag.push({ letter, points: pts });
  }
  shuffle(bag);
  return bag;
}

function createGame(opts) {
  const bag = createBag();
  const board = Array.from({ length: 15 }, () => Array(15).fill(null));
  
  const game = {
    gameId: opts.gameId || generateGameId(),
    mode: opts.mode, // 'ai' or 'multiplayer'
    roomCode: opts.roomCode,
    board,
    bag,
    players: [],
    currentPlayer: 0,
    moveNumber: 0,
    consecutivePasses: 0,
    lastPlayedCells: [],
    gameOver: false,
    winner: null,
    endReason: null,
    endedAt: null,
    difficulty: opts.difficulty || 'medium',
    playedWords: [],
    bagEmptyNotified: false,
    maxPlayers: opts.maxPlayers || 2,
    started: false,
    chatLog: [],
    disconnectTimers: {},
    turnTimeoutTimer: null,
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    allDisconnectedAt: null,
  };

  return game;
}

function addPlayer(game, socketId, name, playerId) {
  const rack = drawFromBag(game.bag, 7);
  const player = {
    socketId,
    playerId: playerId || null,
    name: name || `Player ${game.players.length + 1}`,
    score: 0,
    rack,
    connected: true,
    rackPenalty: 0,
  };
  game.players.push(player);
  return player;
}

function getPlayerIndex(game, socketId) {
  return game.players.findIndex(p => p.socketId === socketId);
}

function getPlayerIndexByPlayerId(game, playerId) {
  return game.players.findIndex(p => p.playerId === playerId);
}

// --- Validation ---
function validatePlay(game, placedTiles) {
  if (!placedTiles || placedTiles.length === 0) return { valid: false, error: 'No tiles placed' };
  const board = game.board;
  const isFirstMove = game.moveNumber === 0;

  for (const t of placedTiles) {
    if (t.row < 0 || t.row > 14 || t.col < 0 || t.col > 14) return { valid: false, error: 'Tile out of bounds' };
    if (board[t.row][t.col] !== null) return { valid: false, error: 'Cell already occupied' };
  }

  const posSet = new Set(placedTiles.map(t => `${t.row},${t.col}`));
  if (posSet.size !== placedTiles.length) return { valid: false, error: 'Duplicate positions' };

  const rows = new Set(placedTiles.map(t => t.row));
  const cols = new Set(placedTiles.map(t => t.col));
  const isHorizontal = rows.size === 1;
  const isVertical = cols.size === 1;
  if (!isHorizontal && !isVertical) return { valid: false, error: 'Tiles must be in a single row or column' };

  const tempBoard = board.map(r => r.slice());
  for (const t of placedTiles) {
    const displayLetter = t.isBlank ? t.chosenLetter : t.letter;
    tempBoard[t.row][t.col] = { letter: displayLetter, points: t.isBlank ? 0 : t.points, isBlank: t.isBlank || false };
  }

  if (isHorizontal) {
    const r = placedTiles[0].row;
    const minC = Math.min(...placedTiles.map(t => t.col));
    const maxC = Math.max(...placedTiles.map(t => t.col));
    for (let c = minC; c <= maxC; c++) {
      if (tempBoard[r][c] === null) return { valid: false, error: 'Gaps between tiles' };
    }
  } else {
    const c = placedTiles[0].col;
    const minR = Math.min(...placedTiles.map(t => t.row));
    const maxR = Math.max(...placedTiles.map(t => t.row));
    for (let r = minR; r <= maxR; r++) {
      if (tempBoard[r][c] === null) return { valid: false, error: 'Gaps between tiles' };
    }
  }

  if (isFirstMove) {
    if (!posSet.has('7,7')) return { valid: false, error: 'First word must use the center star ⭐' };
    if (placedTiles.length < 2) return { valid: false, error: 'First word must be at least 2 letters' };
  } else {
    let connects = false;
    for (const t of placedTiles) {
      const neighbors = [[t.row-1,t.col],[t.row+1,t.col],[t.row,t.col-1],[t.row,t.col+1]];
      for (const [nr, nc] of neighbors) {
        if (nr >= 0 && nr < 15 && nc >= 0 && nc < 15 && board[nr][nc] !== null) { connects = true; break; }
      }
      if (connects) break;
    }
    if (!connects) return { valid: false, error: 'Word must connect to existing tiles on the board' };
  }

  const words = findAllWords(tempBoard, placedTiles, isHorizontal);
  if (words.length === 0) return { valid: false, error: 'No valid words formed' };

  for (const w of words) {
    const wordStr = w.cells.map(c => c.letter).join('');
    if (wordStr.length < 2) return { valid: false, error: `"${wordStr}" is too short` };
    if (!dictionary.has(wordStr.toUpperCase())) return { valid: false, error: `"${wordStr}" is not a valid word` };
  }

  const placedSet = posSet;
  let totalScore = 0;
  const wordDetails = [];
  for (const w of words) {
    let wordScore = 0;
    let wordMult = 1;
    for (const c of w.cells) {
      let letterScore = c.points;
      const key = `${c.row},${c.col}`;
      if (placedSet.has(key)) {
        const prem = getPremium(c.row, c.col);
        if (prem === 'dl') letterScore *= 2;
        else if (prem === 'tl') letterScore *= 3;
        else if (prem === 'dw') wordMult *= 2;
        else if (prem === 'tw') wordMult *= 3;
      }
      wordScore += letterScore;
    }
    wordScore *= wordMult;
    wordDetails.push({ word: w.cells.map(c => c.letter).join(''), score: wordScore });
    totalScore += wordScore;
  }

  if (placedTiles.length === 7) totalScore += 50;
  return { valid: true, score: totalScore, words: wordDetails, bingo: placedTiles.length === 7 };
}

function findAllWords(tempBoard, placedTiles, isHorizontal) {
  const words = [];
  const mainWord = getWordAt(tempBoard, placedTiles[0].row, placedTiles[0].col, isHorizontal);
  if (mainWord && mainWord.cells.length >= 2) words.push(mainWord);
  for (const t of placedTiles) {
    const crossWord = getWordAt(tempBoard, t.row, t.col, !isHorizontal);
    if (crossWord && crossWord.cells.length >= 2) words.push(crossWord);
  }
  return words;
}

function getWordAt(board, row, col, horizontal) {
  const cells = [];
  if (horizontal) {
    let c = col;
    while (c > 0 && board[row][c - 1] !== null) c--;
    while (c < 15 && board[row][c] !== null) {
      cells.push({ row, col: c, letter: board[row][c].letter, points: board[row][c].points });
      c++;
    }
  } else {
    let r = row;
    while (r > 0 && board[r - 1][col] !== null) r--;
    while (r < 15 && board[r][col] !== null) {
      cells.push({ row: r, col, letter: board[r][col].letter, points: board[r][col].points });
      r++;
    }
  }
  return cells.length >= 2 ? { cells } : null;
}

function checkGameEnd(game) {
  const numPlayers = game.players.length;
  
  for (let i = 0; i < numPlayers; i++) {
    if (game.players[i].rack.length === 0 && game.bag.length === 0) {
      let bonus = 0;
      for (let j = 0; j < numPlayers; j++) {
        if (j === i) continue;
        let remaining = 0;
        for (const t of game.players[j].rack) remaining += t.points;
        bonus += remaining;
      }
      game.players[i].score += bonus;
      endGame(game, `${game.players[i].name} used all tiles (+${bonus} bonus)`);
      return true;
    }
  }
  
  const maxPasses = numPlayers * 2;
  if (game.consecutivePasses >= maxPasses) {
    endGame(game, `${maxPasses} consecutive passes`);
    return true;
  }
  if (game.bag.length === 0 && game.consecutivePasses >= numPlayers) {
    endGame(game, 'All players passed with empty bag');
    return true;
  }
  return false;
}

function endGame(game, reason) {
  game.gameOver = true;
  game.endReason = reason;
  game.endedAt = Date.now();
  if (game.turnTimeoutTimer) { clearTimeout(game.turnTimeoutTimer); game.turnTimeoutTimer = null; }
    game.skipOffered = false;
    game.skipTargetPlayer = null;
  
  for (const p of game.players) {
    let remaining = 0;
    for (const t of p.rack) remaining += t.points;
    if (remaining > 0) { p.score -= remaining; p.rackPenalty = remaining; }
    else p.rackPenalty = 0;
  }
  
  let maxScore = -Infinity;
  let winnerId = -1;
  let tie = false;
  for (let i = 0; i < game.players.length; i++) {
    if (game.players[i].score > maxScore) { maxScore = game.players[i].score; winnerId = i; tie = false; }
    else if (game.players[i].score === maxScore) tie = true;
  }
  game.winner = tie ? -1 : winnerId;
}

// =============================================
// AI MOVE GENERATION
// =============================================

function getAnchors(board, isFirstMove) {
  const anchors = [];
  if (isFirstMove) { anchors.push({ row: 7, col: 7 }); return anchors; }
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      if (board[r][c] !== null) continue;
      const neighbors = [[r-1,c],[r+1,c],[r,c-1],[r,c+1]];
      for (const [nr, nc] of neighbors) {
        if (nr >= 0 && nr < 15 && nc >= 0 && nc < 15 && board[nr][nc] !== null) {
          anchors.push({ row: r, col: c }); break;
        }
      }
    }
  }
  return anchors;
}

function getCrossConstraint(board, row, col, horizontal) {
  let prefix = '', suffix = '';
  if (horizontal) {
    let r = row - 1;
    while (r >= 0 && board[r][col] !== null) { prefix = board[r][col].letter + prefix; r--; }
    r = row + 1;
    while (r < 15 && board[r][col] !== null) { suffix += board[r][col].letter; r++; }
  } else {
    let c = col - 1;
    while (c >= 0 && board[row][c] !== null) { prefix = board[row][c].letter + prefix; c--; }
    c = col + 1;
    while (c < 15 && board[row][c] !== null) { suffix += board[row][c].letter; c++; }
  }
  if (prefix.length === 0 && suffix.length === 0) return null;
  return { prefix, suffix };
}

function checkCrossWord(board, row, col, letter, horizontal) {
  const constraint = getCrossConstraint(board, row, col, horizontal);
  if (!constraint) return true;
  return dictionary.has(constraint.prefix + letter + constraint.suffix);
}

function generateAIMoves(game, playerIdx) {
  const board = game.board;
  const rack = game.players[playerIdx].rack;
  const isFirstMove = game.moveNumber === 0;
  const moves = [];
  const rackLetters = {};
  for (const tile of rack) rackLetters[tile.letter] = (rackLetters[tile.letter] || 0) + 1;
  const anchors = getAnchors(board, isFirstMove);
  for (const anchor of anchors) {
    for (const horizontal of [true, false]) {
      tryPlaceFromAnchor(board, anchor.row, anchor.col, horizontal, rackLetters, rack, isFirstMove, moves);
    }
  }
  return moves;
}

function tryPlaceFromAnchor(board, anchorRow, anchorCol, horizontal, rackLetters, rack, isFirstMove, moves) {
  const dr = horizontal ? 0 : 1;
  const dc = horizontal ? 1 : 0;
  let maxPrefix = 0;
  let r = anchorRow - dr, c = anchorCol - dc;
  while (r >= 0 && c >= 0 && r < 15 && c < 15 && board[r][c] === null) { maxPrefix++; r -= dr; c -= dc; }
  maxPrefix = Math.min(maxPrefix, rack.length);
  for (let prefixLen = 0; prefixLen <= maxPrefix; prefixLen++) {
    const startR = anchorRow - prefixLen * dr;
    const startC = anchorCol - prefixLen * dc;
    extendRight(board, startR, startC, dr, dc, horizontal, rackLetters, rack, isFirstMove, moves, [], trieRoot);
  }
}

function extendRight(board, row, col, dr, dc, horizontal, rackAvail, rack, isFirstMove, moves, placements, trieNode) {
  if (row < 0 || row >= 15 || col < 0 || col >= 15) {
    if (trieNode.isWord && placements.length > 0) checkAndAddMove(board, placements, horizontal, isFirstMove, moves, rack);
    return;
  }
  const existingTile = board[row][col];
  if (existingTile) {
    if (trieNode.children[existingTile.letter]) {
      extendRight(board, row + dr, col + dc, dr, dc, horizontal, rackAvail, rack, isFirstMove, moves, placements, trieNode.children[existingTile.letter]);
    }
  } else {
    const triedLetters = new Set();
    for (const letter of Object.keys(rackAvail)) {
      if (rackAvail[letter] <= 0) continue;
      if (letter === ' ') {
        for (let ch = 65; ch <= 90; ch++) {
          const blankLetter = String.fromCharCode(ch);
          if (triedLetters.has(blankLetter) && rackAvail[blankLetter] > 0) continue;
          if (!trieNode.children[blankLetter]) continue;
          if (!checkCrossWord(board, row, col, blankLetter, horizontal)) continue;
          rackAvail[' ']--;
          placements.push({ row, col, letter: ' ', displayLetter: blankLetter, points: 0, isBlank: true });
          const childNode = trieNode.children[blankLetter];
          const nextR = row + dr, nextC = col + dc;
          if (childNode.isWord && placements.length > 0) {
            const nextEmpty = nextR < 0 || nextR >= 15 || nextC < 0 || nextC >= 15 || board[nextR][nextC] === null;
            if (nextEmpty) checkAndAddMove(board, placements, horizontal, isFirstMove, moves, rack);
          }
          if (nextR >= 0 && nextR < 15 && nextC >= 0 && nextC < 15) {
            extendRight(board, nextR, nextC, dr, dc, horizontal, rackAvail, rack, isFirstMove, moves, placements, childNode);
          }
          placements.pop();
          rackAvail[' ']++;
        }
      } else {
        if (!trieNode.children[letter]) continue;
        if (!checkCrossWord(board, row, col, letter, horizontal)) continue;
        triedLetters.add(letter);
        rackAvail[letter]--;
        placements.push({ row, col, letter, displayLetter: letter, points: LETTER_VALUES[letter] || 0, isBlank: false });
        const childNode = trieNode.children[letter];
        const nextR = row + dr, nextC = col + dc;
        if (childNode.isWord && placements.length > 0) {
          const nextEmpty = nextR < 0 || nextR >= 15 || nextC < 0 || nextC >= 15 || board[nextR][nextC] === null;
          if (nextEmpty) checkAndAddMove(board, placements, horizontal, isFirstMove, moves, rack);
        }
        if (nextR >= 0 && nextR < 15 && nextC >= 0 && nextC < 15) {
          extendRight(board, nextR, nextC, dr, dc, horizontal, rackAvail, rack, isFirstMove, moves, placements, childNode);
        }
        placements.pop();
        rackAvail[letter]++;
      }
    }
    if (trieNode.isWord && placements.length > 0) checkAndAddMove(board, placements, horizontal, isFirstMove, moves, rack);
  }
}

function checkAndAddMove(board, placements, horizontal, isFirstMove, moves, rack) {
  if (placements.length === 0) return;
  if (isFirstMove) {
    if (!placements.some(p => p.row === 7 && p.col === 7)) return;
  }
  const placedCopy = placements.map(p => ({ ...p }));
  if (!isFirstMove) {
    let connects = false;
    for (const p of placedCopy) {
      const neighbors = [[p.row-1,p.col],[p.row+1,p.col],[p.row,p.col-1],[p.row,p.col+1]];
      for (const [nr, nc] of neighbors) {
        if (nr >= 0 && nr < 15 && nc >= 0 && nc < 15 && board[nr][nc] !== null) { connects = true; break; }
      }
      if (connects) break;
    }
    if (!connects) return;
  }
  const tempBoard = board.map(r => r.slice());
  for (const p of placedCopy) tempBoard[p.row][p.col] = { letter: p.displayLetter, points: p.points, isBlank: p.isBlank };
  
  const mainWord = getWordAt(tempBoard, placedCopy[0].row, placedCopy[0].col, horizontal);
  if (!mainWord || mainWord.cells.length < 2) return;
  const mainWordStr = mainWord.cells.map(c => c.letter).join('');
  if (!dictionary.has(mainWordStr)) return;
  
  const placedSet = new Set(placedCopy.map(p => `${p.row},${p.col}`));
  let totalScore = 0;
  const allWords = [];
  
  let mainScore = 0, mainMult = 1;
  for (const c of mainWord.cells) {
    let ls = c.points;
    if (placedSet.has(`${c.row},${c.col}`)) {
      const prem = getPremium(c.row, c.col);
      if (prem === 'dl') ls *= 2; else if (prem === 'tl') ls *= 3;
      else if (prem === 'dw') mainMult *= 2; else if (prem === 'tw') mainMult *= 3;
    }
    mainScore += ls;
  }
  totalScore += mainScore * mainMult;
  allWords.push({ word: mainWordStr, score: mainScore * mainMult });
  
  for (const p of placedCopy) {
    const crossWord = getWordAt(tempBoard, p.row, p.col, !horizontal);
    if (!crossWord || crossWord.cells.length < 2) continue;
    const crossStr = crossWord.cells.map(c => c.letter).join('');
    if (!dictionary.has(crossStr)) return;
    let cs = 0, cm = 1;
    for (const c of crossWord.cells) {
      let ls = c.points;
      if (`${c.row},${c.col}` === `${p.row},${p.col}`) {
        const prem = getPremium(p.row, p.col);
        if (prem === 'dl') ls *= 2; else if (prem === 'tl') ls *= 3;
        else if (prem === 'dw') cm *= 2; else if (prem === 'tw') cm *= 3;
      }
      cs += ls;
    }
    totalScore += cs * cm;
    allWords.push({ word: crossStr, score: cs * cm });
  }
  
  if (placedCopy.length === 7) totalScore += 50;
  moves.push({
    placements: placedCopy.map(p => ({ row: p.row, col: p.col, letter: p.letter, displayLetter: p.displayLetter, points: p.points, isBlank: p.isBlank })),
    score: totalScore, mainWord: mainWordStr, allWords, horizontal
  });
}

function selectAIMove(moves, difficulty) {
  if (moves.length === 0) return null;
  const seen = new Set();
  const unique = [];
  for (const m of moves) {
    const sig = m.placements.map(p => `${p.row},${p.col},${p.displayLetter}`).sort().join('|');
    if (!seen.has(sig)) { seen.add(sig); unique.push(m); }
  }
  unique.sort((a, b) => a.score - b.score);
  switch (difficulty) {
    case 'easy': {
      const cutoff = Math.max(1, Math.ceil(unique.length * 0.5));
      const candidates = unique.slice(0, cutoff);
      const shortCandidates = candidates.filter(m => m.placements.length <= 4);
      const pool = shortCandidates.length > 0 ? shortCandidates : candidates;
      return pool[Math.floor(Math.random() * pool.length)];
    }
    case 'medium': {
      const start = Math.floor(unique.length * 0.5);
      return unique.slice(start)[Math.floor(Math.random() * unique.slice(start).length)];
    }
    case 'hard': default: return unique[unique.length - 1];
  }
}

function executeAITurn(game) {
  const gameId = game.gameId;
  const aiIdx = game.currentPlayer;
  const moves = generateAIMoves(game, aiIdx);
  const move = selectAIMove(moves, game.difficulty);
  
  if (move) {
    const aiPlacedTiles = move.placements.map(p => ({
      row: p.row, col: p.col, letter: p.isBlank ? ' ' : p.letter,
      points: p.points, isBlank: p.isBlank, chosenLetter: p.displayLetter
    }));
    const validation = validatePlay(game, aiPlacedTiles);
    if (!validation.valid) {
      console.warn(`AI move rejected: ${validation.error}`);
      aiPassOrExchange(game, aiIdx);
      return;
    }
    for (const p of move.placements) {
      game.board[p.row][p.col] = { letter: p.displayLetter, points: p.points, isBlank: p.isBlank };
    }
    const aiRack = game.players[aiIdx].rack;
    for (const p of move.placements) {
      const idx = aiRack.findIndex(t => p.isBlank ? t.letter === ' ' : t.letter === p.letter);
      if (idx !== -1) aiRack.splice(idx, 1);
    }
    aiRack.push(...drawFromBag(game.bag, 7 - aiRack.length));
    game.players[aiIdx].score += move.score;
    game.consecutivePasses = 0;
    game.lastPlayedCells = move.placements.map(p => ({ row: p.row, col: p.col, playerIdx: aiIdx }));
    game.moveNumber++;
    game.lastActivityAt = Date.now();
    
    const aiWords = (move.allWords || [{ word: move.mainWord, score: move.score }]).map(w => ({ word: w.word, score: w.score, player: game.players[aiIdx].name }));
    game.playedWords.unshift(...aiWords);
    
    advanceTurn(game);
    broadcastGameStateToGame(game);
    
    const wordList = aiWords.map(w => w.word);
    broadcastToGame(game, 'aiPlayed', { score: move.score, mainWord: move.mainWord, allWords: wordList, tilesPlaced: move.placements.length, playerName: game.players[aiIdx].name });
    fetchDefinitionsForWords(aiWords).then(wordsWithDefs => broadcastToGame(game, 'wordDefinitions', wordsWithDefs));
    
    if (!checkGameEnd(game)) {
      scheduleNextTurn(game);
    } else {
      broadcastGameStateToGame(game);
    }
  } else {
    aiPassOrExchange(game, aiIdx);
  }
}

function aiPassOrExchange(game, aiIdx) {
  if (game.bag.length >= 7 && game.players[aiIdx].rack.length > 0) {
    const aiRack = game.players[aiIdx].rack;
    const returned = aiRack.splice(0, aiRack.length);
    aiRack.push(...drawFromBag(game.bag, returned.length));
    game.bag.push(...returned);
    shuffle(game.bag);
    game.consecutivePasses++;
    game.lastPlayedCells = [];
    advanceTurn(game);
    broadcastToGame(game, 'aiPlayed', { exchanged: true, playerName: game.players[aiIdx].name });
  } else {
    game.consecutivePasses++;
    game.lastPlayedCells = [];
    advanceTurn(game);
    broadcastToGame(game, 'aiPlayed', { passed: true, playerName: game.players[aiIdx].name });
  }
  game.lastActivityAt = Date.now();
  if (!checkGameEnd(game)) {
    broadcastGameStateToGame(game);
    scheduleNextTurn(game);
  } else {
    broadcastGameStateToGame(game);
  }
}

function advanceTurn(game) {
  game.currentPlayer = (game.currentPlayer + 1) % game.players.length;
}

function scheduleNextTurn(game) {
  if (game.gameOver) return;
  if (game.mode === 'ai' && game.currentPlayer === 1) {
    const delay = 1000 + Math.random() * 1000;
    const gameId = game.gameId;
    setTimeout(() => {
      const g = allGames.get(gameId);
      if (g && g === game && !g.gameOver) executeAITurn(g);
    }, delay);
  }
  if (game.mode === 'multiplayer') {
    const currentP = game.players[game.currentPlayer];
    if (currentP && !currentP.connected) {
      if (game.turnTimeoutTimer) clearTimeout(game.turnTimeoutTimer);
      game.turnTimeoutTimer = setTimeout(() => {
        if (game.gameOver) return;
        if (currentP.connected) return;
        game.skipOffered = true;
        game.skipTargetPlayer = game.currentPlayer;
        broadcastToGame(game, "chatMessage", { sender: "System", text: currentP.name + " has been disconnected for 5 minutes. Other players can now skip their turn." });
        broadcastToGame(game, "skipAvailable", { playerName: currentP.name, playerIndex: game.currentPlayer });
      }, 300000);
    }
  }
}

async function fetchDefinitionsForWords(words) {
  const results = [];
  for (const w of words) results.push({ ...w, definition: await fetchDefinition(w.word) });
  return results;
}

// --- Broadcasting ---
function broadcastToGame(game, event, data) {
  for (const p of game.players) {
    if (!p.connected || !p.socketId) continue;
    const sock = io.sockets.sockets.get(p.socketId);
    if (sock) sock.emit(event, data);
  }
}

function broadcastGameStateToGame(game) {
  for (const p of game.players) {
    if (!p.connected || !p.socketId) continue;
    const sock = io.sockets.sockets.get(p.socketId);
    if (!sock) continue;
    const pIdx = getPlayerIndex(game, p.socketId);
    sock.emit('gameState', buildGameState(game, pIdx));
  }
}

function broadcastToRoom(roomCode, event, data) {
  // For lobby broadcasts - find game by roomCode
  const gameId = rooms[roomCode];
  if (!gameId) return;
  const game = allGames.get(gameId);
  if (!game) return;
  broadcastToGame(game, event, data);
}

function buildGameState(game, playerIdx) {
  return {
    gameId: game.gameId,
    board: game.board,
    rack: game.players[playerIdx]?.rack || [],
    scores: game.players.map(p => p.score),
    playerNames: game.players.map(p => p.name),
    playerConnected: game.players.map(p => p.connected),
    currentPlayer: game.currentPlayer,
    myIndex: playerIdx,
    bagCount: game.bag.length,
    lastPlayedCells: game.lastPlayedCells,
    moveNumber: game.moveNumber,
    gameOver: game.gameOver,
    winner: game.winner,
    endReason: game.endReason,
    rackPenalties: game.players.map(p => p.rackPenalty || 0),
    difficulty: game.difficulty,
    bagEmpty: game.bag.length === 0,
    mode: game.mode,
    roomCode: game.roomCode,
    maxPlayers: game.maxPlayers,
    started: game.started,
  };
}

// Build a summary for "My Games" list
function buildGameSummary(game, playerId) {
  const pIdx = game.players.findIndex(p => p.playerId === playerId);
  const isMyTurn = !game.gameOver && game.currentPlayer === pIdx;
  
  let opponent;
  if (game.mode === 'ai') {
    opponent = `AI (${game.difficulty})`;
  } else {
    const others = game.players.filter(p => p.playerId !== playerId).map(p => p.name);
    opponent = others.join(', ') || 'Waiting...';
  }
  
  return {
    gameId: game.gameId,
    mode: game.mode,
    opponent,
    myScore: pIdx >= 0 ? game.players[pIdx].score : 0,
    opponentScore: game.players.filter((p, i) => i !== pIdx).map(p => p.score),
    scores: game.players.map(p => ({ name: p.name, score: p.score })),
    isMyTurn,
    gameOver: game.gameOver,
    winner: game.winner,
    myIndex: pIdx,
    moveNumber: game.moveNumber,
    difficulty: game.difficulty,
    started: game.started,
    lastActivityAt: game.lastActivityAt,
    roomCode: game.roomCode,
  };
}

// --- Socket.IO ---
io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  // --- Player ID Registration ---
  socket.on('registerPlayer', (data) => {
    const playerId = data?.playerId;
    if (!playerId) return;
    socketToPlayer.set(socket.id, playerId);
    console.log(`Registered player ${playerId} on socket ${socket.id}`);
  });

  // --- Get My Games ---
  socket.on('getMyGames', (data, callback) => {
    const playerId = socketToPlayer.get(socket.id);
    if (!playerId) { if (typeof callback === 'function') callback([]); return; }
    
    const gameIds = getPlayerGames(playerId);
    const summaries = [];
    for (const gid of gameIds) {
      const game = allGames.get(gid);
      if (!game) { gameIds.delete(gid); continue; }
      // Don't show finished games older than 1 hour
      if (game.gameOver && game.endedAt && (Date.now() - game.endedAt > 3600000)) continue;
      summaries.push(buildGameSummary(game, playerId));
    }
    // Sort: my turn first, then by last activity
    summaries.sort((a, b) => {
      if (a.isMyTurn && !b.isMyTurn) return -1;
      if (!a.isMyTurn && b.isMyTurn) return 1;
      if (a.gameOver && !b.gameOver) return 1;
      if (!a.gameOver && b.gameOver) return -1;
      return (b.lastActivityAt || 0) - (a.lastActivityAt || 0);
    });
    if (typeof callback === 'function') callback(summaries);
  });

  // --- Resume Game ---
  socket.on('resumeGame', (data) => {
    const playerId = socketToPlayer.get(socket.id);
    const gameId = data?.gameId;
    if (!playerId || !gameId) return;
    
    const game = allGames.get(gameId);
    if (!game) { socket.emit('joinError', { error: 'Game not found' }); return; }
    
    const pIdx = getPlayerIndexByPlayerId(game, playerId);
    if (pIdx < 0) { socket.emit('joinError', { error: 'Not your game' }); return; }
    
    // Detach from any previous game view
    const oldGameId = socketActiveGame.get(socket.id);
    if (oldGameId && oldGameId !== gameId) {
      const oldGame = allGames.get(oldGameId);
      if (oldGame) {
        const oldIdx = getPlayerIndex(oldGame, socket.id);
        if (oldIdx >= 0) {
          // Don't mark as disconnected, just detach socket for now
          // They might come back
        }
      }
    }
    
    // Reconnect socket to this game
    game.players[pIdx].socketId = socket.id;
    game.players[pIdx].connected = true;
    // Cancel disconnect timeout if this player was being timed out
    if (game.turnTimeoutTimer && game.currentPlayer === pIdx) {
      clearTimeout(game.turnTimeoutTimer);
      game.turnTimeoutTimer = null;
    game.skipOffered = false;
    game.skipTargetPlayer = null;
    }
    game.allDisconnectedAt = null;
    socketActiveGame.set(socket.id, gameId);
    
    // Join socket.io room for multiplayer
    if (game.roomCode) socket.join(game.roomCode);
    
    if (game.started) {
      broadcastLobby(game);
      socket.emit('gameState', buildGameState(game, pIdx));
      // If it's AI's turn and game was paused, kick off AI
      if (game.mode === 'ai' && game.currentPlayer === 1 && !game.gameOver) {
        scheduleNextTurn(game);
      }
    } else {
      socket.emit('lobbyUpdate', buildLobbyState(game));
    }
  });

  // --- Abandon Game ---
  socket.on('abandonGame', (data, callback) => {
    const playerId = socketToPlayer.get(socket.id);
    const gameId = data?.gameId;
    if (!playerId || !gameId) return;
    
    const game = allGames.get(gameId);
    if (!game) { if (typeof callback === 'function') callback({ ok: true }); return; }
    
    const pIdx = getPlayerIndexByPlayerId(game, playerId);
    if (pIdx < 0) { if (typeof callback === 'function') callback({ ok: true }); return; }
    
    // For AI games or if game is already over, just remove from player's list
    if (game.mode === 'ai' || game.gameOver) {
      removeGameForPlayer(playerId, gameId);
      if (game.mode === 'ai' && !game.gameOver) {
        game.gameOver = true;
        game.endReason = 'Player forfeited';
        game.endedAt = Date.now();
        game.winner = 1; // AI wins
      }
      // Clean active game reference
      if (socketActiveGame.get(socket.id) === gameId) {
        socketActiveGame.delete(socket.id);
      }
    } else {
      // Multiplayer: forfeit
      removeGameForPlayer(playerId, gameId);
      game.players[pIdx].connected = false;
      if (!game.gameOver) {
        broadcastToGame(game, 'chatMessage', { sender: 'System', text: `${game.players[pIdx].name} forfeited.` });
        // If only one player left, they win
        const activePlayers = game.players.filter(p => p.playerId && getPlayerGames(p.playerId).has(gameId));
        if (activePlayers.length <= 1 && game.started) {
          const winnerIdx = game.players.findIndex(p => p.playerId && getPlayerGames(p.playerId).has(gameId));
          endGame(game, `${game.players[pIdx].name} forfeited`);
          if (winnerIdx >= 0) game.winner = winnerIdx;
          broadcastGameStateToGame(game);
        }
      }
    }
    
    if (typeof callback === 'function') callback({ ok: true });
  });

  // --- AI Game ---
  socket.on('newAIGame', (data) => {
    const playerId = socketToPlayer.get(socket.id);
    const difficulty = (data && data.difficulty) || 'medium';
    const gameId = generateGameId();
    const roomCode = `ai_${gameId}`;
    const game = createGame({ gameId, mode: 'ai', roomCode, difficulty, maxPlayers: 2 });
    game.started = true;
    addPlayer(game, socket.id, 'You', playerId);
    // AI player (no socket)
    const aiRack = drawFromBag(game.bag, 7);
    game.players.push({ socketId: null, playerId: null, name: 'Computer', score: 0, rack: aiRack, connected: true, rackPenalty: 0 });
    
    allGames.set(gameId, game);
    socketActiveGame.set(socket.id, gameId);
    if (playerId) addGameForPlayer(playerId, gameId);
    
    socket.emit('gameState', buildGameState(game, 0));
  });

  // --- Multiplayer ---
  socket.on('createRoom', (data) => {
    const playerId = socketToPlayer.get(socket.id);
    
    let roomCode;
    do { roomCode = generateRoomCode(); } while (rooms[roomCode]);
    
    const maxPlayers = Math.min(4, Math.max(2, data?.maxPlayers || 2));
    const gameId = generateGameId();
    const game = createGame({ gameId, mode: 'multiplayer', roomCode, maxPlayers });
    const name = (data?.name || '').trim().substring(0, 16) || 'Player 1';
    addPlayer(game, socket.id, name, playerId);
    
    allGames.set(gameId, game);
    rooms[roomCode] = gameId;
    socketActiveGame.set(socket.id, gameId);
    if (playerId) addGameForPlayer(playerId, gameId);
    socket.join(roomCode);
    
    socket.emit('roomCreated', { roomCode });
    socket.emit('lobbyUpdate', buildLobbyState(game));
  });

  socket.on('joinRoom', (data) => {
    const playerId = socketToPlayer.get(socket.id);
    const roomCode = (data?.roomCode || '').toUpperCase().trim();
    const gameId = rooms[roomCode];
    if (!gameId) { socket.emit('joinError', { error: 'Room not found' }); return; }
    const game = allGames.get(gameId);
    if (!game) { socket.emit('joinError', { error: 'Room not found' }); return; }
    if (game.mode !== 'multiplayer') { socket.emit('joinError', { error: 'Invalid room' }); return; }
    
    // Check if rejoining by playerId
    if (playerId) {
      const existingIdx = getPlayerIndexByPlayerId(game, playerId);
      if (existingIdx >= 0) {
        game.players[existingIdx].socketId = socket.id;
        game.players[existingIdx].connected = true;
        game.allDisconnectedAt = null;
        socketActiveGame.set(socket.id, gameId);
        addGameForPlayer(playerId, gameId);
        socket.join(roomCode);
        if (game.started) {
          socket.emit('gameState', buildGameState(game, existingIdx));
        } else {
          broadcastLobby(game);
        }
        return;
      }
    }
    
    // Check if rejoining by socketId (legacy)
    const existingIdx = game.players.findIndex(p => p.socketId === socket.id);
    if (existingIdx >= 0) {
      game.players[existingIdx].connected = true;
      game.allDisconnectedAt = null;
      socketActiveGame.set(socket.id, gameId);
      socket.join(roomCode);
      if (game.started) {
        socket.emit('gameState', buildGameState(game, existingIdx));
      } else {
        broadcastLobby(game);
      }
      return;
    }
    
    if (game.started) { socket.emit('joinError', { error: 'Game already started' }); return; }
    if (game.players.length >= game.maxPlayers) { socket.emit('joinError', { error: 'Room is full' }); return; }
    
    const name = (data?.name || '').trim().substring(0, 16) || `Player ${game.players.length + 1}`;
    addPlayer(game, socket.id, name, playerId);
    socketActiveGame.set(socket.id, gameId);
    if (playerId) addGameForPlayer(playerId, gameId);
    socket.join(roomCode);
    
    broadcastLobby(game);
    broadcastToGame(game, 'chatMessage', { sender: 'System', text: `${name} joined the room.` });
    
    if (game.players.length >= game.maxPlayers) {
      startMultiplayerGame(game);
    }
  });

  socket.on('startGame', () => {
    const gameId = socketActiveGame.get(socket.id);
    if (!gameId) return;
    const game = allGames.get(gameId);
    if (!game || game.mode !== 'multiplayer' || game.started) return;
    if (game.players[0].socketId !== socket.id) return;
    if (game.players.length < 2) { socket.emit('joinError', { error: 'Need at least 2 players' }); return; }
    startMultiplayerGame(game);
  });

  // --- Game Actions ---
  function getActiveGame(socket) {
    const gameId = socketActiveGame.get(socket.id);
    if (!gameId) return null;
    return allGames.get(gameId) || null;
  }

  socket.on('play', (data) => {
    const game = getActiveGame(socket);
    if (!game || game.gameOver || !game.started) return;
    
    const pIdx = getPlayerIndex(game, socket.id);
    if (pIdx < 0 || game.currentPlayer !== pIdx) return;
    
    const playerRack = game.players[pIdx].rack;
    const placedTiles = [];
    const rackCopy = playerRack.slice();
    
    for (const t of data.tiles) {
      const isBlank = t.isBlank || t.letter === ' ';
      const searchLetter = isBlank ? ' ' : t.letter;
      const idx = rackCopy.findIndex(rt => rt && rt.letter === searchLetter);
      if (idx === -1) { socket.emit('playResult', { valid: false, error: `Tile "${t.letter}" not found in rack` }); return; }
      const rackTile = rackCopy[idx];
      rackCopy[idx] = null;
      placedTiles.push({
        row: t.row, col: t.col, letter: rackTile.letter, points: rackTile.points,
        isBlank: rackTile.letter === ' ', chosenLetter: t.chosenLetter || rackTile.letter, _rackIdx: idx
      });
    }

    const result = validatePlay(game, placedTiles);
    if (!result.valid) { socket.emit('playResult', { valid: false, error: result.error }); return; }

    for (const t of placedTiles) {
      const displayLetter = t.isBlank ? t.chosenLetter : t.letter;
      game.board[t.row][t.col] = { letter: displayLetter, points: t.isBlank ? 0 : t.points, isBlank: t.isBlank };
    }

    const usedIndices = placedTiles.map(t => t._rackIdx).sort((a, b) => b - a);
    for (const idx of usedIndices) playerRack.splice(idx, 1);
    playerRack.push(...drawFromBag(game.bag, 7 - playerRack.length));

    game.players[pIdx].score += result.score;
    game.consecutivePasses = 0;
    game.lastPlayedCells = placedTiles.map(t => ({ row: t.row, col: t.col, playerIdx: pIdx }));
    game.moveNumber++;
    game.lastActivityAt = Date.now();
    if (game.turnTimeoutTimer) { clearTimeout(game.turnTimeoutTimer); game.turnTimeoutTimer = null; }
    game.skipOffered = false;
    game.skipTargetPlayer = null;

    const playerWords = result.words.map(w => ({ word: w.word, score: w.score, player: game.players[pIdx].name }));
    game.playedWords.unshift(...playerWords);

    socket.emit('playResult', { valid: true, score: result.score, words: result.words, bingo: result.bingo, cells: placedTiles.map(t => ({ row: t.row, col: t.col })) });
    
    if (game.mode === 'multiplayer') {
      const wordList = result.words.map(w => w.word);
      // Broadcast to other players in the game
      for (const p of game.players) {
        if (p.socketId && p.socketId !== socket.id && p.connected) {
          const s = io.sockets.sockets.get(p.socketId);
          if (s) s.emit('opponentPlayed', { playerName: game.players[pIdx].name, score: result.score, words: wordList, tilesPlaced: placedTiles.length });
        }
      }
    }

    advanceTurn(game);
    
    if (!checkGameEnd(game)) {
      broadcastGameStateToGame(game);
      scheduleNextTurn(game);
    } else {
      broadcastGameStateToGame(game);
    }

    fetchDefinitionsForWords(playerWords).then(wordsWithDefs => broadcastToGame(game, 'wordDefinitions', wordsWithDefs));
  });

  socket.on('exchange', (data) => {
    const game = getActiveGame(socket);
    if (!game || game.gameOver || !game.started) return;
    const pIdx = getPlayerIndex(game, socket.id);
    if (pIdx < 0 || game.currentPlayer !== pIdx) return;
    if (game.bag.length === 0) { socket.emit('exchangeResult', { valid: false, error: 'No tiles left in bag' }); return; }

    const playerRack = game.players[pIdx].rack;
    const indices = data.rackIndices.sort((a, b) => b - a);
    const returned = [];
    for (const idx of indices) {
      if (idx < 0 || idx >= playerRack.length) { socket.emit('exchangeResult', { valid: false, error: 'Invalid tile index' }); return; }
      returned.push(playerRack.splice(idx, 1)[0]);
    }
    playerRack.push(...drawFromBag(game.bag, returned.length));
    game.bag.push(...returned);
    shuffle(game.bag);
    game.consecutivePasses++;
    game.lastPlayedCells = [];
    game.lastActivityAt = Date.now();
    if (game.turnTimeoutTimer) { clearTimeout(game.turnTimeoutTimer); game.turnTimeoutTimer = null; }
    game.skipOffered = false;
    game.skipTargetPlayer = null;
    
    advanceTurn(game);
    socket.emit('exchangeResult', { valid: true, count: returned.length });
    
    if (game.mode === 'multiplayer') {
      for (const p of game.players) {
        if (p.socketId && p.socketId !== socket.id && p.connected) {
          const s = io.sockets.sockets.get(p.socketId);
          if (s) s.emit('opponentPlayed', { playerName: game.players[pIdx].name, exchanged: true });
        }
      }
    }
    
    if (!checkGameEnd(game)) { broadcastGameStateToGame(game); scheduleNextTurn(game); }
    else broadcastGameStateToGame(game);
  });

  socket.on('pass', () => {
    const game = getActiveGame(socket);
    if (!game || game.gameOver || !game.started) return;
    const pIdx = getPlayerIndex(game, socket.id);
    if (pIdx < 0 || game.currentPlayer !== pIdx) return;

    game.consecutivePasses++;
    game.lastPlayedCells = [];
    game.lastActivityAt = Date.now();
    if (game.turnTimeoutTimer) { clearTimeout(game.turnTimeoutTimer); game.turnTimeoutTimer = null; }
    game.skipOffered = false;
    game.skipTargetPlayer = null;
    advanceTurn(game);
    socket.emit('passResult', { valid: true });
    
    if (game.mode === 'multiplayer') {
      for (const p of game.players) {
        if (p.socketId && p.socketId !== socket.id && p.connected) {
          const s = io.sockets.sockets.get(p.socketId);
          if (s) s.emit('opponentPlayed', { playerName: game.players[pIdx].name, passed: true });
        }
      }
    }
    
    if (!checkGameEnd(game)) { broadcastGameStateToGame(game); scheduleNextTurn(game); }
    else broadcastGameStateToGame(game);
  });

  // --- Chat ---
  socket.on('chatMessage', (data) => {
    const game = getActiveGame(socket);
    if (!game || game.mode !== 'multiplayer') return;
    const pIdx = getPlayerIndex(game, socket.id);
    if (pIdx < 0) return;
    const text = (data?.text || '').trim().substring(0, 200);
    if (!text) return;
    const msg = { sender: game.players[pIdx].name, text, timestamp: Date.now() };
    game.chatLog.push(msg);
    if (game.chatLog.length > 100) game.chatLog.shift();
    broadcastToGame(game, 'chatMessage', msg);
  });

  socket.on('recallTiles', () => {});

  // --- Skip disconnected player turn ---
  socket.on("skipTurn", () => {
    const gameId = socketActiveGame.get(socket.id);
    if (!gameId) return;
    const game = allGames.get(gameId);
    if (!game || !game.skipOffered || game.gameOver) return;
    const currentP = game.players[game.currentPlayer];
    if (currentP.connected) {
      game.skipOffered = false;
      game.skipTargetPlayer = null;
      return;
    }
    game.skipOffered = false;
    game.skipTargetPlayer = null;
    game.consecutivePasses++;
    game.lastPlayedCells = [];
    broadcastToGame(game, "chatMessage", { sender: "System", text: currentP.name + "'s turn was skipped." });
    advanceTurn(game);
    if (!checkGameEnd(game)) { broadcastGameStateToGame(game); scheduleNextTurn(game); }
    else broadcastGameStateToGame(game);
  });

  socket.on('checkWord', (data, callback) => {
    if (typeof callback === 'function') {
      const word = (data.word || '').toUpperCase();
      callback({ valid: dictionary.has(word) });
    }
  });

  socket.on('disconnect', () => {
    const playerId = socketToPlayer.get(socket.id);
    const gameId = socketActiveGame.get(socket.id);
    
    if (gameId) {
      const game = allGames.get(gameId);
      if (game) {
        const pIdx = getPlayerIndex(game, socket.id);
        if (pIdx >= 0) {
          game.players[pIdx].connected = false;
          // Don't delete AI games on disconnect anymore - they persist
          if (game.mode === 'multiplayer') {
            broadcastToGame(game, 'chatMessage', { sender: 'System', text: `${game.players[pIdx].name} disconnected.` });
            if (game.started) {
              broadcastLobby(game);
              if (game.currentPlayer === pIdx && !game.gameOver) {
                scheduleNextTurn(game);
              }
            } else {
              broadcastLobby(game);
            }
            // Track if all players disconnected
            if (game.players.every(p => !p.connected)) {
              game.allDisconnectedAt = Date.now();
            }
          }
        }
      }
    }
    
    socketToPlayer.delete(socket.id);
    socketActiveGame.delete(socket.id);
    console.log('Disconnected:', socket.id);
  });
});

function buildLobbyState(game) {
  return {
    roomCode: game.roomCode,
    players: game.players.map(p => ({ name: p.name, connected: p.connected })),
    maxPlayers: game.maxPlayers,
    started: game.started,
  };
}

function broadcastLobby(game) {
  broadcastToGame(game, 'lobbyUpdate', buildLobbyState(game));
}

function startMultiplayerGame(game) {
  if (game.started) return;
  game.started = true;
  broadcastToGame(game, 'gameStarted', {});
  broadcastGameStateToGame(game);
}

server.listen(PORT, () => {
  console.log(`Word Wars running at http://localhost:${PORT}${BASE_PATH}/`);
});
