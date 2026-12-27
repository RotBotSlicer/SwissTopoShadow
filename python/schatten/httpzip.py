"""Datei per HTTP mit Range-Anfragen lesen: so holt zipfile aus einem riesigen ZIP nur die benötigten Einträge."""
import io, urllib.request, zipfile
class HttpFile(io.RawIOBase):
    def __init__(self, url, block=1<<20):
        self.url, self.pos, self.block, self.cache = url, 0, block, {}
        req = urllib.request.Request(url, method="HEAD")
        self.size = int(urllib.request.urlopen(req, timeout=60).headers["Content-Length"])
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos
    def _blk(self, i):
        if i not in self.cache:
            if len(self.cache) > 64: self.cache.clear()
            a = i * self.block; b = min(self.size, a + self.block) - 1
            r = urllib.request.Request(self.url, headers={"Range": f"bytes={a}-{b}"})
            self.cache[i] = urllib.request.urlopen(r, timeout=120).read()
        return self.cache[i]
    def read(self, n=-1):
        if n < 0: n = self.size - self.pos
        out = bytearray()
        while n > 0 and self.pos < self.size:
            i, o = divmod(self.pos, self.block); d = self._blk(i)[o:o + n]
            out += d; self.pos += len(d); n -= len(d)
        return bytes(out)
    def readinto(self, b):
        d = self.read(len(b)); b[:len(d)] = d; return len(d)
