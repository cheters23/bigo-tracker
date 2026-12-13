// Big O Tracker: fixed-limit betting engine.
// A hand is stored as its setup plus a list of actions. The current state is always
// rebuilt by replaying the actions, so Undo is just "remove the last action".
(function (root) {
  'use strict';

  const STREETS = ['preflop', 'flop', 'turn', 'river'];

  // Position names for a table of n dealt-in players, in order starting with the seat
  // after the button (SB) and ending with the button.
  function positionNames(n) {
    if (n <= 1) return ['BTN'];
    if (n === 2) return ['BTN', 'BB']; // heads-up: button is the small blind
    // Seats between the big blind and the button, early to late (same names as the simulator).
    const byCount = {
      0: [], 1: ['CO'], 2: ['UTG', 'CO'], 3: ['UTG', 'HJ', 'CO'],
      4: ['UTG', 'MP', 'HJ', 'CO'], 5: ['UTG', 'UTG1', 'MP', 'HJ', 'CO'],
      6: ['UTG', 'UTG1', 'UTG2', 'MP', 'HJ', 'CO'],
      7: ['UTG', 'UTG1', 'UTG2', 'MP', 'MP2', 'HJ', 'CO'],
    };
    return ['SB', 'BB'].concat(byCount[Math.min(n - 3, 7)] || [], ['BTN']);
  }

  // Seats dealt in, ordered clockwise starting from the first seat after the button.
  function orderFromButton(dealt, button, numSeats) {
    const out = [];
    for (let i = 1; i <= numSeats; i++) {
      const s = ((button - 1 + i) % numSeats) + 1;
      if (dealt.includes(s)) out.push(s);
    }
    return out;
  }

  // hand = { numSeats, button, dealt:[seats], sb, bb, small, big, cap, actions:[{seat, act}] }
  // act: 'F' fold, 'X' check, 'C' call, 'B' bet, 'R' raise, 'A' all-in (calls what it can, then stops acting)
  function replay(hand) {
    const order = orderFromButton(hand.dealt, hand.button, hand.numSeats);
    const n = order.length;
    const names = positionNames(n);
    const pos = {};
    // order[0] is the first seat after the button. Heads-up, the button posts the small blind.
    let sbSeat, bbSeat;
    if (n === 2) {
      // order = [other, button]
      sbSeat = order[1]; bbSeat = order[0];
      pos[sbSeat] = 'BTN'; pos[bbSeat] = 'BB';
    } else {
      order.forEach((s, i) => { pos[s] = names[i]; });
      sbSeat = order[0]; bbSeat = order[1];
    }

    const P = {};
    order.forEach((s) => { P[s] = { folded: false, allin: false, acted: false, put: 0, invested: 0 }; });

    const st = {
      order, pos, sbSeat, bbSeat,
      street: 0, level: 0, pot: 0, players: P,
      toAct: null, done: false, result: null,
      events: [], streetStart: { 0: order.slice() },
      error: null,
    };

    function betSize() { return st.street >= 2 ? hand.big : hand.small; }
    function post(seat, amt) { P[seat].put += amt; P[seat].invested += amt; st.pot += amt; }
    function live() { return order.filter((s) => !P[s].folded); }
    function canAct(s) { return !P[s].folded && !P[s].allin; }
    function owes(s) { return st.level * betSize() - P[s].put; }

    // Next seat clockwise after `from` (in `order`) who still needs to act this street.
    function nextFrom(from) {
      const start = order.indexOf(from);
      for (let k = 1; k <= n; k++) {
        const s = order[(start + k) % n];
        if (canAct(s) && (!P[s].acted || owes(s) > 0)) return s;
      }
      return null;
    }

    function startStreet(street) {
      st.street = street;
      st.level = 0;
      order.forEach((s) => { P[s].put = 0; P[s].acted = false; });
      st.streetStart[street] = live();
      // Postflop the first to act is the first live seat after the button.
      st.toAct = nextFrom(order[n - 1]);
    }

    function finishCheck() {
      if (live().length <= 1) { st.done = true; st.result = 'uncontested'; st.toAct = null; return; }
      if (st.toAct !== null) return;
      // Betting round is over.
      const actors = live().filter((s) => !P[s].allin);
      if (st.street === 3 || actors.length <= 1) {
        st.done = true; st.result = 'showdown'; st.toAct = null;
        // Streets that were never reached because everyone was all-in are still "seen".
        return;
      }
      startStreet(st.street + 1);
      if (st.toAct === null) finishCheck();
    }

    // Blinds
    if (n >= 2) {
      post(sbSeat, Math.min(hand.sb, hand.bb));
      post(bbSeat, hand.bb);
      st.level = 1; // the big blind counts as the first bet
      // Preflop: first to act is the seat after the big blind.
      st.toAct = nextFrom(bbSeat);
    } else {
      st.done = true; st.result = 'uncontested';
    }

    for (const a of hand.actions) {
      if (st.done) { st.error = 'action after hand ended'; break; }
      const seat = a.seat;
      const p = P[seat];
      if (!p || !canAct(seat)) { st.error = 'seat ' + seat + ' cannot act'; break; }
      const outOfTurn = seat !== st.toAct;
      if (outOfTurn && a.act !== 'F') { st.error = 'not seat ' + seat + "'s turn"; break; }

      const owed = owes(seat);
      // Who else still has to act after this player (for "checked to" vs "first to act").
      const othersPending = order.filter((s) => s !== seat && canAct(s) && (!P[s].acted || owes(s) > 0)).length;
      const ev = {
        seat, pos: pos[seat], street: st.street, act: a.act,
        level: st.level, facing: owed > 0, othersPending, outOfTurn,
        numLive: live().length,
      };

      if (a.act === 'F') {
        p.folded = true;
      } else if (a.act === 'X') {
        if (owed > 0) { st.error = 'cannot check facing a bet'; break; }
        p.acted = true;
      } else if (a.act === 'C') {
        if (owed <= 0) { st.error = 'nothing to call'; break; }
        post(seat, owed); p.acted = true;
      } else if (a.act === 'B' || a.act === 'R') {
        if (st.level >= hand.cap) { st.error = 'betting is capped'; break; }
        st.level += 1;
        post(seat, st.level * betSize() - p.put);
        // Everyone else must respond to the new bet.
        order.forEach((s) => { if (s !== seat) P[s].acted = false; });
        p.acted = true;
        ev.act = st.level === 1 ? 'B' : 'R';
      } else if (a.act === 'A') {
        // All-in: treat as calling whatever is owed, then this player stops acting.
        if (owed > 0) post(seat, owed);
        p.acted = true; p.allin = true;
      } else { st.error = 'unknown action'; break; }

      st.events.push(ev);
      if (outOfTurn) {
        // An out-of-turn fold doesn't move the action.
        if (live().length <= 1) finishCheck();
        else if (st.toAct === seat) { st.toAct = nextFrom(seat); finishCheck(); }
        continue;
      }
      st.toAct = nextFrom(seat);
      finishCheck();
    }

    st.owed = st.toAct !== null ? owes(st.toAct) : 0;
    st.canRaise = !st.done && st.level < hand.cap;
    st.betSize = betSize();
    return st;
  }

  // Labels for the three main buttons in the current state.
  function buttonLabels(st) {
    if (st.done || st.toAct === null) return null;
    const facing = st.owed > 0;
    return {
      fold: 'Fold',
      call: facing ? 'Call' : 'Check',
      callAct: facing ? 'C' : 'X',
      raise: st.level === 0 ? 'Bet' : 'Raise',
      raiseSub: st.level >= 1 ? (st.level + 1) + ' bets' : '',
      raiseAct: st.level === 0 ? 'B' : 'R',
      canRaise: st.canRaise,
    };
  }

  const api = { STREETS, positionNames, orderFromButton, replay, buttonLabels };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Engine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
