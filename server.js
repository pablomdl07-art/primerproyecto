'use strict';

/**
 * Teclado Remoto — servidor principal
 *
 * Estrategia de inyección de teclado:
 *   Se usa `osascript` (AppleScript nativo de macOS) en lugar de robotjs o nut.js.
 *   Motivo: robotjs y nut.js requieren compilación de módulos nativos que fallan con
 *   frecuencia en Apple Silicon (M1/M2/M3/M4). osascript viene incluido en macOS,
 *   no necesita instalación extra y funciona perfectamente en todos los chips Apple.
 *
 *   REQUISITO: el proceso que ejecuta Node.js (p.ej. Terminal) debe tener permisos de
 *   Accesibilidad en macOS. Ver README.md → "Permisos de macOS".
 */

const http    = require('http');
const fs      = require('fs');
const path    = require('path');
const os      = require('os');
const { execFile, spawn } = require('child_process');

const WebSocket = require('ws');
const qrcode    = require('qrcode-terminal');

const PORT       = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ─────────────────────────────────────────────────────────────────────────────
// Red
// ─────────────────────────────────────────────────────────────────────────────

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

// ─────────────────────────────────────────────────────────────────────────────
// Inyección de teclado via osascript (AppleScript)
// ─────────────────────────────────────────────────────────────────────────────

// Ejecuta un script AppleScript pasándolo por stdin (evita problemas de escaping en shell)
function runAppleScript(script) {
  return new Promise((resolve, reject) => {
    const proc = execFile('osascript', ['-'], (err, stdout, stderr) => {
      if (err) {
        // Detectar error de permisos de Accesibilidad para dar un mensaje claro
        const msg = stderr || err.message || '';
        if (msg.includes('not allowed') || msg.includes('Accessibility') || msg.includes('1002')) {
          reject(new Error(
            'Sin permisos de Accesibilidad. Ve a: Ajustes del Sistema → Privacidad y Seguridad → Accesibilidad → añade tu terminal.'
          ));
        } else {
          reject(new Error(msg || err.message));
        }
        return;
      }
      resolve(stdout.trim());
    });
    proc.stdin.write(script, 'utf8');
    proc.stdin.end();
  });
}

// Escribe una cadena de caracteres en la aplicación activa
function typeText(text) {
  // En AppleScript solo hay que escapar \ y " dentro del string literal
  const escaped = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return runAppleScript(`tell application "System Events" to keystroke "${escaped}"`);
}

// Pulsa una tecla especial mediante su key code de macOS
function pressKeyCode(keyCode) {
  return runAppleScript(`tell application "System Events" to key code ${keyCode}`);
}

// Pega texto largo a través del portapapeles del sistema (más fiable que tecla a tecla)
// Proceso: escribe en portapapeles con pbcopy → simula Cmd+V con osascript
// NOTA DE SEGURIDAD: este modo reemplaza el contenido del portapapeles.
// Punto de extensión futura: verificar token de sesión antes de ejecutar esta función.
function pasteViaClipboard(text) {
  return new Promise((resolve, reject) => {
    // Paso 1: copiar al portapapeles con pbcopy
    const pbcopy = execFile('pbcopy', [], (err) => {
      if (err) {
        reject(new Error(`pbcopy falló: ${err.message}`));
        return;
      }
      // Paso 2: simular Cmd+V una vez que pbcopy terminó de escribir
      setTimeout(() => {
        runAppleScript('tell application "System Events" to keystroke "v" using command down')
          .then(resolve)
          .catch(reject);
      }, 80); // pequeña pausa para que el portapapeles quede listo
    });

    pbcopy.stdin.write(text, 'utf8');
    pbcopy.stdin.end();
  });
}

// Key codes de macOS para teclas especiales
// Referencia completa: https://eastmanreference.com/complete-list-of-applescript-key-codes
const KEY_CODES = {
  backspace : 51,
  enter     : 36,
  tab       : 48,
  escape    : 53,
  space     : 49,
  up        : 126,
  down      : 125,
  left      : 123,
  right     : 124,
};

// ─────────────────────────────────────────────────────────────────────────────
// Control de ratón via Python3 + CoreGraphics (Apple Silicon compatible)
// Proceso persistente que recibe comandos JSON por stdin para evitar el coste
// de arrancar un nuevo intérprete por cada movimiento del cursor.
// ─────────────────────────────────────────────────────────────────────────────

let mouseDaemon    = null;
let mouseAvailable = false;

function initMouseDaemon() {
  const scriptPath = path.join(__dirname, 'mouse_daemon.py');
  const proc       = spawn('python3', [scriptPath]);

  proc.stdout.once('data', (data) => {
    if (data.toString().includes('ready')) {
      mouseDaemon    = proc;
      mouseAvailable = true;
      console.log('🖱️  Control de ratón listo (Python3 + CoreGraphics)');
    }
  });

  proc.stderr.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg.includes('No module named')) {
      console.warn('⚠️  Control de ratón desactivado: falta PyObjC.');
      console.warn('    Instálalo con: pip3 install pyobjc-framework-Quartz');
      console.warn('    Luego reinicia el servidor.');
      proc.kill();
    } else {
      console.error('[mouse]', msg);
    }
  });

  proc.on('close', (code) => {
    mouseDaemon    = null;
    mouseAvailable = false;
    if (code !== 0 && code !== null) {
      setTimeout(initMouseDaemon, 3000);
    }
  });
}

function sendMouseCmd(cmd) {
  if (!mouseAvailable || !mouseDaemon) {
    throw new Error('Control de ratón no disponible. Consulta la consola del servidor.');
  }
  mouseDaemon.stdin.write(JSON.stringify(cmd) + '\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Servidor HTTP — sirve la web app al móvil
// ─────────────────────────────────────────────────────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css' : 'text/css; charset=utf-8',
  '.js'  : 'application/javascript; charset=utf-8',
  '.ico' : 'image/x-icon',
};

const server = http.createServer((req, res) => {
  // Normalizar URL y prevenir path traversal
  const safe     = path.normalize(req.url).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safe === '/' ? 'index.html' : safe);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const contentType = MIME[path.extname(filePath)] || 'text/plain';

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Servidor WebSocket — comunicación en tiempo real con el móvil
// ─────────────────────────────────────────────────────────────────────────────

const wss = new WebSocket.Server({ server });

// Solo se permite una conexión activa a la vez
// Punto de extensión futura: implementar autenticación por token aquí,
// antes de asignar `activeClient`, para validar que el dispositivo está autorizado.
let activeClient = null;

wss.on('connection', (ws, req) => {
  const clientIP = req.socket.remoteAddress;

  // Rechazar si ya hay un cliente conectado
  if (activeClient && activeClient.readyState === WebSocket.OPEN) {
    console.log(`[RECHAZADO] ${clientIP} — ya hay un dispositivo activo`);
    ws.send(JSON.stringify({
      type    : 'rejected',
      message : 'Ya hay un dispositivo conectado al Mac. Desconéctalo primero.',
    }));
    ws.close(1008, 'Solo se permite una conexión activa');
    return;
  }

  activeClient = ws;
  console.log(`\n✅  Móvil conectado desde ${clientIP}`);
  ws.send(JSON.stringify({ type: 'connected', message: 'Conectado al Mac ✓' }));

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      console.warn('[WS] Mensaje no válido (no es JSON)');
      return;
    }
    await handleMessage(msg, ws);
  });

  ws.on('close', () => {
    console.log(`\n📴  Móvil desconectado (${clientIP})`);
    activeClient = null;
  });

  ws.on('error', (err) => {
    console.error(`[WS] Error con ${clientIP}:`, err.message);
    activeClient = null;
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Procesamiento de mensajes del móvil
// ─────────────────────────────────────────────────────────────────────────────

async function handleMessage(msg, ws) {
  try {
    switch (msg.type) {

      case 'type':
        // Escritura en tiempo real — inyectar caracteres en la app activa
        if (typeof msg.text === 'string' && msg.text.length > 0) {
          await typeText(msg.text);
        }
        break;

      case 'key':
        // Tecla especial (borrar, enter, flechas, etc.)
        if (typeof msg.key === 'string' && KEY_CODES[msg.key] !== undefined) {
          await pressKeyCode(KEY_CODES[msg.key]);
        } else {
          console.warn('[WS] Tecla desconocida:', msg.key);
        }
        break;

      case 'paste':
        // Modo pegado: envía texto largo vía portapapeles + Cmd+V
        if (typeof msg.text === 'string' && msg.text.length > 0) {
          console.log(`📋  Pegando ${msg.text.length} carácter(es) vía portapapeles`);
          await pasteViaClipboard(msg.text);
        }
        break;

      case 'mouse_move':
        if (typeof msg.dx === 'number' && typeof msg.dy === 'number') {
          sendMouseCmd({ action: 'move', dx: msg.dx, dy: msg.dy });
        }
        break;

      case 'mouse_click':
        if (['left', 'right', 'double'].includes(msg.button)) {
          sendMouseCmd({ action: msg.button });
        }
        break;

      default:
        console.warn('[WS] Tipo de mensaje desconocido:', msg.type);
    }
  } catch (err) {
    console.error('[ERROR]', err.message);

    // Notificar el error al móvil para que lo muestre al usuario
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'error', message: err.message }));
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Arranque
// ─────────────────────────────────────────────────────────────────────────────

const localIP = getLocalIP();
const url     = `http://${localIP}:${PORT}`;

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n╔═══════════════════════════════════════╗');
  console.log('║        🎹  TECLADO REMOTO  🎹         ║');
  console.log('╚═══════════════════════════════════════╝\n');
  console.log(`📡  IP local del Mac : ${localIP}`);
  console.log(`🌐  URL de conexión  : ${url}\n`);
  console.log('Escanea este QR desde el navegador de tu móvil:\n');

  qrcode.generate(url, { small: true });

  console.log(`\n👆  O abre manualmente: ${url}`);
  console.log('📱  Asegúrate de que el móvil está en la misma red WiFi\n');
  console.log('⚠️   Si macOS pide permisos de Accesibilidad:');
  console.log('    Ajustes del Sistema → Privacidad y Seguridad → Accesibilidad');
  console.log('    Añade tu aplicación de terminal y vuelve a ejecutar npm start\n');
  console.log('Esperando conexión del móvil...\n');
  initMouseDaemon();
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n❌  El puerto ${PORT} ya está en uso.`);
    console.error(`    Prueba con otro puerto: PORT=3001 npm start\n`);
  } else {
    console.error('Error al iniciar el servidor:', err.message);
  }
  process.exit(1);
});

process.on('SIGINT', () => {
  if (mouseDaemon) mouseDaemon.kill();
  console.log('\n\nServidor detenido. ¡Hasta luego!\n');
  server.close(() => process.exit(0));
});
