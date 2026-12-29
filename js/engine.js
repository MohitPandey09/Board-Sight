// Stockfish, with a simple backup engine if it cannot load
'use strict';

const STOCKFISH_FILE = 'stockfish-19-lite-single';
const STOCKFISH_CDN = 'https://unpkg.com/stockfish@19.0.2/bin/';
const STOCKFISH_WAIT = 20000; // Slow connections need time for the 1.2 MB download

class ChessEngine {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange;
    this.worker = null;
    this.isFallback = false;
    this.ready = false;
    this.currentResolve = null;
    this.latestInfo = { cp: 0, mate: null, pv: '', depth: 0 };
    this.bootTimer = null;
    this.staleReplies = 0; // Replies still due from searches that were stopped
    this.whenReady = new Promise((resolve) => { this.markReady = resolve; });
    this.init();
  }

  async init() {
    this.bootTimer = setTimeout(() => {
      if (!this.ready) this.activateFallback();
    }, STOCKFISH_WAIT);

    try {
      const worker = await this.createWorker();
      if (this.isFallback) {
        worker.terminate();
        return;
      }
      this.worker = worker;

      this.worker.onmessage = (e) => {
        const line = typeof e.data === 'string' ? e.data : '';
        if (line === 'uciok') {
          this.worker.postMessage('isready');
        } else if (line === 'readyok') {
          if (this.bootTimer) clearTimeout(this.bootTimer);
          this.ready = true;
          this.markReady();
          this.onStatusChange('ready');
        } else if (line.indexOf('info ') === 0 && line.indexOf(' score ') !== -1) {
          if (this.staleReplies > 0) return;
          this.parseInfo(line);
        } else if (line.indexOf('bestmove ') === 0) {
          if (this.staleReplies > 0) {
            this.staleReplies--;
            return;
          }
          const parts = line.split(' ');
          const bestmove = parts[1];
          if (this.currentResolve) {
            const res = this.currentResolve;
            this.currentResolve = null;
            res({
              bestmove: bestmove === '(none)' ? null : bestmove,
              cp: this.latestInfo.cp,
              mate: this.latestInfo.mate,
              pv: this.latestInfo.pv
            });
          }
        }
      };

      this.worker.onerror = () => {
        if (this.bootTimer) clearTimeout(this.bootTimer);
        this.activateFallback();
      };

      this.worker.postMessage('uci');
    } catch (_) {
      if (this.bootTimer) clearTimeout(this.bootTimer);
      this.activateFallback();
    }
  }

  // Browsers block local workers when the page is opened straight from a folder,
  // so only then is the same engine downloaded instead.
  async createWorker() {
    if (window.location.protocol !== 'file:') return new Worker('stockfish/' + STOCKFISH_FILE + '.js');
    const resp = await fetch(STOCKFISH_CDN + STOCKFISH_FILE + '.js');
    if (!resp.ok) throw new Error('Stockfish could not be downloaded');
    const blob = new Blob([await resp.text()], { type: 'application/javascript' });
    return new Worker(URL.createObjectURL(blob) + '#' + encodeURIComponent(STOCKFISH_CDN + STOCKFISH_FILE + '.wasm'));
  }

  activateFallback() {
    if (this.isFallback) return;
    if (this.worker) {
      try { this.worker.terminate(); } catch (_) {}
      this.worker = null;
    }
    this.isFallback = true;
    this.ready = true;
    this.staleReplies = 0;
    this.markReady();
    this.onStatusChange('fallback');
    this.settle(null);
  }

  parseInfo(line) {
    if (/ (lowerbound|upperbound) /.test(line)) return; // Not a final score
    const depthMatch = line.match(/\bdepth (\d+)/);
    const depth = depthMatch ? parseInt(depthMatch[1], 10) : 0;
    const cpMatch = line.match(/\bscore cp (-?\d+)/);
    const mateMatch = line.match(/\bscore mate (-?\d+)/);
    const pvMatch = line.match(/\bpv (.+)$/);

    if (cpMatch || mateMatch) {
      this.latestInfo = {
        depth: depth,
        cp: cpMatch ? parseInt(cpMatch[1], 10) : 0,
        mate: mateMatch ? parseInt(mateMatch[1], 10) : null,
        pv: pvMatch ? pvMatch[1].trim() : ''
      };
    }
  }

  // Forget earlier searches so a game gets consistent ratings each time
  newGame() {
    if (this.worker) this.worker.postMessage('ucinewgame');
  }

  settle(raw) {
    const res = this.currentResolve;
    this.currentResolve = null;
    if (res) res(raw);
  }

  stop() {
    if (!this.currentResolve) return;
    if (this.worker) {
      this.staleReplies++;
      this.worker.postMessage('stop');
    }
    this.settle(null);
  }

  async evaluate(fen, depth) {
    const turn = fen.split(' ')[1] || 'w';
    // Stockfish never replies when the game is already over, so those are scored here
    const gameOver = new window.Chess(fen).moves().length === 0;
    if (gameOver || this.isFallback || !this.worker) {
      return this.fallbackEvaluate(fen, turn);
    }

    this.stop();
    return new Promise((resolve) => {
      this.latestInfo = { cp: 0, mate: null, pv: '', depth: 0 };
      this.currentResolve = (raw) => {
        if (!raw) return resolve(null);
        const sign = turn === 'w' ? 1 : -1;
        const whiteMate = raw.mate !== null ? raw.mate * sign : null;
        let whiteCp = raw.cp * sign;
        if (whiteMate !== null) {
          whiteCp = whiteMate > 0
            ? 10000 - Math.abs(whiteMate) * 10
            : -10000 + Math.abs(whiteMate) * 10;
        }
        resolve({
          bestmove: raw.bestmove,
          whiteCp: whiteCp,
          whiteMate: whiteMate,
          pv: raw.pv
        });
      };
      this.worker.postMessage('position fen ' + fen);
      this.worker.postMessage('go depth ' + depth);
    });
  }

  fallbackEvaluate(fen, turn) {
    return new Promise((resolve) => {
      setTimeout(() => {
        const game = new window.Chess(fen);
        const moves = game.moves({ verbose: true });
        if (moves.length === 0) {
          let whiteCp = 0;
          let whiteMate = null;
          if (game.in_checkmate()) {
            whiteMate = turn === 'w' ? -1 : 1;
            whiteCp = turn === 'w' ? -9990 : 9990;
          }
          return resolve({ bestmove: null, whiteCp: whiteCp, whiteMate: whiteMate, pv: '' });
        }

        const vals = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

        function evalBoard(g) {
          if (g.in_checkmate()) return g.turn() === 'w' ? -9990 : 9990;
          if (g.in_draw()) return 0;
          let score = 0;
          const b = g.board();
          for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
              const sq = b[r][c];
              if (!sq) continue;
              const centerBonus = (r >= 2 && r <= 5 && c >= 2 && c <= 5) ? 12 : 0;
              const v = vals[sq.type] + centerBonus;
              score += sq.color === 'w' ? v : -v;
            }
          }
          return score;
        }

        function alphabeta(g, d, alpha, beta, maximizing) {
          if (d === 0 || g.game_over()) return evalBoard(g);
          const ms = g.moves();
          if (maximizing) {
            let val = -Infinity;
            for (let i = 0; i < ms.length; i++) {
              g.move(ms[i]);
              val = Math.max(val, alphabeta(g, d - 1, alpha, beta, false));
              g.undo();
              alpha = Math.max(alpha, val);
              if (beta <= alpha) break;
            }
            return val;
          } else {
            let val = Infinity;
            for (let i = 0; i < ms.length; i++) {
              g.move(ms[i]);
              val = Math.min(val, alphabeta(g, d - 1, alpha, beta, true));
              g.undo();
              beta = Math.min(beta, val);
              if (beta <= alpha) break;
            }
            return val;
          }
        }

        let bestMove = moves[0];
        let bestScore = turn === 'w' ? -Infinity : Infinity;
        for (let i = 0; i < moves.length; i++) {
          const m = moves[i];
          game.move(m);
          const sc = turn === 'w'
            ? alphabeta(game, 2, bestScore, Infinity, false)
            : alphabeta(game, 2, -Infinity, bestScore, true);
          game.undo();
          if ((turn === 'w' && sc > bestScore) || (turn === 'b' && sc < bestScore)) {
            bestScore = sc;
            bestMove = m;
          }
        }
        const uci = bestMove.from + bestMove.to + (bestMove.promotion || '');
        resolve({ bestmove: uci, whiteCp: bestScore, whiteMate: null, pv: uci });
      }, 15);
    });
  }
}
