// Big O Tracker: screens and app logic.
(function () {
  'use strict';
  const APP_VERSION = '1.7.0';
  const ME_ID = 'me';
  const DELETED_ID = '__deleted'; // seat of a player who was deleted: the hand is kept, their stats are not
  const STAKES = {
    // rakeFlop: taken once a flop is dealt. rakeRaised: taken when a preflop raise wins with no flop.
    // No rake when the blinds chop or the big blind gets a walk.
    '6/12': { sb: 2, bb: 6, small: 6, big: 12, rakeFlop: 6, rakeRaised: 1 },
    '8/16': { sb: 3, bb: 8, small: 8, big: 16, rakeFlop: 6, rakeRaised: 1 },
    '10/20': { sb: 5, bb: 10, small: 10, big: 20, rakeFlop: 6, rakeRaised: 1 },
  };
  const RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];
  const SUITS = ['s', 'h', 'd', 'c'];
  const SUIT_SYM = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const ACT_WORD = { F: 'Fold', X: 'Check', C: 'Call', B: 'Bet', R: 'Raise', A: 'All-in' };
  const STREET_NAME = ['Preflop', 'Flop', 'Turn', 'River'];

  // ---------- State ----------
  const data = { players: {}, hands: [] };
  let table = DB.loadLocal('bigo.table', null) || {
    numSeats: 8, stakes: '6/12', ...STAKES['6/12'], cap: 4, button: 1, seats: {},
  };
  let current = DB.loadLocal('bigo.current', null); // hand in progress
  let tab = 'hand';
  let statsCache = null;
  let playerView = null; // { id, pos }
  let sessionView = null; // session id open on the More tab

  if (table.rakeFlop == null) { table.rakeFlop = 6; table.rakeRaised = 1; }

  // Card rooms. When 9 players are seated and nobody is sitting out by choice, one seat sits out
  // each hand so 8 are dealt in. Which seat depends on the room.
  const SITOUT = {
    none: 'Nobody sits out',
    before_button: 'Seat right before the button',
    small_blind: 'Seat right after the button (where the small blind would be)',
    after_bb: 'Seat right after the big blind',
  };
  if (!table.rooms) {
    table.rooms = [
      { id: 'capitol', name: 'Capitol', sitOut: 'before_button', rakeFlop: 6, rakeRaised: 1 },
      { id: 'stones', name: 'Stones', sitOut: 'small_blind', rakeFlop: 6, rakeRaised: 1 },
    ];
    table.room = null;
  }
  function room() { return table.rooms.find((r) => r.id === table.room) || null; }

  let session = DB.loadLocal('bigo.session', null); // session in progress (survives the app closing)
  let pastSessions = DB.loadLocal('bigo.sessions', []);
  function saveSession() { DB.saveLocal('bigo.session', session); DB.saveLocal('bigo.sessions', pastSessions); }
  function saveTable() { DB.saveLocal('bigo.table', table); }
  function saveCurrent() { DB.saveLocal('bigo.current', current); }
  function seat(n) { return table.seats[n] || (table.seats[n] = { pid: null, out: false }); }
  function uid(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  // On the live hand screens, show "Seat 3" instead of a name when names are hidden.
  // Stats are still recorded under the player's name.
  function dn(seatNo, pid) {
    if (pid === ME_ID) return 'Me';
    return table.hideNames ? `Seat ${seatNo}` : pname(pid);
  }
  function cardsTitle(pid) { return pid === ME_ID ? 'Your cards' : pname(pid) + "'s cards"; }
  function pname(pid) { if (!pid) return 'Empty'; if (pid === ME_ID) return 'Me'; if (pid === DELETED_ID) return 'Deleted player'; return (data.players[pid] && data.players[pid].name) || '?'; }
  function money(x) { return '$' + (Math.round(x * 100) / 100); }
  function cardHtml(c) { return c ? `<span class="card s-${c[1]}">${c[0] === 'T' ? '10' : c[0]}${SUIT_SYM[c[1]]}</span>` : '<span class="card empty">?</span>'; }
  function cardsHtml(list, n) { const out = []; for (let i = 0; i < (n || list.length); i++) out.push(cardHtml(list[i])); return out.join(''); }
  function invalidateStats() { statsCache = null; stripCache = { key: '', html: '' }; }
  function stats() { return statsCache || (statsCache = Stats.compute(data.hands)); }

  const $app = document.getElementById('app');
  const $modal = document.getElementById('modal');

  // ---------- Startup ----------
  async function start() {
    // If storage doesn't open within a few seconds, say why instead of showing "Loading" forever.
    const slow = setTimeout(() => {
      $app.innerHTML = `<div class="pad"><h2>Still starting…</h2>
        <p>Another copy of Big O Tracker may be open (the installed app, or a Chrome tab with it).
        Close all of them: open your recent-apps screen and swipe them away, and close the tab in Chrome. Then open the app again.</p>
        <p class="muted small">Your hands and players are safe.</p></div>`;
    }, 4000);
    try {
      const [players, hands] = await Promise.all([DB.getAll('players'), DB.getAll('hands')]);
      players.forEach((p) => { data.players[p.id] = p; });
      data.hands = hands.sort((a, b) => a.date - b.date);
    } catch (e) {
      clearTimeout(slow);
      $app.innerHTML = '<div class="pad"><p>Could not open storage on this phone: ' + esc(e.message) + '</p>' +
        '<p>Close every open copy of Big O Tracker (recent apps and Chrome tabs), then open it again. Your data is safe.</p></div>';
      return;
    }
    clearTimeout(slow);
    DB.movePhotos().catch(() => {});
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (current) tab = 'hand';
    render();
    checkShared();
  }

  // ---------- Navigation ----------
  document.getElementById('nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    if (tab !== 'players') playerView = null;
    sessionView = null;
    render();
  });

  function render() {
    document.querySelectorAll('#nav [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    if (tab === 'hand') renderHand();
    else if (tab === 'table') renderTable();
    else if (tab === 'players') (playerView ? renderPlayer() : renderPlayers());
    else renderMore();
  }

  // ---------- Hand screen ----------
  function seatedIn() {
    const out = [];
    for (let s = 1; s <= table.numSeats; s++) { const x = seat(s); if (x.pid && !x.out) out.push(s); }
    return out;
  }

  // The seat that sits out this hand under the room's rule, or 0.
  // Only when 9 or more are seated and nobody is already sitting out by choice.
  function autoSitOut() {
    const r = room();
    if (!r || r.sitOut === 'none') return 0;
    const seated = seatedIn();
    if (seated.length < 9) return 0;
    for (let s = 1; s <= table.numSeats; s++) { const x = seat(s); if (x.pid && x.out) return 0; }
    const btn = seated.includes(table.button) ? table.button : nextOccupied(table.button);
    const i = seated.indexOf(btn), n = seated.length;
    const at = (k) => seated[((i + k) % n + n) % n];
    if (r.sitOut === 'before_button') return at(-1);
    if (r.sitOut === 'small_blind') return at(1);
    if (r.sitOut === 'after_bb') return at(3);
    return 0;
  }

  function dealtSeats() {
    const off = autoSitOut();
    return seatedIn().filter((s) => s !== off);
  }

  function newHand() {
    const dealt = dealtSeats();
    if (dealt.length < 2) { tab = 'table'; render(); toast('Seat at least 2 players first'); return; }
    if (!seatedIn().includes(table.button)) table.button = nextOccupied(table.button);
    const players = {};
    dealt.forEach((s) => { players[s] = seat(s).pid; });
    current = {
      id: uid('h'), date: Date.now(), stakes: table.stakes,
      numSeats: table.numSeats, button: table.button, dealt, players,
      sb: table.sb, bb: table.bb, small: table.small, big: table.big, cap: table.cap, rakeFlop: table.rakeFlop, rakeRaised: table.rakeRaised,
      sitOut: autoSitOut() || null, room: room() ? room().name : null, sessionId: session ? session.id : null,
      actions: [], board: [], shown: {}, photos: [], phase: 'play',
    };
    saveCurrent();
    render();
    window.scrollTo(0, 0);
  }

  function nextOccupied(from) {
    for (let i = 1; i <= table.numSeats; i++) {
      const s = ((from - 1 + i) % table.numSeats) + 1;
      const x = seat(s);
      if (x.pid && !x.out) return s;
    }
    return from;
  }

  function act(seatNo, a) {
    current.actions.push({ seat: seatNo, act: a });
    const st = Engine.replay(current);
    if (st.error) { current.actions.pop(); toast(st.error); return; }
    if (navigator.vibrate) navigator.vibrate(15);
    saveCurrent();
    renderHand();
  }

  function undo() {
    if (!current) return;
    if (current.phase === 'showdown') { current.phase = 'play'; }
    if (current.actions.length) current.actions.pop();
    saveCurrent();
    renderHand();
  }

  // A hand with no actions yet always follows the current table setup.
  function refreshFreshHand() {
    if (!current || current.editing || current.actions.length || current.phase !== 'play') return;
    const dealt = dealtSeats();
    if (dealt.length < 2) return;
    if (!seatedIn().includes(table.button)) table.button = nextOccupied(table.button);
    const players = {};
    dealt.forEach((s) => { players[s] = seat(s).pid; });
    Object.assign(current, {
      sitOut: autoSitOut() || null, room: room() ? room().name : null, sessionId: session ? session.id : null,
      stakes: table.stakes, numSeats: table.numSeats, button: table.button, dealt, players,
      sb: table.sb, bb: table.bb, small: table.small, big: table.big, cap: table.cap, rakeFlop: table.rakeFlop, rakeRaised: table.rakeRaised, date: Date.now(),
    });
    saveCurrent();
  }

  function renderHand() {
    refreshFreshHand();
    // No session yet and the hand hasn't started: show the Start session screen instead.
    if (!session && current && !current.editing && !current.actions.length && current.phase === 'play') { current = null; saveCurrent(); }
    if (!current) return renderNoHand();
    const st = Engine.replay(current);
    if (st.done && current.phase !== 'showdown') { current.phase = 'showdown'; saveCurrent(); }
    if (current.phase === 'showdown') return renderShowdown(st);

    const lastAct = {};
    st.events.forEach((e) => { if (e.street === st.street) lastAct[e.seat] = e; });
    const folded = {};
    st.events.forEach((e) => { if (e.act === 'F') folded[e.seat] = STREET_NAME[e.street]; });
    const b = Engine.buttonLabels(st);
    const toAct = st.toAct;
    const potBB = st.pot / current.big;

    const nFolded = st.order.filter((s) => st.players[s].folded).length;
    const rows = st.order.filter((s) => !st.players[s].folded).map((s) => {
      const p = st.players[s];
      const la = lastAct[s];
      let status = '';
      if (p.folded) status = `<span class="muted">folded ${folded[s] ? folded[s].toLowerCase() : ''}</span>`;
      else if (p.allin) status = '<span class="tag">all-in</span>';
      else if (la) status = `<span class="act a-${la.act}">${ACT_WORD[la.act]}</span>`;
      else if (st.street === 0 && s === st.bbSeat) status = '<span class="muted">big blind</span>';
      else if (st.street === 0 && s === st.sbSeat) status = '<span class="muted">small blind</span>';
      return `<button class="seatrow ${s === toAct ? 'toact' : ''} ${p.folded ? 'folded' : ''}" data-seat="${s}">
        <span class="pos">${st.pos[s]}</span>
        <span class="nm">${esc(dn(s, current.players[s]))}${current.players[s] === ME_ID ? ' <span class="tag">you</span>' : ''}<small>${table.hideNames ? '' : `seat ${s}`}${rowStats(current.players[s]).replace(/^ · /, table.hideNames ? '' : ' · ')}</small></span>
        <span class="st">${s === toAct ? '<b>TO ACT</b>' : status}</span>
      </button>`;
    }).join('');

    const bets = st.level === 0 ? 'no bet' : st.level + (st.level === 1 ? ' bet' : ' bets') + (st.canRaise ? '' : ' (capped)');
    $app.innerHTML = `
      ${current.editing ? editBanner() : session ? '' : '<button class="nosess" data-do="sesshere">No session running. Tap to start one with this hand.</button>'}
      <div class="handhead">
        <div><button class="eye" data-do="names">${table.hideNames ? '#' : 'Aa'}</button> <b>${STREET_NAME[st.street]}</b> · ${bets}</div>
        <div>Pot <b>${money(st.pot)}</b> <small>(${potBB.toFixed(1)} big bets)</small></div>
      </div>
      ${tableEstimate(current)}
      ${cardBar(st)}
      <div class="seats">${rows}${nFolded ? `<div class="foldnote">${nFolded} folded · Undo brings them back</div>` : ''}${current.sitOut ? `<div class="sitoutrow">${esc(dn(current.sitOut, seat(current.sitOut).pid))} · sitting out this hand (${esc(current.room || '')} rule)</div>` : ''}</div>
      <div class="actionbar">
        <div class="who">${toAct ? esc(dn(toAct, current.players[toAct])) + ' · ' + st.pos[toAct] + (st.owed > 0 ? ' · to call ' + money(st.owed) : '') : ''}</div>
        <div class="bigbtns">
          <button class="big fold" data-act="F">${b.fold}</button>
          <button class="big call" data-act="${b.callAct}">${b.call}</button>
          <button class="big raise" data-act="${b.raiseAct}" ${b.canRaise ? '' : 'disabled'}>${b.raise}${b.raiseSub ? `<small>${b.raiseSub}</small>` : ''}</button>
        </div>
        <div class="smallbtns">
          <button data-do="undo" ${current.actions.length ? '' : 'disabled'}>↶ Undo</button>
          <button data-do="handmenu">Hand menu…</button>
        </div>
      </div>`;

    $app.querySelectorAll('[data-act]').forEach((el) => el.addEventListener('click', () => act(toAct, el.dataset.act)));
    $app.querySelector('[data-do=undo]').addEventListener('click', undo);
    $app.querySelector('[data-do=handmenu]').addEventListener('click', handMenu);
    $app.querySelector('[data-do=names]').addEventListener('click', () => {
      table.hideNames = !table.hideNames; saveTable(); renderHand();
      toast(table.hideNames ? 'Showing seat numbers' : 'Showing names');
    });
    const ts = $app.querySelector('[data-do=tstats]');
    if (ts) ts.addEventListener('click', () => (session ? showSessionStats() : toast('Estimated from these players’ past hands')));
    wireEditBanner();
    const sh = $app.querySelector('[data-do=sesshere]');
    if (sh) sh.addEventListener('click', () => {
      const r = room();
      session = { id: uid('s'), start: Date.now(), room: r ? r.name : null, stakes: table.stakes };
      saveSession();
      current.sessionId = session.id; saveCurrent();
      toast('Session started'); renderHand();
    });
    $app.querySelectorAll('.seatrow').forEach((el) => el.addEventListener('click', () => seatMenu(+el.dataset.seat, st)));
    wireCardBar();
  }

  // VPIP / preflop raise / saw river / showdown for a player, all their tracked hands.
  function rowStats(pid) {
    const r = stats().byPlayer[pid];
    if (!r || !r.all.hands) return ' · new';
    const a = r.all, p = (x) => Math.round((100 * x) / a.hands);
    return ` · <span class="rs">VPIP ${p(a.vpip)} · PFR ${p(a.pfr)} · Riv ${p(a.sawRiver)} · SD ${p(a.wtsd)} · ${a.hands}h</span>`;
  }

  function heroSeat() {
    const s = Object.keys(current.players).find((k) => current.players[k] === ME_ID);
    return s ? +s : 0;
  }

  // Strip under the hand header: board, my cards, photos. Usable on any street.
  function cardBar(st) {
    const need = st.street >= 1 && current.board.length < st.street + 2;
    const want = ['', 'flop', 'turn card', 'river card'][st.street];
    const hs = heroSeat();
    const mine = hs ? (current.shown[hs] || []) : [];
    const n = (current.photos || []).length;
    return `<div class="cardbar">
      <button class="cb ${need ? 'need' : ''}" data-do="board"><small>Board</small>${current.board.length ? `<span class="cards">${cardsHtml(current.board)}</span>` : `<span class="muted">${need ? 'Tap to add ' + want : 'tap to add'}</span>`}${need && current.board.length ? `<small class="needtxt">+ ${want}</small>` : ''}</button>
      ${hs ? `<button class="cb" data-do="mine"><small>My cards</small>${mine.length ? `<span class="cards">${cardsHtml(mine)}</span>` : '<span class="muted">tap to add</span>'}</button>` : ''}
      <button class="cb cam" data-do="photo">📷<small>${n ? n + ' photo' + (n > 1 ? 's' : '') : 'Photo'}</small></button>
    </div>`;
  }

  function wireCardBar() {
    const b = $app.querySelector('[data-do=board]');
    if (b) b.addEventListener('click', editBoard);
    const m = $app.querySelector('[data-do=mine]');
    if (m) m.addEventListener('click', () => {
      const hs = heroSeat();
      pickCards('Your cards', current.shown[hs] || [], 5, 5, usedCards(['shown', hs]), (cards) => {
        if (cards.length) current.shown[hs] = cards; else delete current.shown[hs];
        saveCurrent(); renderHand();
      });
    });
    const p = $app.querySelector('[data-do=photo]');
    if (p) p.addEventListener('click', photoMenu);
  }

  function editBoard() {
    pickCards('Board (flop, turn, river in order)', current.board, 0, 5, usedCards(['board']), (cards) => { current.board = cards; saveCurrent(); renderHand(); });
  }

  function renderNoHand() {
    const r = room();
    if (!session) {
      $app.innerHTML = `
        <div class="pad center">
          <h2>Start a session</h2>
          <p>${r ? esc(r.name) : 'No card room picked'} · $${esc(table.stakes)} · rake $${table.rakeFlop}</p>
          <button class="big wide go" data-do="startsess">Start session</button>
          <p class="muted small">Room, stakes, rake and players are on the Table tab. A session keeps going if the app closes, until you end it.</p>
          <button class="link" data-do="totable">Change room, stakes or players</button>
        </div>`;
      $app.querySelector('[data-do=startsess]').addEventListener('click', startSession);
      $app.querySelector('[data-do=totable]').addEventListener('click', () => { tab = 'table'; render(); });
      return;
    }
    const dealt = dealtSeats();
    const off = autoSitOut();
    const sum = sessionSummary(session.id);
    const lastAt = sum.lastHand || session.start;
    const stale = Date.now() - lastAt > 10 * 3600e3;
    $app.innerHTML = `
      <div class="pad center">
        ${sessionBar(sum)}
        ${tableStatsHtml(session.id)}
        ${stale ? `<p class="warn">This session started ${new Date(session.start).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Still the same session? If not, end it.</p>` : ''}
        <h2>Ready for the next hand</h2>
        <p>${dealt.length} players dealt in · button on seat ${table.button} (${esc(pname(seat(table.button).pid))})</p>
        ${off ? `<p class="small">${esc(pname(seat(off).pid))} (seat ${off}) sits out this hand.</p>` : ''}
        <button class="big wide go" data-do="deal">Deal next hand</button>
        <p class="muted small">Player changed seats or left? Fix it on the Table tab first.</p>
        <button class="wide" data-do="endsess">End session</button>
      </div>`;
    $app.querySelector('[data-do=deal]').addEventListener('click', newHand);
    $app.querySelector('[data-do=endsess]').addEventListener('click', endSession);
  }

  // ---------- Sessions ----------
  function startSession() {
    if (seatedIn().length < 2) { tab = 'table'; render(); toast('Seat at least 2 players first'); return; }
    const r = room();
    session = { id: uid('s'), start: Date.now(), room: r ? r.name : null, stakes: table.stakes };
    saveSession();
    newHand();
  }

  // Your result for a session's hands. Hands where you went to showdown without the cards
  // needed to settle them are counted as unknown.
  function sessionSummary(id) {
    const hands = data.hands.filter((h) => h.sessionId === id);
    let net = 0, unknown = 0, played = 0;
    hands.forEach((h) => {
      const hs = Object.keys(h.players).find((k) => h.players[k] === ME_ID);
      if (!hs) return;
      played++;
      const st = Engine.replay(h);
      const r = HandEval.settle(h, st);
      if (r.status === 'complete') net += r.players[hs].net;
      else if (st.players[hs].folded) net -= st.players[hs].invested;
      else unknown++;
    });
    return { hands: hands.length, played, net, unknown, lastHand: hands.length ? hands[hands.length - 1].date : 0 };
  }
  // Table-wide numbers for this session (opponents only for VPIP and raise %).
  // Table line on the hand screen: built from the all-time stats of the players dealt in right now,
  // so it is useful from the first hand of a session. A player with few hands is blended toward
  // the average opponent (as if they had 20 extra average hands), and a brand-new player counts as
  // an average opponent.
  const PRIOR_HANDS = 20;
  function tableEstimate(h) {
    const all = stats().byPlayer;
    const oppAll = opponentsRecord().all;
    const base = (x, d) => (oppAll.hands >= 30 ? x / oppAll.hands : d);
    const prior = {
      vpip: base(oppAll.vpip, 0.75), pfr: base(oppAll.pfr, 0.015), flop: base(oppAll.sawFlop, 0.75),
      river: base(oppAll.sawRiver, 0.45), sd: base(oppAll.wtsd, 0.35),
    };
    const rate = (r, key, field) => {
      const n = r ? r.all.hands : 0, x = r ? r.all[field] : 0;
      return (x + PRIOR_HANDS * prior[key]) / (n + PRIOR_HANDS);
    };
    let vpip = 0, pfr = 0, nOpp = 0, known = 0, flop = 0, river = 0, sd = 0;
    Object.keys(h.players).forEach((seatNo) => {
      const pid = h.players[seatNo];
      const r = all[pid];
      if (pid !== ME_ID) {
        nOpp++;
        if (r && r.all.hands >= 10) known++;
        vpip += rate(r, 'vpip', 'vpip'); pfr += rate(r, 'pfr', 'pfr');
      }
      flop += rate(r, 'flop', 'sawFlop'); river += rate(r, 'river', 'sawRiver'); sd += rate(r, 'sd', 'wtsd');
    });
    if (!nOpp) return '';
    const pc = (x) => Math.round((100 * x) / nOpp);
    return `<button class="tstrip" data-do="tstats">Table: VPIP ${pc(vpip)}% · Flop ${flop.toFixed(1)} · PFR ${pc(pfr)}% · River ${river.toFixed(1)} · SD ${sd.toFixed(1)} <small>· ${known}/${nOpp}</small></button>`;
  }

  let stripCache = { key: '', html: '' };
  function tableStrip(id) {
    const hands = data.hands.filter((h) => h.sessionId === id);
    const key = id + ':' + hands.length;
    if (stripCache.key === key) return stripCache.html;
    let html = '';
    if (hands.length) {
      const s = Stats.compute(hands);
      const opp = Stats.combine(Object.keys(s.byPlayer).filter((k) => k !== ME_ID).map((k) => s.byPlayer[k])).all;
      let river = 0, sd = 0, sdHands = 0, flop = 0;
      hands.forEach((h) => {
        const r = Engine.replay(h);
        flop += r.streetStart[1] ? r.streetStart[1].length : 0;
        river += r.streetStart[3] ? r.streetStart[3].length : 0;
        if (r.result === 'showdown') { sdHands++; sd += r.order.filter((x) => !r.players[x].folded).length; }
      });
      const pc = (a, b) => (b ? Math.round((100 * a) / b) : 0);
      html = `<button class="tstrip" data-do="tstats">Table (${hands.length}h): VPIP ${pc(opp.vpip, opp.hands)}% · Flop ${(flop / hands.length).toFixed(1)} · PFR ${pc(opp.pfr, opp.hands)}% · River ${(river / hands.length).toFixed(1)} · SD ${sdHands ? (sd / sdHands).toFixed(1) : '–'}</button>`;
    }
    stripCache = { key, html };
    return html;
  }

  function tableStatsHtml(id) {
    const hands = data.hands.filter((h) => h.sessionId === id);
    if (!hands.length) return '';
    const s = Stats.compute(hands);
    const opp = Stats.combine(Object.keys(s.byPlayer).filter((k) => k !== ME_ID).map((k) => s.byPlayer[k])).all;
    let flop = 0, river = 0, sd = 0, sdHands = 0, raised = 0, dealt = 0;
    hands.forEach((h) => {
      const st = Engine.replay(h);
      dealt += st.order.length;
      flop += st.streetStart[1] ? st.streetStart[1].length : 0;
      river += st.streetStart[3] ? st.streetStart[3].length : 0;
      if (st.result === 'showdown') { sdHands++; sd += st.order.filter((x) => !st.players[x].folded).length; }
      if (st.events.some((e) => e.street === 0 && e.act === 'R')) raised++;
    });
    const n = hands.length;
    const pc = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–');
    const av = (x) => (x / n).toFixed(1);
    return `<div class="tstats">
      <div><b>${pc(opp.vpip, opp.hands)}</b><small>VPIP</small></div>
      <div><b>${pc(opp.pfr, opp.hands)}</b><small>Preflop raise</small></div>
      <div><b>${pc(raised, n)}</b><small>Pots raised</small></div>
      <div><b>${(dealt / n).toFixed(1)}</b><small>Dealt in</small></div>
      <div><b>${av(flop)}</b><small>See flop</small></div>
      <div><b>${av(river)}</b><small>See river</small></div>
      <div><b>${sdHands ? (sd / sdHands).toFixed(1) : '–'}</b><small>At showdown</small></div>
      <div><b>${pc(sdHands, n)}</b><small>Hands to showdown</small></div>
    </div><p class="muted small">This session, ${n} hands. VPIP and raise % are for opponents. Players per hand are averages. The gold line on the hand screen is different: it estimates the players at the table now from all their past hands.</p>`;
  }

  function signed(x) { return (x > 0 ? '+' : x < 0 ? '−' : '') + '$' + Math.abs(x); }
  function sessionBar(sum) {
    const t = new Date(session.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `<div class="sessbar"><b>${esc(session.room || 'Session')}</b> · $${esc(session.stakes)} · since ${t}<br>
      ${sum.hands} hands · you <span class="${sum.net > 0 ? 'pos' : sum.net < 0 ? 'neg' : ''}">${signed(sum.net)}</span>${sum.unknown ? ` <small class="muted">(+${sum.unknown} hand${sum.unknown > 1 ? 's' : ''} missing cards)</small>` : ''}</div>`;
  }
  function showSessionStats() {
    $modal.innerHTML = `<div class="sheet"><div class="sheethead"><b>This session</b></div>
      ${sessionBar(sessionSummary(session.id))}${tableStatsHtml(session.id) || '<p class="muted">No hands saved yet.</p>'}
      <div class="sheetbtns"><button class="go" data-m="ok">Back to the hand</button></div></div>`;
    $modal.classList.add('open');
    $modal.querySelector('[data-m=ok]').addEventListener('click', closeModal);
  }

  function endSession() {
    if (!session) return;
    if (current && current.actions.length) { toast('Finish or discard the hand in progress first'); return; }
    if (!confirm('End this session?')) return;
    if (current) { current = null; saveCurrent(); }
    const sum = sessionSummary(session.id);
    const done = Object.assign({}, session, { end: Date.now(), hands: sum.hands, net: sum.net, unknown: sum.unknown });
    pastSessions.push(done);
    session = null; saveSession();
    showSessionSummary(done);
    render();
  }
  function hoursText(a, b) { const m = Math.round((b - a) / 60000); return `${Math.floor(m / 60)}h ${m % 60}m`; }
  function showSessionSummary(x) {
    $modal.innerHTML = `<div class="sheet"><div class="sheethead"><b>Session over</b></div>
      <p>${esc(x.room || '')} · $${esc(x.stakes)} · ${hoursText(x.start, x.end)}</p>
      <p>${x.hands} hands tracked. Your result: <b class="${x.net > 0 ? 'pos' : x.net < 0 ? 'neg' : ''}">${signed(x.net)}</b>${x.unknown ? ` (not counting ${x.unknown} hand${x.unknown > 1 ? 's' : ''} missing showdown cards)` : ''}.</p>
      <div class="sheetbtns"><button class="go" data-m="ok">OK</button></div></div>`;
    $modal.classList.add('open');
    $modal.querySelector('[data-m=ok]').addEventListener('click', closeModal);
  }

  function seatMenu(s, st) {
    const p = st.players[s];
    const name = dn(s, current.players[s]);
    const opts = [];
    if (!p.folded && !st.done) {
      opts.push(['Folded out of turn / I missed their fold', () => act(s, 'F')]);
      if (s === st.toAct) opts.push(['All-in (stops acting)', () => act(s, 'A')]);
    }
    if (current.players[s] !== ME_ID) opts.push(['View this player\'s stats', () => { tab = 'players'; playerView = { id: current.players[s], pos: 'All' }; render(); }]);
    menu(`${esc(name)} · seat ${s} · ${st.pos[s]}`, opts);
  }

  function handMenu() {
    if (current.editing) {
      menu('Editing a saved hand', [
        ['Change who was in a seat', changeSeatPlayer],
        ['Clear all actions and re-enter them', () => { current.actions = []; current.phase = 'play'; saveCurrent(); render(); }],
        ['Cancel edit (keep the saved version)', cancelEdit],
      ]);
      return;
    }
    menu('This hand', [
      ['Discard this hand (misdeal / mistake)', () => {
        if (!confirm('Throw away this hand? Nothing from it will be saved, including its photos.')) return;
        if (current.photos && current.photos.length) DB.delMany('photos', current.photos);
        current = null; saveCurrent(); render();
      }],
      ['Start over (clear all actions)', () => { current.actions = []; current.phase = 'play'; saveCurrent(); render(); }],
      ...(session ? [['Session stats', showSessionStats], ['End session', endSession]] : []),
    ]);
  }

  // ---------- Showdown / end of hand ----------
  function renderShowdown(st) {
    const live = st.order.filter((s) => !st.players[s].folded);
    const winnerNote = st.result === 'uncontested'
      ? `${esc(pname(current.players[live[0]]))} wins ${money(st.pot)} uncontested.`
      : `Showdown · pot ${money(st.pot)} · ${live.length} players`;
    const mucked = current.mucked || (current.mucked = {});
    const shownRow = (s, label) => `<div class="sdwrap">
      <button class="sdrow" data-cards="${s}">
        <span class="nm">${esc(dn(s, current.players[s]))} <small>${st.pos[s]}${label ? ' · ' + label : ''}</small></span>
        <span class="cards">${mucked[s] ? '<span class="muted">mucked</span>' : current.shown[s] && current.shown[s].length ? cardsHtml(current.shown[s], 5) : '<span class="muted">tap to enter cards</span>'}</span>
      </button>
      ${!label && st.result === 'showdown' ? `<button class="muckbtn ${mucked[s] ? 'on' : ''}" data-muck="${s}">${mucked[s] ? 'Mucked' : 'Muck?'}</button>` : ''}
    </div>`;
    const others = st.order.filter((s) => st.players[s].folded && current.shown[s] && current.shown[s].length);
    $app.innerHTML = `
      ${current.editing ? editBanner() : ''}
      <div class="pad">
        <h2>Hand over</h2>
        <p>${winnerNote}</p>
        ${cardBar(st)}
        ${photoStrip()}
        <h3>${st.result === 'showdown' ? 'Cards shown' : 'Did anyone show?'} <small class="muted">(skip anyone you didn't see)</small></h3>
        ${(st.result === 'showdown' ? live : []).map((s) => shownRow(s, '')).join('')}
        ${others.map((s) => shownRow(s, 'folded')).join('')}
        <button class="link" data-do="othershow">+ Someone else showed their cards</button>
        ${handCheckHtml(current, st)}
        <div class="endbtns">
          <button class="big wide go" data-do="save">${current.editing ? 'Save changes' : 'Save hand &amp; next'}</button>
          <button data-do="back">↶ Back (undo last action)</button>
        </div>
        ${session && !current.editing ? `<h3>This session</h3>${sessionBar(sessionSummary(session.id))}${tableStatsHtml(session.id)}` : ''}
      </div>`;
    $app.querySelectorAll('[data-muck]').forEach((el) => el.addEventListener('click', () => {
      const s = +el.dataset.muck;
      if (mucked[s]) delete mucked[s]; else mucked[s] = true;
      saveCurrent(); renderHand();
    }));
    $app.querySelectorAll('[data-cards]').forEach((el) => el.addEventListener('click', () => {
      const s = +el.dataset.cards;
      pickCards(cardsTitle(current.players[s]), current.shown[s] || [], 5, 5, usedCards(['shown', s]), (cards) => {
        if (cards.length) current.shown[s] = cards; else delete current.shown[s];
        saveCurrent(); renderHand();
      });
    }));
    wireCardBar();
    wirePhotoStrip();
    $app.querySelector('[data-do=othershow]').addEventListener('click', () => {
      const opts = st.order.filter((s) => st.result !== 'showdown' || st.players[s].folded)
        .map((s) => [`${dn(s, current.players[s])} (${st.pos[s]})`, () => {
          pickCards(cardsTitle(current.players[s]), current.shown[s] || [], 5, 5, usedCards(['shown', s]), (cards) => {
            if (cards.length) current.shown[s] = cards; else delete current.shown[s];
            saveCurrent(); renderHand();
          });
        }]);
      menu('Who showed?', opts);
    });
    $app.querySelector('[data-do=save]').addEventListener('click', saveHand);
    wireEditBanner();
    $app.querySelector('[data-do=back]').addEventListener('click', undo);
  }

  // Who wins high and low, and each player's result after rake.
  function handCheckHtml(h, st) {
    const r = HandEval.settle(h, st);
    const nm = (s) => esc(h === current ? dn(s, h.players[s]) : pname(h.players[s]));
    let head;
    if (r.status === 'needs') {
      const miss = r.missing.map((m) => (m === 'board' ? 'the full board' : nm(m) + "'s cards (or tap Muck?)")).join(', ');
      head = `<p class="warn">To check this hand, add ${miss}.</p>`;
    } else if (r.uncontested) {
      head = `<p><b>${nm(r.scoop)}</b> wins uncontested.</p>`;
    } else if (r.hiWinners.length === 1 && !r.players[r.hiWinners[0]].hi) {
      head = `<p><b>${nm(r.hiWinners[0])}</b> wins; everyone else mucked.</p>`;
    } else if (r.scoop) {
      const p = r.players[r.scoop];
      head = `<p><b>${nm(r.scoop)}</b> ${r.noLow ? 'wins the whole pot (no low)' : 'scoops'}: ${esc(p.hiText)}${p.loText && !r.noLow ? ' and ' + esc(p.loText) + ' low' : ''}.</p>`;
    } else {
      const hiP = r.players[r.hiWinners[0]];
      head = `<p>High: <b>${r.hiWinners.map(nm).join(' & ')}</b> (${esc(hiP.hiText)})${r.hiWinners.length > 1 ? ', split' : ''}<br>
        Low: ${r.noLow ? '<b>no low</b>, high takes the whole pot' : `<b>${r.loWinners.map(nm).join(' & ')}</b> (${esc(r.players[r.loWinners[0]].loText)})${r.loWinners.length > 1 ? ', split' : ''}`}</p>`;
    }
    const done = r.status === 'complete';
    const sign = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + '$' + Math.abs(x);
    const rows = st.order.map((s) => {
      const p = r.players[s];
      const hands = p.hi ? `<small>${esc(p.hiText)}${p.loText ? ' · low ' + esc(p.loText) : ' · no low'}</small>`
        : (p.folded ? '<small>folded</small>' : (h.mucked && h.mucked[s] ? '<small>mucked</small>' : ''));
      return `<tr><td>${nm(s)} <small class="muted">${st.pos[s]}</small>${hands}</td><td>$${p.invested}</td>
        <td>${done ? '$' + p.won : '?'}</td>
        <td class="${done ? (p.net > 0 ? 'pos' : p.net < 0 ? 'neg' : '') : ''}">${done ? sign(p.net) : '?'}</td></tr>`;
    }).join('');
    return `<div class="handcheck"><h3>Hand check</h3>${head}
      <table class="hc"><tr><th>Player</th><th>Put in</th><th>Won</th><th>Net</th></tr>${rows}</table>
      <p class="muted small">Pot $${r.pot} − rake $${r.rake} = $${r.potAfterRake} to the winners. Split pots: an odd dollar goes to the high half, and tied players get odd dollars starting left of the button.</p></div>`;
  }

  function usedCards(except) {
    const used = new Set();
    if (!(except[0] === 'board')) current.board.forEach((c) => used.add(c));
    Object.keys(current.shown).forEach((s) => {
      if (except[0] === 'shown' && +s === except[1]) return;
      current.shown[s].forEach((c) => used.add(c));
    });
    return used;
  }

  async function saveHand() {
    if (current.editing) return saveEdit();
    const h = Object.assign({}, current);
    delete h.phase;
    try { await DB.put('hands', h); } catch (e) { toast('Save failed: ' + e.message); return; }
    data.hands.push(h);
    invalidateStats();
    table.button = nextOccupied(current.button);
    saveTable();
    current = null; saveCurrent();
    toast('Hand saved');
    newHand(); // go straight to the next hand
  }

  // ---------- Editing a saved hand ----------
  // The saved hand opens in the normal hand screens. A hand that was waiting to be dealt is set
  // aside and comes back when the edit is saved or cancelled.
  function editHand(id) {
    const h = data.hands.find((x) => x.id === id);
    if (!h) return;
    if (current && current.actions.length && !current.editing) { toast('Finish or discard the hand in progress first'); return; }
    if (current && !current.editing) DB.saveLocal('bigo.stash', current);
    current = JSON.parse(JSON.stringify(h));
    current.editing = true;
    current.shown = current.shown || {}; current.board = current.board || []; current.photos = current.photos || [];
    current.phase = Engine.replay(current).done ? 'showdown' : 'play';
    saveCurrent();
    closeModal();
    tab = 'hand'; render(); window.scrollTo(0, 0);
  }
  function editBanner() {
    return `<div class="editbar">Editing the hand from ${new Date(current.date).toLocaleString([], { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
      <span><button data-do="editseats">Players</button> <button data-do="canceledit">Cancel</button></span></div>`;
  }
  function wireEditBanner() {
    const b = $app.querySelector('[data-do=canceledit]');
    if (b) b.addEventListener('click', cancelEdit);
    const p = $app.querySelector('[data-do=editseats]');
    if (p) p.addEventListener('click', changeSeatPlayer);
  }
  function endEdit(msg) {
    current = DB.loadLocal('bigo.stash', null);
    DB.saveLocal('bigo.stash', null);
    saveCurrent();
    tab = 'more'; render();
    toast(msg);
  }
  function cancelEdit() {
    if (!confirm('Stop editing? Your changes to this hand will be thrown away.')) return;
    endEdit('Edit cancelled');
  }
  async function saveEdit() {
    const h = Object.assign({}, current);
    delete h.phase; delete h.editing;
    try { await DB.put('hands', h); } catch (e) { toast('Save failed: ' + e.message); return; }
    const i = data.hands.findIndex((x) => x.id === h.id);
    if (i >= 0) data.hands[i] = h; else data.hands.push(h);
    invalidateStats();
    endEdit('Changes saved');
  }
  function changeSeatPlayer() {
    const st = Engine.replay(current);
    menu('Which seat?', st.order.map((s) => [`Seat ${s} · ${st.pos[s]} · ${pname(current.players[s])}`, () => {
      const others = Object.values(data.players).filter((p) => !p.mergedInto).sort((a, b) => a.name.localeCompare(b.name));
      const opts = [['Me', ME_ID]].concat(others.map((p) => [p.name, p.id]))
        .filter(([, id]) => !Object.keys(current.players).some((k) => +k !== s && current.players[k] === id));
      menu(`Seat ${s}: who was it?`, opts.map(([n, id]) => [n, () => { current.players[s] = id; saveCurrent(); render(); }]));
    }]));
  }

  // ---------- Photos ----------
  // Photos are saved on the phone with the hand they belong to, so the hand can be checked later.
  function photoMenu() {
    const n = (current.photos || []).length;
    const opts = [
      ['Take a photo now (camera)', () => addPhotos(true)],
      ['Pick photos from the gallery (e.g. from glasses)', () => addPhotos(false)],
    ];
    if (n) opts.push([`See this hand's photos (${n})`, () => viewHandPhotos(current.id, true)]);
    menu('Photos for this hand', opts);
  }

  function addPhotos(camera) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    if (camera) inp.setAttribute('capture', 'environment'); else inp.multiple = true;
    inp.addEventListener('change', async () => {
      const files = Array.from(inp.files || []);
      if (!files.length) return;
      const st = Engine.replay(current);
      const stage = current.phase === 'showdown' ? 'showdown' : STREET_NAME[st.street].toLowerCase();
      let saved = 0;
      for (const f of files) {
        try {
          const blob = await shrinkImage(f, 2000);
          const ph = { id: uid('ph'), handId: current.id, stage, date: Date.now(), taken: f.lastModified || Date.now(), blob };
          await DB.put('photos', ph);
          (current.photos || (current.photos = [])).push(ph.id);
          saved++;
        } catch (e) { toast('Could not save a photo: ' + e.message); }
      }
      saveCurrent();
      if (saved) toast(saved === 1 ? 'Photo saved with this hand' : saved + ' photos saved with this hand');
      renderHand();
    });
    inp.click();
  }

  // Make photos smaller (long side at most `max` pixels) so the phone doesn't fill up. Cards stay readable.
  async function shrinkImage(file, max) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { return file; }
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1.5e6) { bmp.close && bmp.close(); return file; }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close && bmp.close();
    return new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.88));
  }

  function photoStrip() {
    const n = (current.photos || []).length;
    return `<div class="photostrip">
      <button data-ph="cam">📷 Take photo</button>
      <button data-ph="gal">🖼 From gallery</button>
      ${n ? `<button data-ph="view">See ${n} photo${n > 1 ? 's' : ''}</button>` : ''}
    </div>`;
  }
  function wirePhotoStrip() {
    const q = (k) => $app.querySelector(`[data-ph=${k}]`);
    q('cam').addEventListener('click', () => addPhotos(true));
    q('gal').addEventListener('click', () => addPhotos(false));
    if (q('view')) q('view').addEventListener('click', () => viewHandPhotos(current.id, true));
  }

  let photoUrls = [];
  function freePhotoUrls() { photoUrls.forEach((u) => URL.revokeObjectURL(u)); photoUrls = []; }

  async function viewHandPhotos(handId, isCurrent, after) {
    const list = (await DB.photosForHand(handId)).sort((a, b) => a.date - b.date);
    freePhotoUrls();
    if (!list.length) { toast('No photos for this hand'); if (after) after(); return; }
    let i = 0;
    function draw() {
      const ph = list[i];
      const url = URL.createObjectURL(ph.blob); photoUrls.push(url);
      $modal.innerHTML = `<div class="viewer">
        <div class="vhead"><span>${i + 1} / ${list.length} · ${esc(ph.stage)} · ${new Date(ph.taken || ph.date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
          <button data-v="close">✕</button></div>
        <div class="vimg"><img src="${url}" alt="hand photo"></div>
        <div class="sheetbtns">
          <button data-v="prev" ${i === 0 ? 'disabled' : ''}>‹ Prev</button>
          <button data-v="del">Delete</button>
          <button data-v="next" ${i === list.length - 1 ? 'disabled' : ''}>Next ›</button>
        </div></div>`;
      $modal.classList.add('open');
      const on = (k, f) => $modal.querySelector(`[data-v=${k}]`).addEventListener('click', f);
      on('close', () => { closeModal(); freePhotoUrls(); if (after) after(); });
      on('prev', () => { i--; draw(); });
      on('next', () => { i++; draw(); });
      on('del', async () => {
        if (!confirm('Delete this photo?')) return;
        await DB.del('photos', ph.id);
        list.splice(i, 1);
        const owner = isCurrent ? current : data.hands.find((h) => h.id === handId);
        if (owner && owner.photos) {
          owner.photos = owner.photos.filter((x) => x !== ph.id);
          if (isCurrent) saveCurrent(); else DB.put('hands', owner);
        }
        if (!list.length) { closeModal(); freePhotoUrls(); if (isCurrent) renderHand(); else if (after) after(); return; }
        i = Math.min(i, list.length - 1); draw();
      });
    }
    draw();
  }

  // ---------- Card picker ----------
  function pickCards(title, initial, min, max, used, done) {
    let sel = initial.slice();
    function draw() {
      const grid = (ranks) => `<div class="cgrid" style="grid-template-columns:repeat(${ranks.length},1fr)">` +
        SUITS.map((su) => ranks.map((r) => {
          const c = r + su;
          const on = sel.includes(c);
          const dis = used.has(c) && !on;
          return `<button class="cbtn s-${su} ${on ? 'on' : ''}" data-c="${c}" ${dis ? 'disabled' : ''}>${r === 'T' ? '10' : r}<i>${SUIT_SYM[su]}</i></button>`;
        }).join('')).join('') + '</div>';
      $modal.innerHTML = `<div class="sheet">
        <div class="sheethead"><b>${esc(title)}</b><span>${sel.length}/${max}</span></div>
        <div class="picked">${cardsHtml(sel, max)}</div>
        ${grid(RANKS.slice(0, 7))}${grid(RANKS.slice(7))}
        <div class="sheetbtns">
          <button data-m="clear">Clear</button>
          <button data-m="cancel">Cancel</button>
          <button class="go" data-m="ok" ${sel.length === 0 || sel.length >= min ? '' : 'disabled'}>Done</button>
        </div></div>`;
      $modal.classList.add('open');
      $modal.querySelectorAll('[data-c]').forEach((el) => el.addEventListener('click', () => {
        const c = el.dataset.c;
        if (sel.includes(c)) sel = sel.filter((x) => x !== c);
        else if (sel.length < max) sel.push(c);
        draw();
      }));
      $modal.querySelector('[data-m=clear]').addEventListener('click', () => { sel = []; draw(); });
      $modal.querySelector('[data-m=cancel]').addEventListener('click', closeModal);
      $modal.querySelector('[data-m=ok]').addEventListener('click', () => { closeModal(); done(sel); });
    }
    draw();
  }

  // ---------- Menus, prompts ----------
  function menu(title, opts) {
    $modal.innerHTML = `<div class="sheet"><div class="sheethead"><b>${title}</b></div>
      ${opts.map((o, i) => `<button class="menuitem" data-i="${i}">${esc(o[0])}</button>`).join('')}
      <button class="menuitem muted" data-i="x">Cancel</button></div>`;
    $modal.classList.add('open');
    $modal.querySelectorAll('[data-i]').forEach((el) => el.addEventListener('click', () => {
      closeModal();
      if (el.dataset.i !== 'x') opts[+el.dataset.i][1]();
    }));
  }
  function closeModal() { $modal.classList.remove('open'); $modal.innerHTML = ''; }
  $modal.addEventListener('click', (e) => { if (e.target === $modal) closeModal(); });

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
  }

  // ---------- Table setup ----------
  function renderTable() {
    const rows = [];
    const autoOff = autoSitOut();
    const r = room();
    for (let s = 1; s <= table.numSeats; s++) {
      const x = seat(s);
      rows.push(`<div class="trow ${x.pid ? '' : 'empty'}">
        <button class="dbtn ${table.button === s ? 'on' : ''}" data-btn="${s}" title="Dealer button">D</button>
        <button class="tname" data-pick="${s}"><small>Seat ${s}</small>${esc(pname(x.pid))}${x.pid === ME_ID ? ' <span class="tag">you</span>' : ''}</button>
        ${x.pid ? `<button class="outbtn ${x.out ? 'on' : ''} ${!x.out && s === autoOff ? 'auto' : ''}" data-out="${s}">${x.out ? 'Sitting out' : s === autoOff ? 'Sits out next hand' : 'In'}</button>` : '<span class="outbtn ghost"></span>'}
      </div>`);
    }
    const stakeBtns = Object.keys(STAKES).map((k) => `<button class="chip ${table.stakes === k ? 'on' : ''}" data-stakes="${k}">$${k}</button>`).join('');
    $app.innerHTML = `
      <div class="pad">
        ${current && current.actions.length ? '<p class="warn">A hand is in progress. Changes here apply from the next hand.</p>' : ''}
        <h3>Card room</h3>
        <div class="chips">${table.rooms.map((x) => `<button class="chip ${table.room === x.id ? 'on' : ''}" data-room="${x.id}">${esc(x.name)}</button>`).join('')}
          <button class="chip ${!table.room ? 'on' : ''}" data-room="">Other</button><button class="chip" data-do="addroom">+ Room</button></div>
        ${r && (r.address || r.mapUrl) ? `<p class="small roomloc">📍 ${esc(r.address || 'Location saved')}${r.mapUrl ? ` · <a href="${esc(r.mapUrl)}" target="_blank" rel="noopener">Open in Maps</a>` : ''}</p>` : ''}
        <p class="muted small">${r ? `With 9 seated: ${esc(SITOUT[r.sitOut]).toLowerCase()} sits out each hand. <button class="link" data-do="roomrule">Room options</button>` : 'Nobody sits out automatically.'}</p>
        <h3>Stakes</h3>
        <div class="chips">${stakeBtns}</div>
        <p class="muted small">Blinds $${table.sb} / $${table.bb}, bets $${table.small} / $${table.big}. <button class="link" data-do="custom">Change</button></p>
        <p class="muted small">Rake $${table.rakeFlop} once a flop is dealt, $${table.rakeRaised} if a preflop raise wins with no flop, none on a walk or chop. <button class="link" data-do="rake">Change</button></p>
        <h3>Seats <small class="muted">tap a name to change it · D = dealer button</small></h3>
        <button class="wide" data-do="clearseats">Clear all seats (new table)</button>
        ${rows.join('')}
        <div class="chips">
          <span class="small">Seats at table:</span>
          ${[6, 7, 8, 9, 10].map((n) => `<button class="chip ${table.numSeats === n ? 'on' : ''}" data-num="${n}">${n}</button>`).join('')}
        </div>
        <div class="chips">
          <span class="small">Bet cap per street:</span>
          ${[4, 5].map((n) => `<button class="chip ${table.cap === n ? 'on' : ''}" data-cap="${n}">${n} bets</button>`).join('')}
        </div>
        <button class="big wide go" data-do="tohand">${current ? 'Back to hand' : 'Done, go to hand'}</button>
      </div>`;
    $app.querySelectorAll('[data-btn]').forEach((el) => el.addEventListener('click', () => { table.button = +el.dataset.btn; saveTable(); renderTable(); }));
    $app.querySelectorAll('[data-out]').forEach((el) => el.addEventListener('click', () => { const x = seat(+el.dataset.out); x.out = !x.out; saveTable(); renderTable(); }));
    $app.querySelectorAll('[data-pick]').forEach((el) => el.addEventListener('click', () => pickPlayer(+el.dataset.pick)));
    $app.querySelectorAll('[data-stakes]').forEach((el) => el.addEventListener('click', () => {
      const keepRake = { rakeFlop: table.rakeFlop, rakeRaised: table.rakeRaised };
      table.stakes = el.dataset.stakes; Object.assign(table, STAKES[table.stakes], keepRake); saveTable(); renderTable();
    }));
    $app.querySelectorAll('[data-num]').forEach((el) => el.addEventListener('click', () => {
      table.numSeats = +el.dataset.num;
      if (table.button > table.numSeats) table.button = 1;
      saveTable(); renderTable();
    }));
    $app.querySelectorAll('[data-cap]').forEach((el) => el.addEventListener('click', () => { table.cap = +el.dataset.cap; saveTable(); renderTable(); }));
    $app.querySelector('[data-do=custom]').addEventListener('click', customStakes);
    $app.querySelector('[data-do=clearseats]').addEventListener('click', () => {
      if (current && current.actions.length && !current.editing) { toast('Finish or discard the hand in progress first'); return; }
      if (!confirm('Empty every seat except yours? Players and their stats are kept; they just leave the table.')) return;
      for (let k = 1; k <= table.numSeats; k++) {
        const x = seat(k);
        if (x.pid !== ME_ID) { x.pid = null; x.out = false; }
      }
      saveTable(); renderTable(); toast('Seats cleared');
    });
    $app.querySelectorAll('[data-room]').forEach((el) => el.addEventListener('click', () => {
      table.room = el.dataset.room || null;
      const rr = room();
      if (rr) { table.rakeFlop = rr.rakeFlop; table.rakeRaised = rr.rakeRaised; }
      saveTable(); renderTable();
    }));
    $app.querySelector('[data-do=addroom]').addEventListener('click', () => {
      menu('Add a card room', [
        ['📍 Find it on Google Maps', () => mapsHelp(null)],
        ['Type the name', () => {
          const name = prompt('Card room name');
          if (!name || !name.trim()) return;
          addRoom({ name: name.trim() });
        }],
      ]);
    });
    const rrb = $app.querySelector('[data-do=roomrule]');
    if (rrb) rrb.addEventListener('click', () => roomOptions(room()));
    $app.querySelector('[data-do=rake]').addEventListener('click', () => {
      const v = prompt('Rake in dollars: when a flop is dealt, and when a preflop raise wins with no flop', `${table.rakeFlop} ${table.rakeRaised}`);
      if (!v) return;
      const n = v.trim().split(/[\s,\/]+/).map(Number);
      if (n.length !== 2 || n.some((x) => !(x >= 0))) { toast('Enter 2 numbers, like 6 1'); return; }
      [table.rakeFlop, table.rakeRaised] = n;
      const rr = room();
      if (rr) { rr.rakeFlop = table.rakeFlop; rr.rakeRaised = table.rakeRaised; }
      saveTable(); renderTable();
    });
    $app.querySelector('[data-do=tohand]').addEventListener('click', () => { tab = 'hand'; render(); });
  }

  // ---------- Card room locations from Google Maps ----------
  // The Google Maps app's Share button sends the place to the tracker (share target in the
  // manifest), usually as the name, the address and a maps.app.goo.gl link. No API key needed.
  function addRoom(place) {
    const nr = { id: uid('r'), name: place.name, sitOut: 'none', rakeFlop: table.rakeFlop, rakeRaised: table.rakeRaised };
    if (place.address) nr.address = place.address;
    if (place.mapUrl) nr.mapUrl = place.mapUrl;
    table.rooms.push(nr); table.room = nr.id; saveTable();
    tab = 'table'; render();
    pickSitOutRule(nr);
  }
  function parsePlace(title, text, url) {
    const urlRe = /https?:\/\/\S+/g;
    const all = [title, text, url].filter(Boolean).join('\n');
    const links = all.match(urlRe) || [];
    const mapUrl = links.find((u) => /google\.[^/]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\./.test(u)) || links[0] || '';
    const lines = [title, text].filter(Boolean).join('\n').replace(urlRe, '').split(/\n+/)
      .map((x) => x.trim().replace(/^["“]|["”]$/g, '')).filter(Boolean);
    const uniq = lines.filter((x, i) => lines.indexOf(x) === i);
    let name = uniq[0] || '';
    let address = uniq.slice(1).join(', ');
    // Some shares put "Name, street, city" on one line.
    if (!address && /\d/.test(name) && name.includes(',')) { const i = name.indexOf(','); address = name.slice(i + 1).trim(); name = name.slice(0, i).trim(); }
    if (!name && mapUrl) { const m = mapUrl.match(/\/place\/([^/@]+)/); if (m) name = decodeURIComponent(m[1].replace(/\+/g, ' ')); }
    return { name, address, mapUrl };
  }
  // Shown when a place arrives from Google Maps (or is pasted in).
  function placeSheet(place) {
    const opts = table.rooms.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
    $modal.innerHTML = `<div class="sheet tall"><div class="sheethead"><b>📍 Place from Google Maps</b></div>
      <label class="small">Name<input id="plname" value="${esc(place.name)}" placeholder="Card room name"></label>
      <label class="small">Address<input id="pladdr" value="${esc(place.address)}" placeholder="(none shared)"></label>
      <p class="muted small">${place.mapUrl ? 'Map link saved with it, so you can open it in Maps later.' : 'No map link was shared.'}</p>
      <button class="big wide go" data-m="new">Add as a new card room</button>
      ${table.rooms.length ? `<p class="small">Or save this location on a room you already have:</p>
      <select id="plroom">${opts}</select><button class="wide" data-m="set">Save location on that room</button>` : ''}
      <div class="sheetbtns"><button data-m="close">Cancel</button></div></div>`;
    $modal.classList.add('open');
    if (table.room) { const sel = $modal.querySelector('#plroom'); if (sel) sel.value = table.room; }
    const read = () => ({ name: $modal.querySelector('#plname').value.trim(), address: $modal.querySelector('#pladdr').value.trim(), mapUrl: place.mapUrl });
    $modal.querySelector('[data-m=close]').addEventListener('click', closeModal);
    $modal.querySelector('[data-m=new]').addEventListener('click', () => {
      const pl = read();
      if (!pl.name) { toast('Type a name for the room'); return; }
      closeModal(); addRoom(pl); toast(`${pl.name} added`);
    });
    const sb = $modal.querySelector('[data-m=set]');
    if (sb) sb.addEventListener('click', () => {
      const pl = read();
      const r = table.rooms.find((x) => x.id === $modal.querySelector('#plroom').value);
      if (!r) return;
      r.address = pl.address; r.mapUrl = pl.mapUrl;
      table.room = r.id; saveTable(); closeModal();
      tab = 'table'; render(); toast(`Location saved on ${r.name}`);
    });
  }
  // How to send a place from Google Maps, plus a paste box as a backup.
  function mapsHelp(r) {
    $modal.innerHTML = `<div class="sheet tall"><div class="sheethead"><b>📍 Find it on Google Maps</b></div>
      <ol class="small steps">
        <li>Tap <b>Open Google Maps</b> below and search for the card room.</li>
        <li>Tap the place, then tap <b>Share</b>.</li>
        <li>Pick <b>Big O</b> from the share list. The tracker opens with the name and address filled in.</li>
      </ol>
      <a class="big wide btnlink" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r ? r.name : 'card room casino')}" target="_blank" rel="noopener">Open Google Maps</a>
      <p class="small">If Big O isn't in the share list, tap <b>Copy link</b> (or Copy) in Maps instead, then paste it here:</p>
      <textarea id="plpaste" rows="3" placeholder="Paste what Google Maps copied"></textarea>
      <div class="sheetbtns"><button data-m="close">Cancel</button><button class="go" data-m="use">Use pasted place</button></div></div>`;
    $modal.classList.add('open');
    $modal.querySelector('[data-m=close]').addEventListener('click', closeModal);
    $modal.querySelector('[data-m=use]').addEventListener('click', () => {
      const t = $modal.querySelector('#plpaste').value.trim();
      if (!t) { toast('Paste the place first'); return; }
      const pl = parsePlace('', t, '');
      if (r && !pl.name) pl.name = r.name;
      placeSheet(pl);
    });
  }
  function roomOptions(r) {
    if (!r) return;
    const opts = [
      ['Who sits out with 9 seated', () => pickSitOutRule(r)],
      [r.mapUrl || r.address ? '📍 Change location (Google Maps)' : '📍 Set location (Google Maps)', () => mapsHelp(r)],
    ];
    if (r.mapUrl) opts.push(['Open in Google Maps', () => window.open(r.mapUrl, '_blank', 'noopener')]);
    if (r.mapUrl || r.address) opts.push(['Remove location', () => { delete r.mapUrl; delete r.address; saveTable(); renderTable(); }]);
    opts.push(['Rename room', () => {
      const v = prompt('Card room name', r.name);
      if (!v || !v.trim()) return;
      r.name = v.trim(); saveTable(); renderTable();
    }]);
    opts.push(['Delete room', () => {
      if (!confirm(`Delete the card room "${r.name}"? Saved hands and sessions keep its name.`)) return;
      table.rooms = table.rooms.filter((x) => x.id !== r.id);
      if (table.room === r.id) table.room = null;
      saveTable(); renderTable();
    }]);
    menu(esc(r.name), opts);
  }
  // A place shared into the app arrives as index.html?title=…&text=…&url=…
  function checkShared() {
    const q = new URLSearchParams(location.search);
    if (!['title', 'text', 'url'].some((k) => q.has(k))) return;
    history.replaceState(null, '', location.pathname);
    const pl = parsePlace(q.get('title') || '', q.get('text') || '', q.get('url') || '');
    if (!pl.name && !pl.mapUrl && !pl.address) { toast('Nothing usable was shared'); return; }
    placeSheet(pl);
  }

  function pickSitOutRule(r) {
    menu(`${esc(r.name)}: with 9 seated, who sits out each hand?`, Object.keys(SITOUT).map((k) => [
      (r.sitOut === k ? '✓ ' : '') + SITOUT[k], () => { r.sitOut = k; saveTable(); renderTable(); },
    ]));
  }

  function customStakes() {
    const v = prompt('Small blind, big blind, small bet, big bet (in dollars, separated by spaces)',
      `${table.sb} ${table.bb} ${table.small} ${table.big}`);
    if (!v) return;
    const n = v.trim().split(/[\s,\/]+/).map(Number);
    if (n.length !== 4 || n.some((x) => !(x > 0))) { toast('Enter 4 numbers, like 2 6 6 12'); return; }
    [table.sb, table.bb, table.small, table.big] = n;
    table.stakes = `${table.small}/${table.big}`;
    saveTable(); renderTable();
  }

  // Name for someone you don't know: RND- plus the date and time, e.g. RND-20261214133501.
  function randomName() {
    const d = new Date(); const p = (n) => String(n).padStart(2, '0');
    const base = `RND-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const taken = new Set(Object.values(data.players).map((x) => x.name));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  }

  function seatedElsewhere(pid, s) {
    for (let k = 1; k <= table.numSeats; k++) if (k !== s && seat(k).pid === pid) return k;
    return 0;
  }

  function pickPlayer(s) {
    let q = '';
    function draw() {
      const list = Object.values(data.players)
        .filter((p) => !p.mergedInto && p.name.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))
        .slice(0, 40);
      const exact = Object.values(data.players).some((p) => !p.mergedInto && p.name.toLowerCase() === q.trim().toLowerCase());
      $modal.innerHTML = `<div class="sheet tall">
        <div class="sheethead"><b>Seat ${s}</b></div>
        <input id="pq" type="text" placeholder="Type a name or description (e.g. Red hat Mike)" value="${esc(q)}" autocomplete="off">
        ${q.trim() && !exact ? `<button class="menuitem go" data-new="1">+ Add new player "${esc(q.trim())}"</button>` : ''}
        <div class="plist">${list.map((p) => {
          const other = seatedElsewhere(p.id, s);
          return `<button class="menuitem" data-pid="${p.id}">${esc(p.name)}${other ? ` <small class="muted">(now in seat ${other}, will move)</small>` : ''}</button>`;
        }).join('')}</div>
        <button class="menuitem" data-do="randomp">🎲 Unknown player (RND- name)</button>
        <button class="menuitem" data-pid="${ME_ID}">Me (this is my seat)</button>
        <button class="menuitem" data-pid="">Empty seat</button>
        <button class="menuitem muted" data-x="1">Cancel</button>
      </div>`;
      $modal.classList.add('open');
      const inp = $modal.querySelector('#pq');
      inp.addEventListener('input', () => { q = inp.value; draw(); const i2 = $modal.querySelector('#pq'); i2.focus(); i2.setSelectionRange(q.length, q.length); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && q.trim()) $modal.querySelector('[data-new]') ? addNew() : null; });
      const nb = $modal.querySelector('[data-new]');
      if (nb) nb.addEventListener('click', addNew);
      $modal.querySelector('[data-do=randomp]').addEventListener('click', () => { q = randomName(); addNew(true); });
      $modal.querySelectorAll('[data-pid]').forEach((el) => el.addEventListener('click', () => assign(el.dataset.pid || null)));
      $modal.querySelector('[data-x]').addEventListener('click', closeModal);
    }
    async function addNew(unknown) {
      const p = { id: uid('p'), name: q.trim(), notes: '', created: Date.now(), lastSeen: Date.now() };
      if (unknown === true) p.unknown = true;
      try { await DB.put('players', p); } catch (e) { toast('Could not save player: ' + e.message); return; }
      data.players[p.id] = p;
      assign(p.id);
    }
    function assign(pid) {
      if (pid) { const other = seatedElsewhere(pid, s); if (other) seat(other).pid = null; }
      seat(s).pid = pid; seat(s).out = false;
      if (pid && data.players[pid]) { data.players[pid].lastSeen = Date.now(); DB.put('players', data.players[pid]); }
      saveTable(); closeModal(); renderTable();
    }
    draw();
    setTimeout(() => { const i = $modal.querySelector('#pq'); if (i) i.focus(); }, 50);
  }

  // ---------- Players ----------
  function fmtPct(num, den) {
    if (den === null) return `<b>${num}</b>`;
    if (!den) return '<span class="muted">–</span>';
    return `<b>${Math.round((100 * num) / den)}%</b> <small class="muted">${num}/${den}</small>`;
  }

  function opponentsRecord() {
    const s = stats();
    return Stats.combine(Object.keys(s.byPlayer).filter((id) => id !== ME_ID).map((id) => s.byPlayer[id]));
  }

  // Add a player from the Players tab (not seated anywhere yet).
  async function createPlayer(name, unknown) {
    const dup = Object.values(data.players).find((p) => !p.mergedInto && p.name.toLowerCase() === name.toLowerCase());
    if (dup) { toast(`${dup.name} is already on your list`); return; }
    const p = { id: uid('p'), name, notes: '', created: Date.now(), lastSeen: Date.now() };
    if (unknown) p.unknown = true;
    try { await DB.put('players', p); } catch (e) { toast('Could not save player: ' + e.message); return; }
    data.players[p.id] = p;
    toast(`Added ${name}`);
    renderPlayers();
  }

  function renderPlayers() {
    const s = stats();
    const opp = opponentsRecord().all;
    const list = Object.values(data.players).filter((p) => !p.mergedInto).map((p) => ({ p, r: s.byPlayer[p.id] }))
      .sort((a, b) => ((b.r ? b.r.all.hands : 0) - (a.r ? a.r.all.hands : 0)));
    const short = (st) => st ? `${Math.round(100 * st.vpip / Math.max(1, st.hands))}% / ${Math.round(100 * st.pfr / Math.max(1, st.hands))}%` : '–';
    $app.innerHTML = `
      <div class="pad">
        <div class="smallbtns"><button class="go" data-do="addp">+ Add player</button><button data-do="addrnd">🎲 Add unknown (RND-)</button></div>
        <button class="prow opp" data-pid="__opp">
          <span class="nm">All opponents <small>${opp.hands} player-hands</small></span>
          <span class="nums">${short(opp.hands ? opp : null)}</span>
        </button>
        <p class="muted small">Numbers are VPIP / preflop raise. Tap a player for everything.</p>
        ${list.map(({ p, r }) => `<button class="prow" data-pid="${p.id}">
          <span class="nm">${esc(p.name)} <small>${r ? r.all.hands : 0} hands</small></span>
          <span class="nums">${short(r && r.all.hands ? r.all : null)}</span></button>`).join('') || '<p class="muted">No players yet. Add them on the Table tab.</p>'}
        ${s.byPlayer[ME_ID] ? `<button class="prow" data-pid="${ME_ID}"><span class="nm">Me <small>${s.byPlayer[ME_ID].all.hands} hands</small></span><span class="nums">${short(s.byPlayer[ME_ID].all)}</span></button>` : ''}
      </div>`;
    $app.querySelectorAll('[data-pid]').forEach((el) => el.addEventListener('click', () => { playerView = { id: el.dataset.pid, pos: 'All' }; render(); }));
    $app.querySelector('[data-do=addp]').addEventListener('click', () => {
      const v = prompt('New player name (or a description, like Red hat Mike)');
      if (v && v.trim()) createPlayer(v.trim());
    });
    $app.querySelector('[data-do=addrnd]').addEventListener('click', () => createPlayer(randomName(), true));
  }

  function renderPlayer() {
    const id = playerView.id;
    const s = stats();
    const isOpp = id === '__opp';
    const rec = isOpp ? opponentsRecord() : (s.byPlayer[id] || { all: Stats.blank(), byPos: {} });
    const p = data.players[id];
    const name = isOpp ? 'All opponents' : pname(id);
    const posList = ['All', 'SB', 'BB', 'UTG', 'UTG1', 'UTG2', 'MP', 'MP2', 'HJ', 'CO', 'BTN'].filter((x) => x === 'All' || rec.byPos[x]);
    const cur = rec.byPos[playerView.pos] && playerView.pos !== 'All' ? rec.byPos[playerView.pos] : rec.all;
    const shown = isOpp ? [] : (s.shown[id] || []).slice().reverse();
    $app.innerHTML = `
      <div class="pad">
        <button class="link" data-do="backlist">‹ All players</button>
        <h2>${esc(name)}</h2>
        ${p ? `<textarea id="notes" placeholder="Notes about this player">${esc(p.notes || '')}</textarea>` : ''}
        <div class="chips">${posList.map((x) => `<button class="chip ${playerView.pos === x ? 'on' : ''}" data-pos="${x}">${x}</button>`).join('')}</div>
        <table class="stats">${Stats.rows(cur).map((r) => `<tr><td>${r[0]}${r[3] ? `<small>${r[3]}</small>` : ''}</td><td>${fmtPct(r[1], r[2])}</td></tr>`).join('')}</table>
        ${shown.length ? `<h3>Hands shown (${shown.length})</h3>` + shown.slice(0, 50).map((x) => `<div class="shown"><span class="cards">${cardsHtml(x.cards)}</span><small>${x.pos} · ${new Date(x.date).toLocaleDateString()}${x.board.length ? ' · board ' + x.board.map((c) => c[0] + SUIT_SYM[c[1]]).join(' ') : ''}</small></div>`).join('') : ''}
        ${p ? `<div class="smallbtns"><button data-do="rename">Rename</button><button data-do="merge">Merge into…</button></div>
          <button class="wide danger" data-do="delete">Delete this player</button>` : ''}
      </div>`;
    $app.querySelector('[data-do=backlist]').addEventListener('click', () => { playerView = null; render(); });
    $app.querySelectorAll('[data-pos]').forEach((el) => el.addEventListener('click', () => { playerView.pos = el.dataset.pos; render(); }));
    if (p) {
      const ta = $app.querySelector('#notes');
      ta.addEventListener('change', () => { p.notes = ta.value; DB.put('players', p); toast('Notes saved'); });
      $app.querySelector('[data-do=rename]').addEventListener('click', () => {
        const v = prompt('New name', p.name);
        if (v && v.trim()) { p.name = v.trim(); DB.put('players', p); render(); }
      });
      $app.querySelector('[data-do=merge]').addEventListener('click', () => mergePlayer(p));
      $app.querySelector('[data-do=delete]').addEventListener('click', () => deletePlayer(p));
    }
  }

  // Delete a player: their profile, notes and stats go away. Hands they played stay (so the other
  // players' stats and the pots stay right), with their seat shown as "Deleted player".
  async function deletePlayer(p) {
    const n = data.hands.filter((h) => Object.values(h.players).includes(p.id)).length;
    if (!confirm(`Delete ${p.name}? Their notes and stats will be gone for good. The ${n} hand${n === 1 ? '' : 's'} they played stay, with their seat shown as "Deleted player".`)) return;
    const changed = [];
    data.hands.forEach((h) => {
      let hit = false;
      Object.keys(h.players).forEach((s) => { if (h.players[s] === p.id) { h.players[s] = DELETED_ID; hit = true; } });
      if (hit) changed.push(h);
    });
    try {
      await DB.putMany('hands', changed);
      await DB.del('players', p.id);
    } catch (e) { toast('Could not delete: ' + e.message); return; }
    // Players merged into this one earlier point at it; drop those leftovers too.
    const leftovers = Object.values(data.players).filter((o) => o.mergedInto === p.id);
    if (leftovers.length) await DB.delMany('players', leftovers.map((o) => o.id));
    leftovers.forEach((o) => { delete data.players[o.id]; });
    delete data.players[p.id];
    for (let k = 1; k <= table.numSeats; k++) if (seat(k).pid === p.id) seat(k).pid = null;
    if (current) Object.keys(current.players).forEach((s) => { if (current.players[s] === p.id) current.players[s] = DELETED_ID; });
    saveTable(); saveCurrent(); invalidateStats();
    playerView = null; render();
    toast(`${p.name} deleted`);
  }

  // Merge a duplicate player into another: all their hands move over.
  function mergePlayer(p) {
    const others = Object.values(data.players).filter((o) => o.id !== p.id && !o.mergedInto).sort((a, b) => a.name.localeCompare(b.name));
    menu(`Merge "${esc(p.name)}" into… (their hands move to that player)`, others.map((o) => [o.name, async () => {
      if (!confirm(`Move all of ${p.name}'s hands to ${o.name}?`)) return;
      const changed = [];
      data.hands.forEach((h) => {
        let hit = false;
        Object.keys(h.players).forEach((s) => { if (h.players[s] === p.id) { h.players[s] = o.id; hit = true; } });
        if (hit) changed.push(h);
      });
      await DB.putMany('hands', changed);
      if (p.notes) o.notes = (o.notes ? o.notes + '\n' : '') + p.notes;
      p.mergedInto = o.id;
      await DB.putMany('players', [p, o]);
      for (let k = 1; k <= table.numSeats; k++) if (seat(k).pid === p.id) seat(k).pid = o.id;
      saveTable(); invalidateStats();
      playerView = { id: o.id, pos: 'All' }; render();
      toast('Merged');
    }]));
  }

  // ---------- Session browser ----------
  // Newest first; the running session (if any) is on top.
  function allSessions() {
    const list = pastSessions.slice().reverse();
    if (session) list.unshift(Object.assign({ running: true }, session));
    return list;
  }
  function sessionRow(x) {
    const sum = sessionSummary(x.id);
    const end = x.running ? (sum.lastHand || Date.now()) : x.end;
    return `<button class="hrow" data-sess="${x.id}"><span>${x.running ? '<b class="pos">Now</b> · ' : ''}${new Date(x.start).toLocaleDateString()} · ${esc(x.room || '')} · $${esc(x.stakes)} · ${hoursText(x.start, end)}</span>
      <span>${sum.hands} hands · you <b class="${sum.net > 0 ? 'pos' : sum.net < 0 ? 'neg' : ''}">${signed(sum.net)}</b>${sum.unknown ? ` <small class="muted">(${sum.unknown} missing cards)</small>` : ''}</span></button>`;
  }
  function renderSessionPage() {
    const x = allSessions().find((y) => y.id === sessionView);
    if (!x) { sessionView = null; renderMore(); return; }
    const sum = sessionSummary(x.id);
    const hands = data.hands.filter((h) => h.sessionId === x.id);
    const end = x.running ? (sum.lastHand || Date.now()) : x.end;
    $app.innerHTML = `
      <div class="pad">
        <button data-do="backsess">‹ All sessions</button>
        <h2>${esc(x.room || 'Session')} · $${esc(x.stakes)}${x.running ? ' · <span class="pos">running now</span>' : ''}</h2>
        <p>${new Date(x.start).toLocaleString([], { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${hoursText(x.start, end)}<br>
        ${sum.hands} hands · you <b class="${sum.net > 0 ? 'pos' : sum.net < 0 ? 'neg' : ''}">${signed(sum.net)}</b>${sum.unknown ? ` <small class="muted">(not counting ${sum.unknown} hand${sum.unknown > 1 ? 's' : ''} missing showdown cards)</small>` : ''}</p>
        ${tableStatsHtml(x.id) || ''}
        <h3>Hands (newest first)</h3>
        <p class="muted small">Tap a hand to see it, edit it or delete it.</p>
        ${hands.map((h, i) => handLine(h, i + 1)).reverse().join('') || '<p class="muted">No hands in this session.</p>'}
        <h3>Delete</h3>
        <button class="wide danger" data-do="delsess">Delete this session and its ${hands.length} hand${hands.length === 1 ? '' : 's'}</button>
        <p class="muted small">Removes the session, every hand in it and their photos from this phone for good. Player stats are recounted without them.</p>
      </div>`;
    $app.querySelector('[data-do=backsess]').addEventListener('click', () => { sessionView = null; render(); window.scrollTo(0, 0); });
    $app.querySelectorAll('[data-hand]').forEach((el) => el.addEventListener('click', () => handDetail(el.dataset.hand)));
    $app.querySelector('[data-do=delsess]').addEventListener('click', () => deleteSession(x));
  }
  async function deleteSession(x) {
    if (current && current.editing && current.sessionId === x.id) { toast('Finish or cancel the hand you are editing first'); return; }
    const hands = data.hands.filter((h) => h.sessionId === x.id);
    if (!confirm(`Delete this session and all ${hands.length} of its hands for good?`)) return;
    if (hands.length > 5 && !confirm(`Are you sure? ${hands.length} hands will be gone and cannot be brought back.`)) return;
    try {
      const photos = [];
      hands.forEach((h) => (h.photos || []).forEach((ph) => photos.push(ph)));
      if (x.running && current && !current.editing && current.sessionId === x.id) (current.photos || []).forEach((ph) => photos.push(ph));
      if (photos.length) await DB.delMany('photos', photos);
      if (hands.length) await DB.delMany('hands', hands.map((h) => h.id));
    } catch (e) { toast('Could not delete: ' + e.message); return; }
    const gone = new Set(hands.map((h) => h.id));
    data.hands = data.hands.filter((h) => !gone.has(h.id));
    pastSessions = pastSessions.filter((y) => y.id !== x.id);
    if (x.running) {
      session = null;
      if (current && !current.editing && current.sessionId === x.id) { current = null; saveCurrent(); }
    }
    saveSession(); invalidateStats();
    sessionView = null; render(); window.scrollTo(0, 0);
    toast(`Session deleted (${hands.length} hand${hands.length === 1 ? '' : 's'})`);
  }

  // ---------- More: export, backup, history ----------
  function renderMore() {
    if (sessionView) { renderSessionPage(); return; }
    const recent = data.hands.slice(-30).reverse();
    $app.innerHTML = `
      <div class="pad">
        <h3>Handheld remote</h3>
        <button class="wide" data-do="remote">🎮 Set up remote buttons</button>
        <p class="muted small">${esc(remoteSummary())}</p>
        <h3>Sessions</h3>
        ${allSessions().length ? allSessions().slice(0, 30).map((x) => sessionRow(x)).join('') : '<p class="muted small">No sessions yet.</p>'}
        <p class="muted small">Tap a session to see its hands, edit or delete them, or delete the whole session.</p>
        <h3>Send to your PC</h3>
        <button class="big wide" data-do="export">Export everything (backup + stats)</button>
        <p class="muted small">Makes one file with every hand, every player and the opponent averages for the simulator. Save it to Google Drive or email it to yourself, then copy it into the BigOSim\\tracker\\data folder.</p>
        <button class="wide" data-do="csv">Export player stats as a spreadsheet (CSV)</button>
        <h3>Photos</h3>
        <p class="small" id="photoinfo">Counting photos…</p>
        <div class="smallbtns"><button data-do="oldphotos">Delete old photos…</button><button data-do="allphotos">Delete all photos</button></div>
        <p class="muted small">Photos stay on this phone only and are not part of the export file.</p>
        <h3>Restore</h3>
        <button class="wide" data-do="import">Load a backup file</button>
        <input type="file" id="importfile" accept=".json,application/json" hidden>
        <p class="muted small">Adds the hands and players from a backup. Hands already on this phone are not duplicated.</p>
        <h3>Recent hands</h3>
        ${recent.map((h) => handLine(h)).join('') || '<p class="muted">No hands saved yet.</p>'}
        <p class="muted small">Big O Tracker ${APP_VERSION} · ${data.hands.length} hands · ${Object.keys(data.players).length} players · data is stored only on this phone</p>
      </div>`;
    $app.querySelector('[data-do=export]').addEventListener('click', exportAll);
    $app.querySelector('[data-do=remote]').addEventListener('click', setupRemote);
    $app.querySelector('[data-do=csv]').addEventListener('click', exportCsv);
    const fi = $app.querySelector('#importfile');
    $app.querySelector('[data-do=import]').addEventListener('click', () => fi.click());
    fi.addEventListener('change', () => { if (fi.files[0]) importFile(fi.files[0]); });
    $app.querySelectorAll('[data-hand]').forEach((el) => el.addEventListener('click', () => handDetail(el.dataset.hand)));
    $app.querySelectorAll('[data-sess]').forEach((el) => el.addEventListener('click', () => { sessionView = el.dataset.sess; render(); window.scrollTo(0, 0); }));
    DB.photoIndex().then((idx) => {
      const el = document.getElementById('photoinfo');
      if (!el) return;
      const mb = idx.reduce((a, p) => a + p.size, 0) / 1e6;
      el.textContent = `${idx.length} photos saved, using ${mb.toFixed(1)} MB.`;
    });
    $app.querySelector('[data-do=oldphotos]').addEventListener('click', () => {
      const v = prompt('Delete photos older than how many days? (Hands and stats are kept.)', '30');
      const days = Number(v);
      if (!v || !(days >= 0)) return;
      clearPhotos(Date.now() - days * 864e5);
    });
    $app.querySelector('[data-do=allphotos]').addEventListener('click', () => {
      if (confirm('Delete every saved photo? Hands and stats are kept.')) clearPhotos(Infinity);
    });
  }

  async function clearPhotos(before) {
    const keep = new Set(current && current.photos ? current.photos : []);
    const idx = (await DB.photoIndex()).filter((p) => p.date < before && !keep.has(p.id));
    const gone = new Set(idx.map((p) => p.id));
    await DB.delMany('photos', [...gone]);
    const changed = data.hands.filter((h) => (h.photos || []).some((x) => gone.has(x)));
    changed.forEach((h) => { h.photos = h.photos.filter((x) => !gone.has(x)); });
    await DB.putMany('hands', changed);
    toast(`Deleted ${gone.size} photos`);
    render();
  }

  function heroNetText(h, st) {
    const hs = Object.keys(h.players).find((k) => h.players[k] === ME_ID);
    if (!hs) return '';
    let n = null;
    try { const r = HandEval.settle(h, st); if (r.status === 'complete') n = r.players[hs].net; } catch (e) { /* ignore */ }
    if (n === null && st.players[hs].folded) n = -st.players[hs].invested;
    if (n === null) return ' · you ?';
    return ` · you <b class="${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}">${signed(n)}</b>`;
  }
  function handLine(h, num) {
    const st = Engine.replay(h);
    const live = st.order.filter((s) => !st.players[s].folded);
    const d = new Date(h.date);
    return `<button class="hrow" data-hand="${h.id}"><span>${num ? `<b>#${num}</b> · ` : ''}${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
      <span>${STREET_NAME[st.street]} · ${money(st.pot)} · ${st.result === 'showdown' ? live.length + ' at showdown' : 'won uncontested'}${heroNetText(h, st)}</span></button>`;
  }

  function handDetail(id) {
    const h = data.hands.find((x) => x.id === id);
    if (!h) return;
    const st = Engine.replay(h);
    const lines = [];
    let street = -1;
    st.events.forEach((e) => {
      if (e.street !== street) { street = e.street; lines.push(`<div class="hstreet">${STREET_NAME[street]}${street > 0 && h.board.length ? ' ' + h.board.slice(0, street + 2).map((c) => c[0] + SUIT_SYM[c[1]]).join(' ') : ''}</div>`); }
      lines.push(`<div>${e.pos} ${esc(pname(h.players[e.seat]))}: <span class="act a-${e.act}">${ACT_WORD[e.act]}</span></div>`);
    });
    Object.keys(h.shown || {}).forEach((s) => lines.push(`<div>${esc(pname(h.players[s]))} showed <span class="cards">${cardsHtml(h.shown[s])}</span></div>`));
    lines.push(handCheckHtml(h, st));
    $modal.innerHTML = `<div class="sheet tall"><div class="sheethead"><b>Hand ${new Date(h.date).toLocaleString()}</b></div>
      <div class="hist">${lines.join('')}</div>
      ${(h.photos || []).length ? `<button class="wide" data-m="photos">📷 See ${h.photos.length} photo${h.photos.length > 1 ? 's' : ''}</button>` : ''}
      <div class="sheetbtns"><button data-m="del">Delete hand</button><button data-m="edit">Edit hand</button><button class="go" data-m="close">Close</button></div></div>`;
    $modal.classList.add('open');
    $modal.querySelector('[data-m=close]').addEventListener('click', closeModal);
    $modal.querySelector('[data-m=edit]').addEventListener('click', () => editHand(id));
    const pb = $modal.querySelector('[data-m=photos]');
    if (pb) pb.addEventListener('click', () => viewHandPhotos(id, false, () => handDetail(id)));
    $modal.querySelector('[data-m=del]').addEventListener('click', async () => {
      if (!confirm('Delete this hand for good, with its photos?')) return;
      if ((h.photos || []).length) await DB.delMany('photos', h.photos);
      await DB.del('hands', id);
      data.hands = data.hands.filter((x) => x.id !== id);
      invalidateStats(); closeModal(); render();
    });
  }

  function stamp() {
    const d = new Date(); const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  async function shareOrDownload(name, text, type) {
    const blob = new Blob([text], { type });
    const file = new File([blob], name, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function exportAll() {
    const opp = opponentsRecord();
    const byPos = {};
    Object.keys(opp.byPos).forEach((pos) => { byPos[pos] = Stats.profileSummary({ all: opp.byPos[pos] }); });
    const out = {
      app: 'bigo-tracker', format: 1, version: APP_VERSION, exported: new Date().toISOString(),
      note: 'opponent_summary uses the same terms as config/profiles/typical_live.toml (fractions 0-1). hands[] is the full record.',
      opponent_summary: { all: Stats.profileSummary(opp), by_position: byPos },
      players: Object.values(data.players),
      sessions: pastSessions.concat(session ? [session] : []),
      rooms: table.rooms,
      hands: data.hands,
    };
    shareOrDownload(`bigo-tracker-${stamp()}.json`, JSON.stringify(out, null, 1), 'application/json');
  }

  function exportCsv() {
    const s = stats();
    const header = ['player', 'position'];
    const sample = Stats.rows(Stats.blank());
    sample.forEach((r) => { header.push(r[0]); if (r[2] !== null) header.push(r[0] + ' (out of)'); });
    const lines = [header];
    const addRec = (name, rec) => {
      [['All', rec.all]].concat(Object.keys(rec.byPos).map((k) => [k, rec.byPos[k]])).forEach(([pos, st]) => {
        const row = [name, pos];
        Stats.rows(st).forEach((r) => {
          if (r[2] === null) row.push(r[1]);
          else { row.push(r[2] ? (100 * r[1] / r[2]).toFixed(1) : ''); row.push(r[2]); }
        });
        lines.push(row);
      });
    };
    addRec('ALL OPPONENTS', opponentsRecord());
    Object.keys(s.byPlayer).forEach((id) => addRec(pname(id), s.byPlayer[id]));
    const csv = lines.map((r) => r.map((v) => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
    shareOrDownload(`bigo-stats-${stamp()}.csv`, csv, 'text/csv');
  }

  async function importFile(file) {
    let obj;
    try { obj = JSON.parse(await file.text()); } catch (e) { toast('That file is not a backup'); return; }
    if (!obj || obj.app !== 'bigo-tracker') { toast('That file is not a Big O Tracker backup'); return; }
    const haveH = new Set(data.hands.map((h) => h.id));
    const newHands = (obj.hands || []).filter((h) => !haveH.has(h.id));
    const newPlayers = (obj.players || []).filter((p) => !data.players[p.id]);
    await DB.putMany('players', newPlayers);
    await DB.putMany('hands', newHands);
    newPlayers.forEach((p) => { data.players[p.id] = p; });
    data.hands = data.hands.concat(newHands).sort((a, b) => a.date - b.date);
    invalidateStats();
    toast(`Added ${newHands.length} hands and ${newPlayers.length} players`);
    render();
  }

  // ---------- Handheld remote (Bluetooth controller or keyboard) ----------
  // Works with a game controller in Android mode (read through the browser's gamepad support) and with
  // remotes that act as a keyboard. Each button is taught once on the "Set up remote" screen.
  const REMOTE_ACTIONS = [
    ['fold', 'Fold'], ['call', 'Check / Call'], ['raise', 'Bet / Raise'], ['undo', 'Undo'],
    ['next', 'Save hand & next / Deal / Start session'], ['board', 'Enter board cards'],
    ['photo', 'Photo'], ['names', 'Names ⇄ seat numbers'],
  ];
  let remoteMap = DB.loadLocal('bigo.remote', {}); // input id -> action
  let learning = null; // function called with the next input id while teaching buttons
  let padPrev = {};
  let padLoop = 0;

  function onRemoteInput(id) {
    if (learning) { learning(id); return; }
    const action = remoteMap[id];
    if (action) runRemote(action);
  }

  function runRemote(action) {
    if ($modal.classList.contains('open')) {
      // In a menu or card picker, only Undo does something: it closes the window.
      if (action === 'undo') closeModal();
      return;
    }
    if (action === 'names') { table.hideNames = !table.hideNames; saveTable(); render(); return; }
    if (tab !== 'hand') { tab = 'hand'; render(); return; }
    if (action === 'next') {
      if (!current) { if (session) newHand(); else startSession(); return; }
      if (current.phase === 'showdown') { saveHand(); return; }
      toast('The hand is not over yet');
      return;
    }
    if (!current) return;
    if (action === 'undo') { if (current.actions.length) undo(); return; }
    if (action === 'board') { editBoard(); return; }
    if (action === 'photo') { photoMenu(); return; }
    if (current.phase !== 'play') return;
    const st = Engine.replay(current);
    const b = Engine.buttonLabels(st);
    if (!b) return;
    if (action === 'fold') act(st.toAct, 'F');
    else if (action === 'call') act(st.toAct, b.callAct);
    else if (action === 'raise') { if (b.canRaise) act(st.toAct, b.raiseAct); else toast('Betting is capped'); }
  }

  // Keyboard-style remotes
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (e.repeat) return;
    const id = 'key:' + (e.code || e.key);
    if (learning || remoteMap[id]) { e.preventDefault(); onRemoteInput(id); }
  });

  // Game controllers: check the buttons many times a second while one is connected.
  function pollPads() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let any = false;
    for (const gp of pads) {
      if (!gp) continue;
      any = true;
      gp.buttons.forEach((btn, i) => {
        const id = `pad:b${i}`, down = btn.pressed || btn.value > 0.5;
        if (down && !padPrev[id]) onRemoteInput(id);
        padPrev[id] = down;
      });
      gp.axes.forEach((v, i) => {
        // Many small controllers report the D-pad as two axes.
        [['-', v < -0.6], ['+', v > 0.6]].forEach(([dir, down]) => {
          const id = `pad:a${i}${dir}`;
          if (down && !padPrev[id]) onRemoteInput(id);
          padPrev[id] = down;
        });
      });
    }
    padLoop = any ? requestAnimationFrame(pollPads) : 0;
  }
  window.addEventListener('gamepadconnected', () => {
    if (!padLoop) padLoop = requestAnimationFrame(pollPads);
    toast('Controller connected');
  });
  window.addEventListener('gamepaddisconnected', () => toast('Controller disconnected'));

  // Teach the buttons one action at a time.
  function setupRemote() {
    if (!padLoop) padLoop = requestAnimationFrame(pollPads);
    const newMap = {};
    let i = 0;
    function step() {
      if (i >= REMOTE_ACTIONS.length) {
        learning = null;
        remoteMap = newMap; DB.saveLocal('bigo.remote', remoteMap);
        closeModal(); render(); toast('Remote ready');
        return;
      }
      const [key, label] = REMOTE_ACTIONS[i];
      $modal.innerHTML = `<div class="sheet"><div class="sheethead"><b>Set up remote</b><span>${i + 1}/${REMOTE_ACTIONS.length}</span></div>
        <p>Press the button you want for:</p><h2 class="center">${esc(label)}</h2>
        <p class="muted small">No response? Press any button on the remote once so the phone notices it, then press again. Make sure it's paired in Android mode (B + Start).</p>
        <div class="sheetbtns"><button data-m="skip">Skip</button><button data-m="cancel">Cancel</button></div></div>`;
      $modal.classList.add('open');
      $modal.querySelector('[data-m=skip]').addEventListener('click', () => { i++; step(); });
      $modal.querySelector('[data-m=cancel]').addEventListener('click', () => { learning = null; closeModal(); });
      learning = (id) => {
        if (newMap[id]) { toast('That button is already used for ' + REMOTE_ACTIONS.find((a) => a[0] === newMap[id])[1]); return; }
        newMap[id] = key; if (navigator.vibrate) navigator.vibrate(20);
        i++; step();
      };
    }
    step();
  }
  function remoteSummary() {
    const ids = Object.keys(remoteMap);
    if (!ids.length) return 'No remote set up yet.';
    return REMOTE_ACTIONS.filter(([k]) => ids.some((id) => remoteMap[id] === k)).map(([, l]) => l).join(' · ') + ' are set.';
  }

  // ---------- Offline support ----------
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  start();
})();
