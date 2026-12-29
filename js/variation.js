// "What if this move was played instead?" Used in review and after a practice answer.
// A variation is the moves so far, the move that was tried, then the engine's follow-up.
'use strict';

async function tryLineMove(chess, move) {
  const practicing = state.mode === 'practice';
  const p = state.practice;
  const asLineMove = function (m, fen) {
    return { san: m.san, from: m.from, to: m.to, color: m.color, captured: m.captured, promotion: m.promotion, fen: fen };
  };
  let played = [];
  if (state.line) played = state.line.meta.line.slice(0, state.line.index);
  else if (practicing && p.solvedFen) played = [asLineMove(p.attempt.move, p.attempt.fen)];

  // The move that was really played just steps forward in the game
  const nextInGame = state.positions[state.currentPly + 1];
  if (!practicing && !state.line && nextInGame && nextInGame.fen === chess.fen()) {
    goToPly(state.currentPly + 1);
    return;
  }

  // The same move as in the line just steps forward
  const known = state.line ? state.line.meta : (practicing ? getLineMeta() : null);
  const next = known && known.line[played.length];
  const sameStart = played.every(function (m, i) { return known && known.line[i] && known.line[i].fen === m.fen; });
  if (sameStart && next && next.fen === chess.fen()) {
    setLine(played.length + 1, false);
    return;
  }

  const variation = {
    ply: practicing ? currentMistake().ply : (state.line ? state.line.meta.ply : state.currentPly + 1),
    line: played.concat(asLineMove(move, chess.fen())),
    changed: played.length, // Index of the move that was tried
    ev: null,
    rating: null, // Only in review
    loading: true
  };
  state.variation = variation;
  clearLine();
  state.line = { meta: variation, index: variation.line.length, timer: null };
  render();

  // The game analysis waits until this is finished
  const search = findFollowUp(variation, !practicing);
  state.userSearch = search;
  const finished = await search;
  if (state.userSearch === search) state.userSearch = null;
  if (state.variation !== variation) return; // The user has moved on
  if (!finished) {
    showToast('The engine stopped. Please try that move again.');
    leaveVariation();
    return;
  }
  variation.loading = false;
  render();
}

// Returns false if the engine gave no answer
async function findFollowUp(variation, rate) {
  const depth = rate ? getAnalysisDepth() : 12;
  const line = variation.line.slice();
  let fen = line[line.length - 1].fen;
  await engine.whenReady;
  if (state.variation !== variation) return false;

  let before = null;
  if (rate) {
    const start = variation.ply - 1;
    before = variation.changed === 0 ? state.evals[start] : null;
    if (!before) {
      before = await engine.evaluate(variation.changed ? line[variation.changed - 1].fen : state.positions[start].fen, depth);
    }
    if (!before || state.variation !== variation) return false;
  }

  // Engine lines can be short, so ask again from the end until there are enough moves.
  // The backup engine is slow and finds one move at a time, so it only gives the best answer.
  const target = line.length + (engine.isFallback ? 1 : 5);
  while (line.length < target) {
    const ev = await engine.evaluate(fen, depth);
    if (state.variation !== variation) return false;
    if (!ev) {
      if (variation.ev) break;
      return false;
    }
    if (!variation.ev) variation.ev = ev;
    const more = readLine(fen, ev.pv || ev.bestmove, target - line.length);
    if (!more.length) break;
    line.push.apply(line, more);
    fen = line[line.length - 1].fen;
  }
  if (rate) variation.rating = rateTriedMove(line[variation.changed], before, variation.ev);
  variation.line = line;
  return true;
}

function rateTriedMove(move, before, after) {
  const sign = move.color === 'w' ? 1 : -1;
  const isMate = !after.bestmove && !!after.whiteMate;
  const isBest = (before.bestmove || '').slice(0, 4) === move.from + move.to;
  return getRating(Math.max(0, sign * (before.whiteCp - after.whiteCp)), isMate || isBest);
}

// True when the variation began at the game position, not inside a best line
function isFromGame(variation) {
  return state.mode === 'review' && variation.ply === state.currentPly + 1;
}

// Back to the game, or to the best line at the point where the variation left it
function leaveVariation() {
  const variation = state.variation;
  const tried = variation.line;
  state.variation = null;
  clearLine();
  clearSelection();
  render();
  const best = getLineMeta();
  if (!best || isFromGame(variation)) return;
  let shared = 0;
  while (shared < best.line.length && tried[shared] && best.line[shared].fen === tried[shared].fen) shared++;
  if (shared > getLineStart(best)) setLine(shared, false);
}

// Previous and next, by button, arrow key or swipe. In a variation they step through its moves.
function stepMove(step) {
  if (!state.variation) {
    goToPly(state.currentPly + step);
    return;
  }
  const index = state.line.index + step;
  if (index < 1) leaveVariation();
  else if (index <= state.variation.line.length) setLine(index, false);
}

function renderVariationMessage() {
  const v = state.variation;
  const myColor = state.mode === 'practice' ? currentMistake().color : state.myColor;
  const move = v.line[v.changed];
  const mine = move.color === myColor;
  const them = myColor === 'w' ? 'Black' : 'White';
  const setTitle = function (text) {
    if (!v.rating) {
      setMessage('If ' + (mine ? 'you play ' : them + ' plays ') + move.san, text);
      return;
    }
    const article = { inaccuracy: 'an ', mistake: 'a ', blunder: 'a ' }[v.rating] || '';
    setMessage(move.san + ' is ' + article, text, v.rating);
  };
  if (v.loading) {
    setTitle('Finding the best follow-up…');
    return;
  }

  const answer = v.line[v.changed + 1];
  if (!answer) {
    setTitle(v.ev.whiteMate ? 'That is checkmate.' : 'The game ends in a draw.');
    return;
  }
  const sign = myColor === 'w' ? 1 : -1;
  const cp = sign * v.ev.whiteCp;
  const mate = v.ev.whiteMate ? sign * v.ev.whiteMate : 0;
  let result = 'The game is about even.';
  if (mate > 0) result = 'You can checkmate in ' + mate + '.';
  else if (mate < 0) result = them + ' can checkmate in ' + -mate + '.';
  else if (cp > 200) result = 'You are winning.';
  else if (cp > 60) result = 'You are ahead.';
  else if (cp < -200) result = them + ' is winning.';
  else if (cp < -60) result = them + ' is ahead.';
  setTitle((mine ? them + '’s' : 'Your') + ' best answer is ' + answer.san + '. ' + result);
}
