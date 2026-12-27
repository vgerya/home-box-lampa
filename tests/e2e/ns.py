#!/usr/bin/env python3
"""Runs a command inside its own Linux network: a home LAN 192.168.77.0/24 where only our mock services exist.

Test-only replacement for the internet. Public host names (api.themoviedb.org, www.googleapis.com ...) are mapped
to the mocks by a private /etc/hosts, so the production bundle and the Go app run without any change.
Needs root (network and mount namespaces). Nothing outside the namespace is touched.
"""
import ctypes, os, socket, struct, subprocess, sys

HOSTS = ['api.themoviedb.org', 'image.tmdb.org', 'v3-cinemeta.strem.io', 'images.metahub.space', 'oauth2.googleapis.com', 'www.googleapis.com',
         'archive.org', 'www.omdbapi.com', 'www.youtube-nocookie.com', 'www.youtube.com', 'iptv.example.test']
libc = ctypes.CDLL(None, use_errno=True)

def nl(kind, flags, body):
    s = socket.socket(socket.AF_NETLINK, socket.SOCK_RAW, 0); s.bind((0, 0))
    s.send(struct.pack('=IHHII', 16 + len(body), kind, flags | 5, 1, 0) + body)
    err = struct.unpack('=i', s.recv(8192)[16:20])[0]; s.close()
    if err: raise OSError(-err, os.strerror(-err))
def attr(t, d): n = 4 + len(d); return struct.pack('=HH', n, t) + d + b'\0' * ((4 - n % 4) % 4)
def index(n): return socket.if_nametoindex(n)
def up(n): nl(16, 0, struct.pack('=BxHiII', 0, 0, index(n), 1, 1))
def addr(n, ip, bits):
    raw = socket.inet_aton(ip); nl(20, 0x600, struct.pack('=BBBBi', 2, bits, 0, 0, index(n)) + attr(2, raw) + attr(1, raw))

# address and port of a service on another "machine" -> port where the mock listens on this one
SERVICES = {('192.168.77.10', 8090): 18001, ('192.168.77.10', 8080): 18002, ('192.168.77.20', 9117): 18003, ('192.168.77.20', 9696): 18004,
            ('192.168.77.30', 8080): 18005, ('192.168.77.30', 8090): 18006, ('192.168.77.40', 8080): 18007, ('192.168.77.40', 8090): 18007,
            ('192.168.77.40', 8091): 18005}  # qBittorrent on its second usual port

def neighbours():
    """The other machines live in a second network, so that nothing of this computer answers on their addresses."""
    p = subprocess.Popen([sys.executable, os.path.abspath(__file__), '--neighbours'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    p.stdout.readline(); return p
def neighbours_main():
    import asyncio
    if libc.unshare(0x40000000): sys.exit('unshare')
    print('ready', flush=True); sys.stdin.readline()
    up('lo'); up('lanpeer')
    for ip in sorted(set(a for a, _ in SERVICES)): addr('lanpeer', ip, 24)
    async def pipe(r, w):
        try:
            while True:
                b = await r.read(65536)
                if not b: break
                w.write(b); await w.drain()
        except OSError: pass
        finally: w.close()
    def serve(port):
        async def on(r, w):
            try: r2, w2 = await asyncio.open_connection('192.168.77.2', port)
            except OSError: w.close(); return
            await asyncio.gather(pipe(r, w2), pipe(r2, w))
        return on
    async def run():
        for (ip, port), to in SERVICES.items(): await asyncio.start_server(serve(to), ip, port)
        print('up', flush=True); await asyncio.Event().wait()
    asyncio.run(run())

def main():
    if os.geteuid(): sys.exit('test:e2e needs root: it creates a private network namespace')
    if libc.unshare(0x40000000 | 0x00020000): sys.exit('unshare: ' + os.strerror(ctypes.get_errno()))
    libc.mount(b'none', b'/', None, 0x4000 | 0x40000, None)  # changes of mounts stay in here
    up('lo')
    peer = struct.pack('=BxHiII', 0, 0, 0, 0, 0) + attr(3, b'lanpeer\0')
    nl(16, 0x600, struct.pack('=BxHiII', 0, 0, 0, 0, 0) + attr(3, b'eth0\0') + attr(18, attr(1, b'veth') + attr(2, attr(1, peer))))
    others = neighbours()
    nl(16, 0, struct.pack('=BxHiII', 0, 0, index('lanpeer'), 0, 0) + attr(19, struct.pack('=I', others.pid)))
    others.stdin.write(b'go\n'); others.stdin.flush(); others.stdout.readline()
    up('eth0'); addr('eth0', '192.168.77.2', 24)          # this computer
    addr('lo', '10.99.0.1', 32)                # the "internet"
    f = '/tmp/hb-e2e-hosts-%d' % os.getpid()
    with open(f, 'w') as h: h.write('127.0.0.1 localhost\n' + ''.join('10.99.0.1 %s\n' % x for x in HOSTS))
    if libc.mount(f.encode(), b'/etc/hosts', None, 0x1000, None): sys.exit('mount hosts: ' + os.strerror(ctypes.get_errno()))
    env = {k: v for k, v in os.environ.items() if k.lower() not in ('http_proxy', 'https_proxy', 'all_proxy', 'no_proxy')}
    env['HB_E2E_NS'] = '1'
    r = subprocess.call(sys.argv[1:], env=env)
    others.kill()
    libc.umount2(b'/etc/hosts', 2); os.unlink(f)
    sys.exit(r)
neighbours_main() if sys.argv[1:] == ['--neighbours'] else main()
