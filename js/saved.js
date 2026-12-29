// Finished reviews, kept in this browser so that a game opens at once the next time
'use strict';

const SAVED_PREFIX = 'boardsight_review:';
const SAVED_VERSION = 'stockfish-19-1'; // Change it when the engine or the accuracy formula changes
const MAX_SAVED = 100;                  // Games. Each one takes a few KB.
const SAVED_LINE_MOVES = 10;            // Nothing in the app reads further than this

// The moves themselves are the name, so the same game is found again from any source
function savedKey(sans) {
  return SAVED_PREFIX + sans.join(' ').replace(/[+#]/g, '');
}

function savedKeyOfPgn(pgn) {
  const moves = pgn.replace(/^\s*\[.*\]\s*$/gm, '').replace(/\{[^}]*\}/g, ' ').replace(/\d+\.+/g, ' ')
    .replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, '');
  return savedKey(moves.split(/\s+/).filter(Boolean));
}

function savedKeyOfPositions(positions) {
  return savedKey(positions.slice(1).map(function (p) { return p.san; }));
}

function readSaved(key) {
  try {
    const saved = JSON.parse(safeStorageGet(key));
    return saved && saved.version === SAVED_VERSION && Array.isArray(saved.evals) ? saved : null;
  } catch (_) {
    return null;
  }
}

// The saved engine results, if they are at least as deep as asked for
function loadReview(positions, depth) {
  const saved = readSaved(savedKeyOfPositions(positions));
  if (!saved || saved.depth < depth || saved.evals.length !== positions.length) return null;
  return saved.evals.map(function (e) {
    return { whiteCp: e[0], whiteMate: e[1], bestmove: e[2], pv: e[3] };
  });
}

function saveReview(positions, evals, depth) {
  const key = savedKeyOfPositions(positions);
  safeStorageSet(key, JSON.stringify({
    version: SAVED_VERSION,
    time: Date.now(),
    depth: depth,
    accuracy: { w: getAccuracy('w'), b: getAccuracy('b') },
    evals: evals.map(function (ev) {
      return [ev.whiteCp, ev.whiteMate, ev.bestmove, (ev.pv || '').split(' ').slice(0, SAVED_LINE_MOVES).join(' ')];
    })
  }));
  removeOldReviews();
}

function removeOldReviews() {
  try {
    const store = window.localStorage;
    const keys = Object.keys(store).filter(function (k) { return k.indexOf(SAVED_PREFIX) === 0; });
    if (keys.length <= MAX_SAVED) return;
    keys.map(function (k) {
      const saved = readSaved(k);
      return { key: k, time: saved ? saved.time : 0 };
    }).sort(function (a, b) { return b.time - a.time; }).slice(MAX_SAVED).forEach(function (s) {
      store.removeItem(s.key);
    });
  } catch (_) {
    // Ignore storage restrictions
  }
}

// Accuracy of a reviewed Chess.com game, or '' when it has not been reviewed
function getSavedAccuracy(pgn, color) {
  const saved = readSaved(savedKeyOfPgn(pgn));
  return saved && saved.accuracy && /%$/.test(saved.accuracy[color]) ? saved.accuracy[color] : '';
}
