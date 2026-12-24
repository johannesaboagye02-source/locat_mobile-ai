import base64
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import server


class ServerUITests(unittest.TestCase):
    def test_root_serves_browser_voice_tester(self) -> None:
        with patch("server.WARMUP_ON_START", False), TestClient(server.app) as client:
            response = client.get("/")

        self.assertEqual(response.status_code, 200)
        self.assertIn("Kofi Live Voice Navigation Tester", response.text)
        self.assertIn("getUserMedia", response.text)

    def test_tts_endpoint_returns_encoded_wav(self) -> None:
        with (
            patch("server.WARMUP_ON_START", False),
            patch.object(server.tts, "synthesize", return_value=b"wav-data"),
            TestClient(server.app) as client,
        ):
            response = client.post("/api/v1/tts", json={"text": "Akwaaba"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["mime_type"], "audio/wav")
        self.assertEqual(
            base64.b64decode(response.json()["audio_base64"]), b"wav-data"
        )

    def test_websocket_routes_audio_turn_and_streams_tts(self) -> None:
        session_id = "server-ui-test"
        server.ai.reset_session(session_id)
        with (
            patch("server.WARMUP_ON_START", False),
            patch.object(server.asr, "transcribe", return_value="Take me to market"),
            patch.object(server.tts, "synthesize", return_value=b"wav-data"),
            TestClient(server.app) as client,
        ):
            with client.websocket_connect(
                "/ws/live-voice", headers={"origin": "http://testserver"}
            ) as websocket:
                ready = websocket.receive_json()
                self.assertEqual(ready["type"], "ready")
                websocket.send_json(
                    {
                        "type": "config",
                        "session_id": session_id,
                        "language": "en-GH",
                    }
                )
                self.assertEqual(websocket.receive_json()["type"], "configured")
                websocket.send_json(
                    {
                        "type": "audio_turn",
                        "format": "wav",
                        "audio_base64": base64.b64encode(b"input").decode("ascii"),
                    }
                )

                transcript = websocket.receive_json()
                action = websocket.receive_json()
                audio = websocket.receive_json()
                complete = websocket.receive_json()

        self.assertEqual(transcript["type"], "transcript")
        self.assertEqual(transcript["text"], "Take me to market")
        self.assertEqual(action["type"], "ai_action")
        self.assertEqual(action["nav_target"], "market")
        self.assertEqual(audio["type"], "audio_chunk")
        self.assertEqual(base64.b64decode(audio["audio_base64"]), b"wav-data")
        self.assertEqual(complete["type"], "turn_complete")
        server.ai.reset_session(session_id)


if __name__ == "__main__":
    unittest.main()
