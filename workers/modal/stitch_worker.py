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
    fit_photo_canvas,
    report_webhook,
    secrets,
    stitch_image,
    upload_to_supabase,
)

# Ken Burns: travel grows with the shot length but is capped, so a 3 s shot never "lunges".
KB_RATE_PER_SEC = 0.03  # 3 % zoom (or pan room) per second…
KB_MAX_TRAVEL = 0.12  # …up to 12 % for long shots
SUPERSAMPLE = 3  # canvas = 3x output → zoompan's integer crop steps are 1/3 output px (no shimmer)
UPLOAD_MAX_BYTES = 30 * 1024 * 1024
# Shot length follows the voice: a little air after each line, a short tail on the last one.
LINE_TAIL_SEC = 0.25
MAX_EXTRA_AIR_SEC = 0.6  # planned beat time beyond the speech we keep (mid-video only)
END_TAIL_SEC = 0.45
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
# Words a caption line should not end on ("…batches without / preservatives").
WEAK_ENDINGS = frozenset(
    "a an the and or but nor so of in on at to for from by with without into onto over under about "
    "as than your our my their his her its this that these those is are was were be will can".split()
)


def _norm(token: str) -> str:
    return "".join(ch for ch in token.casefold() if ch.isalnum())


def restore_punctuation(words: list[tuple[float, float, str]], narration: str) -> list[tuple[float, float, str]]:
    """edge-tts word boundaries carry bare words ("nimki", not "nimki,"). Re-attach each
    word's punctuation from the narration text so captions can break at phrase ends."""
    tokens = narration.split()
    if not tokens or not words:
        return words
    out, j = [], 0
    for start, end, text in words:
        key = _norm(text)
        found = None
        for k in range(j, min(j + 4, len(tokens))):  # small look-ahead tolerates odd tokens
            if key and _norm(tokens[k]) == key:
                found = k
                break
        if found is None:
            out.append((start, end, text))
            continue
        out.append((start, end, tokens[found]))
        j = found + 1
    return out


def caption_cues(
    words: list[tuple[float, float, str]],
    max_chars: int,
    max_words: int,
    max_sec: float = 3.2,
    joiner: str = " ",
) -> list[tuple[float, float, str]]:
    """Phrase-aware caption cues (times relative to the segment).

    Breaks at punctuation first; a phrase too long for one cue is split into balanced parts
    (5 words → 3 + 2, never 4 + 1) and a part never ends on a weak word like "without".
    Cues are held until the next one starts (no blinking gaps)."""
    if not words:
        return []
    spaced = joiner == " "
    text_of = lambda ws: joiner.join(w[2].strip() for w in ws)  # noqa: E731

    phrases, cur = [], []
    for w in words:
        cur.append(w)
        if w[2].rstrip().endswith(SENTENCE_ENDS):
            phrases.append(cur)
            cur = []
    if cur:
        phrases.append(cur)

    def fits(ws):
        return len(text_of(ws)) <= max_chars and len(ws) <= max_words and ws[-1][1] - ws[0][0] <= max_sec

    # Fold a tiny clause ("Yes,") into the next phrase when both fit one caption.
    merged = []
    for ph in phrases:
        if merged and len(merged[-1]) <= 2 and not merged[-1][-1][2].rstrip().endswith((".", "!", "?", "。", "！", "？")) and fits(merged[-1] + ph):
            merged[-1] = merged[-1] + ph
        else:
            merged.append(ph)

    groups = []
    for ph in merged:
        if fits(ph):
            groups.append(ph)
            continue
        n = max(
            -(-len(text_of(ph)) // max_chars),
            -(-len(ph) // max_words),
            int(-(-(ph[-1][1] - ph[0][0]) // max_sec)),
            2,
        )
        n = min(n, len(ph))
        # Balanced cut points by character weight, then nudged off weak words.
        total = sum(len(w[2].strip()) + 1 for w in ph)
        cuts, acc, target = [], 0, total / n
        for i, w in enumerate(ph[:-1]):
            acc += len(w[2].strip()) + 1
            if acc >= target * (len(cuts) + 1) and len(cuts) < n - 1:
                cuts.append(i + 1)
        if spaced:
            fixed = []
            for c in cuts:
                lo = fixed[-1] + 1 if fixed else 1
                if _norm(ph[c - 1][2]) in WEAK_ENDINGS:
                    if c + 1 < len(ph) and _norm(ph[c][2]) not in WEAK_ENDINGS:
                        c += 1  # "without | preservatives" → keep them together
                    elif c - 1 >= lo:
                        c -= 1
                fixed.append(c)
            cuts = sorted(set(c for c in fixed if 0 < c < len(ph)))
        bounds = [0, *cuts, len(ph)]
        groups += [ph[a:b] for a, b in zip(bounds, bounds[1:]) if b > a]

    cues = []
    for i, g in enumerate(groups):
        start = g[0][0]
        end = g[-1][1] + 0.25
        if i + 1 < len(groups):
            nxt = groups[i + 1][0][0]
            end = nxt if nxt - g[-1][1] < 0.6 else min(end, nxt)
        end = max(end, start + 0.7)
        if i + 1 < len(groups):
            end = min(end, groups[i + 1][0][0])
        cues.append((start, end, text_of(g)))
    return cues


def ass_time(t: float) -> str:
    cs = int(round(max(0.0, t) * 100))
    h, cs = divmod(cs, 360_000)
    m, cs = divmod(cs, 6000)
    sec, cs = divmod(cs, 100)
    return f"{h}:{m:02}:{sec:02}.{cs:02}"


def write_ass(path: str, cues: list[tuple[float, float, str]], w: int, h: int, font: str) -> None:
    """Burn-in captions laid out in real output pixels (PlayRes = video size).

    Plain SRT + force_style is laid out on libass's default 384x288 canvas, which on a
    vertical video mis-sizes text and lets long lines run off the right edge. Here the
    side margins are 8 % of the width (libass wraps inside them) and vertical videos keep
    captions 20 % up from the bottom, clear of the Shorts/Reels buttons and the subject."""
    vertical = h > w
    size = round(h * (0.038 if vertical else 0.052))
    margin_lr = round(w * 0.08)
    margin_v = round(h * (0.20 if vertical else 0.07))
    outline = max(2, round(size * 0.09))
    esc = lambda t: t.replace("\\", "⧵").replace("{", "(").replace("}", ")").replace("\n", " ")  # noqa: E731
    lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {w}",
        f"PlayResY: {h}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Caption,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,{outline},1,2,"
        f"{margin_lr},{margin_lr},{margin_v},1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    lines += [f"Dialogue: 0,{ass_time(a)},{ass_time(b)},Caption,,0,0,0,,{esc(t)}" for a, b, t in cues]
    with open(path, "w", encoding="utf-8", newline=chr(10)) as f:
        f.write(chr(10).join(lines) + chr(10))


# ---------------------------------------------------------------------------
# Visual segments
# ---------------------------------------------------------------------------


def kb_travel(dur: float) -> float:
    return min(KB_MAX_TRAVEL, KB_RATE_PER_SEC * max(dur, 1.0))


# Uploaded photos are often designed creatives (text, logos, product edges): a pan slides a
# zoomed window off one side, so pans become gentle zooms that keep the whole photo in frame.
UPLOAD_SAFE_MOTION = {"pan_left": "zoom_out", "pan_up": "zoom_out", "pan_right": "zoom_in", "pan_down": "zoom_in"}


def pan_zoom_filter(motion: str, w: int, h: int, fps: int, frames: int, dur: float) -> str:
    """Ease-in-out pan/zoom over a supersampled RGB canvas of exactly SUPERSAMPLE×(w×h).

    smoothstep gives zero velocity at both ends, so shots neither jolt into motion nor
    stop dead at the cut; the 3x RGB canvas keeps zoompan's integer crop steps at 1/3 px
    (no shimmer/"warping"). Travel scales with shot length, capped at KB_MAX_TRAVEL."""
    n = max(1, frames - 1)
    t = f"(on/{n})"
    e = f"({t}*{t}*(3-2*{t}))"
    z = 1 + kb_travel(dur)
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


def still_segment(image: str, out: str, motion: str, dur: float, w: int, h: int, fps: int, upload: bool = False) -> None:
    """Any still → eased pan/zoom segment. Generated stills are cover-framed; uploaded photos
    are inset by the zoom travel (whole photo visible in every frame) and never panned."""
    frames = max(1, round(dur * fps))
    canvas = os.path.splitext(image)[0] + "_canvas.png"
    if upload:
        motion = UPLOAD_SAFE_MOTION.get(motion, motion)
    fit_photo_canvas(image, canvas, w * SUPERSAMPLE, h * SUPERSAMPLE, inset=kb_travel(dur) if upload else 0.0)
    try:
        run(["ffmpeg", "-y", "-i", canvas, "-vf", pan_zoom_filter(motion, w, h, fps, frames, dur),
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
        f"setpts={factor:.4f}*PTS,scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},"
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
    video_list, audio_list, cues, warnings = [], [], [], []
    cursor = 0.0
    # Languages without spaces between words (ja, zh) build captions from characters.
    no_spaces = bool(job.get("caption_no_spaces"))
    caption_font = str(job.get("caption_font") or "Noto Sans").replace("'", "").replace(",", "")

    for pos, b in enumerate(beats):
        i = b["index"]
        is_last = pos == len(beats) - 1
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
            if not no_spaces:
                words = restore_punctuation(words, narration)
        planned = float(b["duration_sec"])
        if narration:
            # Follow the voice, not the planner's estimate: end each shot a beat after the
            # last word (dead air at the end of the video was the planner's padding).
            speech_end = max((w_[1] for w_ in words), default=voice_dur) or voice_dur
            if is_last:
                seg_dur = speech_end + END_TAIL_SEC
            else:
                seg_dur = speech_end + LINE_TAIL_SEC + min(MAX_EXTRA_AIR_SEC, max(0.0, planned - speech_end - LINE_TAIL_SEC))
            seg_dur = round(max(1.0, seg_dur), 3)
        else:
            seg_dur = max(1.0, planned)

        seg = os.path.join(work, f"seg_{i:04}.mp4")
        bed, factor = None, 1.0
        if is_upload or b["asset_kind"] == "image":
            still_segment(asset, seg, b.get("camera_motion", "zoom_in"), seg_dur, w, h, fps, upload=is_upload)
        else:
            factor, warns = clip_segment(asset, seg, seg_dur, w, h, fps)
            warnings += [f"beat {i + 1}: {x}" for x in warns]
            if probe(asset)["has_audio"]:
                bed = asset  # e.g. Google Flow / Veo clips with native audio
        wav = os.path.join(work, f"aud_{i:04}.wav")
        audio_segment(wav, seg_dur, voice_path, bed, factor)

        video_list.append(seg)
        audio_list.append(wav)
        for start, end, text in caption_cues(
            words,
            max_chars=(14 if vertical else 22) if no_spaces else (26 if vertical else 42),
            max_words=6 if vertical else 9,
            joiner="" if no_spaces else " ",
        ):
            if start < seg_dur:
                cues.append((cursor + start, cursor + min(end, seg_dur), text))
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
        for n, (s_, e_, text) in enumerate(cues, 1):
            f.write(f"{n}\n{srt_time(s_)} --> {srt_time(max(e_, s_ + 0.3))}\n{text}\n\n")

    total = cursor
    final = os.path.join(work, "final.mp4")
    cmd = ["ffmpeg", "-y", "-i", "video.mp4", "-i", "audio.wav", "-map", "0:v", "-map", "1:a"]
    if job.get("burn_captions") and cues:
        write_ass(os.path.join(work, "captions.ass"), cues, w, h, caption_font)
        cmd += ["-vf", "subtitles=captions.ass:charenc=UTF-8", *X264]
    else:
        cmd += ["-c:v", "copy"]
    # Short audio fade so the last word never clicks off; hard stop at the summed shot length.
    cmd += ["-af", f"afade=t=out:st={max(0.0, total - 0.2):.3f}:d=0.2", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            "-t", f"{total:.3f}", "-movflags", "+faststart", "final.mp4"]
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
