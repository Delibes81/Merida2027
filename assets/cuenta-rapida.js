// La cuenta que se manda por WhatsApp: /c/?<id>. Cada quien escribe su nombre, toca lo que pidió,
// guarda y ve su total. No pide contraseña: el link solo abre esa cuenta, nada más del viaje
// (funciones quick_ticket y quick_save de supabase/schema.sql).
(function () {
  'use strict';
  var R = window.Reparto, CFG = window.TRIP_CONFIG, root = document.getElementById('q');
  // Los de assets/grupo.js: id, nombre y color.
  var GROUP = [['liliana', 'Liliana', 335], ['delibes', 'Delibes', 20], ['jorge', 'Jorge', 170], ['zamy', 'Zamy', 150], ['chang', 'Chang', 200],
    ['sonia', 'Sonia', 250], ['takeshi', 'Takeshi', 280], ['caro', 'Caro', 310], ['lore', 'Lore', 80]];
  var IDS = GROUP.map(function (g) { return g[0]; }), NAME = {}, HUE = {}, ME = 'merida2027.cuenta.yo';
  GROUP.forEach(function (g) { NAME[g[0]] = g[1]; HUE[g[0]] = g[2]; });
  var CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>';
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var money = function (c) { return '$' + (c / 100).toLocaleString('es-MX', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); };
  var plain = function (x) { return String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').trim(); };

  var id = (location.search.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i) || [])[0];
  var D = null, me = null, view = 'who', busy = false, note = '', typed = '', guess = null;
  // Lo que llevo marcado: id del renglón -> { qty, shared }. shared = ya lo tenía alguien cuando lo toqué,
  // o sea que sí lo compartimos; si no, y otra persona se adelanta, se busca otro igual que esté libre.
  var sel = {}, dirty = false;

  async function rpc(name, body) {
    var stop = new AbortController(), t = setTimeout(function () { stop.abort(); }, 12000);
    try {
      var r = await fetch(CFG.supabaseUrl + '/rest/v1/rpc/' + name, {
        method: 'POST', signal: stop.signal, body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseKey, Authorization: 'Bearer ' + CFG.supabaseKey }
      });
      if (!r.ok) throw { status: r.status };
      return await r.json();
    } finally { clearTimeout(t); }
  }

  // ── Quién eres ──
  function near(a, b) {  // letras de diferencia entre dos nombres
    var row = [], i, j;
    for (j = 0; j <= b.length; j++) row[j] = j;
    for (i = 1; i <= a.length; i++) {
      var prev = row[0]; row[0] = i;
      for (j = 1; j <= b.length; j++) { var up = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = up; }
    }
    return row[b.length];
  }
  // "jorge", "Jorge Pérez", "LILI" entran directo; con un dedazo ("Jorje") pregunta antes.
  function whoIs(text) {
    var words = plain(text).split(/\s+/).filter(Boolean), hit = null;
    words.some(function (w) { return IDS.indexOf(w) > -1 && (hit = w); });
    if (hit) return { id: hit };
    var w = words[0] || '', start = w.length > 2 ? IDS.filter(function (x) { return x.indexOf(w) === 0; }) : [];
    if (start.length === 1) return { id: start[0] };
    var best = w.length > 2 ? IDS.map(function (x) { return { id: x, d: near(w, x) }; }).sort(function (a, b) { return a.d - b.d; })[0] : null;
    return { maybe: best && best.d <= (w.length > 4 ? 2 : 1) ? best.id : null };
  }
  function enter(who) {
    me = who; typed = ''; guess = null; note = '';
    try { localStorage.setItem(ME, me); } catch (e) {}
    adopt();
    view = Object.keys(sel).length || D.locked ? 'done' : 'pick';
    paint(true); refresh();
  }

  // ── La cuenta con lo que llevo marcado ──
  function adopt() {  // toma como mío lo que ya está guardado
    sel = {}; dirty = false;
    D.claims.forEach(function (k) { if (k.member_id === me) sel[k.item_id] = { qty: k.qty || null, shared: true }; });
  }
  var others = function (item) { return D.claims.filter(function (k) { return k.item_id === item && k.member_id !== me; }); };
  function split(i) {
    var c = others(i.id);
    if (sel[i.id]) c = c.concat([{ item_id: i.id, member_id: me, qty: sel[i.id].qty }]);
    return R.split(i, c, IDS, true, false);
  }
  function mine() {
    var out = { total: 0, rows: [], open: 0 };
    D.items.forEach(function (i) {
      var s = split(i), w = s.who.filter(function (x) { return x.id === me; })[0];
      out.open += s.open;
      if (w) { out.total += w.c; out.rows.push({ i: i, s: s, w: w }); }
    });
    return out;
  }
  function tap(item) {
    var i = D.items.filter(function (x) { return x.id === item; })[0], s = split(i);
    dirty = true; note = '';
    if (sel[item]) delete sel[item];
    else if (s.pieces && !s.free) return toast('Las ' + s.units + ' ya tienen dueño.');
    else sel[item] = { qty: s.pieces ? 1 : null, shared: s.who.length > 0 };
    paint();
  }
  function step(item, by) {
    var i = D.items.filter(function (x) { return x.id === item; })[0], s = split(i), q = sel[item].qty + by;
    if (by > 0 && !s.free) return;
    dirty = true;
    if (q < 1) delete sel[item]; else sel[item].qty = q;
    paint();
  }

  // Lo que marcan los demás mientras tanto. Si alguien guardó antes un renglón que yo acababa de
  // tocar y hay otro igual libre (el segundo café), mi marca se pasa a ese.
  function take(d) {
    var had = Object.keys(sel).length;
    D = d;
    if (!me) return;
    if (!dirty) return adopt();
    var exists = {}; D.items.forEach(function (i) { exists[i.id] = i; });
    Object.keys(sel).forEach(function (k) {
      if (!exists[k]) return delete sel[k];
      if (sel[k].shared || sel[k].qty || !others(k).length) return;
      var twin = D.items.filter(function (i) { return i.name === exists[k].name && Number(i.amount) === Number(exists[k].amount) && !sel[i.id] && !others(i.id).length; })[0];
      if (twin) { sel[twin.id] = sel[k]; delete sel[k]; }
    });
    if (Object.keys(sel).length < had) note = 'Alguien cambió la cuenta. Revisa que siga marcado lo tuyo.';
  }

  async function save() {
    if (busy) return;
    busy = true; note = ''; paint();
    var sent = sel;
    try {
      var d = await rpc('quick_save', { p_ticket: id, p_member: me, p_items: Object.keys(sent).map(function (k) { return { id: k, qty: sent[k].qty, shared: sent[k].shared }; }) });
      busy = false;
      if (!d) { D = null; return paint(true); }
      D = d;
      if (!d.saved) { adopt(); view = 'done'; return paint(true); }
      // Quedó compartido sin querer: los dos guardaron lo mismo y no había otro igual.
      var clash = D.claims.filter(function (k) { return k.member_id === me && !k.qty && !(sent[k.item_id] && sent[k.item_id].shared) && others(k.item_id).length; }).map(function (k) {
        return esc(D.items.filter(function (i) { return i.id === k.item_id; })[0].name) + ' también lo marcó ' + others(k.item_id).map(function (o) { return NAME[o.member_id]; }).join(' y ');
      });
      note = clash.length ? clash.join('. ') + '. Quedó dividido; si no lo compartieron, quítalo.' : d.missing ? 'Alguien cambió la cuenta mientras elegías. Revisa que esté todo lo tuyo.' : '';
      adopt(); view = 'done'; paint(true);
    } catch (e) {
      busy = false; note = 'No se pudo guardar. Revisa tu señal y toca Guardar otra vez; lo que marcaste sigue aquí.'; paint();
    }
  }

  // ── Lo que se ve ──
  var list = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]; };
  function sub(s) {
    if (!s.who.length) return s.pieces ? s.units + ' de ' + money(Math.round(s.c / s.units)) : '';
    var who = s.who.slice().sort(function (a, b) { return (b.id === me) - (a.id === me); });
    var you = function (w) { return w.id === me ? 'Tú' : NAME[w.id]; };
    if (s.pieces) return who.map(function (w) { return you(w) + ' ' + w.qty; }).join(' · ') + (s.free ? ' · ' + (s.free === 1 ? 'queda 1' : 'quedan ' + s.free) : '');
    var each = s.who.length > 1 ? ' · ' + money(Math.round(s.c / s.who.length)) + ' c/u' : '';
    return (s.who.length === IDS.length ? 'Entre todos' : list(who.map(you))) + each;
  }
  function row(i) {
    var s = split(i), on = !!sel[i.id], first = on ? me : (s.who[0] || {}).id, k = esc(i.id), text = sub(s);
    return '<li class="' + (on ? 'mine' : s.who.length ? 'taken' : 'free') + '" style="--h: ' + HUE[me] + '"><button type="button" class="tk-hit" aria-pressed="' + on + '" data-k="h' + k + '" data-tap="' + k + '">' +
      '<span class="tk-mark' + (first ? ' on" style="--h: ' + HUE[first] : '') + '" aria-hidden="true">' + (on ? CHECK : first ? NAME[first][0] : '') + '</span>' +
      '<span class="tk-txt"><span class="tk-name">' + esc(i.name) + '</span>' + (text ? ' <small>' + text + '</small>' : '') + '</span> <span class="amt">' + money(s.c) + '</span></button>' +
      (on && s.pieces ? '<div class="tk-step"><span>Tuyas</span><button type="button" data-k="-' + k + '" data-step="' + k + '|-1" aria-label="Quitar una">−</button><b>' + sel[i.id].qty + '</b><button type="button" data-k="+' + k + '" data-step="' + k + '|1" aria-label="Agregar una"' + (s.free ? '' : ' disabled') + '>+</button><span class="amt">' +
        money(s.who.filter(function (w) { return w.id === me; })[0].c) + '</span></div>' : '') + '</li>';
  }
  var head = function () {
    var sum = D.items.reduce(function (a, i) { return a + R.cents(i.amount); }, 0);
    return '<header><p class="eyebrow">Mérida 2027</p><h1 tabindex="-1">' + esc(D.title) + '</h1><p>' + money(sum) + ' en total' + (D.paid_by ? ' · pagó ' + esc(NAME[D.paid_by] || D.paid_by) : '') + '</p></header>';
  };
  var warn = function () { return note ? '<p class="q-note" role="alert">' + note + '</p>' : ''; };

  function html() {
    if (!D) return '<header><h1 tabindex="-1">Esta cuenta ya no está</h1><p>Puede que la hayan borrado o que el link esté incompleto. Pídelo otra vez.</p></header>';
    if (view === 'who') {
      return head() + '<form id="qWho"><label for="qName">¿Cómo te llamas?</label>' +
        '<input id="qName" type="text" maxlength="60" placeholder="Escribe tu nombre" autocomplete="given-name" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="go" value="' + esc(typed) + '">' + warn() +
        (guess ? '<button class="btn" type="button" data-im="' + guess + '">Sí, soy ' + NAME[guess] + '</button>' : '') +
        '<button class="btn hot" type="submit">Ver la cuenta</button></form>';
    }
    var m = mine(), change = '<button class="link" type="button" data-other>No soy ' + NAME[me] + '</button>';
    if (view === 'pick') {
      return head() + '<p class="q-tip"><b>' + NAME[me] + ', toca lo que pediste.</b> Si lo compartieron, que lo toque cada quien y se divide solo. ' + change + '</p>' +
        '<ul class="tk-items">' + D.items.map(row).join('') + '</ul>' + warn() +
        '<div class="tk-mine"><div><small>Te toca</small> <b>' + money(m.total) + '</b> <small>' + (m.rows.length ? m.rows.length + (m.rows.length === 1 ? ' cosa' : ' cosas') : 'Sin propina') + '</small></div>' +
        '<button type="button" class="btn hot" data-k="save" data-save' + (busy || (!m.rows.length && !dirty) ? ' disabled' : '') + '>' + (busy ? 'Guardando…' : 'Guardar') + '</button></div>';
    }
    var pay = D.paid_by && D.paid_by !== me && NAME[D.paid_by] ? 'Se lo pagas a ' + NAME[D.paid_by] + '. ' : '';
    return head() + '<section class="q-done" style="--h: ' + HUE[me] + '"><p>' + (m.rows.length ? 'Listo, ' + NAME[me] + '. Te toca' : NAME[me] + ', no tienes nada marcado') + '</p><b class="q-total' + (money(m.total).length > 7 ? ' long' : '') + '">' + money(m.total) + '</b>' +
        '<p>' + (m.rows.length ? pay + 'La propina va aparte.' : D.locked ? '' : 'Toca el botón para elegir lo tuyo.') + '</p></section>' + warn() +
      (m.rows.length ? '<ul class="dr-rows q-rows">' + m.rows.map(function (r) {
        return '<li><span>' + esc(r.i.name) + (r.s.who.length > 1 || r.s.pieces ? '<small>' + sub(r.s) + '</small>' : '') + '</span><span class="amt">' + money(r.w.c) + '</span></li>';
      }).join('') + '</ul>' : '') +
      (D.locked ? '<p class="q-tip">Esta cuenta ya se cerró: no se puede cambiar. ' + change + '</p>'
        : '<button class="btn" type="button" data-edit>' + (m.rows.length ? 'Cambiar lo que marqué' : 'Elegir lo mío') + '</button>' +
          '<p class="q-tip">' + (m.open ? 'De toda la cuenta faltan ' + money(m.open) + ' por marcar. ' : 'Toda la cuenta ya tiene dueño. ') + change + '</p>') +
      '<p class="q-tip"><a href="/?cuenta=' + id + '">Ver la página del viaje</a></p>';
  }
  function paint(moved) {
    var a = document.activeElement, key = a && a.getAttribute && a.getAttribute('data-k'), input = document.getElementById('qName');
    if (input) typed = input.value;
    root.innerHTML = html();
    if (D) document.title = D.title + ' · Mérida 2027';
    if (moved) { scrollTo(0, 0); root.querySelector('h1').focus({ preventScroll: true }); return; }
    var again = key ? root.querySelector('[data-k="' + key + '"]') : null;
    if (again) again.focus({ preventScroll: true });
  }
  var hide;
  function toast(t) {
    var el = document.getElementById('toast'); el.textContent = t; el.classList.add('show');
    clearTimeout(hide); hide = setTimeout(function () { el.classList.remove('show'); }, 3500);
  }

  root.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || busy) return;
    if (b.hasAttribute('data-tap')) return tap(b.getAttribute('data-tap'));
    if (b.hasAttribute('data-step')) { var s = b.getAttribute('data-step').split('|'); return step(s[0], Number(s[1])); }
    if (b.hasAttribute('data-save')) return save();
    if (b.hasAttribute('data-im')) return enter(b.getAttribute('data-im'));
    if (b.hasAttribute('data-edit')) { note = ''; view = 'pick'; return paint(true); }
    if (b.hasAttribute('data-other')) {
      me = null; sel = {}; dirty = false; note = ''; typed = ''; guess = null; view = 'who';
      try { localStorage.removeItem(ME); } catch (err) {}
      return paint(true);
    }
    if (b.hasAttribute('data-retry')) return start();
  });
  root.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = document.getElementById('qName').value.trim(), w = whoIs(text);
    if (w.id) return enter(w.id);
    guess = w.maybe || null;
    note = !text ? 'Escribe tu nombre para seguir.' : guess ? '¿Quisiste decir ' + NAME[guess] + '?'
      : 'No encuentro a "' + esc(text) + '" en el grupo. Escribe tu nombre como te dicen: ' + GROUP.map(function (g) { return g[1]; }).join(', ') + '.';
    paint(); document.getElementById('qName').focus();
  });

  // Mientras la pantalla esté abierta se ve lo que van marcando los demás.
  async function refresh() {
    if (document.hidden || busy || !D || view === 'who') return;
    try {
      var d = await rpc('quick_ticket', { p_ticket: id });
      if (busy || !d || JSON.stringify([d.title, d.paid_by, d.locked, d.items, d.claims]) === JSON.stringify([D.title, D.paid_by, D.locked, D.items, D.claims])) return;
      if (!me) { D = d; return; }
      take(d);
      if (d.locked && view === 'pick') { adopt(); view = 'done'; return paint(true); }
      paint();
    } catch (e) {}
  }
  setInterval(refresh, 6000);
  document.addEventListener('visibilitychange', refresh);

  async function start() {
    root.innerHTML = '<p class="q-wait">Abriendo la cuenta…</p>';
    if (!id) return paint(true);
    try { D = await rpc('quick_ticket', { p_ticket: id }); } catch (e) {
      // La base todavía no tiene estas funciones: se abre en la página del viaje, con contraseña.
      if (e && e.status === 404) return location.replace('/?cuenta=' + id);
      root.innerHTML = '<header><h1 tabindex="-1">No se pudo abrir</h1><p>Parece que no hay señal.</p></header><button class="btn hot" type="button" data-retry>Intentar otra vez</button>';
      return;
    }
    var saved = null;
    try { saved = localStorage.getItem(ME) || (JSON.parse(localStorage.getItem('merida2027.cache')) || {}).me; } catch (e) {}
    if (D && NAME[saved]) enter(saved); else paint(true);
  }
  start();
})();
