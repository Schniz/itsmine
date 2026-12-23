#!/usr/bin/env python3
"""Cross-checks the field numbers and names in ../*.blood against WAProto.proto.

usage: python3 check_fields.py path/to/WAProto.proto ..
Exits 1 on the first mismatch set. Only the messages listed in MAP are checked; every field
of those messages that the Blood code mentions (struct fields, decode arms, encode writes) must
exist in the .proto with the same number. Pinned to protococktail 3.1058448691.0.
"""
import glob
import os
import re
import sys


def parse_proto(src):
    """Returns {dotted.message.path: {proto_field_name: (number, type)}} for messages."""
    src = re.sub(r"//[^\n]*", "", src)
    pat = re.compile(
        r"(message|enum|oneof)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{"
        r"|([{}])"
        r"|(optional|repeated|required)?\s*(map<[^>]*>|[A-Za-z_][A-Za-z0-9_.]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\d+)"
    )
    stack = []
    msgs = {}
    for m in pat.finditer(src):
        if m.group(1):
            stack.append((m.group(1), m.group(2)))
            if m.group(1) == "message":
                msgs[".".join(n for k, n in stack if k in ("message", "enum"))] = {}
        elif m.group(3) == "{":
            stack.append(("block", ""))
        elif m.group(3) == "}":
            stack.pop()
        elif m.group(6):
            if stack and stack[-1][0] == "message":
                path = ".".join(n for k, n in stack if k in ("message", "enum"))
                msgs[path][m.group(6)] = (int(m.group(7)), m.group(5))
    return msgs


# Blood struct name -> proto message path.
MAP = {
    "HandshakeClientHello": "HandshakeMessage.ClientHello",
    "HandshakeServerHello": "HandshakeMessage.ServerHello",
    "HandshakeClientFinish": "HandshakeMessage.ClientFinish",
    "HandshakeMessage": "HandshakeMessage",
    "CertChainNoiseCertificate": "CertChain.NoiseCertificate",
    "CertChainNoiseCertificateDetails": "CertChain.NoiseCertificate.Details",
    "CertChain": "CertChain",
    "ADVDeviceIdentity": "ADVDeviceIdentity",
    "ADVKeyIndexList": "ADVKeyIndexList",
    "ADVSignedDeviceIdentity": "ADVSignedDeviceIdentity",
    "ADVSignedDeviceIdentityHMAC": "ADVSignedDeviceIdentityHMAC",
    "ClientPayload": "ClientPayload",
    "UserAgent": "ClientPayload.UserAgent",
    "UserAgentAppVersion": "ClientPayload.UserAgent.AppVersion",
    "WebInfo": "ClientPayload.WebInfo",
    "DevicePairingRegistrationData": "ClientPayload.DevicePairingRegistrationData",
    "DeviceProps": "DeviceProps",
    "DevicePropsAppVersion": "DeviceProps.AppVersion",
    "DevicePropsHistorySyncConfig": "DeviceProps.HistorySyncConfig",
    "MessageKey": "MessageKey",
    "MessageContextInfo": "MessageContextInfo",
    "ContextInfo": "ContextInfo",
    "ExtendedTextMessage": "Message.ExtendedTextMessage",
    "ImageMessage": "Message.ImageMessage",
    "VideoMessage": "Message.VideoMessage",
    "AudioMessage": "Message.AudioMessage",
    "DocumentMessage": "Message.DocumentMessage",
    "StickerMessage": "Message.StickerMessage",
    "ContactMessage": "Message.ContactMessage",
    "ContactsArrayMessage": "Message.ContactsArrayMessage",
    "LocationMessage": "Message.LocationMessage",
    "LiveLocationMessage": "Message.LiveLocationMessage",
    "ReactionMessage": "Message.ReactionMessage",
    "MessageSenderKeyDistribution": "Message.SenderKeyDistributionMessage",
    "DeviceSentMessage": "Message.DeviceSentMessage",
    "FutureProofMessage": "Message.FutureProofMessage",
    "PollCreationMessageOption": "Message.PollCreationMessage.Option",
    "PollCreationMessage": "Message.PollCreationMessage",
    "AppStateSyncKeyId": "Message.AppStateSyncKeyId",
    "AppStateSyncKeyFingerprint": "Message.AppStateSyncKeyFingerprint",
    "AppStateSyncKeyData": "Message.AppStateSyncKeyData",
    "AppStateSyncKey": "Message.AppStateSyncKey",
    "AppStateSyncKeyShare": "Message.AppStateSyncKeyShare",
    "HistorySyncNotification": "Message.HistorySyncNotification",
    "ProtocolMessage": "Message.ProtocolMessage",
    "Message": "Message",
    "Pushname": "Pushname",
    "HistorySyncMsg": "HistorySyncMsg",
    "Conversation": "Conversation",
    "WebMessageInfo": "WebMessageInfo",
    "HistorySync": "HistorySync",
}

# Blood field name -> proto field name, where the snake_case name does not camelCase back.
OVERRIDE = {
    "static_key": "static",
    "message_c2s_timestamp": "messageC2STimestamp",
    "inline_initial_payload_in_e2ee_msg": "inlineInitialPayloadInE2EeMsg",
    "message_type": "type",
}


def camel(s):
    parts = s.split("_")
    return parts[0] + "".join(p[:1].upper() + p[1:] for p in parts[1:])


def main():
    proto_path, blood_dir = sys.argv[1], sys.argv[2]
    msgs = parse_proto(open(proto_path, encoding="utf-8").read())
    problems = 0
    checked = 0

    def expect(tname, pname, num, where):
        nonlocal problems, checked
        checked += 1
        fields = msgs[MAP[tname]]
        if pname not in fields:
            print(f"{where}: {MAP[tname]} has no field {pname}")
            problems += 1
        elif fields[pname][0] != num:
            print(f"{where}: blood={num} proto {MAP[tname]}.{pname}={fields[pname][0]}")
            problems += 1

    for path in sorted(glob.glob(os.path.join(blood_dir, "*.blood"))):
        if path.endswith("_tests.blood"):
            continue
        text = open(path, encoding="utf-8").read()
        for sm in re.finditer(r"pub struct (\w+) \{(.*?)\n\}", text, re.S):
            tname = sm.group(1)
            if tname not in MAP:
                continue
            for bf in re.findall(r"^\s*pub (\w+): ", sm.group(2), re.M):
                pname = OVERRIDE.get(bf, camel(bf))
                checked += 1
                if pname not in msgs[MAP[tname]]:
                    print(f"{path}: {tname}.{bf} is not {MAP[tname]}.{pname}")
                    problems += 1
            dm = re.search(rf"pub fn {tname}\.merge_reader\(.*?\n\}}", text, re.S)
            if dm:
                body = dm.group(0)
                arms = list(re.finditer(r"^\s*(\d+) => ", body, re.M))
                for i, arm in enumerate(arms):
                    end = arms[i + 1].start() if i + 1 < len(arms) else len(body)
                    fm = re.search(r"out\.(\w+)", body[arm.end():end])
                    if fm:
                        expect(tname, OVERRIDE.get(fm.group(1), camel(fm.group(1))), int(arm.group(1)), f"{path}: decode {tname}")
            wm = re.search(rf"pub fn {tname}\.write\(.*?\n\}}", text, re.S)
            if wm:
                body = wm.group(0)
                # Each `if msg.X is .Some(v) { ... }` block starts its own chunk; its first
                # writer call (or begin_message) carries the field number.
                chunks = re.split(r"(?=if msg\.\w+ is \.Some\(v\))", body)
                for chunk in chunks:
                    im = re.match(r"if msg\.(\w+) is \.Some\(v\)", chunk)
                    if not im:
                        continue
                    nm = re.search(r"(?:w\.\w+|begin_message)\((\d+)", chunk)
                    if nm:
                        expect(tname, OVERRIDE.get(im.group(1), camel(im.group(1))), int(nm.group(1)), f"{path}: encode {tname}")
                    else:
                        print(f"{path}: encode {tname}.{im.group(1)}: no field number found")
                        problems += 1
                for pm in re.finditer(r"w\.packed_\w+\((\d+), msg\.(\w+)", body):
                    expect(tname, OVERRIDE.get(pm.group(2), camel(pm.group(2))), int(pm.group(1)), f"{path}: packed {tname}")
    print(f"checked {checked} field references, problems: {problems}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
