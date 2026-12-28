// Dividir una cuenta: una sesión compartida donde cada quien toca lo que pidió y avisa
// cuando pagó su parte. La página lleva la suma para que no falte nada por asignar ni por pagar.
// Si alguien pagó todo, la cuenta puede pasar a gastos con el monto exacto de cada uno.
(function () {
  'use strict';
  var T = window.Trip, $ = T.$, all = T.all, esc = T.esc, money = T.money;
  var M = T.MEMBERS;
  T.S.tickets = []; T.S.items = []; T.S.claims = []; T.S.payments = [];
  var cents = function (n) { return Math.round(Number(n) * 100); };
  var uuid = function () { return crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now() + Math.random().toString(16).slice(2); };
  var find = function (id) { return T.S.tickets.filter(function (x) { return x.id === id; })[0]; };
  var names = function (ids) { return ids.map(function (id) { return T.byId[id].name; }).join(', '); };
  var itemOf = function (id) { return T.S.items.filter(function (i) { return i.id === id; })[0]; };

  // Lo que cada quien tiene abierto en su pantalla; no se comparte.
  // even: renglones con piezas que aquí se eligió repartir parejo antes de que alguien los marque.
  var ui = { edit: {}, who: {}, even: {}, arm: null, hot: null };
  // Repartir por piezas necesita la columna qty; sin ella (base sin actualizar) todo se reparte parejo.
  var hasQty = false;

  // Piezas de un renglón, según el número con el que empieza: "3 Cerveza Corona" son 3.
  // No cuentan los números que son parte del nombre ("7 Up", "3 Leches", "12 oz Rib eye", "2x1 Margarita").
  // Con una "x" se cuentan siempre: "2 x 7 Up".
  function lot(name) {
    var m = String(name).match(/^\s*(\d{1,2})\s*(?:(?:x|pzas?\.?|pz\.?)\s+(?!1\b)(\S.*)|\s(?!(?:up|leches|quesos|oz|ml|grs?|g|kg|lts?|l|cm)\b)([a-záéíóúñ].*))$/i);
    return m && Number(m[1]) >= 2 ? { n: Number(m[1]), name: (m[2] || m[3]).trim() } : { n: 1, name: name };
  }
  function unitsOf(name) { return lot(name).n; }

  // Un renglón agrupado se convierte en uno por pieza, para que cada quien toque la suya: "3 Café $210"
  // son tres de $70. Los centavos que no dividen exacto se reparten, así que la suma no cambia.
  // row: { name, c (centavos), who: [{ id, qty }] }. Con más de "max" piezas se queda junto.
  function pieces(row, max) {
    var l = lot(row.name), n = l.n, out = [], next = 0;
    if (n < 2 || n > max || row.c < n) return [row];
    for (var k = 0; k < n; k++) out.push({ name: l.name, c: Math.round(row.c * (k + 1) / n) - Math.round(row.c * k / n), who: [] });
    var fixed = row.who.length && row.who.every(function (w) { return w.qty; });
    // Sin piezas dichas: si toca el mismo número a cada quien, a cada uno las suyas; si no, todas entre todos.
    if (!fixed && row.who.length && n % row.who.length) out.forEach(function (o) { o.who = row.who.map(function (w) { return { id: w.id, qty: null }; }); });
    else row.who.forEach(function (w) {
      for (var q = fixed ? w.qty : n / row.who.length; q > 0; q--) out[next++ % n].who.push({ id: w.id, qty: null });
    });
    return out;
  }
  var MAX = 20;
  function separate(rows) { return rows.reduce(function (a, r) { return a.concat(pieces(r, MAX)); }, []); }

  // Cómo queda repartido un renglón, en centavos. Por piezas, cada quien paga las suyas y lo que
  // nadie tomó queda sin asignar. Parejo, se divide igual entre quienes lo marcaron.
  function split(i) {
    var c = cents(i.amount), units = hasQty ? unitsOf(i.name) : 1, by = {};
    T.S.claims.forEach(function (k) { if (k.item_id === i.id) by[k.member_id] = k; });
    var who = M.filter(function (m) { return by[m.id]; }).map(function (m) { return { id: m.id, qty: by[m.id].qty || null, c: 0 }; });
    var pieces = units > 1 && (who.length ? who.every(function (w) { return w.qty; }) : !ui.even[i.id]);
    var out = { c: c, units: units, pieces: pieces, who: who, free: 0, over: 0, open: 0 };
    if (pieces) {
      var taken = who.reduce(function (a, w) { return a + w.qty; }, 0), per = Math.max(units, taken), cum = 0;
      var upTo = function (n) { return Math.round(c * n / per); };
      who.forEach(function (w) { w.c = upTo(cum + w.qty) - upTo(cum); cum += w.qty; });
      out.free = Math.max(0, units - taken); out.over = Math.max(0, taken - units); out.open = c - upTo(cum);
    } else if (who.length) {
      var share = Math.floor(c / who.length), extra = c - share * who.length;
      who.forEach(function (w, n) { w.c = share + (n < extra ? 1 : 0); });
    } else out.open = c;
    return out;
  }

  // Cuánto le toca a cada quien en toda la cuenta, en centavos.
  function compute(t) {
    var items = T.S.items.filter(function (i) { return i.ticket_id === t.id; });
    var total = {}, count = {}, unassigned = 0, itemsTotal = 0, loose = 0;
    items.forEach(function (i) {
      var s = split(i);
      itemsTotal += s.c; unassigned += s.open;
      if (s.open) loose++;
      s.who.forEach(function (w) { total[w.id] = (total[w.id] || 0) + w.c; count[w.id] = (count[w.id] || 0) + 1; });
    });
    // La propina no entra en la cuenta: cada quien deja la suya aparte.
    var ids = M.map(function (m) { return m.id; }).filter(function (id) { return total[id]; });

    // Pagos avisados: cuánto dijo cada quien que pagó, contra lo que le toca ahora.
    var paid = {}, paidTotal = 0, owing = [], owed = 0, over = 0;
    T.S.payments.forEach(function (p) { if (p.ticket_id === t.id && T.byId[p.member_id]) { paid[p.member_id] = cents(p.amount); paidTotal += cents(p.amount); } });
    M.forEach(function (m) {
      var d = (total[m.id] || 0) - (paid[m.id] || 0);
      if (d > 0) { owed += d; owing.push(m.id); } else over -= d;
    });
    var people = M.map(function (m) { return m.id; }).filter(function (id) { return total[id] || paid[id]; });
    return { items: items, total: total, count: count, ids: ids, people: people, unassigned: unassigned, loose: loose, itemsTotal: itemsTotal, grand: itemsTotal,
      paid: paid, paidTotal: paidTotal, owing: owing, owed: owed, over: over, complete: items.length > 0 && !unassigned && !owed && !over };
  }

  // ── Lo que se ve ──
  var PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.500"/><path d="M2.500 19.500c.6-3.600 3.200-5.500 6.500-5.500s5.900 1.900 6.500 5.500M19 7v6M16 10h6"/></svg>';
  var CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>';
  var you = function (id) { return id === T.me.id ? 'Tú' : esc(T.byId[id].name); };
  var list = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]; };

  // "Tú y Jorge · $90 c/u", "Tú 2 · Jorge 1 · queda 1", "Nadie lo ha marcado".
  function subHtml(s) {
    var mineFirst = s.who.slice().sort(function (a, b) { return (b.id === T.me.id) - (a.id === T.me.id); });
    if (!s.who.length) return '<span class="warn">Nadie lo ha marcado' + (s.pieces ? ' · ' + s.units + ' piezas de ' + money(Math.round(s.c / s.units)) : '') + '</span>';
    if (s.pieces) {
      return mineFirst.map(function (w) { return you(w.id) + ' ' + w.qty; }).join(' · ') +
        (s.free ? ' · <span class="warn">' + (s.free === 1 ? 'queda 1' : 'quedan ' + s.free) + ' sin marcar</span>' : '') +
        (s.over ? ' · <span class="warn">marcaron ' + (s.units + s.over) + ' de ' + s.units + '</span>' : '');
    }
    var n = s.who.length, each = n > 1 ? ' · ' + money(Math.round(s.c / n)) + ' c/u' : '';
    if (n === M.length) return 'Entre todos' + each;
    var shown = mineFirst.map(function (w) { return you(w.id); });
    if (n > 4) shown = shown.slice(0, 3).concat([(n - 3) + ' más']);
    return list(shown) + each;
  }

  function whoHtml(i, s) {
    var id = esc(i.id);
    var chips = M.map(function (m) {
      var on = s.who.some(function (w) { return w.id === m.id; });
      return '<button type="button" class="pick" style="--h: ' + m.h + '" aria-pressed="' + on + '" data-k="p' + id + m.id + '" data-pick="' + id + '|' + m.id + '">' +
        '<i aria-hidden="true">' + (on ? CHECK : esc(m.name[0])) + '</i>' + esc(m.name) + '</button>';
    }).join('');
    var mode = s.units > 1 ? '<div class="tk-seg" role="group" aria-label="Cómo se reparte">' +
      '<button type="button" aria-pressed="' + s.pieces + '" data-k="u' + id + '" data-mode="' + id + '|units">Por piezas</button>' +
      '<button type="button" aria-pressed="' + !s.pieces + '" data-k="e' + id + '" data-mode="' + id + '|even">Parejo</button></div>' : '';
    var others = s.pieces ? s.who.filter(function (w) { return w.id !== T.me.id; }).map(function (w) { return stepHtml(i, s, w); }).join('') : '';
    return '<div class="tk-panel">' + mode + '<div class="tk-who">' + chips +
      (s.pieces ? '' : '<button type="button" class="vote" data-k="a' + id + '" data-pick-all="' + id + '">' + (s.who.length === M.length ? 'Quitar a todos' : 'Todos') + '</button>') +
      '</div>' + others + (unitsOf(i.name) > 1 ? '<button type="button" class="btn tk-split" data-k="s' + id + '" data-split="' + id + '">Separar en ' + unitsOf(i.name) + ' renglones</button>' : '') + '</div>';
  }

  function stepHtml(i, s, w) {
    var key = esc(i.id) + '|' + w.id, name = w.id === T.me.id ? 'Tuyas' : esc(T.byId[w.id].name);
    return '<div class="tk-step"><span>' + name + '</span>' +
      '<button type="button" data-k="-' + key + '" data-step="' + key + '|-1" aria-label="Quitar una pieza: ' + name + '">−</button><b>' + w.qty + '</b>' +
      '<button type="button" data-k="+' + key + '" data-step="' + key + '|1" aria-label="Agregar una pieza: ' + name + '"' + (s.free ? '' : ' disabled') + '>+</button>' +
      '<span class="amt">' + money(w.c) + '</span></div>';
  }

  function rowHtml(i, edit) {
    var s = split(i), id = esc(i.id), mine = s.who.filter(function (w) { return w.id === T.me.id; })[0], first = T.byId[(mine || s.who[0] || {}).id];
    var open = !!ui.who[i.id];
    var mark = first ? '<span class="tk-mark on" style="--h: ' + first.h + '" aria-hidden="true">' + (mine ? CHECK : esc(first.name[0])) + (s.who.length > 1 && !s.pieces ? '<small>' + s.who.length + '</small>' : '') + '</span>'
      : '<span class="tk-mark" aria-hidden="true"></span>';
    return '<li class="' + (mine ? 'mine' : s.who.length ? 'taken' : 'free') + (ui.hot === i.id ? ' hot-in' : '') + '" style="--h: ' + T.me.h + '">' +
      '<div class="tk-row"><button type="button" class="tk-hit" aria-pressed="' + !!mine + '" data-k="h' + id + '" data-hit="' + id + '">' + mark +
        '<span class="tk-txt"><span class="tk-name">' + esc(i.name) + '</span> <small>' + subHtml(s) + '</small></span> ' +
        '<span class="amt">' + money(s.c) + '</span></button>' +
      (edit
        ? '<button class="tk-more del" type="button" data-item-del="' + id + '" aria-label="Quitar ' + esc(i.name) + ' de la cuenta">' + T.TRASH + '</button>'
        : '<button class="tk-more" type="button" aria-expanded="' + open + '" data-k="w' + id + '" data-who="' + id + '" aria-label="Quién más pidió ' + esc(i.name) + '" title="Quién más">' + PLUS + '</button>') +
      '</div>' + (mine && s.pieces ? stepHtml(i, s, mine) : '') + (open && !edit ? whoHtml(i, s) : '') + '</li>';
  }

  function statusHtml(t, c) {
    if (!c.items.length) return '<div class="tk-status"><p>Agrega lo que venía en el ticket para empezar.</p></div>';
    var lines = [], act = '';
    if (c.unassigned) lines.push('<p class="warn">Faltan ' + money(c.unassigned) + ' por marcar, en ' + c.loose + (c.loose === 1 ? ' renglón.' : ' renglones.') + '</p>');
    if (t.paid_by) {
      if (!c.unassigned) {
        lines.push('<p class="ok">Todo tiene dueño. Ya puede pasar a gastos.</p>');
        act = '<button class="btn hot" type="button" data-tk-close="' + esc(t.id) + '">Pasar a gastos</button>';
      }
      return '<div class="tk-status">' + lines.join('') + act + '</div>';
    }
    if (c.owed) lines.push('<p>Faltan por pagar: ' + esc(names(c.owing)) + '.</p>');
    if (c.over) lines.push('<p class="warn">Hay ' + money(c.over) + ' pagados de más: revisen lo que marcaron.</p>');
    if (c.complete) {
      lines.push('<p class="ok">Cuenta completa: todo tiene dueño y está pagado.</p>');
      act = '<button class="btn hot" type="button" data-tk-done="' + esc(t.id) + '">Cerrar cuenta</button>';
    }
    var pct = c.grand ? Math.min(100, Math.round(100 * c.paidTotal / c.grand)) : 0;
    return '<div class="tk-status"><div class="tk-bar"><i style="width: ' + pct + '%"></i></div>' +
      '<p class="tk-sum"><b>' + money(c.paidTotal) + '</b> pagados de <b>' + money(c.grand) + '</b></p>' + lines.join('') + act + '</div>';
  }

  function peopleHtml(t, c) {
    if (!c.people.length) return '';
    var ready = c.people.filter(function (id) { return c.paid[id] != null && c.paid[id] === (c.total[id] || 0); }).length;
    return '<details class="tk-fold" data-d="people"><summary>' + (t.paid_by ? 'Lo que le toca a cada quien' : 'Lo que paga cada quien') +
      (t.paid_by ? '' : '<small>' + ready + ' de ' + c.people.length + ' ya pagaron</small>') + '</summary><ul class="tk-people">' + c.people.map(function (id) {
      var due = c.total[id] || 0, paid = c.paid[id], has = paid != null, off = has && paid !== due, note = '';
      if (off) note = '<small class="warn">pagó ' + money(paid) + ', ' + (paid < due ? 'le faltan ' + money(due - paid) : money(paid - due) + ' de más') + '</small>';
      return '<li><span class="who">' + esc(T.byId[id].name) + note + '</span><span class="amt">' + money(due) + '</span>' +
        (t.paid_by ? '' : '<button type="button" class="vote" aria-pressed="' + (has && !off) + '" data-k="y' + esc(t.id) + id + '" data-pay="' + esc(t.id) + '|' + id + '">' + (off ? 'Corregir' : has ? '✓ Pagó' : 'Ya pagó') + '</button>') + '</li>';
    }).join('') + '</ul></details>';
  }

  // Tu parte, siempre a la vista mientras recorres la cuenta.
  function mineHtml(t, c) {
    if (!c.items.length) return '';
    var id = T.me.id, due = c.total[id] || 0, paid = c.paid[id], has = paid != null, note, btn = '';
    var n = c.count[id] || 0, what = n + (n === 1 ? ' renglón' : ' renglones');
    if (t.paid_by) note = !n ? 'Toca lo que pediste' : t.paid_by === id ? what + ' · tú pagaste todo' : what + ' · se lo repones a ' + esc(T.byId[t.paid_by].name);
    else {
      var off = has && paid !== due;
      note = off ? '<span class="warn">Pagaste ' + money(paid) + (paid < due ? ', faltan ' + money(due - paid) : ', ' + money(paid - due) + ' de más') + '</span>' : n ? what : 'Toca lo que pediste';
      if (due || has) btn = '<button type="button" class="btn' + (has && !off ? ' paid' : ' hot') + '" aria-pressed="' + (has && !off) + '" data-k="m' + esc(t.id) + '" data-pay="' + esc(t.id) + '|' + id + '">' +
        (off ? (paid < due ? 'Pagué el resto' : 'Corregir') : has ? '✓ Pagado' : 'Ya pagué') + '</button>';
    }
    return '<div class="tk-mine"><div><small>Tu parte</small> <b>' + money(due) + '</b> <small>' + note + '</small></div>' + btn + '</div>';
  }

  function editHtml(t, mine) {
    var id = esc(t.id);
    return '<div class="tk-edit"><form class="tk-add" data-tk-add="' + id + '"><input name="name" type="text" maxlength="80" placeholder="Cochinita, 2 Cerveza…" aria-label="Nombre del renglón" autocomplete="off" required>' +
      '<input name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="$" aria-label="Importe total del renglón" required><button class="btn" type="submit">Agregar</button></form>' +
      '<details class="tk-paste" data-d="paste"><summary>Pegar varios renglones</summary>' +
      '<p>Un renglón por línea, con el importe al final. Si quieres, agrega quién lo pidió con @: <b>Nachos 220 @Jorge, Zamy</b> o <b>@todos</b>. Si pones la cantidad al inicio (<b>3 Cerveza 150</b>), se separa en 3. La propina no se incluye: cada quien deja la suya. Sirve para pegar lo que lea de la foto tu lector de tickets o cualquier asistente.</p>' +
      '<p class="tk-ask" data-ask>' + ASK + '</p><button class="btn" type="button" data-copy-ask>Copiar instrucción</button>' +
      '<textarea rows="5" placeholder="Cochinita 180 @Jorge&#10;2 Cerveza 100&#10;Nachos 220 @todos" aria-label="Renglones para pegar"></textarea>' +
      '<button class="btn" type="button" data-tk-paste="' + id + '">Agregar renglones</button></details>' +
      '<label class="tk-mode">Cómo se paga<select data-k="s' + id + '" data-tk-payer="' + id + '"><option value="">Cada quien paga lo suyo</option>' +
        M.map(function (m) { return '<option value="' + m.id + '"' + (t.paid_by === m.id ? ' selected' : '') + '>Pagó ' + esc(m.name) + ' y se le repone</option>'; }).join('') + '</select></label>' +
      (mine ? '<button class="btn danger" type="button" data-k="d' + id + '" data-tk-del="' + id + '">' + (ui.arm === t.id ? 'Toca otra vez para borrarla' : 'Borrar cuenta') + '</button>' : '') + '</div>';
  }

  function paint() {
    if (!T.me) { $('tickets').innerHTML = ''; return; }
    var open = all('#tickets details[open]').map(function (d) { return [d.closest('[data-tk]').getAttribute('data-tk'), d.getAttribute('data-d')]; });
    // La cuenta se repinta cada vez que alguien marca algo: se conserva lo que cada quien
    // tenga a medio escribir (renglón o texto pegado), dónde tenía el cursor y el botón en foco.
    var FIELDS = ['.tk-add input[name=name]', '.tk-add input[name=amount]', '.tk-paste textarea'];
    var active = document.activeElement, drafts = [], key = active && active.closest('#tickets') ? active.getAttribute('data-k') : null;
    all('#tickets [data-tk]').forEach(function (art) {
      FIELDS.forEach(function (sel) {
        var el = art.querySelector(sel);
        if (!el) return;
        var focus = el === active;
        if (el.value || focus) drafts.push({ tk: art.getAttribute('data-tk'), sel: sel, value: el.value, focus: focus });
      });
    });
    $('tickets').innerHTML = T.S.tickets.length ? T.S.tickets.map(function (t) {
      var c = compute(t), payer = T.byId[t.paid_by], id = esc(t.id), my = c.total[T.me.id];
      var sub = (payer ? 'Pagó ' + esc(payer.name) : 'Cada quien paga lo suyo') + ' · ' + money(c.grand);
      if (t.expense_id || t.closed) {
        return '<article class="tk closed" data-tk="' + id + '"><header><div><b>' + esc(t.title) + '</b><small>' + sub + (my ? ' · tu parte ' + money(my) : '') + '</small></div>' +
          '<span class="pill">' + (t.expense_id ? 'En gastos' : 'Saldada') + '</span>' +
          (t.closed && !t.expense_id ? '<button class="btn" type="button" data-tk-open="' + id + '">Reabrir</button>' : '') + '</header></article>';
      }
      var edit = !!ui.edit[t.id] || !c.items.length;
      return '<article class="tk" data-tk="' + id + '">' +
        '<header><div><b>' + esc(t.title) + '</b><small>' + sub + '</small></div><div class="tk-tools">' +
          (c.items.length ? '<button class="btn" type="button" aria-pressed="' + edit + '" data-k="x' + id + '" data-tk-edit="' + id + '">' + (edit ? 'Listo' : 'Editar') + '</button>' : '') +
          '<button class="btn" type="button" data-k="c' + id + '" data-tk-share="' + id + '">Compartir</button></div></header>' +
        statusHtml(t, c) + (edit ? editHtml(t, t.created_by === T.me.id) : '') +
        (c.items.length ? '<ul class="tk-items">' + c.items.map(function (i) { return rowHtml(i, edit); }).join('') + '</ul>' : '') +
        peopleHtml(t, c) + mineHtml(t, c) + '</article>';
    }).join('') : '<p class="empty">Todavía no hay cuentas por dividir.</p>';
    ui.hot = null;
    open.forEach(function (o) { var d = document.querySelector('[data-tk="' + o[0] + '"] details[data-d="' + o[1] + '"]'); if (d) d.open = true; });
    drafts.forEach(function (d) {
      var el = document.querySelector('[data-tk="' + d.tk + '"] ' + d.sel);
      if (!el) return;
      el.value = d.value;
      if (d.focus) { el.focus({ preventScroll: true }); try { el.setSelectionRange(d.value.length, d.value.length); } catch (e) {} }
    });
    if (key) all('#tickets [data-k]').some(function (el) { return el.getAttribute('data-k') === key && (el.focus({ preventScroll: true }), true); });
    focusLinked();
  }

  // Enlace directo a una cuenta: ?cuenta=<id> lleva a ella en cuanto carga.
  var linked = null, focused = false;
  try { linked = new URLSearchParams(location.search).get('cuenta'); } catch (e) {}
  function focusLinked() {
    if (!linked) return;
    var el = document.querySelector('[data-tk="' + linked.replace(/[^\w-]/g, '') + '"]');
    if (!el) return;
    el.classList.add('focus');  // se vuelve a marcar en cada repintado; el salto solo ocurre una vez
    if (focused) return;
    focused = true;
    setTimeout(function () { var now = document.querySelector('.tk.focus'); if (now) now.scrollIntoView({ block: 'start' }); }, 400);
  }

  // Ticket leído por la skill leer-ticket. Lo que entrega es un link que trae los renglones después de
  // #ticket=: se puede abrir o pegar en "Nueva cuenta". El primero que lo usa crea la cuenta; el id sale
  // de la clave del link, así que los demás llegan a esa misma.
  // Formato (lo arma .claude/skills/leer-ticket/link.mjs): 1/clave/total/nombre/quién pagó/renglón:centavos:quién/…
  var draft = null;
  // Devuelve la cuenta por crear, o null si el código está cortado o no lo es.
  async function readCode(raw) {
    try {
      var p = raw.split('/'), text = function (x) { return decodeURIComponent(x.replace(/\+/g, ' ')).trim().slice(0, 80); }, sum = 0;
      var d = { title: text(p[3]), paid_by: T.byId[p[4]] ? p[4] : null, rows: p.slice(5).map(function (x) {
        var f = x.split(':'), c = Number(f[1]), name = text(f[0]);
        if (!name || !/^\d{1,9}$/.test(f[1]) || !c || f.length > 3) throw 0;
        sum += c;
        var who = f[2] === 'todos' ? M.map(function (m) { return { id: m.id, qty: null }; }) : decodeURIComponent(f[2] || '').split(',').filter(Boolean).map(function (w) {
          var k = w.split('.'), q = k[1] ? Number(k[1]) : null;
          if (!T.byId[k[0]] || (q !== null && !(q >= 1 && q <= 99 && q % 1 === 0))) throw 0;
          return { id: k[0], qty: q };
        });
        return { name: name, c: c, who: who };
      }) };
      if (p[0] !== '1' || !/^[a-z0-9]{6}$/.test(p[1]) || !d.title || !d.rows.length || d.rows.length > 60 || sum !== Number(p[2])) throw 0;
      var h = [].map.call(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p[1] + '/' + p[2]))), function (b) { return (b + 256).toString(16).slice(1); }).join('');
      d.id = [h.slice(0, 8), h.slice(8, 12), '4' + h.slice(13, 16), 'a' + h.slice(17, 20), h.slice(20, 32)].join('-');
      d.sum = sum; d.rows = separate(d.rows);
      return d;
    } catch (e) { return null; }
  }
  // Lo que se pega puede ser el link, el mensaje entero que lo trae, o renglones sueltos ("Cochinita 180").
  var CODE = /(?:#ticket=|^|\s)(1\/[a-z0-9]{6}\/\d+\/\S+)/;
  var asRow = function (i) { return { name: i.name, c: cents(i.amount), who: i.who.map(function (id) { return { id: id, qty: null }; }) }; };
  async function readPaste(text) {
    var m = String(text).match(CODE);
    if (m) {
      return await readCode(m[1].replace(/[)\]>`"'.]+$/, '')) ||
        // Algunos chats parten el link en varias líneas al copiarlo.
        await readCode(String(text).slice(m.index).replace(/^\s+/, '').replace(/^.*?#ticket=/, '').replace(/\s+/g, ''));
    }
    if (/#ticket=/.test(text)) return null;
    var got = parseLines(text), sum = 0;
    if (!got.items.length) return null;
    return { id: uuid(), title: $('tkTitle').value.trim(), paid_by: $('tkPaid').value || null, loose: true, rows: separate(got.items.slice(0, 60).map(function (i) { sum += cents(i.amount); return asRow(i); })), sum: sum };
  }
  async function readHash() {
    var raw = (location.hash.match(/^#ticket=(.+)$/) || [])[1];
    if (!raw) return;
    draft = await readCode(raw);
    if (!draft) {
      history.replaceState(null, '', location.pathname);
      return setTimeout(function () { T.toast('El link del ticket llegó incompleto. Cópialo otra vez, completo.'); }, 600);
    }
    if (T.me && loaded) offerDraft(); else setTimeout(function () { if (!T.me) T.openJoin(); }, 2500);
  }
  function goTo(id) {
    draft = null; linked = id; focused = false;
    history.replaceState(null, '', location.pathname + '?cuenta=' + id);
    paint();
  }
  function offerDraft() {
    if (!draft || $('dlgDraft').open) return;
    if (find(draft.id)) return goTo(draft.id);
    $('drTitle').value = draft.title;
    $('drSum').textContent = draft.rows.length + (draft.rows.length === 1 ? ' renglón · ' : ' renglones · ') + money(draft.sum);
    $('drRows').innerHTML = draft.rows.map(function (r) {
      var who = r.who.length === M.length ? 'Todos' : r.who.map(function (w) { return esc(T.byId[w.id].name) + (w.qty ? ' ' + w.qty : ''); }).join(', ');
      return '<li><span>' + esc(r.name) + (who ? '<small>' + who + '</small>' : '') + '</span><span class="amt">' + money(r.c) + '</span></li>';
    }).join('');
    $('drPaid').innerHTML = $('tkPaid').innerHTML; $('drPaid').value = draft.paid_by || '';
    T.fail($('drErr'), '');
    T.open($('dlgDraft'));
  }
  $('drForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var d = draft, form = this, title = $('drTitle').value.trim();
    if (!d || !title) return;
    T.busy(form, true); T.fail($('drErr'), '');
    var r = await T.sb.from('tickets').insert({ id: d.id, title: title, paid_by: $('drPaid').value || null, created_by: T.me.id });
    var mine = !r.error;
    if (r.error && r.error.code === '23505') r = {};  // alguien la creó mientras tanto: se usa esa
    if (mine) {
      var items = d.rows.map(function (x, n) { return { id: uuid(), ticket_id: d.id, name: x.name, amount: x.c / 100, sort: n }; }), claims = [];
      d.rows.forEach(function (x, n) {
        var byPiece = x.who.length && x.who.every(function (w) { return w.qty; }) && unitsOf(x.name) > 1;
        x.who.forEach(function (w) { claims.push(claimRow(items[n].id, w.id, byPiece ? w.qty : null)); });
      });
      r = await T.sb.from('ticket_items').insert(items);
      if (!r.error && claims.length) r = await T.sb.from('ticket_claims').insert(claims);
      if (r.error) await T.sb.from('tickets').delete().eq('id', d.id);  // no dejar una cuenta a medias
    }
    T.busy(form, false);
    if (r.error) return T.fail($('drErr'), 'No se pudo crear la cuenta. Revisa tu conexión e intenta de nuevo.');
    T.close($('dlgDraft'));
    goTo(d.id); await reload();
    T.toast(mine ? 'Cuenta creada. Toca Compartir para mandarla al grupo.' : 'Alguien ya la había creado: es esta.');
  });
  // Cerrar sin crearla la descarta en esta pantalla; el link sigue sirviendo.
  $('dlgDraft').addEventListener('close', function () { if (draft) { draft = null; history.replaceState(null, '', location.pathname); } });
  window.addEventListener('hashchange', readHash);
  if (linked) setTimeout(function () { if (!T.me) T.openJoin(); }, 2500);

  // Convierte texto pegado en renglones: "Cochinita 180", "2 Cerveza $100.00". Las líneas de propina se descartan.
  // Opcional, quién lo pidió: "Nachos 220 @Jorge, Zamy" o "@todos". Formato completo en docs/agente-tickets.md.
  var ASK = 'Lee este ticket y dame un renglón por línea con el formato: nombre importe. Sin subtotal, IVA, total ni propina. Si te digo quién pidió algo, agrégalo al final con @ y los nombres.';
  var plain = function (x) { return String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); };
  function parseLines(text) {
    var items = [], tip = null, unknown = [];
    String(text).split(/\r?\n/).forEach(function (line) {
      line = line.replace(/^[\s|*\-•·`]+|[\s|`]+$/g, '');
      if (/^ojo\b/i.test(line)) return;
      var at = line.indexOf('@'), who = [];
      if (at > -1) {
        line.slice(at + 1).split(/,|;|&|\s+y\s+/).forEach(function (n) {
          n = plain(n.replace('@', ''));
          if (!n) return;
          if (n === 'todos' || n === 'todas') return M.forEach(function (m) { if (who.indexOf(m.id) < 0) who.push(m.id); });
          var m = M.filter(function (x) { return plain(x.name) === n; })[0];
          if (m) { if (who.indexOf(m.id) < 0) who.push(m.id); } else unknown.push(n);
        });
        line = line.slice(0, at).trim();
      }
      var m = line.match(/^(.*?)[\s:.\-|$]*\$?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$/);
      if (!m) return;
      var name = m[1].replace(/[\s:.\-|$]+$/, '').trim(), amount = Number(m[2].replace(/,/g, ''));
      if (!name || !(amount > 0)) return;
      if (/^(sub\s?total|total|i\.?v\.?a\.?|cambio|efectivo|tarjeta|importe|su pago|pago)\b/i.test(name)) return;
      if (/^(propina|servicio)\b/i.test(name)) { tip = amount; return; }  // se avisa, pero no se suma
      items.push({ name: name.slice(0, 80), amount: Math.round(amount * 100) / 100, who: who });
    });
    return { items: items, tip: tip, unknown: unknown };
  }

  // Los cambios se ven al instante y se guardan en orden, uno por uno en cada renglón. Mientras
  // haya algo por guardar no se recarga: la copia del servidor todavía no lo trae y lo desharía.
  var loaded = false, timer, pending = 0, stale = false, rev = 0, lines = {};
  // after: otro cambio que debe guardarse antes (marcar un renglón espera a que el renglón exista).
  function save(key, fn, after) {
    pending++; rev++;
    var run = Promise.all([lines[key], lines[after]]).then(fn).catch(function (e) { return { error: e }; }).then(function (r) {
      pending--;
      if (lines[key] === run) delete lines[key];
      if (r && r.error) failed(); else if (!pending && stale) reload();
      return r || {};
    });
    lines[key] = run;
    return run;
  }
  async function reload() {
    if (pending) { stale = true; return; }
    stale = false;
    var from = rev;
    var r = await Promise.all([
      T.sb.from('tickets').select('*').order('created_at', { ascending: false }),
      T.sb.from('ticket_items').select('*').order('sort', { ascending: true }).order('id', { ascending: true }),
      T.sb.from('ticket_claims').select('*'),
      T.sb.from('ticket_payments').select('*')
    ]);
    if (r[0].error || r[1].error || r[2].error) return;
    var qty = r[2].data.length ? 'qty' in r[2].data[0] : !(await T.sb.from('ticket_claims').select('qty')).error;
    if (pending || rev !== from) { stale = true; if (!pending) soon(); return; }  // alguien tocó algo mientras cargaba
    hasQty = qty; loaded = true;
    T.S.tickets = r[0].data; T.S.items = r[1].data; T.S.claims = r[2].data; T.S.payments = r[3].error ? [] : r[3].data;
    paint(); offerDraft();
  }
  var soon = function () { clearTimeout(timer); timer = setTimeout(reload, 120); };
  T.load.tickets = reload; T.load.ticket_items = soon; T.load.ticket_claims = soon; T.load.ticket_payments = soon;
  T.painters.push(paint);
  T.resets.push(function () { T.S.tickets = []; T.S.items = []; T.S.claims = []; T.S.payments = []; ui.edit = {}; ui.who = {}; loaded = false; });
  var failed = function () { T.toast('No se pudo guardar. Intenta de nuevo.'); reload(); };

  // ── Marcar quién pidió qué ──
  // qty: piezas que se tomó; null = parejo con los demás; 0 = quitarlo.
  function setClaim(item, member, qty) {
    var had = T.S.claims.some(function (k) { return k.item_id === item && k.member_id === member; });
    T.S.claims = T.S.claims.filter(function (k) { return !(k.item_id === item && k.member_id === member); });
    if (qty !== 0) T.S.claims = T.S.claims.concat([claimRow(item, member, qty)]);
    paint();
    return save(item, async function () {
      var q = T.sb.from('ticket_claims');
      if (qty === 0) return q.delete().eq('item_id', item).eq('member_id', member);
      if (had) return q.update({ qty: qty }).eq('item_id', item).eq('member_id', member);
      var r = await q.insert(claimRow(item, member, qty));
      // Otra persona ya lo había marcado: queda como estaba y se vuelve a leer.
      if (r.error && r.error.code === '23505') { stale = true; return {}; }
      return r;
    }, itemOf(item).ticket_id);
  }
  function claimRow(item, member, qty) {
    var row = { item_id: item, member_id: member };
    if (hasQty) row.qty = qty;
    return row;
  }
  var claimOf = function (s, member) { return s.who.filter(function (w) { return w.id === member; })[0]; };

  // Un toque: si no lo tenía, se lo pone; si ya lo tenía, se lo quita.
  function toggle(item, member) {
    var s = split(itemOf(item));
    if (claimOf(s, member)) return setClaim(item, member, 0);
    if (s.pieces && !s.free) {
      ui.who[item] = true; paint();
      return T.toast('Las ' + s.units + ' piezas ya tienen dueño. Quítale una a alguien o repártelo parejo.');
    }
    if (member === T.me.id) ui.hot = item;
    setClaim(item, member, s.pieces ? 1 : null);
  }
  function step(item, member, by) {
    var s = split(itemOf(item)), w = claimOf(s, member);
    if (!w || (by > 0 && !s.free)) return;
    setClaim(item, member, Math.max(0, w.qty + by));
  }
  function setMode(item, even) {
    var s = split(itemOf(item)), n = s.who.length;
    if (even !== s.pieces) return;
    if (!even && n > s.units) return T.toast('Son ' + s.units + ' piezas y lo marcaron ' + n + ' personas: se queda parejo.');
    ui.even[item] = even;
    T.S.claims = T.S.claims.map(function (k) { return k.item_id === item ? claimRow(item, k.member_id, even ? null : 1) : k; });
    paint();
    if (n) save(item, function () { return T.sb.from('ticket_claims').update({ qty: even ? null : 1 }).eq('item_id', item); });
  }
  // Separa un renglón que ya estaba agrupado, sin perder lo que habían marcado. Los ids salen del
  // original: si dos personas lo separan a la vez, no queda doble.
  function splitItem(item) {
    var i = itemOf(item), first = parseInt(item.slice(0, 2), 16), n = -1;
    var parts = pieces({ name: i.name, c: cents(i.amount), who: split(i).who }, 99);
    if (parts.length < 2) return;
    var made = parts.map(function (r) {
      n++;
      return { row: { id: ((first + n + 1) % 256 + 256).toString(16).slice(1) + item.slice(2), ticket_id: i.ticket_id, name: r.name, amount: r.c / 100, sort: i.sort }, who: r.who };
    });
    var rows = made.map(function (x) { return x.row; }), claims = [];
    made.forEach(function (x) { x.who.forEach(function (w) { claims.push(claimRow(x.row.id, w.id, null)); }); });
    var at = T.S.items.indexOf(i);
    T.S.items = T.S.items.slice(0, at).concat(rows.slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; }), T.S.items.slice(at + 1));
    T.S.claims = T.S.claims.filter(function (k) { return k.item_id !== item; }).concat(claims);
    paint();
    // En la fila de la cuenta: lo que se marque en los nuevos espera a que existan.
    return save(i.ticket_id, async function () {
      var r = await T.sb.from('ticket_items').insert(rows);
      if (r.error && r.error.code !== '23505') return r;
      if (r.error) stale = true;
      else if (claims.length) {
        var c = await T.sb.from('ticket_claims').insert(claims);
        if (c.error) { await T.sb.from('ticket_items').delete().in('id', rows.map(function (x) { return x.id; })); return c; }
      }
      return T.sb.from('ticket_items').delete().eq('id', item);
    }, item);
  }
  function toggleAll(item) {
    var has = split(itemOf(item)).who.map(function (w) { return w.id; });
    if (has.length === M.length) {
      T.S.claims = T.S.claims.filter(function (k) { return k.item_id !== item; }); paint();
      return save(item, function () { return T.sb.from('ticket_claims').delete().eq('item_id', item); });
    }
    var rows = M.filter(function (m) { return has.indexOf(m.id) < 0; }).map(function (m) { return claimRow(item, m.id, null); });
    T.S.claims = T.S.claims.concat(rows); paint();
    save(item, function () { return T.sb.from('ticket_claims').insert(rows); }, itemOf(item).ticket_id);
  }

  // ── Avisar que alguien ya pagó su parte (se guarda cuánto pagó en ese momento) ──
  // Si después cambió lo que le toca, el mismo botón deja el pago al día.
  async function togglePay(tid, member) {
    var t = find(tid), c = compute(t), due = c.total[member] || 0, had = c.paid[member] != null, on = due > 0 && c.paid[member] !== due;
    var row = { ticket_id: tid, member_id: member, amount: due / 100 };
    T.S.payments = T.S.payments.filter(function (p) { return !(p.ticket_id === tid && p.member_id === member); });
    if (on) T.S.payments = T.S.payments.concat([row]);
    paint();
    var r = await save('pay' + tid + member, async function () {
      if (had) {
        var d = await T.sb.from('ticket_payments').delete().eq('ticket_id', tid).eq('member_id', member);
        if (d.error || !on) return d;
      }
      return T.sb.from('ticket_payments').insert(row);
    });
    if (!r.error && on && find(tid) && compute(find(tid)).complete) T.toast('Cuenta completa: todo tiene dueño y está pagado.');
  }

  async function share(tid) {
    var t = find(tid), url = location.origin + '/?cuenta=' + tid;
    var text = 'Cuenta "' + t.title + '": entra y marca lo que pediste.';
    try {
      if (navigator.share) return await navigator.share({ title: t.title, text: text, url: url });
      await navigator.clipboard.writeText(text + ' ' + url); T.toast('Enlace copiado. Pégalo en el chat del grupo.');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      T.toast('Comparte este enlace: ' + url);
    }
  }

  document.addEventListener('click', async function (e) {
    var t = e.target, b;
    if ((b = t.closest('[data-hit]'))) return toggle(b.getAttribute('data-hit'), T.me.id);
    if ((b = t.closest('[data-who]'))) { var w = b.getAttribute('data-who'); ui.who[w] = !ui.who[w]; return paint(); }
    if ((b = t.closest('[data-pick]'))) { var p = b.getAttribute('data-pick').split('|'); return toggle(p[0], p[1]); }
    if ((b = t.closest('[data-step]'))) { var st = b.getAttribute('data-step').split('|'); return step(st[0], st[1], Number(st[2])); }
    if ((b = t.closest('[data-mode]'))) { var md = b.getAttribute('data-mode').split('|'); return setMode(md[0], md[1] === 'even'); }
    if ((b = t.closest('[data-split]'))) return splitItem(b.getAttribute('data-split'));
    if ((b = t.closest('[data-pick-all]'))) return toggleAll(b.getAttribute('data-pick-all'));
    if ((b = t.closest('[data-pay]'))) { var pp = b.getAttribute('data-pay').split('|'); return togglePay(pp[0], pp[1]); }
    if ((b = t.closest('[data-tk-share]'))) return share(b.getAttribute('data-tk-share'));
    if ((b = t.closest('[data-tk-edit]'))) { var ed = b.getAttribute('data-tk-edit'); ui.edit[ed] = !ui.edit[ed]; ui.arm = null; return paint(); }
    if ((b = t.closest('[data-item-del]'))) {
      var id = b.getAttribute('data-item-del');
      T.S.items = T.S.items.filter(function (i) { return i.id !== id; }); paint();
      return save(id, function () { return T.sb.from('ticket_items').delete().eq('id', id); });
    }
    if ((b = t.closest('[data-tk-del]'))) {
      var tid = b.getAttribute('data-tk-del');
      // Borra lo que marcaron todos, así que pide un segundo toque.
      if (ui.arm !== tid) {
        ui.arm = tid; paint();
        return setTimeout(function () { if (ui.arm === tid) { ui.arm = null; paint(); } }, 4000);
      }
      ui.arm = null;
      T.S.tickets = T.S.tickets.filter(function (x) { return x.id !== tid; }); paint();
      if (!(await save(tid, function () { return T.sb.from('tickets').delete().eq('id', tid); })).error) T.toast('Cuenta borrada.');
      return;
    }
    if ((b = t.closest('[data-tk-done]')) || (b = t.closest('[data-tk-open]'))) {
      var done = b.hasAttribute('data-tk-done'), did = b.getAttribute(done ? 'data-tk-done' : 'data-tk-open');
      find(did).closed = done; paint();
      if ((await save(did, function () { return T.sb.from('tickets').update({ closed: done }).eq('id', did); })).error) return;
      return T.toast(done ? 'Cuenta cerrada: quedó saldada.' : 'Cuenta reabierta.');
    }
    if ((b = t.closest('[data-tk-close]'))) return closeTicket(b.getAttribute('data-tk-close'), b);
    if ((b = t.closest('[data-copy-ask]'))) {
      try { await navigator.clipboard.writeText(ASK); T.toast('Instrucción copiada.'); }
      catch (err) { var el = b.parentNode.querySelector('[data-ask]'), sel = getSelection(), rg = document.createRange(); rg.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(rg); T.toast('Mantén presionado el texto para copiarlo.'); }
      return;
    }
    if ((b = t.closest('[data-tk-paste]'))) {
      var pid = b.getAttribute('data-tk-paste'), box = b.parentNode.querySelector('textarea'), got = parseLines(box.value);
      if (!got.items.length) return T.toast('No encontré renglones: cada línea debe terminar con su importe.');
      var base = T.S.items.filter(function (i) { return i.ticket_id === pid; }).length;
      var rows = separate(got.items.map(asRow)), newRows = rows.map(function (i, n) { return { id: uuid(), ticket_id: pid, name: i.name, amount: i.c / 100, sort: base + n }; });
      var newClaims = [];
      ui.edit[pid] = true;
      rows.forEach(function (i, n) { i.who.forEach(function (w) { newClaims.push({ item_id: newRows[n].id, member_id: w.id }); }); });
      T.S.items = T.S.items.concat(newRows); T.S.claims = T.S.claims.concat(newClaims);
      box.value = ''; paint();
      var res = await save(pid, async function () {
        var x = await T.sb.from('ticket_items').insert(newRows);
        return x.error || !newClaims.length ? x : T.sb.from('ticket_claims').insert(newClaims);
      });
      if (res.error) return;
      T.toast('Agregué ' + newRows.length + (newRows.length === 1 ? ' renglón.' : ' renglones.') + (got.tip != null ? ' La propina no se suma: cada quien deja la suya.' : '') +
        (newClaims.length ? ' Ya vienen marcados los que traían nombre.' : '') + (got.unknown.length ? ' No reconocí a: ' + got.unknown.join(', ') + '.' : ''));
    }
  });

  // Agregar un renglón a mano.
  document.addEventListener('submit', async function (e) {
    var f = e.target.closest('[data-tk-add]');
    if (!f) return;
    e.preventDefault();
    var tid = f.getAttribute('data-tk-add'), amount = Math.round(Number(f.amount.value) * 100) / 100, name = f.name.value.trim();
    if (!name || !(amount > 0)) return;
    ui.edit[tid] = true;  // el primer renglón no cierra la captura
    var base = T.S.items.filter(function (i) { return i.ticket_id === tid; }).length;
    var rows = separate([asRow({ name: name, amount: amount, who: [] })]).map(function (r, n) { return { id: uuid(), ticket_id: tid, name: r.name, amount: r.c / 100, sort: base + n }; });
    f.reset();
    T.S.items = T.S.items.concat(rows); paint();
    var again = document.querySelector('[data-tk-add="' + tid + '"] input[name=name]');
    if (again) again.focus();
    save(tid, function () { return T.sb.from('ticket_items').insert(rows); });
    if (rows.length > 1) T.toast('Lo separé en ' + rows.length + ' renglones de ' + money(cents(rows[0].amount)) + ', para que cada quien toque el suyo.');
  });

  // Forma de pago.
  document.addEventListener('change', async function (e) {
    var s = e.target.closest('[data-tk-payer]');
    if (!s) return;
    var t = find(s.getAttribute('data-tk-payer'));
    t.paid_by = s.value || null; paint();
    save(t.id, function () { return T.sb.from('tickets').update({ paid_by: t.paid_by }).eq('id', t.id); });
  });

  // Si alguien pagó todo: crea un gasto con el monto exacto de cada quien y liga la cuenta a él.
  async function closeTicket(id, btn) {
    var t = find(id), c = compute(t);
    if (c.unassigned || !c.ids.length || !t.paid_by) return;
    btn.disabled = true;
    var shares = {};
    c.ids.forEach(function (m) { shares[m] = c.total[m] / 100; });
    var ex = { id: uuid(), concept: t.title, amount: c.grand / 100, paid_by: t.paid_by, split: c.ids, shares: shares, created_by: T.me.id };
    var r = await T.sb.from('expenses').insert(ex);
    if (r.error) { btn.disabled = false; return T.toast('No se pudo pasar a gastos. Intenta de nuevo.'); }
    r = await T.sb.from('tickets').update({ expense_id: ex.id }).eq('id', id);
    if (r.error) { await T.sb.from('expenses').delete().eq('id', ex.id); return failed(); }
    t.expense_id = ex.id; paint(); T.reloadExpenses();
    T.toast('Cuenta en gastos, con lo de cada quien.');
  }

  // ── Nueva cuenta: pegando el ticket leído o a mano ──
  $('tkPaid').innerHTML = '<option value="">Cada quien paga lo suyo</option>' + M.filter(function (m) { return m.adult; })
    .map(function (m) { return '<option value="' + m.id + '">Pagó ' + esc(m.name) + ' y se le repone</option>'; }).join('');
  readHash();
  $('tkAdd').addEventListener('click', function () {
    $('tkForm').reset(); T.fail($('tkErr'), ''); $('tkPaid').value = '';
    T.open($('dlgTk'));
  });

  async function takePaste() {
    var text = $('tkCode').value, d = await readPaste(text);
    if (!$('dlgTk').open || $('tkCode').value !== text) return;
    if (!d) return T.fail($('tkErr'), 'No pude leer lo que pegaste: parece que está incompleto. Cópialo otra vez, desde "https" hasta el final.');
    T.close($('dlgTk'));
    draft = d; offerDraft();
  }
  $('tkCode').addEventListener('input', function (e) {
    T.fail($('tkErr'), '');
    // Al pegar sigue solo; si se escribe a mano, espera al botón.
    if (e.inputType === 'insertFromPaste' || CODE.test(this.value)) takePaste();
  });
  $('tkPasteBtn').addEventListener('click', async function () {
    var text = '';
    try { text = (await navigator.clipboard.readText()).trim(); } catch (e) {}
    if (!text) { $('tkCode').focus(); return T.fail($('tkErr'), 'No hay nada copiado, o el celular no dio permiso. Mantén presionado el recuadro y elige Pegar.'); }
    $('tkCode').value = text; T.fail($('tkErr'), '');
    takePaste();
  });

  $('tkForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    if ($('tkCode').value.trim()) return takePaste();
    T.fail($('tkErr'), '');
    var t = { id: uuid(), title: $('tkTitle').value.trim(), paid_by: $('tkPaid').value || null, created_by: T.me.id };
    if (!t.title) { $('tkTitle').focus(); return T.fail($('tkErr'), 'Pega el ticket o escribe qué fue.'); }
    T.busy(this, true);
    var r = await T.sb.from('tickets').insert(t);
    T.busy(this, false);
    if (r.error) return T.fail($('tkErr'), 'No se pudo crear la cuenta. Intenta de nuevo.');
    T.close($('dlgTk')); await reload();
    T.toast('Cuenta creada. Agrega los renglones y compártela con el grupo.');
  });
})();
