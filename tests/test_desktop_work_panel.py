import os

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QPushButton

from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow
from ui.work_panel import WorkPanel


class WorkStore:
    def project_plan_records(self, project_id):
        return [{'source_p10_plan_id': 'plan-1'}] if project_id == 'project-1' else []


class Projects:
    def list(self, query='', status='all', sort='recent'):
        return [{'id': 'project-1', 'name': 'Research project', 'status': 'active'}]


class Autonomy:
    _work_bridge = type('Bridge', (), {'work': WorkStore()})()

    def plan(self, plan_id, *, owner_id):
        assert plan_id == 'plan-1' and owner_id == 'owner'
        return {
            'id': plan_id,
            'state': 'RUNNING',
            'updated_at': '2026-11-17T10:00:00+00:00',
            'tasks': [
                {'id': 'research', 'status': 'RUNNING', 'dependencies': [], 'objective': 'Gather sources'},
                {'id': 'publish', 'status': 'WAITING_APPROVAL', 'dependencies': ['research'], 'objective': 'Publish findings'},
                {'id': 'archive', 'status': 'COMPLETED', 'dependencies': [], 'objective': 'Store evidence'},
            ],
        }

    def work_plan(self, plan_id, *, owner_id):
        assert plan_id == 'plan-1' and owner_id == 'owner'
        return {
            'id': 'work-plan-1',
            'version': 1,
            'readiness': 'ready',
            'work_orders': [
                {'id': 'wo-research', 'title': 'Gather trusted sources', 'worker_type': 'research', 'resource_scope': {'metadata': {'p10_task_id': 'research'}}},
                {'id': 'wo-publish', 'title': 'Publish findings', 'worker_type': 'communications', 'resource_scope': {'metadata': {'p10_task_id': 'publish'}}},
                {'id': 'wo-archive', 'title': 'Store evidence', 'worker_type': 'data', 'resource_scope': {'metadata': {'p10_task_id': 'archive'}}},
            ],
        }


def test_desktop_work_panel_filters_canonical_summary_and_opens_only_details():
    app = QApplication.instance() or QApplication([])
    opened = []
    runtime = {'advanced_autonomy': Autonomy(), 'base_project_store': Projects()}
    panel = WorkPanel(runtime, open_detail=opened.append)

    assert panel.table.rowCount() == 3
    assert 'waiting for your approval' in panel.living.text().lower()
    assert panel.counts['active'].text().endswith('1')

    panel.filter.setCurrentIndex(panel.filter.findData('attention'))
    assert panel.table.rowCount() == 1
    row = panel.table.cellWidget(0, 5)
    detail_button = row if isinstance(row, QPushButton) else row.findChild(QPushButton)
    assert detail_button is not None and detail_button.isEnabled()
    detail_button.click()
    assert opened[0]['work_order_id'] == 'wo-publish'
    assert opened[0]['project_id'] == 'project-1'

    panel.filter.setCurrentIndex(panel.filter.findData('ready'))
    assert panel.table.rowCount() == 0
    assert panel.status.text() == 'No work items match this filter.'

    assert 'Live Work' in CanonicalMainWindow.NAV
    page = MainWindow._build_page(type('Owner', (), {
        'runtime': runtime,
        '_open_attention_detail': opened.append,
    })(), 'Live Work')
    assert isinstance(page, WorkPanel)
    panel.close()
    page.close()
    app.processEvents()
