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

  let solved = attempt.isBest;
  if (!attempt.isBest) {
    setPracticeStatus('checking');
    await engine.whenReady; // A saved review can be open before the engine is
    if (p.attempt !== attempt || p.status !== 'checking') return;
    const ev = await engine.evaluate(chess.fen(), getAnalysisDepth());
    // The user may have skipped or left while the engine was thinking
    if (state.mode !== 'practice' || p.attempt !== attempt || p.status !== 'checking') return;
    if (!ev) {
      showToast('The engine stopped. Please try that move again.');
      setPracticeStatus('ask');
      return;
    }
    attempt.ev = ev;
    solved = !isFlagged({ rating: getRating(item.color, item.evalBefore, ev, false) });
  }

  if (solved) {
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
    addAnswerIcon(false);
  } else if (p.status === 'right') {
    setMessage('That’s it', p.attempt.isBest
      ? p.attempt.san + ' is the best move. ' + tryReply
      : p.attempt.san + ' works well too. The best move was ' + item.bestSan + '. ' + tryReply);
    addAnswerIcon(true);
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
