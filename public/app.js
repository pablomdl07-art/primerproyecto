'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Estado global
// ─────────────────────────────────────────────────────────────────────────────

let ws             = null;   // WebSocket activo
let reconnectTimer = null;   // Timer de reconexión automática
let currentMode    = 'realtime'; // 'realtime' | 'send'

// Para el modo en tiempo real: rastrea el valor anterior del textarea
// para detectar qué caracteres se añadieron o eliminaron
let lastValue   = '';
let pendingText = '';   // Buffer de caracteres pendientes de enviar
let flushTimer  = null; // Timer del debounce de envío

// ─────────────────────────────────────────────────────────────────────────────
// Referencias al DOM
// ─────────────────────────────────────────────────────────────────────────────

const textarea  = document.getElementById('main-input');
const statusEl  = document.getElementById('status');
const hintEl    = document.getElementById('mode-hint');
const toastEl   = document.getElementById('toast');

const MODE_HINTS = {
  realtime : 'Escribe abajo — cada carácter se envía al Mac al instante',
  send     : 'Escribe el texto completo y pulsa "Enviar texto" para pegarlo',
  trackpad : '',
};

// ─────────────────────────────────────────────────────────────────────────────
// Conexión WebSocket
// ─────────────────────────────────────────────────────────────────────────────

function connect() {
  clearTimeout(reconnectTimer);
  setStatus('connecting');

  ws = new WebSocket(`ws://${window.location.host}`);

  ws.onopen = () => {
    // El servidor confirma la conexión con un mensaje 'connected'
  };

  ws.onmessage = ({ data }) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    switch (msg.type) {
      case 'connected':
        setStatus('connected');
        showToast('✅ ' + msg.message);
        break;

      case 'rejected':
        setStatus('disconnected');
        showToast('⚠️ ' + msg.message, 5000);
        break;

      case 'error':
        showToast('❌ ' + msg.message, 4000);
        console.error('[Teclado Remoto]', msg.message);
        break;
    }
  };

  ws.onclose = () => {
    setStatus('disconnected');
    // Intentar reconectar cada 3 segundos
    reconnectTimer = setTimeout(connect, 3000);
  };

  ws.onerror = () => {
    // onclose se dispara justo después; la reconexión se gestiona allí
  };
}

function setStatus(state) {
  const labels = {
    connected    : 'Conectado ✓',
    disconnected : 'Desconectado',
    connecting   : 'Conectando…',
  };
  statusEl.textContent = labels[state] ?? state;
  statusEl.className   = `status ${state}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Envío de mensajes al servidor
// ─────────────────────────────────────────────────────────────────────────────

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
    return true;
  }
  showToast('Sin conexión con el Mac');
  return false;
}

// Vacía el buffer de caracteres pendientes y los envía al Mac
function flushPending() {
  if (pendingText) {
    send({ type: 'type', text: pendingText });
    pendingText = '';
  }
}

// Acumula caracteres y los envía en lotes cada 80 ms.
// Esto reduce las llamadas a osascript mejorando el rendimiento.
function scheduledFlush() {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushPending, 80);
}

// ─────────────────────────────────────────────────────────────────────────────
// Selector de modo
// ─────────────────────────────────────────────────────────────────────────────

function setMode(mode) {
  currentMode = mode;

  ['realtime', 'send', 'trackpad'].forEach((m) => {
    const btn = document.getElementById(`btn-mode-${m}`);
    btn.classList.toggle('active', mode === m);
    btn.setAttribute('aria-selected', mode === m);
  });

  hintEl.textContent = MODE_HINTS[mode];

  const isTrackpad = mode === 'trackpad';
  document.getElementById('keyboard-content').style.display = isTrackpad ? 'none' : '';
  document.getElementById('trackpad-content').style.display = isTrackpad ? ''     : 'none';

  if (!isTrackpad) {
    textarea.value = '';
    lastValue      = '';
    pendingText    = '';
    clearTimeout(flushTimer);
    textarea.focus();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Manejo de entrada en el textarea (modo tiempo real)
// ─────────────────────────────────────────────────────────────────────────────

textarea.addEventListener('input', () => {
  if (currentMode !== 'realtime') return;

  const newValue = textarea.value;

  if (newValue.length > lastValue.length) {
    // Se añadieron caracteres
    if (newValue.startsWith(lastValue)) {
      // Caso normal: texto añadido al final
      pendingText += newValue.slice(lastValue.length);
      scheduledFlush();
    } else {
      // Autocorrección o reemplazo de selección:
      // vaciamos lo pendiente y enviamos los caracteres nuevos detectados
      flushPending();
      const added = newValue.slice(lastValue.length);
      if (added) send({ type: 'type', text: added });
    }
  } else if (newValue.length < lastValue.length) {
    // Se eliminaron caracteres (backspace desde el teclado del móvil)
    flushPending();
    const removedCount = lastValue.length - newValue.length;
    for (let i = 0; i < removedCount; i++) {
      send({ type: 'key', key: 'backspace' });
    }
  }
  // (Si length no cambia — reemplazo 1:1 — no hacemos nada para simplificar)

  lastValue = newValue;
});

// ─────────────────────────────────────────────────────────────────────────────
// Acciones de los botones
// ─────────────────────────────────────────────────────────────────────────────

// Envía todo el texto del textarea al Mac vía portapapeles (Cmd+V)
function sendText() {
  const text = textarea.value;
  if (!text) {
    showToast('Escribe algo primero');
    return;
  }

  if (send({ type: 'paste', text })) {
    showToast(`📤 Enviados ${text.length} carácter(es)`);
    textarea.value = '';
    lastValue      = '';
  }
}

// Limpia el textarea sin enviar nada al Mac
function clearInput() {
  textarea.value = '';
  lastValue      = '';
  pendingText    = '';
  clearTimeout(flushTimer);
  textarea.focus();
}

// Envía una tecla especial al Mac
// En modo tiempo real también actualiza el textarea para mantenerlo sincronizado
function pressKey(key) {
  flushPending();
  send({ type: 'key', key });

  if (currentMode === 'realtime') {
    if (key === 'backspace') {
      // Eliminar último carácter del textarea (cambio programático, no dispara 'input')
      textarea.value = textarea.value.slice(0, -1);
      lastValue      = textarea.value;
    } else if (key === 'enter') {
      textarea.value += '\n';
      lastValue       = textarea.value;
    }
  }
}

// Envía un espacio al Mac y actualiza el textarea en modo tiempo real
function pressSpace() {
  flushPending();
  send({ type: 'type', text: ' ' });

  if (currentMode === 'realtime') {
    textarea.value += ' ';
    lastValue       = textarea.value;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Toast de notificaciones
// ─────────────────────────────────────────────────────────────────────────────

let toastTimer = null;

function showToast(msg, duration = 2200) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), duration);
}

// ─────────────────────────────────────────────────────────────────────────────
// Control de ratón — trackpad
// ─────────────────────────────────────────────────────────────────────────────

const trackpadEl      = document.getElementById('trackpad');
const sensitivitySldr = document.getElementById('sensitivity');
const sensitivityVal  = document.getElementById('sensitivity-val');

let sensitivity    = 2;
let trackpadLastX  = 0;
let trackpadLastY  = 0;
let touchMoved     = false;
let touchStartTime = 0;
let tapCount       = 0;
let tapTimer       = null;

// Acumula deltas entre frames para enviar en lote (evita saturar el WebSocket)
let pendingDx  = 0;
let pendingDy  = 0;
let mouseRafId = null;

function flushMouseMove() {
  if (pendingDx !== 0 || pendingDy !== 0) {
    send({ type: 'mouse_move', dx: pendingDx, dy: pendingDy });
    pendingDx = 0;
    pendingDy = 0;
  }
  mouseRafId = null;
}

function scheduleMouseFlush() {
  if (!mouseRafId) {
    mouseRafId = requestAnimationFrame(flushMouseMove);
  }
}

sensitivitySldr.addEventListener('input', () => {
  sensitivity              = parseFloat(sensitivitySldr.value);
  sensitivityVal.textContent = sensitivity + '×';
});

trackpadEl.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (e.touches.length === 1) {
    const t       = e.touches[0];
    trackpadLastX  = t.clientX;
    trackpadLastY  = t.clientY;
    touchMoved     = false;
    touchStartTime = Date.now();
    trackpadEl.classList.add('touching');
  }
}, { passive: false });

trackpadEl.addEventListener('touchmove', (e) => {
  e.preventDefault();
  if (e.touches.length !== 1) return;
  const t  = e.touches[0];
  const dx = t.clientX - trackpadLastX;
  const dy = t.clientY - trackpadLastY;
  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
    touchMoved     = true;
    pendingDx     += dx * sensitivity;
    pendingDy     += dy * sensitivity;
    trackpadLastX  = t.clientX;
    trackpadLastY  = t.clientY;
    scheduleMouseFlush();
  }
}, { passive: false });

trackpadEl.addEventListener('touchend', (e) => {
  e.preventDefault();
  trackpadEl.classList.remove('touching');
  if (!touchMoved && (Date.now() - touchStartTime) < 300) {
    tapCount++;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      const n = tapCount;
      tapCount = 0;
      send({ type: 'mouse_click', button: n >= 2 ? 'double' : 'left' });
    }, 280);
  }
  touchMoved = false;
}, { passive: false });

trackpadEl.addEventListener('touchcancel', () => {
  trackpadEl.classList.remove('touching');
  touchMoved = false;
});

function mouseClick(button) {
  send({ type: 'mouse_click', button });
}

// ─────────────────────────────────────────────────────────────────────────────
// Inicialización
// ─────────────────────────────────────────────────────────────────────────────

connect();

// Re-enfocar el textarea al volver a la app (útil en móvil)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) textarea.focus();
});
