from __future__ import annotations

import io
import wave

import pytest

import knowledge.universal_store as universal_module
from file_intelligence import LocalMediaDecoder
from knowledge import UniversalKnowledgeStore
from knowledge.store import KnowledgeError


def _wav_bytes():
    buffer=io.BytesIO()
    with wave.open(buffer,"wb") as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(16000)
        stream.writeframes(b"\\x00\\x00"*16000)
    return buffer.getvalue()


class _LocalSpeech:
    name="fixture-local-speech"
    external=False
    def available(self): return True
    def transcribe(self,wav_bytes,*,filename="audio.wav",language=None):
        assert wav_bytes.startswith(b"RIFF")
        return [{"text":"Private audio marker 6426","start":0.2,"end":0.8,"language":"en"}]


def test_media_uploads_fail_closed_without_a_local_provider(tmp_path,monkeypatch):
    monkeypatch.delenv("VISHNU_WHISPER_MODEL",raising=False)
    store=UniversalKnowledgeStore(tmp_path/"knowledge.sqlite3",tmp_path/"objects")

    assert store.media_status["audio_formats"]==[]
    assert ".wav" not in store.media_status["supported_formats"]
    with pytest.raises(KnowledgeError,match="Unsupported file type"):
        store.ingest(filename="meeting.wav",data=_wav_bytes(),access_class="owner")


def test_local_audio_is_exposed_and_indexed_with_timestamped_transcript(tmp_path,monkeypatch):
    speech=_LocalSpeech()
    monkeypatch.setattr(universal_module,"discover_local_speech_provider",lambda:speech)
    monkeypatch.setattr(LocalMediaDecoder,"available",classmethod(lambda _cls: True))
    store=UniversalKnowledgeStore(tmp_path/"knowledge.sqlite3",tmp_path/"objects")

    assert store.media_status["available"] is True
    assert ".wav" in store.media_status["audio_formats"]
    record=store.ingest(filename="meeting.wav",data=_wav_bytes(),access_class="private")
    result=store.search("Private audio marker",access_classes={"private"})

    assert result and result[0]["document_id"]==record["id"]
    assert result[0]["excerpt"]=="Private audio marker 6426"
    assert result[0]["citation"]["location"]["timestamp_start"]==0.2
    assert result[0]["citation"]["location"]["extraction_method"]=="speech"
