"""Publish a prerecorded camera and microphone for one authorized booking."""

import asyncio
import json
import os
import time
import urllib.request
from collections.abc import Callable
from contextlib import AsyncExitStack
from pathlib import Path
from urllib.parse import urlsplit

import av
from livekit import rtc

RATE = 48000
WIDTH, HEIGHT = 640, 360


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never forward the callback bearer token to a redirect destination."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def callback(status: str) -> None:
    url = os.environ["CALLBACK_URL"]
    if urlsplit(url).scheme != "https":
        raise ValueError("Expected an HTTPS callback")
    request = urllib.request.Request(
        url,
        data=json.dumps(
            {
                "roomId": os.environ["ROOM_ID"],
                "scheduledEventId": os.environ["SCHEDULED_EVENT_ID"],
                "status": status,
            }
        ).encode(),
        headers={
            "Authorization": "Bearer " + os.environ["CALLBACK_TOKEN"],
            "Content-Type": "application/json",
        },
    )
    opener = urllib.request.build_opener(NoRedirect)
    for delay in (0, 1, 3):
        time.sleep(delay)
        try:
            with opener.open(request, timeout=5):
                return
        except OSError:
            continue
    raise RuntimeError("Callback not acknowledged")


def fetch_sample(url: str, dest: Path) -> None:
    if url == "snapshot://host.mp4":
        source = Path(__file__).with_name("host.mp4").open("rb")
    elif urlsplit(url).scheme == "https":
        source = urllib.request.build_opener(NoRedirect).open(url, timeout=12)
    else:
        raise ValueError("Expected an HTTPS media source")
    with source as response, dest.open("wb") as output:
        while chunk := response.read(1024 * 1024):
            if output.tell() + len(chunk) > 128 * 1024 * 1024:
                raise ValueError("Media exceeds 128 MiB")
            output.write(chunk)


async def broadcast(
    url: str,
    token: str,
    sid: str,
    path: Path,
    duration: int,
    on_ready: Callable[[], None],
) -> None:
    """Use the same LiveKit camera + microphone model as gv scenario hold."""
    room = rtc.Room()
    async with AsyncExitStack() as stack:
        clip = stack.enter_context(
            av.open(str(path), format="mp4", options={"protocol_whitelist": "file"})
        )
        if not clip.streams.video or not clip.streams.audio:
            raise ValueError("Both video and audio required")
        fps = float(clip.streams.video[0].average_rate)
        if not 1 <= fps <= 60:
            raise ValueError("Invalid media rate")
        await asyncio.wait_for(
            room.connect(url, token, rtc.RoomOptions(auto_subscribe=False)), 20
        )
        stack.push_async_callback(room.disconnect)
        if await asyncio.wait_for(room.sid, 5) != sid:
            raise ValueError("Unexpected room")
        video = rtc.VideoSource(WIDTH, HEIGHT)
        audio = rtc.AudioSource(RATE, 1, queue_size_ms=200)
        stack.push_async_callback(video.aclose)
        stack.push_async_callback(audio.aclose)
        for track, source in (
            (
                rtc.LocalVideoTrack.create_video_track("camera", video),
                rtc.TrackSource.SOURCE_CAMERA,
            ),
            (
                rtc.LocalAudioTrack.create_audio_track("microphone", audio),
                rtc.TrackSource.SOURCE_MICROPHONE,
            ),
        ):
            await room.local_participant.publish_track(
                track, rtc.TrackPublishOptions(source=source)
            )
        sync = rtc.AVSynchronizer(audio_source=audio, video_source=video, video_fps=fps)
        stack.push_async_callback(sync.aclose)
        started = time.monotonic()
        ready: asyncio.Task[None] | None = None

        # Finish any in-flight ready request before sending a terminal callback.
        async def finish_ready() -> None:
            if ready is not None:
                await asyncio.shield(ready)

        stack.push_async_callback(finish_ready)
        while time.monotonic() - started < duration:
            resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
            pictures = samples = 0
            for frame in clip.decode(video=0, audio=0):
                if not room.isconnected():
                    raise ConnectionError("Host disconnected")
                if isinstance(frame, av.VideoFrame):
                    pixels = frame.reformat(
                        width=WIDTH, height=HEIGHT, format="yuv420p"
                    ).to_ndarray()
                    await sync.push(
                        rtc.VideoFrame(
                            WIDTH, HEIGHT, rtc.VideoBufferType.I420, pixels.tobytes()
                        )
                    )
                    pictures += 1
                else:
                    for pcm in resampler.resample(frame):
                        await sync.push(
                            rtc.AudioFrame(
                                pcm.to_ndarray().tobytes(), RATE, 1, pcm.samples
                            )
                        )
                        samples += pcm.samples
                if ready is None and pictures >= 3 and samples >= RATE // 10:
                    ready = asyncio.create_task(asyncio.to_thread(on_ready))
                if ready is not None and ready.done():
                    ready.result()
                if time.monotonic() - started >= duration:
                    break
            if not pictures or not samples:
                raise ValueError("Empty media track")
            clip.seek(0)
        if ready is None:
            raise ValueError("Media never became ready")


async def main() -> None:
    import tempfile

    status = "failed"
    try:
        with tempfile.TemporaryDirectory() as folder:
            media = Path(folder) / "clip.mp4"
            await asyncio.to_thread(fetch_sample, os.environ["MEDIA_URL"], media)
            duration = int(os.environ["DURATION_SECONDS"])
            if not 1 <= duration <= 1800:
                raise ValueError("Invalid duration")
            async with asyncio.timeout(duration + 45):
                await broadcast(
                    os.environ["LIVEKIT_URL"],
                    os.environ["LIVEKIT_TOKEN"],
                    os.environ["ROOM_ID"],
                    media,
                    duration,
                    lambda: callback("ready"),
                )
            status = "ended"
    finally:
        await asyncio.to_thread(callback, status)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as exc:  # noqa: BLE001 - redact all provider failures at exit
        # Network exceptions may include the signed URL or a credential.
        raise SystemExit(f"Broadcast failed ({type(exc).__name__})") from None
