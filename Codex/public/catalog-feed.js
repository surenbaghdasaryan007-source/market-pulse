/* Exact venue product: poll only while this chart is visible. */
window.MPCatalogFeed = {
  start({ venue, product, timeframe, onData, onStatus, onEvents }) {
    let stopped = false,
      busy = false;
    const controller = new AbortController(),
      params = new URLSearchParams({ venue, product, timeframe });
    async function read(route) {
      const r = await fetch("/api/lab/" + route + "?" + params, {
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(22000),
        ]),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      return d;
    }
    async function refresh() {
      if (stopped || busy || document.hidden) return;
      busy = true;
      try {
        const d = await read("candles");
        if (stopped) return;
        onData(d.candles, d);
        const age = Date.now() / 1000 - d.candles.at(-1).time;
        const mins =
          { "1H": 60, "4H": 240, "12H": 720, "1D": 1440, "1W": 10080 }[
            timeframe
          ] || parseInt(timeframe);
        onStatus(
          "ready",
          (age > 2 * mins * 60 ? "STALE" : "REST") +
            " · " +
            venue +
            " · " +
            product +
            " · " +
            new Date(d.fetchedAt).toLocaleTimeString(),
        );
        if (onEvents) {
          const r = await read("algo");
          if (!stopped) onEvents(r.events.filter((e) => e.raw === product));
        }
      } catch (e) {
        if (!stopped) onStatus("error", e.message);
      } finally {
        busy = false;
      }
    }
    refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return {
      refresh,
      stop() {
        stopped = true;
        controller.abort();
        clearInterval(timer);
        document.removeEventListener("visibilitychange", refresh);
      },
    };
  },
};
