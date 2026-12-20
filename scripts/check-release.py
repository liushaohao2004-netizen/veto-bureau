"""Inspect a local Android APK or Expo Android export without printing matched secrets."""

import argparse
import json
import re
from pathlib import Path
from zipfile import BadZipFile, ZipFile


ROOT = Path(__file__).resolve().parents[1]
HERMES = bytes.fromhex('c61fbc03c103191f')
DEMO_MARKERS = tuple(
    marker.encode(encoding)
    for marker in ('演示折', '载入三件', '桌面迷你华夫饼机', '静音机械键盘', '周末陶艺体验课')
    for encoding in ('utf-8', 'utf-16-le')
)
SENSITIVE_FILES = ('.keystore', '.jks', '.p12', '.pfx', '.p8', '.pk8', '.key', '.dpapi')
CODE = re.compile(rb'(?:XHS|KOL|TEST)(?:[- ]?[0-9A-HJKMNP-TV-Z]{6}){4}[- ]?[0-9A-HJKMNP-TV-Z]{4}'
                  rb'|(?:XHS|KOL)-2-[A-Z0-9_-]{118}|DS2T?(?:-?[A-Z0-9]{6}){4}')
KEY = re.compile(rb'-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def identifiers():
    folder = ROOT / 'src' / 'billing'
    issuer = json.loads((folder / 'issuer.json').read_text('utf-8'))
    require(isinstance(issuer, dict) and isinstance(issuer.get('publicKey'), str)
            and re.fullmatch(r'[A-Za-z0-9_-]{43}', issuer['publicKey']), '赠码验签公钥缺失或格式错误')
    blocked = {'testing.json', 'issued.json', 'VETO_STORE_PASSWORD', 'VETO_KEY_PASSWORD',
               'INSERT INTO redemptions', issuer['publicKey'], 'http://127.0.0.1:8787'}
    for name, channels in [('testing', {'TEST'}), ('issued', {'KOL', 'XHS'})]:
        rows = json.loads((folder / (name + '.json')).read_text('utf-8'))
        require(isinstance(rows, list), '赠码名单格式错误')
        for row in rows:
            require(isinstance(row, dict) and row.get('channel') in channels, '赠码名单渠道不符')
            require(re.fullmatch('[a-f0-9]{64}', row.get('digest', '')) and row.get('campaign'),
                    '赠码名单缺少有效摘要或批次')
            blocked.add(row['digest'])
            if name == 'testing':
                blocked.add(row['campaign'])
    encodings = ('utf-8', 'utf-16-le')
    return {text.encode(enc) for text in blocked for enc in encodings}


def entries(path):
    if path.is_dir():
        for item in path.rglob('*'):
            if item.is_file():
                yield item.relative_to(path).as_posix(), item.read_bytes()
    else:
        with ZipFile(path) as apk:
            require('AndroidManifest.xml' in apk.namelist(), '缺少 APK 清单')
            for item in apk.infolist():
                if not item.is_dir():
                    yield item.filename, apk.read(item)


def check_secrets(name, data):
    require(not name.lower().endswith(SENSITIVE_FILES), '发现密钥文件')
    for raw in (name.encode(), data):
        # Hermes may place UTF-16LE strings at odd offsets. Filter NULs for ASCII tokens only.
        if b'\0' in raw:
            raw = raw.replace(b'\0', b'')
        require(not KEY.search(raw), '发现私钥标记')
        require(not CODE.search(raw.upper()), '发现疑似明文赠码')


def audit(path):
    blocked = identifiers()
    for name, data in entries(ROOT / 'src'):
        check_secrets(name, data)
    if path.is_dir():
        metadata = json.loads((path / 'metadata.json').read_text('utf-8'))
        bundle = metadata['fileMetadata']['android']['bundle'].replace('\\', '/')
    else:
        bundle = 'assets/index.android.bundle'
    sounds = [(ROOT / 'assets' / 'audio' / f'{s}.wav').read_bytes()
              for s in ('stamp_thud', 'coin_tick', 'paper_flip')]
    seen = count = 0
    for name, data in entries(path):
        count += 1
        check_secrets(name, data)
        require(not any(marker in data for marker in DEMO_MARKERS), '发现开发用演示折入口或样品')
        require(not any(token in name.encode() or token in data for token in blocked),
                '发现旧版离线兑换、开发地址、赠码名单或签名变量')
        if name == bundle:
            require(data.startswith(HERMES)
                    and '剁手审批局'.encode('utf-16-le') in data, 'Android 业务包不符合预期')
            require(all(marker in data for marker in (b'veto-bureau:lifetime:v1:', b'code_used_by_other',
                    b'auth/bootstrap', b'bureau.session.v2', b'approval')), 'Android 业务包缺少服务端权益核验或审批同步')
            seen += 1
        if data in sounds:
            sounds.remove(data)
    require(seen == 1, '缺少或重复的 Android 业务包')
    require(not sounds, '三份音效不完整或与源码不一致')
    print(f'通过。已检查源码和 {count} 份产物文件，确认 Android 业务包、云端权益校验和三份音效，未命中演示折、离线授权或敏感项。')


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('target', type=Path, help='APK 文件或 Android 导出目录')
    try:
        audit(args.parse_args().target)
    except (OSError, BadZipFile, KeyError, TypeError, json.JSONDecodeError):
        args.exit(1, '未通过。无法读取完整的名单或 Android 产物。\n')
    except ValueError as error:
        args.exit(1, f'未通过。{error}\n')
