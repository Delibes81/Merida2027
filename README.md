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
| `assets/notificaciones.js`, `api/avisar.js` | Notificaciones al celular cuando alguien publica un aviso |
| `assets/docs.js` | Documentos del viaje (archivos privados en Supabase Storage) |
| `assets/cuentas.js` | Dividir una cuenta por consumo |
| `c/index.html`, `assets/cuenta-rapida.js` | La cuenta que se manda por WhatsApp: escribir el nombre, marcar y ver el total |
| `assets/reparto.js` | Cómo se reparte un renglón (lo usan las dos páginas de cuentas) |
| `assets/hoy.js` | Modo "hoy": lo de ese día durante el viaje (se previsualiza con `?hoy=2027-02-26T14:30`) |
| `assets/mapa.js` | Mapa interactivo de la ruta (Leaflet y OpenStreetMap) |
| `sw.js`, `manifest.webmanifest`, `icons/` | App instalable y disponible sin señal |
| `assets/config.js` | URL y clave pública de Supabase |
| `supabase/schema.sql` | Tablas, permisos, almacenamiento y tiempo real |
| `docs/agente-tickets.md` | Instrucciones para un asistente que lee la foto de un ticket y devuelve texto listo para pegar |

La página no tiene paso de build. La única función de servidor es `api/avisar.js`, que manda las notificaciones; `package.json` existe solo por ella.

## Tema claro y oscuro

La página abre en claro; el interruptor de la barra superior cambia a oscuro y la elección se guarda en cada teléfono (`localStorage`, clave `merida2027.theme`). Todos los colores son fichas al inicio de `assets/styles.css`: `:root` es el tema claro y `:root[data-theme="dark"]` el oscuro. Los acentos tienen dos versiones: `--pink`, `--aqua`, `--sun` y `--coral` para rellenos (siempre con texto `--ink` encima) y `--pink-t`, `--aqua-t`, `--sun-t` y `--coral-t` cuando el color es texto sobre el fondo. Un bloque toma su color con las clases `c-pink`, `c-aqua`, `c-sun` o `c-coral`. El mar de la portada y el mapa leen las mismas fichas y se repintan con el evento `themechange`.

## Dividir una cuenta

Cada quien toca el renglón que pidió y ve su parte fija abajo. El botón de la derecha de cada renglón ("Quién más") sirve para compartirlo o marcarlo por otra persona, y "Editar" guarda lo demás: agregar o quitar renglones, pegar una lista, cómo se paga y borrar.

Si un renglón empieza con una cantidad ("3 Cerveza 150"), al crearlo se separa en uno por pieza (tres de $50), para que cada quien toque el suyo. Con más de 20 piezas se queda junto y se reparte por piezas, igual que los que ya estaban agrupados; esos también se pueden separar desde "Quién más". Repartir por piezas usa la columna `qty` de `ticket_claims`, que se crea al volver a correr `supabase/schema.sql`; mientras no exista, un renglón agrupado se reparte parejo.

### El link de WhatsApp

*Compartir* (o *Mandar por WhatsApp*, al crear la cuenta) manda `/c/?<id>`: una página ligera con solo esa cuenta. Cada quien escribe su nombre, toca lo que pidió, guarda y ve su total. No pide contraseña: el id del link es la llave y las funciones `quick_ticket` y `quick_save` de `supabase/schema.sql` solo dejan ver esa cuenta y cambiar lo que marcó una persona del grupo. Quien tenga el link puede poner el nombre de otro, así que se manda solo al chat del grupo. Al cerrar la cuenta o pasarla a gastos ya no se puede cambiar.

Si dos personas tocan el mismo café a la vez y hay otro igual libre, la segunda se queda con el otro. Los nombres están en `assets/cuenta-rapida.js` y deben coincidir con los de `assets/grupo.js`.

## Leer un ticket desde Claude Code

La skill `.claude/skills/leer-ticket` convierte la foto de un ticket en un link. En una sesión de Claude Code con este repositorio, manda la foto y pide "lee el ticket" (o escribe `/leer-ticket`).

Quien ya tiene su sesión abre ese link, revisa, toca *Crear cuenta* y luego *Mandar por WhatsApp*, que manda otro link, corto, para los demás. También se puede copiar y pegar en *Costos → Nueva cuenta* (útil si la página está instalada como app, porque los links se abren en el navegador). La página no lee fotos ni usa una API de pago: la lectura la hace Claude Code.

El link lleva los renglones adentro, así que no usa contraseñas ni se conecta a la base: quien lo abre primero, ya con su sesión, revisa y crea la cuenta; los demás que abran el mismo link llegan a esa misma. El script `link.mjs` reparte IVA aparte y descuentos, deja fuera la propina y no genera el link si los renglones no cuadran con el total impreso.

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

## Notificaciones de los avisos (una sola vez)

1. Corre `supabase/schema.sql` en el *SQL Editor*.
2. Genera un par de claves con `npx web-push generate-vapid-keys` y guarda la **privada** en Vercel (*Settings → Environment Variables*) como `VAPID_PRIVATE_KEY`. La pública se calcula de ella; no va en ningún lado. Nunca la pongas en el repositorio.
3. Vuelve a publicar el sitio para que tome la variable.

Cada quien las activa en su celular, en **Avisos → Activar**. En iPhone solo funcionan con la página agregada al inicio (iOS 16.4 o más reciente) y activándolas desde ese ícono. Sin la variable, la página funciona igual y no muestra la opción. Si cambias la clave, los celulares se vuelven a registrar solos la próxima vez que abran la página.

## Verlo en local

```bash
npx serve .
```

## Publicar

En Vercel: importar este repositorio. La única variable es `VAPID_PRIVATE_KEY`, para las notificaciones; cada push a `main` se publica solo.
