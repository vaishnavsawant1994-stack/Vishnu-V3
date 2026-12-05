import os

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication

from ui.memory_panel import MemoryPanel


class FakeBrain:
    def __init__(self):
        self.selected = None

    def graph(self):
        return {'nodes': [self.selected] if self.selected else [], 'edges': []}

    def context(self, _query, _limit):
        return [self.selected] if self.selected else []

    def memory_detail(self, memory_id):
        assert memory_id == self.selected['id']
        return {
            **self.selected,
            'relationships': {'nodes': [{'id': 'related-1', 'subject': 'Launch'}], 'edges': []},
            'conflicts': [],
        }


class FakeMemory:
    def __init__(self):
        self.second_brain = FakeBrain()

    def graph(self):
        return self.second_brain.graph()


def test_desktop_memory_selection_shows_detail_and_query_specific_explanation():
    app = QApplication.instance() or QApplication([])
    memory = FakeMemory()
    memory.second_brain.selected = {
        'id': 'memory-1',
        'subject': 'Release preference',
        'type': 'preference',
        'content': 'Remember <script>alert(1)</script> and check Launch.',
        'source': 'conversation',
        'confidence': 0.93,
        'sensitivity': 'internal',
        'retrieval_explanation': {
            'memory_id': 'memory-1',
            'retrieval_query': 'release preference',
            'selection_reason': 'Matched subject and query terms',
            'evidence_references': ['message-7'],
        },
    }

    panel = MemoryPanel(memory)
    panel.search.setText('release preference')
    panel.refresh()
    panel.tree.setCurrentItem(panel.tree.topLevelItem(0))

    assert panel.tabs.tabText(panel.tabs.currentIndex()) == 'Detail'
    detail_html = panel.detail.toHtml()
    assert 'Release preference' in detail_html
    assert 'Matched subject and query terms' not in detail_html
    assert '&lt;script&gt;' in detail_html
    assert 'Launch' in detail_html
    panel.tabs.setCurrentIndex(5)
    assert panel.tabs.tabText(panel.tabs.currentIndex()) == 'Why Retrieved'
    assert 'Matched subject and query terms' in panel.why.toHtml()
    assert 'message-7' in panel.why.toHtml()

    panel.close()
    app.processEvents()
