// All-time leaderboard stored in this browser (localStorage). Bots are excluded.
const KEY = 'fpsg1.leaderboard';
const HIST = 'fpsg1.history';

export function loadBoard() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

export function recordMatch({ standings, winner, mapName, teamCount, scores }) {
  const board = loadBoard();
  for (const s of standings) {
    if (s.isBot) continue;
    const key = s.name.trim().slice(0, 24) || 'Player';
    const e = board[key] || { name: key, games: 0, wins: 0, kills: 0, deaths: 0, best: 0, heads: 0, dmg: 0 };
    e.games++; if (s.team === winner) e.wins++;
    e.kills += s.kills; e.deaths += s.deaths; e.best = Math.max(e.best, s.best);
    e.heads += s.heads || 0; e.dmg += s.dmg || 0;
    board[key] = e;
  }
  localStorage.setItem(KEY, JSON.stringify(board));
  let hist = [];
  try { hist = JSON.parse(localStorage.getItem(HIST)) || []; } catch { /* ignore */ }
  hist.unshift({ at: Date.now(), map: mapName, teams: teamCount, winner, scores });
  localStorage.setItem(HIST, JSON.stringify(hist.slice(0, 20)));
}

export function boardRows() {
  return Object.values(loadBoard())
    .map(e => ({ ...e, kd: e.deaths ? e.kills / e.deaths : e.kills }))
    .sort((a, b) => b.wins - a.wins || b.kills - a.kills);
}

export function clearBoard() { localStorage.removeItem(KEY); localStorage.removeItem(HIST); }
