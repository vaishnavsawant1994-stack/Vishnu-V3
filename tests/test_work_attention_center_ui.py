from pathlib import Path


def test_attention_center_aggregates_notifications_and_delegates_actions_to_existing_authorities():
    source = Path('pwa/work-attention-center.js').read_text()
    loader = Path('pwa/home-chat-redesign.js').read_text()
    sw = Path('pwa/sw.js').read_text()

    assert "data?.authority!=='read_only_projection'" in source
    assert "authority:'combined_owner_view'" in source
    assert "/iphone/api/work/attention?limit=200" in source
    for label in ('All','Approvals','Recovery','Blocked','Verification','Review','Claims','Notifications','Devices & Providers'):
        assert f"label:'{label}'" in source
    for kind in ('approval_required','recovery_required','blocked','verification_failed','review_failed','claim_unsupported'):
        assert kind in source
    assert "item.deep_link" in source
    assert "function safeDeepLink(value)" in source
    assert "url.origin!==location.origin" in source
    assert "url.pathname==='/iphone/'||url.pathname.startsWith('/iphone/')" in source
    assert ".wac-shell[hidden]{display:none}" in source
    assert "document.getElementById('homeProjectsSection')" in source
    assert "item.authority" in source
    assert "item.reason" in source
    assert "item.project_name" in source
    assert "item.work_order_title" in source
    assert "/iphone/api/notifications-center?limit=80" in source
    assert "function loadMoreAttention()" in source
    assert "notifications-center?limit=80&offset=" in source
    assert "work/attention?limit=200&offset=" in source
    assert "data-wac-load-more" in source
    assert "data-wac-mark-read" in source
    assert "method:'POST'" in source
    assert "/iphone/api/notifications-center/" in source
    assert "notification_authority:'notification_service'" in source
    assert "work_attention_authority:data.authority" in source
    assert "method:'PUT'" not in source
    assert "method:'DELETE'" not in source
    assert 'approve(' not in source.lower()
    assert 'retry(' not in source.lower()
    assert 'recover(' not in source.lower()

    assert '/iphone/work-attention-center.js' in loader
    assert 'global.onload=loadAttentionCenter' in loader
    assert "'/iphone/work-attention-center.js'" in sw
    assert "url.pathname.startsWith('/iphone/api/')" in sw
