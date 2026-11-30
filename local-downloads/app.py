from __future__ import annotations

import hashlib
import hmac
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid
import winreg
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
HOME = Path.home()
PORT = 8766
VISUAL_ROOT = Path(os.environ.get("GOANIME_VISUAL_HOME", HOME / "GoAnimeVisual"))
DATA_ROOT = Path(os.environ.get("LOCALAPPDATA", HOME / "AppData/Local")) / "Flixhome/Downloads"
SETTINGS_FILE = DATA_ROOT / "settings.json"
LEGACY_SETTINGS = VISUAL_ROOT / "settings.json"
DEFAULT_DOWNLOAD_ROOT = HOME / "GoAnimeDownloads"
INSTALLED_GOANIME = Path(os.environ.get("LOCALAPPDATA", HOME / "AppData/Local")) / "Programs/GoAnime/goanime.exe"
FIXED_GOANIME = VISUAL_ROOT / "bin/goanime-fixed.exe"
# Prefer the locally built fix while retaining the official installation as a
# fallback. Running jobs keep their executable handle and are not disturbed.
GOANIME = FIXED_GOANIME if FIXED_GOANIME.exists() else INSTALLED_GOANIME
FFPROBE = ROOT.parent / "backend/node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe"
WORKER_KEY = os.environ.get("FLIXHOME_DOWNLOADS_KEY", "")
PUBLISH_SCRIPT = ROOT.parent / "backend/scripts/publish-local-download.js"
MEDIA_FOLDERS = {"anime": "anime", "series": "series", "movie": "movies"}
FINAL_EXTENSIONS = {".mp4", ".mkv", ".webm"}
ANIME_SOURCES = ("animesdigital", "hianime", "animefire", "anroll", "animesfhd", "animedrive")
MOVIE_SOURCES = ("startflix", "topcine", "pobreflix", "plutotv")
SOURCES = {
    "auto": "Todas as fontes",
    "hianime": "HiAnime (inglês)",
    "animefire": "AnimeFire (PT-BR)",
    "animesdigital": "Animes Digital",
    "anroll": "AnimesROLL",
    "animesfhd": "AnimesFHD",
    "animedrive": "AnimeDrive",
    "ptbr": "Todas em português",
    "movietv": "Todas de filmes e séries",
    "startflix": "StartFlix",
    "topcine": "TopCine",
    "pobreflix": "Pobreflix",
    "plutotv": "Pluto TV",
}
JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.RLock()
JOB_QUEUE: queue.Queue[str] = queue.Queue()
PUBLICATIONS: dict[str, dict[str, Any]] = {}
PUBLICATION_LOCK = threading.RLock()
PUBLICATION_QUEUE: queue.Queue[str] = queue.Queue()
SETTINGS_LOCK = threading.RLock()
PROBE_CACHE: dict[tuple[str, int, int], bool] = {}


def validate_download_root(value: Any, create: bool = False, check_drive: bool = True) -> Path:
    raw = os.path.expandvars(os.path.expanduser(str(value or "").strip()))
    if not raw:
        raise ValueError("Escolha uma pasta de destino.")
    root = Path(raw)
    if not root.is_absolute():
        raise ValueError("O destino precisa ser um caminho completo, como D:\\GoAnimeDownloads.")
    if check_drive and os.name == "nt" and not Path(root.anchor).exists():
        raise ValueError(f"O disco {root.anchor} não está disponível.")
    if create:
        root.mkdir(parents=True, exist_ok=True)
        probe = root / f".goanime-write-test-{uuid.uuid4().hex}"
        try:
            probe.write_text("ok", encoding="utf-8")
        finally:
            try:
                probe.unlink()
            except OSError:
                pass
    return root.resolve(strict=False)


def load_settings() -> dict[str, str]:
    root = DEFAULT_DOWNLOAD_ROOT.resolve(strict=False)
    for config in (SETTINGS_FILE, LEGACY_SETTINGS):
        try:
            payload = json.loads(config.read_text(encoding="utf-8"))
            root = validate_download_root(payload["download_root"], check_drive=False)
            break
        except (OSError, ValueError, TypeError, KeyError):
            continue
    return {"download_root": str(root)}


def save_settings(download_root: Any) -> dict[str, str]:
    with SETTINGS_LOCK:
        root = prepare_destination(download_root)
        payload = {"download_root": str(root)}
        SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
        temporary = SETTINGS_FILE.with_suffix(".tmp")
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(SETTINGS_FILE)
    return payload


def current_download_root() -> Path:
    with SETTINGS_LOCK:
        return Path(load_settings()["download_root"])


def output_directory(media_type: str, root: Path | None = None) -> Path:
    return (root or current_download_root()) / MEDIA_FOLDERS[media_type]


def prepare_destination(value: Any) -> Path:
    root = validate_download_root(value, create=True)
    for folder in MEDIA_FOLDERS.values():
        destination = root / folder
        if destination.resolve() != destination:
            raise ValueError(f"A pasta {folder} aponta para outro destino.")
        validate_download_root(destination, create=True)
    return root


def available_drives() -> list[dict[str, Any]]:
    candidates: list[Path] = []
    if os.name == "nt":
        for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
            drive = Path(f"{letter}:\\")
            if drive.exists():
                candidates.append(drive)
    else:
        candidates.append(Path(HOME.anchor or "/"))
    drives = []
    for drive in candidates:
        try:
            usage = shutil.disk_usage(drive)
            free_bytes = usage.free
        except OSError:
            free_bytes = None
        drives.append({
            "root": str(drive),
            "destination": str(drive / "GoAnimeDownloads"),
            "free_bytes": free_bytes,
        })
    return drives


def now() -> float:
    return time.time()


def store_publication(item: dict[str, Any]) -> None:
    directory = DATA_ROOT / "publications"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / (item["id"] + ".json")
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(item, ensure_ascii=False), encoding="utf-8")
    temporary.replace(path)
    PUBLICATIONS[item["id"]] = item


def schedule_publication(job: dict[str, Any], file: Path, number: int) -> None:
    if not job.get("publish"):
        return
    item_id = f"{job['id']}-{number}"
    try:
        stat = file.stat()
        item = {
            "id": item_id, "job_id": job["id"], "title": job["anime"], "cover": job["cover"],
            "root": job["download_root"], "file": str(file), "size": stat.st_size,
            "modified_ms": stat.st_mtime_ns / 1_000_000,
            "media_type": job["media_type"], "catalog_id": job["catalog_id"],
            "season": job["season"], "episode": number, "version": job["catalog_version"],
            "status": "pending", "message": "Aguardando envio ao Backblaze.", "created_at": now(),
        }
        with PUBLICATION_LOCK:
            if item_id in PUBLICATIONS:
                return
            store_publication(item)
        PUBLICATION_QUEUE.put(item_id)
    except OSError:
        with JOBS_LOCK:
            job["publication_error"] = "Não foi possível gravar o envio. Adicione o título novamente para reaproveitar o vídeo local."


def resume_publications() -> None:
    for path in (DATA_ROOT / "publications").glob("*.json"):
        try:
            item = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(item, dict) or item.get("id") != path.stem or not re.fullmatch(r"[0-9a-f]{16}-\d{1,5}", path.stem):
                continue
            PUBLICATIONS[path.stem] = item
            if item.get("status") in {"pending", "publishing"}:
                PUBLICATION_QUEUE.put(path.stem)
        except (OSError, ValueError):
            continue


def publish_file(item: dict[str, Any]) -> dict[str, Any]:
    if not complete_media(Path(item["file"])):
        return {"status": "failed", "message": "O vídeo local não está disponível ou está incompleto."}
    node = shutil.which("node.exe")
    if not node:
        return {"status": "failed", "message": "Node.js não está disponível."}
    environment = {key: value for key, value in os.environ.items() if key != "FLIXHOME_DOWNLOADS_KEY"}
    result = subprocess.run(
        [node, str(PUBLISH_SCRIPT)], input=json.dumps(item, ensure_ascii=False).encode("utf-8"),
        capture_output=True, timeout=21600, env=environment, creationflags=subprocess.CREATE_NO_WINDOW,
    )
    if result.returncode:
        raise ValueError("O processo de publicação foi interrompido.")
    reply = json.loads(result.stdout.decode("utf-8").splitlines()[-1])
    mapped = {field: reply[field] for field in ("catalog_season", "catalog_episode") if field in reply}
    if reply["status"] == "published":
        return {"status": "published", "name": reply["name"], **mapped,
                "message": "Enviado ao Backblaze e cadastrado no catálogo."}
    if reply["status"] == "already_published":
        return {"status": "already_published", **mapped, "message": "Essa versão já está cadastrada no catálogo."}
    return {"status": "failed", "message": reply["message"]}


def publication_worker() -> None:
    while True:
        item_id = PUBLICATION_QUEUE.get()
        try:
            with PUBLICATION_LOCK:
                item = {**PUBLICATIONS[item_id], "status": "publishing", "message": "Enviando e cadastrando…"}
                store_publication(item)
            try:
                changes = publish_file(item)
            except (OSError, ValueError, IndexError, KeyError, subprocess.SubprocessError):
                changes = {"status": "failed", "message": "O envio foi interrompido. O vídeo local pode ser reenviado."}
            with PUBLICATION_LOCK:
                store_publication({**item, **changes})
        except OSError:
            with PUBLICATION_LOCK:
                PUBLICATIONS[item_id] = {**PUBLICATIONS[item_id], "status": "failed",
                                         "message": "Não foi possível gravar o estado do envio."}
        finally:
            PUBLICATION_QUEUE.task_done()


def job_command(job: dict[str, Any], source: str, destination: Path, start: int, end: int) -> list[str]:
    media_type = job["media_type"]
    args = [str(GOANIME), "--plain", "-d" if media_type == "anime" else "-dm"]
    if start != end:
        args.append("-r")
    if media_type == "series" and start == end:
        args.extend(["--type", "tv"])
    args.extend(["--source", source])
    if media_type != "anime" and job["audio"] != "auto":
        args.extend(["--audio", job["audio"]])
    args.extend(["--quality", job["quality"], "-o", str(destination), job["anime"]])
    if media_type == "series":
        args.append(str(job["season"]))
    if media_type != "movie":
        args.append(str(start) if start == end else f"{start}-{end}")
    return args


def title_key(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", value.casefold()) if c.isalnum())


EPISODE_TAG = re.compile(r"(?i)(?:^|[\s._-])S(\d{1,4})E(\d{1,5})(?!\d)")
YEAR_TAG = re.compile(r"\(((?:18|19|20|21)\d{2})\)\s*$")


def episode_for(path: Path, job: dict[str, Any]) -> int | None:
    stem = re.sub(r" \[[0-9a-f]{16}\]$", "", path.stem)
    episode = EPISODE_TAG.search(stem)
    if job["media_type"] == "movie":
        if episode:
            return None
        number = 1
    else:
        if not episode or int(episode[1]) != job["season"]:
            return None
        number = int(episode[2])
    if not job["start"] <= number <= job["end"]:
        return None
    if job["catalog_id"].startswith("tmdb-") and job["media_type"] != "anime":
        ids = re.findall(r"\{tmdb-(\d+)\}", str(path.parent))
        if ids:
            return number if job["catalog_id"].rsplit("-", 1)[-1] in ids else None
    candidate = stem[:episode.start()].rstrip(" ._-") if episode else stem
    year = YEAR_TAG.search(candidate)
    if year and job["year"] and year[1] != job["year"]:
        return None
    if year:
        candidate = candidate[:year.start()].rstrip()
    titles = {title_key(job["anime"]), title_key(job["original_title"])}
    return number if title_key(candidate) in titles else None


def tree_files(root: Path):
    for directory, subdirs, files in os.walk(root):
        parent = Path(directory)
        subdirs[:] = [name for name in subdirs if name != ".flixhome-in-progress"
                      and (parent / name).resolve() == parent / name]
        for name in files:
            path = parent / name
            if path.resolve() == path:
                yield path


def latest_activity(stage: Path) -> tuple[str, int] | None:
    newest = None
    for path in tree_files(stage):
        if path.suffix.lower() not in FINAL_EXTENSIONS and ".part" not in path.name.lower():
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        if newest is None or stat.st_mtime_ns > newest[0]:
            newest = (stat.st_mtime_ns, path.name, stat.st_size)
    return (newest[1], newest[2]) if newest else None


def complete_media(path: Path) -> bool:
    if path.suffix.lower() not in FINAL_EXTENSIONS:
        return False
    try:
        stat = path.stat()
        if not stat.st_size or any(path.parent.glob(path.name + ".part*")):
            return False
        key = (str(path), stat.st_size, stat.st_mtime_ns)
        cached = PROBE_CACHE.get(key)
        if cached is not None:
            return cached
        probe = subprocess.run(
            [str(FFPROBE), "-v", "error", "-select_streams", "v:0", "-count_packets",
             "-show_entries", "stream=nb_read_packets:stream_disposition=attached_pic",
             "-of", "json", str(path)],
            capture_output=True, timeout=300, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        streams = json.loads(probe.stdout or "{}").get("streams", [])
        complete = probe.returncode == 0 and not probe.stderr and any(
            str(stream.get("nb_read_packets", "")).isdigit()
            and int(stream["nb_read_packets"]) > 0
            and not stream.get("disposition", {}).get("attached_pic")
            for stream in streams
        )
        if len(PROBE_CACHE) >= 2048:
            PROBE_CACHE.clear()
        PROBE_CACHE[key] = complete
        return complete
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return False


def missing_runs(missing: set[int]):
    ordered = sorted(missing)
    if not ordered:
        return
    first = last = ordered[0]
    for number in ordered[1:]:
        if number != last + 1:
            yield first, last
            first = number
        last = number
    yield first, last


def source_order(job: dict[str, Any]) -> tuple[str, ...]:
    if job["source"] == "auto":
        return ANIME_SOURCES
    if job["source"] == "ptbr":
        return tuple(source for source in ANIME_SOURCES if source != "hianime")
    if job["source"] == "movietv":
        return MOVIE_SOURCES
    return (job["source"],)


def cancelled(job: dict[str, Any]) -> bool:
    with JOBS_LOCK:
        return job["status"] in {"cancelling", "cancelled"}


def goanime_is_running() -> bool:
    images = {GOANIME.name.lower(), "goanime.exe", "goanime-fixed.exe",
              "goanime-windows-amd64.exe", "goanime-windows-arm64.exe"}
    result = subprocess.run(["tasklist.exe", "/FO", "CSV", "/NH"], capture_output=True,
                            creationflags=subprocess.CREATE_NO_WINDOW, check=True, timeout=15)
    for line in result.stdout.decode("ascii", errors="ignore").splitlines():
        if line.split(",", 1)[0].strip('"').lower() in images:
            return True
    return False


def wait_for_goanime(job: dict[str, Any]) -> None:
    while not cancelled(job) and goanime_is_running():
        with JOBS_LOCK:
            if not cancelled(job):
                job.update(status="starting", message="Aguardando o terminal do GoAnime que já está aberto.")
        time.sleep(1)


def completion_index(job: dict[str, Any]) -> Path:
    title = job["catalog_id"] or [title_key(job["anime"]), job["year"]]
    identity = [job["download_root"].casefold(), job["media_type"], title, job["season"]]
    digest = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
    return DATA_ROOT / "completed" / (digest + ".json")


def load_completed(index: Path, root: Path, missing: set[int], job: dict[str, Any]) -> dict[str, str]:
    try:
        payload = json.loads(index.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            return {}
    except (OSError, ValueError):
        return {}
    for number in list(missing):
        relative = payload.get(str(number))
        if isinstance(relative, str):
            path = (root / relative).resolve()
            if path.is_relative_to(root) and episode_for(path, job) == number and complete_media(path):
                missing.remove(number)
                schedule_publication(job, path, number)
    return payload


def record_completed(index: Path, files: dict[str, str], number: int, path: Path, root: Path) -> None:
    files[str(number)] = str(path.relative_to(root))
    index.parent.mkdir(parents=True, exist_ok=True)
    temporary = index.with_suffix(".tmp")
    temporary.write_text(json.dumps(files, ensure_ascii=False), encoding="utf-8")
    temporary.replace(index)


def collect_attempt(stage: Path, root: Path, job: dict[str, Any], missing: set[int],
                    first: int, last: int, index: Path, files: dict[str, str]) -> None:
    for path in tree_files(stage):
        if path.suffix.lower() not in FINAL_EXTENSIONS:
            continue
        number = episode_for(path, job)
        if number not in missing or not first <= number <= last or not complete_media(path):
            continue
        target = root / path.relative_to(stage)
        if target.parent.resolve() != target.parent:
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists() or not complete_media(target):
            if target.exists():
                # Preserve an incomplete file left by the original GoAnime.
                target = target.with_stem(f"{target.stem} [{job['id']}]")
            # Windows rename refuses to overwrite an existing file.
            path.rename(target)
        missing.remove(number)
        schedule_publication(job, target, number)
        record_completed(index, files, number, target, root)


def run_job(job_id: str) -> None:
    with JOBS_LOCK:
        job = JOBS[job_id]
        if cancelled(job):
            return
        job.update(status="starting", message="Verificando os arquivos no destino…")

    root = Path(job["output_dir"])
    missing = set(range(job["start"], job["end"] + 1))
    sources = source_order(job)
    try:
        if not GOANIME.is_file() or not FFPROBE.is_file():
            raise ValueError("GoAnime ou ffprobe indisponível. Execute o inicializador.")
        if root.resolve() != root:
            raise ValueError("O destino passou a apontar para outra pasta.")
        validate_download_root(root, create=True)
        index = completion_index(job)
        files = load_completed(index, root, missing, job)
        child_environment = {key: value for key, value in os.environ.items() if key != "FLIXHOME_DOWNLOADS_KEY"}
        legacy = root.parent / "movies"
        scan_roots = [root]
        if job["media_type"] == "series" and legacy.resolve() == legacy:
            scan_roots.append(legacy)
        for scan_root in scan_roots:
            for path in tree_files(scan_root):
                if not missing or cancelled(job):
                    break
                if path.suffix.lower() in FINAL_EXTENSIONS:
                    number = episode_for(path, job)
                    if number in missing and complete_media(path):
                        missing.remove(number)
                        schedule_publication(job, path, number)

        for attempt, source in enumerate(sources, 1):
            for first, last in missing_runs(missing):
                if cancelled(job):
                    break
                stage = root / ".flixhome-in-progress" / job_id / f"{attempt}-{first}-{last}"
                if stage.resolve() != stage:
                    raise ValueError("A pasta de trabalho aponta para outro destino.")
                stage.mkdir(parents=True, exist_ok=True)
                args = job_command(job, source, stage, first, last)
                wait_for_goanime(job)
                with JOBS_LOCK:
                    if cancelled(job):
                        break
                    proc = subprocess.Popen(args, cwd=str(GOANIME.parent),
                                            env=child_environment,
                                            creationflags=subprocess.CREATE_NEW_CONSOLE)
                    count = job["total"] - len(missing)
                    job.update(status="running", completed_files=count,
                               progress=round(count / job["total"] * 100),
                               current_file="", current_bytes=0,
                               attempt_source_label=SOURCES[source],
                               message=f"Fonte {attempt}/{len(sources)}. Confirme somente se o título no terminal for o mesmo.")
                while proc.poll() is None:
                    if cancelled(job):
                        subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"],
                                       capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
                        if proc.poll() is None:
                            proc.kill()
                        break
                    activity = latest_activity(stage)
                    if activity:
                        with JOBS_LOCK:
                            job.update(current_file=activity[0], current_bytes=activity[1])
                            if not cancelled(job):
                                job["message"] = f"Recebendo arquivos de {SOURCES[source]}…"
                    time.sleep(0.75)
                proc.wait()
                with JOBS_LOCK:
                    if not cancelled(job):
                        job["message"] = "Validando os arquivos desta tentativa…"
                collect_attempt(stage, root, job, missing, first, last, index, files)
                with JOBS_LOCK:
                    count = job["total"] - len(missing)
                    job.update(completed_files=count, progress=round(count / job["total"] * 100),
                               current_file="", current_bytes=0)
                for directory, _children, _files in os.walk(stage, topdown=False):
                    try:
                        Path(directory).rmdir()
                    except OSError:
                        pass
                for folder in (stage.parent, stage.parent.parent):
                    try:
                        folder.rmdir()
                    except OSError:
                        break
            if not missing or cancelled(job):
                break

        count = job["total"] - len(missing)
        with JOBS_LOCK:
            if cancelled(job):
                status, message = "cancelled", f"Cancelado. {count}/{job['total']} arquivo(s) confirmado(s)."
            elif not missing:
                status, message = "completed", f"{count}/{job['total']} arquivo(s) completo(s) no destino."
            else:
                status = "partial" if count else "failed"
                missing_text = "o filme" if job["media_type"] == "movie" else "episódio(s) " + ", ".join(
                    str(first) if first == last else f"{first}–{last}" for first, last in missing_runs(missing)
                )
                message = f"Nenhuma fonte entregou {missing_text} completo com o título esperado."
            job.update(status=status, message=message, completed_files=count,
                       progress=round(count / job["total"] * 100), finished_at=now())
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        count = job["total"] - len(missing)
        with JOBS_LOCK:
            status = "cancelled" if cancelled(job) else "partial" if count else "failed"
            job.update(status=status, finished_at=now(), completed_files=count,
                       progress=round(count / job["total"] * 100),
                       message=f"Não foi possível concluir no destino: {exc}")



def worker() -> None:
    while True:
        job_id = JOB_QUEUE.get()
        try:
            run_job(job_id)
        finally:
            JOB_QUEUE.task_done()


def fallback_search(query: str, media_type: str = "anime") -> list[dict[str, Any]]:
    return [{
        "id": None,
        "title": query,
        "original_title": query,
        "image": "",
        "episodes": None,
        "year": None,
        "score": None,
        "synopsis": "Metadados e capa indisponíveis no momento. O GoAnime fará a pesquisa real na fonte escolhida.",
        "type": {"anime": "Anime", "series": "S?rie", "movie": "Filme"}[media_type],
        "media_type": media_type,
    }]


def user_environment(name: str) -> str:
    value = os.environ.get(name, "")
    if value:
        return value
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
            return str(winreg.QueryValueEx(key, name)[0])
    except OSError:
        return ""


def metadata_json(url: str, headers: dict[str, str] | None = None) -> dict[str, Any]:
    request = urllib.request.Request(url, headers={"User-Agent": "Flixhome/1.0", **(headers or {})})
    with urllib.request.urlopen(request, timeout=8) as response:
        return json.load(response)


def tmdb(endpoint: str, params: dict[str, Any]) -> dict[str, Any]:
    token = user_environment("TMDB_READ_TOKEN")
    api_key = user_environment("TMDB_API_KEY")
    if not token and not api_key:
        return {}
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    else:
        params = {**params, "api_key": api_key}
    return metadata_json(f"https://api.themoviedb.org/3/{endpoint}?" + urllib.parse.urlencode(params), headers)


def season_options(tmdb_id: str) -> list[dict[str, Any]]:
    if not re.fullmatch(r"tmdb-tv-[1-9]\d{0,9}", tmdb_id):
        raise ValueError("Identificação da série inválida.")
    payload = tmdb("tv/" + tmdb_id.rsplit("-", 1)[-1], {"language": "pt-BR"})
    return [
        {"number": item["season_number"], "name": item["name"], "episode_count": item["episode_count"]}
        for item in payload.get("seasons", [])
        if item.get("season_number", 0) >= 1 and item.get("episode_count", 0) >= 1
    ]



def tmdb_search(query: str, category: str) -> list[dict[str, Any]]:
    try:
        payload = tmdb("search/multi", {"query": query, "language": "pt-BR", "include_adult": "false", "page": 1})
    except (OSError, ValueError):
        return []
    results = []
    for item in payload.get("results", []):
        tmdb_type = item.get("media_type")
        if tmdb_type not in {"movie", "tv"}:
            continue
        is_anime = item.get("original_language") == "ja" and 16 in (item.get("genre_ids") or [])
        if category == "anime" and not is_anime:
            continue
        if category == "series" and tmdb_type != "tv":
            continue
        if category == "movie" and tmdb_type != "movie":
            continue
        media_type = "movie" if tmdb_type == "movie" else "anime" if is_anime and category in {"all", "anime"} else "series"
        title = item.get("name") or item.get("title") or query
        original = item.get("original_name") or item.get("original_title") or title
        date = item.get("first_air_date") or item.get("release_date") or ""
        poster = item.get("poster_path") or ""
        results.append({
            "id": f"tmdb-{tmdb_type}-{item.get('id')}", "title": title,
            "original_title": original,
            "image": f"https://image.tmdb.org/t/p/w500{poster}" if poster else "",
            "backdrop": f"https://image.tmdb.org/t/p/w780{item.get('backdrop_path')}" if item.get("backdrop_path") else "",
            "episodes": None, "year": date[:4] or None,
            "score": round(float(item.get("vote_average") or 0), 1) or None,
            "synopsis": item.get("overview") or "Sem sinopse disponível.",
            "type": {"anime": "Anime", "series": "Série", "movie": "Filme"}[media_type],
            "media_type": media_type,
        })
    return results[:18]


def kitsu_search(query: str) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({"filter[text]": query, "page[limit]": 10})
    try:
        payload = metadata_json("https://kitsu.io/api/edge/anime?" + params)
    except (OSError, ValueError):
        return []
    results = []
    for item in payload.get("data", []):
        attrs = item.get("attributes", {})
        images = attrs.get("posterImage") or {}
        title = attrs.get("canonicalTitle") or query
        year = (attrs.get("startDate") or "")[:4] or None
        results.append({
            "id": "kitsu-" + str(item.get("id", "")),
            "title": title,
            "original_title": attrs.get("titles", {}).get("ja_jp") or title,
            "image": images.get("large") or images.get("medium") or images.get("original"),
            "episodes": attrs.get("episodeCount"),
            "year": year,
            "score": attrs.get("averageRating"),
            "synopsis": attrs.get("synopsis") or "Sem sinopse disponível.",
            "type": "Anime",
            "media_type": "anime",
        })
    return results


def imdb_search(query: str, wanted: str) -> list[dict[str, Any]]:
    slug = re.sub(r"[^a-z0-9]+", "_", query.lower()).strip("_") or "title"
    try:
        payload = metadata_json(f"https://v3.sg.media-imdb.com/suggestion/x/{urllib.parse.quote(slug)}.json")
    except (OSError, ValueError):
        return []
    results = []
    for item in payload.get("d", []):
        qid = str(item.get("qid") or "")
        media_type = "movie" if qid in {"movie", "tvMovie", "video"} else "series" if qid in {"tvSeries", "tvMiniSeries", "tvSpecial"} else ""
        if not media_type or (wanted != "all" and media_type != wanted):
            continue
        image = (item.get("i") or {}).get("imageUrl", "")
        if image:
            image = image.replace("._V1_.jpg", "._V1_QL75_UX300_.jpg")
        results.append({
            "id": item.get("id"), "title": item.get("l") or query,
            "original_title": item.get("l") or query, "image": image,
            "episodes": None, "year": item.get("y"), "score": None,
            "synopsis": item.get("s") or ("Série de TV" if media_type == "series" else "Filme"),
            "type": "Série" if media_type == "series" else "Filme",
            "media_type": media_type,
        })
    return results[:10]


def catalog_search(query: str, category: str) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = tmdb_search(query, category)
    if not results:
        if category in {"all", "anime"}:
            results.extend(kitsu_search(query))
        if category in {"all", "series", "movie"}:
            results.extend(imdb_search(query, category))
    seen: set[tuple[str, str]] = set()
    unique = []
    for item in results:
        key = (str(item.get("title", "")).casefold(), str(item.get("media_type", "")))
        if key not in seen:
            seen.add(key)
            unique.append(item)
    return unique[:18] or fallback_search(query, "anime" if category == "all" else category)


def bounded_text(data: dict[str, Any], name: str, limit: int, default: str = "") -> str:
    value = data.get(name, default)
    if not isinstance(value, str) or len(value) > limit or any(ord(char) < 32 for char in value):
        raise ValueError(f"Campo inválido: {name}.")
    return value.strip()


def positive_int(data: dict[str, Any], key: str, maximum: int) -> int:
    value = data.get(key)
    if type(value) is not int or not 1 <= value <= maximum:
        raise ValueError(f"Número inválido para {key}.")
    return value


def queue_job(data: dict[str, Any], previous: dict[str, Any] | None = None) -> dict[str, Any]:
    title = bounded_text(data, "anime", 160)
    media_type = bounded_text(data, "media_type", 12)
    source = bounded_text(data, "source", 16)
    quality = bounded_text(data, "quality", 8)
    audio = bounded_text(data, "audio", 8, "auto")
    if data.get("authorized") is not True:
        raise ValueError("Confirme sua autorização para baixar este conteúdo.")
    if not title or title.startswith("-") or not title_key(title) or media_type not in MEDIA_FOLDERS:
        raise ValueError("Título ou tipo de conteúdo inválido.")
    choices = ("auto", "ptbr", *ANIME_SOURCES) if media_type == "anime" else ("movietv", *MOVIE_SOURCES)
    if source not in choices or quality not in {"best", "1080p", "720p", "480p", "360p", "worst"}:
        raise ValueError("Escolha uma fonte e uma qualidade válidas.")
    if audio not in ({"auto"} if media_type == "anime" else {"auto", "pt-BR", "english"}):
        raise ValueError("Opção de áudio inválida para este tipo de conteúdo.")
    cover = bounded_text(data, "cover", 1500)
    if cover:
        parsed = urllib.parse.urlsplit(cover)
        if (parsed.scheme != "https" or parsed.netloc not in {
            "image.tmdb.org", "media.kitsu.app", "media.kitsu.io", "m.media-amazon.com",
        }):
            cover = ""
    original = bounded_text(data, "original_title", 160, title) or title
    year = bounded_text(data, "year", 4)
    if year and not re.fullmatch(r"\d{4}", year):
        raise ValueError("Ano inválido.")
    catalog_id = bounded_text(data, "catalog_id", 40)
    if catalog_id and not re.fullmatch(r"(?:tmdb-(?:tv|movie)-\d+|kitsu-\d+|tt\d+)", catalog_id):
        raise ValueError("Identificação do catálogo inválida.")
    publish = data.get("publish", False)
    catalog_version = bounded_text(data, "catalog_version", 10, "dubbing")
    if type(publish) is not bool or catalog_version not in {"dubbing", "subtitled"}:
        raise ValueError("Configuração de publicação inválida.")
    if publish and not re.fullmatch(rf"tmdb-{'movie' if media_type == 'movie' else 'tv'}-[1-9]\d{{0,9}}", catalog_id):
        raise ValueError("Escolha um resultado identificado pelo TMDB para publicar no catálogo.")

    season = positive_int(data, "season", 9999) if media_type == "series" else 1
    mode = bounded_text(data, "mode", 10)
    if media_type == "movie":
        start = end = 1
    elif mode == "episode":
        start = end = positive_int(data, "episode", 99999)
    elif mode == "range":
        start, end = (positive_int(data, key, 99999) for key in ("start", "end"))
        if end < start or end - start > 1000:
            raise ValueError("Escolha uma faixa em ordem crescente, com até 1001 episódios.")
    else:
        raise ValueError("Escolha um episódio ou uma faixa.")
    label = ("Filme completo" if media_type == "movie" else
             f"Episódio {start}" if start == end else f"Episódios {start}–{end}")

    download_root = Path(previous["download_root"]) if previous else current_download_root()
    root = prepare_destination(download_root)
    job_id = uuid.uuid4().hex[:16]
    job = {
        "id": job_id, "anime": title, "cover": cover, "original_title": original,
        "year": year, "catalog_id": catalog_id, "source": source, "source_label": SOURCES[source],
        "quality": quality, "media_type": media_type, "audio": audio, "season": season,
        "publish": publish, "catalog_version": catalog_version,
        "download_root": str(root), "output_dir": str(output_directory(media_type, root)),
        "start": start, "end": end, "label": label, "total": end - start + 1,
        "status": "queued", "progress": 0, "completed_files": 0,
        "message": "Aguardando na fila.", "created_at": now(),
    }
    with JOBS_LOCK:
        identity = ("anime", "year", "catalog_id", "media_type", "season", "start", "end",
                    "source", "quality", "audio", "output_dir", "publish", "catalog_version")
        for item in JOBS.values():
            if item["status"] in {"queued", "starting", "running"} and all(
                    item[key] == job[key] for key in identity):
                return item.copy()
        if sum(item["status"] in {"queued", "starting", "running", "cancelling"}
               for item in JOBS.values()) >= 50:
            raise ValueError("A fila está cheia. Aguarde a conclusão de um item.")
        JOBS[job_id] = job
        queued = job.copy()
    JOB_QUEUE.put(job_id)
    return queued


def retry_job(previous: dict[str, Any]) -> dict[str, Any]:
    return queue_job({**previous, "authorized": True, "mode": "range"}, previous)


class Handler(BaseHTTPRequestHandler):
    server_version = "FlixhomeDownloads/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def json(self, payload: Any, status: int = 200) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def allowed(self) -> bool:
        return (self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"
                and not self.headers.get("Origin") and bool(WORKER_KEY)
                and hmac.compare_digest(self.headers.get("X-Flixhome-Worker", "").encode(), WORKER_KEY.encode()))

    def read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if self.headers.get_content_type() != "application/json" or not 1 <= length <= 8192:
            raise ValueError("Envie um objeto JSON de até 8 KB.")
        data = json.loads(self.rfile.read(length))
        if not isinstance(data, dict):
            raise ValueError("Envie um objeto JSON.")
        return data

    def do_GET(self) -> None:
        path = self.path
        if not self.allowed():
            return self.json({"error": "Acesso local inválido."}, 403)
        if path == "/api/health":
            self.json({"ok": GOANIME.is_file() and FFPROBE.is_file(),
                       "tmdb": bool(user_environment("TMDB_READ_TOKEN") or user_environment("TMDB_API_KEY")),
                       "sources": SOURCES, "anime_sources": ["auto", "ptbr", *ANIME_SOURCES],
                       "movie_sources": ["movietv", *MOVIE_SOURCES]})
        elif path == "/api/settings":
            self.json({**load_settings(), "drives": available_drives()})
        elif path == "/api/jobs":
            with JOBS_LOCK:
                jobs = [job.copy() for job in reversed(JOBS.values())]
            self.json(jobs)
        elif path == "/api/publications":
            with PUBLICATION_LOCK:
                items = sorted(PUBLICATIONS.values(), key=lambda item: item["created_at"], reverse=True)
                fields = ("id", "job_id", "title", "cover", "media_type", "season", "episode",
                          "version", "status", "message", "name", "catalog_season", "catalog_episode")
                payload = [{key: item[key] for key in fields if key in item} for item in items]
            self.json(payload)
        else:
            self.json({"error": "Rota não encontrada."}, 404)

    def do_POST(self) -> None:
        if not self.allowed():
            return self.json({"error": "Acesso local inválido."}, 403)
        try:
            data = self.read_json()
            if self.path == "/api/search":
                query = bounded_text(data, "query", 120)
                category = bounded_text(data, "category", 12, "all")
                if len(query) < 2 or category not in {"all", "anime", "series", "movie"}:
                    raise ValueError("Digite pelo menos dois caracteres e escolha uma categoria válida.")
                return self.json({"results": catalog_search(query, category)})
            if self.path == "/api/seasons":
                return self.json({"seasons": season_options(bounded_text(data, "id", 24))})
            if self.path == "/api/settings":
                letter = bounded_text(data, "drive", 3).upper()
                drive = next((item for item in available_drives() if item["root"].upper() == letter), None)
                if not drive:
                    raise ValueError("Selecione um disco disponível.")
                destination = Path(drive["destination"])
                if destination.resolve() != destination:
                    raise ValueError("GoAnimeDownloads aponta para outro destino neste disco.")
                return self.json({**save_settings(destination), "drives": available_drives()})
            if self.path == "/api/open-downloads":
                root = prepare_destination(current_download_root())
                os.startfile(str(root))
                return self.json({"ok": True})
            if self.path == "/api/jobs":
                if not GOANIME.is_file() or not FFPROBE.is_file():
                    return self.json({"error": "GoAnime ou ffprobe indisponível. Execute o inicializador."}, 503)
                return self.json(queue_job(data), 202)
            if self.path == "/api/retry-publication":
                item_id = bounded_text(data, "id", 23)
                with PUBLICATION_LOCK:
                    item = PUBLICATIONS.get(item_id)
                    if item is None:
                        return self.json({"error": "Envio não encontrado."}, 404)
                    if item["status"] != "failed":
                        return self.json({"error": "O envio já está ativo ou concluído."}, 409)
                    store_publication({**item, "status": "pending", "message": "Aguardando novo envio."})
                PUBLICATION_QUEUE.put(item_id)
                return self.json({"ok": True}, 202)
            if self.path in {"/api/cancel", "/api/retry"}:
                job_id = bounded_text(data, "id", 16)
                with JOBS_LOCK:
                    job = JOBS.get(job_id)
                    if job is None:
                        return self.json({"error": "Item não encontrado."}, 404)
                    if self.path == "/api/cancel":
                        if job["status"] == "queued":
                            job.update(status="cancelled", message="Cancelado na fila.", finished_at=now())
                        elif job["status"] in {"starting", "running"}:
                            job.update(status="cancelling", message="Cancelando e preservando arquivos completos…")
                        else:
                            return self.json({"error": "Este item já encerrou ou está sendo cancelado."}, 409)
                        return self.json(job.copy())
                    if job["status"] not in {"failed", "partial", "cancelled"}:
                        return self.json({"error": "Este item não pode ser repetido."}, 409)
                    previous = job.copy()
                return self.json(retry_job(previous), 202)
            self.json({"error": "Rota não encontrada."}, 404)
        except (urllib.error.URLError, TimeoutError):
            self.json({"error": "O serviço de metadados está indisponível. Tente novamente."}, 502)
        except (ValueError, TypeError) as exc:
            self.json({"error": str(exc)}, 400)
        except OSError as exc:
            self.json({"error": f"Não foi possível acessar o destino. Verifique o disco e a permissão de escrita. ({exc.strerror or exc})"}, 422)


if __name__ == "__main__":
    if not WORKER_KEY:
        raise SystemExit("Inicie este serviço pelo iniciar-flixhome.bat.")
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    resume_publications()
    threading.Thread(target=publication_worker, daemon=True).start()
    threading.Thread(target=worker, daemon=True).start()
    server.serve_forever()
