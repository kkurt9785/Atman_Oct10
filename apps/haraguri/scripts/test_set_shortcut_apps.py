import copy
import importlib.util
import json
import pathlib
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('set_shortcut_apps', HERE / 'set-shortcut-apps.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

# The ten apps of the published template (2026-12-10). The public list must keep every one, so nobody who
# installed the old template loses an app when the new one replaces it.
TEMPLATE_BUNDLES = {'com.vivarepublica.cash', 'com.wooribank.smart.npib', 'com.naverfin.payapp', 'com.samsungcard.mpocket',
                    'com.suhyup.psmb', 'com.shinhancard.MobilePay', 'com.shinhan.sbank', 'com.iwilab.KakaoTalk',
                    'com.nonghyup.card.NHAllonePay', 'com.nonghyup.nhallonebank'}


def template():
    return {
        'WFWorkflowTriggers': [{'WFTriggerIdentifier': 'WFNotificationTrigger', 'WFTriggerUUID': 'A0B1C2D3-0000-4000-8000-000000000001',
                                'WFTriggerSerializedParameters': {'SelectedApps': [{'BundleIdentifier': 'com.example.author-bank', 'Name': '작성자 은행'}]}}],
        'WFWorkflowActions': [{'WFWorkflowActionIdentifier': 'is.workflow.actions.getstoredcontent', 'WFWorkflowActionParameters': {'UUID': 'X'}}],
    }


def write_apps(apps):
    f = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf8')
    json.dump({'apps': apps}, f, ensure_ascii=False)
    f.close()
    return f.name


class SetShortcutAppsTests(unittest.TestCase):
    def test_public_list_loads_and_keeps_every_template_app(self):
        apps = mod.load_apps()
        bundles = {a['BundleIdentifier'] for a in apps}
        self.assertTrue(TEMPLATE_BUNDLES <= bundles, TEMPLATE_BUNDLES - bundles)
        self.assertGreaterEqual(len(apps), 30)

    def test_only_the_app_list_changes(self):
        apps = mod.load_apps()
        src = template()
        out = mod.apply_apps(src, apps)
        self.assertEqual(out['WFWorkflowActions'], src['WFWorkflowActions'])
        self.assertEqual(out['WFWorkflowTriggers'][0]['WFTriggerUUID'], src['WFWorkflowTriggers'][0]['WFTriggerUUID'])
        self.assertEqual(out['WFWorkflowTriggers'][0]['WFTriggerSerializedParameters']['SelectedApps'], apps)
        self.assertNotIn('com.example.author-bank', json.dumps(out))  # the author's own choice is replaced, not merged
        self.assertEqual(src['WFWorkflowTriggers'][0]['WFTriggerSerializedParameters']['SelectedApps'][0]['Name'], '작성자 은행')  # input untouched

    def test_entries_have_the_exported_shape(self):
        apps = mod.load_apps(write_apps([{'name': '토스', 'bundle': 'com.vivarepublica.cash', 'team': 'M52962S5XJ'},
                                         {'name': '카카오뱅크', 'bundle': 'com.kakaobank.channel', 'team': None}]))
        self.assertEqual(apps[0], {'BundleIdentifier': 'com.vivarepublica.cash', 'Name': '토스', 'TeamIdentifier': 'M52962S5XJ'})
        self.assertEqual(apps[1], {'BundleIdentifier': 'com.kakaobank.channel', 'Name': '카카오뱅크'})

    def test_names_are_nfc(self):
        import unicodedata
        apps = mod.load_apps(write_apps([{'name': unicodedata.normalize('NFD', '토스'), 'bundle': 'com.vivarepublica.cash', 'team': None}]))
        self.assertTrue(unicodedata.is_normalized('NFC', apps[0]['Name']))

    def test_bad_entries_are_rejected(self):
        for bad in ([{'name': '토스', 'bundle': 'toss', 'team': None}],
                    [{'name': '토스', 'bundle': 'com.vivarepublica.cash', 'team': 'm52962s5xj'}],
                    [{'name': '', 'bundle': 'com.vivarepublica.cash', 'team': None}],
                    [{'name': '토스', 'bundle': 'com.vivarepublica.cash'}, {'name': '토스2', 'bundle': 'com.vivarepublica.cash'}],
                    []):
            with self.assertRaises(ValueError):
                mod.load_apps(write_apps(bad))

    def test_shortcut_without_a_notification_trigger_is_rejected(self):
        src = template()
        src['WFWorkflowTriggers'][0]['WFTriggerIdentifier'] = 'WFMessageTrigger'
        with self.assertRaises(ValueError):
            mod.apply_apps(src, mod.load_apps())
        del src['WFWorkflowTriggers']
        with self.assertRaises(ValueError):
            mod.apply_apps(src, mod.load_apps())

    def test_a_member_token_is_never_written(self):
        src = template()
        src['WFWorkflowActions'][0]['WFWorkflowActionParameters']['WFURL'] = 'https://example.invalid/ingest?token=' + 'ab' * 24
        with self.assertRaises(ValueError):
            mod.apply_apps(src, mod.load_apps())

    def test_signing_refuses_below_macos_27(self):
        out = mod.apply_apps(template(), mod.load_apps())
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(SystemExit):
            mod.sign(out, pathlib.Path(tmp) / 'x.shortcut', major=26)


if __name__ == '__main__':
    unittest.main()
