(() => {
  const cache = new Map();
  async function translate(texts) {
    const originals = texts.map(value => String(value || '').replace(/\s+/g, ' ').trim());
    const missing = [...new Set(originals.filter(text => text && !cache.has(text)))];
    const batches = [];
    let batch = [], size = 0;
    for (const text of missing) {
      if (batch.length && (size + text.length > 4000 || batch.length >= 40)) { batches.push(batch); batch = []; size = 0; }
      batch.push(text); size += text.length + 1;
    }
    if (batch.length) batches.push(batch);
    let cooldown = false;
    async function request(parts) {
      if (cooldown) throw new Error('cooldown');
      const response = await fetch('/api/translate', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ texts:parts }), signal:AbortSignal.timeout(12000) });
      if (response.status === 503) cooldown = true;
      if (!response.ok) throw new Error('Translation unavailable');
      const data = await response.json();
      if (!Array.isArray(data.texts) || data.texts.length !== parts.length) throw new Error('Translation alignment mismatch');
      parts.forEach((text, index) => { if (data.texts[index]) cache.set(text, data.texts[index]); });
    }
    async function runGroups(groups) {
      let next = 0;
      async function worker() {
        while (next < groups.length) {
          const group = groups[next++];
          try { await request(group); } catch { /* Keep original text on failure. */ }
        }
      }
      await Promise.all(Array.from({length:Math.min(2, groups.length)}, worker));
    }
    await runGroups(batches);
    const retry = missing.filter(text => !cache.has(text));
    // Individual retries handle merged line breaks, without flooding an unavailable service.
    if (!cooldown && retry.length <= 12) await runGroups(retry.map(text => [text]));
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
