// The board: drawing, arrows, evaluation bar, moving pieces and swiping
'use strict';

let dragState = null;
let swipe = null;
let shownBoard = null; // What the board last showed: { fen, flipped, board }
let slide = null;      // Pieces on their way to a new square: { moves, start }
let droppedOn = null;  // Square where a dragged piece was let go, so it does not slide there again

const SLIDE_MS = 200;
const PIECE_SIZE = 0.97; // Part of the square a piece fills, as in board.css

// Index of the position on the board, before any moves tried by the user
function getActivePly() {
  if (state.mode === 'practice') return currentMistake().ply - 1;
  return state.currentPly;
}

function getActiveFen() {
  if (state.line) {
    const line = state.line;
    return line.index === 0 ? state.positions[line.meta.ply - 1].fen : line.meta.line[line.index - 1].fen;
  }
  if (state.mode === 'practice') {
    const p = state.practice;
    if (p.solvedFen) return p.solvedFen;
    if (p.status === 'checking') return p.attempt.fen;
    if (p.status === 'wrong') return (p.attempt.reply || p.attempt).fen;
  }
  return state.positions[getActivePly()].fen;
}

function renderBoard() {
  const fen = getActiveFen();
  const board = new window.Chess(fen).board();
  const grid = el('board-grid');
  grid.innerHTML = '';

  let lastMove = null;
  if (state.line) lastMove = state.line.meta.line[state.line.index - 1] || null;
  else if (state.mode === 'review') lastMove = state.positions[state.currentPly].move;
  else if (state.mode === 'practice' && state.practice.attempt && state.practice.status !== 'shown') {
    lastMove = state.practice.attempt.reply || state.practice.attempt.move;
  }
  let ratedMove = lastMove && !state.line && state.mode === 'review' ? state.moveMeta[state.currentPly] : null;
  if (isTriedMoveShown() && state.variation.rating) ratedMove = state.variation;
  const hintSquare = state.mode === 'practice' && state.practice.hint && state.practice.status === 'ask'
    ? (currentMistake().bestUci || '').slice(0, 2)
    : null;
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const ranks = ['8', '7', '6', '5', '4', '3', '2', '1'];

  for (let vr = 0; vr < 8; vr++) {
    for (let vc = 0; vc < 8; vc++) {
      const br = state.flipped ? 7 - vr : vr;
      const bc = state.flipped ? 7 - vc : vc;
      const sqName = files[bc] + ranks[br];
      const isLight = (br + bc) % 2 === 0;
      const piece = board[br][bc];

      const sqEl = document.createElement('div');
      sqEl.className = 'square ' + (isLight ? 'light' : 'dark');
      sqEl.dataset.square = sqName;
      if (lastMove && (sqName === lastMove.from || sqName === lastMove.to)) sqEl.classList.add('last-move');
      if (sqName === state.selectedSquare) sqEl.classList.add('selected');
      if (sqName === hintSquare) sqEl.classList.add('hint-square');

      if (vc === 0) addCoord(sqEl, 'coord-rank', ranks[br]);
      if (vr === 7) addCoord(sqEl, 'coord-file', files[bc]);
      if (piece) sqEl.insertAdjacentHTML('beforeend', PIECE_SVGS[piece.color + piece.type]);
      if (state.legalTargets.indexOf(sqName) !== -1) {
        const marker = document.createElement('div');
        marker.className = piece ? 'legal-ring' : 'legal-dot';
        sqEl.appendChild(marker);
      }

      if (ratedMove && sqName === lastMove.to) sqEl.insertAdjacentHTML('beforeend', ratingIcon(ratedMove.rating));

      sqEl.addEventListener('pointerdown', function (e) {
        handleSquarePointerDown(e, sqName, piece);
      });
      grid.appendChild(sqEl);
    }
  }

  slidePieces(fen, board);
  renderArrows();
  updateEvalBar();
  renderCaptured(board);
}

// Moves pieces smoothly from the squares they were on. A redraw in the middle carries on.
function slidePieces(fen, board) {
  const before = shownBoard;
  shownBoard = { fen: fen, flipped: state.flipped, board: board };
  if (!before || before.flipped !== state.flipped) slide = null;
  else if (before.fen !== fen) {
    const moves = findMovedPieces(before.board, board);
    if (moves.length) playMoveSound(countPieces(board) < countPieces(before.board));
    slide = { moves: moves.filter(function (m) { return m.to !== droppedOn; }), start: performance.now() };
    droppedOn = null;
  }
  if (!slide || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const elapsed = performance.now() - slide.start;
  if (elapsed >= SLIDE_MS) return;
  slide.moves.forEach(function (m) {
    const svg = el('board-grid').querySelector('[data-square="' + m.to + '"] .piece-svg');
    const a = squareCenter(m.from);
    const b = squareCenter(m.to);
    // In percent of the piece
    const shift = 'translate(' + (a.x - b.x) / PIECE_SIZE + '%, ' + (a.y - b.y) / PIECE_SIZE + '%)';
    svg.style.zIndex = 5; // Above the pieces it passes
    svg.animate([{ transform: shift }, { transform: 'none' }], { duration: SLIDE_MS, easing: 'ease-out' }).currentTime = elapsed;
  });
}

function countPieces(board) {
  return board.flat().filter(Boolean).length;
}

// Compares two positions. Works for steps forward and back, castling and promotion.
// Returns nothing when they are too far apart for sliding to be clear.
function findMovedPieces(before, after) {
  const gone = [];
  const arrived = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const a = before[r][c];
      const b = after[r][c];
      if (a && b && a.type === b.type && a.color === b.color) continue;
      const square = 'abcdefgh'[c] + (8 - r);
      if (a) gone.push({ square: square, piece: a });
      if (b) arrived.push({ square: square, piece: b });
    }
  }
  if (arrived.length > 3) return [];

  const moves = [];
  const match = function (isSame) {
    arrived.forEach(function (to) {
      if (to.done) return;
      const from = gone.find(function (g) { return !g.done && g.piece.color === to.piece.color && isSame(g.piece, to.piece); });
      if (!from) return; // A captured piece that comes back
      from.done = to.done = true;
      moves.push({ from: from.square, to: to.square });
    });
  };
  match(function (a, b) { return a.type === b.type; });
  match(function (a, b) { return a.type === 'p' || b.type === 'p'; }); // Promotion
  return moves;
}

function addCoord(sqEl, cls, text) {
  const lbl = document.createElement('span');
  lbl.className = cls;
  lbl.textContent = text;
  sqEl.appendChild(lbl);
}

// Pieces each player has taken, worked out from what is missing on the board
function renderCaptured(board) {
  const start = { q: 1, r: 2, b: 2, n: 2, p: 8 };
  const count = { w: { q: 0, r: 0, b: 0, n: 0, p: 0 }, b: { q: 0, r: 0, b: 0, n: 0, p: 0 } };
  const points = { w: 0, b: 0 };
  board.forEach(function (row) {
    row.forEach(function (sq) {
      if (!sq || sq.type === 'k') return;
      count[sq.color][sq.type]++;
      points[sq.color] += PIECE_VALUES[sq.type];
    });
  });

  ['w', 'b'].forEach(function (taker) {
    const color = taker === 'w' ? 'b' : 'w';
    const missing = {};
    let promoted = 0;
    Object.keys(start).forEach(function (p) {
      missing[p] = Math.max(0, start[p] - count[color][p]);
      if (p !== 'p') promoted += Math.max(0, count[color][p] - start[p]);
    });
    missing.p = Math.max(0, missing.p - promoted); // Promoted pawns were not captured

    let html = '';
    const names = [];
    Object.keys(start).forEach(function (p) {
      if (missing[p]) names.push(plural(missing[p], PIECE_NAMES[p]));
      for (let i = 0; i < missing[p]; i++) {
        html += PIECE_SVGS[color + p].replace('piece-svg', i === missing[p] - 1 ? 'last' : '');
      }
    });
    const lead = points[taker] - points[color];
    if (lead > 0) html += '<b>+' + lead + '</b>';

    const isBottom = (taker === 'b') === state.flipped;
    const box = el(isBottom ? 'bottom-captured' : 'top-captured');
    box.innerHTML = html;
    box.setAttribute('aria-label', names.length ? 'Captured ' + names.join(', ') : 'No captured pieces');
  });
}

function squareCenter(sq) {
  const fileIdx = sq.charCodeAt(0) - 97;
  const rankIdx = 8 - parseInt(sq[1], 10);
  const vc = state.flipped ? 7 - fileIdx : fileIdx;
  const vr = state.flipped ? 7 - rankIdx : rankIdx;
  return { x: vc * 100 + 50, y: vr * 100 + 50 };
}

// An arrow with a light edge, so it stands out on every square
function drawArrowSvg(uci, color) {
  const p1 = squareCenter(uci.slice(0, 2));
  const p2 = squareCenter(uci.slice(2, 4));
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return '';

  // A point this far along the arrow and this far to its side
  const at = function (along, side) {
    return (p1.x + (dx * along - dy * side) / len).toFixed(1) + ' ' + (p1.y + (dy * along + dx * side) / len).toFixed(1);
  };
  const line = 'M' + at(18, 0) + 'L' + at(len - 46, 0);
  const head = 'M' + at(len - 18, 0) + 'L' + at(len - 52, 20) + 'L' + at(len - 52, -20) + 'Z';
  const paint = color === 'red' ? '#c62f2f' : '#0f7a43';
  return '<g opacity="0.95" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="' + line + head + '" fill="none" stroke="#f4f6ea" stroke-width="24" />' +
    '<path d="' + line + '" stroke="' + paint + '" stroke-width="14" />' +
    '<path d="' + head + '" fill="' + paint + '" stroke="' + paint + '" stroke-width="10" /></g>';
}

function renderArrows() {
  let html = '';
  if (state.line) {
    html = ''; // The line shows its own moves
  } else if (state.mode === 'review') {
    const meta = state.moveMeta[state.currentPly];
    if (meta && meta.bestUci && isFlagged(meta)) html = drawArrowSvg(meta.bestUci, 'green');
  } else if (state.mode === 'practice') {
    const p = state.practice;
    if (p.status === 'wrong') {
      const reply = p.attempt.reply;
      html = drawArrowSvg(reply ? reply.from + reply.to : p.attempt.uci, 'red');
    }
    if (p.status === 'shown') html = drawArrowSvg(currentMistake().bestUci, 'green');
  }
  el('arrow-layer').innerHTML = html;
}

// True while the board shows the move the user tried, which has its own score
function isTriedMoveShown() {
  return !!(state.variation && state.line && state.line.index === state.variation.changed + 1);
}

function updateEvalBar() {
  const bar = el('eval-bar');
  let ev = state.line ? null : state.evals[getActivePly()];
  const v = state.variation;
  if (isTriedMoveShown()) ev = v.ev;
  const attempt = state.mode === 'practice' && !v ? state.practice.attempt : null;
  if (ev && attempt && attempt.ev && state.practice.status !== 'shown') ev = attempt.ev;
  bar.classList.toggle('flipped', state.flipped);
  bar.classList.toggle('off', !ev);
  el('eval-number').textContent = ev ? shortEval(ev) : '';
  if (!ev) {
    bar.title = '';
    bar.setAttribute('aria-label', 'Not rated');
    return;
  }
  const clamped = Math.max(-700, Math.min(700, ev.whiteCp));
  bar.style.setProperty('--white', Math.max(4, Math.min(96, 50 + (clamped / 700) * 46)) + '%');
  const leader = Math.abs(ev.whiteCp) < 30 ? 'Even' : (ev.whiteCp > 0 ? 'White is ahead' : 'Black is ahead');
  bar.title = leader + ' (' + formatEval(ev) + ')';
  bar.setAttribute('aria-label', bar.title);
  bar.classList.toggle('black-ahead', ev.whiteCp < 0);
}

// The number inside the bar. It sits at the leading side's end, so it needs no plus or minus.
function shortEval(ev) {
  if (ev.whiteMate) {
    if (!ev.bestmove) return ev.whiteMate > 0 ? '1-0' : '0-1'; // already checkmate
    return 'M' + Math.abs(ev.whiteMate);
  }
  const pawns = Math.abs(ev.whiteCp) / 100;
  return pawns.toFixed(pawns < 9.95 ? 1 : 0);
}

function updatePlayerBars() {
  const h = state.headers;
  const topIsWhite = state.flipped;
  el('top-player-name').textContent = topIsWhite ? h.White : h.Black;
  el('top-player-rating').textContent = topIsWhite ? h.WhiteElo : h.BlackElo;
  el('bottom-player-name').textContent = topIsWhite ? h.Black : h.White;
  el('bottom-player-rating').textContent = topIsWhite ? h.BlackElo : h.WhiteElo;
}

function flipBoard() {
  state.flipped = !state.flipped;
  updatePlayerBars();
  renderBoard();
}

function clearBoardInput() {
  state.variation = null;
  clearLine();
  clearSelection();
  closePromotion();
}

function clearSelection() {
  state.selectedSquare = null;
  state.legalTargets = [];
}

function isBoardInteractive() {
  if (state.mode !== 'practice' || state.practice.status === 'ask') return true;
  return state.practice.status === 'right' || state.practice.status === 'shown';
}

function handleSquarePointerDown(e, sqName, piece) {
  if (state.mode === 'practice' && state.practice.status === 'wrong') {
    tryAgain(); // Touching the board takes the wrong move back
    return;
  }
  if (!isBoardInteractive()) return;
  // This touch may be a swipe, so the piece is only picked up if it ends as a tap
  if (e.type === 'pointerdown' && e.pointerType === 'touch' && state.mode === 'review') {
    if (swipe) swipe.onTap = function (up) { handleSquarePointerDown(up, sqName, piece); };
    return;
  }
  pauseLine();
  updateLineControls();

  if (state.selectedSquare && state.legalTargets.indexOf(sqName) !== -1) {
    attemptUserMove(state.selectedSquare, sqName);
    return;
  }

  const chess = new window.Chess(getActiveFen());
  if (!piece || piece.color !== chess.turn()) {
    clearSelection();
    renderBoard();
    return;
  }

  state.selectedSquare = sqName;
  state.legalTargets = chess.moves({ square: sqName, verbose: true }).map(function (m) { return m.to; });
  renderBoard();
  if (e.type !== 'pointerdown') return;

  const ghost = el('drag-ghost');
  ghost.innerHTML = PIECE_SVGS[piece.color + piece.type];
  ghost.style.left = e.clientX + 'px';
  ghost.style.top = e.clientY + 'px';
  dragState = { from: sqName, startX: e.clientX, startY: e.clientY, moved: false };
}

window.addEventListener('pointermove', function (e) {
  if (!dragState) return;
  const ghost = el('drag-ghost');
  if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) > 6) {
    dragState.moved = true;
    ghost.style.display = 'block';
  }
  ghost.style.left = e.clientX + 'px';
  ghost.style.top = e.clientY + 'px';
});

window.addEventListener('pointerup', function (e) {
  const drag = endDrag();
  if (!drag || !drag.moved) return;
  const targetEl = document.elementFromPoint(e.clientX, e.clientY);
  const sqEl = targetEl ? targetEl.closest('.square') : null;
  const to = sqEl ? sqEl.dataset.square : null;
  if (to && state.legalTargets.indexOf(to) !== -1) {
    droppedOn = to;
    attemptUserMove(drag.from, to);
  }
});

window.addEventListener('pointercancel', endDrag);

// Swipe left or right anywhere on the review screen to change the move.
// Runs in the capture phase so it is ready before a square handles the touch.
window.addEventListener('pointerdown', function (e) {
  const canSwipe = e.pointerType === 'touch' && e.isPrimary && state.view === 'board' &&
    state.mode === 'review' && !state.pendingPromotion && !!e.target.closest('#view-board');
  swipe = canSwipe ? { x: e.clientX, y: e.clientY, onTap: null } : null; // A second finger cancels
}, true);

window.addEventListener('pointerup', function (e) {
  const s = swipe;
  swipe = null;
  if (!s) return;
  const dx = e.clientX - s.x;
  const dy = e.clientY - s.y;
  if (Math.abs(dx) >= 40 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
    stepMove(dx < 0 ? 1 : -1);
  } else if (s.onTap && Math.hypot(dx, dy) < 12) {
    s.onTap(e);
  }
});

window.addEventListener('pointercancel', function () { swipe = null; });

function endDrag() {
  const drag = dragState;
  dragState = null;
  el('drag-ghost').style.display = 'none';
  return drag;
}

function attemptUserMove(from, to) {
  const chess = new window.Chess(getActiveFen());
  const matching = chess.moves({ square: from, verbose: true }).filter(function (m) { return m.to === to; });
  if (matching.length === 0) return;
  if (matching.some(function (m) { return !!m.promotion; })) {
    state.pendingPromotion = { from: from, to: to };
    openPromotion(chess.turn());
    return;
  }
  playUserMove(from, to, '');
}

function openPromotion(color) {
  const opts = el('promo-options');
  const names = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
  opts.innerHTML = '';
  Object.keys(names).forEach(function (p) {
    const btn = document.createElement('button');
    btn.setAttribute('aria-label', names[p]);
    btn.innerHTML = PIECE_SVGS[color + p];
    btn.addEventListener('click', function () {
      const pend = state.pendingPromotion;
      closePromotion();
      if (pend) playUserMove(pend.from, pend.to, p);
    });
    opts.appendChild(btn);
  });
  show('promo-modal', true);
  opts.firstChild.focus();
}

function closePromotion() {
  state.pendingPromotion = null;
  show('promo-modal', false);
}

function playUserMove(from, to, promotion) {
  const chess = new window.Chess(getActiveFen());
  const move = chess.move({ from: from, to: to, promotion: promotion || undefined });
  clearSelection();
  if (!move) return;
  if (state.mode === 'practice' && state.practice.status === 'ask') gradePracticeMove(chess, move);
  else tryLineMove(chess, move);
}
