// Big O Tracker: player statistics, rebuilt from saved hands.
(function (root) {
  'use strict';
  const Engine = root.Engine || (typeof require !== 'undefined' ? require('./engine.js') : null);

  function blank() {
    return {
      hands: 0, vpip: 0, pfr: 0,
      limp: 0, limpRaised: 0, limpFold: 0, limpCall: 0, limpReraise: 0,
      threeBetOpp: 0, threeBet: 0,
      facedRaise: 0, foldToRaise: 0,
      sawFlop: 0, sawRiver: 0, wtsd: 0, showdownWithCards: 0,
      flopCheckedToOpp: 0, flopCheckedToBet: 0,
      flopFirstOpp: 0, flopFirstBet: 0,
      // Facing a bet (one bet) and facing a raise, per street after the flop: [opportunities, fold, call, raise]
      vsBet: { 1: [0, 0, 0, 0], 2: [0, 0, 0, 0], 3: [0, 0, 0, 0] },
      vsRaise: { 1: [0, 0, 0, 0], 2: [0, 0, 0, 0], 3: [0, 0, 0, 0] },
      postBetsRaises: 0, postCalls: 0,
    };
  }

  function add(into, from) {
    for (const k of Object.keys(from)) {
      if (typeof from[k] === 'number') into[k] += from[k];
      else for (const s of [1, 2, 3]) for (let i = 0; i < 4; i++) into[k][s][i] += from[k][s][i];
    }
  }

  // Stats for one seat in one replayed hand.
  function seatStats(st, seat, hand) {
    const s = blank();
    s.hands = 1;
    const evs = st.events.filter((e) => e.seat === seat);
    const pre = evs.filter((e) => e.street === 0);
    const isBB = seat === st.bbSeat;

    if (pre.some((e) => e.act === 'C' || e.act === 'R' || e.act === 'B' || e.act === 'A')) s.vpip = 1;
    if (pre.some((e) => e.act === 'R')) s.pfr = 1;

    const first = pre.find((e) => !e.outOfTurn) || pre[0];
    if (first && first.act === 'C' && first.level === 1 && !isBB) {
      s.limp = 1;
      const next = pre[pre.indexOf(first) + 1];
      if (next) {
        s.limpRaised = 1;
        if (next.act === 'F') s.limpFold = 1;
        else if (next.act === 'R') s.limpReraise = 1;
        else s.limpCall = 1;
      }
    }
    const tbSpot = pre.find((e) => e.level === 2 && e.facing);
    if (tbSpot) { s.threeBetOpp = 1; if (tbSpot.act === 'R') s.threeBet = 1; }
    const raisedSpot = pre.find((e) => e.level >= 2 && e.facing);
    if (raisedSpot) { s.facedRaise = 1; if (raisedSpot.act === 'F') s.foldToRaise = 1; }

    const flopSeen = st.streetStart[1] && st.streetStart[1].includes(seat);
    if (flopSeen) {
      s.sawFlop = 1;
      if (st.streetStart[3] && st.streetStart[3].includes(seat)) s.sawRiver = 1;
      if (st.result === 'showdown' && !st.players[seat].folded) {
        s.wtsd = 1;
        if (hand.shown && hand.shown[seat] && hand.shown[seat].length) s.showdownWithCards = 1;
      }
    }

    for (const e of evs) {
      if (e.street === 0) continue;
      if (e.act === 'B' || e.act === 'R') s.postBetsRaises++;
      if (e.act === 'C') s.postCalls++;
      if (e.street === 1 && e.level === 0) {
        if (e.othersPending === 0) { s.flopCheckedToOpp++; if (e.act === 'B') s.flopCheckedToBet++; }
        else { s.flopFirstOpp++; if (e.act === 'B') s.flopFirstBet++; }
      }
      if (e.facing) {
        const arr = e.level === 1 ? s.vsBet[e.street] : s.vsRaise[e.street];
        arr[0]++;
        if (e.act === 'F') arr[1]++; else if (e.act === 'R') arr[3]++; else arr[2]++;
      }
    }
    return s;
  }

  // Returns { byPlayer: { playerId: { all: stats, byPos: { SB: stats, ... } } }, shown: { playerId: [ {cards, board, pos, date} ] } }
  function compute(hands) {
    const byPlayer = {};
    const shown = {};
    for (const h of hands) {
      let st;
      try { st = Engine.replay(h); } catch (e) { continue; }
      if (st.error) continue;
      for (const seat of st.order) {
        const pid = h.players[seat];
        if (!pid || pid === '__deleted') continue;
        const ss = seatStats(st, seat, h);
        const pos = st.pos[seat];
        const rec = byPlayer[pid] || (byPlayer[pid] = { all: blank(), byPos: {} });
        add(rec.all, ss);
        add(rec.byPos[pos] || (rec.byPos[pos] = blank()), ss);
        if (h.shown && h.shown[seat] && h.shown[seat].length) {
          (shown[pid] || (shown[pid] = [])).push({
            cards: h.shown[seat], board: h.board || [], pos, date: h.date, handId: h.id,
          });
        }
      }
    }
    return { byPlayer, shown };
  }

  // Combine several players (e.g. all opponents) into one record.
  function combine(records) {
    const out = { all: blank(), byPos: {} };
    for (const r of records) {
      add(out.all, r.all);
      for (const p of Object.keys(r.byPos)) add(out.byPos[p] || (out.byPos[p] = blank()), r.byPos[p]);
    }
    return out;
  }

  function pct(num, den) { return den > 0 ? (100 * num) / den : null; }

  // Rows to show on screen / in the CSV: [label, numerator, denominator]
  function rows(s) {
    const vb = (st, i) => [s.vsBet[st][i], s.vsBet[st][0]];
    return [
      ['Hands seen', s.hands, null, 'Hands this player was dealt in while you tracked'],
      ['VPIP', s.vpip, s.hands, 'Put money in preflop by choice (call, limp or raise)'],
      ['Preflop raise', s.pfr, s.hands, 'Raised preflop'],
      ['Limp', s.limp, s.hands, 'First move preflop was a limp (just calling the big blind)'],
      ['Limp, then fold to raise', s.limpFold, s.limpRaised, 'After limping and facing a raise'],
      ['Limp, then call raise', s.limpCall, s.limpRaised, 'After limping and facing a raise'],
      ['Limp, then re-raise', s.limpReraise, s.limpRaised, 'After limping and facing a raise'],
      ['3-bet', s.threeBet, s.threeBetOpp, 'Re-raised when facing exactly one raise preflop'],
      ['Fold to preflop raise', s.foldToRaise, s.facedRaise, 'Folded the first time facing a raise preflop'],
      ['Saw flop', s.sawFlop, s.hands, ''],
      ['Flop bet when checked to', s.flopCheckedToBet, s.flopCheckedToOpp, 'Everyone checked to them on the flop'],
      ['Flop bet, first in', s.flopFirstBet, s.flopFirstOpp, 'No bet yet on the flop, players still to act behind'],
      ['Fold to flop bet', ...vb(1, 1), 'Facing one bet on the flop'],
      ['Raise flop bet', ...vb(1, 3), 'Facing one bet on the flop'],
      ['Fold to turn bet', ...vb(2, 1), 'Facing one bet on the turn'],
      ['Fold to river bet', ...vb(3, 1), 'Facing one bet on the river'],
      ['Saw the river', s.sawRiver, s.hands, 'Of all hands dealt'],
      ['Went to showdown', s.wtsd, s.sawFlop, 'Of the hands where they saw the flop'],
      ['Showed cards at showdown', s.showdownWithCards, s.wtsd, 'Showdowns where you entered their cards'],
    ];
  }

  // Opponent averages in the same terms as config/profiles/typical_live.toml.
  function profileSummary(rec) {
    const s = rec.all;
    const f = (a, b) => (b > 0 ? +(a / b).toFixed(4) : null);
    const street = (obj, i) => ({
      flop: f(obj[1][i], obj[1][0]), turn: f(obj[2][i], obj[2][0]), river: f(obj[3][i], obj[3][0]),
    });
    return {
      hands: s.hands,
      preflop: {
        vpip: f(s.vpip, s.hands), raise: f(s.pfr, s.hands), limp: f(s.limp, s.hands),
        limp_then_fold_to_raise: f(s.limpFold, s.limpRaised), limp_then_call_raise: f(s.limpCall, s.limpRaised),
        three_bet: f(s.threeBet, s.threeBetOpp), fold_to_raise: f(s.foldToRaise, s.facedRaise),
      },
      postflop: {
        saw_flop: f(s.sawFlop, s.hands),
        flop_bet_when_checked_to: f(s.flopCheckedToBet, s.flopCheckedToOpp),
        flop_bet_first_in: f(s.flopFirstBet, s.flopFirstOpp),
        facing_bet_fold: street(s.vsBet, 1), facing_bet_call: street(s.vsBet, 2), facing_bet_raise: street(s.vsBet, 3),
        facing_raise_fold: street(s.vsRaise, 1), facing_raise_call: street(s.vsRaise, 2), facing_raise_reraise: street(s.vsRaise, 3),
        went_to_showdown: f(s.wtsd, s.sawFlop),
      },
      samples: {
        limp_raised: s.limpRaised, three_bet_spots: s.threeBetOpp, saw_flop: s.sawFlop,
        flop_checked_to: s.flopCheckedToOpp, flop_first_in: s.flopFirstOpp,
        facing_bet: { flop: s.vsBet[1][0], turn: s.vsBet[2][0], river: s.vsBet[3][0] },
      },
    };
  }

  const api = { blank, compute, combine, rows, pct, profileSummary, seatStats };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Stats = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
