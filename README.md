# 🎹 Teclado Remoto

Convierte tu móvil en un teclado inalámbrico para el Mac. El texto aparece directamente en la aplicación activa donde esté el cursor, como si usaras un teclado físico.

---

## ¿Cómo funciona?

1. El Mac ejecuta un servidor Node.js que sirve una web app y escucha conexiones WebSocket.
2. El móvil abre esa web app en el navegador y se conecta por WebSocket.
3. Al escribir en el móvil, los caracteres se envían al servidor, que los inyecta en el sistema operativo de macOS usando **AppleScript** (`osascript`).

### Por qué AppleScript y no robotjs o nut.js

`robotjs` y `nut.js` son librerías que requieren compilar módulos nativos de C++. En Apple Silicon (M1/M2/M3/M4) esta compilación falla con frecuencia por dependencias no actualizadas. `osascript` (AppleScript) viene **integrado en macOS**, no necesita instalación extra y funciona perfectamente en todos los chips Apple.

---

## Instalación

```bash
cd teclado-remoto
npm install
```

---

## Uso

```bash
npm start
```

Al ejecutar, verás en la terminal:
- La **IP local** del Mac.
- Un **código QR** para escanear desde el móvil.
- La **URL directa** por si prefieres escribirla.

---

## Permisos de macOS (paso crítico)

Para que la app pueda inyectar texto en otras aplicaciones, macOS exige permiso de **Accesibilidad** para el proceso que ejecuta Node.js (es decir, tu aplicación de terminal).

### macOS Ventura / Sonoma / Sequoia (ajustes modernos)

1. Abre **Ajustes del Sistema**.
2. Ve a **Privacidad y Seguridad** → **Accesibilidad**.
3. Haz clic en **+** y añade tu aplicación de terminal:
   - **Terminal** (app nativa de macOS)
   - **iTerm2**, **Ghostty**, **Warp**, etc. — la que uses habitualmente.
4. Cierra y vuelve a ejecutar `npm start`.

> La primera vez que la app intente escribir, macOS puede mostrar un diálogo de confirmación. Acepta y reinicia el servidor si es necesario.

---

## Conexión desde el móvil

1. Asegúrate de que el **móvil y el Mac están en la misma red WiFi**.
2. Ejecuta `npm start` en el Mac.
3. Escanea el **código QR** que aparece en la terminal con la cámara del móvil.
4. El navegador abrirá la web app automáticamente.
5. El indicador pasará a **"Conectado ✓"** en verde.

---

## Modos de escritura

### ⚡ Tiempo real
Cada carácter se envía al Mac en cuanto lo escribes. Ideal para escribir frases cortas de forma natural.

### 📤 Enviar todo
Redacta el texto completo en el móvil (con autocompletar y corrección activados) y pulsa **"Enviar texto"** para enviarlo al Mac de una vez. Se usa el **portapapeles** (ver abajo).

---

## Modo pegado vía portapapeles

Al pulsar **"Enviar texto"**, la app usa una técnica más fiable para textos largos:

1. El móvil envía el texto completo al servidor.
2. El servidor lo copia al portapapeles del Mac con `pbcopy`.
3. A continuación simula `Cmd+V` para pegarlo en la aplicación activa.

> **Nota:** esto reemplaza temporalmente el contenido del portapapeles del Mac.

---

## Problemas frecuentes

### El móvil no conecta

**Causa más común:** el móvil no está en la misma red WiFi que el Mac.
- Verifica que ambos dispositivos usan la misma red (no datos móviles).
- Si el Mac tiene activo un cortafuegos estricto, ve a **Ajustes del Sistema → Red → Firewall → Opciones…** y permite conexiones entrantes para Node.js.

---

### macOS no escribe — error de Accesibilidad

Verás en la terminal algo como:
```
osascript is not allowed to send keystrokes.
```

**Solución:** sigue los pasos del apartado "Permisos de macOS" de este README y reinicia el servidor.

---

### El firewall bloquea la conexión

En **Ajustes del Sistema → Red → Firewall → Opciones**, añade Node.js a la lista de aplicaciones permitidas, o desactiva temporalmente el firewall para pruebas.

---

### La librería de simulación de teclado falla en Apple Silicon

Este proyecto usa `osascript`, que **no falla en Apple Silicon**. Si migraste desde otra versión del proyecto que usaba `robotjs` o `nut.js`, puedes eliminar esos paquetes y el proyecto funcionará con las dependencias actuales.

---

### Puerto en uso

Si el puerto 3000 ya lo usa otro proceso:

```bash
PORT=3001 npm start
```

---

### Solo quiero conectar un móvil a la vez

El servidor rechaza conexiones adicionales mientras haya un cliente activo. El segundo dispositivo verá el mensaje *"Ya hay un dispositivo conectado"* y la conexión se cerrará automáticamente.

---

## Añadir autenticación en el futuro

El código está preparado para extenderse. Busca los comentarios con **"Punto de extensión futura"** en `server.js`:

- En `wss.on('connection', ...)` puedes validar un token en la URL antes de aceptar la conexión.
- En `pasteViaClipboard()` puedes verificar que el cliente está autorizado antes de ejecutar el pegado.

---

## Estructura del proyecto

```
teclado-remoto/
├── package.json      — dependencias y scripts
├── server.js         — servidor HTTP + WebSocket + inyección de teclado
├── public/
│   ├── index.html    — interfaz del móvil
│   ├── style.css     — estilos (iOS/Android, dark mode)
│   └── app.js        — lógica del cliente (WebSocket, modos, botones)
└── README.md
```

---

## Ejemplo de uso

1. Abre **Outlook** en el Mac y haz clic en el cuerpo de un email.
2. Ejecuta `npm start` en la terminal del Mac.
3. Escanea el QR con el móvil.
4. Escribe *"Hola, esto es una prueba"* desde el móvil.
5. El texto aparece en Outlook exactamente donde estaba el cursor.
