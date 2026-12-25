# qr

QR Code encoder and terminal renderer. It encodes byte-mode payloads at versions 1 to 20 and levels L and M, and draws the symbol with Unicode half blocks. It does not open a camera, decode codes, write files or use other QR modes.

## Where it fits

`package.blood` lists no dependencies.

- `whatsapp` depends on `qr` and draws the pairing code with `encode` and `render_half_blocks_with` in `link.blood`.
- `telegram` depends on `qr` and draws its login code the same way in `login.blood`.
- `app` does not list `qr` directly.

## Main API

```blood
let bytes: Vec<u8> = std.bytes.of_str("HELLO WORLD")
let m = qr.encode(bytes.view_of(), qr.Level.M)?
let art = qr.render_half_blocks_with(m, qr.RenderOptions { colors: qr.Colors.Explicit })
```

The calls match `render_tests.blood` and the connector callers in `whatsapp/link.blood` and `telegram/login.blood`.

## Rules and limits

- `encode` uses byte mode, the smallest version from 1 to 20 that fits, and the lowest-penalty mask. `TooLong` reports the payload length and the maximum capacity for the level. Maximum byte payload: 858 bytes at level L and 666 bytes at level M.
- `Matrix` has no quiet zone. `Matrix.dark(row, col)` returns `false` outside the symbol.
- `encode_symbol` is private and takes a fixed version and mask; tests use it for reference matrices.
- The renderer adds a 4-module quiet zone on every side. Each text row holds two module rows with `▀`, `▄`, `█` or space.
- `Colors.Terminal` uses the terminal's default colours. It scans on light backgrounds only. `Colors.Explicit` sets black and white with 256-colour palette entries 16 and 231 and resets colours at the end of each line.
- The encoder has no alphanumeric, numeric, kanji or structured-append modes. It has no levels Q or H and no versions above 20.
- Do not edit `vectors_tests.blood` by hand; it is generated. The block and alignment tables come from ISO/IEC 18004.

## Tests

Run `blood test packages/qr`.

`qr_tests.blood` checks internal tables, capacities, formats and reference matrices. `render_tests.blood` checks the terminal output. `vectors_tests.blood` contains reference vectors generated from the npm `qrcode` package by `fixtures/gen-vectors.mjs`. Run the generator only to change vectors; it needs Node and a directory with `node_modules/qrcode`. No test needs network, a real account or Chrome.

## Origin

The encoder implements ISO/IEC 18004 and is original. Test vectors in `vectors_tests.blood` were produced with the npm `qrcode` package by `fixtures/gen-vectors.mjs`. [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) lists that project as node-qrcode (MIT). Other code is under the MIT License (see [LICENSE](../../LICENSE)).
