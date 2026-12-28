// Cómo se reparte un renglón entre quienes lo pidieron. Lo usan la página del viaje (cuentas.js)
// y la página rápida que se manda por WhatsApp (cuenta-rapida.js), para que el total sea el mismo.
window.Reparto = (function () {
  'use strict';
  var cents = function (n) { return Math.round(Number(n) * 100); };

  // Piezas de un renglón, según el número con el que empieza: "3 Cerveza Corona" son 3.
  // No cuentan los números que son parte del nombre ("7 Up", "3 Leches", "12 oz Rib eye", "2x1 Margarita").
  // Con una "x" se cuentan siempre: "2 x 7 Up".
  function lot(name) {
    var m = String(name).match(/^\s*(\d{1,2})\s*(?:(?:x|pzas?\.?|pz\.?)\s+(?!1\b)(\S.*)|\s(?!(?:up|leches|quesos|oz|ml|grs?|g|kg|lts?|l|cm)\b)([a-záéíóúñ].*))$/i);
    return m && Number(m[1]) >= 2 ? { n: Number(m[1]), name: (m[2] || m[3]).trim() } : { n: 1, name: name };
  }

  // Cómo queda repartido un renglón, en centavos. Por piezas, cada quien paga las suyas y lo que
  // nadie tomó queda sin asignar. Parejo, se divide igual entre quienes lo marcaron.
  // ids: la gente del grupo, en orden. even: parejo aunque nadie lo haya marcado todavía.
  function split(i, claims, ids, hasQty, even) {
    var c = cents(i.amount), units = hasQty ? lot(i.name).n : 1, by = {};
    claims.forEach(function (k) { if (k.item_id === i.id) by[k.member_id] = k; });
    var who = ids.filter(function (id) { return by[id]; }).map(function (id) { return { id: id, qty: by[id].qty || null, c: 0 }; });
    var pieces = units > 1 && (who.length ? who.every(function (w) { return w.qty; }) : !even);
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
  return { cents: cents, lot: lot, split: split };
})();
