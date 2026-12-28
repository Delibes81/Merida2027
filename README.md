# Mérida 2027

Sitio del grupo para el viaje a la boda de Clau y Diego en Yucatán (25 feb – 2 mar 2027): itinerario, datos de la boda, ruta, lugares, pendientes, costos, vuelos y gastos compartidos.

## Estructura

| Ruta | Qué es |
|---|---|
| `index.html` | La página |
| `assets/styles.css` | Estilos |
| `assets/app.js` | Portada animada, cuenta regresiva, mapa y calculadora |
| `assets/grupo.js` | Núcleo del grupo: acceso, pendientes, "me apunto", vuelos, reservas y gastos |
| `assets/avisos.js` | Muro de avisos |
| `assets/docs.js` | Documentos del viaje (archivos privados en Supabase Storage) |
| `assets/cuentas.js` | Dividir una cuenta por consumo |
| `assets/hoy.js` | Modo "hoy": lo de ese día durante el viaje (se previsualiza con `?hoy=2027-02-26T14:30`) |
| `assets/mapa.js` | Mapa interactivo de la ruta (Leaflet y OpenStreetMap) |
| `sw.js`, `manifest.webmanifest`, `icons/` | App instalable y disponible sin señal |
| `assets/config.js` | URL y clave pública de Supabase |
| `api/ticket.js` | Función de Vercel que lee la foto de un ticket con la API de Claude |
| `supabase/schema.sql` | Tablas, permisos, almacenamiento y tiempo real |
| `docs/agente-tickets.md` | Instrucciones para un asistente que lee la foto de un ticket y devuelve texto listo para pegar |

La página no tiene paso de build. La única dependencia es la de `api/ticket.js`, que Vercel instala solo.

## Tema claro y oscuro

La página abre en claro; el interruptor de la barra superior cambia a oscuro y la elección se guarda en cada teléfono (`localStorage`, clave `merida2027.theme`). Todos los colores son fichas al inicio de `assets/styles.css`: `:root` es el tema claro y `:root[data-theme="dark"]` el oscuro. Los acentos tienen dos versiones: `--pink`, `--aqua`, `--sun` y `--coral` para rellenos (siempre con texto `--ink` encima) y `--pink-t`, `--aqua-t`, `--sun-t` y `--coral-t` cuando el color es texto sobre el fondo. Un bloque toma su color con las clases `c-pink`, `c-aqua`, `c-sun` o `c-coral`. El mar de la portada y el mapa leen las mismas fichas y se repintan con el evento `themechange`.

## Dividir una cuenta

Cada quien toca el renglón que pidió y ve su parte fija abajo. El botón de la derecha de cada renglón ("Quién más") sirve para compartirlo o marcarlo por otra persona, y "Editar" guarda lo demás: agregar o quitar renglones, pegar una lista, cómo se paga y borrar.

Si un renglón empieza con una cantidad ("3 Cerveza"), se puede repartir por piezas: cada quien dice cuántas se tomó. Eso usa la columna `qty` de `ticket_claims`, que se crea al volver a correr `supabase/schema.sql`; mientras no exista, todo se reparte parejo.

## Leer un ticket desde Claude Code

La skill `.claude/skills/leer-ticket` convierte la foto de un ticket en un link. En una sesión de Claude Code con este repositorio, manda la foto y pide "lee el ticket" (o escribe `/leer-ticket`).

El link lleva los renglones adentro, así que no usa contraseñas ni se conecta a la base: quien lo abre primero, ya con su sesión, revisa y crea la cuenta; los demás que abran el mismo link llegan a esa misma. El script `link.mjs` reparte IVA aparte y descuentos, deja fuera la propina y no genera el link si los renglones no cuadran con el total impreso.

## Lectura de tickets dentro de la página (opcional)

Para que la foto de un ticket se convierta en renglones, agrega en Vercel (*Settings → Environment Variables*) la variable `ANTHROPIC_API_KEY` con una clave de la consola de Anthropic y vuelve a desplegar. Sin ella todo funciona igual, solo que los renglones se capturan a mano. La función solo responde a quien ya entró al grupo, y cada lectura tiene un costo pequeño que se cobra a esa clave.

## Conectar Supabase (una sola vez)

1. **Tablas**: en Supabase abre *SQL Editor*, pega todo `supabase/schema.sql` y dale *Run*.
2. **Contraseñas**: en el mismo editor da una a cada persona (el id es el nombre en minúsculas: `liliana`, `delibes`, `jorge`, `zamy`, `chang`, `sonia`, `takeshi`, `caro`, `lore`):

   ```sql
   select set_password('jorge', 'la-contraseña');
   ```

   Se guardan cifradas; no las pongas en el repositorio. Para cambiar una, vuelve a correr `set_password`: los dispositivos de esa persona tendrán que entrar de nuevo.

3. **Acceso anónimo**: en *Authentication → Sign In / Providers* activa *Anonymous sign-ins*.
4. **Clave pública**: en *Project Settings → API Keys* copia la clave *publishable* (o *anon*) y pégala en `supabaseKey` dentro de `assets/config.js`.

Cuando `schema.sql` cambie, vuelve a correrlo completo: está hecho para ejecutarse varias veces sin borrar datos ni contraseñas.

La clave pública puede vivir en el repositorio: los datos los protegen las reglas de `schema.sql`. La clave *secret* / *service_role* nunca va en este proyecto.

### Cómo funciona el acceso

Cada persona elige su nombre y escribe su contraseña (no importan mayúsculas). Supabase crea una sesión anónima para ese dispositivo y, si la contraseña es la de esa persona, la liga a ella; sin ese paso no se puede leer ni escribir nada. Tras 6 intentos fallidos con un nombre, ese nombre queda bloqueado media hora.

## Verlo en local

```bash
npx serve .
```

## Publicar

En Vercel: importar este repositorio. No requiere configuración; cada push a `main` se publica solo.
