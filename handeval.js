// Big O Tracker: who wins the hand. Big O = 5-card Omaha hi/lo, 8 or better.
// Each player must use exactly 2 of their 5 hole cards and exactly 3 of the 5 board cards,
// for the high and the low separately.
(function (root) {
  'use strict';
  const RV = { '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, T: 10, J: 11, Q: 12, K: 13, A: 14 };
  const CAT = ['High card', 'One pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
  const NAME = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2', 1: 'A' };

  function combos(arr, k) {
    const out = [];
    (function go(start, pick) {
      if (pick.length === k) { out.push(pick.slice()); return; }
      for (let i = start; i < arr.length; i++) { pick.push(arr[i]); go(i + 1, pick); pick.pop(); }
    })(0, []);
    return out;
  }

  // Score of a 5-card high hand: bigger is better. Returns { score, cat, ranks }.
  function scoreHigh(cards) {
    const r = cards.map((c) => RV[c[0]]).sort((a, b) => b - a);
    const flush = cards.every((c) => c[1] === cards[0][1]);
    const uniq = [...new Set(r)];
    let straightTop = 0;
    if (uniq.length === 5) {
      if (r[0] - r[4] === 4) straightTop = r[0];
      else if (r[0] === 14 && r[1] === 5 && r[4] === 2) straightTop = 5; // wheel A-2-3-4-5
    }
    const counts = {};
    r.forEach((x) => { counts[x] = (counts[x] || 0) + 1; });
    // Order ranks by count, then by rank.
    const groups = Object.keys(counts).map(Number).sort((a, b) => counts[b] - counts[a] || b - a);
    const shape = groups.map((g) => counts[g]).join('');
    let cat, ranks;
    if (straightTop && flush) { cat = 8; ranks = [straightTop]; }
    else if (shape === '41') { cat = 7; ranks = groups; }
    else if (shape === '32') { cat = 6; ranks = groups; }
    else if (flush) { cat = 5; ranks = r; }
    else if (straightTop) { cat = 4; ranks = [straightTop]; }
    else if (shape === '311') { cat = 3; ranks = groups; }
    else if (shape === '221') { cat = 2; ranks = groups; }
    else if (shape === '2111') { cat = 1; ranks = groups; }
    else { cat = 0; ranks = r; }
    let score = cat;
    for (let i = 0; i < 5; i++) score = score * 15 + (ranks[i] || 0);
    return { score, cat, ranks };
  }

  // Score of a 5-card low (8 or better), or null. Smaller `key` is better.
  function scoreLow(cards) {
    const r = cards.map((c) => (c[0] === 'A' ? 1 : RV[c[0]]));
    if (r.some((x) => x > 8)) return null;
    if (new Set(r).size !== 5) return null;
    r.sort((a, b) => b - a);
    let key = 0;
    r.forEach((x) => { key = key * 16 + x; });
    return { key, ranks: r };
  }

  function bestHands(hole, board) {
    let hi = null, lo = null;
    const hc = combos(hole, 2), bc = combos(board, 3);
    for (const h of hc) for (const b of bc) {
      const five = h.concat(b);
      const s = scoreHigh(five);
      if (!hi || s.score > hi.score) hi = Object.assign(s, { cards: five });
      const l = scoreLow(five);
      if (l && (!lo || l.key < lo.key)) lo = Object.assign(l, { cards: five });
    }
    return { hi, lo };
  }

  function describeHigh(h) {
    const n = (x) => NAME[x];
    const r = h.ranks;
    switch (h.cat) {
      case 8: return r[0] === 14 ? 'Royal flush' : `Straight flush, ${n(r[0])} high`;
      case 7: return `Four ${n(r[0])}s`;
      case 6: return `Full house, ${n(r[0])}s full of ${n(r[1])}s`;
      case 5: return `Flush, ${n(r[0])} high`;
      case 4: return `Straight, ${n(r[0])} high`;
      case 3: return `Three ${n(r[0])}s`;
      case 2: return `Two pair, ${n(r[0])}s and ${n(r[1])}s`;
      case 1: return `Pair of ${n(r[0])}s`;
      default: return `${n(r[0])} high`;
    }
  }
  function describeLow(l) { return l.ranks.map((x) => NAME[x]).join('-'); }

  // Split `amount` dollars among `winners` (already in order starting left of the button).
  // Whole dollars; leftover dollars go one at a time from the first winner.
  function split(amount, winners) {
    const out = {};
    const each = Math.floor(amount / winners.length);
    let left = amount - each * winners.length;
    winners.forEach((s) => { out[s] = each + (left > 0 ? 1 : 0); if (left > 0) left--; });
    return out;
  }

  // Full result of a hand.
  // st = Engine.replay(hand); hand.board, hand.shown {seat: cards}, hand.mucked {seat: true}
  // Returns { status: 'complete' | 'needs', missing: [...], pot, rake, players: { seat: {...} }, hiWinners, loWinners, noLow }
  function settle(hand, st) {
    const rakeFlop = hand.rakeFlop != null ? hand.rakeFlop : 6;
    const rakeRaised = hand.rakeRaised != null ? hand.rakeRaised : 1;
    const flopDealt = !!st.streetStart[1] || st.result === 'showdown';
    const raisedPre = st.events.some((e) => e.street === 0 && e.act === 'R');
    let rake = 0;
    if (flopDealt) rake = rakeFlop;
    else if (raisedPre) rake = rakeRaised;
    rake = Math.min(rake, st.pot);
    const pot = st.pot - rake;

    const players = {};
    st.order.forEach((s) => { players[s] = { seat: s, invested: st.players[s].invested, won: 0, hiWon: 0, loWon: 0, folded: st.players[s].folded }; });
    const res = { status: 'complete', missing: [], pot: st.pot, rake, potAfterRake: pot, players, hiWinners: [], loWinners: [], noLow: false };

    const live = st.order.filter((s) => !st.players[s].folded);
    const mucked = hand.mucked || {};
    const contenders = live.filter((s) => !mucked[s]);

    if (live.length === 1 || contenders.length === 1) {
      const w = contenders.length ? contenders[0] : live[0];
      players[w].won = pot; players[w].hiWon = pot;
      res.hiWinners = [w]; res.scoop = w;
      res.uncontested = live.length === 1;
    } else {
      const board = hand.board || [];
      if (board.length < 5) res.missing.push('board');
      contenders.forEach((s) => { if (!hand.shown || !hand.shown[s] || hand.shown[s].length < 5) res.missing.push(s); });
      if (res.missing.length) { res.status = 'needs'; finish(res); return res; }
      contenders.forEach((s) => {
        const b = bestHands(hand.shown[s], board);
        players[s].hi = b.hi; players[s].lo = b.lo;
        players[s].hiText = describeHigh(b.hi);
        players[s].loText = b.lo ? describeLow(b.lo) : null;
      });
      // st.order starts with the first seat left of the button: odd dollars go in that order.
      const bestHi = Math.max(...contenders.map((s) => players[s].hi.score));
      res.hiWinners = contenders.filter((s) => players[s].hi.score === bestHi);
      const lows = contenders.filter((s) => players[s].lo);
      if (lows.length) {
        const bestLo = Math.min(...lows.map((s) => players[s].lo.key));
        res.loWinners = lows.filter((s) => players[s].lo.key === bestLo);
        const loHalf = Math.floor(pot / 2);
        const hiHalf = pot - loHalf; // odd dollar goes to the high half
        const h = split(hiHalf, res.hiWinners), l = split(loHalf, res.loWinners);
        Object.keys(h).forEach((s) => { players[s].hiWon += h[s]; });
        Object.keys(l).forEach((s) => { players[s].loWon += l[s]; });
      } else {
        res.noLow = true;
        const h = split(pot, res.hiWinners);
        Object.keys(h).forEach((s) => { players[s].hiWon += h[s]; });
      }
      contenders.forEach((s) => { players[s].won = players[s].hiWon + players[s].loWon; });
      if (res.hiWinners.length === 1 && (res.noLow || (res.loWinners.length === 1 && res.loWinners[0] === res.hiWinners[0]))) res.scoop = res.hiWinners[0];
    }
    finish(res);
    return res;
  }
  function finish(res) {
    Object.values(res.players).forEach((p) => { p.net = p.won - p.invested; });
  }

  const api = { bestHands, scoreHigh, scoreLow, describeHigh, describeLow, settle, split };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.HandEval = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
