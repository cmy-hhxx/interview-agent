"""Regression checks for API key encryption and authenticated settings storage.

Run from backend: python -m scripts.check_llm_key_encryption
All secrets, keys and ciphertext below are public test fixtures.
"""

import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.settings import router
from app.db import Base, get_db
from app.models import User, UserLlmSetting
from app.services.llm import manager


# The SHA-256 digests exercise standard Base64 keys containing +, /, both or neither.
PUBLIC_TEST_SECRETS = {
    "plus_and_slash": "45831cb41879668f7e1ee7e7eda07003bfad442f5b450741b9945ef257490963",
    "plus": "532c0163ecf93abaed050cacc65f35ede9d4a9ad053842df4b3a8d4f295050bc",
    "slash": "c2b445c182e3adcbf6beb6aad3c0d44840725ef51f9744dfb3866ebe86b74c4d",
    "neither": "950ad00f772982872dfa33eb97544fcfde0536af48e867f2fb2ba4a997f4b391",
}

# Fixed token in the existing SHA-256/Fernet format, independent of encrypt_key().
LEGACY_TOKEN = (
    "gAAAAABlU_EAN1uHRRgrR1_04lYMyBLn8CQtMcYPPGdBAD_TgXlqtNVpNTLo8-nkQP2"
    "Xst1rGCCN5xGEsXtDCRzpg4RgHqch9m3eK9YSvqN5o-nt9RHXqbs="
)


class KeyEncryptionTests(unittest.TestCase):
    def test_round_trip_with_each_secret_encoding(self):
        for encoding, secret in PUBLIC_TEST_SECRETS.items():
            with self.subTest(encoding=encoding), patch.object(manager.settings, "jwt_secret", secret):
                plain = "sk-public-round-trip-test"
                encrypted = manager.encrypt_key(plain)
                self.assertNotEqual(encrypted, plain)
                self.assertEqual(manager.decrypt_key(encrypted), plain)

    def test_existing_ciphertext_remains_readable(self):
        with patch.object(manager.settings, "jwt_secret", PUBLIC_TEST_SECRETS["plus_and_slash"]):
            self.assertEqual(manager.decrypt_key(LEGACY_TOKEN), "sk-public-legacy-fixture")

    def test_invalid_or_wrong_secret_ciphertext_does_not_fall_back_to_env_key(self):
        with patch.object(manager.settings, "jwt_secret", PUBLIC_TEST_SECRETS["neither"]):
            for encrypted in ("not-a-fernet-token", LEGACY_TOKEN):
                with self.subTest(encrypted=encrypted), self.assertRaises(HTTPException) as raised:
                    manager.resolve_llm_config("deepseek", "deepseek-v4-flash", encrypted, False)
                self.assertEqual(raised.exception.status_code, 409)


class LlmSettingsTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine, tables=[User.__table__, UserLlmSetting.__table__])
        self.sessions = sessionmaker(bind=engine)
        self.password_hash = "public-test-password-hash"
        with self.sessions() as db:
            user = User(username="encryption-test-user", password_hash=self.password_hash)
            db.add(user)
            db.commit()
            self.user_id = user.id

        def test_db():
            with self.sessions() as db:
                yield db

        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_db] = test_db
        self.client = self.enterContext(TestClient(app, raise_server_exceptions=False))

    def test_default_setting_is_opencode_go(self):
        loaded = self.client.get("/api/settings/llm")
        self.assertEqual(loaded.status_code, 200, loaded.text)
        body = loaded.json()
        self.assertEqual(body["provider"], "opencode-go")
        self.assertEqual(body["model"], "deepseek-v4.1-flash")
        self.assertTrue(body["use_default"])

    def test_resolve_uses_provider_env_key_and_errors_without_one(self):
        with patch.object(manager.settings, "opencode_go_api_key", "sk-public-env-key"):
            resolved = manager.resolve_llm_config("", "", "", True)
            self.assertEqual(resolved["provider"], "opencode-go")
            self.assertEqual(resolved["api_key"], "sk-public-env-key")
        with patch.object(manager.settings, "opencode_go_api_key", ""):
            with self.assertRaises(HTTPException) as raised:
                manager.resolve_llm_config("", "", "", True)
            self.assertEqual(raised.exception.status_code, 409)
            self.assertIn("OPENCODE_GO_API_KEY", str(raised.exception.detail))

    def test_save_read_resolve_and_clear_key(self):
        for encoding, secret in PUBLIC_TEST_SECRETS.items():
            for provider in ("deepseek", "opencode-go"):
                with self.subTest(encoding=encoding, provider=provider), patch.object(
                    manager.settings, "jwt_secret", secret
                ):
                    plain = f"sk-public-test-{encoding}-{provider}"
                    payload = {"provider": provider, "api_key": plain}

                    saved = self.client.put("/api/settings/llm", json=payload)
                    self.assertEqual(saved.status_code, 200, saved.text)
                    self.assertFalse(saved.json()["use_default"])
                    self.assertEqual(saved.json()["provider"], provider)
                    with self.sessions() as db:
                        setting = db.scalars(
                            select(UserLlmSetting).where(UserLlmSetting.user_id == self.user_id)
                        ).one()
                        encrypted = setting.api_key_encrypted
                        self.assertTrue(encrypted)
                        self.assertNotEqual(encrypted, plain)
                        self.assertEqual(setting.is_default, 0)
                        resolved = manager.resolve_llm_config(
                            setting.provider, setting.model, encrypted, bool(setting.is_default),
                        )
                    self.assertEqual(resolved["api_key"], plain)
                    self.assertEqual(resolved["provider"], provider)

                    loaded = self.client.get("/api/settings/llm")
                    self.assertEqual(loaded.status_code, 200, loaded.text)
                    self.assertEqual(loaded.json(), saved.json())
                    for response in (saved, loaded):
                        self.assertNotIn("api_key", response.json())
                        self.assertNotIn("api_key_encrypted", response.json())
                        self.assertNotIn(plain, response.text)
                        self.assertNotIn(encrypted, response.text)

                    payload["api_key"] = ""
                    cleared = self.client.put("/api/settings/llm", json=payload)
                    self.assertEqual(cleared.status_code, 200, cleared.text)
                    # Empty user key falls back to the provider's server-side env key.
                    self.assertTrue(cleared.json()["use_default"])
                    with self.sessions() as db:
                        setting = db.scalars(
                            select(UserLlmSetting).where(UserLlmSetting.user_id == self.user_id)
                        ).one()
                        self.assertEqual(setting.api_key_encrypted, "")
                        self.assertTrue(bool(setting.is_default))


if __name__ == "__main__":
    unittest.main(verbosity=2)
