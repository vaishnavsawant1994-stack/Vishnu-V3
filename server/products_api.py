from __future__ import annotations

from fastapi import APIRouter, Cookie, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator

from products.build_lifecycle import BUILD_STATUSES, ProductBuildLifecycle
from products.capability_catalog import CapabilityCatalog
from products.composer import ProductComposer
from products.models import AI_MODES, PLATFORM_TARGETS, PRODUCT_STATUSES, PRODUCT_TYPES
from products.platform_jobs import REMOTE_PLATFORM_TARGETS, runner_configured
from products.signing import signing_available
from products.store import ProductStore
from products.service import ProductService
from products.runtime import ProductRuntimeSpec
from models.contracts import ModelRequest
from security.request_context import current_trusted_request
from server.product_composer_api import product_composer_router


class ProductCreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    product_type: str = Field(default="custom")
    description: str = Field(default="", max_length=5000)
    client_name: str = Field(default="", max_length=200)
    status: str = Field(default="development")
    version: str = Field(default="0.1.0", min_length=1, max_length=80)
    ai_mode: str = Field(default="disabled")
    targets: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("product_type")
    @classmethod
    def valid_type(cls, value):
        if value not in PRODUCT_TYPES:
            raise ValueError("Unsupported product type")
        return value

    @field_validator("status")
    @classmethod
    def valid_status(cls, value):
        if value not in PRODUCT_STATUSES:
            raise ValueError("Unsupported product status")
        return value

    @field_validator("ai_mode")
    @classmethod
    def valid_ai_mode(cls, value):
        if value not in AI_MODES:
            raise ValueError("Unsupported AI mode")
        return value

    @field_validator("targets")
    @classmethod
    def valid_targets(cls, value):
        if any(item not in PLATFORM_TARGETS for item in value):
            raise ValueError("Unsupported platform target")
        return value


class ProductUpdateBody(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    product_type: str | None = None
    description: str | None = Field(default=None, max_length=5000)
    client_name: str | None = Field(default=None, max_length=200)
    status: str | None = None
    version: str | None = Field(default=None, min_length=1, max_length=80)
    branding: dict | None = None
    licensing: dict | None = None
    permissions: dict | None = None

    @field_validator("product_type")
    @classmethod
    def valid_type(cls, value):
        if value is not None and value not in PRODUCT_TYPES:
            raise ValueError("Unsupported product type")
        return value

    @field_validator("status")
    @classmethod
    def valid_status(cls, value):
        if value is not None and value not in PRODUCT_STATUSES:
            raise ValueError("Unsupported product status")
        return value


class AIPolicyBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: str = Field(default="disabled")
    provider: str = Field(default="", max_length=120)
    model: str = Field(default="", max_length=200)
    secret_ref: str = Field(default="", max_length=300)
    endpoint: str = Field(default="", max_length=500)
    route: str = Field(default="default", max_length=120)
    monthly_budget: float | None = Field(default=None, ge=0)
    endpoint_ref: str = Field(default="", max_length=300)
    routes: list[dict] = Field(default_factory=list, max_length=20)
    fallback_route: str = Field(default="", max_length=120)

    @field_validator("mode")
    @classmethod
    def valid_mode(cls, value):
        if value not in AI_MODES:
            raise ValueError("Unsupported AI mode")
        return value

class TargetBody(BaseModel):
    target: str
    enabled: bool = True
    config: dict = Field(default_factory=dict)

    @field_validator("target")
    @classmethod
    def valid_target(cls, value):
        if value not in PLATFORM_TARGETS:
            raise ValueError("Unsupported platform target")
        return value


class TargetListBody(BaseModel):
    targets: list[TargetBody] = Field(default_factory=list, max_length=20)


class ComponentBody(BaseModel):
    component_type: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=200)
    component_ref: str | None = Field(default=None, max_length=300)
    config: dict = Field(default_factory=dict)
    sort_order: int = Field(default=0, ge=-10000, le=10000)


class ComponentPreviewBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    component_id: str = Field(min_length=1, max_length=200)
    prompt: str = Field(min_length=1, max_length=4000)


class VersionBody(BaseModel):
    version: str | None = Field(default=None, min_length=1, max_length=80)
    notes: str = Field(default="", max_length=4000)


class BuildBody(BaseModel):
    target: str
    version: str | None = Field(default=None, max_length=80)

    @field_validator("target")
    @classmethod
    def valid_target(cls, value):
        if value not in PLATFORM_TARGETS:
            raise ValueError("Unsupported platform target")
        return value


class BuildUpdateBody(BaseModel):
    # Owner HTTP is intentionally lifecycle-only. Artifact name/URI/checksum and
    # signing evidence are internal builder-adapter data and are never accepted
    # from this API surface.
    status: str | None = None
    failure_reason: str | None = Field(default=None, max_length=2000)

    @field_validator("status")
    @classmethod
    def valid_status(cls, value):
        if value is not None and value not in BUILD_STATUSES:
            raise ValueError("Unsupported build status")
        return value


class PromoteProjectBody(BaseModel):
    product_type: str = Field(default="custom")
    client_name: str = Field(default="", max_length=200)

    @field_validator("product_type")
    @classmethod
    def valid_type(cls, value):
        if value not in PRODUCT_TYPES:
            raise ValueError("Unsupported product type")
        return value


def products_router(runtime, store: ProductStore, project_store=None):
    router = APIRouter(prefix="/iphone/api/products", tags=["our-products"])
    registry = runtime["device_registry"]
    product_service = ProductService(store)
    builds = ProductBuildLifecycle(store.path)

    catalog = runtime.get("product_capability_catalog")
    if catalog is None:
        catalog = CapabilityCatalog(store.path)
        runtime["product_capability_catalog"] = catalog
    composer = runtime.get("product_composer")
    if composer is None:
        composer = ProductComposer(store.path, catalog, store, project_store)
        runtime["product_composer"] = composer
    # Catalog synchronization is idempotent. Failure here must not make the
    # existing Our Products workspace unavailable; the owner can retry via Sync.
    try:
        catalog.sync_from_runtime(runtime, store)
    except Exception:
        pass

    def authenticate(device_id: str | None, token: str | None, *, write=False):
        if not device_id or not token or not registry.authenticate(device_id, token):
            raise HTTPException(401, "This browser is not trusted or its session was revoked")
        if hasattr(registry, "authorize") and not registry.authorize(device_id, "ai:chat"):
            raise HTTPException(403, "This device is not permitted to use Our Products")
        context = current_trusted_request()
        if write and (context is None or context.device_id != device_id):
            raise HTTPException(401, "A current trusted owner session is required to change product data")
        return device_id

    def product_or_404(product_id: str):
        value = store.get(product_id)
        if not value:
            raise HTTPException(404, "Product not found")
        return value

    def register_product_data_item(device_id: str, product: dict):
        """Register bounded Product metadata; canonical content remains in ProductStore."""
        if not isinstance(product, dict) or not product.get("id"):
            return
        from data_plane.runtime import get_data_plane

        data_plane = get_data_plane(runtime)
        if data_plane is None:
            return
        global_id = f"product:{product['id']}"
        try:
            data_plane.item(global_id)
            return
        except KeyError:
            pass
        data_plane.register_item(
            global_id,
            entity_type="product",
            primary_device_id=device_id,
            copy_allowed=False,
            metadata={"status": str(product.get("status") or "development")[:40],
                      "version": str(product.get("version") or "")[:80]},
        )

    def runner_readiness(product: dict, decorated_builds: list[dict]) -> list[dict]:
        latest: dict[str, dict] = {}
        for build in decorated_builds:
            target = str(build.get("target") or "")
            if target and target not in latest:
                latest[target] = build
        local_targets = {"web", "pwa", "api", "worker"}
        requirements = {
            "android": ["compile", "release-signature"],
            "ios": ["compile", "code-signature", "provisioning-profile"],
            "windows": ["compile", "authenticode-signature"],
            "macos": ["compile", "code-signature", "notarization"],
            "linux": ["compile"],
            "docker": ["compile", "image-attestation"],
        }
        values: list[dict] = []
        for target_row in product.get("targets") or []:
            if not target_row.get("enabled"):
                continue
            target = str(target_row.get("target") or "")
            build = latest.get(target)
            metadata = dict((build or {}).get("metadata") or {})
            platform = dict(metadata.get("platform_runner") or {})
            evidence = dict(platform.get("evidence") or {})
            is_remote = target in REMOTE_PLATFORM_TARGETS
            values.append(
                {
                    "target": target,
                    "builder": "platform-runner" if is_remote else ("local-runtime" if target in local_targets else "unavailable"),
                    "compiler_available": target in REMOTE_PLATFORM_TARGETS or target in local_targets,
                    "runner_configured": runner_configured() if is_remote else True,
                    "production_requirements": requirements.get(target, ["verified-builder"]),
                    "latest_build": None
                    if build is None
                    else {
                        "id": build.get("id"),
                        "build_number": build.get("build_number"),
                        "version": build.get("version"),
                        "status": build.get("status"),
                        "artifact_ready": bool(metadata.get("artifact_ready")),
                        "signing_verified": bool(metadata.get("signing_verified")),
                        "failure_reason": str(metadata.get("failure_reason") or ""),
                        "compiler_verified": bool(evidence.get("compiler_verified")),
                        "provisioning_verified": bool(evidence.get("provisioning_verified")),
                        "notarization_verified": bool(evidence.get("notarization_verified")),
                        "attestation_verified": bool((evidence.get("metadata") or {}).get("attestation_verified")),
                    },
                }
            )
        return values

    @router.get("/summary")
    def summary(pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        return {"summary": store.summary()}

    @router.get("/activity")
    def activity(limit: int = Query(default=30, ge=1, le=200), pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        return {"activity": store.activity(limit=limit)}

    @router.get("")
    def list_products(
        q: str = Query(default="", max_length=160),
        product_type: str = Query(default="all"),
        status: str = Query(default="all"),
        include_archived: bool = Query(default=False),
        sort: str = Query(default="recent", pattern="^(recent|name|created)$"),
        pa_device: str | None = Cookie(default=None),
        pa_token: str | None = Cookie(default=None),
    ):
        authenticate(pa_device, pa_token)
        try:
            return {"products": store.list(q, product_type=product_type, status=status, sort=sort, include_archived=include_archived)}
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("", status_code=201)
    def create_product(body: ProductCreateBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        try:
            product = store.create(**body.model_dump())
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        register_product_data_item(pa_device, product)
        return {"product": product}

    @router.post("/from-project/{project_id}", status_code=201)
    def promote_project(project_id: str, body: PromoteProjectBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        if project_store is None:
            raise HTTPException(503, "Project workspace is unavailable")
        project = project_store.get(project_id)
        if not project:
            raise HTTPException(404, "Project not found")
        try:
            product = store.create_from_project(project, product_type=body.product_type, client_name=body.client_name)
        except ValueError as exc:
            raise HTTPException(409 if "already" in str(exc).lower() else 422, str(exc)) from exc
        register_product_data_item(pa_device, product)
        return {"product": product}

    @router.get("/{product_id}")
    def get_product(product_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        product = product_or_404(product_id)
        return {
            "product": product,
            "components": store.components(product_id),
            "builds": builds.list(product_id, store.builds(product_id)),
        }

    @router.get("/{product_id}/runner-readiness")
    def product_runner_readiness(product_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        product = product_or_404(product_id)
        decorated = builds.list(product_id, store.builds(product_id))
        return {
            "product_id": product_id,
            "version": product.get("version"),
            "production_job_signing_configured": signing_available(),
            "platform_runner_auth_configured": runner_configured(),
            "targets": runner_readiness(product, decorated),
        }

    @router.patch("/{product_id}")
    def update_product(product_id: str, body: ProductUpdateBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        try:
            product = store.update(product_id, body.model_dump(exclude_unset=True))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if not product:
            raise HTTPException(404, "Product not found")
        return {"product": product}

    @router.delete("/{product_id}", status_code=204)
    def archive_product(product_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        if not store.archive(product_id):
            raise HTTPException(404, "Product not found")

    @router.post("/{product_id}/restore")
    def restore_product(product_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        product = store.restore(product_id)
        if not product:
            raise HTTPException(404, "Product not found")
        return {"product": product}

    @router.put("/{product_id}/ai-policy")
    def set_ai_policy(product_id: str, body: AIPolicyBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        try:
            product = product_service.configure_ai(product_id, body.model_dump(exclude_none=True))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(404, "Product not found") from exc
        return {"product": product}

    @router.put("/{product_id}/targets")
    def set_targets(product_id: str, body: TargetListBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        try:
            product = store.set_targets(product_id, [item.model_dump() for item in body.targets])
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if not product:
            raise HTTPException(404, "Product not found")
        return {"product": product}

    @router.post("/{product_id}/components", status_code=201)
    def add_component(product_id: str, body: ComponentBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        try:
            component = store.add_component(product_id, **body.model_dump())
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if not component:
            raise HTTPException(404, "Product not found")
        return {"component": component}

    @router.post("/{product_id}/components/from-capability/{capability_id}", status_code=201)
    def add_catalog_component(product_id: str, capability_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        product = product_or_404(product_id)
        capability = catalog.get(capability_id)
        if not capability:
            raise HTTPException(404, "Reusable capability not found")
        permitted_scopes = {"shared", product.get("client_name") or "__vishnu_internal__"}
        if capability.get("client_scope") not in permitted_scopes:
            raise HTTPException(404, "Reusable capability not found")
        if not capability.get("exportable") or not capability.get("reusable") or capability.get("qualification_state") == "deprecated":
            raise HTTPException(422, "Only reusable, exportable, non-deprecated capabilities can be added to a Product")
        for current in store.components(product_id):
            config = current.get("config") or {}
            if str(config.get("capability_id") or current.get("component_ref") or "") == capability_id:
                raise HTTPException(409, "This capability is already connected to the Product")
        try:
            component = store.add_component(
                product_id,
                component_type=capability.get("capability_type") or "custom",
                name=capability.get("name") or "Reusable capability",
                component_ref=capability_id,
                config={
                    "capability_id": capability_id,
                    "source_kind": capability.get("source_kind"),
                    "source_ref": capability.get("source_ref"),
                },
            )
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if not component:
            raise HTTPException(404, "Product not found")
        return {"component": component, "capability_id": capability_id}

    @router.delete("/{product_id}/components/{component_id}", status_code=204)
    def remove_component(product_id: str, component_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        if not store.remove_component(product_id, component_id):
            raise HTTPException(404, "Component not found")

    @router.get("/{product_id}/manifest")
    def manifest(product_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        value = store.manifest(product_id)
        if not value:
            raise HTTPException(404, "Product not found")
        return {"manifest": value}

    @router.get("/runtime-preview/status")
    def runtime_preview_status(pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        if not runtime.get("direct_home_enabled"):
            return {"enabled": False, "local_model_ready": False}
        models = runtime.get("models")
        if models is None:
            return {"enabled": True, "local_model_ready": False}
        try:
            providers = models.status().get("providers", [])
        except Exception:
            providers = []
        local_ready = any(
            item.get("id") == "self_hosted" and item.get("configured")
            for item in providers if isinstance(item, dict)
        )
        return {"enabled": True, "local_model_ready": bool(local_ready)}

    @router.post("/{product_id}/runtime-preview")
    def preview_product_component(
        product_id: str,
        body: ComponentPreviewBody,
        pa_device: str | None = Cookie(default=None),
        pa_token: str | None = Cookie(default=None),
    ):
        if not runtime.get("direct_home_enabled"):
            raise HTTPException(404, "Local Product preview is available only in Direct Home development")
        authenticate(pa_device, pa_token, write=True)
        product = product_or_404(product_id)
        if product.get("status") == "archived":
            raise HTTPException(409, "Restore this Product before previewing a component")
        try:
            spec = ProductRuntimeSpec.load(store.manifest(product_id))
        except ValueError as exc:
            raise HTTPException(409, "Product manifest is invalid") from exc
        policy = spec.manifest["ai_policy"]
        if policy.get("mode") != "local" or not str(policy.get("endpoint_ref") or "").startswith("runtime://local/"):
            raise HTTPException(409, "Local preview requires a Product policy bound to runtime://local")
        component = next((item for item in store.components(product_id) if item["id"] == body.component_id), None)
        if component is None:
            raise HTTPException(404, "Product component not found")
        config = component.get("config") or {}
        instructions = str(config.get("instructions") or "").strip()
        if not instructions:
            raise HTTPException(422, "Add component instructions before running a local preview")
        models = runtime.get("models")
        if models is None or not callable(getattr(models, "request", None)):
            raise HTTPException(503, "The local model runtime is unavailable")
        model = str(policy.get("model") or "auto").strip()
        request = ModelRequest(
            prompt=body.prompt.strip(),
            system=(
                "You are previewing one Vishnu Product component using a local model. "
                "Return a text draft based only on the supplied input and component instructions. "
                "You have no tools, memory, network, or authority to perform actions. "
                "Never claim an action was executed.\n\n"
                f"Component: {component['name']} ({component['component_type']})\n"
                f"Component instructions:\n{instructions[:4000]}"
            ),
            project_id=f"product-preview:{product_id}",
            capability="chat",
            sensitivity="sensitive",
            max_tokens=512,
            preferred_provider="self_hosted",
            allowed_providers=("self_hosted",),
            preferred_model=None if model.casefold() == "auto" else model,
            metadata={"temperature": 0.2},
        )
        try:
            response = models.request(request)
        except Exception as exc:
            # Provider/internal exceptions can contain endpoint or credential
            # details. Keep those in server diagnostics, not the client response.
            raise HTTPException(503, "The local model could not complete this Product preview") from exc
        return {
            "component_id": component["id"],
            "preview": str(getattr(response, "content", ""))[:12000],
            "provider": "local",
            "model": str(getattr(response, "model_id", "") or model)[:200],
            "output_tokens": int(getattr(getattr(response, "usage", None), "output_tokens", 0) or 0),
            "saved": False,
            "authority": "none",
        }

    @router.post("/{product_id}/versions", status_code=201)
    def create_version(product_id: str, body: VersionBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        try:
            value = store.create_version(product_id, version=body.version, notes=body.notes)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        if not value:
            raise HTTPException(404, "Product not found")
        return {"version": value}

    @router.get("/{product_id}/builds")
    def list_builds(product_id: str, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        product_or_404(product_id)
        return {"builds": builds.list(product_id, store.builds(product_id))}

    @router.post("/{product_id}/builds", status_code=202)
    def request_build(product_id: str, body: BuildBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        try:
            value = store.request_build(product_id, target=body.target, version=body.version)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if not value:
            raise HTTPException(404, "Product not found")
        return {"build": builds.ensure(value)}

    @router.patch("/{product_id}/builds/{build_id}")
    def update_build(product_id: str, build_id: str, body: BuildUpdateBody, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token, write=True)
        product_or_404(product_id)
        try:
            value = builds.update(product_id, build_id, **body.model_dump(exclude_unset=True))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if not value:
            raise HTTPException(404, "Build not found")
        return {"build": value}

    router.include_router(product_composer_router(runtime, catalog, composer))
    return router
