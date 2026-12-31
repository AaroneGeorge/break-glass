"""Small read-only helpers: strkey, Wasm sections, Soroban contract spec, SCVal decoding.
Written for the Break Glass market count; no third-party imports."""
import base64
import struct


# ---------- strkey ----------
def _crc16(data):
    crc = 0
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def strkey(version, payload):
    d = bytes([version]) + bytes(payload)
    return base64.b32encode(d + struct.pack("<H", _crc16(d))).decode().rstrip("=")


def c_addr(h):
    return strkey(2 << 3, h)


def g_addr(h):
    return strkey(6 << 3, h)


def strkey_decode(s):
    raw = base64.b32decode(s + "=" * (-len(s) % 8))
    return raw[0], raw[1:-2]


# ---------- wasm ----------
def _leb(b, o):
    r = 0
    s = 0
    while True:
        x = b[o]
        o += 1
        r |= (x & 0x7F) << s
        s += 7
        if not x & 0x80:
            return r, o


def wasm_sections(code):
    """Returns (export function names, {custom section name: payload})."""
    if code[:4] != b"\x00asm":
        raise ValueError("not wasm")
    o = 8
    exports = []
    custom = {}
    n = len(code)
    while o < n:
        sid = code[o]
        o += 1
        size, o = _leb(code, o)
        end = o + size
        if sid == 0:
            ln, p = _leb(code, o)
            name = code[p:p + ln].decode("utf-8", "replace")
            custom[name] = custom.get(name, b"") + code[p + ln:end]
        elif sid == 7:
            cnt, p = _leb(code, o)
            for _ in range(cnt):
                ln, p = _leb(code, p)
                name = code[p:p + ln].decode("utf-8", "replace")
                p += ln
                kind = code[p]
                p += 1
                _, p = _leb(code, p)
                if kind == 0:
                    exports.append(name)
        o = end
    return exports, custom


# ---------- XDR reader ----------
class R:
    def __init__(self, b, o=0):
        self.b = b
        self.o = o

    def u32(self):
        v = struct.unpack_from(">I", self.b, self.o)[0]
        self.o += 4
        return v

    def i32(self):
        v = struct.unpack_from(">i", self.b, self.o)[0]
        self.o += 4
        return v

    def u64(self):
        v = struct.unpack_from(">Q", self.b, self.o)[0]
        self.o += 8
        return v

    def i64(self):
        v = struct.unpack_from(">q", self.b, self.o)[0]
        self.o += 8
        return v

    def fixed(self, n):
        v = self.b[self.o:self.o + n]
        if len(v) != n:
            raise ValueError("short read")
        self.o += n
        return v

    def opaque(self):
        n = self.u32()
        v = self.fixed(n)
        self.o += (-n) % 4
        return v

    def string(self):
        return self.opaque().decode("utf-8", "replace")

    def eof(self):
        return self.o >= len(self.b)


# ---------- contract spec ----------
_T = {0: "val", 1: "bool", 2: "void", 3: "error", 4: "u32", 5: "i32", 6: "u64", 7: "i64", 8: "timepoint",
      9: "duration", 10: "u128", 11: "i128", 12: "u256", 13: "i256", 14: "bytes", 16: "string", 17: "symbol",
      19: "address", 20: "muxed_address"}


def _typedef(r):
    t = r.u32()
    if t in _T:
        return _T[t]
    if t == 1000:
        return "option<%s>" % _typedef(r)
    if t == 1001:
        return "result<%s,%s>" % (_typedef(r), _typedef(r))
    if t == 1002:
        return "vec<%s>" % _typedef(r)
    if t == 1004:
        return "map<%s,%s>" % (_typedef(r), _typedef(r))
    if t == 1005:
        return "tuple<%s>" % ",".join(_typedef(r) for _ in range(r.u32()))
    if t == 1006:
        return "bytes%d" % r.u32()
    if t == 2000:
        return r.string()
    raise ValueError("unknown spec type %d" % t)


def spec_functions(payload):
    """Parses a contractspecv0 section. Returns {fn name: ([(arg name, type)], [output types])}."""
    r = R(payload)
    fns = {}
    while not r.eof():
        kind = r.u32()
        if kind == 0:
            r.string()
            name = r.string()
            ins = []
            for _ in range(r.u32()):
                r.string()
                an = r.string()
                ins.append((an, _typedef(r)))
            outs = [_typedef(r) for _ in range(r.u32())]
            fns[name] = (ins, outs)
        elif kind == 1:
            r.string(); r.string(); r.string()
            for _ in range(r.u32()):
                r.string(); r.string(); _typedef(r)
        elif kind == 2:
            r.string(); r.string(); r.string()
            for _ in range(r.u32()):
                ck = r.u32()
                r.string(); r.string()
                if ck == 1:
                    for _ in range(r.u32()):
                        _typedef(r)
                elif ck != 0:
                    raise ValueError("bad union case")
        elif kind in (3, 4):
            r.string(); r.string(); r.string()
            for _ in range(r.u32()):
                r.string(); r.string(); r.u32()
        elif kind == 5:
            r.string(); r.string(); r.string()
            for _ in range(r.u32()):
                r.string()
            for _ in range(r.u32()):
                r.string(); r.string(); _typedef(r); r.u32()
            r.u32()
        else:
            raise ValueError("unknown spec entry kind %d" % kind)
    return fns


def meta_entries(payload):
    r = R(payload)
    out = {}
    try:
        while not r.eof():
            if r.u32() != 0:
                break
            k = r.string()
            out[k] = r.string()
    except Exception:
        pass
    return out


# ---------- SCVal ----------
def sc_address(r):
    t = r.u32()
    if t == 0:
        r.u32()
        return g_addr(r.fixed(32))
    if t == 1:
        return c_addr(r.fixed(32))
    if t == 2:
        mid = r.u64()
        return "M:%s:%d" % (g_addr(r.fixed(32)), mid)
    if t == 3:
        r.u32()
        return "B:" + r.fixed(32).hex()
    if t == 4:
        return "L:" + r.fixed(32).hex()
    raise ValueError("bad address type %d" % t)


def scval(r):
    t = r.u32()
    if t == 0:
        return bool(r.u32())
    if t == 1:
        return None
    if t == 2:
        return {"error": [r.u32(), r.u32()]}
    if t == 3:
        return r.u32()
    if t == 4:
        return r.i32()
    if t in (5, 7, 8):
        return r.u64()
    if t == 6:
        return r.i64()
    if t == 9:
        return (r.u64() << 64) | r.u64()
    if t == 10:
        return (r.i64() << 64) | r.u64()
    if t == 11:
        return (r.u64() << 192) | (r.u64() << 128) | (r.u64() << 64) | r.u64()
    if t == 12:
        return (r.i64() << 192) | (r.u64() << 128) | (r.u64() << 64) | r.u64()
    if t == 13:
        return "0x" + r.opaque().hex()
    if t == 14:
        return r.string()
    if t == 15:
        return ":" + r.string()
    if t == 16:
        if r.u32() == 0:
            return []
        return [scval(r) for _ in range(r.u32())]
    if t == 17:
        if r.u32() == 0:
            return {}
        return [[scval(r), scval(r)] for _ in range(r.u32())]
    if t == 18:
        return sc_address(r)
    if t == 19:
        et = r.u32()
        ex = r.fixed(32).hex() if et == 0 else "SAC"
        storage = []
        if r.u32() == 1:
            storage = [[scval(r), scval(r)] for _ in range(r.u32())]
        return {"executable": ex, "storage": storage}
    if t == 20:
        return "<instance-key>"
    if t == 21:
        return {"nonce": r.i64()}
    raise ValueError("bad scval type %d" % t)


def decode_instance_record(raw):
    """raw = one bucket record payload (BucketEntry) holding a contract-instance ContractDataEntry."""
    r = R(raw, 12)  # skip bucket entry type, lastModified, ledger entry type
    r.u32()  # ext
    addr = sc_address(r)
    scval(r)  # key
    r.u32()  # durability
    return addr, scval(r)
