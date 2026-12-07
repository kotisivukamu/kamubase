// The lesson page's uploads: a video ([data-lms-upload]) and lesson files
// ([data-lms-files]). Each asks the instance for an upload URL, PUTs the file
// straight there (the bucket, or the instance's own /_files), then tells the
// instance it is done and reloads. Served from the instance (script-src
// 'self'); the page's CSP allows the bucket in connect-src.
(() => {
  const json = async (path, method, body) => {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || String(res.status));
    return data;
  };
  // XHR for the upload itself: fetch has no upload progress. The browser
  // sets Content-Length from the file, which a file's URL is signed for.
  const put = (url, file, type, bar, done = 0, total = file.size) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url);
      xhr.setRequestHeader("content-type", type);
      xhr.upload.addEventListener("progress", (e) => {
        if (e.lengthComputable) bar.value = Math.round(((done + e.loaded) / Math.max(total, 1)) * 100);
      });
      xhr.addEventListener("load", () => (xhr.status < 300 ? resolve() : reject(new Error(String(xhr.status)))));
      xhr.addEventListener("error", () => reject(new Error("network")));
      xhr.send(file);
    });

  /** The shared busy state of an upload box; `run` does the work, a thrown message is toasted. */
  const box = (el, run) => {
    const input = el.querySelector("input[type=file]");
    const start = el.querySelector("[data-lms-upload-start]");
    const status = el.querySelector(".lms-upload-status");
    const bar = el.querySelector("progress");
    start.addEventListener("click", async () => {
      if (!input.files?.length) return input.focus();
      start.disabled = true;
      start.setAttribute("aria-busy", "true");
      el.setAttribute("data-busy", "");
      status.textContent = el.dataset.uploading;
      try {
        await run([...input.files], bar);
      } catch (err) {
        status.textContent = "";
        el.removeAttribute("data-busy");
        start.disabled = false;
        start.removeAttribute("aria-busy");
        window.kb.toast(err instanceof Error && err.name === "Refused" ? err.message : el.dataset.failed, "danger");
        return;
      }
      window.kb.toastAfterReload(el.dataset.uploaded, "success");
      location.reload();
    });
  };
  const refused = (message) => Object.assign(new Error(message), { name: "Refused" });

  const video = document.querySelector("[data-lms-upload]");
  if (video) {
    box(video, async ([file], bar) => {
      const lesson = video.dataset.lmsUpload;
      const { upload_url, key } = await json(`/api/teacher/lessons/${lesson}/video-upload`, "POST", { content_type: file.type });
      await put(upload_url, file, file.type, bar);
      await json(`/api/teacher/lessons/${lesson}/video`, "PUT", { key });
    });
  }

  const files = document.querySelector("[data-lms-files]");
  if (files) {
    box(files, async (list, bar) => {
      const lesson = files.dataset.lmsFiles;
      // The limits are the server's; checked here first so nothing half-uploads.
      if (list.length > Number(files.dataset.room)) throw refused(files.dataset.tooMany);
      if (list.some((f) => f.size > Number(files.dataset.maxBytes))) throw refused(files.dataset.tooBig);
      const total = list.reduce((n, f) => n + f.size, 0);
      let done = 0;
      for (const file of list) {
        const type = file.type || "application/octet-stream";
        const { file: row, upload_url } = await json(`/api/teacher/lessons/${lesson}/file-upload`, "POST", { name: file.name, content_type: type, size: file.size });
        try {
          await put(upload_url, file, type, bar, done, total);
          await json(`/api/teacher/lesson-files/${row.id}/ready`, "POST");
        } catch (err) {
          // Not left waiting: the row counts against the lesson's limit until removed.
          await json(`/api/teacher/lesson-files/${row.id}`, "DELETE").catch(() => {});
          throw err;
        }
        done += file.size;
      }
    });
  }
})();
