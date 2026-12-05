from __future__ import annotations

import gzip
import io
import tarfile
import zipfile
from types import SimpleNamespace

import pytest

from file_intelligence import ContentKind, FileIntelligenceEngine, LocalContentIndex, OllamaVisionOcrProvider, OcrUnavailable
from file_intelligence.ocr import TesseractOcrProvider
from file_intelligence.models import SourceReference, VishnuBlock, VishnuDocument
from file_intelligence.readers import ContentReadError
from knowledge.universal_store import UniversalKnowledgeStore
from projects.content_access import ProjectContentAccess
from projects.store import ProjectStore
from tools.content_intelligence import register as register_content_tools
from tools.registry import Risk


def _epub_bytes() -> bytes:
    payload = io.BytesIO()
    with zipfile.ZipFile(payload, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip")
        archive.writestr("OEBPS/chapter.xhtml", "<html><body><h1>Chapter</h1><p>EPUB revenue 42</p></body></html>")
    return payload.getvalue()


def _email_bytes(text: str = "Project is green.") -> bytes:
    return (
        "Subject: Project status\r\n"
        "From: a@example.com\r\n"
        "To: b@example.com\r\n"
        "MIME-Version: 1.0\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n\r\n"
        f"{text}\r\n"
    ).encode("utf-8")


def _tar_bytes() -> bytes:
    payload = io.BytesIO()
    with tarfile.open(fileobj=payload, mode="w") as archive:
        raw = b"TAR local content 73"
        info = tarfile.TarInfo("nested/report.txt")
        info.size = len(raw)
        archive.addfile(info, io.BytesIO(raw))
    return payload.getvalue()


def _pdf_form_bytes() -> bytes:
    from reportlab.pdfgen import canvas

    payload = io.BytesIO()
    pdf = canvas.Canvas(payload)
    pdf.drawString(72, 760, "Invoice form")
    pdf.acroForm.textfield(name="invoice_number", value="INV-1234", x=72, y=710, width=160, height=20)
    pdf.save()
    return payload.getvalue()


def test_layout_forms_tables_and_single_line_key_values():
    engine = FileIntelligenceEngine()
    doc = engine.extract(
        filename="invoice.txt",
        data=b"INVOICE\nInvoice No: 1234\n[x] Approved\n- Paid\n",
    )
    assert any(block.kind == "heading" and block.text == "INVOICE" for block in doc.blocks)
    assert any(block.kind == "key_value" and block.data["key"] == "Invoice No" for block in doc.blocks)
    assert any(block.kind == "form_field" and block.data["checked"] is True for block in doc.blocks)
    assert any(block.kind == "list_item" and block.text == "Paid" for block in doc.blocks)

    table = VishnuBlock(
        "table",
        "Customer | Alice",
        SourceReference(page=2, table=1),
        data={"rows": [["Field", "Value"], ["Customer", "Alice"]]},
    )
    from file_intelligence.layout import enrich_layout

    enriched = enrich_layout([table])
    normalized = next(block for block in enriched if block.kind == "table")
    assert normalized.data["column_count"] == 2
    assert normalized.data["row_count"] == 2
    assert any(
        block.kind == "key_value"
        and block.data.get("key") == "Customer"
        and block.source.page == 2
        for block in enriched
    )


def test_extended_formats_are_local_and_preserve_provenance():
    engine = FileIntelligenceEngine()

    mail = engine.extract(filename="status.eml", data=_email_bytes())
    assert mail.content_kind == ContentKind.EMAIL
    assert any(block.source.field == "subject" for block in mail.blocks)
    assert any("Project is green" in block.text and block.source.email_part for block in mail.blocks)

    book = engine.extract(filename="book.epub", data=_epub_bytes())
    assert book.content_kind == ContentKind.EBOOK
    assert any(block.source.member == "OEBPS/chapter.xhtml" for block in book.blocks)
    assert "EPUB revenue 42" in book.full_text

    code = engine.extract(filename="worker.py", data=b"def run():\n    return 42\n")
    assert code.content_kind == ContentKind.CODE
    assert any(block.kind == "code" and block.metadata.get("language_hint") == "py" for block in code.blocks)


def test_pdf_acroform_fields_and_tar_gzip_are_local():
    engine = FileIntelligenceEngine()
    pdf = engine.extract(filename="invoice.pdf", data=_pdf_form_bytes())
    form = next(block for block in pdf.blocks if block.kind == "form_field" and block.source.field == "invoice_number")
    assert form.data["value"] == "INV-1234"
    assert form.data["embedded_pdf_form"] is True

    tar_doc = engine.extract(filename="bundle.tar", data=_tar_bytes())
    assert "TAR local content 73" in tar_doc.full_text
    assert any(block.source.member == "nested/report.txt" for block in tar_doc.blocks)

    compressed = gzip.compress(b"GZIP local content 84")
    gz_doc = engine.extract(filename="note.txt.gz", data=compressed)
    assert "GZIP local content 84" in gz_doc.full_text
    assert any(block.source.member == "note.txt" for block in gz_doc.blocks)


def test_archive_traversal_is_rejected():
    payload = io.BytesIO()
    with zipfile.ZipFile(payload, "w") as archive:
        archive.writestr("../escape.txt", "blocked")
    with pytest.raises(ContentReadError):
        FileIntelligenceEngine().extract(filename="unsafe.zip", data=payload.getvalue())


def test_local_index_keeps_exact_source_and_strict_scope(tmp_path):
    index = LocalContentIndex(tmp_path / "content.sqlite3")
    one = VishnuDocument(
        "doc-a", "a.pdf", ContentKind.PDF, "application/pdf", "application/pdf", ".pdf", "aaa", 10,
        blocks=[VishnuBlock("paragraph", "secret revenue 42", SourceReference(page=7))],
    )
    two = VishnuDocument(
        "doc-b", "b.pdf", ContentKind.PDF, "application/pdf", "application/pdf", ".pdf", "bbb", 10,
        blocks=[VishnuBlock("paragraph", "secret revenue 99", SourceReference(page=9))],
    )
    index.index_document(one, scope_type="project", scope_id="project-a")
    index.index_document(two, scope_type="project", scope_id="project-b")

    hits = index.search("secret revenue", scope_type="project", scope_id="project-a")
    assert hits
    assert {hit["document_id"] for hit in hits} == {"doc-a"}
    assert hits[0]["citation"]["source"]["page"] == 7
    assert index.search("secret revenue", scope_type="project", scope_id="missing") == []


def test_project_content_access_indexes_broader_formats_without_cross_project_leak(tmp_path):
    store = ProjectStore(tmp_path / "projects.sqlite3")
    project_a = store.create(name="A")
    project_b = store.create(name="B")
    project_a = store.add_upload(
        project_a["id"], title="status.eml", media_type="message/rfc822", content=_email_bytes("Alpha secret 42")
    )
    project_b = store.add_upload(
        project_b["id"], title="status.eml", media_type="message/rfc822", content=_email_bytes("Beta secret 99")
    )
    file_a = next(item for item in project_a["files"] if item["title"] == "status.eml")
    file_b = next(item for item in project_b["files"] if item["title"] == "status.eml")

    access = ProjectContentAccess(store, ocr_provider=None)
    hits_a = access.search(project_a["id"], "secret")
    assert hits_a and {hit["document_id"] for hit in hits_a} == {file_a["id"]}
    assert all(hit["document_id"] != file_b["id"] for hit in hits_a)
    with pytest.raises(KeyError):
        access.read(project_a["id"], file_b["id"])


def test_universal_knowledge_ingestion_and_exact_search(tmp_path):
    store = UniversalKnowledgeStore(tmp_path / "knowledge.sqlite3", tmp_path / "objects")
    detail = store.ingest(filename="status.eml", data=_email_bytes("Knowledge exact phrase"), access_class="owner")
    assert detail["filename"] == "status.eml"
    hits = store.search_exact("Knowledge exact", access_classes={"owner"})
    assert hits
    assert hits[0]["document_id"] == detail["id"]
    assert hits[0]["citation"]["source"].get("email_part")


def test_knowledge_stores_ingest_supported_email_ebook_presentation_and_web_formats(tmp_path):
    from knowledge.store import KnowledgeError, KnowledgeStore

    presentation = __import__("pptx").Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    shape = slide.shapes.add_textbox(500000, 500000, 5000000, 1000000)
    shape.text_frame.text = "KnowledgePptxNeedle123"
    pptx = io.BytesIO()
    presentation.save(pptx)

    samples = [
        ("mail.eml", _email_bytes("KnowledgeEmailNeedle123"), "KnowledgeEmailNeedle123"),
        ("book.epub", _epub_bytes(), "EPUB revenue 42"),
        ("slides.pptx", pptx.getvalue(), "KnowledgePptxNeedle123"),
        ("page.html", b"<html><body><script>ignoreMe()</script><main>KnowledgeHtmlNeedle123</main></body></html>", "KnowledgeHtmlNeedle123"),
        ("notes.rtf", b"{\\rtf1\\ansi KnowledgeRtfNeedle123}", "KnowledgeRtfNeedle123"),
        ("records.jsonl", b'{"note":"KnowledgeJsonlNeedle123"}\n', "KnowledgeJsonlNeedle123"),
    ]
    stores = [
        UniversalKnowledgeStore(tmp_path / "universal.sqlite3", tmp_path / "universal-objects"),
        KnowledgeStore(tmp_path / "legacy.sqlite3", tmp_path / "legacy-objects"),
    ]
    for store in stores:
        for filename, data, needle in samples:
            detail = store.ingest(filename=filename, data=data, access_class="owner")
            matches = store.search(needle, access_classes={"owner"})
            assert any(item["document_id"] == detail["id"] for item in matches), filename
        with pytest.raises(KnowledgeError, match="Unsupported file type"):
            store.ingest(filename="unknown.bin", data=b"not a supported file")

        restored = store.__class__(tmp_path / f"restored-{store.path.name}", tmp_path / f"restored-{store.path.stem}-objects")
        archive = store.export_portable_archive(access_classes={"owner"})
        restored.import_portable_archive(archive, allowed_access_classes={"owner"})
        for _filename, _data, needle in samples:
            matches = restored.search(needle, access_classes={"owner"})
            assert matches, f"Portable Knowledge archive must preserve {needle}"


def test_knowledge_and_chat_upload_pickers_match_backend_supported_formats():
    import re
    from pathlib import Path

    from knowledge.store import KnowledgeStore

    root = Path(__file__).resolve().parents[1]
    library = (root / "pwa" / "p3-knowledge-library.js").read_text(encoding="utf-8")
    declared = re.search(r"const KNOWLEDGE_SOURCE_FORMATS=\[(.*?)\];", library)
    assert declared, "the Knowledge library must declare its accepted source formats"
    library_formats = set(re.findall(r"'([^']+)'", declared.group(1)))
    assert library_formats == KnowledgeStore.TEXT_EXTENSIONS

    notes = (root / "pwa" / "knowledge-notes.js").read_text(encoding="utf-8")
    notes_accept = re.search(r"input\.multiple\s*=\s*true;\s*input\.accept\s*=\s*'([^']+)'", notes)
    assert notes_accept
    notes_formats = set(notes_accept.group(1).split(",")) - KnowledgeStore.IMAGE_EXTENSIONS - {".zip"}
    assert notes_formats == KnowledgeStore.TEXT_EXTENSIONS

    app = (root / "pwa" / "index.html").read_text(encoding="utf-8")
    chat_accept = re.search(r'id="attachmentInput"[^>]+accept="([^"]+)"', app)
    assert chat_accept
    assert set(chat_accept.group(1).split(",")) == KnowledgeStore.TEXT_EXTENSIONS


def test_universal_knowledge_ocr_status_checks_local_tesseract_readiness(tmp_path, monkeypatch):
    provider = TesseractOcrProvider(command="tesseract-test-binary")
    store = UniversalKnowledgeStore(
        tmp_path / "knowledge.sqlite3", tmp_path / "objects", ocr_provider=provider,
    )

    monkeypatch.setattr(provider, "available_languages", lambda: ())
    assert store.ocr_status()["available"] is False, "an uninstalled/unconfigured local OCR runtime must not advertise image upload support"

    monkeypatch.setattr(provider, "available_languages", lambda: ("eng",))
    assert store.ocr_status()["available"] is True

    def unavailable():
        raise OcrUnavailable("Tesseract is unavailable")

    monkeypatch.setattr(provider, "available_languages", unavailable)
    assert store.ocr_status()["available"] is False, "OCR capability discovery must fail closed"


def test_ollama_vision_ocr_is_local_model_gated_and_transcribes_image(monkeypatch):
    import base64
    import json
    from file_intelligence import ocr

    calls = []

    class Response:
        def __init__(self, payload):
            self.payload = json.dumps(payload).encode("utf-8")

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def read(self, _limit):
            return self.payload

    def fake_build_opener(*handlers):
        assert any(isinstance(handler, ocr.urllib.request.ProxyHandler) and handler.proxies == {} for handler in handlers), \
            "Ollama image requests must bypass configured HTTP proxies"

        class Opener:
            def open(self, request, timeout):
                return fake_open(request, timeout)

        return Opener()

    def fake_open(request, timeout):
        calls.append((request, timeout))
        if request.full_url.endswith("/api/tags"):
            return Response({"models": [{"name": "qwen2.5vl:3b"}]})
        payload = json.loads(request.data)
        assert payload["model"] == "qwen2.5vl:3b"
        assert base64.b64decode(payload["images"][0]) == b"sanitized-png"
        assert payload["stream"] is False
        return Response({"response": "Invoice total 42.00"})

    monkeypatch.setattr(ocr.urllib.request, "build_opener", fake_build_opener)
    provider = OllamaVisionOcrProvider("qwen2.5vl:3b")
    assert provider.external is False
    assert provider.available() is True
    blocks = provider.extract(b"sanitized-png", filename="invoice.png", access_class="private")
    assert blocks[0]["text"] == "Invoice total 42.00"
    assert blocks[0]["metadata"]["model"] == "qwen2.5vl:3b"
    assert all(request.full_url.startswith("http://127.0.0.1:11434/") for request, _ in calls)


def test_universal_knowledge_can_select_local_ollama_ocr_from_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("VISHNU_OLLAMA_OCR_MODEL", "qwen2.5vl:3b")
    store = UniversalKnowledgeStore(tmp_path / "knowledge.sqlite3", tmp_path / "objects")
    assert isinstance(store.ocr_provider, OllamaVisionOcrProvider)
    assert store.ocr_provider.model == "qwen2.5vl:3b"


def test_tesseract_provider_uses_explicit_local_engine_override(monkeypatch):
    import pytesseract

    from file_intelligence.ocr import TesseractOcrProvider

    original_command = pytesseract.pytesseract.tesseract_cmd
    monkeypatch.setattr("file_intelligence.ocr.shutil.which", lambda _name: None)
    monkeypatch.setenv("VISHNU_TESSERACT_CMD", r"C:\Local Tools\Tesseract\tesseract.exe")
    try:
        TesseractOcrProvider()._runtime()
        assert pytesseract.pytesseract.tesseract_cmd == r"C:\Local Tools\Tesseract\tesseract.exe"

        explicit = TesseractOcrProvider(command=r"D:\OCR\tesseract.exe")
        explicit._runtime()
        assert pytesseract.pytesseract.tesseract_cmd == r"D:\OCR\tesseract.exe", "constructor override takes precedence over environment configuration"
    finally:
        pytesseract.pytesseract.tesseract_cmd = original_command


def test_tesseract_provider_finds_standard_windows_install_without_path(tmp_path, monkeypatch):
    import os
    import pytesseract
    import pytest

    if os.name != "nt":
        pytest.skip("Windows standard install discovery applies only on Windows")

    from file_intelligence.ocr import TesseractOcrProvider

    executable = tmp_path / "Tesseract-OCR" / "tesseract.exe"
    executable.parent.mkdir()
    executable.write_bytes(b"test executable placeholder")
    monkeypatch.setenv("ProgramFiles", str(tmp_path))
    monkeypatch.delenv("ProgramW6432", raising=False)
    monkeypatch.delenv("ProgramFiles(x86)", raising=False)
    monkeypatch.delenv("VISHNU_TESSERACT_CMD", raising=False)
    monkeypatch.setattr("file_intelligence.ocr.shutil.which", lambda _name: None)
    original_command = pytesseract.pytesseract.tesseract_cmd
    monkeypatch.setattr(pytesseract.pytesseract, "tesseract_cmd", original_command)

    TesseractOcrProvider()._runtime()

    assert pytesseract.pytesseract.tesseract_cmd == str(executable)


def test_scanned_pdf_ocr_text_and_page_provenance_reach_knowledge_search(tmp_path):
    from reportlab.pdfgen import canvas

    class LocalOcr:
        name = "test-local-ocr"
        external = False

        def extract(self, image_bytes, *, filename, access_class):
            assert image_bytes.startswith(b"\x89PNG\r\n\x1a\n")
            assert filename.endswith("#page=1")
            assert access_class == "owner"
            return [{"text": "ScannedPageNeedle123", "confidence": 0.97, "bbox": [10, 20, 80, 40]}]

    pdf_bytes = io.BytesIO()
    pdf = canvas.Canvas(pdf_bytes)
    pdf.showPage()
    pdf.save()
    store = UniversalKnowledgeStore(
        tmp_path / "knowledge.sqlite3", tmp_path / "objects", ocr_provider=LocalOcr(),
    )

    document = store.ingest(filename="scanned.pdf", data=pdf_bytes.getvalue(), access_class="owner")
    hits = store.search_exact("ScannedPageNeedle123", access_classes={"owner"})

    assert hits and hits[0]["document_id"] == document["id"]
    citation = hits[0]["citation"]
    # Search returns source coordinates; the canonical Knowledge detail retains OCR provenance.
    assert citation["source"]["page"] == 1
    assert citation["source"]["bbox"] == [10, 20, 80, 40]
    assert citation["extraction_method"] == "ocr"
    assert citation["confidence"] == 0.97
    assert hits[0]["confidence"] == 0.97
    stored = store.detail(document["id"])
    assert stored["chunks"][0]["location"]["extraction_method"] == "ocr"
    assert stored["chunks"][0]["location"]["confidence"] == 0.97


def test_knowledge_package_exports_universal_store_without_replacing_legacy_store():
    import knowledge.store as store_module
    from knowledge import KnowledgeStore, UniversalKnowledgeStore as ExportedUniversalKnowledgeStore

    assert KnowledgeStore is store_module.KnowledgeStore
    assert ExportedUniversalKnowledgeStore is UniversalKnowledgeStore


def test_agent_content_tools_are_typed_read_only_and_project_scoped(tmp_path):
    class Registry:
        def __init__(self):
            self.tools = {}

        def register(self, tool):
            self.tools[tool.name] = tool

    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Tool project")
    projects.add_upload(
        project["id"], title="notes.md", media_type="text/markdown", content=b"Agent searchable phrase"
    )

    registry = Registry()
    register_content_tools(registry, SimpleNamespace(data_dir=tmp_path))
    expected = {
        "search_project_content",
        "read_project_content",
        "extract_project_tables",
        "extract_project_forms",
        "search_knowledge_content",
    }
    assert expected.issubset(registry.tools)
    assert all(registry.tools[name].risk == Risk.READ_ONLY for name in expected)
    assert registry.tools["search_project_content"].input_schema["required"] == ["project_id", "query"]
    result = registry.tools["search_project_content"].handler({"project_id": project["id"], "query": "searchable"})
    assert result["project_id"] == project["id"]
    assert result["results"]
    assert result["content_is_untrusted"] is True
