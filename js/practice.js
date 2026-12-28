// Practice screen: solving your own mistakes
'use strict';

function getMyMistakes() {
  return state.moveMeta.filter(function (m) {
    return m && m.color === state.myColor && m.bestUci &&
      (m.rating === 'blunder' || m.rating === 'mistake');
  });
}

function currentMistake() {
  return state.practice.queue[state.practice.index];
}

function startPractice() {
  const queue = getMyMistakes();
  if (state.analyzing || queue.length === 0) return;
  clearBoardInput();
  state.mode = 'practice';
  state.practice.queue = queue;
  state.practice.fixed = 0;
  state.practice.fixedItems = [];
  state.flipped = state.myColor === 'b';
  loadMistake(0);
  window.scrollTo(0, 0);
}

// status: ask -> checking -> wrong (then ask again) | right, or shown; done after the last one
function setPracticeStatus(status) {
  state.practice.status = status;
  render();
}

function loadMistake(index) {
  const p = state.practice;
  p.index = index;
  p.hint = false;
  p.attempt = null;
  p.solvedFen = null;
  state.variation = null;
  clearLine();
  clearSelection();
  setPracticeStatus('ask');
}

function tryAgain() {
  state.practice.attempt = null;
  clearSelection();
  setPracticeStatus('ask');
}

async function gradePracticeMove(chess, move) {
  const p = state.practice;
  const item = currentMistake();
  const attempt = {
    uci: move.from + move.to + (move.promotion || ''),
    san: move.san,
    move: move,
    fen: chess.fen(),
    isBest: false,
    ev: null,     // The engine's view of the position after this move
    reply: null   // The opponent's best answer to it
  };
  attempt.isBest = attempt.uci.indexOf(item.bestUci.slice(0, 4)) === 0;
  p.attempt = attempt;

  let lossCp = 0;
  if (!attempt.isBest) {
    setPracticeStatus('checking');
    const ev = await engine.evaluate(chess.fen(), 10);
    // The user may have skipped or left while the engine was thinking
    if (state.mode !== 'practice' || p.attempt !== attempt || p.status !== 'checking') return;
    if (!ev) {
      showToast('The engine stopped. Please try that move again.');
      setPracticeStatus('ask');
      return;
    }
    attempt.ev = ev;
    const sign = item.color === 'w' ? 1 : -1;
    lossCp = Math.max(0, sign * (item.evalBefore.whiteCp - ev.whiteCp));
  }

  if (attempt.isBest || lossCp <= 55) {
    p.fixed++;
    p.fixedItems[p.index] = true;
    p.solvedFen = attempt.fen;
    setPracticeStatus('right');
  } else {
    attempt.reply = readLine(attempt.fen, attempt.ev.pv || attempt.ev.bestmove, 1)[0] || null;
    attempt.reason = explainAttempt(item, attempt);
    setPracticeStatus('wrong');
  }
}

// "What if they play something else?" Any move made on the board after the answer is
// known starts a variation: the moves so far, that move, then the engine's follow-up.
async function tryLineMove(chess, move) {
  const p = state.practice;
  const item = currentMistake();
  const asLineMove = function (m, fen) {
    return { san: m.san, from: m.from, to: m.to, color: m.color, captured: m.captured, promotion: m.promotion, fen: fen };
  };
  let played = [];
  if (state.line) played = state.line.meta.line.slice(0, state.line.index);
  else if (p.solvedFen) played = [asLineMove(p.attempt.move, p.attempt.fen)];

  // The same move as in the line just steps forward
  const known = state.line ? state.line.meta : getLineMeta();
  const next = known && known.line[played.length];
  const sameStart = played.every(function (m, i) { return known && known.line[i] && known.line[i].fen === m.fen; });
  if (sameStart && next && next.fen === chess.fen()) {
    setLine(played.length + 1, false);
    return;
  }

  const variation = {
    ply: item.ply,
    line: played.concat(asLineMove(move, chess.fen())),
    changed: played.length, // Index of the move that was tried
    ev: null,
    loading: true
  };
  state.variation = variation;
  clearLine();
  state.line = { meta: variation, index: variation.line.length, timer: null };
  render();

  // Engine lines can be short, so ask again from the end until there are enough moves.
  // The backup engine is slow and finds one move at a time, so it only gives the best answer.
  const target = variation.line.length + (engine.isFallback ? 1 : 5);
  let fen = chess.fen();
  const line = variation.line.slice();
  while (line.length < target) {
    const ev = await engine.evaluate(fen, 12);
    if (state.variation !== variation) return; // The user has moved on
    if (!ev) {
      if (variation.ev) break;
      showToast('The engine stopped. Please try that move again.');
      leaveVariation();
      return;
    }
    if (!variation.ev) variation.ev = ev;
    const more = readLine(fen, ev.pv || ev.bestmove, target - line.length);
    if (!more.length) break;
    line.push.apply(line, more);
    fen = line[line.length - 1].fen;
  }
  variation.line = line;
  variation.loading = false;
  render();
}

// Back to the best line, at the point where the variation left it
function leaveVariation() {
  const tried = state.variation.line;
  state.variation = null;
  clearLine();
  clearSelection();
  render();
  const best = getLineMeta();
  if (!best) return;
  let shared = 0;
  while (shared < best.line.length && tried[shared] && best.line[shared].fen === tried[shared].fen) shared++;
  if (shared > getLineStart(best)) setLine(shared, false);
}

function renderVariationMessage() {
  const v = state.variation;
  const item = currentMistake();
  const move = v.line[v.changed];
  const mine = move.color === item.color;
  const them = item.color === 'w' ? 'Black' : 'White';
  const title = 'If ' + (mine ? 'you play ' : them + ' plays ') + move.san;
  if (v.loading) {
    setMessage(title, 'Finding the best follow-up…');
    return;
  }

  const answer = v.line[v.changed + 1];
  if (!answer) {
    setMessage(title, v.ev.whiteMate ? 'That is checkmate.' : 'The game ends in a draw.');
    return;
  }
  const sign = item.color === 'w' ? 1 : -1;
  const cp = sign * v.ev.whiteCp;
  const mate = v.ev.whiteMate ? sign * v.ev.whiteMate : 0;
  let result = 'The game is about even.';
  if (mate > 0) result = 'You can checkmate in ' + mate + '.';
  else if (mate < 0) result = them + ' can checkmate in ' + -mate + '.';
  else if (cp > 200) result = 'You are winning.';
  else if (cp > 60) result = 'You are ahead.';
  else if (cp < -200) result = them + ' is winning.';
  else if (cp < -60) result = them + ' is ahead.';
  setMessage(title, (mine ? them + '’s' : 'Your') + ' best answer is ' + answer.san + '. ' + result);
}

function nextMistake() {
  const p = state.practice;
  if (p.index + 1 < p.queue.length) loadMistake(p.index + 1);
  else {
    state.variation = null;
    clearLine();
    clearSelection();
    setPracticeStatus('done');
  }
}

function exitPractice() {
  goToPly(currentMistake().ply);
}

function renderPracticeMessage() {
  const p = state.practice;
  const item = currentMistake();
  const wrong = p.status === 'wrong';
  const solving = p.status === 'ask' || p.status === 'checking';
  const answered = p.status === 'right' || p.status === 'shown';
  const inGame = 'In the game you played ' + item.playedSan + '.';
  const them = item.color === 'w' ? 'Black' : 'White';
  const tryReply = 'Move any piece for ' + them + ' to see what follows.';

  if (state.variation) {
    renderVariationMessage();
  } else if (state.line) {
    const line = state.line;
    setMessage('Best line', (line.index ? 'Move ' + line.index + ' of ' + line.meta.line.length : 'Starting position') +
      '. Or make a different move.');
  } else if (p.status === 'ask') {
    setMessage('Find a better move', 'Mistake ' + (p.index + 1) + ' of ' + p.queue.length +
      '. You are ' + (item.color === 'w' ? 'White' : 'Black') + '.');
  } else if (p.status === 'checking') {
    setMessage('Checking ' + p.attempt.san + '…', 'One moment.');
  } else if (wrong) {
    const reason = p.attempt.reason;
    if (reason.problem) setMessage(p.attempt.san + ' ', reason.text, 'blunder', reason.problem);
    else setMessage(p.attempt.san + ' is not the answer', reason.text);
  } else if (p.status === 'right') {
    setMessage('That’s it', p.attempt.isBest
      ? p.attempt.san + ' is the best move. ' + tryReply
      : p.attempt.san + ' works well too. The best move was ' + item.bestSan + '. ' + tryReply);
  } else if (p.status === 'shown') {
    setMessage(item.bestSan + ' was best', inGame + (item.reason && !item.reason.namesBest ? ' ' + item.reason.text : ''));
  } else {
    setMessage('Practice complete', 'You fixed ' + p.fixed + ' of ' + plural(p.queue.length, 'mistake') + '.');
  }

  show('btn-hint', solving || wrong);
  show('btn-answer', solving);
  show('btn-try-again', wrong);
  show('btn-skip', solving || wrong);
  show('btn-next-mistake', answered);
  show('btn-again', p.status === 'done');
  el('btn-next-mistake').textContent = p.index + 1 < p.queue.length ? 'Next mistake' : 'Finish';
}
