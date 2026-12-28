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

// status: ask -> checking -> wrong | right, or shown; done after the last one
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
  clearLine();
  clearSelection();
  setPracticeStatus('ask');
}

async function gradePracticeMove(chess, move) {
  const p = state.practice;
  const item = currentMistake();
  const attempt = { uci: move.from + move.to + (move.promotion || ''), san: move.san, isBest: false };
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
    const sign = item.color === 'w' ? 1 : -1;
    lossCp = Math.max(0, sign * (item.evalBefore.whiteCp - ev.whiteCp));
  }

  if (attempt.isBest || lossCp <= 55) {
    p.fixed++;
    p.fixedItems[p.index] = true;
    p.solvedFen = chess.fen();
    setPracticeStatus('right');
  } else {
    setPracticeStatus('wrong');
  }
}

function nextMistake() {
  const p = state.practice;
  if (p.index + 1 < p.queue.length) loadMistake(p.index + 1);
  else {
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
  const solving = p.status === 'ask' || p.status === 'wrong' || p.status === 'checking';
  const answered = p.status === 'right' || p.status === 'shown';
  const inGame = 'In the game you played ' + item.playedSan + '.';

  if (p.status === 'ask') {
    setMessage('Find a better move', 'Mistake ' + (p.index + 1) + ' of ' + p.queue.length +
      '. You are ' + (item.color === 'w' ? 'White' : 'Black') + '.');
  } else if (p.status === 'checking') {
    setMessage('Checking ' + p.attempt.san + '…', 'One moment.');
  } else if (p.status === 'wrong') {
    setMessage(p.attempt.san + ' is not the answer', 'Try another move, or use a hint.');
  } else if (p.status === 'right') {
    setMessage('That’s it', p.attempt.isBest
      ? p.attempt.san + ' is the best move. ' + inGame
      : p.attempt.san + ' works well too. The best move was ' + item.bestSan + '. ' + inGame);
  } else if (p.status === 'shown') {
    setMessage(item.bestSan + ' was best', inGame + (item.reason && !item.reason.namesBest ? ' ' + item.reason.text : ''));
  } else {
    setMessage('Practice complete', 'You fixed ' + p.fixed + ' of ' + plural(p.queue.length, 'mistake') + '.');
  }

  show('btn-hint', solving);
  show('btn-answer', solving);
  show('btn-skip', solving);
  show('btn-next-mistake', answered);
  show('btn-again', p.status === 'done');
  el('btn-next-mistake').textContent = p.index + 1 < p.queue.length ? 'Next mistake' : 'Finish';
}
