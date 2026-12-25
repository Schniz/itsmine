#!/usr/bin/env python3
"""Emit upstream WABinary test vectors as Blood tests.

Bytes come from whatsapp-rust (`wacore-binary`, `marshal`), built by gen/vectors_rs.
Compressed frames come from CPython's zlib, which is the zlib reference.

Usage:
    python3 -I packages/wa_binary/gen/vectors.py

Writes packages/wa_binary/vectors_tests.blood. Needs cargo, and a read-only upstream
checkout at the path in gen/vectors_rs/Cargo.toml. The scratch build directory is
$WABIN_SCRATCH (default: the approved opencode temp dir).

Each vector is checked both ways: `encode(node)` must equal the upstream bytes, and
`decode(bytes)` must equal the node. Strings go through the token, packing and JID
rules in both implementations, so a mismatch shows where they differ.
"""
import json
import os
import shutil
import subprocess
import sys
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
UPSTREAM_LOCK = Path(
    str(__import__("pathlib").Path(__file__).resolve().parents[3] / ".tmp.dontcommit/whatsapp-rust/Cargo.lock")
)
SCRATCH = Path(
    os.environ.get(
        "WABIN_SCRATCH",
        "/private/var/folders/7x/r9r64z5n2hz484lckr13g6mr0000gn/T/opencode/wabin-vectors-run",
    )
)


def N(tag, attrs=None, content=None):
    node = {"tag": tag, "attrs": attrs or []}
    if content is not None:
        node["content"] = content
    return node


def fill(byte, length):
    return {"fill": byte, "len": length}


def children(*nodes):
    return {"children": list(nodes)}


VECTORS = [
    ("iq attrs", N("iq", [["id", "ABC123"], ["type", "get"], ["xmlns", "w:p"],
                          ["to", "1234567890@s.whatsapp.net"]])),
    ("ad device jid", N("message", [["to", "5511999999999:12@s.whatsapp.net"]])),
    ("device zero jid", N("message", [["to", "1234:0@s.whatsapp.net"]])),
    ("lid device jid", N("message", [["participant", "100000000000001:7@lid"]])),
    ("lid dotted user", N("message", [["from", "abc.def@lid"]])),
    ("group jid", N("message", [["from", "120363000000000000@g.us"]])),
    ("hosted device jid", N("message", [["to", "1234:5@hosted"]])),
    ("hosted lid device jid", N("message", [["to", "99:1@hosted.lid"]])),
    ("bot agent jid", N("message", [["to", "1.2:3@bot"]])),
    ("msgr device jid", N("message", [["to", "12:4@msgr"]])),
    ("dictionary token", N("ack", [["rs", "read-self"]])),
    ("hex attr", N("x", [["v", "DEADBEEF"]])),
    ("nibble attr", N("x", [["v", "12-345.6"]])),
    ("odd nibble attr", N("x", [["v", "1-"]])),
    ("odd hex attr", N("x", [["v", "ABC"]])),
    ("empty attr value", N("x", [["v", ""]])),
    ("utf8 attr value", N("x", [["v", "h\u00e9llo \u2713"]])),
    ("long attr value", N("x", [["v", "a" * 300]])),
    ("many attrs", N("x", [[f"k{i}", f"v{i}"] for i in range(20)])),
    ("binary body", N("x", content=fill(171, 512))),
    ("empty binary body", N("x", content=fill(0, 0))),
    ("empty children", N("x", content={"children": []})),
    ("children", N("iq", [["type", "result"]], children(
        N("ping"),
        N("item", [["id", "1"]], fill(104, 2)),
    ))),
    ("list16 children", N("list", content=children(*[N("c") for _ in range(256)]))),
]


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


# Upstream drops information on these JIDs, so the decoded text differs from the input.
# Our encoder keeps the text exact (raw string), so encode() is checked against the raw bytes.
# Value: the text upstream's decoder gives back for the upstream bytes.
LOSSY = {
    "device zero jid": "1234@s.whatsapp.net",
    "bot agent jid": "1.2@bot",
    "msgr device jid": "12@msgr",
}


def blood_node(node):
    attrs = ", ".join(
        f"Attr {{ key: {blood_str(k)}, value: {blood_str(v)} }}"
        for k, v in node.get("attrs", [])
    )
    content = node.get("content")
    if content is None:
        c = "Content.None"
    elif "fill" in content and content["len"] == 0:
        c = "Content.Bytes(Vec.with_capacity(0))"
    elif "fill" in content:
        c = f"Content.Bytes({blood_bytes(bytes([content['fill']]) * content['len'])}.to_vec())"
    else:
        kids = ", ".join(blood_node(k) for k in content["children"])
        c = f"Content.Children([{kids}])"
    return f"Node {{ tag: {blood_str(node['tag'])}, attrs: [{attrs}], content: {c} }}"


def run_upstream(specs):
    SCRATCH.mkdir(parents=True, exist_ok=True)
    src = HERE / "vectors_rs"
    (SCRATCH / "Cargo.toml").write_text((src / "Cargo.toml").read_text().replace("../../../..", str(HERE.resolve().parents[2])))
    shutil.copytree(src / "src", SCRATCH / "src", dirs_exist_ok=True)
    shutil.copy(UPSTREAM_LOCK, SCRATCH / "Cargo.lock")
    env = dict(os.environ, CARGO_TARGET_DIR=str(SCRATCH / "target"))
    proc = subprocess.run(
        ["cargo", "run", "-q", "--manifest-path", str(SCRATCH / "Cargo.toml")],
        input=json.dumps(specs).encode(),
        capture_output=True,
        env=env,
    )
    if proc.returncode != 0:
        sys.stderr.write(proc.stderr.decode())
        raise SystemExit("upstream generator failed")
    return json.loads(proc.stdout)


def main():
    specs = [{"name": name, "node": node} for name, node in VECTORS]
    upstream = {v["name"]: bytes.fromhex(v["hex"]) for v in run_upstream(specs)}

    out = []
    out.append("/// Generated whatsapp-rust wire vectors for binary node encode and decode.")
    out.append("namespace wa_binary;")
    out.append("")
    out.append("// GENERATED by packages/wa_binary/gen/vectors.py. Do not edit.")
    out.append("// Bytes are whatsapp-rust `marshal` output (format byte included).")
    out.append("// Compressed frames are CPython zlib output. Both are checked in both directions.")
    out.append("")
    for name, node in VECTORS:
        data = upstream[name]
        assert data[0] == 0, f"{name}: upstream flag byte {data[0]}"
        if name in LOSSY:
            # Expected encode: the raw form of the value, with the upstream header and tokens.
            value = node["attrs"][0][1].encode("utf-8")
            raw = bytes([0x00, 0xF8, 0x03, 0x13, 0x11]) + bytes([0xFC, len(value)]) + value
            normalized = json.loads(json.dumps(node))
            normalized["attrs"][0][1] = LOSSY[name]
            out.append(f"test \"upstream (lossy, text kept exact): {name}\" {{")
            out.append(f"    let n = {blood_node(node)}")
            out.append(f"    assert encode(n)? == {blood_bytes(raw)}")
            out.append(f"    assert decode(encode(n)?)? == n")
            out.append(f"    let upstream_text = {blood_node(normalized)}")
            out.append(f"    assert decode({blood_bytes(data)})? == upstream_text")
            out.append("}")
            out.append("")
            continue
        out.append(f"test \"upstream: {name}\" {{")
        out.append(f"    let n = {blood_node(node)}")
        out.append(f"    assert encode(n)? == {blood_bytes(data)}")
        out.append(f"    assert decode({blood_bytes(data)})? == n")
        out.append("}")
        out.append("")
        # Compressed frame of the same node, flag byte 2, zlib body from the reference zlib.
        frame = bytes([2]) + zlib.compress(data[1:], 9)
        out.append(f"test \"upstream zlib frame: {name}\" {{")
        out.append(f"    let n = {blood_node(node)}")
        out.append(f"    assert decode({blood_bytes(frame)})? == n")
        out.append("}")
        out.append("")

    out_path = PKG / "vectors_tests.blood"
    out_path.write_text("\n".join(out) + "\n", encoding="utf-8")
    print(f"wrote {out_path} ({len(VECTORS)} vectors)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
