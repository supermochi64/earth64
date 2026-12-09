#!/usr/bin/env python3
"""A tiny xdotool for pj64_run.sh (ctypes + XTest, nothing to install). DISPLAY from the environment.
  xin.py click X Y              left click at X, Y
  xin.py key NAME [MS]          press a keysym (x, c, z, Return, Up, Left, F5 ...) for MS milliseconds (default 80)
  xin.py hold "NAME NAME" MS    hold several keys together (e.g. "Up x": run and jump)"""
import ctypes
import sys
import time

x11 = ctypes.CDLL("libX11.so.6")
xt = ctypes.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
xt.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xt.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xt.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
d = x11.XOpenDisplay(None)
if not d:
    sys.exit("xin.py: no display")


def code(name):
    ks = x11.XStringToKeysym(name.encode())
    if not ks:
        sys.exit("xin.py: unknown keysym " + name)
    return x11.XKeysymToKeycode(d, ks)


def key(name, down):
    xt.XTestFakeKeyEvent(d, code(name), 1 if down else 0, 0)
    x11.XFlush(d)


a = sys.argv[1:]
if a[0] == "click":
    xt.XTestFakeMotionEvent(d, -1, int(a[1]), int(a[2]), 0)
    x11.XFlush(d)
    time.sleep(0.05)
    for down in (1, 0):
        xt.XTestFakeButtonEvent(d, 1, down, 0)
        x11.XFlush(d)
        time.sleep(0.05)
elif a[0] == "key":
    key(a[1], True)
    time.sleep(int(a[2]) / 1000 if len(a) > 2 else 0.08)
    key(a[1], False)
elif a[0] == "hold":
    names = a[1].split()
    for n in names:
        key(n, True)
    time.sleep(int(a[2]) / 1000)
    for n in reversed(names):
        key(n, False)
else:
    sys.exit(__doc__)
x11.XCloseDisplay(d)
