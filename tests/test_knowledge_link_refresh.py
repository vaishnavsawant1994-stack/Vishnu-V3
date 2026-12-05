from types import SimpleNamespace

import pytest

import knowledge.link_refresh as links
from integrations.discovery.execution import _public_https_url
from knowledge.link_refresh import (
    KnowledgeLinkContentError,
    UnsafeKnowledgeLink,
    _normalized_https_url,
    fetch_link_content,
    refresh_knowledge_link,
)
from knowledge.store import KnowledgeStore


def test_link_url_requires_public_https_and_discards_fragment(monkeypatch):
    monkeypatch.setattr(links, '_public_https_url', lambda origin: 'https://example.com')
    origin, target = _normalized_https_url('https://EXAMPLE.com:443/research?q=trusted#section')
    assert origin == 'https://example.com'
    assert target == 'https://example.com/research?q=trusted'
    with pytest.raises(UnsafeKnowledgeLink):
        _normalized_https_url('http://example.com/research')
    with pytest.raises(UnsafeKnowledgeLink):
        _normalized_https_url('https://user:password@example.com/research')
    monkeypatch.setattr(links, '_public_https_url', _public_https_url)
    with pytest.raises(UnsafeKnowledgeLink):
        _normalized_https_url('https://127.0.0.1/private')


def test_fetch_extracts_html_without_active_or_chrome_content(monkeypatch):
    calls = []
    monkeypatch.setattr(links, '_public_https_url', lambda origin: 'https://example.com')

    def response(self, method, url, **kwargs):
        calls.append((method, url, kwargs))
        return SimpleNamespace(
            status_code=200,
            headers={'Content-Type': 'text/html; charset=utf-8'},
            text='<html><head><title>Trusted report</title><script>secret()</script></head><body><nav>menu</nav><h1>Public findings</h1><p>Readable page text.</p><form><input value="private"></form></body></html>',
        )

    monkeypatch.setattr(links._BoundedHTTPSession, 'request', response)
    result = fetch_link_content('https://example.com/report?q=one#top')
    assert result['title'] == 'Trusted report'
    assert 'Public findings' in result['text']
    assert 'Readable page text.' in result['text']
    assert 'secret()' not in result['text']
    assert 'menu' not in result['text']
    assert 'private' not in result['text']
    assert calls[0][0] == 'GET'
    assert calls[0][1] == 'https://example.com/report?q=one'
    assert calls[0][2]['timeout'] == 8
    assert 'Accept' in calls[0][2]['headers']


def test_fetch_refuses_unsupported_type_non_success_and_empty_content(monkeypatch):
    monkeypatch.setattr(links, '_public_https_url', lambda origin: 'https://example.com')
    value = SimpleNamespace(status_code=200, headers={'Content-Type': 'application/pdf'}, text='pdf')
    monkeypatch.setattr(links._BoundedHTTPSession, 'request', lambda *_args, **_kwargs: value)
    with pytest.raises(KnowledgeLinkContentError):
        fetch_link_content('https://example.com/file')
    value.status_code = 302
    with pytest.raises(links.KnowledgeLinkFetchError):
        fetch_link_content('https://example.com/file')
    value.status_code = 200
    value.headers = {'Content-Type': 'text/plain'}
    value.text = '   '
    with pytest.raises(KnowledgeLinkContentError):
        fetch_link_content('https://example.com/file')


def test_refresh_versions_content_preserves_collection_and_keeps_vishnu_disabled(tmp_path, monkeypatch):
    store = KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects')
    collection = store.create_collection('Research')
    original = store.ingest(
        filename='saved-link.txt', data=b'Saved link placeholder.', title='Research link',
        media_type='text/plain', source='owner-link', access_class='owner',
        metadata={'knowledge_kind': 'link', 'link_status': 'saved_only', 'link_url': 'https://example.com/article', 'collection_id': collection['id'], 'available_to_vishnu': False},
    )
    monkeypatch.setattr(links, 'fetch_link_content', lambda _url: {
        'text': 'Fetched article body.', 'title': 'Fetched article', 'content_type': 'text/html', 'fetched_at': '2026-11-18T00:00:00Z',
    })
    refreshed = refresh_knowledge_link(store, original['id'])
    assert refreshed['id'] != original['id']
    assert refreshed['version'] == 2
    assert store.detail(original['id'])['current'] is False
    history = store.detail(refreshed['id'])['versions']
    assert len(history) == 2
    assert refreshed['metadata']['link_url'] == 'https://example.com/article'
    assert refreshed['metadata']['collection_id'] == collection['id']
    assert refreshed['metadata']['link_status'] == 'fetched'
    assert refreshed['metadata']['available_to_vishnu'] is False
    assert refreshed['metadata']['content_is_untrusted'] is True
    assert 'Fetched article body.' in '\n'.join(chunk['content'] for chunk in refreshed['chunks'])