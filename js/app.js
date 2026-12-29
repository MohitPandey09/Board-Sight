// Switches between screens, connects the buttons and starts the app
'use strict';

function setView(view) {
  state.view = view;
  show('view-start', view === 'start');
  show('view-board', view === 'board');
  show('btn-all-games', view === 'board');
  show('btn-flip', view === 'board');
  document.body.classList.toggle('on-board', view === 'board');
  window.scrollTo(0, 0);
}

function goHome() {
  cancelAnalysis();
  clearBoardInput();
  state.mode = 'review';
  document.body.classList.remove('practicing');
  if (state.games.length) renderGamesList(state.games, state.searchedUser); // Adds new accuracies
  setView('start');
}

function setMenuOpen(open) {
  show('menu', open);
  el('btn-menu').setAttribute('aria-expanded', String(open));
  el('btn-copy-link').disabled = !state.searchedUser;
}

function render() {
  const practicing = state.mode === 'practice';
  el('view-board').classList.toggle('swipe', state.mode === 'review');
  show('nav', !practicing);
  show('review-panel', !practicing);
  show('practice-panel', practicing);
  updatePlayerBars();
  renderBoard();
  renderMessage();
  renderPhoneHeader();
  if (!practicing) {
    updateMoveList();
    renderSummary();
    renderPracticeButton();
  }
}

// On phones the header holds the way back, the accuracy or progress, and Skip
function renderPhoneHeader() {
  const p = state.practice;
  const practicing = state.mode === 'practice';
  const done = practicing && p.status === 'done';
  const title = el('btn-phone-title');
  document.body.classList.toggle('practicing', practicing);
  el('btn-phone-back').textContent = practicing ? '‹ Review' : '‹ Games';

  title.disabled = practicing || state.analyzing;
  if (practicing) title.textContent = done ? 'Done' : 'Mistake ' + (p.index + 1) + ' of ' + p.queue.length;
  else title.textContent = state.analyzing ? 'BoardSight' : getSideStats(state.myColor).accuracy + ' accuracy ▾';

  show('btn-phone-skip', practicing && (p.status === 'ask' || p.status === 'wrong' || p.status === 'checking'));
  show('practice-progress', practicing);
  el('practice-progress').innerHTML = !practicing ? '' : p.queue.map(function (_, i) {
    return '<i class="' + (p.fixedItems[i] ? 'fixed' : (i === p.index && !done ? 'now' : '')) + '"></i>';
  }).join('');
}

function wireEvents() {
  const onClick = function (id, fn) { el(id).addEventListener('click', fn); };

  // Header and menu
  onClick('btn-home', goHome);
  onClick('btn-all-games', goHome);
  onClick('btn-menu', function () { setMenuOpen(el('menu').hidden); });
  onClick('btn-flip', function () { setMenuOpen(false); flipBoard(); });
  onClick('btn-copy-link', function () { setMenuOpen(false); copyGamesLink(); });
  el('select-depth').addEventListener('change', function () {
    if (state.view !== 'board') return;
    setMenuOpen(false);
    goToPly(state.mode === 'practice' ? currentMistake().ply : state.currentPly);
    runGameAnalysis();
  });
  el('check-sounds').checked = isSoundOn();
  el('check-sounds').addEventListener('change', function (e) { setSoundOn(e.target.checked); });
  onClick('btn-phone-back', function () {
    if (state.mode === 'practice') exitPractice();
    else goHome();
  });
  onClick('btn-phone-title', function () { el('summary').open = !el('summary').open; });
  onClick('btn-phone-skip', nextMistake);
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#menu, #btn-menu')) setMenuOpen(false);
    const onPhone = window.matchMedia('(max-width: 680px)').matches;
    if (onPhone && !e.target.closest('#summary, #btn-phone-title')) el('summary').open = false;
  });

  // Start screen
  el('form-user').addEventListener('submit', function (e) {
    e.preventDefault();
    fetchChessComGames(el('input-username').value, false);
  });
  onClick('btn-refresh', function () { fetchChessComGames(state.searchedUser, true); });
  onClick('btn-demo', function () { openGame(parseGame(DEMO_GAME_PGN), 'w'); });
  onClick('btn-open-pgn', function () {
    const open = el('pgn-panel').hidden;
    show('pgn-panel', open);
    el('btn-open-pgn').setAttribute('aria-expanded', String(open));
    if (open) el('input-pgn').focus();
  });
  onClick('btn-load-pgn', openPastedGame);
  el('input-pgn').addEventListener('input', function () { show('pgn-side', false); });

  // Review screen
  onClick('btn-prev', function () { stepMove(-1); });
  onClick('btn-next', function () { stepMove(1); });
  onClick('btn-back-to-game', leaveLineOrMoves);
  onClick('btn-play-line', togglePlayLine);
  onClick('best-line', function (e) {
    const btn = e.target.closest('button');
    if (btn) setLine(parseInt(btn.dataset.index, 10), false);
  });
  onClick('move-list', function (e) {
    const btn = e.target.closest('button');
    if (btn) goToPly(parseInt(btn.dataset.ply, 10));
  });

  // Practice screen
  onClick('btn-practice', startPractice);
  onClick('btn-again', startPractice);
  onClick('btn-hint', function () {
    state.practice.hint = true;
    if (state.practice.status === 'wrong') tryAgain();
    else renderBoard();
  });
  onClick('btn-try-again', tryAgain);
  onClick('btn-answer', function () { clearSelection(); setPracticeStatus('shown'); });
  onClick('btn-skip', nextMistake);
  onClick('btn-next-mistake', nextMistake);
  onClick('btn-exit-practice', exitPractice);
  onClick('promo-modal', function (e) {
    if (e.target !== el('promo-modal')) return;
    closePromotion();
    clearSelection();
    renderBoard();
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      setMenuOpen(false);
      closePromotion();
      return;
    }
    if (state.view !== 'board' || e.ctrlKey || e.metaKey || e.altKey) return;
    const isTyping = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox';
    if (isTyping || state.pendingPromotion) return;
    if (e.key === 'f' || e.key === 'F') {
      flipBoard();
      return;
    }
    if (state.mode === 'practice') return;
    const action = {
      ArrowLeft: function () { stepMove(-1); },
      ArrowRight: function () { stepMove(1); },
      ArrowUp: function () { goToPly(0); },
      ArrowDown: function () { goToPly(state.positions.length - 1); }
    }[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  });
}

document.addEventListener('DOMContentLoaded', function () {
  if (typeof window.Chess !== 'function') {
    el('btn-demo').disabled = true;
    el('btn-find').disabled = true;
    el('btn-open-pgn').disabled = true;
    showFetchError('Could not load the chess library. Check your internet connection and reload.');
    return;
  }

  setView('start');
  wireEvents();
  renderRecentUsers();

  // Load games right away, without waiting for Stockfish
  let urlUser = '';
  try {
    urlUser = new URLSearchParams(window.location.search).get('user') || '';
  } catch (_) {
    urlUser = '';
  }
  const targetUser = (urlUser || safeStorageGet(STORAGE_USER_KEY) || '').trim().toLowerCase();
  if (targetUser) {
    el('input-username').value = targetUser;
    fetchChessComGames(targetUser, false);
  }

  // Stockfish loads in the background, with a backup engine after 20 seconds
  engine = new ChessEngine(function () {
    if (state.view === 'board' && state.mode !== 'practice') renderPracticeButton();
  });
});
