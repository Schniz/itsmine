#!/usr/bin/env python3
"""Emit the Baileys oracle binary-node fixtures as Blood tests.

Input: `fixtures/wabinary/cases.json` (72 cases, produced by the oracle in the fixtures repo).
Output: packages/wa_binary/fixtures_tests.blood.

Usage:
    python3 -I packages/wa_binary/gen/fixtures.py [fixtures/wabinary dir]

Each case becomes a decode test (`decode(frame)` equals the canonical `decoded`), and, where the
canonical input is exactly the decoded value, an encode test (`encode(node)` equals the frame).
Compressed cases also decode their uncompressed `plain_frame`. Error cases must fail to decode.

Known differences from the oracle are listed in KNOWN. Each one is a deliberate choice in the port,
and its test asserts what the port does, with the oracle's answer in a comment.

Long runs of one byte (>= 1024) are emitted as helper calls, and the 1 MiB pattern body as a loop,
so the test file stays small. The 1 MiB file case is checked against its SHA-256 here.
"""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
DEFAULT_FIXTURES = Path(__file__).resolve().parents[3] / "fixtures" / "wabinary"
RUN_MIN = 1024


def blood_str(text):
    out = []
    for ch in text:
        if ch == "\\":
            out.append("\\\\")
        elif ch == '"':
            out.append('\\"')
        elif ch == "$":
            out.append("$$")
        else:
            out.append(ch)
    return '"' + "".join(out) + '"'


def blood_bytes(data):
    return 'b"' + "".join(f"\\x{b:02x}" for b in data) + '"'


def pattern(n):
    return bytes((i * 17 + (i >> 8)) & 0xFF for i in range(n))


def longest_run(data):
    best = None
    i = 0
    while i < len(data):
        j = i
        while j < len(data) and data[j] == data[i]:
            j += 1
        if j - i >= RUN_MIN and (best is None or j - i > best[1]):
            best = (i, j - i)
        i = j
    return best


def blood_vec(data):
    """A Blood expression of type Vec<u8> for `data`."""
    if len(data) == 0:
        return "Vec.with_capacity(0)"
    run = longest_run(data)
    if run is None:
        return f"{blood_bytes(data)}.to_vec()"
    start, n = run
    return (
        f"fixture_cat({blood_vec(data[:start])}, fixture_fill({data[start]}, {n}), "
        f"{blood_vec(data[start + n:])})"
    )


def blood_value(text):
    """A Blood `str` for an attribute value, using fixture_text for long single-character runs."""
    if len(text) >= RUN_MIN and len(set(text)) == 1 and ord(text[0]) < 128:
        return f"fixture_text({ord(text[0])}, {len(text)})"
    return blood_str(text)


# Canonical -> the model the port holds: string content is stored as its UTF-8 bytes.
def wire_model(node):
    out = {"tag": node["tag"], "attrs": dict(node.get("attrs", {}))}
    if "content" in node:
        c = node["content"]
        if isinstance(c, list):
            c = [wire_model(k) for k in c]
        elif isinstance(c, dict) and "string" in c:
            c = {"bytes": c["string"].encode("utf-8").hex()}
        out["content"] = c
    return out


def has_string_content(node):
    c = node.get("content")
    if isinstance(c, dict) and "string" in c:
        return True
    if isinstance(c, list):
        return any(has_string_content(k) for k in c)
    return False


def blood_content(c):
    if c is None:
        return "Content.None"
    if isinstance(c, list):
        return "Content.Children([" + ", ".join(blood_node(k) for k in c) + "])"
    data = bytes.fromhex(c["bytes"])
    if len(data) >= RUN_MIN and data == pattern(len(data)):
        return f"Content.Bytes(fixture_pattern({len(data)}))"
    return f"Content.Bytes({blood_vec(data)})"


def blood_node(node):
    attrs = ", ".join(
        f"Attr {{ key: {blood_str(k)}, value: {blood_value(v)} }}"
        for k, v in node.get("attrs", {}).items()
    )
    content = blood_content(node["content"]) if "content" in node else "Content.None"
    return f"Node {{ tag: {blood_str(node['tag'])}, attrs: [{attrs}], content: {content} }}"


# Cases where the port differs from the oracle by design. Each one is tested as the port behaves, with the
# oracle's answer in the test comment, so a change on either side fails. Value: (mode, expected, reason).
# mode "decode": decode(frame) == expected. mode "reject": decode(frame) fails. Encode is not checked for these.
KNOWN = {
    "legacy_c_us_spelling": (
        "decode",
        {"tag": "message", "attrs": {"to": "15550001111@s.whatsapp.net"}},
        "oracle keeps `c.us`; the port reads `c.us` as `s.whatsapp.net` (Server.parse, as whatsapp-rust does)",
    ),
    "unknown_server_kept_verbatim": (
        "reject",
        None,
        "oracle keeps an unknown JID server verbatim; the port has a closed Server enum and rejects it",
    ),
    "interop_jid_with_server": (
        "decode",
        {"tag": "message", "attrs": {"to": "u1:5@interop"}},
        "oracle keeps the integrator (`7-u1:5@interop`); the port drops it, as the text form has no slot for it",
    ),
    "interop_jid_without_server": (
        "reject",
        None,
        "oracle reads a missing interop server as `interop`; the port requires it, as whatsapp-rust does",
    ),
}


def check_big_file(fixtures, case):
    frame = bytes.fromhex((fixtures / case["frame_file"]).read_text().strip())
    assert len(frame) == case["frame_length"], "frame_file length"
    assert hashlib.sha256(frame).hexdigest() == case["frame_sha256"], "frame_file sha256"
    n = case["node"]["content"]["length"]
    header = frame[: len(frame) - n]
    assert frame[len(header):] == pattern(n), "frame_file body is not the documented pattern"
    return header


HELPERS = """/// The oracle's byte pattern: byte i = (i*17 + (i>>8)) & 0xff.
priv fn fixture_pattern(n: u64) -> Vec<u8> {
    let out: Vec<u8> = Vec.with_capacity(n)
    for i in 0..n {
        out.push(((i * 17 + i / 256) % 256).to_u8())
    }
    out
}

/// `n` copies of `byte`.
priv fn fixture_fill(byte: u8, n: u64) -> Vec<u8> {
    let out: Vec<u8> = Vec.with_capacity(n)
    for _i in 0..n {
        out.push(byte)
    }
    out
}

/// `n` copies of the ASCII `byte`, as text.
priv fn fixture_text(byte: u8, n: u64) -> str {
    let out: std.bytes.Bytes = std.bytes.Bytes.with_capacity(n)
    for _i in 0..n {
        out.push_byte(byte)
    }
    out.into_str_lossy()
}

/// `a`, then `b`, then `c`.
priv fn fixture_cat(a: Vec<u8>, b: Vec<u8>, c: Vec<u8>) -> Vec<u8> {
    let out: Vec<u8> = Vec.with_capacity(a.len() + b.len() + c.len())
    for i in 0..a.len() { out.push(a[i]) }
    for i in 0..b.len() { out.push(b[i]) }
    for i in 0..c.len() { out.push(c[i]) }
    out
}
"""


def main(argv):
    fixtures = Path(argv[1]) if len(argv) > 1 else DEFAULT_FIXTURES
    doc = json.loads((fixtures / "cases.json").read_text())
    cases = doc["cases"]

    out = []
    out.append("/// Generated Baileys 7.3.0 oracle cases for binary node encode and decode.")
    out.append("namespace wa_binary;")
    out.append("")
    out.append("// GENERATED by packages/wa_binary/gen/fixtures.py from fixtures/wabinary/cases.json. Do not edit.")
    out.append("// Expectations are the Baileys 7.3.0 oracle (TS) output, except where a KNOWN entry says otherwise.")
    out.append("")
    out.append(HELPERS)
    counts = {"decode": 0, "encode": 0, "plain": 0, "error": 0, "file": 0, "known": 0}

    for c in cases:
        name = c["name"]
        if "frame_file" in c:
            header = check_big_file(fixtures, c)
            n = c["node"]["content"]["length"]
            out.append(f"test \"fixture: {name}\" {{")
            out.append(f"    let payload: Vec<u8> = fixture_pattern({n})")
            out.append(f"    let frame: Vec<u8> = fixture_cat({blood_vec(header)}, fixture_pattern({n}), Vec.with_capacity(0))")
            out.append("    let node: Node = Node { tag: \"big\", attrs: [], content: Content.Bytes(payload) }")
            out.append("    assert encode(node)? == frame")
            out.append("    assert decode(frame.view_of())? == node")
            out.append("}")
            out.append("")
            counts["file"] += 1
            continue

        frame = bytes.fromhex(c["frame"]) if "frame" in c else b""

        if name in KNOWN:
            mode, expected, reason = KNOWN[name]
            out.append(f"// Known divergence from the oracle: {reason}.")
            out.append(f"test \"fixture (known divergence): {name}\" {{")
            out.append(f"    let frame: Vec<u8> = {blood_vec(frame)}")
            if mode == "reject":
                out.append("    assert decode_fails(frame.view_of())")
            else:
                out.append(f"    let n: Node = {blood_node(expected)}")
                out.append("    assert decode(frame.view_of())? == n")
            out.append("}")
            out.append("")
            counts["known"] += 1
            continue

        if c.get("expect") == "error":
            out.append(f"test \"fixture: {name}\" {{")
            out.append(f"    let frame: Vec<u8> = {blood_vec(frame)}")
            out.append("    assert decode_fails(frame.view_of())")
            out.append("}")
            out.append("")
            counts["error"] += 1
            continue

        expected = wire_model(c["decoded"])
        # The encode check needs the input to be exactly the decoded value, so one node serves both checks.
        encodes = "node" in c and c["decoded"] == c["node"] and not has_string_content(c["node"])
        if has_string_content(c["decoded"]):
            out.append("// Divergence by design: the oracle's string content decodes to Bytes (its UTF-8) here.")
        out.append(f"test \"fixture: {name}\" {{")
        out.append(f"    let frame: Vec<u8> = {blood_vec(frame)}")
        out.append(f"    let n: Node = {blood_node(expected)}")
        out.append("    assert decode(frame.view_of())? == n")
        if encodes:
            # Compressed cases: the encoder writes the uncompressed frame, so compare with plain_frame.
            encoded = bytes.fromhex(c["plain_frame"]) if "plain_frame" in c else frame
            out.append(f"    let encoded: Vec<u8> = {blood_vec(encoded)}")
            out.append("    assert encode(n)? == encoded")
            counts["encode"] += 1
        out.append("}")
        out.append("")
        counts["decode"] += 1

        if "plain_frame" in c:
            plain = bytes.fromhex(c["plain_frame"])
            out.append(f"test \"fixture (plain frame): {name}\" {{")
            out.append(f"    let plain: Vec<u8> = {blood_vec(plain)}")
            out.append(f"    let n: Node = {blood_node(expected)}")
            out.append("    assert decode(plain.view_of())? == n")
            out.append("}")
            out.append("")
            counts["plain"] += 1

    out_path = PKG / "fixtures_tests.blood"
    out_path.write_text("\n".join(out) + "\n", encoding="utf-8")
    size = out_path.stat().st_size
    print(f"wrote {out_path}: {counts}, {size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
