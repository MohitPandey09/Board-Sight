// Start screen: Chess.com games, pasted PGNs and opening a game
'use strict';

const DEMO_GAME_PGN = [
  '[Event "BoardSight Instructive Demo"]',
  '[Site "BoardSight Trainer"]',
  '[Date "2026.12.20"]',
  '[White "Alex_Visual"]',
  '[Black "Coach_Bot"]',
  '[WhiteElo "1180"]',
  '[BlackElo "1210"]',
  '[Result "0-1"]',
  '',
  '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Na5 6. Bb5+ c6 7. dxc6 bxc6 8. Qf3 cxb5 9. Qxa8 Qc7 10. Qf3 Bb7 11. Qg3 h6 12. Nf3 Nh5 13. Qxe5+ Qxe5+ 14. Nxe5 Bxg2 15. Rg1 Nf4 16. d4 f6 17. Bxf4 fxe5 18. Bxe5 Bf3 19. Nd2 Bh5 20. Bxg7 Rg8 21. Ne4 Rxg7 22. Nf6+ Kf7 23. Rxg7+ Bxg7 24. Nxh5 Bxd4 0-1'
].join('\n');

function getRecentUsers() {
  const raw = safeStorageGet(STORAGE_RECENT_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch (_) {
    return [];
  }
}

function saveRecentUser(username) {
  safeStorageSet(STORAGE_USER_KEY, username);
  const list = getRecentUsers().filter(function (u) {
    return u.toLowerCase() !== username.toLowerCase();
  });
  list.unshift(username);
  safeStorageSet(STORAGE_RECENT_KEY, JSON.stringify(list.slice(0, 5)));
  renderRecentUsers();
}

function renderRecentUsers() {
  const others = getRecentUsers().filter(function (u) {
    return u.toLowerCase() !== state.searchedUser;
  });
  const wrap = el('recent-users');
  wrap.innerHTML = '';
  wrap.hidden = others.length === 0;
  others.forEach(function (u) {
    const btn = document.createElement('button');
    btn.className = 'btn-link';
    btn.textContent = u;
    btn.addEventListener('click', function () {
      el('input-username').value = u;
      fetchChessComGames(u, false);
    });
    wrap.appendChild(btn);
  });
}

function syncUrlWithUser(username) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('user', username);
    window.history.replaceState({}, '', url.toString());
  } catch (_) {
    // Ignore in restricted frames
  }
}

function copyGamesLink() {
  const url = new URL(window.location.href);
  url.searchParams.set('user', state.searchedUser);
  url.hash = '';

  const ta = document.createElement('textarea');
  ta.value = url.toString();
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch (_) {
    copied = false;
  }
  document.body.removeChild(ta);
  showToast(copied ? 'Link copied. Opening it loads your games.' : 'Could not copy. Bookmark this page instead.');
}

async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const err = new Error('Chess.com did not respond properly (' + res.status + '). Please try again.');
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function fetchChessComGames(rawName, isRefresh) {
  const rawUser = (rawName || '').trim();
  show('fetch-error', false);
  if (!rawUser) {
    showFetchError('Please enter a Chess.com username.');
    return;
  }

  const run = ++state.fetchRun;
  const username = rawUser.toLowerCase();
  const btn = el('btn-find');
  btn.disabled = true;
  btn.textContent = 'Finding…';
  el('btn-refresh').disabled = true;
  if (isRefresh) el('games-status').textContent = 'Checking…';

  const opts = isRefresh ? { cache: 'reload' } : {};
  try {
    let archives;
    try {
      const data = await fetchJson(
        'https://api.chess.com/pub/player/' + encodeURIComponent(username) + '/games/archives', opts);
      archives = data.archives || [];
    } catch (err) {
      if (err.status === 404) throw new Error('Player "' + rawUser + '" was not found on Chess.com.');
      throw err;
    }
    if (archives.length === 0) throw new Error('No finished games found for "' + rawUser + '".');

    const withPgn = function (data) {
      return (data.games || []).filter(function (g) { return g && g.pgn; });
    };
    let games = withPgn(await fetchJson(archives[archives.length - 1], opts));
    if (games.length < 12 && archives.length >= 2) {
      try {
        games = games.concat(withPgn(await fetchJson(archives[archives.length - 2], opts)));
      } catch (_) {
        // The latest month is enough on its own
      }
    }
    if (run !== state.fetchRun) return;

    games.sort(function (a, b) { return (b.end_time || 0) - (a.end_time || 0); });
    games = games.slice(0, 30);

    const ids = new Set(games.map(gameId));
    state.newGameIds = new Set();
    if (isRefresh && state.searchedUser === username) {
      ids.forEach(function (id) {
        if (!state.knownGameIds.has(id)) state.newGameIds.add(id);
      });
    }
    state.knownGameIds = ids;
    state.searchedUser = username;
    saveRecentUser(username);
    syncUrlWithUser(username);
    renderGamesList(games, username);

    const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    el('games-status').textContent = state.newGameIds.size
      ? plural(state.newGameIds.size, 'new game')
      : (isRefresh ? 'Up to date, ' + time : '');
  } catch (err) {
    if (run !== state.fetchRun) return;
    el('games-status').textContent = '';
    showFetchError(err instanceof TypeError
      ? 'Could not reach Chess.com. Check your internet connection.'
      : err.message);
  } finally {
    if (run === state.fetchRun) {
      btn.disabled = false;
      btn.textContent = 'Find games';
      el('btn-refresh').disabled = false;
    }
  }
}

function showFetchError(msg) {
  el('fetch-error').textContent = msg;
  show('fetch-error', true);
}

function gameId(g) {
  return g.url || g.uuid || String(g.end_time);
}

function renderGamesList(games, username) {
  state.games = games;
  const list = el('games-list');
  const losses = ['checkmated', 'timeout', 'resigned', 'lose', 'abandoned'];
  list.innerHTML = '';
  show('games', true);

  if (games.length === 0) {
    const p = document.createElement('p');
    p.className = 'dim';
    p.textContent = 'No recent games found.';
    list.appendChild(p);
  }

  games.forEach(function (g) {
    const white = g.white || {};
    const black = g.black || {};
    const isWhite = (white.username || '').toLowerCase() === username;
    const me = isWhite ? white : black;
    const them = isWhite ? black : white;
    const won = me.result === 'win';
    const lost = losses.indexOf(me.result) !== -1;
    // When the game ended, in the viewer's own time zone
    const ended = g.end_time
      ? new Date(g.end_time * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : '';

    // Names come from Chess.com, so they are added as text and never as HTML
    const row = document.createElement('button');
    row.className = 'game';
    const add = function (parent, tag, cls, text) {
      const node = document.createElement(tag);
      node.className = cls;
      node.textContent = text;
      parent.appendChild(node);
      return node;
    };
    add(row, 'b', won ? 'won' : (lost ? 'lost' : ''), won ? 'Won' : (lost ? 'Lost' : 'Draw'));
    const name = add(row, 'span', 'name', 'vs ' + (them.username || 'Unknown'));
    if (them.rating) add(name, 'span', 'dim', ' ' + them.rating);
    if (state.newGameIds.has(gameId(g))) add(name, 'span', 'new', 'New');
    const accuracy = getSavedAccuracy(g.pgn, isWhite ? 'w' : 'b');
    if (accuracy) add(name, 'span', 'score dim', accuracy + ' accuracy');
    const when = add(row, 'span', 'when dim', '');
    if (ended) add(when, 'span', '', ended);
    if (g.time_class) add(when, 'span', '', g.time_class);

    row.addEventListener('click', function () {
      const game = parseGame(g.pgn);
      if (game) openGame(game, isWhite ? 'w' : 'b');
    });
    list.appendChild(row);
  });
}

function parseGame(pgnText) {
  const chess = new window.Chess();
  const cleaned = pgnText.replace(/\{[^}]*\}/g, '').trim();
  const ok = chess.load_pgn(cleaned, { sloppy: true });
  const history = ok ? chess.history({ verbose: true }) : [];
  if (history.length === 0) {
    showToast('This game could not be read. Please check the PGN.');
    return null;
  }

  const hdrs = chess.header();
  if (hdrs.FEN) {
    showToast('Games that start from a custom position are not supported.');
    return null;
  }

  const known = function (value, fallback) {
    return value && value !== '?' ? value : fallback;
  };
  const replay = new window.Chess();
  const positions = [{ fen: replay.fen(), move: null, san: null }];
  history.forEach(function (m) {
    replay.move(m);
    positions.push({ fen: replay.fen(), move: m, san: m.san });
  });
  return {
    headers: {
      White: known(hdrs.White, 'White'),
      Black: known(hdrs.Black, 'Black'),
      WhiteElo: known(hdrs.WhiteElo, ''),
      BlackElo: known(hdrs.BlackElo, '')
    },
    positions: positions
  };
}

// Name of the longest known opening that the game follows
function findOpening(positions) {
  const book = window.BOARDSIGHT_OPENINGS || {};
  let line = '';
  let name = '';
  for (let i = 1; i < positions.length && i <= 10; i++) {
    line += (line ? ' ' : '') + positions[i].san;
    if (book[line]) name = book[line];
  }
  return name;
}

function openGame(game, myColor) {
  state.headers = game.headers;
  state.positions = game.positions;
  state.myColor = myColor;
  state.flipped = myColor === 'b';
  state.currentPly = 0;
  state.mode = 'review';
  shownBoard = null; // Nothing slides over from the last game
  clearBoardInput();
  setView('board');
  buildMoveList();
  el('opening-name').textContent = findOpening(game.positions);
  el('move-list').scrollTop = 0;
  el('move-list').scrollLeft = 0;
  el('summary').open = false;
  runGameAnalysis();
}

function openPastedGame() {
  const text = el('input-pgn').value.trim();
  show('pgn-side', false);
  if (!text) {
    showToast('Paste a PGN first.');
    return;
  }
  const game = parseGame(text);
  if (!game) return;

  // Recognise the user's own name when possible, otherwise ask
  const mine = getRecentUsers().map(function (u) { return u.toLowerCase(); });
  const isWhite = mine.indexOf(game.headers.White.toLowerCase()) !== -1;
  const isBlack = mine.indexOf(game.headers.Black.toLowerCase()) !== -1;
  if (isWhite !== isBlack) {
    openGame(game, isWhite ? 'w' : 'b');
    return;
  }
  const label = function (name, side) { return name === side ? side : name + ' (' + side + ')'; };
  el('btn-side-white').textContent = label(game.headers.White, 'White');
  el('btn-side-black').textContent = label(game.headers.Black, 'Black');
  el('btn-side-white').onclick = function () { openGame(game, 'w'); };
  el('btn-side-black').onclick = function () { openGame(game, 'b'); };
  show('pgn-side', true);
  el('btn-side-white').focus();
}
