#!/usr/bin/env node
// Convierte un ticket ya leído (JSON) en un link que carga la cuenta en la página del viaje.
// Uso:  node link.mjs ticket.json      o      node link.mjs < ticket.json
// Hace aquí las cuentas (IVA aparte, descuentos, cuadre con el total) para que no dependan de quien leyó la foto.
// El link lleva los renglones adentro: no usa contraseñas ni se conecta a la base.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const SITE = process.env.MERIDA_SITE || 'https://merida2027.vercel.app';
const NAMES = ['Liliana', 'Delibes', 'Jorge', 'Zamy', 'Chang', 'Sonia', 'Takeshi', 'Caro', 'Lore'];  // los de assets/grupo.js
const plain = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const money = (c) => '$' + (c / 100).toLocaleString('es-MX', { minimumFractionDigits: 2 });
const stop = (msg) => { console.error('NO SE GENERÓ EL LINK\n' + msg); process.exit(1); };
const cents = (n, what) => {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) stop(`${what} debe ser un número, sin signo de pesos ni comas (llegó ${JSON.stringify(n)}).`);
  return Math.round(n * 100);
};
const member = (n) => { const id = plain(n); if (!NAMES.some((x) => plain(x) === id)) stop(`No conozco a "${n}". Los nombres son: ${NAMES.join(', ')}.`); return id; };

// Igual que lot() en assets/cuentas.js: cuántas piezas entiende la página al leer el nombre.
const units = (name) => { const m = name.match(/^\s*(\d{1,2})\s*(?:(?:x|pzas?\.?|pz\.?)\s+(?!1\b)(\S.*)|\s(?!(?:up|leches|quesos|oz|ml|grs?|g|kg|lts?|l|cm)\b)([a-záéíóúñ].*))$/i); return m && Number(m[1]) >= 2 ? Number(m[1]) : 1; };
const label = (qty, base) => {
  if (qty > 1) return units(`${qty} ${base}`) === qty ? `${qty} ${base}` : `${qty} x ${base}`;
  // Un solo platillo cuyo nombre empieza con número ("2 huevos al gusto") no se debe separar.
  return units(base) > 1 ? base.replace(/^\s*(\d+)\s*(?:x\s+)?(.*)$/i, (_, n, rest) => `${rest[0].toUpperCase()}${rest.slice(1)} (${n})`) : base;
};

let t;
try { t = JSON.parse(readFileSync(process.argv[2] || 0, 'utf8')); } catch (e) { stop('El JSON no se pudo leer: ' + e.message); }

const known = ['lugar', 'renglones', 'iva_aparte', 'descuento', 'propina', 'total_impreso', 'total_incluye_propina', 'pago', 'aceptar_diferencia'];
Object.keys(t).forEach((k) => { if (!known.includes(k)) stop(`No conozco el campo "${k}". Los campos son: ${known.join(', ')}.`); });
const title = String(t.lugar || '').trim().slice(0, 80);
if (!title) stop('Falta "lugar": el nombre de la cuenta.');
if (!Array.isArray(t.renglones) || !t.renglones.length) stop('Faltan los renglones.');
if (t.renglones.length > 60) stop('Son más de 60 renglones: divide el ticket en dos cuentas.');

const rows = t.renglones.map((r, n) => {
  const base = String(r.nombre || '').trim(), c = cents(r.importe, `El importe de "${base || 'renglón ' + (n + 1)}"`);
  if (!base) stop(`El renglón ${n + 1} no tiene nombre.`);
  if (!c) stop(`"${base}" vale $0: quítalo.`);
  const qty = r.cantidad == null ? 1 : r.cantidad;
  if (!Number.isInteger(qty) || qty < 1 || qty > 99) stop(`La cantidad de "${base}" debe ser un entero de 1 a 99. Si es por peso, déjala en el nombre.`);
  let who = [];
  if (r.quien === 'todos') who = ['todos'];
  else if (Array.isArray(r.quien)) who = [...new Set(r.quien.map(member))];
  else if (r.quien && typeof r.quien === 'object') {
    who = Object.entries(r.quien).map(([k, v]) => { if (!Number.isInteger(v) || v < 1) stop(`Las piezas de ${k} en "${base}" deben ser un entero.`); return member(k) + '.' + v; });
    const sum = Object.values(r.quien).reduce((a, b) => a + b, 0);
    if (qty < 2 || sum > qty) stop(`En "${base}" hay ${qty} pieza(s) y repartiste ${sum}.`);
  } else if (r.quien != null) stop(`"quien" en "${base}" debe ser una lista de nombres, piezas por nombre o "todos".`);
  return { name: label(qty, base).slice(0, 80), qty, c, who };
});

// Reparte un monto en proporción a los renglones, exacto al centavo.
function spread(amount, sign) {
  if (!amount) return;
  const all = rows.reduce((a, r) => a + r.c, 0);
  if (sign < 0 && amount >= all) stop('El descuento es mayor que la cuenta.');
  const parts = rows.map((r, i) => ({ i, x: Math.floor(amount * r.c / all), rest: (amount * r.c) % all }));
  let left = amount - parts.reduce((a, p) => a + p.x, 0);
  [...parts].sort((a, b) => b.rest - a.rest).forEach((p) => { if (left > 0) { p.x++; left--; } });
  parts.forEach((p) => { rows[p.i].c += sign * p.x; });
  if (rows.some((r) => r.c <= 0)) stop('Con el descuento, un renglón queda en $0. Quítalo y ajusta el descuento.');
}
const tax = cents(t.iva_aparte || 0, 'iva_aparte'), off = cents(t.descuento || 0, 'descuento'), tip = cents(t.propina || 0, 'propina');
spread(off, -1); spread(tax, 1);

const sum = rows.reduce((a, r) => a + r.c, 0), notes = [];
if (t.total_impreso == null) notes.push('OJO: sin total impreso no se pudo comprobar que la lectura cuadre.');
else {
  if (tip && typeof t.total_incluye_propina !== 'boolean') stop('Hay propina: indica en "total_incluye_propina" si el total impreso ya la trae (true o false).');
  const want = cents(t.total_impreso, 'total_impreso') - (t.total_incluye_propina ? tip : 0), diff = sum - want;
  if (Math.abs(diff) > 100 && t.aceptar_diferencia !== true) {
    stop(`No cuadra: los renglones suman ${money(sum)} y el ticket dice ${money(want)} sin propina (${diff > 0 ? 'sobran' : 'faltan'} ${money(Math.abs(diff))}).\n` +
      'Vuelve a mirar la foto: renglón saltado o repetido, precio unitario en vez de importe, IVA o descuento aparte, propina ya incluida.');
  }
  notes.push(diff ? `OJO: hay ${money(Math.abs(diff))} de diferencia con el ticket.` : 'Cuadra exacto con el ticket.');
}
if (tip) notes.push(`La propina (${money(tip)}) quedó fuera: cada quien deja la suya.`);

const enc = (s) => encodeURIComponent(s).replace(/[!'()*~_]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
const token = [...randomBytes(6)].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
// versión / clave única / total en centavos (detecta links incompletos) / nombre / quién pagó / renglones
const link = `${SITE}/#ticket=` + ['1', token, sum, enc(title), t.pago ? member(t.pago) : '-',
  ...rows.map((r) => enc(r.name) + ':' + r.c + (r.who.length ? ':' + r.who.join(',') : ''))].join('/');

console.log([`${title} · ${rows.length} renglones · ${money(sum)}` + (t.pago ? ` · pagó ${t.pago}` : ''),
  ...rows.map((r) => `  ${money(r.c).padStart(11)}  ${r.name}` + (r.qty > 1 && r.qty <= 20 ? `  → ${r.qty} renglones de ${r.c % r.qty ? 'aprox. ' : ''}${money(Math.round(r.c / r.qty))}` : '') + (r.who.length ? `  (${r.who.join(', ')})` : '')), ...notes, '', 'LINK', link].join('\n'));
