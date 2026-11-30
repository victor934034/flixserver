import http.client
import json
import queue
import subprocess
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import app


class DownloadsTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.root = self.base / "first" / "GoAnimeDownloads"
        self.legacy = self.base / "legacy.json"
        self.config = self.base / "config" / "settings.json"
        self.disk = {"root": "E:\\", "destination": str(self.root), "free_bytes": 123}
        patches = patch.multiple(
            app, DATA_ROOT=self.base / "config", SETTINGS_FILE=self.config, LEGACY_SETTINGS=self.legacy,
            DEFAULT_DOWNLOAD_ROOT=self.root, JOBS={}, WORKER_KEY="test-key",
            JOB_QUEUE=Mock(), PUBLICATIONS={}, PUBLICATION_QUEUE=queue.Queue(),
            goanime_is_running=Mock(return_value=False),
        )
        patches.start()
        self.addCleanup(patches.stop)

    def series(self, **overrides):
        return app.queue_job({
            "anime": "Example & Test", "original_title": "Example & Test",
            "catalog_id": "tmdb-tv-123", "year": "2020",
            "media_type": "series", "source": "movietv", "quality": "720p",
            "audio": "pt-BR", "season": 2, "mode": "range", "start": 1,
            "end": 3, "authorized": True, **overrides,
        })

    def test_settings_import_persist_and_create_all_folders(self):
        self.legacy.write_text(json.dumps({"download_root": str(self.root)}), encoding="utf-8")
        original = self.legacy.read_bytes()
        self.assertEqual(app.current_download_root(), self.root)
        app.save_settings(self.root)
        self.assertEqual(app.current_download_root(), self.root)
        self.assertEqual(json.loads(self.config.read_text())["download_root"], str(self.root))
        self.assertEqual(self.legacy.read_bytes(), original)
        self.assertTrue(all((self.root / name).is_dir() for name in ("anime", "series", "movies")))

    def test_invalid_disk_and_unwritable_directory(self):
        blocker = self.base / "file"
        blocker.write_text("keep me", encoding="utf-8")
        with self.assertRaises(OSError):
            app.save_settings(blocker)
        self.assertFalse(self.config.exists())
        with patch.object(Path, "exists", return_value=False):
            with self.assertRaisesRegex(ValueError, "disco"):
                app.validate_download_root("Z:\\GoAnimeDownloads", create=True)

    def test_job_and_retry_keep_original_destination(self):
        job = self.series()
        new_root = self.base / "second" / "GoAnimeDownloads"
        app.save_settings(new_root)
        self.assertEqual(Path(job["output_dir"]), self.root / "series")
        self.assertEqual(Path(self.series()["output_dir"]), new_root / "series")
        app.JOBS[job["id"]]["status"] = "failed"
        retry = app.retry_job(job)
        self.assertEqual(retry["output_dir"], job["output_dir"])
        self.assertNotEqual(retry["id"], job["id"])

    def test_command_keeps_arguments_separate_and_passes_destination(self):
        job = self.series(anime='A & B %TEST% "C"')
        dest = Path(job["output_dir"]) / ".flixhome-in-progress" / "working directory"
        args = app.job_command(job, "plutotv", dest, 1, 3)
        self.assertEqual(args[args.index("-o") + 1], str(dest))
        self.assertEqual(args[-3:], ['A & B %TEST% "C"', "2", "1-3"])
        self.assertIn("-r", args)
        self.assertEqual(args[args.index("--audio") + 1], "pt-BR")
        one = app.job_command(job, "plutotv", dest, 3, 3)
        self.assertEqual(one[one.index("--type") + 1], "tv")
        self.assertEqual(one[-2:], ["2", "3"])
        movie = app.queue_job({"anime": "Movie", "media_type": "movie", "source": "plutotv",
                               "quality": "best", "mode": "movie", "authorized": True})
        self.assertEqual(app.job_command(movie, "plutotv", Path(movie["output_dir"]), 1, 1)[-1], "Movie")

    def test_secure_validation(self):
        for overrides in ({"authorized": "true"}, {"anime": "--help"},
                          {"source": "hianime"}, {"season": True}, {"start": 1.5},
                          {"end": 5000}, {"anime": "line\nbreak"}):
            with self.subTest(overrides=overrides):
                with self.assertRaises(ValueError):
                    self.series(**overrides)

    def test_publish_requires_matching_tmdb_id(self):
        for overrides in ({"catalog_id": "tt1000"}, {"catalog_id": "tmdb-movie-123"},
                          {"catalog_version": "unknown"}):
            with self.subTest(overrides=overrides):
                with self.assertRaises(ValueError):
                    self.series(publish=True, **overrides)

    def test_verified_existing_video_is_queued_and_recovers_after_restart(self):
        job = self.series(publish=True, catalog_version="subtitled", end=1)
        file = self.root / "series" / "Example & Test - S02E01.mp4"
        file.write_bytes(b"verified fixture")
        with patch.object(app, "complete_media", return_value=True), patch.object(app.subprocess, "Popen") as popen:
            app.run_job(job["id"])
        popen.assert_not_called()
        item_id = app.PUBLICATION_QUEUE.get_nowait()
        self.assertEqual(app.PUBLICATIONS[item_id]["version"], "subtitled")
        self.assertEqual(app.PUBLICATIONS[item_id]["file"], str(file))
        self.assertTrue((app.DATA_ROOT / "publications" / (item_id + ".json")).is_file())
        app.PUBLICATIONS.clear()
        app.resume_publications()
        self.assertEqual(app.PUBLICATION_QUEUE.get_nowait(), item_id)
        self.assertEqual(app.PUBLICATIONS[item_id]["status"], "pending")

    def test_fallback_preserves_legacy_file_and_downloads_only_missing(self):
        job = self.series()
        legacy = self.root / "movies" / "Example & Test (2020) {tmdb-123}" / "Season 02"
        legacy.mkdir(parents=True)
        first = legacy / "Example & Test (2020) - S02E01.mp4"
        first.write_bytes(b"existing")
        commands = []

        def fake_popen(args, **kwargs):
            self.assertEqual(kwargs["creationflags"], subprocess.CREATE_NEW_CONSOLE)
            self.assertNotIn("cmd.exe", args[0])
            stage = Path(args[args.index("-o") + 1])
            self.assertTrue(stage.is_relative_to(self.root / "series"))
            commands.append((args[args.index("--source") + 1], args[-1]))
            if len(commands) == 1:
                (stage / "Example & Test - S02E02.mp4").write_bytes(b"valid")
                (stage / "First Provider - S02E03.mp4.part0").write_bytes(b"incomplete")
            else:
                (stage / "Example & Test (2020) - S02E03.mp4").write_bytes(b"valid")
            return Mock(poll=lambda: 0, wait=lambda: 0)

        with patch.object(app.subprocess, "Popen", side_effect=fake_popen), \
             patch.object(app, "complete_media", return_value=True):
            app.run_job(job["id"])
        self.assertEqual(commands, [("startflix", "2-3"), ("topcine", "3")])
        self.assertEqual(first.read_bytes(), b"existing")
        self.assertEqual(app.JOBS[job["id"]]["status"], "completed")
        self.assertEqual(app.JOBS[job["id"]]["progress"], 100)
        self.assertEqual(len(list((self.root / "series").glob("*.mp4"))), 2)
        self.assertEqual(len(list(self.root.rglob("*.part0"))), 1)
        retry = self.series()
        with patch.object(app.subprocess, "Popen") as popen, patch.object(app, "complete_media", return_value=True):
            app.run_job(retry["id"])
        popen.assert_not_called()
        self.assertEqual(app.JOBS[retry["id"]]["status"], "completed")

    def test_waits_for_existing_goanime_and_only_falls_back_after_wrong_title(self):
        job = app.queue_job({
            "anime": "Killer Bean - O Super Herói", "original_title": "Killer Bean Forever",
            "catalog_id": "tmdb-movie-999", "media_type": "movie", "source": "movietv",
            "quality": "best", "mode": "movie", "authorized": True, "publish": True,
        })
        app.goanime_is_running.side_effect = [True, False, False]
        names = ["Super-Herói O Filme (2008).mp4", "Killer Bean Forever.mp4"]
        commands = []

        def finish_source(args, **kwargs):
            stage = Path(args[args.index("-o") + 1])
            (stage / names[len(commands)]).write_bytes(b"video")
            commands.append(args[args.index("--source") + 1])
            return Mock(poll=lambda: 0, wait=lambda: 0)

        with (
            patch.object(app.time, "sleep") as slept,
            patch.object(app.subprocess, "Popen", side_effect=finish_source),
            patch.object(app, "complete_media", return_value=True),
        ):
            app.run_job(job["id"])
        slept.assert_called_once_with(1)
        self.assertEqual(commands, ["startflix", "topcine"])
        self.assertEqual(app.JOBS[job["id"]]["status"], "completed")
        item, = app.PUBLICATIONS.values()
        self.assertEqual(Path(item["file"]).name, names[1])

    def test_same_active_request_cannot_open_duplicate_console(self):
        first = self.series()
        again = self.series()
        self.assertEqual(first["id"], again["id"])
        app.JOB_QUEUE.put.assert_called_once_with(first["id"])

    def test_partial_then_retry_never_redownloads_verified_episode(self):
        job = self.series(source="plutotv")
        calls = []
        def fake_popen(args, **kwargs):
            calls.append(args[-1])
            stage = Path(args[args.index("-o") + 1])
            (stage / "Example & Test (2020) - S02E02.mp4").write_bytes(b"valid")
            return Mock(poll=lambda: 1, wait=lambda: 1)

        with patch.object(app.subprocess, "Popen", side_effect=fake_popen), \
             patch.object(app, "complete_media", return_value=True):
            app.run_job(job["id"])
            self.assertEqual(app.JOBS[job["id"]]["status"], "partial")
            retry = app.retry_job(app.JOBS[job["id"]])
            app.run_job(retry["id"])
        self.assertEqual(calls, ["1-3", "1", "3"])
        self.assertEqual(app.JOBS[retry["id"]]["completed_files"], 1)

    def test_failed_and_running_cancel(self):
        job = self.series(source="plutotv")
        with patch.object(app.subprocess, "Popen", return_value=Mock(poll=lambda: 0, wait=lambda: 0)):
            app.run_job(job["id"])
        self.assertEqual(app.JOBS[job["id"]]["status"], "failed")
        self.assertIn("1–3", app.JOBS[job["id"]]["message"])

        retry = app.retry_job(app.JOBS[job["id"]])
        def poll():
            app.JOBS[retry["id"]]["status"] = "cancelling"
            return None
        process = Mock(poll=poll, wait=lambda: 1, pid=123)
        with patch.object(app.subprocess, "Popen", return_value=process), \
             patch.object(app.subprocess, "run") as kill_tree:
            app.run_job(retry["id"])
        self.assertEqual(kill_tree.call_args.args[0], ["taskkill.exe", "/PID", "123", "/T", "/F"])
        self.assertEqual(app.JOBS[retry["id"]]["status"], "cancelled")

    def test_ffprobe_accepts_real_video_and_rejects_partial_corrupt_or_empty(self):
        ffmpeg = app.ROOT.parent / "backend/node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe"
        good = self.base / "good.mp4"
        subprocess.run([
            str(ffmpeg), "-v", "error", "-f", "lavfi", "-i", "testsrc=size=64x64:rate=15",
            "-t", "2", "-codec:v", "mpeg4", "-movflags", "+faststart", str(good),
        ], check=True, capture_output=True)
        self.assertTrue(app.complete_media(good))
        truncated = self.base / "truncated.mp4"
        content = good.read_bytes()
        truncated.write_bytes(content[:len(content) // 2])
        self.assertFalse(app.complete_media(truncated))
        empty = self.base / "empty.mp4"
        empty.touch()
        self.assertFalse(app.complete_media(empty))
        partial = self.base / "good.mp4.part0"
        partial.write_bytes(content)
        self.assertFalse(app.complete_media(partial))
        self.assertFalse(app.complete_media(good))

    def test_http_rejects_foreign_hosts_and_origins_and_persists_drive(self):
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        auth = {"X-Flixhome-Worker": "test-key", "Content-Type": "application/json"}

        def request(method, path, body=None, headers=None):
            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
            try:
                connection.request(method, path, body, headers or {})
                response = connection.getresponse()
                return response.status, json.load(response)
            finally:
                connection.close()

        with patch.object(app, "available_drives", return_value=[self.disk]):
            self.assertEqual(request("GET", "/api/settings")[0], 403)
            self.assertEqual(request("GET", "/api/settings", headers={**auth, "Host": "external.example"})[0], 403)
            self.assertEqual(request("GET", "/api/settings", headers={**auth, "Origin": "https://external.example"})[0], 403)
            self.assertEqual(request("POST", "/api/settings", '{"drive":"Z:\\\\"}', auth)[0], 400)
            self.assertEqual(request("POST", "/api/settings", '[]', auth)[0], 400)
            status, payload = request("POST", "/api/settings", json.dumps({"drive": "E:\\"}), auth)
            self.assertEqual(status, 200)
            self.assertEqual(Path(payload["download_root"]), self.root)
            self.assertEqual(request("GET", "/api/settings", headers=auth)[1], payload)

    def test_tmdb_anime_film_is_full_movie_and_search_metadata_are_preserved(self):
        with patch.object(app, "tmdb", return_value={"results": [{
            "media_type": "movie", "id": 9, "original_language": "ja", "genre_ids": [16],
            "title": "Animação", "original_title": "Filme", "overview": "Sinopse",
            "poster_path": "/sample.jpg", "release_date": "2020-01-01",
        }]}):
            item, = app.tmdb_search("Animação", "anime")
        self.assertEqual((item["media_type"], item["title"], item["synopsis"], item["year"]),
                         ("movie", "Animação", "Sinopse", "2020"))
        self.assertTrue(item["image"].endswith("/sample.jpg"))


if __name__ == "__main__":
    unittest.main()
