// The lesson page's uploads: a video ([data-lms-upload]) and lesson files
// ([data-lms-files]). Each asks the instance for an upload URL, PUTs the file
// straight there (the bucket, or the instance's own /_files), then tells the
// instance it is done and loads the page again with the box's message.
// Served from the instance (script-src 'self'); the page's CSP allows the
// bucket in connect-src.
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

  /**
   * The shared parts of an upload box: the picker shows what was chosen and
   * enables the start button; `run` does the work. A thrown message shows
   * in the box's status line; when done, the page loads again with the
   * box's message (data-next).
   */
  const box = (el, run) => {
    const input = el.querySelector("input[type=file]");
    const name = el.querySelector(".lms-picker-name");
    const start = el.querySelector("[data-lms-upload-start]");
    const status = el.querySelector(".lms-upload-status");
    const bar = el.querySelector("progress");
    const say = (text, error = false) => {
      status.textContent = text;
      status.toggleAttribute("data-error", error);
    };
    const chosen = () => {
      const list = [...(input.files ?? [])];
      name.textContent = list.length === 0 ? name.dataset.none : list.length === 1 ? list[0].name : name.dataset.many.replace("0", String(list.length));
      name.toggleAttribute("data-chosen", list.length > 0);
      start.disabled = input.disabled || list.length === 0;
      say("");
    };
    input.addEventListener("change", chosen);
    chosen();
    start.addEventListener("click", async () => {
      if (!input.files?.length) return input.focus();
      start.disabled = true;
      input.disabled = true;
      start.setAttribute("aria-busy", "true");
      el.setAttribute("data-busy", "");
      bar.value = 0;
      say(el.dataset.uploading);
      try {
        await run([...input.files], bar);
      } catch (err) {
        el.removeAttribute("data-busy");
        start.removeAttribute("aria-busy");
        input.disabled = false;
        start.disabled = false;
        say(err instanceof Error && err.name === "Refused" ? err.message : el.dataset.failed, true);
        return;
      }
      location.replace(el.dataset.next);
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
