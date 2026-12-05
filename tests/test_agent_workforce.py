from __future__ import annotations

from types import SimpleNamespace
import sqlite3

import pytest

from future_intelligence.agent_workforce import AgentWorkforceService, AgentWorkforceStore


def service(tmp_path, **kwargs):
    store = AgentWorkforceStore(tmp_path / "agents.sqlite3")
    return AgentWorkforceService(store, **kwargs)


def test_core_agents_seed_once_and_summary_is_real(tmp_path):
    workforce = service(tmp_path)
    first = workforce.catalog()
    second = AgentWorkforceService(workforce.store).catalog()
    assert len(first) >= 10
    assert len(second) == len(first)
    assert workforce.summary()["total_agents"] == len(first)
    assert workforce.summary()["total_instances"] == 0
    assert workforce.summary()["success_rate"] is None


def test_runtime_instance_is_project_scoped_and_cannot_cross_assign(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    worker = workforce.create_instance(coding["id"], project_id="project-a")
    with pytest.raises(PermissionError):
        workforce.store.assign(worker["id"], project_id="project-b", work_order_id="work-b")
    assignment = workforce.store.assign(worker["id"], project_id="project-a", work_order_id="work-a")
    assert assignment["project_id"] == "project-a"
    assert workforce.store.get_instance(worker["id"])["current_work_order_id"] == "work-a"


def test_same_agent_type_can_have_many_isolated_instances_across_projects(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    a = [workforce.create_instance(coding["id"], project_id="a") for _ in range(4)]
    b = [workforce.create_instance(coding["id"], project_id="b") for _ in range(3)]
    assert len(workforce.store.list_instances(template_id=coding["id"], project_id="a")) == 4
    assert len(workforce.store.list_instances(template_id=coding["id"], project_id="b")) == 3
    assert {row["project_id"] for row in a} == {"a"}
    assert {row["project_id"] for row in b} == {"b"}


def test_idle_agent_instance_can_be_stopped_idempotently_without_deleting_history(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    worker = workforce.create_instance(coding["id"], project_id="project-a")

    stopped = workforce.stop_instance(worker["id"])
    repeated = workforce.stop_instance(worker["id"])

    assert stopped["state"] == "stopped"
    assert repeated["id"] == worker["id"]
    assert repeated["state"] == "stopped"
    assert workforce.store.get_instance(worker["id"])["project_id"] == "project-a"
    assert workforce.store.get_instance(worker["id"])["version_id"] == worker["version_id"]


def test_idle_agent_instance_pause_and_resume_do_not_start_canonical_work(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    worker = workforce.create_instance(coding["id"], project_id="project-a")

    paused = workforce.pause_instance(worker["id"])
    resumed = workforce.resume_instance(worker["id"])

    assert paused["state"] == "paused"
    assert paused["current_work_order_id"] is None
    assert resumed["state"] == "idle"
    assert resumed["current_work_order_id"] is None


def test_agent_instance_cannot_be_stopped_while_canonical_work_is_assigned(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    worker = workforce.create_instance(coding["id"], project_id="project-a")
    workforce.store.assign(worker["id"], project_id="project-a", work_order_id="work-a")

    with pytest.raises(RuntimeError, match="canonical WorkOrder"):
        workforce.stop_instance(worker["id"])
    with pytest.raises(RuntimeError, match="canonical WorkOrder"):
        workforce.pause_instance(worker["id"])
    with pytest.raises(RuntimeError, match="paused worker"):
        workforce.resume_instance(worker["id"])

    current = workforce.store.get_instance(worker["id"])
    assert current["state"] == "assigned"
    assert current["current_work_order_id"] == "work-a"


def test_last_project_manager_instance_cannot_be_stopped(tmp_path):
    workforce = service(tmp_path)
    manager = workforce.ensure_project_manager("project-a")

    with pytest.raises(RuntimeError, match="team anchor"):
        workforce.stop_instance(manager["id"])
    with pytest.raises(RuntimeError, match="team anchor"):
        workforce.pause_instance(manager["id"])

    assert workforce.store.get_instance(manager["id"])["state"] == "idle"


def test_team_creation_adds_project_manager_and_requested_specialists(tmp_path):
    workforce = service(tmp_path)
    team = workforce.create_team("p1", {"coding": 3, "research": 2, "reviewer": 1})
    roles = [row["role"] for row in team["members"]]
    assert roles.count("project_manager") == 1
    assert roles.count("coding") == 3
    assert roles.count("research") == 2
    assert roles.count("reviewer") == 1
    assert {row["project_id"] for row in team["members"]} == {"p1"}


def test_team_rebuild_never_duplicates_project_manager_even_if_requested(tmp_path):
    workforce = service(tmp_path)
    workforce.ensure_project_manager("p1")
    workforce.create_team("p1", {"project-manager": 9, "coding": 1})
    workforce.create_team("p1", {"project-manager": 2, "research": 1})
    team = workforce.project_team("p1")
    assert len([row for row in team if row["is_manager"]]) == 1
    roles = [row["role"] for row in team]
    assert roles.count("project_manager") == 1
    assert roles.count("coding") == 1
    assert roles.count("research") == 1


def test_ensure_project_manager_is_idempotent(tmp_path):
    workforce = service(tmp_path)
    first = workforce.ensure_project_manager("p1")
    second = workforce.ensure_project_manager("p1")
    team = workforce.project_team("p1")
    assert first["id"] == second["instance_id"]
    assert len([row for row in team if row["is_manager"]]) == 1


def test_versions_coexist_and_preferred_promotion_requires_real_qualification(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    v1 = workforce.store.preferred_version(coding["id"])
    v11 = workforce.create_version(
        coding["id"], version="1.1", parent_version_id=v1["id"],
        instructions=v1["instructions"] + "\nUse test-first repair when practical.",
    )
    with pytest.raises(ValueError, match="server-issued governance qualification"):
        workforce.promote_version(v11["id"], state="preferred")
    run = workforce.qualify_version(v11["id"], qualified_by="test-owner")
    assert run["method"] == "server_governance_v1"
    assert run["authority"] is False
    promoted = workforce.promote_version(v11["id"], state="preferred")
    versions = workforce.store.list_versions(coding["id"])
    assert promoted["state"] == "preferred"
    assert promoted["qualification"]["authority"] is False
    assert promoted["qualification"]["qualification_run_id"] == run["qualification_run_id"]
    assert {row["version"] for row in versions} >= {"1.0", "1.1"}
    assert workforce.store.get_version(v1["id"])["state"] == "stable"


@pytest.mark.parametrize("invalid_version", ["   ", "1.2\nunsafe", "v" * 81])
def test_agent_version_labels_are_validated_before_persistence(tmp_path, invalid_version):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    before = workforce.store.list_versions(coding["id"])

    with pytest.raises(ValueError, match="version label"):
        workforce.create_version(
            coding["id"], version=invalid_version, parent_version_id=parent["id"],
            instructions=parent["instructions"],
        )

    assert workforce.store.list_versions(coding["id"]) == before


def test_agent_version_duplicate_check_uses_trimmed_label(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    workforce.create_version(
        coding["id"], version="1.1", parent_version_id=parent["id"],
        instructions=parent["instructions"],
    )

    with pytest.raises(ValueError, match="already exists"):
        workforce.create_version(
            coding["id"], version=" 1.1 ", parent_version_id=parent["id"],
            instructions=parent["instructions"],
        )


@pytest.mark.parametrize(
    ("name", "role"),
    [("   ", "designer"), ("Valid name", "  "), ("Agent\nName", "designer")],
)
def test_custom_agent_name_and_role_must_be_printable_before_persistence(tmp_path, name, role):
    workforce = service(tmp_path)
    before = workforce.store.list_templates()

    with pytest.raises(ValueError, match="agent (name|role)"):
        workforce.create_custom_agent(
            name=name, role=role, description="", instructions="",
        )

    assert workforce.store.list_templates() == before


def test_experimental_agent_version_can_return_to_candidate_without_qualification(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    candidate = workforce.create_version(
        coding["id"], version="1.1-experimental", parent_version_id=parent["id"],
        instructions=parent["instructions"],
    )

    experimental = workforce.promote_version(candidate["id"], state="experimental")
    returned = workforce.promote_version(candidate["id"], state="candidate")

    assert experimental["state"] == "experimental"
    assert returned["state"] == "candidate"
    assert returned["qualification"]["requires_qualification"] is True
    assert returned["qualification"]["authority"] is False


def test_governance_qualification_is_bound_to_exact_version_and_rejects_authority(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    candidate = workforce.create_version(
        coding["id"], version="1.1-bound", parent_version_id=parent["id"],
        instructions=parent["instructions"],
    )
    run = workforce.qualify_version(candidate["id"], qualified_by="test-owner")
    assert run["version_fingerprint"]
    assert workforce.promote_version(candidate["id"], state="stable")["state"] == "stable"

    unsafe = workforce.create_version(
        coding["id"], version="1.2-authority", parent_version_id=parent["id"],
        instructions=parent["instructions"], model_policy={"routing": "auto", "authority": True},
    )
    with pytest.raises(ValueError, match="execution_authority_off"):
        workforce.qualify_version(unsafe["id"], qualified_by="test-owner")

    with workforce.store.lock, workforce.store.connection:
        workforce.store.connection.execute(
            "UPDATE agent_versions SET instructions=? WHERE id=?",
            ("Changed after qualification", candidate["id"]),
        )
    with pytest.raises(ValueError, match="server-issued governance qualification"):
        workforce.promote_version(candidate["id"], state="preferred")


def test_agent_versions_can_pin_only_verified_declarative_lab_packages(tmp_path):
    package = {
        "id": "package_verified_1", "status": "verified", "raw_code_present": False,
        "blueprint": {"id": "blueprint_1", "name": "Read status", "steps": [{"action": "read_status"}]},
    }
    workforce = service(
        tmp_path,
        skill_package_provider=lambda package_id: {"id": package_id, "kind": "skill_package", "payload": package}
        if package_id == package["id"] else None,
    )
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    candidate = workforce.create_version(
        coding["id"], version="1.1", parent_version_id=parent["id"],
        instructions=parent["instructions"], skill_package_ids=[package["id"]],
    )
    assert candidate["skill_package_ids"] == [package["id"]]

    inherited = workforce.create_version(
        coding["id"], version="1.2", parent_version_id=candidate["id"], instructions="",
    )
    assert inherited["skill_package_ids"] == [package["id"]]

    with pytest.raises(ValueError, match="verified Intelligence Lab skill package not found"):
        workforce.create_version(
            coding["id"], version="1.3", parent_version_id=parent["id"],
            instructions="", skill_package_ids=["missing"],
        )


def test_skill_package_assignment_is_unavailable_when_lab_is_not_attached(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    parent = workforce.store.preferred_version(coding["id"])
    with pytest.raises(ValueError, match="packages are unavailable"):
        workforce.create_version(
            coding["id"], version="1.1", parent_version_id=parent["id"],
            instructions="", skill_package_ids=["package_verified_1"],
        )


def test_custom_agent_rejects_unavailable_skill_package_before_creating_template(tmp_path):
    workforce = service(tmp_path)
    before = workforce.store.list_templates()

    with pytest.raises(ValueError, match="packages are unavailable"):
        workforce.create_custom_agent(
            name="Agent With Unavailable Skill",
            role="research",
            description="",
            instructions="",
            skill_package_ids=["package-not-attached"],
        )

    assert workforce.store.list_templates() == before


def test_custom_agent_and_initial_candidate_commit_or_rollback_together(tmp_path):
    workforce = service(tmp_path)
    before = workforce.store.list_templates()
    with workforce.store.lock, workforce.store.connection:
        workforce.store.connection.execute(
            """CREATE TRIGGER reject_initial_candidate
               BEFORE INSERT ON agent_versions
               WHEN NEW.template_id IN (SELECT id FROM agent_templates WHERE slug='atomic-agent')
               BEGIN SELECT RAISE(ABORT, 'simulated initial candidate write failure'); END"""
        )

    with pytest.raises(sqlite3.IntegrityError, match="simulated initial candidate write failure"):
        workforce.create_custom_agent(
            name="Atomic Agent",
            role="research",
            description="",
            instructions="",
        )

    assert workforce.store.get_template_by_slug("atomic-agent") is None
    assert workforce.store.list_templates() == before


def test_workforce_migration_preserves_existing_versions_when_skill_link_column_is_added(tmp_path):
    path = tmp_path / "legacy-agents.sqlite3"
    with sqlite3.connect(path) as connection:
        connection.execute(
            """CREATE TABLE agent_versions(
                id TEXT PRIMARY KEY, template_id TEXT NOT NULL, version TEXT NOT NULL,
                state TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '',
                capabilities_json TEXT NOT NULL DEFAULT '[]', tools_json TEXT NOT NULL DEFAULT '[]',
                memory_policy TEXT NOT NULL DEFAULT 'project_only', model_policy_json TEXT NOT NULL DEFAULT '{}',
                parent_version_id TEXT, qualification_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL, promoted_at TEXT
            )"""
        )
        connection.execute(
            "INSERT INTO agent_versions(id,template_id,version,state,created_at) VALUES('old-v1','coding','1.0','preferred','t0')"
        )

    store = AgentWorkforceStore(path)

    assert store.get_version("old-v1")["version"] == "1.0"
    assert store.get_version("old-v1")["skill_package_ids"] == []


def test_work_order_pins_exact_agent_version(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    v1 = workforce.store.preferred_version(coding["id"])
    worker = workforce.create_instance(coding["id"], project_id="p", version_id=v1["id"])
    assignment = workforce.store.assign(worker["id"], project_id="p", work_order_id="w1")
    v11 = workforce.create_version(coding["id"], version="1.1", parent_version_id=v1["id"], instructions=v1["instructions"])
    workforce.qualify_version(v11["id"], qualified_by="test-owner")
    workforce.promote_version(v11["id"], state="preferred")
    assert workforce.store.get_assignment(assignment["id"])["version_id"] == v1["id"]


def test_learning_is_evidence_reference_not_self_adoption(tmp_path):
    workforce = service(tmp_path)
    coding = workforce.store.get_template_by_slug("coding")
    version = workforce.store.preferred_version(coding["id"])
    observation = workforce.record_learning(
        coding["id"], version["id"], kind="verification_failure",
        summary="Remote ref was not verified after push.", project_id="p", work_order_id="w",
        score=0.0, evidence_ref="evidence:123",
    )
    assert observation["evidence_ref"] == "evidence:123"
    assert workforce.store.get_version(version["id"])["state"] == "preferred"


class FakeWorkStore:
    def get_work_order(self, work_order_id):
        return SimpleNamespace(id=work_order_id, project_id="project-a") if work_order_id == "work-a" else None


class FakeIntelligence:
    def invoke(self, work_order_id, prompt, **kwargs):
        return SimpleNamespace(
            request_id="request-1", provider_id="provider", model_id="model", content="proposal",
            usage=SimpleNamespace(input_tokens=1, output_tokens=2, total_tokens=3, estimated_cost=0.0),
        )


def test_specialist_chat_remains_project_and_work_bound_and_has_no_authority(tmp_path):
    workforce = service(tmp_path, work_store=FakeWorkStore(), worker_intelligence=FakeIntelligence())
    coding = workforce.store.get_template_by_slug("coding")
    worker = workforce.create_instance(coding["id"], project_id="project-a")
    workforce.assign(worker["id"], project_id="project-a", work_order_id="work-a")
    result = workforce.specialist_proposal(
        work_order_id="work-a", prompt="fix tests", project_id="project-a", instance_id=worker["id"], context="repo only"
    )
    assert result["content"] == "proposal"
    assert result["model_output_authority"] is False
    assert result["completion_authority"] is False
    with pytest.raises(PermissionError):
        workforce.specialist_proposal(
            work_order_id="work-a", prompt="fix tests", project_id="project-b", instance_id=worker["id"]
        )


def test_assignable_workorders_filter_scope_status_duplicates_and_specialist_type(tmp_path):
    orders = [
        SimpleNamespace(id="queued", project_id="p", title="Queued research", worker_type="research", status="queued"),
        SimpleNamespace(id="running", project_id="p", title="Running work", worker_type="research", status="running"),
        SimpleNamespace(id="wrong-role", project_id="p", title="Coding work", worker_type="coding", status="queued"),
        SimpleNamespace(id="wrong-project", project_id="other", title="Other project", worker_type="research", status="queued"),
    ]

    class CanonicalWorkStore:
        def latest_project_plan_record(self, project_id):
            return {"plan": SimpleNamespace(work_orders=orders)}

        def get_order(self, work_order_id):
            return next((item for item in orders if item.id == work_order_id), None)

    workforce = service(tmp_path, work_store=CanonicalWorkStore())
    research = workforce.store.get_template_by_slug("research")
    worker = workforce.create_instance(research["id"], project_id="p")
    idle_research = workforce.create_instance(research["id"], project_id="p")

    assert workforce.assignable_work_orders(worker["id"], project_id="p") == [
        {"id": "queued", "title": "Queued research", "status": "queued"},
    ]
    assignment = workforce.assign(worker["id"], project_id="p", work_order_id="queued")
    assert assignment["work_order_id"] == "queued"
    assert workforce.assignable_work_orders(idle_research["id"], project_id="p") == []
    with pytest.raises(RuntimeError, match="not available"):
        workforce.assignable_work_orders(worker["id"], project_id="p")

    coding = workforce.store.get_template_by_slug("coding")
    coding_worker = workforce.create_instance(coding["id"], project_id="p")
    with pytest.raises(PermissionError, match="specialist requirement"):
        workforce.assign(idle_research["id"], project_id="p", work_order_id="wrong-role")
    with pytest.raises(PermissionError, match="different project"):
        workforce.assignable_work_orders(coding_worker["id"], project_id="other")
    with pytest.raises(RuntimeError, match="only draft or queued"):
        workforce.assign(coding_worker["id"], project_id="p", work_order_id="running")
