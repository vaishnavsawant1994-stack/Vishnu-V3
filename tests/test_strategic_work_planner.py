from __future__ import annotations

import pytest

from future_intelligence.work_orchestration.context_pack import ContextPack
from future_intelligence.work_orchestration.models import GoalSpec, ResourceScope
from future_intelligence.work_orchestration.planner import InvalidStrategicPlan, StrategicWorkPlanner
from future_intelligence.work_orchestration.lowering import lower_to_p10_tasks


def _goal():
    return GoalSpec(
        id="g1",
        title="Release",
        objective="Prepare and deploy a release",
        desired_outcome="Verified release",
        success_criteria=("deployment verified",),
        resource_scope=ResourceScope(
            allowed_repositories=("vaishnavsawant1994-stack/Vishnu-V3",),
            allowed_paths=("src/release.py",),
            allowed_destinations=("production",),
            metadata={"allowed_capabilities": ["build", "deploy"], "risk": "medium"},
        ),
    )


def _valid_payload():
    return {
        "summary": "Build then deploy",
        "assumptions": ["repository is available"],
        "work_orders": [
            {
                "id": "build",
                "title": "Build",
                "objective": "Build release artifact",
                "worker_type": "coding",
                "dependencies": [],
                "required_capabilities": ["build"],
                "requested_tool": "build_tool",
                "parameters": {"target": "release"},
                "expected_output": "release artifact",
                "success_criteria": ["artifact exists"],
                "verification_required": True,
                "retry_limit": 1,
            },
            {
                "id": "deploy",
                "title": "Deploy",
                "objective": "Deploy the release",
                "worker_type": "tool",
                "dependencies": ["build"],
                "required_capabilities": ["deploy"],
                "requested_tool": "deploy_tool",
                "parameters": {"environment": "production"},
                "expected_output": "deployed release",
                "success_criteria": ["deployment verified"],
                "approval_required": True,
                "verification_required": True,
            },
        ],
        "milestones": [
            {
                "id": "m1",
                "title": "Release shipped",
                "objective": "Complete verified deployment",
                "work_order_ids": ["build", "deploy"],
                "success_criteria": ["deployment verified"],
            }
        ],
    }


def test_strategic_planner_builds_reviewed_dag_and_lowering_preserves_authority_boundary():
    planner = StrategicWorkPlanner(lambda _prompt, _system: _valid_payload())
    plan, review = planner.propose(
        _goal(),
        ContextPack(goal_id="g1", query="release", available_tools=("build_tool", "deploy_tool")),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert review.status.value == "ready"
    assert plan.status.value == "ready"
    assert plan.work_orders[1].dependencies == ("build",)
    assert plan.work_orders[0].evidence_contract.requirements[0].min_provenance == "tool_verified"

    tasks = lower_to_p10_tasks(plan, _goal())
    assert tasks[1]["dependencies"] == ["build"]
    assert tasks[1]["requested_tool"] == "deploy_tool"
    assert tasks[1]["verification_required"] is True
    assert tasks[1]["approval_required"] is True


def test_strategic_planner_prompt_uses_only_real_dependency_examples():
    captured = {}

    def generate(prompt, _system):
        captured["prompt"] = prompt
        return _valid_payload()

    StrategicWorkPlanner(generate).propose(
        _goal(),
        ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    prompt = captured["prompt"]
    assert '"id": "task-1"' in prompt
    assert '"worker_type": "project"' in prompt
    assert "Choose exactly one worker_type" in prompt
    assert '"worker_type": "research|coding' not in prompt
    assert '"dependencies": []' in prompt
    assert '"work_order_ids":["task-1"]' in prompt
    assert "Every dependency must exactly match the id" in prompt
    assert '"other-id"' not in prompt
    assert '"work_order_ids":["..."]' not in prompt


def test_strategic_planner_repairs_unknown_dependencies_with_exact_valid_ids():
    invalid = _valid_payload()
    invalid["work_orders"][1]["dependencies"] = ["short-stable-id"]
    responses = iter((invalid, _valid_payload()))
    prompts = []

    def generate(prompt, _system):
        prompts.append(prompt)
        return next(responses)

    plan, review = StrategicWorkPlanner(generate).propose(
        _goal(),
        ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert len(prompts) == 2
    assert "invalid dependency reference 'short-stable-id'" in prompts[1]
    assert '["build","deploy"]' in prompts[1]
    assert "diagnostic only" in prompts[1]
    assert plan.work_orders[1].dependencies == ("build",)
    assert review.status.value == "ready"


def test_strategic_planner_does_not_normalize_bad_dependency_ids_into_valid_links():
    invalid = _valid_payload()
    invalid["work_orders"][1]["dependencies"] = ["build!"]
    responses = iter((invalid, _valid_payload()))
    prompts = []

    def generate(prompt, _system):
        prompts.append(prompt)
        return next(responses)

    plan, review = StrategicWorkPlanner(generate).propose(
        _goal(), ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert len(prompts) == 2
    assert "invalid dependency reference 'build!'" in prompts[1]
    assert plan.work_orders[1].dependencies == ("build",)
    assert review.status.value == "ready"


def test_strategic_planner_requires_exact_milestone_work_order_ids():
    invalid = _valid_payload()
    invalid["milestones"][0]["work_order_ids"] = ["build!"]
    responses = iter((invalid, _valid_payload()))
    prompts = []

    def generate(prompt, _system):
        prompts.append(prompt)
        return next(responses)

    plan, review = StrategicWorkPlanner(generate).propose(
        _goal(), ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert len(prompts) == 2
    assert "invalid milestone work-order reference 'build!'" in prompts[1]
    assert plan.milestones[0].work_order_ids == ("build", "deploy")
    assert review.status.value == "ready"


def test_strategic_planner_fallback_ids_match_the_prompt_example():
    payload = _valid_payload()
    del payload["work_orders"][0]["id"]
    payload["work_orders"][1]["dependencies"] = ["task-1"]
    payload["milestones"][0]["work_order_ids"] = ["task-1", "deploy"]

    plan, review = StrategicWorkPlanner(lambda _prompt, _system: payload).propose(
        _goal(), ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert plan.work_orders[0].id == "task-1"
    assert plan.work_orders[1].dependencies == ("task-1",)
    assert plan.milestones[0].work_order_ids == ("task-1", "deploy")
    assert review.status.value == "ready"


def test_strategic_planner_receives_real_roles_and_compatible_tools():
    captured = {}
    options = (
        {"id": "coding", "description": "Code work", "requires_tool": False, "compatible_tools": ["build_tool"]},
        {"id": "tool", "description": "Specific tool wrapper", "requires_tool": True, "compatible_tools": ["deploy_tool"]},
    )

    def generate(prompt, _system):
        captured["prompt"] = prompt
        return _valid_payload()

    StrategicWorkPlanner(generate).propose(
        _goal(),
        ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
        worker_options=options,
    )

    assert '"id": "coding"' in captured["prompt"]
    assert "compatible_tools" in captured["prompt"]
    assert "choose\nonly one listed in compatible_tools" in captured["prompt"]


def test_strategic_planner_repairs_incompatible_role_tool_selection():
    invalid = _valid_payload()
    invalid["work_orders"][0]["requested_tool"] = "deploy_tool"
    responses = iter((invalid, _valid_payload()))
    options = (
        {"id": "coding", "requires_tool": False, "compatible_tools": ["build_tool"]},
        {"id": "tool", "requires_tool": True, "compatible_tools": ["deploy_tool"]},
    )
    prompts = []

    def generate(prompt, _system):
        prompts.append(prompt)
        return next(responses)

    plan, review = StrategicWorkPlanner(generate).propose(
        _goal(),
        ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
        worker_options=options,
    )

    assert len(prompts) == 2
    assert "incompatible with worker role coding" in prompts[1]
    assert plan.work_orders[0].resource_scope.metadata["requested_tool"] == "build_tool"
    assert review.status.value == "ready"


def test_strategic_planner_rejects_capability_expansion():
    payload = _valid_payload()
    payload["work_orders"][0]["required_capabilities"] = ["admin-everything"]
    planner = StrategicWorkPlanner(lambda _prompt, _system: payload)
    plan, review = planner.propose(
        _goal(), ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )
    assert plan.status.value == "hold"
    assert plan.work_orders == ()
    assert "expands goal capabilities" in review.blockers[0]


def test_strategic_planner_rejects_unavailable_tool():
    payload = _valid_payload()
    payload["work_orders"][0]["requested_tool"] = "invented_tool"
    planner = StrategicWorkPlanner(lambda _prompt, _system: payload)
    plan, review = planner.propose(
        _goal(), ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )
    assert plan.status.value == "hold"
    assert plan.work_orders == ()
    assert "unavailable tool" in review.blockers[0]


def test_strategic_planner_retries_invalid_model_output_once_without_relaxing_validation():
    invalid = _valid_payload()
    invalid["work_orders"][0]["requested_tool"] = "invented_tool"
    responses = iter((invalid, _valid_payload()))
    prompts = []

    def generate(prompt, _system):
        prompts.append(prompt)
        return next(responses)

    planner = StrategicWorkPlanner(generate)
    plan, review = planner.propose(
        _goal(),
        ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert len(prompts) == 2
    assert "unavailable tool invented_tool" in prompts[1]
    assert "diagnostic only" in prompts[1]
    assert plan.work_orders[0].resource_scope.metadata["requested_tool"] == "build_tool"
    assert review.status.value == "ready"


def test_strategic_planner_repairs_a_cyclic_work_order_dag_once():
    cyclic = _valid_payload()
    cyclic["work_orders"][0]["dependencies"] = ["deploy"]
    responses = iter((cyclic, _valid_payload()))
    prompts = []

    def generate(prompt, _system):
        prompts.append(prompt)
        return next(responses)

    plan, review = StrategicWorkPlanner(generate).propose(
        _goal(),
        ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert len(prompts) == 2
    assert "dependency graph contains a cycle" in prompts[1]
    assert "diagnostic only" in prompts[1]
    assert plan.work_orders[0].dependencies == ()
    assert plan.work_orders[1].dependencies == ("build",)
    assert review.status.value == "ready"


def test_strategic_planner_still_fails_closed_after_cyclic_repair_attempt():
    cyclic = _valid_payload()
    cyclic["work_orders"][0]["dependencies"] = ["deploy"]

    plan, review = StrategicWorkPlanner(lambda _prompt, _system: cyclic).propose(
        _goal(), ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )
    assert plan.status.value == "hold"
    assert plan.work_orders == ()
    assert "dependency graph contains a cycle" in review.blockers[0]


def test_strategic_planner_retries_a_non_json_model_response_once():
    prompts = []

    def generate(prompt, _system):
        prompts.append(prompt)
        if len(prompts) == 1:
            raise ValueError("invalid strategic model response")
        return _valid_payload()

    plan, review = StrategicWorkPlanner(generate).propose(
        _goal(), ContextPack(goal_id="g1", query="release"),
        available_tools=("build_tool", "deploy_tool"),
    )

    assert len(prompts) == 2
    assert "must contain valid JSON" in prompts[1]
    assert plan.status.value == "ready"
    assert review.status.value == "ready"
