/* Shared SSE consumers; upstream WebSockets are shared by the server. */
(function () {
  const channels = new Map();
  function publish(entry, data) {
    entry.last = data;
    for (const f of entry.listeners)
      try {
        f(data);
      } catch (err) {
        console.error("Data consumer:", err);
      }
  }
  function connect(key, entry) {
    if (document.hidden || entry.source) return;
    const source = (entry.source = new EventSource("/api/lab/stream?" + key));
    source.onmessage = (e) => {
      try {
        publish(entry, JSON.parse(e.data));
      } catch (err) {
        console.error("Data packet:", err);
      }
    };
    source.onerror = () =>
      publish(entry, {
        ...entry.last,
        status: entry.last?.lastAt ? "STALE" : "OFFLINE",
        error: "Соединение прервано",
      });
  }
  document.addEventListener("visibilitychange", () => {
    for (const [key, entry] of channels) {
      if (document.hidden) {
        entry.source?.close();
        entry.source = null;
        publish(entry, {
          ...entry.last,
          status: entry.last?.lastAt ? "STALE" : "OFFLINE",
          error: "Поток приостановлен в скрытой вкладке",
        });
      } else connect(key, entry);
    }
  });
  window.MPData = {
    subscribe(params, cb) {
      const key = new URLSearchParams(Object.entries(params).sort()).toString();
      let entry = channels.get(key);
      if (!entry) {
        entry = { source: null, listeners: new Set(), last: null };
        channels.set(key, entry);
      }
      entry.listeners.add(cb);
      if (entry.last) cb(entry.last);
      connect(key, entry);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        entry.listeners.delete(cb);
        if (!entry.listeners.size) {
          entry.source?.close();
          channels.delete(key);
        }
      };
    },
    get activeConnections() {
      return channels.size;
    },
  };
})();
