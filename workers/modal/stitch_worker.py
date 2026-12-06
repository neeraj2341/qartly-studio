"""CPU stitch worker: edge-tts narration + word-timed SRT, FFmpeg Ken Burns on stills,
smooth eased pan/zoom on user-uploaded source images, FPS/resolution normalization for
ComfyUI + Google Flow clips, audio mix, final MP4.

Runs on CPU only (billed per core-second). No region, no Sandbox, 20s scaledown.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import tempfile
import time

from common import (
    SCALEDOWN_WINDOW,
    STITCH_CPU_CORES,
    app,
    cost_usd,
    download_file,
    report_webhook,
    secrets,
    stitch_image,
    upload_to_supabase,
)

KB_ZOOM = 1.15  # Ken Burns travel
UPLOAD_ZOOM = 1.12  # gentler travel for uploaded photos (products, faces) so less gets cropped
UPLOAD_SUPERSAMPLE = 3  # canvas = 3x output → zoompan's integer crop steps are 1/3 output px
UPLOAD_MAX_BYTES = 30 * 1024 * 1024
UPLOAD_ASPECT_TOLERANCE = 0.15  # beyond this the photo is letterboxed over a blurred fill
MAX_SLOWDOWN = 1.5  # slow AI clips up to 1.5x before holding the last frame
X264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]


def run(cmd: list[str], cwd: str | None = None) -> None:
    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"{cmd[0]} failed ({proc.returncode}): {proc.stderr[-2000:]}")


def probe(path: str) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", path],
        capture_output=True, text=True, check=True,
    ).stdout
    data = json.loads(out)
    v = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    a = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fps = None
    if v and v.get("avg_frame_rate") and v["avg_frame_rate"] != "0/0":
        n, d = v["avg_frame_rate"].split("/")
        fps = float(n) / float(d) if float(d) else None
    return {
        "duration": float(data.get("format", {}).get("duration") or 0),
        "width": int(v["width"]) if v else 0,
        "height": int(v["height"]) if v else 0,
        "fps": fps,
        "has_audio": a is not None,
    }


# ---------------------------------------------------------------------------
# Narration (edge-tts) + captions
# ---------------------------------------------------------------------------


async def _tts(text: str, voice: str, out_mp3: str) -> list[tuple[float, float, str]]:
    import edge_tts

    try:
        comm = edge_tts.Communicate(text, voice, boundary="WordBoundary")
    except TypeError:  # older edge-tts: word boundaries are the default
        comm = edge_tts.Communicate(text, voice)
    words: list[tuple[float, float, str]] = []
    with open(out_mp3, "wb") as f:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start = chunk["offset"] / 1e7
                words.append((start, start + chunk["duration"] / 1e7, chunk["text"]))
    return words


def tts(text: str, voice: str, out_mp3: str) -> tuple[list[tuple[float, float, str]], float]:
    words: list[tuple[float, float, str]] = []
    for attempt in range(3):
        try:
            words = asyncio.run(_tts(text, voice, out_mp3))
            break
        except Exception as e:  # noqa: BLE001 — edge-tts is a free network service; retry
            if attempt == 2:
                raise RuntimeError(f"edge-tts failed: {e}") from e
            time.sleep(2 * (attempt + 1))
    dur = probe(out_mp3)["duration"]
    if not words:  # sentence boundaries only → spread words evenly
        tokens = text.split()
        if len(tokens) <= 1 and len(text) > 12:  # CJK / unspaced scripts → character groups
            tokens = [text[i : i + 4] for i in range(0, len(text), 4)]
        step = dur / max(1, len(tokens))
        words = [(i * step, (i + 1) * step, w) for i, w in enumerate(tokens)]
    return words, dur


def srt_time(t: float) -> str:
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


SENTENCE_ENDS = (".", "!", "?", ",", ";", ":", "。", "、", "！", "？", "，", "；", "：", "।", "॥", "؟", "،")


def caption_chunks(
    words: list[tuple[float, float, str]], offset: float, max_words: int, max_sec: float = 2.8, joiner: str = " ", max_chars: int = 0
):
    """Groups word timings into caption cues. CJK passes joiner="" and a character budget."""
    chunk: list[tuple[float, float, str]] = []

    def text_of(c):
        return joiner.join(x[2].strip() if joiner == "" else x[2] for x in c)

    for w in words:
        chunk.append(w)
        ends_sentence = w[2].rstrip().endswith(SENTENCE_ENDS)
        too_long = len(text_of(chunk)) >= max_chars if max_chars else len(chunk) >= max_words
        if too_long or (chunk[-1][1] - chunk[0][0]) >= max_sec or ends_sentence:
            yield offset + chunk[0][0], offset + chunk[-1][1], text_of(chunk)
            chunk = []
    if chunk:
        yield offset + chunk[0][0], offset + chunk[-1][1], text_of(chunk)


# ---------------------------------------------------------------------------
# Visual segments
# ---------------------------------------------------------------------------


def ken_burns_filter(motion: str, w: int, h: int, fps: int, frames: int) -> str:
    n = max(1, frames - 1)
    z = KB_ZOOM
    cx, cy = "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"
    exprs = {
        "zoom_in": (f"1+{z - 1:.3f}*on/{n}", cx, cy),
        "zoom_out": (f"{z:.3f}-{z - 1:.3f}*on/{n}", cx, cy),
        "pan_left": (f"{z:.3f}", f"(iw-iw/zoom)*(1-on/{n})", cy),
        "pan_right": (f"{z:.3f}", f"(iw-iw/zoom)*on/{n}", cy),
        "pan_up": (f"{z:.3f}", cx, f"(ih-ih/zoom)*(1-on/{n})"),
        "pan_down": (f"{z:.3f}", cx, f"(ih-ih/zoom)*on/{n}"),
        "static": ("1.0", cx, cy),
    }
    zexp, xexp, yexp = exprs.get(motion, exprs["zoom_in"])
    # Upscale 2x first so zoompan's integer positioning doesn't jitter.
    return (
        f"scale={w * 2}:{h * 2}:force_original_aspect_ratio=increase,crop={w * 2}:{h * 2},"
        f"zoompan=z='{zexp}':x='{xexp}':y='{yexp}':d={frames}:s={w}x{h}:fps={fps},"
        f"setsar=1,format=yuv420p"
    )


def still_segment(image: str, out: str, motion: str, dur: float, w: int, h: int, fps: int) -> None:
    frames = max(1, round(dur * fps))
    run(["ffmpeg", "-y", "-i", image, "-vf", ken_burns_filter(motion, w, h, fps, frames),
         "-frames:v", str(frames), "-r", str(fps), "-an", *X264, out])


def prepare_upload_canvas(src: str, out_png: str, w: int, h: int, ss: int = UPLOAD_SUPERSAMPLE) -> None:
    """Builds an upright RGB canvas at ss× the output size from a user photo.
    Close aspect ratios are cover-cropped; others are fitted whole over a blurred,
    dimmed copy of themselves so products/people are never cut off."""
    from PIL import Image, ImageEnhance, ImageFilter, ImageOps

    cw, ch = w * ss, h * ss
    with Image.open(src) as raw:
        im = ImageOps.exif_transpose(raw)
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            flat = Image.new("RGB", im.size, (0, 0, 0))
            flat.paste(im, mask=im.split()[-1])
            im = flat
        im = im.convert("RGB")
    ratio, want = im.width / im.height, w / h
    if abs(ratio - want) / want <= UPLOAD_ASPECT_TOLERANCE:
        canvas = ImageOps.fit(im, (cw, ch), Image.Resampling.LANCZOS, centering=(0.5, 0.45))
    else:
        small = ImageOps.fit(im, (max(16, cw // 24), max(16, ch // 24)), Image.Resampling.BILINEAR)
        bg = small.filter(ImageFilter.GaussianBlur(radius=3)).resize((cw, ch), Image.Resampling.BICUBIC)
        canvas = ImageEnhance.Brightness(bg).enhance(0.55)
        fg = ImageOps.contain(im, (cw, ch), Image.Resampling.LANCZOS)
        canvas.paste(fg, ((cw - fg.width) // 2, (ch - fg.height) // 2))
    canvas.save(out_png, "PNG", compress_level=1)


def smooth_pan_zoom_filter(motion: str, w: int, h: int, fps: int, frames: int) -> str:
    """Ease-in-out (smoothstep) pan/zoom over a supersampled canvas of exactly ss×(w×h).
    RGB input avoids chroma-alignment rounding, so sub-pixel steps stay smooth."""
    n = max(1, frames - 1)
    t = f"(on/{n})"
    e = f"({t}*{t}*(3-2*{t}))"  # smoothstep 0→1 with zero velocity at both ends
    z = UPLOAD_ZOOM
    cx, cy = "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"
    exprs = {
        "zoom_in": (f"1+{z - 1:.4f}*{e}", cx, cy),
        "zoom_out": (f"{z:.4f}-{z - 1:.4f}*{e}", cx, cy),
        "pan_left": (f"{z:.4f}", f"(iw-iw/zoom)*(1-{e})", cy),
        "pan_right": (f"{z:.4f}", f"(iw-iw/zoom)*{e}", cy),
        "pan_up": (f"{z:.4f}", cx, f"(ih-ih/zoom)*(1-{e})"),
        "pan_down": (f"{z:.4f}", cx, f"(ih-ih/zoom)*{e}"),
        "static": ("1.0", cx, cy),
    }
    zexp, xexp, yexp = exprs.get(motion, exprs["zoom_in"])
    return (
        f"format=rgb24,zoompan=z='{zexp}':x='{xexp}':y='{yexp}':d={frames}:s={w}x{h}:fps={fps},"
        f"setsar=1,format=yuv420p"
    )


def upload_still_segment(image: str, out: str, motion: str, dur: float, w: int, h: int, fps: int) -> None:
    """Uploaded source image → smooth pan/zoom segment (same encode params as other segments)."""
    frames = max(1, round(dur * fps))
    canvas = os.path.splitext(image)[0] + "_canvas.png"
    prepare_upload_canvas(image, canvas, w, h)
    try:
        run(["ffmpeg", "-y", "-i", canvas,
             "-vf", smooth_pan_zoom_filter(motion, w, h, fps, frames),
             "-frames:v", str(frames), "-r", str(fps), "-an", *X264, out])
    finally:
        try:
            os.remove(canvas)
        except OSError:
            pass


def clip_segment(clip: str, out: str, dur: float, w: int, h: int, fps: int) -> tuple[float, list[str]]:
    """Normalizes size/fps; slows up to 1.5x, then holds the last frame. Returns (speed factor, warnings)."""
    info = probe(clip)
    warnings: list[str] = []
    if info["fps"] and abs(info["fps"] - fps) > 0.6:
        warnings.append(f"conformed {info['fps']:.2f}fps → {fps}fps")
    src = max(0.1, info["duration"])
    factor = min(MAX_SLOWDOWN, max(1.0, dur / src))
    hold = max(0.0, dur - src * factor)
    vf = (
        f"setpts={factor:.4f}*PTS,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},"
        f"fps={fps},setsar=1,format=yuv420p"
    )
    if hold > 0.01:
        vf += f",tpad=stop_mode=clone:stop_duration={hold:.3f}"
    run(["ffmpeg", "-y", "-i", clip, "-vf", vf, "-t", f"{dur:.3f}", "-an", *X264, "-r", str(fps), out])
    return factor, warnings


def audio_segment(out_wav: str, dur: float, voice: str | None, bed: str | None, bed_factor: float) -> None:
    """Narration (padded) mixed with the clip's own audio at -12dB, exactly `dur` seconds."""
    inputs: list[str] = []
    filters: list[str] = []
    labels: list[str] = []
    if voice:
        inputs += ["-i", voice]
        filters.append(f"[{len(labels)}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:{dur:.3f}[v]")
        labels.append("[v]")
    if bed:
        inputs += ["-i", bed]
        tempo = f"atempo={1 / bed_factor:.4f}," if bed_factor > 1.001 else ""
        filters.append(
            f"[{len(labels)}:a]{tempo}aresample=48000,aformat=channel_layouts=stereo,volume=0.25,apad,atrim=0:{dur:.3f}[b]"
        )
        labels.append("[b]")
    if not labels:
        run(["ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", f"{dur:.3f}", "-c:a", "pcm_s16le", out_wav])
        return
    if len(labels) == 2:
        filters.append("[v][b]amix=inputs=2:duration=longest:normalize=0[out]")
        out_label = "[out]"
    else:
        out_label = labels[0]
    run(["ffmpeg", "-y", *inputs, "-filter_complex", ";".join(filters), "-map", out_label,
         "-t", f"{dur:.3f}", "-c:a", "pcm_s16le", out_wav])


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


@app.function(
    image=stitch_image,
    cpu=STITCH_CPU_CORES,
    memory=4096,
    secrets=secrets,
    scaledown_window=SCALEDOWN_WINDOW,
    timeout=2 * 60 * 60,
)
def stitch_video(job: dict) -> dict:
    t0 = time.time()
    report_webhook(job["webhook_url"], {"job_id": job["job_id"], "status": "started"})
    work = tempfile.mkdtemp(prefix="qartly-stitch-")
    try:
        result = _stitch(job, work)
        seconds = time.time() - t0
        result |= {
            "job_id": job["job_id"],
            "status": "succeeded",
            "gpu_seconds": round(seconds, 2),
            "cost_usd": cost_usd("CPU", seconds, STITCH_CPU_CORES),
        }
    except Exception as e:  # noqa: BLE001
        seconds = time.time() - t0
        print(f"[qartly] stitch failed: {e}")
        result = {
            "job_id": job["job_id"],
            "status": "failed",
            "error": str(e)[:1500],
            "gpu_seconds": round(seconds, 2),
            "cost_usd": cost_usd("CPU", seconds, STITCH_CPU_CORES),
        }
    finally:
        shutil.rmtree(work, ignore_errors=True)
    report_webhook(job["webhook_url"], result)
    return result


def _stitch(job: dict, work: str) -> dict:
    w, h, fps = int(job["width"]), int(job["height"]), int(job["fps"])
    vertical = h > w
    beats = sorted(job["beats"], key=lambda b: b["index"])
    video_list, audio_list, srt_entries, warnings = [], [], [], []
    cursor = 0.0
    # Languages without spaces between words (ja, zh) build captions from characters.
    no_spaces = bool(job.get("caption_no_spaces"))
    caption_font = str(job.get("caption_font") or "Noto Sans").replace("'", "").replace(",", "")

    for b in beats:
        i = b["index"]
        is_upload = b.get("source") == "upload" and b["asset_kind"] == "image"
        ext = ".img" if is_upload else ".png" if b["asset_kind"] == "image" else ".mp4"
        asset = download_file(
            b["asset_url"], os.path.join(work, f"asset_{i:04}{ext}"), max_bytes=UPLOAD_MAX_BYTES if is_upload else None
        )

        narration = (b.get("narration") or "").strip()
        voice_path, words, voice_dur = None, [], 0.0
        if narration:
            voice_path = os.path.join(work, f"voice_{i:04}.mp3")
            words, voice_dur = tts(narration, b.get("voice") or job["voice"], voice_path)
        seg_dur = max(float(b["duration_sec"]), voice_dur + 0.35)

        seg = os.path.join(work, f"seg_{i:04}.mp4")
        bed, factor = None, 1.0
        if is_upload:
            upload_still_segment(asset, seg, b.get("camera_motion", "zoom_in"), seg_dur, w, h, fps)
        elif b["asset_kind"] == "image":
            still_segment(asset, seg, b.get("camera_motion", "zoom_in"), seg_dur, w, h, fps)
        else:
            factor, warns = clip_segment(asset, seg, seg_dur, w, h, fps)
            warnings += [f"beat {i + 1}: {x}" for x in warns]
            if probe(asset)["has_audio"]:
                bed = asset  # e.g. Google Flow / Veo clips with native audio
        wav = os.path.join(work, f"aud_{i:04}.wav")
        audio_segment(wav, seg_dur, voice_path, bed, factor)

        video_list.append(seg)
        audio_list.append(wav)
        for start, end, text in caption_chunks(
            words,
            cursor,
            max_words=4 if vertical else 7,
            joiner="" if no_spaces else " ",
            max_chars=(12 if vertical else 22) if no_spaces else 0,
        ):
            srt_entries.append((start, min(end, cursor + seg_dur), text))
        cursor += seg_dur

    # Concat (identical encode params → stream copy).
    vlist = os.path.join(work, "video.txt")
    alist = os.path.join(work, "audio.txt")
    with open(vlist, "w") as f:
        f.writelines(f"file '{p}'\n" for p in video_list)
    with open(alist, "w") as f:
        f.writelines(f"file '{p}'\n" for p in audio_list)
    run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", vlist, "-c", "copy", os.path.join(work, "video.mp4")])
    run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", alist, "-c", "copy", os.path.join(work, "audio.wav")])

    srt_path = os.path.join(work, "captions.srt")
    # Strict UTF-8 (no BOM), LF line endings: what YouTube and every player expect.
    with open(srt_path, "w", encoding="utf-8", newline=chr(10)) as f:
        for n, (s, e, text) in enumerate(srt_entries, 1):
            f.write(f"{n}\n{srt_time(s)} --> {srt_time(max(e, s + 0.3))}\n{text}\n\n")

    final = os.path.join(work, "final.mp4")
    cmd = ["ffmpeg", "-y", "-i", "video.mp4", "-i", "audio.wav", "-map", "0:v", "-map", "1:a"]
    if job.get("burn_captions") and srt_entries:
        style = (
            f"FontName={caption_font},Bold=1,Outline=2,Shadow=0,BorderStyle=1,Alignment=2,"
            + ("FontSize=13,MarginV=70" if vertical else "FontSize=18,MarginV=28")
        )
        cmd += ["-vf", f"subtitles=captions.srt:charenc=UTF-8:force_style='{style}'", *X264]
    else:
        cmd += ["-c:v", "copy"]
    cmd += ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", "-shortest", "final.mp4"]
    run(cmd, cwd=work)

    upload_to_supabase(final, job["bucket"], job["output_video_path"], "video/mp4")
    upload_to_supabase(srt_path, job["bucket"], job["output_srt_path"], "application/x-subrip; charset=utf-8")
    if warnings:
        print("[qartly] stitch warnings:", "; ".join(warnings))
    return {
        "outputs": {
            "video_path": job["output_video_path"],
            "srt_path": job["output_srt_path"],
            "duration_sec": round(probe(final)["duration"], 2),
        },
        "warnings": warnings,
    }
