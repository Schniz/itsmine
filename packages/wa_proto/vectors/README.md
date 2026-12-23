# wa_proto vectors and generators

Everything here is reproducible from `WAProto.proto` (protococktail 3.1058448691.0, WhatsApp Web
2.3000.1058448691). The `.proto` lives upstream in `baileys/packages/proto/`, outside git.

| File | Writes or checks |
|---|---|
| `gen_enums.py` | `../enums.blood`: the enums we use, variant lists copied from the `.proto` |
| `gen_vectors.mjs` | `../vectors_tests.blood`: protobufjs-encoded wire vectors, plus `unhex`, `pattern`, `same_as_hex` |
| `check_fields.py` | Checks every field number and name in `../*.blood` against the `.proto` (exit 1 on mismatch) |

```sh
cd packages/wa_proto/vectors
npm ci                                                        # protococktail, pinned
python3 gen_enums.py /path/to/WAProto.proto > ../enums.blood
npm run generate                                              # writes ../vectors_tests.blood
python3 check_fields.py /path/to/WAProto.proto ..
```

`gen_vectors.mjs --dump` prints each vector's protobufjs decode to stderr. Every vector is
round-tripped through protobufjs before it is written. `message_unknown_fields` is the one
exception: its unknown fields are appended by hand, because protobufjs drops unknown fields.
