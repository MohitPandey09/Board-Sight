// Shared app data and small helpers
'use strict';

const state = {
  view: 'start',            // 'start' | 'board'
  mode: 'review',           // 'review' | 'practice'
  headers: { White: 'White', Black: 'Black', WhiteElo: '', BlackElo: '' },
  myColor: 'w',
  flipped: false,
  positions: [],
  currentPly: 0,
  evals: [],
  moveMeta: [],
  analysisRun: 0,           // Changes whenever analysis starts or is cancelled
  analyzing: false,
  analysisPct: 0,
  isSavedReview: false,     // The results were saved earlier, so the engine did not run
  line: null,               // Best line on the board: { meta, index, timer }
  variation: null,          // A move tried by the user, with its follow-up (see variation.js)
  userSearch: null,         // Promise while the engine works on that move
  selectedSquare: null,
  legalTargets: [],
  pendingPromotion: null,
  searchedUser: '',
  games: [],                // Shown on the start screen
  fetchRun: 0,
  knownGameIds: new Set(),
  newGameIds: new Set(),
  practice: { queue: [], index: 0, fixed: 0, fixedItems: [], status: 'ask', hint: false, attempt: null, solvedFen: null }
};

const STORAGE_USER_KEY = 'boardsight_chesscom_user';
const STORAGE_RECENT_KEY = 'boardsight_recent_users';
let engine = null;
let toastTimer = null;

function el(id) {
  return document.getElementById(id);
}

function show(id, visible) {
  el(id).hidden = !visible;
}

function plural(n, word) {
  return n + ' ' + word + (n === 1 ? '' : 's');
}

function safeStorageGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

function safeStorageSet(key, val) {
  try {
    window.localStorage.setItem(key, val);
  } catch (_) {
    // Ignore storage restrictions
  }
}

function showToast(msg) {
  el('toast').textContent = msg;
  show('toast', true);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { show('toast', false); }, 3200);
}

function formatEval(ev) {
  if (!ev) return '0.0';
  if (ev.whiteMate !== null && ev.whiteMate !== undefined) {
    return (ev.whiteMate > 0 ? '+M' : '-M') + Math.abs(ev.whiteMate);
  }
  const pawns = ev.whiteCp / 100;
  return (pawns >= 0 ? '+' : '') + pawns.toFixed(1);
}

function uciToSan(fen, uci) {
  if (!uci || uci.length < 4) return '';
  try {
    const g = new window.Chess(fen);
    const m = g.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : 'q'
    });
    return m ? m.san : uci;
  } catch (_) {
    return uci;
  }
}

// Turns an engine line ("e2e4 e7e5 ...") into moves with the position after each one
function readLine(fen, pvStr, maxPlies) {
  const g = new window.Chess(fen);
  const moves = [];
  (pvStr || '').split(/\s+/).slice(0, maxPlies).every(function (u) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) return false;
    const m = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    if (m) moves.push({ san: m.san, from: m.from, to: m.to, color: m.color, captured: m.captured, promotion: m.promotion, fen: g.fen() });
    return !!m;
  });
  return moves;
}
