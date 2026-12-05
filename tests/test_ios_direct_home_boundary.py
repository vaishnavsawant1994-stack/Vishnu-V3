import plistlib
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
IOS = ROOT / 'ios-companion'


def test_ios_direct_home_entry_and_bypass_code_are_debug_only():
    launch = (IOS / 'PersonalAICompanion' / 'LocalDirectHomeLaunch.swift').read_text(encoding='utf-8')
    onboarding = (IOS / 'PersonalAICompanion' / 'ConnectOnboardingView.swift').read_text(encoding='utf-8')

    assert launch.startswith('#if DEBUG\n')
    assert launch.rstrip().endswith('#endif')
    assert '#if DEBUG\n        if LocalDirectHomeLaunch.isOptedIn {' in onboarding
    assert '#else\n        onboardingView\n#endif' in onboarding
    debug_view_start = onboarding.index('#if DEBUG\n    private var localDirectHomeView')
    debug_view_end = onboarding.index('#endif', debug_view_start)
    assert 'private func openLocalDirectHome() async' in onboarding[debug_view_start:debug_view_end]


def test_ios_direct_home_build_setting_defaults_off_and_uses_loopback_only():
    project = (IOS / 'project.yml').read_text(encoding='utf-8')
    info = plistlib.loads((IOS / 'PersonalAICompanion' / 'Info.plist').read_bytes())
    launch = (IOS / 'PersonalAICompanion' / 'LocalDirectHomeLaunch.swift').read_text(encoding='utf-8')

    assert re.search(r'^\s+VISHNU_DIRECT_HOME_URL:\s*["\']{2}\s*$', project, re.MULTILINE)
    assert info['VishnuDirectHomeURL'] == '$(VISHNU_DIRECT_HOME_URL)'
    assert 'host == "127.0.0.1" || host == "localhost"' in launch
    assert 'parts.percentEncodedPath == "/web/"' in launch
    assert 'parts.query == nil, parts.fragment == nil' in launch
    assert 'parts.user == nil, parts.password == nil' in launch
    transport = info['NSAppTransportSecurity']
    assert transport.get('NSAllowsLocalNetworking') is True
    assert transport.get('NSAllowsArbitraryLoads', False) is False


def test_ios_direct_home_requires_runtime_confirmation_that_setup_is_disabled():
    launch = (IOS / 'PersonalAICompanion' / 'LocalDirectHomeLaunch.swift').read_text(encoding='utf-8')
    unit_tests = (IOS / 'PersonalAICompanionTests' / 'CompanionTests.swift').read_text(encoding='utf-8')

    for required in (
        'object["direct_home_dev"] as? Bool == true',
        'object["creation_available"] as? Bool == false',
        'object["restore_available"] as? Bool == false',
        'object["local_setup_available"] as? Bool == false',
        'http.statusCode == 200',
        'response.url == endpoint',
    ):
        assert required in launch
    assert 'testLocalDirectHomeAcceptsOnlyExplicitLoopbackWebEntry' in unit_tests
    assert 'testLocalDirectHomeRequiresServerConfirmationAndDisabledSetupRoutes' in unit_tests
    assert '#if DEBUG' in unit_tests and '#endif' in unit_tests
