// Review screen: message, best line, move list and accuracy
'use strict';

function renderSummary() {
  const done = !state.analyzing;
  show('summary', done);
  if (!done) return;
  el('summary-note').textContent = el('opening-name').textContent +
    (usedBackupEngine() ? '. ' + el('engine-note').textContent : '');

  const me = getSideStats(state.myColor);
  const them = getSideStats(state.myColor === 'w' ? 'b' : 'w');
  el('summary-line').innerHTML = 'You: <b>' + me.accuracy + ' accuracy</b>, ' + plural(me.best, 'best move');
  const cell = function (value) {
    return '<td' + (value === 0 ? ' class="zero"' : '') + '>' + value + '</td>';
  };
  const row = function (label, key) {
    return '<tr><th scope="row">' + label + '</th>' + cell(me[key]) + cell(them[key]) + '</tr>';
  };
  const rows = function (names, label) {
    return Object.keys(names).map(function (key) { return row(label(key), key); }).join('');
  };
  el('summary-table').innerHTML = '<thead><tr><th></th><th>You</th><th>Them</th></tr></thead>' +
    '<tbody class="total">' + row('Accuracy', 'accuracy') + '</tbody>' +
    '<tbody class="phases">' + rows(PHASES, function (key) { return PHASES[key]; }) + '</tbody>' +
    '<tbody class="counts">' + rows(RATINGS, function (key) { return ratingIcon(key) + RATINGS[key].plural; }) + '</tbody>';
}

function renderPracticeButton() {
  const btn = el('btn-practice');
  show('engine-note', usedBackupEngine());
  if (state.analyzing) {
    btn.disabled = true;
    btn.textContent = engine.ready ? 'Checking moves… ' + state.analysisPct + '%' : 'Loading chess engine…';
    return;
  }
  const n = getMyMistakes().length;
  btn.disabled = n === 0;
  btn.innerHTML = n === 0
    ? 'No mistakes to practice'
    : 'Practice <span class="wide-only">my </span>' + n + '<span class="wide-only"> mistake' + (n === 1 ? '' : 's') + '</span>';
}

// The coloured end of the title is the class name itself, such as "blunder", unless given.
// A rating also shows its icon, the same one as on the board.
function setMessage(title, text, titleClass, titleEnd) {
  const h = el('message-title');
  h.textContent = title;
  if (titleClass) {
    const word = document.createElement('span');
    word.className = titleClass;
    word.textContent = titleEnd || titleClass;
    h.appendChild(word);
    if (!titleEnd) h.insertAdjacentHTML('afterbegin', ratingIcon(titleClass));
  }
  el('message-text').textContent = text;
}

// A cross or a tick before the title, for practice answers
function addAnswerIcon(isRight) {
  el('message-title').insertAdjacentHTML('afterbegin', '<span class="rating rating-' +
    (isRight ? 'best' : 'blunder') + '" aria-hidden="true">' + (isRight ? '✓' : '✕') + '</span>');
}

function renderMessage() {
  renderBestLine();
  if (state.mode === 'practice') {
    renderPracticeMessage();
    return;
  }
  if (state.variation) {
    renderVariationMessage();
    return;
  }
  if (state.currentPly === 0) {
    setMessage('Start of the game', window.matchMedia('(pointer: coarse)').matches
      ? 'Swipe left or right to change the move. Tap a piece to try your own.'
      : 'Press › to step through the moves, or move a piece to try your own.');
    return;
  }

  const san = state.positions[state.currentPly].san;
  const meta = state.moveMeta[state.currentPly];
  if (!meta) {
    setMessage(san, 'Still checking this move.');
    return;
  }
  const key = meta.rating;
  const mine = meta.color === state.myColor;
  if (!isFlagged(meta)) {
    setMessage(san + ' was ', describeGoodMove(meta, mine), key);
    return;
  }

  let text = meta.reason ? meta.reason.text : describeSwing(meta, mine);
  if (meta.bestSan && !(meta.reason && meta.reason.namesBest)) text += ' ' + meta.bestSan + ' was better.';
  setMessage(san + ' was ' + (key === 'inaccuracy' ? 'an ' : 'a '), text, key);
}

function describeGoodMove(meta, mine) {
  if (meta.rating === 'brilliant') {
    return (mine ? 'You gave up your ' : 'They gave up their ') + PIECE_NAMES[meta.sacrifice] +
      ' on purpose, and it works.';
  }
  if (meta.rating === 'best') return 'This is the engine’s first choice.';
  const other = meta.bestSan ? ' ' + meta.bestSan + ' was ' : '';
  if (meta.rating === 'excellent') return 'Almost as good as it gets.' + (other && other + 'the engine’s first choice.');
  return 'A solid move.' + (other && other + 'a little better.');
}

function describeSwing(meta, mine) {
  const sign = meta.color === 'w' ? 1 : -1;
  const before = sign * meta.evalBefore.whiteCp;
  const after = sign * meta.evalAfter.whiteCp;
  const who = mine ? 'You' : 'They';
  if (before > 100 && after < -60) return who + ' went from ahead to behind.';
  if (before > 100 && after <= 60) return who + ' lost the advantage.';
  if (after > 200) return who + ' are still winning, but by less.';
  if (after < -60) return 'It made things worse for ' + (mine ? 'you.' : 'them.');
  return meta.rating === 'inaccuracy' ? 'It gave a little away.' : 'It gave away a lot.';
}

// The move whose best line is shown beside the board, if any
function getLineMeta() {
  if (state.variation) return state.variation;
  let meta = null;
  if (state.mode === 'practice' && (state.practice.status === 'shown' || state.practice.status === 'right')) meta = currentMistake();
  if (state.mode === 'review' && state.currentPly > 0) meta = state.moveMeta[state.currentPly];
  return meta && isFlagged(meta) && meta.line.length ? meta : null;
}

function renderBestLine() {
  const meta = getLineMeta();
  show('message-line', !!meta);
  el('line-label').textContent = state.variation ? 'Follow-up' : 'Best line';
  el('best-line').innerHTML = !meta ? '' : meta.line.map(function (m, i) {
    return '<button data-index="' + (i + 1) + '"' + (i === meta.changed ? ' data-changed' : '') + '>' + m.san + '</button>';
  }).join('');
  updateLineControls();
}

// After the best move is found in practice, its line has already begun on the board
function getLineStart(meta) {
  return state.mode === 'practice' && state.practice.solvedFen === meta.line[0].fen ? 1 : 0;
}

function updateLineControls() {
  const line = state.line;
  const meta = getLineMeta();
  const index = line ? line.index : (meta ? getLineStart(meta) : 0);
  el('btn-play-line').innerHTML = line && line.timer ? '❚❚ Pause' : '▶ Play' + (state.variation ? '' : '<span class="phone-only"> best line</span>');
  el('btn-play-line').disabled = !!(state.variation && state.variation.loading);
  el('best-line').querySelectorAll('button').forEach(function (btn, i) {
    btn.className = index === i + 1 ? 'active' : '';
  });
  show('btn-back-to-game', !!line);
  el('btn-back-to-game').innerHTML = state.variation && !isFromGame(state.variation)
    ? '<span class="wide-only">Back to best line</span><span class="phone-only">‹ Best line</span>'
    : (state.mode === 'practice' ? 'Back to position'
      : '<span class="wide-only">Back to game</span><span class="phone-only">‹ Game</span>');
  scrollToLineMove();
}

// On phones the line is one sideways row, so keep the current move in sight
function scrollToLineMove() {
  const row = el('message-line');
  const btn = el('best-line').querySelector('.active');
  if (!btn || row.scrollWidth <= row.clientWidth) return;
  const box = btn.getBoundingClientRect();
  const view = row.getBoundingClientRect();
  if (box.left < view.left || box.right > view.right - 40) row.scrollLeft += box.left - view.left - view.width / 2;
}

function setLine(index, playing) {
  const meta = getLineMeta();
  clearLine();
  if (!meta) return;
  clearSelection();
  state.line = { meta: meta, index: index, timer: playing ? setInterval(advanceLine, 900) : null };
  showLineMove();
}

function showLineMove() {
  renderBoard();
  if (state.mode === 'practice') renderPracticeMessage();
  updateLineControls();
}

function advanceLine() {
  const line = state.line;
  line.index++;
  if (line.index >= line.meta.line.length) pauseLine();
  showLineMove();
}

function togglePlayLine() {
  const line = state.line;
  if (line && line.timer) {
    pauseLine();
    updateLineControls();
    return;
  }
  const meta = getLineMeta();
  if (!meta) return;
  // Carry on from the move on the board, or start again after the last one
  setLine(line && line.index < line.meta.line.length ? line.index : (line ? meta.changed || 0 : getLineStart(meta)), true);
}

function pauseLine() {
  if (!state.line) return;
  clearInterval(state.line.timer);
  state.line.timer = null;
}

function clearLine() {
  pauseLine();
  state.line = null;
}

function leaveLineOrMoves() {
  if (state.variation) {
    leaveVariation();
  } else if (state.mode === 'practice') {
    clearLine();
    render();
  } else {
    goToPly(state.currentPly);
  }
}

function buildMoveList() {
  let html = '';
  for (let ply = 1; ply < state.positions.length; ply++) {
    if (ply % 2 === 1) html += '<span>' + Math.ceil(ply / 2) + '</span>';
    html += '<button data-ply="' + ply + '"></button>';
  }
  el('move-list').innerHTML = html;
}

function updateMoveList() {
  el('move-list').querySelectorAll('button').forEach(function (btn) {
    const ply = parseInt(btn.dataset.ply, 10);
    const meta = state.moveMeta[ply];
    const marked = meta && (isFlagged(meta) || meta.rating === 'brilliant');
    btn.textContent = state.positions[ply].san + (marked ? ' ' + RATINGS[meta.rating].symbol : '');
    btn.className = (marked ? meta.rating : '') + (ply === state.currentPly ? ' active' : '');
  });
}

function scrollToActiveMove() {
  const list = el('move-list');
  const btn = list.querySelector('.active');
  if (list.scrollWidth > list.clientWidth) {
    // On phones the moves are one sideways row
    list.scrollLeft = btn ? btn.offsetLeft - (list.clientWidth - btn.offsetWidth) / 2 : 0;
  } else if (!btn) {
    list.scrollTop = 0;
  } else if (btn.offsetTop < list.scrollTop || btn.offsetTop + btn.offsetHeight > list.scrollTop + list.clientHeight) {
    list.scrollTop = btn.offsetTop - list.clientHeight / 2;
  }
}

function goToPly(ply) {
  state.mode = 'review';
  clearBoardInput();
  state.currentPly = Math.max(0, Math.min(state.positions.length - 1, ply));
  render();
  scrollToActiveMove();
}
