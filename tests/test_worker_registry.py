from __future__ import annotations

from future_intelligence.work_orchestration.capabilities import CapabilityRegistry
from future_intelligence.work_orchestration.models import ResourceScope, WorkOrder, WorkPlan
from future_intelligence.workers import WorkerRegistry
from tools.registry import Risk
from tools.system import register as register_system_tools


class _Tool:
    def __init__(self, name, capability, *, prohibited=False, risk=Risk.EXTERNAL_SIDE_EFFECT):
        self.name = name
        self.description = name
        self.capability = capability
        self.connector_id = None
        self.prohibited = prohibited
        self.risk = risk
        self.verification_required = True
        self.requires_reauth = False
        self.allowed_destinations = ()


class _Tools:
    def all(self):
        return [
            _Tool("gmail_send", "email.send"),
            _Tool("github_read", "github.read"),
            _Tool("web_search", "web.search"),
            _Tool("blocked_admin", "admin", prohibited=True),
        ]


class _CodingTools:
    def all(self):
        return [
            _Tool("desktop_file_read", "desktop.file.read", risk=Risk.READ_ONLY),
            _Tool("repository_read", "repository.read", risk=Risk.READ_ONLY),
            _Tool("repository_modify_file", "repository.modify.file", risk=Risk.REVERSIBLE),
            _Tool("github_push", "github.repository.write", risk=Risk.EXTERNAL_SIDE_EFFECT),
        ]


def _plan(order: WorkOrder) -> WorkPlan:
    return WorkPlan(id="p1", goal_id="g1", version=1, summary="test", work_orders=(order,))


def test_communications_worker_matches_available_email_tool():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Email",
        objective="Send update",
        worker_type="communications",
        allowed_capabilities=("email",),
        resource_scope=ResourceScope(metadata={"requested_tool": "gmail_send"}),
    )
    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_Tools())
    )
    assert assessment.status.value == "ready"
    assert assessment.assignments[0].selected_tool == "gmail_send"
    assert "gmail_send" in assessment.assignments[0].candidate_tools


def test_planner_options_only_expose_selected_compatible_tools():
    registry = WorkerRegistry.default()
    capabilities = CapabilityRegistry.from_tool_registry(_Tools())
    options = registry.planner_options(capabilities, allowed_tools=("web_search",))
    by_role = {item["id"]: item for item in options}

    assert by_role["research"]["compatible_tools"] == ["web_search"]
    assert by_role["communications"]["compatible_tools"] == []
    assert by_role["tool"]["compatible_tools"] == ["web_search"]
    assert by_role["tool"]["compatible_tool_details"][0]["name"] == "web_search"
    assert by_role["tool"]["compatible_tool_details"][0]["verification_required"] is True
    assert all(
        tool in {"web_search"}
        for item in options
        for tool in item["compatible_tools"]
    )


def test_unknown_worker_role_holds_plan():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Unknown",
        objective="Unknown work",
        worker_type="superuser",
        allowed_capabilities=("read",),
    )
    assessment = WorkerRegistry.default().assess_plan(_plan(order), CapabilityRegistry.unavailable())
    assert assessment.status.value == "hold"
    assert any("unknown worker role" in blocker for blocker in assessment.blockers)


def test_requested_tool_holds_when_registry_is_unavailable():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Tool",
        objective="Use tool",
        worker_type="tool",
        resource_scope=ResourceScope(metadata={"requested_tool": "gmail_send"}),
    )
    assessment = WorkerRegistry.default().assess_plan(_plan(order), CapabilityRegistry.unavailable())
    assert assessment.status.value == "hold"
    assert any("ToolRegistry is unavailable" in blocker for blocker in assessment.blockers)


def test_generic_tool_worker_requires_explicit_tool_selection():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Tool",
        objective="Use a tool",
        worker_type="tool",
    )
    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_Tools())
    )
    assert assessment.status.value == "hold"
    assert any("does not select a tool" in blocker for blocker in assessment.blockers)


def test_generic_tool_worker_rejects_capability_mismatch():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Tool",
        objective="Use unrelated tool",
        worker_type="tool",
        allowed_capabilities=("research",),
        resource_scope=ResourceScope(metadata={"requested_tool": "gmail_send"}),
    )
    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_Tools())
    )
    assert assessment.status.value == "hold"
    assert any("does not advertise required capability research" in blocker for blocker in assessment.blockers)


def test_omitted_order_capability_cannot_escape_parent_goal_scope():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Email outside scope",
        objective="Try unrelated email tool",
        worker_type="communications",
        resource_scope=ResourceScope(
            metadata={
                "requested_tool": "gmail_send",
                "allowed_capabilities": ["research"],
            }
        ),
    )
    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_Tools())
    )
    assert assessment.status.value == "hold"
    assert any("outside the goal capability scope" in blocker for blocker in assessment.blockers)


def test_broad_role_scope_can_use_static_role_compatible_tool():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Research",
        objective="Search the web",
        worker_type="research",
        resource_scope=ResourceScope(
            metadata={
                "requested_tool": "web_search",
                "allowed_capabilities": ["research"],
            }
        ),
    )
    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_Tools())
    )
    assert assessment.status.value == "ready"
    assert assessment.assignments[0].selected_tool == "web_search"


def test_project_read_scope_can_select_only_the_read_only_system_info_tool():
    class CaptureRegistry:
        def __init__(self): self.items = []
        def register(self, item): self.items.append(item)
        def all(self): return list(self.items)

    tools = CaptureRegistry()
    register_system_tools(tools)
    system_info = next(item for item in tools.all() if item.name == "system_info")
    capabilities = CapabilityRegistry.from_tool_registry(tools)
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Read local runtime status",
        objective="Read local runtime status",
        worker_type="tool",
        allowed_capabilities=("read",),
        resource_scope=ResourceScope(metadata={
            "requested_tool": "system_info",
            "allowed_capabilities": ["read"],
        }),
    )

    assessment = WorkerRegistry.default().assess_plan(_plan(order), capabilities)

    assert system_info.risk is Risk.READ_ONLY
    assert capabilities.get_tool("system_info").matches("read")
    assert assessment.status.value == "ready"
    assert assessment.assignments[0].selected_tool == "system_info"


def test_coding_implementation_cannot_be_planned_with_read_only_desktop_tool():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Implementation",
        objective="Implement the smallest coherent tranche against repository contracts",
        worker_type="coding",
        expected_output="coherent source-code tranche",
        resource_scope=ResourceScope(metadata={"requested_tool": "desktop_file_read"}),
    )

    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_CodingTools())
    )

    assert assessment.status.value == "hold"
    assert any("cannot be assigned read-only" in blocker for blocker in assessment.blockers)


def test_coding_implementation_accepts_governed_repository_mutation_tool():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Implementation",
        objective="Implement the smallest coherent tranche against repository contracts",
        worker_type="coding",
        expected_output="coherent source-code tranche",
        resource_scope=ResourceScope(metadata={"requested_tool": "repository_modify_file"}),
    )

    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_CodingTools())
    )

    assert assessment.status.value == "ready"
    assert assessment.assignments[0].selected_tool == "repository_modify_file"


def test_coding_implementation_cannot_be_assigned_remote_repository_write():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Implementation",
        objective="Implement the smallest coherent tranche against repository contracts",
        worker_type="coding",
        expected_output="coherent source-code tranche",
        resource_scope=ResourceScope(metadata={"requested_tool": "github_push"}),
    )

    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_CodingTools())
    )

    assert assessment.status.value == "hold"
    assert any("cannot be assigned read-only or non-repository tool github_push" in blocker for blocker in assessment.blockers)


def test_coding_repository_inspection_can_still_use_read_only_tool():
    order = WorkOrder(
        id="w1",
        plan_id="p1",
        title="Architecture inspection",
        objective="Inspect repository architecture and report the relevant contracts",
        worker_type="coding",
        expected_output="source references and findings",
        resource_scope=ResourceScope(metadata={"requested_tool": "repository_read"}),
    )

    assessment = WorkerRegistry.default().assess_plan(
        _plan(order), CapabilityRegistry.from_tool_registry(_CodingTools())
    )

    assert assessment.status.value == "ready"
    assert assessment.assignments[0].selected_tool == "repository_read"
