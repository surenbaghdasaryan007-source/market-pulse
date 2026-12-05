/* One multiplexed SSE per browser page; references share server upstream collectors. */
(function () {
  if (window.MPData) return;
  const channels = new Map();
  let source = null,
    timer = null,
    pageClosed = false;
  const key = (p) => [p.exchange, p.asset, p.kind].join(":");
  function publish(entry, data) {
    if (data.rows) {
      const merged = new Map(
        (entry.last?.rows || []).map((r) => [String(r.id), r]),
      );
      for (const r of data.rows) merged.set(String(r.id), r);
      data = {
        ...data,
        rows: [...merged.values()]
          .filter((r) => r.time > Date.now() - 86400000)
          .sort((a, b) => a.time - b.time)
          .slice(-12000),
      };
    }
    entry.last = data;
    for (const f of entry.listeners)
      try {
        f(data);
      } catch (e) {
        console.error("Data consumer:", e);
      }
  }
  function close() {
    source?.close();
    source = null;
  }
  function reconnect() {
    clearTimeout(timer);
    timer = null;
    close();
    if (document.hidden || pageClosed || !channels.size) return;
    const current = (source = new EventSource(
      "/api/lab/stream-batch?channels=" +
        encodeURIComponent([...channels.keys()].sort().join(",")),
    ));
    current.onmessage = (e) => {
      if (source !== current) return;
      try {
        const data = JSON.parse(e.data),
          entry = channels.get(key(data));
        if (entry) publish(entry, data);
      } catch (e) {
        console.error("Data packet:", e);
      }
    };
    current.onerror = () => {
      if (source !== current) return;
      for (const entry of channels.values())
        publish(entry, {
          ...entry.last,
          status: entry.last?.lastAt ? "STALE" : "OFFLINE",
          error: "Соединение прервано",
        });
    };
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(reconnect, 40);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearTimeout(timer);
      close();
      for (const entry of channels.values())
        publish(entry, {
          ...entry.last,
          status: entry.last?.lastAt ? "STALE" : "OFFLINE",
          error: "Поток приостановлен в скрытой вкладке",
        });
    } else schedule();
  });
  addEventListener("pagehide", () => {
    pageClosed = true;
    clearTimeout(timer);
    close();
  });
  addEventListener("pageshow", (e) => {
    if (e.persisted) {
      pageClosed = false;
      schedule();
    }
  });
  window.MPData = {
    subscribe(params, cb) {
      const k = key(params);
      let entry = channels.get(k);
      if (!entry) {
        if (channels.size >= 16)
          throw new Error("Лимит 16 наблюдаемых каналов");
        entry = { listeners: new Set(), last: null };
        channels.set(k, entry);
        schedule();
      }
      entry.listeners.add(cb);
      if (entry.last) cb(entry.last);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        entry.listeners.delete(cb);
        if (!entry.listeners.size) {
          channels.delete(k);
          if (!channels.size) {
            clearTimeout(timer);
            close();
          } else schedule();
        }
      };
    },
    get activeConnections() {
      return source ? 1 : 0;
    },
    get activeSubscriptions() {
      return channels.size;
    },
  };
})();
