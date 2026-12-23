"""Worker boundary checks. Run with unittest discover from the project root."""

import asyncio
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, Mock, patch

import broadcast


class WorkerTest(unittest.TestCase):
    def test_snapshot_media_uses_only_the_bundled_clip(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "host.mp4"
            dest = Path(folder) / "copy.mp4"
            source.write_bytes(b"test clip")
            with patch.object(
                broadcast, "__file__", str(Path(folder) / "broadcast.py")
            ):
                broadcast.fetch_sample("snapshot://host.mp4", dest)
                self.assertEqual(dest.read_bytes(), source.read_bytes())
                with self.assertRaisesRegex(ValueError, "HTTPS"):
                    broadcast.fetch_sample("snapshot://other.mp4", dest)

    @patch.dict(
        os.environ,
        CALLBACK_URL="https://example.invalid/notify",
        CALLBACK_TOKEN="attempt",
        SCHEDULED_EVENT_ID="event",
        ROOM_ID="room",
    )
    @patch("broadcast.time.sleep")
    @patch("broadcast.urllib.request.build_opener")
    def test_callback_retries_same_attempt(self, opener, _sleep):
        send = opener.return_value.open
        send.side_effect = [TimeoutError(), MagicMock()]
        broadcast.callback("ready")
        self.assertEqual(send.call_count, 2)
        for attempt in send.call_args_list:
            request = attempt.args[0]
            self.assertEqual(request.get_header("Authorization"), "Bearer attempt")
            self.assertEqual(
                json.loads(request.data),
                {
                    "scheduledEventId": "event",
                    "roomId": "room",
                    "status": "ready",
                },
            )

    @patch.dict(os.environ, MEDIA_URL="http://example.invalid/clip")
    @patch("broadcast.callback")
    def test_media_error_only_signals_failure(self, ack):
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            asyncio.run(broadcast.main())
        ack.assert_called_once_with("failed")

    @patch("broadcast.rtc.Room")
    @patch("broadcast.av.open")
    def test_wrong_room_disconnects_before_publication(self, media, make_room):
        media.return_value.__enter__.return_value.streams.video[0].average_rate = 30
        room = make_room.return_value
        room.connect = AsyncMock()
        room.disconnect = AsyncMock()
        room.sid = asyncio.sleep(0, result="another")
        ready = Mock()
        with self.assertRaisesRegex(ValueError, "Unexpected room"):
            asyncio.run(
                broadcast.broadcast(
                    "wss://example.invalid", "short", "expected", Path("clip"), 5, ready
                )
            )
        ready.assert_not_called()
        room.local_participant.publish_track.assert_not_called()
        room.disconnect.assert_awaited_once()
