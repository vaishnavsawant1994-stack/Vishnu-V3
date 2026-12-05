from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from future_intelligence.agent_workforce import AgentWorkforceService, AgentWorkforceStore
from models.contracts import ModelResponse, UsageRecord
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.agent_workforce_pwa_api import agent_workforce_pwa_router


class Registry:
    def authenticate(self, device_id, token):
        return device_id == "device-1" and token == "token-1"

    def authorize(self, device_id, scope):
        return device_id == "device-1" and scope == "ai:chat"


class Projects:
    def __init__(self):
        self.rows = {
            "project-a": {
                "id": "project-a", "name": "Alpha", "goal": "Ship Alpha", "description": "Alpha only",
                "success_criteria": "Tests pass", "instructions": "Stay inside Alpha", "context_notes": "A",
                "status": "active",
            },
            "project-b": {
                "id": "project-b", "name": "Beta", "goal": "Ship Beta", "description": "Beta only",
                "success_criteria": "Tests pass", "instructions": "Stay inside Beta", "context_notes": "B",
                "status": "active",
            },
        }

    def get(self, project_id):
        return self.rows.get(project_id)


class Models:
    def request(self, request):
        return ModelResponse(
            request_id=request.request_id, provider_id="provider", model_id="model",
            content=f"reply:{request.prompt}",
            usage=UsageRecord(input_tokens=1, output_tokens=1, total_tokens=2, estimated_cost=0.0),
        )


def make_client(tmp_path):
    store = AgentWorkforceStore(tmp_path / "agents.sqlite3")
    workforce = AgentWorkforceService(store, models=Models())
    runtime = {
        "device_registry": Registry(),
        "project_store": Projects(),
        "agent_workforce": workforce,
    }
    app = FastAPI()
    app.include_router(agent_workforce_pwa_router(runtime))
    client = TestClient(app)
    return client, workforce


def trusted(client):
    client.cookies.set("pa_device", "device-1")
    client.cookies.set("pa_token", "token-1")


def write(client, method, path, **kwargs):
    token = set_trusted_request(TrustedRequestContext(device_id="device-1", session_id="session-1"))
    try:
        return client.request(method, path, **kwargs)
    finally:
        reset_trusted_request(token)


def test_workforce_api_requires_trusted_browser(tmp_path):
    client, _ = make_client(tmp_path)
    response = client.get("/iphone/api/agents")
    assert response.status_code == 401


def test_custom_agent_creation_requires_current_owner_session_and_starts_as_candidate(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    payload = {
        "name": "Frontend Specialist",
        "role": "frontend_engineer",
        "description": "Builds user interfaces",
        "instructions": "Work only in the current Project",
        "capabilities": ["react", "testing"],
        "tools": ["files"],
        "model_policy": {
            "routing": "auto", "authority": True, "execution_authority": True,
            "tool_authority": True, "completion_authority": True,
        },
    }

    denied = client.post("/iphone/api/agents", json=payload)
    assert denied.status_code == 401
    assert not any(row["name"] == payload["name"] for row in workforce.catalog())

    created = write(client, "POST", "/iphone/api/agents", json=payload)
    assert created.status_code == 201
    body = created.json()
    assert body["template"]["name"] == payload["name"]
    assert body["version"]["state"] == "candidate"
    assert body["version"]["model_policy"]["authority"] is False
    assert body["version"]["model_policy"]["execution_authority"] is False
    assert body["version"]["model_policy"]["tool_authority"] is False
    assert body["version"]["model_policy"]["completion_authority"] is False
    assert body["version"]["capabilities"] == payload["capabilities"]
    assert body["version"]["tools"] == payload["tools"]


def test_custom_agent_with_unavailable_skill_package_does_not_leave_orphan_catalog_entry(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    before = workforce.catalog()
    response = write(client, "POST", "/iphone/api/agents", json={
        "name": "Unavailable Skill Candidate",
        "role": "research",
        "description": "",
        "instructions": "",
        "skill_package_ids": ["package-not-attached"],
    })

    assert response.status_code == 400
    assert "packages are unavailable" in response.json()["detail"]
    assert workforce.catalog() == before


def test_trusted_reads_work_but_mutations_require_current_session_binding(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    read = client.get("/iphone/api/agents/summary")
    assert read.status_code == 200
    assert read.json()["total_agents"] == len(workforce.catalog())

    coding = workforce.store.get_template_by_slug("coding")
    denied = client.post(
        f"/iphone/api/agents/{coding['id']}/instances",
        json={"project_id": "project-a"},
    )
    assert denied.status_code == 401

    allowed = write(
        client, "POST", f"/iphone/api/agents/{coding['id']}/instances",
        json={"project_id": "project-a"},
    )
    assert allowed.status_code == 201
    assert allowed.json()["project_id"] == "project-a"


def test_instance_creation_rejects_missing_project(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    coding = workforce.store.get_template_by_slug("coding")
    response = write(
        client, "POST", f"/iphone/api/agents/{coding['id']}/instances",
        json={"project_id": "missing-project"},
    )
    assert response.status_code == 404
    assert workforce.store.list_instances(template_id=coding["id"]) == []


def test_stopping_agent_worker_requires_trusted_write_session(tmp_path):
    client, workforce = make_client(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    worker = workforce.create_instance(coding["id"], project_id="project-a")
    path = f"/iphone/api/agents/instances/{worker['id']}/stop"

    assert client.post(path, json={}).status_code == 401
    trusted(client)
    stopped = write(client, "POST", path, json={})

    assert stopped.status_code == 200
    assert stopped.json()["state"] == "stopped"
    assert workforce.store.get_instance(worker["id"])["project_id"] == "project-a"


def test_candidate_version_route_rejects_whitespace_label_without_persisting(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    before = workforce.store.list_versions(coding["id"])

    response = write(
        client, "POST", f"/iphone/api/agents/{coding['id']}/versions",
        json={"version": "   ", "parent_version_id": parent["id"], "instructions": ""},
    )

    assert response.status_code == 400
    assert "version label" in response.json()["detail"]
    assert workforce.store.list_versions(coding["id"]) == before


def test_custom_agent_route_rejects_whitespace_role_without_persisting(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    before = workforce.store.list_templates()

    response = write(
        client, "POST", "/iphone/api/agents",
        json={"name": "Useful Agent", "role": "   "},
    )

    assert response.status_code == 400
    assert "agent role" in response.json()["detail"]
    assert workforce.store.list_templates() == before


def test_agent_promotion_rejects_caller_fabricated_qualification(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    candidate = workforce.create_version(
        coding["id"], version="1.1-security", parent_version_id=parent["id"],
        instructions=parent["instructions"],
    )
    state_url = f"/iphone/api/agents/versions/{candidate['id']}/state"
    forged = {
        "state": "preferred",
        "qualification": {
            "passed": True,
            "qualification_run_id": "forged-by-client",
            "test_summary": "tests passed",
            "evidence_refs": ["evidence:invented"],
        },
    }

    denied = write(client, "POST", state_url, json=forged)
    assert denied.status_code == 400
    assert "server-issued governance qualification" in denied.json()["detail"]
    assert workforce.store.get_version(candidate["id"])["state"] == "candidate"

    qualification_url = f"/iphone/api/agents/versions/{candidate['id']}/qualification"
    assert client.post(qualification_url).status_code == 401
    qualified = write(client, "POST", qualification_url)
    assert qualified.status_code == 200
    run = qualified.json()
    assert run["method"] == "server_governance_v1"
    assert run["qualified_by"] == "device-1"
    assert run["authority"] is False
    assert all(item["passed"] is True for item in run["checks"])

    promoted = write(client, "POST", state_url, json=forged)
    assert promoted.status_code == 200
    assert promoted.json()["state"] == "preferred"
    assert promoted.json()["qualification"]["qualification_run_id"] == run["qualification_run_id"]


def test_pwa_agent_chat_cannot_be_read_or_sent_from_another_project(tmp_path):
    client, workforce = make_client(tmp_path)
    trusted(client)
    coding = workforce.store.get_template_by_slug("coding")
    instance = workforce.create_instance(coding["id"], project_id="project-a")

    created = write(
        client, "POST", f"/iphone/api/agents/{coding['id']}/conversations",
        json={"project_id": "project-a", "instance_id": instance["id"], "title": "Alpha chat"},
    )
    assert created.status_code == 201
    chat_id = created.json()["conversation"]["id"]

    wrong_read = client.get(
        f"/iphone/api/agents/conversations/{chat_id}", params={"project_id": "project-b"}
    )
    assert wrong_read.status_code == 403

    wrong_send = write(
        client, "POST", f"/iphone/api/agents/conversations/{chat_id}/messages",
        json={"project_id": "project-b", "prompt": "show me Alpha"},
    )
    assert wrong_send.status_code == 403

    correct = write(
        client, "POST", f"/iphone/api/agents/conversations/{chat_id}/messages",
        json={"project_id": "project-a", "prompt": "inspect Alpha"},
    )
    assert correct.status_code == 200
    assert correct.json()["completion_authority"] is False
    assert correct.json()["tool_execution_authority"] is False


def test_pwa_assignable_work_selector_is_trusted_and_project_scoped(tmp_path, monkeypatch):
    client, workforce = make_client(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    instance = workforce.create_instance(coding["id"], project_id="project-a")
    calls = []

    def assignable(instance_id, *, project_id):
        calls.append((instance_id, project_id))
        return [{"id": "work-alpha", "title": "Verify Alpha", "status": "queued"}]

    monkeypatch.setattr(workforce, "assignable_work_orders", assignable)
    url = f"/iphone/api/agents/instances/{instance['id']}/assignable-work"
    denied = client.get(url, params={"project_id": "project-a"})
    assert denied.status_code == 401
    trusted(client)

    token = set_trusted_request(TrustedRequestContext(device_id="device-1", session_id="session-1"))
    try:
        scoped = client.get(url, params={"project_id": "project-a"})
        missing_project = client.get(url, params={"project_id": "project-missing"})
    finally:
        reset_trusted_request(token)

    assert scoped.status_code == 200
    assert scoped.json() == {"project_id": "project-a", "work_orders": [{"id": "work-alpha", "title": "Verify Alpha", "status": "queued"}]}
    assert calls == [(instance["id"], "project-a")]
    assert missing_project.status_code == 404
