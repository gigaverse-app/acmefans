"""Worker boundary checks. Run with unittest discover from the project root."""

import asyncio
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, Mock, patch

import av
import broadcast


class WorkerTest(unittest.TestCase):
    def test_only_the_last_viewer_leaving_starts_the_grace_period(self):
        room = MagicMock()
        events = {}
        room.on.side_effect = lambda name, handler: events.update({name: handler})
        standard = broadcast.rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD
        viewer = Mock(kind=standard, attributes={"identity": "fan"})
        service = Mock(kind=standard, attributes={"gv.agent_type": "transcription"})
        recorder = Mock(kind=broadcast.rtc.ParticipantKind.PARTICIPANT_KIND_EGRESS)
        room.remote_participants = {"recorder": recorder, "service": service}
        with patch("broadcast.time.monotonic", return_value=0) as clock:
            left = broadcast.watch_fan_departure(room)
            events["participant_disconnected"](recorder)
            events["participant_disconnected"](service)
            clock.return_value = 30
            self.assertFalse(left())
            events["participant_disconnected"](viewer)
            clock.return_value = 39
            self.assertFalse(left())
            events["participant_connected"](viewer)
            clock.return_value = 45
            self.assertFalse(left())
            room.remote_participants["other"] = viewer
            events["participant_disconnected"](viewer)
            clock.return_value = 60
            self.assertFalse(left())
            del room.remote_participants["other"]
            events["participant_disconnected"](viewer)
            clock.return_value = 70
            events["participant_connected"](service)
            self.assertTrue(left())

    @patch.dict(os.environ, DEADLINE_MS="1", DURATION_SECONDS="300")
    @patch("broadcast.callback")
    @patch("broadcast.fetch_sample")
    def test_late_worker_ends_without_loading_the_clip(self, fetch, notify):
        asyncio.run(broadcast.main())
        fetch.assert_not_called()
        notify.assert_called_once_with("ended")

    def test_snapshot_media_uses_only_the_bundled_clip(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "host.mp4"
            dest = Path(folder) / "copy.mp4"
            shutil.copyfile(Path(__file__).parent / "media" / "host.mp4", source)
            with patch.object(
                broadcast, "__file__", str(Path(folder) / "broadcast.py")
            ):
                broadcast.fetch_sample("snapshot://host.mp4", dest)
                self.assertEqual(dest.read_bytes(), source.read_bytes())
                with av.open(str(dest)) as clip:
                    self.assertTrue(clip.streams.audio)
                    self.assertTrue(clip.streams.video)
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

    @patch.dict(
        os.environ, MEDIA_URL="http://example.invalid/clip", DEADLINE_MS="4102444800000"
    )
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
