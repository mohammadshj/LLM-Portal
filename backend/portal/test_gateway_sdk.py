"""Loopback-only ASGI integration with a synthetic upstream. No vendor SDK credentials."""

import json
import os
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import skipUnless
from unittest.mock import patch

import httpx
import uvicorn
from django.core.asgi import get_asgi_application
from django.test import TransactionTestCase

from .test_gateway import GatewayFixture
from .models import APIRequest

try:
    import openai
except ImportError:
    openai = None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.calls.append((self.headers.get("Authorization"), data))
        self.send_response(200)
        stream = data.get("stream")
        self.send_header(
            "Content-Type", "text/event-stream" if stream else "application/json"
        )
        self.end_headers()
        usage = {"prompt_tokens": 8, "completion_tokens": 2, "total_tokens": 10}
        if stream:

            def send(body):
                self.wfile.write(b"data: " + json.dumps(body).encode() + b"\n\n")
                self.wfile.flush()

            send({"choices": [{"delta": {"content": "hi"}}]})
            if data.get("seed") == 7:
                self.server.resume.wait(timeout=5)
                return
            send({"choices": [{"delta": {}, "finish_reason": "stop"}]})
            send({"choices": [], "usage": usage})
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            self.wfile.write(
                json.dumps(
                    {
                        "choices": [
                            {"message": {"content": "hi"}, "finish_reason": "stop"}
                        ],
                        "usage": usage,
                    }
                ).encode()
            )


@skipUnless(openai, "Install openai==2.15.0 to run loopback SDK test")
class GatewaySDK(GatewayFixture, TransactionTestCase):
    def setUp(self):
        super().setUp()
        fake = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        fake.calls = []
        fake.resume = threading.Event()
        self.fake = fake
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        self.addCleanup(fake.server_close)
        self.addCleanup(fake.shutdown)
        origin = f"http://127.0.0.1:{fake.server_port}"
        self.conn.base_url = origin + "/v1"
        self.conn.api_key_env = "LLM_FAKE_API_KEY"
        self.conn.save()
        self.secret = secrets.token_urlsafe(24)
        self.enterContext(patch.dict(os.environ, LLM_FAKE_API_KEY=self.secret))
        self.enterContext(
            self.settings(DISCOVERY_LOCAL_ORIGINS={origin}, ALLOWED_HOSTS=["127.0.0.1"])
        )
        server = uvicorn.Server(
            uvicorn.Config(
                get_asgi_application(),
                host="127.0.0.1",
                port=0,
                access_log=False,
                log_config=None,
                lifespan="off",
            )
        )
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 10)
        self.addCleanup(setattr, server, "should_exit", True)
        self.addCleanup(fake.resume.set)
        for _ in range(500):
            if server.started:
                break
            time.sleep(0.01)
        self.assertTrue(server.started)
        port = server.servers[0].sockets[0].getsockname()[1]
        self.sdk = self.enterContext(
            openai.OpenAI(
                api_key=self.raw,
                base_url=f"http://127.0.0.1:{port}/v1",
                max_retries=0,
                http_client=httpx.Client(trust_env=False, timeout=10),
            )
        )

    def test_completions_and_stream(self):
        sdk = self.sdk
        self.assertEqual(sdk.models.list().data[0].id, self.model.public_id)
        self.assertEqual(sdk.models.retrieve(self.model.public_id).object, "model")
        result = sdk.chat.completions.create(**self.data, max_tokens=50)
        self.assertEqual(result.choices[0].message.content, "hi")
        self.assertEqual(result.usage.total_tokens, 10)
        chunks = list(
            sdk.chat.completions.create(
                **self.data, stream=True, stream_options={"include_usage": True}
            )
        )
        self.assertEqual(chunks[1].choices[0].delta.content, "hi")
        self.assertEqual(chunks[-2].choices[0].finish_reason, "stop")
        self.assertEqual(chunks[-1].usage.total_tokens, 10)
        self.assertEqual(self.fake.calls[0][0], "Bearer " + self.secret)
        self.assertEqual(self.fake.calls[0][1]["model"], "same")
        self.assertEqual(self.fake.calls[0][1]["messages"], self.data["messages"])
        with self.assertRaises(openai.BadRequestError) as error:
            sdk.chat.completions.create(**self.data, temperature=10)
        self.assertEqual(error.exception.code, "invalid_request_error")

    def test_disconnect(self):
        with self.sdk.chat.completions.create(
            **self.data, stream=True, seed=7
        ) as stream:
            for event in stream:
                if event.choices[0].delta.content:
                    break
        for _ in range(200):
            if APIRequest.objects.filter(status="cancelled").exists():
                break
            time.sleep(0.02)
        row = APIRequest.objects.get()
        self.assertEqual(row.status, "cancelled")
        self.assertEqual(row.reserved_credit_rial, 0)
        self.assertGreater(row.cost_rial, 0)
