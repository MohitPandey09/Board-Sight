// Checks a game with the engine, rates each move and explains the bad ones
'use strict';

const RATINGS = {
  brilliant: { plural: 'Brilliant', symbol: '!!' },
  best: { plural: 'Best', symbol: '★' },
  excellent: { plural: 'Excellent', symbol: '!' },
  good: { plural: 'Good', symbol: '✓' },
  inaccuracy: { plural: 'Inaccuracies', symbol: '?!' },
  mistake: { plural: 'Mistakes', symbol: '?' },
  blunder: { plural: 'Blunders', symbol: '??' }
};

const PHASES = { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' };

function ratingIcon(key) {
  return '<span class="rating rating-' + key + '" aria-hidden="true">' + RATINGS[key].symbol + '</span>';
}

// How likely one side is to win, from 0 to 100. Going from +9 to +7 barely changes it,
// while going from +1 to -1 changes it a lot. This is the formula Lichess uses.
function winChance(ev, color) {
  const sign = color === 'w' ? 1 : -1;
  if (ev.whiteMate) return sign * ev.whiteMate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, sign * ev.whiteCp));
  return 100 / (1 + Math.exp(-0.00368208 * cp));
}

// Winning chances given away by a move, in points out of 100
function chanceLost(color, before, after) {
  return Math.max(0, winChance(before, color) - winChance(after, color));
}

function getRating(color, before, after, isBest) {
  if (isBest) return 'best';
  const lost = chanceLost(color, before, after);
  if (lost >= 15) return 'blunder';
  if (lost >= 10) return 'mistake';
  // Missing a quick checkmate is worth pointing out even when still winning
  const sign = color === 'w' ? 1 : -1;
  const mate = sign * (before.whiteMate || 0);
  const missedMate = mate > 0 && mate <= 3 && !(sign * (after.whiteMate || 0) > 0);
  if (lost >= 5 || missedMate) return 'inaccuracy';
  return lost <= 2 ? 'excellent' : 'good';
}

function getAnalysisDepth() {
  return parseInt(el('select-depth').value, 10) || 16;
}

async function runGameAnalysis() {
  cancelAnalysis();
  const run = ++state.analysisRun;
  const positions = state.positions;
  const total = positions.length;
  const depth = getAnalysisDepth();

  const saved = loadReview(positions, depth);
  state.isSavedReview = !!saved;
  if (saved) {
    state.evals = saved;
    state.moveMeta = positions.map(function (_, i) { return i ? rateMove(i) : null; });
    render();
    return;
  }

  state.analyzing = true;
  state.analysisPct = 0;
  state.evals = new Array(total).fill(null);
  state.moveMeta = new Array(total).fill(null);
  render();

  await engine.whenReady;
  if (run !== state.analysisRun) return;
  engine.newGame();

  for (let i = 0; i < total; i++) {
    if (run !== state.analysisRun) return;
    // No result means that the user tried a move, which goes first, or that
    // Stockfish crashed and the backup engine has taken over. Both need another go.
    let res = null;
    while (!res) {
      while (state.userSearch) await state.userSearch;
      if (run !== state.analysisRun) return;
      res = await engine.evaluate(positions[i].fen, depth);
      if (run !== state.analysisRun) return;
    }

    state.evals[i] = res;
    if (i > 0) state.moveMeta[i] = rateMove(i);
    state.analysisPct = Math.round(((i + 1) / total) * 100);

    updateMoveList();
    renderPracticeButton();
    if (state.mode === 'review' && (state.currentPly === i || state.currentPly === i - 1)) {
      renderBoard();
      renderMessage();
    }
  }

  state.analyzing = false;
  if (!engine.isFallback) saveReview(positions, state.evals, depth);
  renderSummary();
  renderPhoneHeader();
  renderPracticeButton();
}

function usedBackupEngine() {
  return engine.isFallback && !state.isSavedReview;
}

function cancelAnalysis() {
  state.analysisRun++;
  state.analyzing = false;
  if (engine) engine.stop();
}

function rateMove(ply) {
  const prev = state.evals[ply - 1];
  const curr = state.evals[ply];
  if (!prev || !curr) return null;

  const m = state.positions[ply].move;
  const preFen = state.positions[ply - 1].fen;
  const sign = m.color === 'w' ? 1 : -1;
  const playedUci = m.from + m.to + (m.promotion || '');
  const bestUci = prev.bestmove;
  const lossCp = Math.max(0, sign * (prev.whiteCp - curr.whiteCp));
  const isBest = !!(bestUci && playedUci.indexOf(bestUci.slice(0, 4)) === 0);
  const sacrifice = isBest ? findSacrifice(ply) : null;
  return {
    ply: ply,
    color: m.color,
    sacrifice: sacrifice,
    playedSan: m.san,
    bestUci: bestUci,
    bestSan: bestUci ? uciToSan(preFen, bestUci) : '',
    line: readLine(preFen, prev.pv, 5),
    reason: explainMove(ply, lossCp),
    chanceLost: isBest ? 0 : chanceLost(m.color, prev, curr),
    rating: sacrifice ? 'brilliant' : getRating(m.color, prev, curr, isBest),
    evalBefore: prev,
    evalAfter: curr
  };
}

// -----------------------------------------------------------------------
// Why a move was bad. Only clear cases get a reason (checkmate, stalemate,
// lost or missed pieces); null means describeSwing() is used instead.
// -----------------------------------------------------------------------
function explainMove(ply, lossCp) {
  const prev = state.evals[ply - 1];
  const curr = state.evals[ply];
  const preFen = state.positions[ply - 1].fen;
  const m = state.positions[ply].move;
  const mine = m.color === state.myColor;
  const sign = m.color === 'w' ? 1 : -1;
  const who = mine ? 'You' : 'They';
  const bestSan = prev.bestmove ? uciToSan(preFen, prev.bestmove) : '';
  const mateBefore = prev.whiteMate === null ? 0 : sign * prev.whiteMate;
  const mateAfter = curr.whiteMate === null ? 0 : sign * curr.whiteMate;

  if (new window.Chess(state.positions[ply].fen).in_stalemate()) {
    return { text: 'This was stalemate, so the game ended in a draw.' };
  }
  if (mateAfter < 0 && mateBefore >= 0) {
    return { text: 'This lets ' + (mine ? 'your opponent' : 'you') + ' checkmate in ' + -mateAfter + '.' };
  }
  if (mateBefore > 0 && mateAfter <= 0 && bestSan) {
    return { text: who + ' missed checkmate in ' + mateBefore + ', starting with ' + bestSan + '.', namesBest: true };
  }

  const played = countTrades(preFen, m.from + m.to + (m.promotion || '') + ' ' + (curr.pv || ''), m.color);
  const best = countTrades(preFen, prev.pv, m.color);
  if (!played || !best) return null;

  // The engine's rating must agree that about this much was lost
  if (played.net <= -1 && best.net > -1 && lossCp >= 50 * -played.net) {
    return {
      text: 'After ' + played.moves[1].san + ', ' + who.toLowerCase() + ' lose ' +
        namePieces(played.lost, mine ? 'your' : 'their') +
        (played.won.length ? ' for ' + namePieces(played.won, 'a') : '') + '.'
    };
  }
  if (best.net >= 1 && best.net - played.net >= 1 && lossCp >= 50 * (best.net - played.net)) {
    const before = state.positions[ply - 1].move;
    const first = best.moves[0];
    if (before && before.captured && first.captured && first.to === before.to) {
      return { text: who + ' could have taken back with ' + first.san + '.', namesBest: true };
    }
    return {
      text: who + ' missed ' + first.san + ', which wins ' + namePieces(best.won, 'a') +
        (best.lost.length ? ' for ' + namePieces(best.lost, 'a') : '') + '.',
      namesBest: true
    };
  }
  return null;
}

// Why a move tried in practice does not work: { problem, text }, where problem follows
// the move's name in the title. It must never give away the move the user is looking for.
function explainAttempt(item, attempt) {
  const sign = item.color === 'w' ? 1 : -1;
  const them = item.color === 'w' ? 'Black' : 'White';
  const preFen = state.positions[item.ply - 1].fen;
  const ev = attempt.ev;
  const reply = attempt.reply;
  if (!reply) return { problem: '', text: 'The game would end in a draw.' };

  const mateBefore = item.evalBefore.whiteMate === null ? 0 : sign * item.evalBefore.whiteMate;
  const mateAfter = ev.whiteMate === null ? 0 : sign * ev.whiteMate;
  if (mateAfter < 0 && mateBefore >= 0) {
    return {
      problem: 'allows checkmate',
      text: mateAfter === -1
        ? reply.san + ' is checkmate.'
        : them + ' plays ' + reply.san + ' and can checkmate in ' + -mateAfter + '.'
    };
  }

  const before = sign * item.evalBefore.whiteCp;
  const after = sign * ev.whiteCp;
  const played = countTrades(preFen, attempt.uci + ' ' + ev.pv, item.color);
  const best = countTrades(preFen, item.evalBefore.pv, item.color);
  if (played && best && played.net <= -1 && best.net > -1 && before - after >= 50 * -played.net) {
    return {
      problem: 'loses ' + namePieces(played.lost, 'your'),
      text: reply.captured
        ? 'After ' + reply.san + ', you get ' + (played.won.length ? 'only ' + namePieces(played.won, 'a') : 'nothing') + ' in return.'
        : them + ' answers ' + reply.san + '. The loss comes a few moves later.'
    };
  }

  let result = 'your position gets worse.';
  if (before > 100 && after < -60) result = 'you fall behind.';
  else if (before > 100 && after <= 60) result = 'your advantage is gone.';
  else if (after > 100) result = 'you are still ahead, but by less.';
  return { problem: '', text: them + ' answers ' + reply.san + ', and ' + result };
}

// Pieces won and lost by one side along a line, stopping once the captures settle
function countTrades(fen, pvStr, color) {
  const moves = readLine(fen, pvStr, 10);
  let end = Math.min(6, moves.length);
  while (end < moves.length && moves[end].captured) end++;
  if (end === moves.length) {
    // The line stops in the middle of an exchange, so its last captures prove nothing
    while (end > 0 && moves[end - 1].captured) end--;
  }

  const won = [];
  const lost = [];
  for (let i = 0; i < end; i++) {
    if (moves[i].promotion) return null;
    if (moves[i].captured) (moves[i].color === color ? won : lost).push(moves[i].captured);
  }
  // Equal trades cancel out: first the same piece, then a bishop for a knight
  const cancel = function (isEqual) {
    for (let i = won.length - 1; i >= 0; i--) {
      const j = lost.findIndex(function (p) { return isEqual(p, won[i]); });
      if (j !== -1) {
        won.splice(i, 1);
        lost.splice(j, 1);
      }
    }
  };
  cancel(function (a, b) { return a === b; });
  cancel(function (a, b) { return PIECE_VALUES[a] === PIECE_VALUES[b]; });
  const total = function (list) {
    return list.reduce(function (sum, p) { return sum + PIECE_VALUES[p]; }, 0);
  };
  return { moves: moves, won: won, lost: lost, net: total(won) - total(lost) };
}

// "your knight", "a rook and two pawns", or "several pieces"
function namePieces(list, word) {
  const parts = ['q', 'r', 'b', 'n', 'p'].map(function (p) {
    const n = list.filter(function (x) { return x === p; }).length;
    if (n === 0) return '';
    if (n === 1) return (p === 'p' ? 'a' : word) + ' ' + PIECE_NAMES[p];
    return (['', '', 'two', 'three'][n] || n) + ' ' + PIECE_NAMES[p] + 's';
  }).filter(Boolean);
  return parts.length > 2 ? 'several pieces' : parts.join(' and ');
}

// A brilliant move is the engine's first choice and also gives up a piece on purpose.
// Returns the type of the piece given up, or null.
function findSacrifice(ply) {
  const m = state.positions[ply].move;
  const preFen = state.positions[ply - 1].fen;
  const sign = m.color === 'w' ? 1 : -1;
  const prev = state.evals[ply - 1];
  const before = sign * prev.whiteCp;
  const hasMate = prev.whiteMate !== null && sign * prev.whiteMate > 0;
  // It has to work, and must not be just showing off in a game that is already won
  if (sign * state.evals[ply].whiteCp < 0 || (before > 700 && !hasMate)) return null;

  // Forced replies are not a choice
  const pre = new window.Chess(preFen);
  if (pre.in_check() || pre.moves().length === 1) return null;

  const fen = state.positions[ply].fen;
  const gained = m.captured ? PIECE_VALUES[m.captured] : 0;
  const parts = preFen.split(' ');
  parts[1] = m.color === 'w' ? 'b' : 'w';
  parts[3] = '-';
  const otherSideFen = parts.join(' ');

  let found = null;
  let foundLoss = 0;
  const after = new window.Chess(fen);
  after.moves({ verbose: true }).forEach(function (reply) {
    if (!reply.captured || reply.captured === 'p') return;
    const loss = captureGain(fen, reply.to);
    if (loss - gained < 2 || loss <= foundLoss) return;
    // A piece that was already being lost is not a sacrifice
    const oldSquare = reply.to === m.to ? m.from : reply.to;
    if (captureGain(otherSideFen, oldSquare) >= 2) return;
    found = reply.captured;
    foundLoss = loss;
  });
  return found;
}

// Points the side to move wins by capturing on one square, after all recaptures there
function captureGain(fen, square) {
  const g = new window.Chess(fen);
  const order = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const takes = g.moves({ verbose: true }).filter(function (m) { return m.to === square && m.captured; });
  if (takes.length === 0) return 0;
  const cheapest = takes.reduce(function (a, b) { return order[b.piece] < order[a.piece] ? b : a; });
  g.move({ from: cheapest.from, to: cheapest.to, promotion: cheapest.promotion });
  return Math.max(0, PIECE_VALUES[cheapest.captured] - captureGain(g.fen(), square));
}

// Inaccuracies, mistakes and blunders
function isFlagged(meta) {
  return meta.rating === 'inaccuracy' || meta.rating === 'mistake' || meta.rating === 'blunder';
}

function getSideStats(color) {
  const s = { accuracy: getAccuracy(color) };
  Object.keys(RATINGS).forEach(function (key) { s[key] = 0; });
  state.moveMeta.forEach(function (meta) {
    if (meta && meta.color === color) s[meta.rating]++;
  });
  const phases = getPhases();
  Object.keys(PHASES).forEach(function (key) { s[key] = getAccuracy(color, phases, key); });
  return s;
}

// Accuracy for the whole game, or for one part of it: the average score of its moves,
// where a move that gives nothing away scores 100 (also the Lichess formula)
function getAccuracy(color, phases, phase) {
  let sum = 0;
  let count = 0;
  state.moveMeta.forEach(function (meta) {
    if (!meta || meta.color !== color || (phase && phases[meta.ply] !== phase)) return;
    count++;
    sum += Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * meta.chanceLost) - 3.1669));
  });
  if (!count) return '—';
  return Math.round(sum / count) + '%';
}

// The part of the game each move belongs to. The opening ends once pieces have left the
// back rank or been traded, or after move 12. The endgame has six or fewer pieces,
// not counting kings and pawns.
function getPhases() {
  let phase = 'opening';
  return state.positions.map(function (_, ply) {
    if (ply === 0) return null;
    const rows = state.positions[ply - 1].fen.split(' ')[0].split('/');
    const pieces = rows.join('').replace(/[^qrbn]/gi, '').length;
    const developed = rows[0].replace(/[^a-z]/g, '').length < 4 || rows[7].replace(/[^A-Z]/g, '').length < 4;
    if (pieces <= 6) phase = 'endgame';
    else if (phase === 'opening' && (pieces <= 10 || developed || ply > 24)) phase = 'middlegame';
    return phase;
  });
}
