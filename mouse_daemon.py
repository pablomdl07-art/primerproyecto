#!/usr/bin/env python3
"""
Daemon de control de ratón — teclado-remoto
Lee comandos JSON de stdin y controla el ratón via CoreGraphics (PyObjC).
Requiere Python 3 con PyObjC, incluido en macOS con Xcode Command Line Tools.
"""
import sys
import json

try:
    import Quartz
except ImportError:
    sys.stderr.write(
        'No module named Quartz — instala Xcode Command Line Tools: xcode-select --install\n'
    )
    sys.stderr.flush()
    sys.exit(1)


def pos():
    return Quartz.CGEventGetLocation(Quartz.CGEventCreate(None))


def post(event):
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, event)


def move(dx, dy):
    p  = pos()
    np = (p.x + dx, p.y + dy)
    post(Quartz.CGEventCreateMouseEvent(
        None, Quartz.kCGEventMouseMoved, np, Quartz.kCGMouseButtonLeft
    ))


def left_click():
    p = pos()
    for et in (Quartz.kCGEventLeftMouseDown, Quartz.kCGEventLeftMouseUp):
        e = Quartz.CGEventCreateMouseEvent(None, et, p, Quartz.kCGMouseButtonLeft)
        Quartz.CGEventSetIntegerValueField(e, Quartz.kCGMouseEventClickState, 1)
        post(e)


def right_click():
    p = pos()
    post(Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventRightMouseDown, p, Quartz.kCGMouseButtonRight))
    post(Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventRightMouseUp,   p, Quartz.kCGMouseButtonRight))


def double_click():
    p = pos()
    for click_state in (1, 2):
        for et in (Quartz.kCGEventLeftMouseDown, Quartz.kCGEventLeftMouseUp):
            e = Quartz.CGEventCreateMouseEvent(None, et, p, Quartz.kCGMouseButtonLeft)
            Quartz.CGEventSetIntegerValueField(e, Quartz.kCGMouseEventClickState, click_state)
            post(e)


sys.stdout.write('ready\n')
sys.stdout.flush()

for raw in sys.stdin:
    raw = raw.strip()
    if not raw:
        continue
    try:
        cmd    = json.loads(raw)
        action = cmd.get('action', '')
        if action == 'move':
            move(float(cmd['dx']), float(cmd['dy']))
        elif action == 'left':
            left_click()
        elif action == 'right':
            right_click()
        elif action == 'double':
            double_click()
    except Exception as exc:
        sys.stderr.write(f'[mouse_daemon] {exc}\n')
        sys.stderr.flush()
