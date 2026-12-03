(() => {
  const $ = selector => document.querySelector(selector);
  const state = { items: [], category: 'Все', limit: 9, loading: true };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  function render() {
    const filtered = state.items.filter(item => state.category === 'Все' || item.category === state.category);
    const visible = filtered.slice(0, state.limit);
    document.querySelectorAll('.news-tab').forEach(button => button.classList.toggle('active', button.dataset.newsCategory === state.category));
    $('#newsGrid').innerHTML = visible.map(item => {
      const parsed = item.published ? new Date(item.published) : null;
      const date = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toLocaleString('ru-RU', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) : 'Дата не указана';
      return `<a class="news-card" href="${escape(item.url)}" target="_blank" rel="noopener noreferrer"><div class="news-card-top"><span class="news-source">${escape(item.source)}</span><span class="news-category">${escape(item.category)}</span><span class="news-arrow">↗</span></div><h3>${escape(item.title)}</h3>${item.description ? `<p>${escape(item.description)}</p>` : ''}<div class="news-card-bottom"><span>◷ ${escape(date)}</span><span>Читать источник →</span></div></a>`;
    }).join('') || `<div class="news-empty">${state.loading ? 'Загружаем новости…' : state.items.length ? 'В этом разделе пока нет новостей.' : 'Новости пока не загружены. Нажмите «Обновить» или попробуйте позже.'}</div>`;
    $('#newsCount').textContent = `Показано ${visible.length} из ${filtered.length}`;
    $('#newsMore').hidden = visible.length >= filtered.length;
  }
  async function refresh() {
    const button = $('#newsRefresh'); button.disabled = true;
    try {
      const response = await fetch('/api/news', { cache:'no-store' });
      if (!response.ok) throw new Error(`сервер ответил ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data.items) || !Array.isArray(data.errors)) throw new Error('неожиданный ответ сервера');
      state.items = data.items;
      $('#newsNotice').hidden = !data.errors.length;
      $('#newsNotice').textContent = data.errors.length ? `Временно недоступны источники: ${data.errors.join(', ')}. Остальные новости показаны ниже.` : '';
      const date = new Date(data.fetchedAt);
      $('#newsUpdated').textContent = Number.isNaN(date.getTime()) ? '' : `Обновлено в ${date.toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' })}`;
    } catch (error) {
      $('#newsNotice').hidden = false;
      $('#newsNotice').textContent = `Не удалось загрузить новости (${error.message}). Проверьте интернет и перезапустите скринер.`;
      $('#newsUpdated').textContent = 'Ошибка обновления';
    } finally { state.loading = false; button.disabled = false; render(); }
  }
  document.querySelectorAll('.news-tab').forEach(button => button.addEventListener('click', () => { state.category = button.dataset.newsCategory; state.limit = 9; render(); }));
  $('#newsMore').addEventListener('click', () => { state.limit += 9; render(); });
  $('#newsRefresh').addEventListener('click', refresh);
  refresh(); setInterval(refresh, 300000);
})();
