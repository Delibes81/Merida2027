---
name: leer-ticket
description: Lee la foto de un ticket o cuenta (restaurante, bar, súper) y genera un código (un link) que se pega en la página del viaje Mérida 2027 o se abre, y carga los platillos para que cada quien toque lo que pidió. Úsala siempre que manden la foto de un ticket o pidan "lee el ticket", "divide la cuenta", "hazme el link de la cuenta", "dame el código del ticket", aunque solo manden la imagen sin texto.
---

# Leer un ticket y generar su link

Tú lees la foto; el script hace las cuentas y arma el link. Nunca calcules ni escribas el link a mano. No hacen falta contraseñas: la app crea la cuenta cuando alguien del grupo abre el link.

## 1. Lee la foto

Mira la imagen completa antes de transcribir. Si algo sale chico, borroso o girado, recórtalo y amplíalo en tu carpeta temporal y vuelve a leerlo. Si son varias fotos del mismo ticket, únelas sin repetir los renglones que salgan en dos.

- Un renglón por producto, en el orden del ticket. **`importe` es el total del renglón**, no el precio unitario: 3 cervezas de $50 son `cantidad: 3, importe: 150`. La página los separa sola en 3 renglones de $50, para que cada quien toque el suyo; tú no los separes. `cantidad` es solo cuántas veces se pidió: "2 huevos al gusto" es un platillo, con cantidad 1.
- Nombres cortos y legibles, con las abreviaturas obvias corregidas ("CERV CORONA" es "Cerveza Corona"). No metas la cantidad en el nombre.
- Los extras con costo van como renglón propio. Las notas sin costo ("sin cebolla") y los renglones cancelados no van.
- Subtotal, IVA, total, cambio y formas de pago no son renglones.
- **La propina o el servicio nunca se reparten**: cada quien deja la suya. Solo se anotan en `propina`.
- El IVA normalmente ya viene en los precios. Usa `iva_aparte` solo si los renglones suman el subtotal y el IVA se cobra encima.
- Un descuento a un producto se resta de su importe. Uno a toda la cuenta va en `descuento`, en positivo.
- Lo que no se lea, no lo inventes.

## 2. Genera el link

Escribe el JSON en tu carpeta temporal (no en el repositorio) y corre el script que está junto a este archivo:

```bash
node .claude/skills/leer-ticket/link.mjs /ruta/temporal/ticket.json
```

```json
{
  "lugar": "Cena en La Chaya",
  "renglones": [
    { "nombre": "Cochinita pibil", "importe": 180 },
    { "nombre": "Cerveza Corona", "cantidad": 3, "importe": 150, "quien": { "Jorge": 2, "Zamy": 1 } },
    { "nombre": "Nachos", "importe": 220, "quien": "todos" },
    { "nombre": "Sopa de lima", "importe": 95, "quien": ["Caro", "Lore"] }
  ],
  "iva_aparte": 0,
  "descuento": 0,
  "propina": 64.5,
  "total_impreso": 709.5,
  "total_incluye_propina": true,
  "pago": null
}
```

- `lugar`: el nombre del lugar, o lo que diga la persona ("cena del sábado").
- `quien` es opcional y **solo se llena si la persona lo dijo**: lista de nombres (parejo), piezas por nombre, o `"todos"`. Si no, omítelo: cada quien lo marca en la app.
- `pago`: solo si dicen que alguien pagó todo y hay que reponerle. Si no, `null`.
- `total_impreso`: el total grande del ticket; `null` si no se lee. `total_incluye_propina` es obligatorio cuando hay propina.
- Nombres válidos: Liliana, Delibes, Jorge, Zamy, Chang, Sonia, Takeshi, Caro, Lore. Si hablan en primera persona y no sabes quién es, pregunta.

Si dice que no cuadra, vuelve a la foto y corrige lo que leíste mal. No ajustes un importe solo para que cuadre. Si después de revisar sigue sin cuadrar, dile a la persona cuánto falta o sobra y qué renglón es dudoso; usa `"aceptar_diferencia": true` solo si te dice que siga.

## 3. Entrega

Responde corto, en español:

1. El link, copiado **exactamente** como lo imprimió el script, como enlace: `[Abrir y crear la cuenta](link)`.
2. Qué sigue: "Ábrelo, revisa, toca **Crear cuenta** y luego **Mandar por WhatsApp**. A tus amigos les llega un link corto: escriben su nombre, tocan lo suyo, guardan y ven su total, sin contraseña." Aclara que al chat se manda ese link corto, no este. Debajo, el mismo link en un bloque de código, por si usa la app instalada: se pega en **Costos → Nueva cuenta → Pegar**.
3. Una tabla con los renglones y el total, para compararla con el ticket. Los de varias piezas, en una sola fila con el precio de cada una: "3 Café de olla ($70 c/u)".
4. Los avisos del script (OJO, propina) y cualquier renglón dudoso. Si la propina ya venía cobrada en el ticket, recuérdalo: la app no la suma, así que cada quien la agrega a su parte.

El mismo link le sirve a cualquiera del grupo: el primero crea la cuenta y los demás llegan a esa misma. Para corregir algo antes de crearla, genera otro link; si ya se creó, se corrige en la app con **Editar**, porque un link nuevo crea otra cuenta.
