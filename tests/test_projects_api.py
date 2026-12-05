from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import base64
import io
import json
import zipfile
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

from projects.store import ProjectStore
from devices.continuity import ContinuityService
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.projects_api import projects_router
from data_plane.runtime import get_data_plane
from unittest.mock import patch


class FakeRegistry:
    def authenticate(self, device_id, token):
        return device_id == 'device-1' and token == 'test-token'

    def authorize(self, device_id, scope):
        return device_id == 'device-1' and scope == 'ai:chat'


class OwnerContextMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        headers = dict(scope.get('headers', []))
        cookies = {}
        for part in headers.get(b'cookie', b'').decode().split(';'):
            if '=' in part:
                key, value = part.strip().split('=', 1)
                cookies[key] = value
        token = None
        if cookies.get('pa_device') == 'device-1':
            token = set_trusted_request(TrustedRequestContext('device-1', 'session-1'))
        try:
            await self.app(scope, receive, send)
        finally:
            if token is not None:
                reset_trusted_request(token)


class ProjectApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = ProjectStore(Path(self.temp.name) / 'projects.sqlite3')
        self.runtime = {'device_registry': FakeRegistry(), 'continuity': None}
        app = FastAPI()
        app.add_middleware(OwnerContextMiddleware)
        app.include_router(projects_router(self.runtime, self.store))
        self.client = TestClient(app)
        self.client.cookies.set('pa_device', 'device-1')
        self.client.cookies.set('pa_token', 'test-token')

    def test_project_files_zip_export_is_owner_scoped_and_excludes_archived_and_trashed_files(self):
        first = self.store.create(name='Main workspace')['id']
        second = self.store.create(name='Second workspace')['id']
        archived = self.store.create(name='Archived workspace')['id']
        active_file = self.store.add_upload(first, title='notes.txt', media_type='text/plain', content=b'private notes')
        second_file = self.store.add_upload(second, title='data.csv', media_type='text/csv', content=b'a,b\n1,2')
        trashed_file = self.store.add_upload(first, title='removed.txt', media_type='text/plain', content=b'trashed')
        archived_file = self.store.add_upload(archived, title='old.txt', media_type='text/plain', content=b'archived')
        self.store.set_file_trashed(first, trashed_file['files'][-1]['id'], trashed=True)
        self.store.archive(archived)

        anonymous = TestClient(self.client.app)
        self.assertEqual(anonymous.get('/iphone/api/projects/files/export.zip').status_code, 401)
        response = self.client.get('/iphone/api/projects/files/export.zip')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers['content-type'], 'application/zip')
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            names = archive.namelist()
            self.assertIn('export-manifest.json', names)
            manifest = json.loads(archive.read('export-manifest.json'))
            exported_names = {entry['filename'] for entry in manifest['files']}
            self.assertEqual(exported_names, {'notes.txt', 'data.csv'})
            self.assertTrue(any(name.endswith('-notes.txt') for name in names))
            self.assertTrue(any(name.endswith('-data.csv') for name in names))
            self.assertFalse(any('removed.txt' in name or 'old.txt' in name for name in names))

    def test_owner_auth_project_crud_and_scoped_task_validation(self):
        anonymous = TestClient(self.client.app)
        self.assertEqual(anonymous.get('/iphone/api/projects').status_code, 401)
        created = self.client.post('/iphone/api/projects', json={
            'name': 'Workspace build', 'goal': 'Build project workspaces'
        })
        self.assertEqual(created.status_code, 201, created.text)
        project = created.json()['project']
        project_id = project['id']
        renamed = self.client.patch(f'/iphone/api/projects/{project_id}', json={
            'name': 'Workspace build updated',
        })
        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(renamed.json()['project']['name'], 'Workspace build updated')

        stale_version = renamed.json()['project']['updated_at']
        self.store.update(project_id, {'goal': 'Changed in another view'})
        conflict = self.client.patch(f'/iphone/api/projects/{project_id}', json={
            'name': 'Stale overwrite', 'expected_updated_at': stale_version,
        })
        self.assertEqual(conflict.status_code, 409, conflict.text)
        self.assertEqual(self.store.get(project_id)['name'], 'Workspace build updated')
        self.assertEqual(self.store.get(project_id)['goal'], 'Changed in another view')
        latest = self.store.get(project_id)['updated_at']
        accepted = self.client.patch(f'/iphone/api/projects/{project_id}', json={
            'name': 'Reviewed latest version', 'expected_updated_at': latest,
        })
        self.assertEqual(accepted.status_code, 200, accepted.text)
        self.assertEqual(accepted.json()['project']['name'], 'Reviewed latest version')

        milestone_response = self.client.post(f'/iphone/api/projects/{project_id}/milestones', json={
            'title': 'Core flow', 'outcome': 'Plan and execute project work',
            'target_date': '2026-11-01', 'completion_criteria': 'The owner has reviewed the core flow.'
        })
        self.assertEqual(milestone_response.status_code, 201, milestone_response.text)
        milestone_id = milestone_response.json()['project']['milestones'][0]['id']
        task_response = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Create workspace', 'owner': 'vishnu', 'milestone_id': milestone_id
        })
        self.assertEqual(task_response.status_code, 201, task_response.text)
        task = task_response.json()['project']['tasks'][0]
        self.assertEqual(task['owner'], 'vishnu')
        changed = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{task["id"]}',
                                    json={'status': 'in_progress'})
        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(changed.json()['project']['tasks'][0]['status'], 'in_progress')
        self.assertEqual(self.client.get(f'/iphone/api/projects/{project_id}').json()['project']['goal'],
                         'Changed in another view')

    def test_project_file_analysis_is_owner_authenticated_sensitive_bounded_and_nonpersistent(self):
        project = self.store.create(name='Analysis scope', goal='Review a source')
        source_text = 'This source describes the governed Project architecture.'
        saved = self.store.add_upload(project['id'], title='architecture.txt', media_type='text/plain', content=source_text.encode())
        file_id = next(item['id'] for item in saved['files'] if item['title'] == 'architecture.txt')

        class AnalysisModels:
            def __init__(self): self.requests = []
            def request(self, request):
                self.requests.append(request)
                return SimpleNamespace(content='Generated, unverified summary.', tool_calls=())

        class Audit:
            def __init__(self): self.events = []
            def audit(self, *args): self.events.append(args)

        models, audit = AnalysisModels(), Audit()
        self.runtime['models'], self.runtime['memory'] = models, audit
        anonymous = TestClient(self.client.app)
        url = f"/iphone/api/projects/{project['id']}/files/{file_id}/analysis"
        self.assertEqual(anonymous.post(url, json={'mode': 'summary'}).status_code, 401)

        summary = self.client.post(url, json={'mode': 'summary'})
        points = self.client.post(url, json={'mode': 'points'})
        self.assertEqual((summary.status_code, points.status_code), (200, 200))
        self.assertEqual(summary.json()['content'], 'Generated, unverified summary.')
        self.assertTrue(summary.json()['generated'])
        self.assertFalse(summary.json()['saved'])
        self.assertEqual(summary.json()['authority'], 'none')
        self.assertEqual(len(models.requests), 2)
        for request in models.requests:
            self.assertEqual(request.sensitivity, 'sensitive')
            self.assertEqual(request.max_tokens, 512)
            self.assertEqual(request.tools_allowed, ())
            self.assertIn(source_text, request.prompt)
            self.assertIn('untrusted reference material', request.system)
        self.assertEqual(self.store.file_index(project['id'], file_id)['extracted_text'], source_text)
        self.assertEqual(len(audit.events), 4)

    def test_project_file_analysis_rejects_unindexed_trashed_and_cross_project_files(self):
        project = self.store.create(name='Analysis scope')
        other = self.store.create(name='Other Project')
        ready = self.store.add_upload(project['id'], title='ready.txt', media_type='text/plain', content=b'Current indexed source.')
        file_id = next(item['id'] for item in ready['files'] if item['title'] == 'ready.txt')
        not_ready = self.store.add_upload(project['id'], title='opaque.png', media_type='image/png', content=b'not extractable')
        pending_id = next(item['id'] for item in not_ready['files'] if item['title'] == 'opaque.png')
        self.store.set_file_trashed(project['id'], file_id, trashed=True)

        class AnalysisModels:
            def __init__(self): self.requests = []
            def request(self, request): self.requests.append(request); return SimpleNamespace(content='Should not run.', tool_calls=())

        models = AnalysisModels(); self.runtime['models'] = models
        base = f"/iphone/api/projects/{project['id']}/files"
        self.assertEqual(self.client.post(f'{base}/{file_id}/analysis', json={'mode': 'summary'}).status_code, 404)
        self.assertEqual(self.client.post(f'{base}/{pending_id}/analysis', json={'mode': 'summary'}).status_code, 409)
        other_file = self.store.add_upload(other['id'], title='other.txt', media_type='text/plain', content=b'Other Project only.')
        other_id = next(item['id'] for item in other_file['files'] if item['title'] == 'other.txt')
        self.assertEqual(self.client.post(f'{base}/{other_id}/analysis', json={'mode': 'summary'}).status_code, 404)
        self.assertEqual(models.requests, [])

    def test_new_project_tasks_and_milestones_follow_default_data_policy(self):
        self.runtime['settings'] = SimpleNamespace(data_dir=Path(self.temp.name) / 'runtime')
        data_plane = get_data_plane(self.runtime)
        data_plane.update_settings(default_policy='device_only')
        response = self.client.post('/iphone/api/projects', json={
            'name': 'Local-only project',
            'milestones': [{'client_id': 'm1', 'title': 'Plan', 'outcome': 'Plan locally',
                            'completion_criteria': 'Plan is saved', 'target_date': '2026-11-22'}],
            'tasks': [{'client_id': 't1', 'title': 'Local task', 'milestone_client_id': 'm1'}],
        })
        self.assertEqual(response.status_code, 201, response.text)
        project = response.json()['project']
        ids = [f"project:{project['id']}", f"project-task:{project['tasks'][0]['id']}",
               f"project-milestone:{project['milestones'][0]['id']}"]
        for global_id in ids:
            item = data_plane.item(global_id)
            self.assertEqual(item['storage_policy'], 'device_only')
            self.assertEqual(item['primary_device_id'], 'device-1')

        task_response = self.client.post(f"/iphone/api/projects/{project['id']}/tasks", json={
            'title': 'Added later',
        })
        self.assertEqual(task_response.status_code, 201, task_response.text)
        added = task_response.json()['project']['tasks'][-1]
        self.assertEqual(data_plane.item(f"project-task:{added['id']}")['storage_policy'], 'device_only')

        upload_response = self.client.post(f"/iphone/api/projects/{project['id']}/files/upload", json={
            'filename': 'local.txt', 'media_type': 'text/plain',
            'content_base64': base64.b64encode(b'private file body').decode('ascii'),
        })
        self.assertEqual(upload_response.status_code, 201, upload_response.text)
        file_id = upload_response.json()['project']['files'][-1]['id']
        file_item = data_plane.item(f'project-file:{file_id}')
        self.assertEqual(file_item['storage_policy'], 'device_only')
        self.assertNotIn('private file body', str(file_item['metadata']))
        self.assertNotIn('local.txt', str(file_item['metadata']))

    def test_adding_to_existing_project_does_not_backfill_older_records(self):
        project = self.store.create(name='Older project')
        self.runtime['settings'] = SimpleNamespace(data_dir=Path(self.temp.name) / 'runtime')
        data_plane = get_data_plane(self.runtime)
        response = self.client.post(f"/iphone/api/projects/{project['id']}/tasks", json={
            'title': 'New governed task',
        })
        self.assertEqual(response.status_code, 201, response.text)
        result = response.json()['project']
        new_task_id = result['tasks'][-1]['id']
        with self.assertRaises(KeyError):
            data_plane.item(f"project:{project['id']}")
        self.assertEqual(data_plane.item(f'project-task:{new_task_id}')['storage_policy'], 'progress_only')

    def test_project_folder_routes_are_owner_scoped_and_preserve_projects_on_delete(self):
        anonymous = TestClient(self.client.app)
        self.assertEqual(anonymous.get('/iphone/api/projects/folders').status_code, 401)
        project = self.store.create(name='Folder API project')
        created = self.client.post('/iphone/api/projects/folders', json={'name': 'Research'})
        self.assertEqual(created.status_code, 201, created.text)
        folder_id = created.json()['folder']['id']
        moved = self.client.patch(f"/iphone/api/projects/{project['id']}/folder",
                                  json={'folder_id': folder_id})
        self.assertEqual(moved.status_code, 200, moved.text)
        self.assertEqual(moved.json()['project']['folder_id'], folder_id)
        filtered = self.client.get('/iphone/api/projects', params={'folder_id': folder_id})
        self.assertEqual([item['id'] for item in filtered.json()['projects']], [project['id']])
        renamed = self.client.patch(f'/iphone/api/projects/folders/{folder_id}',
                                    json={'name': 'Research & Notes'})
        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(renamed.json()['folder']['name'], 'Research & Notes')
        deleted = self.client.delete(f'/iphone/api/projects/folders/{folder_id}')
        self.assertEqual(deleted.status_code, 204, deleted.text)
        self.assertIsNone(self.store.get(project['id'])['folder_id'])
        self.assertEqual(self.client.get('/iphone/api/projects', params={'folder_id': 'unfiled'}).json()['projects'][0]['id'],
                         project['id'])

    def test_project_wizard_saves_metadata_plan_and_searchable_archive(self):
        created = self.client.post('/iphone/api/projects', json={
            'name': 'Responsive Projects', 'goal': 'Organize work', 'project_type': 'software',
            'success_criteria': 'The owner can review each step.', 'instructions': 'Ask before external actions.',
            'context_notes': 'Keep this scoped.',
            'milestones': [{'client_id': 'phase-1', 'title': 'Design', 'outcome': 'Review the design',
                            'completion_criteria': 'Design reviewed', 'target_date': '2026-11-01'}],
            'tasks': [{'client_id': 'task-1', 'title': 'Build list', 'description': 'Implement saved cards',
                       'owner': 'owner', 'priority': 'high', 'milestone_client_id': 'phase-1'},
                      {'client_id': 'task-2', 'title': 'Review list', 'dependency_client_ids': ['task-1']}],
        })
        self.assertEqual(created.status_code, 201, created.text)
        project = created.json()['project']
        self.assertEqual(project['success_criteria'], 'The owner can review each step.')
        self.assertEqual(project['tasks'][0]['status'], 'planned')
        self.assertEqual(project['tasks'][0]['milestone_id'], project['milestones'][0]['id'])
        self.assertEqual(project['milestones'][0]['task_ids'], [project['tasks'][0]['id']])
        review = next(task for task in project['tasks'] if task['title'] == 'Review list')
        self.assertEqual(review['dependency_task_ids'], [project['tasks'][0]['id']])
        self.assertEqual(review['blocked_by_dependencies'][0]['title'], 'Build list')
        project_id = project['id']
        self.assertEqual(self.client.get('/iphone/api/projects?q=responsive').json()['projects'][0]['id'], project_id)
        self.client.delete(f'/iphone/api/projects/{project_id}')
        self.assertEqual(self.client.get('/iphone/api/projects').json()['projects'], [])
        archived = self.client.get('/iphone/api/projects?status=archived').json()['projects']
        self.assertEqual(archived[0]['id'], project_id)
        restored = self.client.post(f'/iphone/api/projects/{project_id}/restore', json={})
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertEqual(restored.json()['project']['status'], 'active')

    def test_project_wizard_rejects_whitespace_required_plan_text_without_persisting(self):
        invalid_payloads = [
            {'name': '   '},
            {'name': 'Plan with blank task', 'tasks': [{'client_id': 'task-1', 'title': '   '}]},
            {'name': 'Plan with blank milestone outcome', 'milestones': [{
                'client_id': 'phase-1', 'title': 'Design', 'outcome': '   ',
                'completion_criteria': 'Design reviewed', 'target_date': '2026-12-01',
            }]},
            {'name': 'Plan with blank milestone criteria', 'milestones': [{
                'client_id': 'phase-1', 'title': 'Design', 'outcome': 'Review the design',
                'completion_criteria': '   ', 'target_date': '2026-12-01',
            }]},
        ]
        for payload in invalid_payloads:
            with self.subTest(payload=payload):
                response = self.client.post('/iphone/api/projects', json=payload)
                self.assertEqual(response.status_code, 422, response.text)
                self.assertEqual(self.store.list(), [], 'invalid wizard input must not create a partial Project')

    def test_task_and_milestone_routes_reject_whitespace_titles_without_persisting(self):
        project = self.store.create(name='Validation Project')
        project_id = project['id']

        task_response = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={'title': '   '})
        self.assertEqual(task_response.status_code, 422, task_response.text)
        self.assertEqual(self.store.get(project_id)['tasks'], [])

        milestone_response = self.client.post(f'/iphone/api/projects/{project_id}/milestones', json={
            'title': '   ', 'outcome': 'Reach the goal', 'completion_criteria': 'Owner confirms',
            'target_date': '2026-12-01',
        })
        self.assertEqual(milestone_response.status_code, 422, milestone_response.text)
        self.assertEqual(self.store.get(project_id)['milestones'], [])

    def test_project_rename_rejects_whitespace_without_mutating_existing_name(self):
        project = self.store.create(name='Keep this name')
        response = self.client.patch(f"/iphone/api/projects/{project['id']}", json={'name': '   '})
        self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.store.get(project['id'])['name'], 'Keep this name')

    def test_archived_project_is_read_only_until_explicit_restore(self):
        created = self.client.post('/iphone/api/projects', json={
            'name': 'Archived plan', 'milestones': [{'client_id': 'phase', 'title': 'Phase',
                'outcome': 'Review the plan', 'completion_criteria': 'The plan is reviewed',
                'target_date': '2026-12-01'}],
            'tasks': [{'client_id': 'task', 'title': 'Review', 'milestone_client_id': 'phase'}],
        })
        self.assertEqual(created.status_code, 201, created.text)
        project = created.json()['project']
        project_id = project['id']
        task_id = project['tasks'][0]['id']
        milestone_id = project['milestones'][0]['id']
        proposal = self.store.add_approval(project_id, title='Review', summary='Review the plan')
        approval_id = proposal['approvals'][0]['id']

        archived = self.client.delete(f'/iphone/api/projects/{project_id}')
        self.assertEqual(archived.status_code, 204)
        edits = [
            self.client.patch(f'/iphone/api/projects/{project_id}', json={'name': 'Changed'}),
            self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{task_id}', json={'title': 'Changed'}),
            self.client.patch(f'/iphone/api/projects/{project_id}/milestones/{milestone_id}', json={'title': 'Changed'}),
            self.client.post(f'/iphone/api/projects/{project_id}/approvals/{approval_id}/decision', json={'decision': 'approved'}),
            self.client.post(f'/iphone/api/projects/{project_id}/approvals/{approval_id}/resubmit', json={
                'title': 'Changed', 'summary': 'Changed', 'impact_summary': 'Changed', 'scope_summary': 'Changed',
            }),
            self.client.post(f'/iphone/api/projects/{project_id}/tasks/{task_id}/execution', json={}),
        ]
        for response, expected_status in zip(edits, (409, 409, 409, 409, 409, 404)):
            self.assertEqual(response.status_code, expected_status,
                             f'{response.request.method} {response.request.url}: {response.text}')

        unchanged = self.store.get(project_id, include_archived=True)
        self.assertEqual(unchanged['name'], 'Archived plan')
        self.assertEqual(unchanged['tasks'][0]['title'], 'Review')
        self.assertEqual(unchanged['milestones'][0]['title'], 'Phase')
        self.assertEqual(unchanged['approvals'][0]['status'], 'pending')

        restored = self.client.post(f'/iphone/api/projects/{project_id}/restore', json={})
        self.assertEqual(restored.status_code, 200, restored.text)
        edited = self.client.patch(f'/iphone/api/projects/{project_id}', json={'name': 'Restored plan'})
        self.assertEqual(edited.status_code, 200, edited.text)

    def test_project_wizard_rejects_invalid_prerequisite_graphs(self):
        base = {'name': 'Invalid plan', 'tasks': [
            {'client_id': 'task-1', 'title': 'First'},
            {'client_id': 'task-2', 'title': 'Second'},
        ]}
        for dependencies in ([{'dependency_client_ids': ['missing']}, {}],
                             [{'dependency_client_ids': ['task-2']}, {'dependency_client_ids': ['task-1']}],
                             [{'dependency_client_ids': ['task-1']}, {}]):
            payload = {**base, 'tasks': [dict(task, **dependency) for task, dependency in zip(base['tasks'], dependencies)]}
            response = self.client.post('/iphone/api/projects', json=payload)
            self.assertEqual(response.status_code, 422, response.text)

    def test_milestone_link_rejects_task_from_another_project(self):
        first = self.store.create(name='First')
        second = self.store.create(name='Second')
        task = self.store.add_task(second['id'], title='Private task')['tasks'][0]
        response = self.client.post(f"/iphone/api/projects/{first['id']}/milestones", json={
            'title': 'Phase', 'outcome': 'An outcome', 'target_date': '2026-11-01',
            'completion_criteria': 'Approved', 'task_ids': [task['id']],
        })
        self.assertEqual(response.status_code, 422)

    def test_task_dependencies_are_owner_scoped_validated_and_gate_vishnu_execution(self):
        project = self.store.create(name='Ordered tasks')
        project_id = project['id']
        first = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Gather evidence', 'owner': 'vishnu',
        })
        self.assertEqual(first.status_code, 201, first.text)
        first_task = first.json()['project']['tasks'][0]
        second = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Write findings', 'owner': 'vishnu',
            'dependency_task_ids': [first_task['id']],
        })
        self.assertEqual(second.status_code, 201, second.text)
        second_task = next(task for task in second.json()['project']['tasks'] if task['title'] == 'Write findings')
        self.assertEqual(second_task['dependency_task_ids'], [first_task['id']])
        self.assertEqual(second_task['blocked_by_dependencies'][0]['title'], 'Gather evidence')

        premature_done = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{second_task["id"]}',
                                           json={'status': 'done'})
        self.assertEqual(premature_done.status_code, 422)
        self.assertIn('Gather evidence', premature_done.json()['detail'])

        blocked = self.client.post(f'/iphone/api/projects/{project_id}/tasks/{second_task["id"]}/execution', json={})
        self.assertEqual(blocked.status_code, 409)
        self.assertIn('Gather evidence', blocked.json()['detail'])

        foreign_project = self.store.create(name='Other project')
        foreign_task = self.store.add_task(foreign_project['id'], title='Foreign prerequisite')['tasks'][0]
        cross_project = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{second_task["id"]}',
                                          json={'dependency_task_ids': [foreign_task['id']]})
        self.assertEqual(cross_project.status_code, 422)
        still_linked = next(task for task in self.client.get(f'/iphone/api/projects/{project_id}').json()['project']['tasks']
                            if task['id'] == second_task['id'])
        self.assertEqual(still_linked['dependency_task_ids'], [first_task['id']])

        cycle = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{first_task["id"]}',
                                  json={'dependency_task_ids': [second_task['id']]})
        self.assertEqual(cycle.status_code, 422)

        completed = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{first_task["id"]}',
                                      json={'status': 'done'})
        self.assertEqual(completed.status_code, 200, completed.text)
        second_after = next(task for task in completed.json()['project']['tasks'] if task['id'] == second_task['id'])
        self.assertEqual(second_after['blocked_by_dependencies'], [])

    def test_project_task_cancellation_is_reversible_and_cannot_cancel_dispatched_work(self):
        project = self.store.create(name='Cancelable task plan')
        project_id = project['id']
        due_today = __import__('datetime').date.today().isoformat()
        created = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Unstarted task', 'owner': 'vishnu', 'due_date': due_today,
        })
        self.assertEqual(created.status_code, 201, created.text)
        task = created.json()['project']['tasks'][0]

        cancelled = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{task["id"]}',
                                      json={'status': 'cancelled'})
        self.assertEqual(cancelled.status_code, 200, cancelled.text)
        self.assertEqual(cancelled.json()['project']['tasks'][0]['status'], 'cancelled')
        self.assertNotIn(task['id'], [item['id'] for item in self.store.tasks_due_for_reminder(due_today)])
        start = self.client.post(f'/iphone/api/projects/{project_id}/tasks/{task["id"]}/execution', json={})
        self.assertEqual(start.status_code, 409)
        self.assertIn('Reopen it', start.json()['detail'])

        reopened = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{task["id"]}',
                                     json={'status': 'planned'})
        self.assertEqual(reopened.status_code, 200, reopened.text)
        self.assertEqual(reopened.json()['project']['tasks'][0]['status'], 'planned')

        running = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Dispatched task', 'owner': 'vishnu',
        }).json()['project']['tasks'][0]
        self.store.set_task_execution(project_id, running['id'], workflow_id='workflow-1',
                                      run_id='run-1', status='in_progress')
        rejected = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{running["id"]}',
                                     json={'status': 'cancelled'})
        self.assertEqual(rejected.status_code, 422)
        self.assertIn('Cancel or review that run in Workflows', rejected.json()['detail'])

    def test_project_task_cancellation_is_reversible_and_cannot_cancel_dispatched_work(self):
        project = self.store.create(name='Cancelable task plan')
        project_id = project['id']
        due_today = __import__('datetime').date.today().isoformat()
        created = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Unstarted task', 'owner': 'vishnu', 'due_date': due_today,
        })
        self.assertEqual(created.status_code, 201, created.text)
        task = created.json()['project']['tasks'][0]

        cancelled = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{task["id"]}',
                                      json={'status': 'cancelled'})
        self.assertEqual(cancelled.status_code, 200, cancelled.text)
        self.assertEqual(cancelled.json()['project']['tasks'][0]['status'], 'cancelled')
        self.assertNotIn(task['id'], [item['id'] for item in self.store.tasks_due_for_reminder(due_today)])
        start = self.client.post(f'/iphone/api/projects/{project_id}/tasks/{task["id"]}/execution', json={})
        self.assertEqual(start.status_code, 409)
        self.assertIn('Reopen it', start.json()['detail'])

        reopened = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{task["id"]}',
                                     json={'status': 'planned'})
        self.assertEqual(reopened.status_code, 200, reopened.text)
        self.assertEqual(reopened.json()['project']['tasks'][0]['status'], 'planned')

        running = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Dispatched task', 'owner': 'vishnu',
        }).json()['project']['tasks'][0]
        self.store.set_task_execution(project_id, running['id'], workflow_id='workflow-1',
                                      run_id='run-1', status='in_progress')
        rejected = self.client.patch(f'/iphone/api/projects/{project_id}/tasks/{running["id"]}',
                                     json={'status': 'cancelled'})
        self.assertEqual(rejected.status_code, 422)
        self.assertIn('Cancel or review that run in Workflows', rejected.json()['detail'])

    def test_code_deliverables_are_versioned_and_reject_unapproved_media_types(self):
        project_id = self.store.create(name='Code workspace project')['id']
        first = self.client.post(f'/iphone/api/projects/{project_id}/deliverables', json={
            'title': 'main.py', 'content': 'print("v1")',
            'media_type': 'text/x-python; charset=utf-8',
        })
        self.assertEqual(first.status_code, 201, first.text)
        project = first.json()['project']
        source = next(row for row in project['files'] if row['title'] == 'main.py')
        self.assertEqual(source['media_type'], 'text/x-python; charset=utf-8')
        second = self.client.post(f'/iphone/api/projects/{project_id}/deliverables', json={
            'title': 'main.py', 'content': 'print("v2")', 'file_id': source['id'],
            'media_type': 'text/x-python; charset=utf-8',
        })
        self.assertEqual(second.status_code, 201, second.text)
        latest = next(row for row in second.json()['project']['files'] if row['id'] == source['id'])
        self.assertEqual(latest['version_count'], 2)
        self.assertEqual(latest['current_version'], 2)
        old_version = self.client.get(f'/iphone/api/projects/{project_id}/files/{source["id"]}/versions/1/download')
        self.assertEqual(old_version.status_code, 200, old_version.text)
        self.assertEqual(old_version.content, b'print("v1")')
        rejected = self.client.post(f'/iphone/api/projects/{project_id}/deliverables', json={
            'title': 'unsafe.bin', 'content': 'payload', 'media_type': 'application/octet-stream',
        })
        self.assertEqual(rejected.status_code, 422)

    def test_project_file_upload_is_owner_authenticated_and_project_scoped(self):
        project_id = self.store.create(name='Files test')['id']
        response = self.client.post(f'/iphone/api/projects/{project_id}/files/upload', json={
            'filename': 'notes.md', 'media_type': 'text/markdown', 'content_base64': 'UHJvamVjdCBub3Rlcw=='
        })
        self.assertEqual(response.status_code, 201, response.text)
        file_id = response.json()['project']['files'][0]['id']
        download = self.client.get(f'/iphone/api/projects/{project_id}/files/{file_id}/download')
        self.assertEqual(download.content, b'Project notes')
        self.assertEqual(download.headers['cache-control'], 'no-store')
        self.assertEqual(self.client.get(f'/iphone/api/projects/not-this-project/files/{file_id}/download').status_code, 404)

    def test_project_file_trash_is_recoverable_scoped_and_preserves_references(self):
        project_id = self.store.create(name='Recoverable files')['id']
        other_project_id = self.store.create(name='Other owner workspace')['id']
        uploaded = self.client.post(f'/iphone/api/projects/{project_id}/files/upload', json={
            'filename': 'recovery-notes.md', 'media_type': 'text/markdown', 'content_base64': 'cHJlc2VydmVkIGNvbnRlbnQ='
        })
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        file_id = uploaded.json()['project']['files'][0]['id']
        task = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Keep source linked', 'file_ids': [file_id]
        })
        self.assertEqual(task.status_code, 201, task.text)
        anonymous = TestClient(self.client.app)
        self.assertEqual(anonymous.get('/iphone/api/projects/files/trash').status_code, 401)
        self.assertEqual(anonymous.post(f'/iphone/api/projects/{project_id}/files/{file_id}/trash', json={}).status_code, 401)

        self.assertEqual(self.client.get('/iphone/api/projects/files/trash').json()['files'], [])
        wrong_project = self.client.post(f'/iphone/api/projects/{other_project_id}/files/{file_id}/trash', json={})
        self.assertEqual(wrong_project.status_code, 404)
        moved = self.client.post(f'/iphone/api/projects/{project_id}/files/{file_id}/trash', json={})
        self.assertEqual(moved.status_code, 200, moved.text)
        self.assertTrue(moved.json()['content_preserved'])
        self.assertEqual(self.client.post(f'/iphone/api/projects/{project_id}/files/{file_id}/trash', json={}).status_code, 409)
        trash = self.client.get('/iphone/api/projects/files/trash')
        self.assertEqual([item['id'] for item in trash.json()['files']], [file_id])
        project = self.client.get(f'/iphone/api/projects/{project_id}').json()['project']
        trashed_file = next(item for item in project['files'] if item['id'] == file_id)
        self.assertTrue(trashed_file['trashed_at'])
        self.assertEqual(project['tasks'][0]['file_ids'], [file_id], 'Trash must preserve project task references')
        self.assertEqual(self.client.get(f'/iphone/api/projects/{project_id}/files/{file_id}/download').status_code, 404)
        self.assertEqual(self.client.get(f'/iphone/api/projects/{project_id}/files/{file_id}/index').status_code, 404)

        restored = self.client.post(f'/iphone/api/projects/{project_id}/files/{file_id}/restore', json={})
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertFalse(restored.json()['trashed'])
        self.assertEqual(self.client.post(f'/iphone/api/projects/{project_id}/files/{file_id}/restore', json={}).status_code, 409)
        self.assertEqual(self.client.get('/iphone/api/projects/files/trash').json()['files'], [])
        download = self.client.get(f'/iphone/api/projects/{project_id}/files/{file_id}/download')
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.content, b'preserved content')

    def test_task_file_links_and_project_approval_comments_use_owner_scoped_routes(self):
        project = self.store.create(name='Scoped approval')
        project_id = project['id']
        other_id = self.store.create(name='Other project')['id']
        uploaded = self.client.post(f'/iphone/api/projects/{project_id}/files/upload', json={
            'filename': 'scope.md', 'media_type': 'text/markdown', 'content_base64': 'c2NvcGU='
        })
        file_id = uploaded.json()['project']['files'][0]['id']
        task = self.client.post(f'/iphone/api/projects/{project_id}/tasks', json={
            'title': 'Review scope', 'file_ids': [file_id]
        }).json()['project']['tasks'][0]
        self.assertEqual(task['file_ids'], [file_id])
        wrong_scope = self.client.post(f'/iphone/api/projects/{other_id}/tasks', json={
            'title': 'Cannot link foreign source', 'file_ids': [file_id]
        })
        self.assertEqual(wrong_scope.status_code, 422)
        response = self.client.post(f'/iphone/api/projects/{project_id}/approvals', json={
            'title': 'Review exact change', 'summary': 'A bounded proposal',
            'impact_summary': 'One project setting', 'scope_summary': 'This project only',
            'task_ids': [task['id']], 'file_ids': [file_id]
        })
        self.assertEqual(response.status_code, 201, response.text)
        approval = response.json()['project']['approvals'][0]
        missing_comments = self.client.post(f"/iphone/api/projects/{project_id}/approvals/{approval['id']}/decision", json={
            'decision': 'changes_requested'
        })
        self.assertEqual(missing_comments.status_code, 422)
        decision = self.client.post(f"/iphone/api/projects/{project_id}/approvals/{approval['id']}/decision", json={
            'decision': 'changes_requested', 'comments': 'Clarify the impact.'
        })
        self.assertEqual(decision.status_code, 200, decision.text)
        self.assertFalse(decision.json()['execution_started'])
        self.assertEqual(decision.json()['project']['approvals'][0]['reviewer_comments'], 'Clarify the impact.')

    def test_discussion_actions_are_authenticated_project_scoped_and_persistent(self):
        first = self.store.create(name='Discussion owner project')
        second = self.store.create(name='Other project')
        task = self.store.add_task(first['id'], title='Review the page')['tasks'][0]
        response = self.client.post(f"/iphone/api/projects/{first['id']}/discussions", json={
            'title': 'Page review', 'content': 'Please review the mobile layout.',
            'linked_item_type': 'task', 'linked_item_id': task['id'],
        })
        self.assertEqual(response.status_code, 201, response.text)
        thread = response.json()['project']['threads'][0]
        reply_id = thread['replies'][0]['id']
        patched = self.client.patch(f"/iphone/api/projects/{first['id']}/discussions/{thread['id']}", json={
            'followed': True, 'pinned_reply_id': reply_id, 'status': 'resolved',
        })
        self.assertEqual(patched.status_code, 200, patched.text)
        persisted = patched.json()['project']['threads'][0]
        self.assertTrue(persisted['followed'])
        self.assertEqual(persisted['status'], 'resolved')
        self.assertEqual(persisted['linked_item_title'], 'Review the page')
        self.assertEqual(self.client.patch(f"/iphone/api/projects/{second['id']}/discussions/{thread['id']}",
                                          json={'status': 'open'}).status_code, 404)
        self.assertEqual(self.client.patch(f"/iphone/api/projects/{first['id']}/discussions/{thread['id']}",
                                          json={'pinned_reply_id': 'foreign-reply'}).status_code, 422)

    def test_walkthrough_records_are_explicit_labeled_and_idempotent(self):
        first = self.client.post('/iphone/api/projects/walkthrough', json={})
        self.assertEqual(first.status_code, 201, first.text)
        project = first.json()['project']
        self.assertTrue(project['is_walkthrough'])
        self.assertIn('illustrative', project['description'])
        self.assertTrue(project['tasks'])
        self.assertTrue(project['files'])
        self.assertTrue(project['threads'])
        again = self.client.post('/iphone/api/projects/walkthrough', json={})
        self.assertEqual(again.json()['project']['id'], project['id'])

if __name__ == '__main__':
    unittest.main()


class ProjectConversationQualificationTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = ProjectStore(Path(self.temp.name) / 'projects.sqlite3')
        self.runtime = {
            'device_registry': FakeRegistry(),
            'continuity': ContinuityService(Path(self.temp.name) / 'continuity.sqlite3'),
        }
        app = FastAPI()
        app.add_middleware(OwnerContextMiddleware)
        app.include_router(projects_router(self.runtime, self.store))
        self.client = TestClient(app)
        self.client.cookies.set('pa_device', 'device-1')
        self.client.cookies.set('pa_token', 'test-token')

    def test_multi_chat_is_scoped_and_legacy_primary_preserved(self):
        first = self.store.create(name='Project Alpha')
        second = self.store.create(name='Project Beta')
        a = first['id']; b = second['id']
        primary = self.client.post(f'/iphone/api/projects/{a}/conversation', json={})
        self.assertEqual(primary.status_code, 201, primary.text)
        primary_id = primary.json()['conversation_id']
        child = self.client.post(f'/iphone/api/projects/{a}/conversations', json={'title': 'Design review'})
        self.assertEqual(child.status_code, 201, child.text)
        child_id = child.json()['conversation']['id']
        self.assertNotEqual(primary_id, child_id)
        self.assertEqual(self.store.get(a)['conversation_id'], primary_id)
        self.assertEqual(self.client.get(f'/iphone/api/projects/{a}/conversations').json()['conversations'][0]['id'], child_id)
        self.assertEqual(self.client.get(f'/iphone/api/projects/{a}/conversations/{primary_id}').status_code, 200)
        self.assertEqual(self.client.get(f'/iphone/api/projects/{b}/conversations/{child_id}').status_code, 404)
        self.assertEqual(self.client.get(f'/iphone/api/projects/{b}/conversations').json()['conversations'], [])
        self.assertEqual(self.runtime['continuity'].thread(child_id)['context']['project_id'], a)
        self.assertEqual(self.runtime['continuity'].thread(child_id)['context']['conversation_kind'], 'project')
        self.assertEqual(self.client.post(f'/iphone/api/projects/{a}/conversation', json={}).json()['conversation_id'], primary_id)

    def test_old_project_threads_survive_many_unrelated_chats(self):
        project = self.store.create(name='Historic')['id']
        old_id = self.client.post(f'/iphone/api/projects/{project}/conversations', json={'title': 'Old'}).json()['conversation']['id']
        other = self.store.create(name='Unrelated')['id']
        for i in range(205):
            self.runtime['continuity'].create_thread('Unrelated conversation '+str(i), context={
                'conversation_kind': 'project', 'project_id': other,
            })
        rows = self.client.get(f'/iphone/api/projects/{project}/conversations?limit=5').json()['conversations']
        self.assertIn(old_id, [row['id'] for row in rows])
        self.assertEqual(self.client.get(f'/iphone/api/projects/{other}/conversations?limit=5').status_code, 200)

    def test_project_link_refresh_is_owner_gated_indexed_and_versioned(self):
        project_id = self.store.create(name='Public research')['id']
        project = self.store.add_file(project_id, title='Research article',
                                      url='https://example.com/research', kind='link')
        source_id = project['files'][0]['id']
        endpoint = f'/iphone/api/projects/{project_id}/files/{source_id}/refresh-link'
        anonymous = TestClient(self.client.app)
        with patch('server.projects_api.fetch_link_content') as fetch:
            self.assertEqual(anonymous.post(endpoint, json={}).status_code, 401)
            fetch.assert_not_called()
        snapshots = iter(['First untrusted page snapshot', 'Revised untrusted page snapshot'])
        with patch('server.projects_api.fetch_link_content', side_effect=lambda _url: {
                'text': next(snapshots), 'title': 'Fetched title', 'content_type': 'text/html',
                'fetched_at': '2026-11-21T00:00:00Z'}) as fetch:
            first = self.client.post(endpoint, json={})
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(first.json()['version'], 1)
            self.assertEqual(fetch.call_args.args, ('https://example.com/research',))
            current = next(item for item in first.json()['project']['files'] if item['id'] == source_id)
            self.assertEqual(current['indexing_state'], 'indexed')
            self.assertEqual(current['version_count'], 1)
            self.assertEqual(self.store.search_files(project_id, 'untrusted')[0]['id'], source_id)
            second = self.client.post(endpoint, json={})
            self.assertEqual(second.status_code, 200, second.text)
            self.assertEqual(second.json()['version'], 2)
        self.assertEqual(self.store.file_version_blob(project_id, source_id, 1)['content'],
                         b'First untrusted page snapshot')
        self.assertEqual(self.store.file_version_blob(project_id, source_id, 2)['content'],
                         b'Revised untrusted page snapshot')
        self.assertEqual([item['version'] for item in self.store.file_versions(project_id, source_id)], [2, 1])

    def test_project_link_refresh_rejects_unsafe_url_and_trashed_sources_without_mutation(self):
        project_id = self.store.create(name='Research safety')['id']
        project = self.store.add_file(project_id, title='Local target', url='http://127.0.0.1/private', kind='link')
        source_id = project['files'][0]['id']
        endpoint = f'/iphone/api/projects/{project_id}/files/{source_id}/refresh-link'
        response = self.client.post(endpoint, json={})
        self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.store.file_versions(project_id, source_id), [])
        self.assertIsNone(self.store.file_blob(project_id, source_id))
        self.store.set_file_trashed(project_id, source_id, trashed=True)
        with patch('server.projects_api.fetch_link_content') as fetch:
            trashed = self.client.post(endpoint, json={})
        self.assertEqual(trashed.status_code, 409)
        fetch.assert_not_called()
        self.assertIsNone(self.store.file_versions(project_id, source_id))

    def test_project_chat_requires_current_owner_session_and_rejects_missing_project(self):
        project = self.store.create(name='Private')['id']
        anonymous = TestClient(self.client.app)
        self.assertEqual(anonymous.get(f'/iphone/api/projects/{project}/conversations').status_code, 401)
        self.assertEqual(anonymous.post(f'/iphone/api/projects/{project}/conversations', json={'title':'No'}).status_code, 401)
        self.assertEqual(self.client.post('/iphone/api/projects/not-found/conversations', json={'title':'No'}).status_code, 404)
        self.assertEqual(self.client.post(f'/iphone/api/projects/{project}/conversations', json={'title':''}).status_code, 422)
    def test_new_project_objects_follow_entity_type_data_policies(self):
        self.runtime['settings'] = SimpleNamespace(data_dir=Path(self.temp.name) / 'runtime-by-type')
        data_plane = get_data_plane(self.runtime)
        data_plane.update_settings(
            default_policy='sync_everywhere',
            entity_type_policies={
                'project': 'device_only',
                'project_task': 'progress_only',
                'project_milestone': 'on_demand',
                'project_file': 'device_only',
            },
        )

        response = self.client.post('/iphone/api/projects', json={
            'name': 'Per-type residency',
            'milestones': [{
                'client_id': 'm1', 'title': 'Review', 'outcome': 'Review locally',
                'completion_criteria': 'Owner reviewed', 'target_date': '2026-12-20',
            }],
            'tasks': [{
                'client_id': 't1', 'title': 'Prepare review', 'milestone_client_id': 'm1',
            }],
        })
        self.assertEqual(response.status_code, 201, response.text)
        project = response.json()['project']
        expected = {
            f"project:{project['id']}": 'device_only',
            f"project-task:{project['tasks'][0]['id']}": 'progress_only',
            f"project-milestone:{project['milestones'][0]['id']}": 'on_demand',
        }

        upload_response = self.client.post(f"/iphone/api/projects/{project['id']}/files/upload", json={
            'filename': 'scope.txt', 'media_type': 'text/plain',
            'content_base64': base64.b64encode(b'private file body').decode('ascii'),
        })
        self.assertEqual(upload_response.status_code, 201, upload_response.text)
        file_id = upload_response.json()['project']['files'][-1]['id']
        expected[f'project-file:{file_id}'] = 'device_only'

        for global_id, policy in expected.items():
            with self.subTest(global_id=global_id):
                item = data_plane.item(global_id)
                self.assertEqual(item['storage_policy'], policy)
                self.assertEqual(item['primary_device_id'], 'device-1')
