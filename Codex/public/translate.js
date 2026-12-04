(() => {
  const cache = new Map();
  async function translate(texts) {
    const originals = texts.map(value => String(value || '').replace(/\s+/g, ' ').trim());
    const missing = [...new Set(originals.filter(text => text && !cache.has(text)))];
    const batches = [];
    let batch = [], size = 0;
    for (const text of missing) {
      if (batch.length && (size + text.length > 1400 || batch.length >= 12)) { batches.push(batch); batch = []; size = 0; }
      batch.push(text); size += text.length + 1;
    }
    async function request(parts) {
      const query = new URLSearchParams({ client:'gtx', sl:'en', tl:'ru', dt:'t', q:parts.join('\n') });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(`https://translate.googleapis.com/translate_a/single?${query}`, { signal:controller.signal });
        if (!response.ok) throw new Error('Translation unavailable');
        const data = await response.json();
        const translated = (data[0] || []).map(segment => segment[0] || '').join('').split('\n').map(text => text.trim());
        if (translated.length !== parts.length || translated.some(text => !text)) throw new Error('Translation alignment mismatch');
        parts.forEach((text, index) => cache.set(text, translated[index]));
      } finally { clearTimeout(timer); }
    }
    async function runGroups(groups) {
      let next = 0;
      async function worker() {
        while (next < groups.length) {
          const group = groups[next++];
          try { await request(group); } catch { /* Keep original text on failure. */ }
        }
      }
      await Promise.all(Array.from({length:Math.min(3, groups.length)}, worker));
    }
    await runGroups(batches);
    const retry = missing.filter(text => !cache.has(text));
    // Individual retries handle merged line breaks, without flooding an unavailable service.
    if (retry.length <= 40) await runGroups(retry.map(text => [text]));
    const failed = originals.some(text => text && !cache.has(text));
    return { results:originals.map(text => text ? cache.get(text) || text : ''), failed };
  }
  window.translateItemsToRussian = async (items, fields) => {
    const translated = await translate(items.flatMap(item => fields.map(field => item[field] || '')));
    const result = items.map((item, index) => {
      const copy = { ...item, originalTitle:item.originalTitle || item.title };
      fields.forEach((field, fieldIndex) => { copy[field] = translated.results[index * fields.length + fieldIndex]; });
      return copy;
    });
    return { items:result, failed:translated.failed };
  };
})();
