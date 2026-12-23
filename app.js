/* Eridion bid page: opens the page with the link's code, then runs the saved conversation.
   Everything people type is shown with textContent, never as HTML. */
(function () {
'use strict';
var C = window.BID, $ = function (id) { return document.getElementById(id); };
var enc = new TextEncoder();

/* ---------- small helpers ---------- */
function h(tag, attrs) {
  var n = document.createElement(tag);
  for (var k in attrs || {}) {
    var v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (var i = 2; i < arguments.length; i++) if (arguments[i] != null && arguments[i] !== false) n.append(arguments[i]);
  return n;
}
var store = {
  get: function (k) { try { return localStorage.getItem('bid:' + k); } catch (e) { return mem[k] || null; } },
  set: function (k, v) { mem[k] = v; try { v == null || v === '' ? localStorage.removeItem('bid:' + k) : localStorage.setItem('bid:' + k, v); } catch (e) {} }
}, mem = {};
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  var s = Array.from(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
  return s.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
async function sha(s) {
  var d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return Array.from(new Uint8Array(d), function (x) { return x.toString(16).padStart(2, '0'); }).join('');
}
var fmtT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
var fmtL = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' });
function when(iso) { var d = new Date(iso); return h('time', { datetime: iso, title: fmtL.format(d) }, fmtT.format(d)); }

/* ---------- opening the page ---------- */
var pageKey = null;
async function unlock(code) {
  var base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(C.salt), iterations: C.rounds },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
async function openFile(name) {
  var r = await fetch('c/' + name);
  if (!r.ok) throw new Error('fetch');
  var b = await r.arrayBuffer();
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, pageKey, b.slice(12));
}
function lazyImages(root) {
  async function load(img, tries) {
    try {
      var u = URL.createObjectURL(new Blob([await openFile(img.dataset.f)], { type: img.dataset.t }));
      img.onload = function () { img.classList.add('shown'); };
      img.src = u; img.removeAttribute('data-f');
    } catch (e) { if (tries < 3) setTimeout(load, 1500 * (tries + 1), img, tries + 1); }
  }
  var io = new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); load(e.target, 0); } });
  }, { rootMargin: '900px 0px' });
  root.querySelectorAll('img[data-f]').forEach(function (i) { io.observe(i); });
}
function gate(msg, form) { $('gatemsg').textContent = msg; $('gateform').hidden = !form; $('gatebar').hidden = form; }

async function start() {
  if (C.preview) { await show('preview'); return; }
  if (!(window.crypto && crypto.subtle)) { gate('Please open this page in an up-to-date browser.', false); $('gatebar').hidden = true; return; }
  var u = new URL(location.href), code = u.searchParams.get('k') || store.get('code');
  if (!code) return gate('Enter the page code from Eridion\u2019s email.', true);
  await tryCode(code.trim().toLowerCase());
}
async function tryCode(code) {
  gate('Opening', false);
  var raw;
  try { raw = await fetch('c/' + C.content, { cache: 'no-cache' }); if (!raw.ok) throw 0; raw = await raw.arrayBuffer(); }
  catch (e) { gate('This page couldn\u2019t load. Check your connection, then reload.', false); $('gatebar').hidden = true; return; }
  try {
    pageKey = await unlock(code);
    var c = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, pageKey, raw.slice(12))));
    store.set('code', code);
    var u = new URL(location.href);
    if (u.searchParams.get('k') !== code) { u.searchParams.set('k', code); history.replaceState(null, '', u); }
    document.title = c.title; $('page').innerHTML = c.html; // our own page, unlocked
    await show(code);
  } catch (e) {
    if ($('page').innerHTML && window.console) console.error(e);
    if ($('page').innerHTML) return;
    store.set('code', null); gate('That code doesn\u2019t open this page. Check it, or ask Erika for a new link.', true); $('gatecode').focus();
  }
}
$('gateform').addEventListener('submit', function (e) { e.preventDefault(); var v = $('gatecode').value.trim().toLowerCase(); if (v) tryCode(v); });

async function show(code) {
  var saved = store.get('theme'); if (saved) document.documentElement.setAttribute('data-theme', saved);
  $('gate').hidden = true; $('page').hidden = false;
  lazyImages($('page'));
  window.initPage();
  new MutationObserver(function () { store.set('theme', document.documentElement.getAttribute('data-theme')); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  await conversation(code);
}

/* ---------- the conversation ---------- */
var api, channel, S = { threads: [], entries: [], log: [], team: null }, ready = false;
var writer = store.get('writer') || (uuid() + uuid()); store.set('writer', writer);
var door, seen = +(store.get('seen') || -1), lastLog = null, myIds = {}, boxes = {}, live = false, people = 1, typing = {};

var WORDS = {
  bad_link: 'This link no longer opens the questions. Please ask Erika for a new one.',
  name_taken: 'Please use your own name. Only Eridion can post as Eridion.',
  empty_name: 'Please add your name, so everyone knows who wrote this.',
  long_name: 'That name is too long. Please keep it under 60 characters.',
  empty_body: 'Please write something first.',
  long_body: 'That\u2019s over 4,000 characters. Please split it into two.',
  too_many_links: 'Please keep it to five links or fewer.',
  slow_down: 'That\u2019s a lot in a few minutes. Your words are still here; please save again in a little while.',
  changed_meanwhile: 'This changed in another window. Your words are still here; check the newest version, then save again.',
  not_yours: 'Only the person who wrote this can change it, from the same browser.'
};
function why(e) {
  var m = (e && e.message) || '';
  for (var k in WORDS) if (m.indexOf(k) >= 0) return WORDS[k];
  return 'That didn\u2019t save. Your words are still here. Check your connection, then save again.';
}
async function rpc(fn, args) {
  args = Object.assign({ p_door: door, p_writer: writer }, args);
  var t, r = await Promise.race([api.rpc(fn, args), new Promise(function (_, no) { t = setTimeout(no, 15000, new Error('timeout')); })]);
  clearTimeout(t);
  if (r.error) throw r.error;
  return r.data;
}

var loading = null, again = false, fails = 0, timer;
function refresh() {
  if (loading) { again = true; return loading; }
  loading = (async function () {
    try {
      var d = await rpc('eridion_bid_load', {});
      S = d; fails = 0; ready = true; $('convnotice').hidden = true; draw();
    } catch (e) {
      fails++;
      $('convnotice').hidden = false;
      $('convnotice').textContent = /bad_link/.test((e && e.message) || '') ? WORDS.bad_link
        : ready ? 'We can\u2019t reach the saved answers right now, so new ones may not show yet. Trying again.' : 'We can\u2019t load the saved answers right now. Trying again.';
      drawLive();
    } finally { loading = null; plan(); }
    if (again) { again = false; setTimeout(refresh, 250); }
  })();
  return loading;
}
function plan() {
  clearTimeout(timer);
  timer = setTimeout(function () { if (document.hidden) plan(); else refresh(); }, fails ? Math.min(30000, 2000 * fails) : live ? 45000 : 8000);
}

async function conversation(code) {
  door = await sha('door:' + code);
  api = C.preview ? window.previewStore(C) : window.supabase.createClient(C.url, C.key, { auth: { storageKey: 'bid-eridion', detectSessionInUrl: false } });
  buildFrame();
  if (C.preview) $('conv').before(h('p', { class: 'notice' }, 'This is a private preview. What you type here stays in this browser and reaches no one. To try answering as Eridion, press Eridion sign-in at the bottom.'));
  var moved = false; ['wheel', 'touchmove', 'keydown', 'pointerdown'].forEach(function (k) { addEventListener(k, function () { moved = true; }, { once: true, passive: true }); });
  await refresh();
  if (!moved && location.hash.length > 1 && $(location.hash.slice(1))) $(location.hash.slice(1)).scrollIntoView({ behavior: 'instant' });
  setTimeout(function () { document.documentElement.classList.add('ready'); }, 600); // smooth scrolling only once the page has settled
  var topic = 'bid-' + (await sha('live:' + code)).slice(0, 32);
  channel = api.channel(topic, { config: { presence: { key: uuid() } } })
    .on('broadcast', { event: 'changed' }, function () { refresh(); })
    .on('broadcast', { event: 'typing' }, function (m) {
      var id = m && m.payload && String(m.payload.thread || '');
      if (boxes[id]) { typing[id] = Date.now() + 5000; drawTyping(); }
    })
    .on('presence', { event: 'sync' }, function () { people = Math.max(1, Object.keys(channel.presenceState()).length); drawLive(); })
    .subscribe(function (st) {
      var was = live; live = st === 'SUBSCRIBED'; drawLive();
      if (live) channel.track({ here: 1 });
      if (live !== was) refresh();
    });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) markSeen(); else { document.title = document.title.replace(/^\(\d+\) /, ''); missed = 0; refresh(); }
  });
  window.addEventListener('online', refresh); window.addEventListener('pagehide', markSeen);
  setInterval(drawTyping, 1500);
  countVisit();
  if (location.hash.slice(0, 3) === '#e-') flash(location.hash.slice(1));
}
var missed = 0;
function markSeen() { if (ready && S.log.length) store.set('seen', S.log[S.log.length - 1].id); }

/* ---------- visits: the time only, never who ---------- */
/* Adding &count=no to the link leaves this browser out for good. A browser that has signed in as Eridion is left out too. */
(function () {
  var u = new URL(location.href);
  if (u.searchParams.get('count') === 'no') { store.set('nocount', '1'); u.searchParams.delete('count'); history.replaceState(null, '', u); }
})();
function countVisit() {
  if (C.preview) return;
  var seconds = 0, t = setInterval(function () {
    if (document.hidden || !ready) return;
    if (S.team || store.get('nocount') || navigator.webdriver || Date.now() - (+store.get('counted') || 0) < 18e5) return clearInterval(t);
    if (++seconds < 5) return;
    clearInterval(t);
    rpc('eridion_bid_visit', { p_writer: undefined }).then(function () { store.set('counted', String(Date.now())); }, function () {}); // counting never gets in a visitor's way
  }, 1000);
}
var visitsOpen = false;
async function drawVisits() {
  if (!S.team || C.preview) return;
  var v = null; try { v = await rpc('eridion_bid_visits', { p_writer: undefined }); } catch (e) {}
  var b = $('teambar'); if (!b || !S.team) return;
  var old = $('visits'), n = h('div', { id: 'visits', class: 'visits' });
  if (!v) n.append('Visits aren\u2019t being counted yet.');
  else {
    var list = h('ul', { hidden: !visitsOpen }); v.times.forEach(function (t) { list.append(h('li', {}, when(t))); });
    n.append(h('span', {}, v.total + (v.total === 1 ? ' visit' : ' visits') + ' since ' + fmtT.format(new Date(v.since)) + (v.total ? ', latest ' + fmtT.format(new Date(v.times[0])) : '') + '. Only you see this.'));
    if (v.total) n.append(' ', h('button', { class: 't', type: 'button', 'aria-expanded': String(visitsOpen), onclick: function () { visitsOpen = !visitsOpen; list.hidden = !visitsOpen; this.setAttribute('aria-expanded', String(visitsOpen)); this.textContent = visitsOpen ? 'Hide times' : 'See times'; } }, visitsOpen ? 'Hide times' : 'See times'), list);
  }
  if (old && old.contains(document.activeElement)) return;
  old ? old.replaceWith(n) : b.append(n);
}

/* ---------- page furniture ---------- */
var printed = []; // the questions printed on the page: {id, li}
function buildFrame() {
  document.querySelectorAll('ol.qs li[data-thread]').forEach(function (li) { printed.push({ id: li.dataset.thread, li: li }); });
  $('conv').append(
    h('div', {}, h('b', { id: 'convcount' }, '\u00a0')),
    h('div', { class: 'segs', id: 'segs' }),
    h('span', { class: 'live', id: 'live' }, h('i', {}), h('span', { id: 'livetext' }, 'Connecting')));
  $('conv').after(h('p', { class: 'notice', id: 'convnotice', role: 'status', hidden: true }));
  printed.forEach(function (p) { p.li.append(threadBox(p.id, true)); });
  $('askbox').append(composer({ key: 'ask', label: 'Your question', button: 'Save question', room: true,
    placeholder: 'For example, what you\u2019d like to know about a room, the glass, or the hardware',
    save: function (v) { return add(null, v); } }));
  document.querySelectorAll('.qa[data-room]').forEach(roomAsk);
  document.body.append(
    h('a', { class: 'jump away', id: 'jump', href: '#questions' }, 'Open questions'),
    h('div', { class: 'sr', id: 'say', role: 'status', 'aria-live': 'polite' }));
  var vis = {}, io = new IntersectionObserver(function (es) {
    es.forEach(function (e) { vis[e.target.id] = e.isIntersecting; });
    $('jump').classList.toggle('away', vis.qzone || vis.top);
  });
  document.querySelector('#page header').id = 'top';
  io.observe($('top')); io.observe($('qzone'));
  $('teamlink').addEventListener('click', function () { S.team ? signOut() : signIn(); });
}
function say(t) { $('say').textContent = ''; setTimeout(function () { $('say').textContent = t; }, 60); }

function drawLive() {
  $('live').classList.toggle('on', live && !fails);
  $('livetext').textContent = fails ? 'Reconnecting' : live ? 'Live' + (people > 1 ? ', ' + people + ' people here now' : '') : 'Saved answers load every few seconds';
}
function drawTyping() {
  for (var id in boxes) { var on = (typing[id] || 0) > Date.now(); var t = boxes[id].typing; if (t.hidden === on) { t.hidden = !on; t.textContent = on ? 'Someone is writing here\u2026' : ''; } }
}
var lastTyped = 0;
function tellTyping(thread) {
  if (!live || !thread || Date.now() - lastTyped < 2500) return;
  lastTyped = Date.now(); try { channel.send({ type: 'broadcast', event: 'typing', payload: { thread: thread } }); } catch (e) {}
}

/* ---------- reading the state ---------- */
function thread(id) { return S.threads.find(function (t) { return t.id === id; }); }
function entriesOf(id) { return S.entries.filter(function (e) { return e.thread === id; }); }
function status(id, origin) {
  var t = thread(id), es = entriesOf(id).filter(function (e) { return e.state === 'live'; });
  if (t && t.settled) return ['Settled', true];
  var last = es.filter(function (e) { return e.kind === 'reply' && e.side !== origin; }).pop();
  return last ? ['Answered', true] : ['Not answered yet', false];
}
function label(id) {
  var i = printed.findIndex(function (p) { return p.id === id; });
  if (i >= 0) return 'question ' + (i + 1);
  var t = thread(id); if (!t) return 'a question';
  var same = S.threads.filter(function (x) { return x.origin === t.origin && !/^q\d/.test(x.id); }), n = same.indexOf(t) + 1;
  return t.origin === 'eridion' ? 'question ' + (printed.length + n) : 'client question ' + n;
}
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* ---------- writing ---------- */
async function add(threadId, v) {
  myIds[v.id] = 1;
  await rpc('eridion_bid_add', { p_id: v.id, p_name: v.name, p_body: v.body, p_thread: threadId, p_room: v.room || null, p_website: v.website || null });
  await refresh(); if (again) await refresh();
  say('Saved.');
}
var names = [];
function setName(n) { store.set('name', n); names.forEach(function (f) { f(); }); }

/* A box to write in. Drafts stay in this browser until they are saved. */
function composer(o) {
  var id = 'c-' + o.key, dk = 'draft:' + o.key, pid = uuid(), busy = false, changing = false;
  var nameIn = h('input', { id: id + '-n', type: 'text', autocomplete: 'name', maxlength: 60 });
  var nameRow = h('div', { class: 'nm' }, h('label', { for: id + '-n' }, 'Your name'), nameIn);
  var ta = h('textarea', { id: id + '-t', rows: 3, maxlength: 4000, placeholder: o.placeholder || null, 'aria-describedby': id + '-e' });
  var hp = h('input', { type: 'text', tabindex: -1, autocomplete: 'off', id: id + '-w' });
  var who = h('span', { class: 'as' }), err = h('p', { class: 'err', id: id + '-e', role: 'alert', hidden: true });
  var btn = h('button', { class: 'b', type: 'submit' }, o.button);
  var room = null;
  if (o.room) {
    room = h('select', { id: id + '-r' }, h('option', { value: '' }, 'The whole project'));
    document.querySelectorAll('.qa[data-room]').forEach(function (q) { room.append(h('option', { value: q.dataset.room }, q.dataset.room)); });
  }
  var f = h('form', { class: 'c', novalidate: true },
    room ? h('div', { class: 'pair' }, nameRow, h('div', {}, h('label', { for: id + '-r' }, 'About'), room)) : nameRow,
    h('label', { for: id + '-t' }, o.label), ta,
    h('div', { class: 'hp', 'aria-hidden': 'true' }, h('label', { for: id + '-w' }, 'Leave this empty'), hp),
    err, h('div', { class: 'row' }, btn, o.cancel ? h('button', { class: 'b quiet', type: 'button', onclick: o.cancel }, 'Cancel') : null, who));
  function drawName() {
    var n = store.get('name') || '', team = S.team;
    if (!changing || team) changing = false;
    nameRow.hidden = !!team || (!!n && !changing); if (!nameIn.value) nameIn.value = n;
    who.textContent = '';
    if (team) who.append('Posts as ', h('b', {}, team + ', Eridion Glass'));
    else if (n && !changing) who.append('Saves as ', h('b', {}, n), ' ', h('button', { class: 't', type: 'button', onclick: function () { changing = true; nameIn.value = ''; drawName(); nameIn.focus(); } }, 'Not you?'));
  }
  names.push(drawName); drawName();
  if (o.start != null) ta.value = o.start; else ta.value = store.get(dk) || '';
  ta.addEventListener('input', function () { if (o.start == null) store.set(dk, ta.value); err.hidden = true; tellTyping(o.thread); });
  ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); f.requestSubmit(); } });
  function fail(t, el) { err.textContent = t; err.hidden = false; if (el) el.focus(); }
  f.addEventListener('submit', async function (e) {
    e.preventDefault(); if (busy) return;
    var name = nameRow.hidden ? store.get('name') || '' : nameIn.value.trim(), body = ta.value.trim();
    if (!S.team && !name) { nameRow.hidden = false; return fail(WORDS.empty_name, nameIn); }
    if (!body) return fail(WORDS.empty_body, ta);
    busy = true; btn.disabled = true; btn.textContent = 'Saving'; err.hidden = true;
    try {
      await o.save({ id: pid, name: name, body: body, room: room && room.value, website: hp.value });
      if (!S.team) { changing = false; setName(name); }
      pid = uuid(); ta.value = ''; store.set(dk, null); if (room) room.value = '';
      if (o.done) o.done();
    } catch (x) { fail(why(x)); if (/name_taken/.test((x && x.message) || '')) { changing = true; nameRow.hidden = false; nameIn.focus(); } }
    busy = false; btn.disabled = false; btn.textContent = o.button;
  });
  f.input = ta;
  return f;
}

/* ---------- drawing a question and its replies ---------- */
function threadBox(id, isPrinted) {
  var b = boxes[id] = { st: h('span', { class: 'st' }), list: h('ul', { class: 'list' }), typing: h('p', { class: 'typing', hidden: true }), foot: h('div', {}), nodes: {}, mode: null, printed: isPrinted };
  b.root = h('div', { class: 'thread', id: 't-' + id }, b.st, b.list, b.foot, b.typing);
  return b.root;
}
function drawThread(id, origin) {
  var b = boxes[id], st = status(id, origin), es = entriesOf(id);
  b.st.textContent = st[0]; b.st.classList.toggle('done', st[1]);
  es.forEach(function (e, i) {
    var sig = [e.version, e.state, e.mine, S.team, isNew(e)].join('|'), old = b.nodes[e.id];
    if (old && (old.sig === sig || old.busy)) return;
    var n = entryNode(e, old && old.open); n.sig = sig; if (!old && b.drawn) n.classList.add('enter');
    old ? old.replaceWith(n) : b.list.append(n); b.nodes[e.id] = n;
  });
  b.drawn = true;
  /* the place to answer */
  var mySide = S.team ? 'eridion' : 'client', mine = origin === mySide;
  var t = thread(id), answered = st[1];
  var mode = [mySide, answered, !!(t && t.settled)].join();
  if (b.mode === mode) return;
  if (b.box && b.box.input.value.trim() && b.mode) { b.mode = mode; return; } // never pull a box away from someone writing
  b.mode = mode; b.foot.textContent = ''; b.box = null;
  var row = h('div', { class: 'ef' });
  if (mine && !answered) b.foot.append(h('p', { class: 'wait' }, S.team ? 'Waiting for the client\u2019s answer.' : 'Eridion\u2019s answer will appear here.'));
  function openBox(focus) {
    b.box = composer({ key: id, thread: id, label: mine ? 'Add to your question' : answered ? 'Add to this answer' : S.team ? 'Your answer' : 'Your answer',
      button: answered || mine ? 'Save' : 'Save answer', save: function (v) { return add(id, v); },
      cancel: answered || mine ? function () { store.set('draft:' + id, null); b.mode = null; drawThread(id, origin); } : null,
      done: function () { b.mode = null; drawThread(id, origin); } });
    b.foot.insertBefore(b.box, row); if (focus) b.box.input.focus();
  }
  b.foot.append(row);
  if ((!answered && !mine) || store.get('draft:' + id)) openBox();
  else row.append(h('button', { class: 't', type: 'button', onclick: function () { this.remove(); openBox(true); } }, mine ? 'Add a follow-up' : 'Add to this answer'));
  if (S.team) row.append(h('button', { class: 't', type: 'button', onclick: act(function () { return rpc('eridion_bid_mark', { p_action: t && t.settled ? 'reopen' : 'settle', p_thread: id }); }) }, t && t.settled ? 'Reopen' : 'Mark settled'));
}
function act(fn) {
  return async function () { var b = this; b.disabled = true; try { await fn(); await refresh(); say('Saved.'); } catch (e) { toast(why(e)); } b.disabled = false; };
}
function isNew(e) { return seen >= 0 && !e.mine && !myIds[e.id] && S.log.some(function (l) { return l.entry === e.id && l.id > seen; }); }

function entryNode(e, open) {
  var gone = e.state !== 'live', n = h('li', { class: 'e' + (e.side === 'eridion' ? ' us' : '') + (e.kind === 'question' ? ' q' : '') + (isNew(e) ? ' fresh' : ''), id: 'e-' + e.id, tabindex: -1 });
  n.append(h('div', { class: 'eh' }, h('strong', {}, e.author), e.side === 'eridion' ? h('span', { class: 'badge' }, 'Eridion Glass') : null, when(e.at), isNew(e) ? h('span', { class: 'tagnew' }, 'New') : null));
  var last = S.log.filter(function (l) { return l.entry === e.id; }).pop();
  if (gone) n.append(h('p', { class: 'eb off' }, e.state === 'removed' ? 'Eridion took this down.' : last.author + ' withdrew this.'));
  else n.append(h('p', { class: 'eb' }, e.body));
  var f = h('div', { class: 'ef' }), panel = null;
  var canSee = e.state !== 'removed' || S.team;
  if (canSee && (e.version > 1 || gone)) {
    var vb = h('button', { class: 't', type: 'button', 'aria-expanded': 'false' }, gone ? 'See what it said' : 'Edited, see earlier versions');
    var flip = function () { if (panel) { panel.remove(); panel = null; } else { panel = versions(e); n.append(panel); } n.open = !!panel; vb.setAttribute('aria-expanded', String(!!panel)); };
    vb.addEventListener('click', flip); f.append(vb); if (open) setTimeout(flip);
  }
  if (e.mine && e.state !== 'removed') {
    f.append(h('button', { class: 't', type: 'button', 'aria-label': 'Edit what you wrote', onclick: function () { edit(e, n); } }, gone ? 'Rewrite and put back' : 'Edit'));
    if (!gone) f.append(h('button', { class: 't', type: 'button', onclick: act(function () { return rpc('eridion_bid_mark', { p_action: 'withdraw', p_entry: e.id }); }) }, 'Withdraw'));
  }
  if (S.team && e.side === 'client') f.append(h('button', { class: 't', type: 'button', onclick: act(function () { return rpc('eridion_bid_mark', { p_action: e.state === 'removed' ? 'restore' : 'remove', p_entry: e.id }); }) }, e.state === 'removed' ? 'Put back' : 'Take down'));
  if (f.children.length) n.append(f);
  return n;
}
function edit(e, n) {
  n.busy = true;
  var body = n.querySelector('.eb'), foot = n.querySelector('.ef'); body.hidden = foot.hidden = true;
  function close() { n.busy = false; n.sig = ''; box.remove(); draw(); }
  var ver = e.version, box = composer({ key: 'edit-' + e.id, label: 'Edit what you wrote', button: 'Save changes', start: e.body, cancel: close,
    save: async function (v) {
      try { await rpc('eridion_bid_edit', { p_entry: e.id, p_version: ver, p_body: v.body }); }
      catch (x) { if (/changed_meanwhile/.test(x.message || '')) { await refresh(); var now = S.entries.find(function (y) { return y.id === e.id; }); if (now) { ver = now.version; body.textContent = now.body; body.hidden = false; } } throw x; }
      n.busy = false; n.sig = ''; await refresh(); say('Saved. The earlier version is kept.');
    }, done: function () { if (n.isConnected) close(); } });
  n.append(box); box.input.focus();
}
function words(s) { return s.match(/\s+|[^\s]+/g) || []; }
function diff(a, b) {
  var A = words(a), B = words(b), out = document.createDocumentFragment(), i, j;
  if (A.length * B.length > 400000) { out.append(h('ins', {}, b)); return out; }
  var L = Array.from({ length: A.length + 1 }, function () { return new Uint16Array(B.length + 1); });
  for (i = A.length - 1; i >= 0; i--) for (j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  var run = null, txt = '';
  function put(k, w) { if (k !== run) { flush(); run = k; } txt += w; }
  function flush() { if (txt) out.append(run === '=' ? txt : h(run, {}, txt)); txt = ''; }
  for (i = j = 0; i < A.length || j < B.length;) {
    if (i < A.length && j < B.length && A[i] === B[j]) { put('=', A[i]); i++; j++; }
    else if (i < A.length && (j >= B.length || L[i + 1][j] >= L[i][j + 1])) put('del', A[i++]);
    else put('ins', B[j++]);
  }
  flush(); return out;
}
function versions(e) {
  var vs = S.log.filter(function (l) { return l.entry === e.id && (l.action === 'added' || l.action === 'edited'); }), box = h('div', { class: 'vers' });
  vs.forEach(function (v, i) {
    var p = h('div', { class: 'eb' }); p.append(i ? diff(vs[i - 1].body || '', v.body || '') : v.body || '');
    box.append(h('div', {}, h('div', { class: 'vh' }, 'Version ' + v.version + (i === vs.length - 1 ? ', newest' : '') + ', ' + v.author + ', ', when(v.at)), p));
  });
  return box;
}

/* ---------- asking from a room ---------- */
function roomAsk(q) {
  var room = q.dataset.room, slot = h('div', {}), links = h('div', {});
  var b = h('button', { class: 't', type: 'button', 'aria-expanded': 'false' }, 'Ask about ' + room);
  b.addEventListener('click', function () {
    if (slot.firstChild) { slot.textContent = ''; b.setAttribute('aria-expanded', 'false'); return; }
    b.setAttribute('aria-expanded', 'true');
    var c = composer({ key: 'ask-' + room, label: 'Your question about ' + room, button: 'Save question', save: function (v) { v.room = room; return add(null, v); },
      cancel: function () { slot.textContent = ''; b.setAttribute('aria-expanded', 'false'); b.focus(); },
      done: function () { slot.textContent = ''; b.setAttribute('aria-expanded', 'false'); b.focus(); } });
    slot.append(c); c.input.focus();
  });
  q.append(b, slot, links); q.links = links;
}

/* ---------- drawing everything ---------- */
function draw() {
  document.body.classList.toggle('has-team', !!S.team);
  names.forEach(function (f) { f(); });
  /* questions Eridion added later join the printed list */
  S.threads.forEach(function (t) {
    if (boxes[t.id] || /^q\d/.test(t.id)) return;
    var li = h('li', { id: 'th-' + t.id }, threadBox(t.id));
    (t.origin === 'eridion' ? $('oq') : $('mine')).append(li);
  });
  printed.forEach(function (p) { drawThread(p.id, 'eridion'); });
  S.threads.forEach(function (t) { if (!/^q\d/.test(t.id)) { drawThread(t.id, t.origin); if (t.room) { var b = boxes[t.id]; if (!b.room) { b.room = h('span', { class: 'count' }, 'About ' + t.room); b.st.after(b.room); } } } });
  /* counts */
  var ours = printed.map(function (p) { return p.id; }).concat(S.threads.filter(function (t) { return t.origin === 'eridion' && !/^q\d/.test(t.id); }).map(function (t) { return t.id; }));
  var theirs = S.threads.filter(function (t) { return t.origin === 'client'; });
  var done = ours.filter(function (id) { return status(id, 'eridion')[1]; }).length, tdone = theirs.filter(function (t) { return status(t.id, 'client')[1]; }).length;
  $('convcount').textContent = done === ours.length ? 'All ' + ours.length + ' questions answered' : done + ' of ' + ours.length + ' questions answered';
  $('segs').textContent = '';
  ours.forEach(function (id, i) { var d = status(id, 'eridion')[1]; $('segs').append(h('a', { href: '#' + (boxes[id].printed ? id : 'th-' + id), class: d ? 'done' : null, 'aria-label': 'Question ' + (i + 1) + (d ? ', answered' : ', not answered yet') })); });
  navCount('#questions', done + ' of ' + ours.length); navCount('#ask', theirs.length ? tdone + ' of ' + theirs.length + ' answered' : '');
  $('jump').textContent = S.team && tdone < theirs.length ? theirs.length - tdone + ' waiting for your answer' : done < ours.length ? ours.length - done + (ours.length - done === 1 ? ' question' : ' questions') + ' open' : 'Questions and answers';
  $('jump').href = S.team && tdone < theirs.length ? '#th-' + theirs.find(function (t) { return !status(t.id, 'client')[1]; }).id : '#questions';
  $('nomine').hidden = theirs.length > 0;
  document.querySelectorAll('.qa[data-room]').forEach(function (q) {
    q.links.textContent = '';
    theirs.filter(function (t) { return t.room === q.dataset.room; }).forEach(function (t) {
      var first = entriesOf(t.id)[0]; if (!first || first.state !== 'live') return;
      var s = first.body.replace(/\s+/g, ' '); if (s.length > 90) s = s.slice(0, 88).trim() + '\u2026';
      q.links.append(h('a', { class: 'rq', href: '#th-' + t.id }, s + ' (' + status(t.id, 'client')[0].toLowerCase() + ')'));
    });
  });
  drawLog(); drawTeam(); drawLive(); news();
}
function navCount(href, t) {
  document.querySelectorAll('nav a[href="' + href + '"]').forEach(function (a) { var c = a.nextElementSibling; if (!c) { c = h('span', { class: 'count' }); a.after(c); } c.textContent = t; });
}
var DID = { added: function (l) { var e = S.entries.find(function (x) { return x.id === l.entry; }); return e && e.kind === 'question' ? 'asked ' : 'wrote in '; },
  edited: function (l) { return 'edited their words (version ' + l.version + ') in '; }, withdrawn: function () { return 'withdrew what they wrote in '; },
  removed: function () { return 'took down an entry in '; }, restored: function () { return 'put back an entry in '; }, settled: function () { return 'settled '; }, reopened: function () { return 'reopened '; } };
function did(l) { return DID[l.action](l); }
function target(l) { return l.entry ? '#e-' + l.entry : boxes[l.thread] && boxes[l.thread].printed ? '#' + l.thread : '#th-' + l.thread; }
var allLog = false;
function drawLog() {
  var rows = S.log.slice().reverse(), box = $('log'); box.textContent = '';
  if (!rows.length) { box.append(h('p', { class: 'lede' }, 'Nothing has been written yet. Every question, answer, and edit will be listed here with its author and time.')); return; }
  var ul = h('ul', { class: 'log' });
  (allLog ? rows : rows.slice(0, 12)).forEach(function (l) {
    ul.append(h('li', {}, when(l.at), h('span', {}, h('strong', {}, l.author), l.side === 'eridion' ? ' (Eridion) ' : ' ', did(l), h('a', { href: target(l) }, label(l.thread)))));
  });
  box.append(ul);
  if (rows.length > 12) box.append(h('button', { class: 't', type: 'button', onclick: function () { allLog = !allLog; drawLog(); } }, allLog ? 'Show the newest 12' : 'Show all ' + rows.length + ' changes'));
}
/* tell people what just changed */
function news() {
  var top = S.log.length ? S.log[S.log.length - 1].id : 0;
  if (lastLog !== null) {
    var fresh = S.log.filter(function (l) { var e = l.entry && S.entries.find(function (x) { return x.id === l.entry; }); return l.id > lastLog && !(e ? e.mine : S.team) && !myIds[l.entry]; });
    if (fresh.length) {
      var l = fresh[fresh.length - 1], t = fresh.length === 1 ? l.author + ' ' + did(l) + label(l.thread) : fresh.length + ' new changes, the latest from ' + l.author;
      toast(t, target(l));
      if (document.hidden) { missed += fresh.length; document.title = '(' + missed + ') ' + document.title.replace(/^\(\d+\) /, ''); }
    }
  }
  lastLog = top;
}
var toastT;
function toast(text, href) {
  var o = document.querySelector('.toast'); if (o) o.remove(); clearTimeout(toastT);
  var n = h('div', { class: 'toast', role: 'status' }, h('span', {}, text));
  if (href) n.append(h('a', { class: 't', href: href, onclick: function () { n.remove(); } }, 'View'));
  n.append(h('button', { class: 't', type: 'button', onclick: function () { n.remove(); } }, 'Close'));
  document.body.append(n); toastT = setTimeout(function go() { if (n.matches(':hover,:focus-within')) toastT = setTimeout(go, 3000); else n.remove(); }, 10000);
}
function flash(id) { var n = $(id); if (!n) return; n.scrollIntoView({ block: 'center' }); n.classList.add('flash'); setTimeout(function () { n.classList.remove('flash'); }, 2200); }
document.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a[href^="#e-"]'); if (a) setTimeout(flash, 60, a.getAttribute('href').slice(1)); });

/* ---------- Eridion's sign-in ---------- */
function drawTeam() {
  $('teamlink').textContent = S.team ? 'Sign out of Eridion' : 'Eridion sign-in';
  var b = $('teambar');
  if (S.team && !b) $('page').prepend(h('div', { class: 'teambar', id: 'teambar' }, h('span', {}, 'Signed in as ' + S.team + '. What you write posts as Eridion Glass.'), h('button', { class: 't', type: 'button', onclick: signOut }, 'Sign out')));
  if (!S.team && b) b.remove();
  if (S.team) { store.set('nocount', '1'); drawVisits(); }
}
async function signIn() {
  if (C.preview) { await api.auth.signInWithPassword(); await refresh(); return; }
  var em = h('input', { id: 'si-e', type: 'email', autocomplete: 'username', required: true }), pw = h('input', { id: 'si-p', type: 'password', autocomplete: 'current-password', required: true });
  var err = h('p', { class: 'err', role: 'alert', hidden: true }), go = h('button', { class: 'b', type: 'submit' }, 'Sign in');
  var d = h('dialog', { class: 'dlg', 'aria-labelledby': 'si-h' }, h('form', { onsubmit: async function (e) {
    e.preventDefault(); go.disabled = true; err.hidden = true;
    var t = '';
    try {
      var r = await api.auth.signInWithPassword({ email: em.value.trim(), password: pw.value });
      if (r.error) t = /invalid/i.test(r.error.message) ? 'That email and password don\u2019t match.' : 'Sign-in didn\u2019t work: ' + r.error.message;
      else { await refresh(); if (again) await refresh(); if (!S.team) { t = 'That sign-in isn\u2019t set up to post as Eridion.'; await api.auth.signOut(); } }
    } catch (x) { t = 'Sign-in didn\u2019t work. Check your connection, then try again.'; }
    go.disabled = false; if (t) { err.textContent = t; err.hidden = false; } else { d.close(); say('Signed in as Eridion.'); }
  } }, h('h3', { id: 'si-h' }, 'Eridion sign-in'), h('label', { for: 'si-e' }, 'Email'), em, h('label', { for: 'si-p' }, 'Password'), pw, err,
    h('div', { class: 'row' }, go, h('button', { class: 'b quiet', type: 'button', onclick: function () { d.close(); } }, 'Cancel'))));
  d.addEventListener('close', function () { d.remove(); $('teamlink').focus(); });
  document.body.append(d); d.showModal();
}
async function signOut() { await api.auth.signOut(); await refresh(); say('Signed out.'); }

start();
})();
