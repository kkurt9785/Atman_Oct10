#!/usr/bin/env python3
"""Put the public card/bank/pay app list into the iPhone notification shortcut, and sign it on macOS 27+.

Only the trigger's app list changes. The actions come as-is from a working export (by default the published
iCloud template named in public/haraguri-notifications.json), because that template carries fixes made by hand on
the iPhone that the code builder does not reproduce. The list (scripts/notify-apps.json) is a fixed public list of
Korean card, bank and pay apps — never the author's own app choices — so the recipient no longer picks apps.

  python3 scripts/set-shortcut-apps.py --unsigned-output shortcut-drafts/haraguri-notifications-allapps.plist
  python3 scripts/set-shortcut-apps.py --unsigned-output X.plist --signed-output Y.shortcut    # macOS 27+ only

Signing on macOS 26 drops the iOS 27 notification trigger (seen 2026-11-02), so --signed-output refuses below 27
and every signed file is decrypted again and compared with the unsigned one before it is kept.
"""
import argparse
import copy
import json
import pathlib
import plistlib
import re
import subprocess
import tempfile
import unicodedata
import urllib.request
from shortcut_archive import read_workflow, verify_preserved

ROOT = pathlib.Path(__file__).resolve().parent.parent
APPS = ROOT / 'scripts' / 'notify-apps.json'
RELEASE = ROOT / 'public' / 'haraguri-notifications.json'
NAME = '하라구리 알림 수집'
ICLOUD = re.compile(r'^https://www\.icloud\.com/shortcuts/([0-9a-f]{32})$')
BUNDLE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$')
TEAM = re.compile(r'^[A-Z0-9]{10}$')
SECRET = re.compile(r'[?&]token=[0-9a-f]{16,}|(?<![0-9a-f])[0-9a-f]{48,128}(?![0-9a-f])|service_role|SUPABASE_SERVICE_ROLE_KEY')


def load_apps(path=APPS):
    """Return SelectedApps entries in the shape iOS 27 exports: BundleIdentifier, Name, TeamIdentifier (when known)."""
    apps = json.loads(pathlib.Path(path).read_text('utf8'))['apps']
    seen, out = set(), []
    for app in apps:
        bundle, name, team = app.get('bundle'), unicodedata.normalize('NFC', (app.get('name') or '').strip()), app.get('team')
        if not isinstance(bundle, str) or not BUNDLE.match(bundle):
            raise ValueError(f'번들 ID 형식이 아닙니다: {bundle!r}')
        if bundle in seen:
            raise ValueError(f'같은 앱이 두 번 들어 있습니다: {bundle}')
        if not name:
            raise ValueError(f'앱 이름이 비어 있습니다: {bundle}')
        if team is not None and (not isinstance(team, str) or not TEAM.match(team)):
            raise ValueError(f'팀 ID 형식이 아닙니다: {bundle} {team!r}')
        seen.add(bundle)
        out.append({'BundleIdentifier': bundle, 'Name': name, **({'TeamIdentifier': team} if team else {})})
    if not out:
        raise ValueError('앱 목록이 비어 있습니다.')
    return out


def default_source():
    return json.loads(RELEASE.read_text('utf8'))['icloud_url']


def read_source(source):
    """A local export (.plist or signed .shortcut) or a public iCloud share link."""
    m = ICLOUD.match(str(source))
    if not m:
        return read_workflow(source)
    get = lambda url: urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=30).read()
    record = json.loads(get(f'https://www.icloud.com/shortcuts/api/records/{m.group(1)}'))
    return plistlib.loads(get(record['fields']['shortcut']['value']['downloadURL']))


def apply_apps(workflow, apps):
    triggers = workflow.get('WFWorkflowTriggers') or []
    if len(triggers) != 1 or triggers[0].get('WFTriggerIdentifier') != 'WFNotificationTrigger':
        raise ValueError('알림 트리거가 하나 있는 단축어가 필요합니다.')
    out = copy.deepcopy(workflow)
    out['WFWorkflowTriggers'][0].setdefault('WFTriggerSerializedParameters', {})['SelectedApps'] = copy.deepcopy(apps)
    check_public(out)
    return out


def check_public(workflow):
    if SECRET.search(json.dumps(workflow, default=str, ensure_ascii=False)):
        raise ValueError('수집 토큰이나 개인 주소가 들어 있어 만들지 않았습니다.')


def macos_major():
    try:
        version = subprocess.run(['sw_vers', '-productVersion'], capture_output=True, text=True, check=True).stdout.strip()
        return int(version.split('.')[0])
    except (OSError, subprocess.CalledProcessError, ValueError):
        return None


def sign(workflow, signed_output, name=NAME, major=None):
    major = macos_major() if major is None else major
    if major is None or major < 27:
        raise SystemExit(f'서명은 macOS 27 이상에서만 합니다(지금 {major}). 26 의 shortcuts sign 은 알림 트리거를 떨어뜨립니다.')
    signed_output = pathlib.Path(signed_output)
    with tempfile.TemporaryDirectory(prefix='haraguri-sign-') as tmp:
        # The signer can reject inputs whose file name has nothing to do with the shortcut name, and the imported
        # shortcut takes its name from the file — keep both the NFC display name.
        src = pathlib.Path(tmp) / f'{unicodedata.normalize("NFC", name)}.shortcut'
        out = pathlib.Path(tmp) / 'signed.shortcut'
        # XML first; the signer sometimes rejects a valid XML plist that it accepts once converted to binary.
        for fmt in (plistlib.FMT_XML, plistlib.FMT_BINARY):
            src.write_bytes(plistlib.dumps(workflow, fmt=fmt))
            if subprocess.run(['shortcuts', 'sign', '--mode', 'anyone', '--input', str(src), '--output', str(out)]).returncode == 0:
                break
        else:
            raise SystemExit('shortcuts sign 이 실패했어요(XML·바이너리 둘 다).')
        signed = read_workflow(out)
        verify_preserved(workflow, signed)  # trigger (with the app list) and every action must survive signing
        check_public(signed)
        signed_output.parent.mkdir(parents=True, exist_ok=True)
        signed_output.write_bytes(out.read_bytes())
    return signed


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--source', help='Working export (.plist/.shortcut) or iCloud share link; default: the published template')
    parser.add_argument('--apps', type=pathlib.Path, default=APPS)
    parser.add_argument('--unsigned-output', type=pathlib.Path, required=True)
    parser.add_argument('--signed-output', type=pathlib.Path, help='Sign with `shortcuts sign --mode anyone` (macOS 27+) and verify')
    args = parser.parse_args()
    apps = load_apps(args.apps)
    workflow = apply_apps(read_source(args.source or default_source()), apps)
    args.unsigned_output.parent.mkdir(parents=True, exist_ok=True)
    args.unsigned_output.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_XML))
    teamless = [a['Name'] for a in apps if 'TeamIdentifier' not in a]
    print(f'앱 {len(apps)}개를 넣었어요(팀 ID 없음 {len(teamless)}개). 동작 {len(workflow["WFWorkflowActions"])}개는 원본 그대로 → {args.unsigned_output}')
    if args.signed_output:
        sign(workflow, args.signed_output)
        print(f'서명하고 다시 열어 트리거·앱 목록·동작이 그대로인 것을 확인했어요 → {args.signed_output}')


if __name__ == '__main__':
    main()
