(() => {
  const $ = selector => document.querySelector(selector);
  const state = { items: [], category: 'Все', limit: 9, loading: true };
  const calendar = { items: [], loading: false, loaded: false };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  function render() {
    const q = ($('#newsSearch')?.value || '').trim().toLowerCase();
    const filtered = state.items.filter(item => (state.category === 'Все' || item.category === state.category) &&
      (!q || `${item.title} ${item.description || ''} ${item.originalTitle || ''} ${item.source}`.toLowerCase().includes(q)));
    const visible = filtered.slice(0, state.limit);
    document.querySelectorAll('.news-tab').forEach(button => button.classList.toggle('active', button.dataset.newsCategory === state.category));
    $('#newsGrid').innerHTML = visible.map(item => {
      const parsed = item.published ? new Date(item.published) : null;
      const date = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toLocaleString('ru-RU', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) : 'Дата не указана';
      return `<a class="news-card" href="${escape(item.url)}" target="_blank" rel="noopener noreferrer"><div class="news-card-top"><span class="tag" translate="no">${escape(item.source)}</span><span>${escape(item.category)}</span></div><h3 title="${escape(item.originalTitle || '')}">${escape(item.title)}</h3>${item.description ? `<p>${escape(item.description)}</p>` : ''}<div class="news-card-bottom"><time>${escape(date)}</time><span>Читать →</span></div></a>`;
    }).join('') || `<div class="news-empty">${state.loading ? 'Загружаем новости…' : state.items.length ? 'Ничего не найдено. Измените тему или запрос.' : 'Новости пока не загружены. Нажмите «Обновить» или попробуйте позже.'}</div>`;
    $('#newsCount').textContent = filtered.length ? `Показано ${visible.length} из ${filtered.length}` : '';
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
      const warnings = [];
      if (data.errors.length) warnings.push(`Временно недоступны источники: ${data.errors.join(', ')}.`);
      $('#newsUpdated').textContent = 'Переводим новости…';
      state.loading = false; render();
      const translated = await window.translateItemsToRussian(data.items, ['title','description']);
      state.items = translated.items;
      if (translated.failed) warnings.push('Часть новостей не удалось перевести — показан оригинал.');
      $('#newsNotice').hidden = !warnings.length;
      $('#newsNotice').textContent = warnings.join(' ');
      const date = new Date(data.fetchedAt);
      $('#newsUpdated').textContent = Number.isNaN(date.getTime()) ? '' : `Обновлено в ${date.toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' })}`;
    } catch (error) {
      $('#newsNotice').hidden = false;
      $('#newsNotice').textContent = `Не удалось загрузить новости (${error.message}). Проверьте интернет и нажмите «Обновить».`;
      $('#newsUpdated').textContent = 'Ошибка обновления';
    } finally { state.loading = false; button.disabled = false; render(); }
  }
  document.querySelectorAll('.news-tab').forEach(button => button.addEventListener('click', () => { state.category = button.dataset.newsCategory; state.limit = 9; render(); }));
  $('#newsMore').addEventListener('click', () => { state.limit += 9; render(); });
  $('#newsSearch').addEventListener('input', () => { state.limit = 9; render(); });
  $('#newsRefresh').addEventListener('click', refresh);
  const impactLabels = { High:'Высокая', Medium:'Средняя', Low:'Низкая', Holiday:'Выходной', Unknown:'Не указана' };
  function renderCalendar() {
    const currency = $('#calendarCurrency').value, impact = $('#calendarImpact').value;
    const period = $('#calendarPeriod').value, query = $('#calendarSearch').value.trim().toLowerCase();
    const now = Date.now();
    const items = calendar.items.filter(item =>
      (currency === 'all' || item.currency === currency) &&
      (impact === 'all' || item.impact === impact) &&
      (period === 'all' || (period === 'today' ? new Date(item.date).toDateString() === new Date(now).toDateString() : period === 'upcoming' ? Date.parse(item.date) >= now : Date.parse(item.date) < now)) &&
      `${item.title} ${item.originalTitle || ''} ${item.currency}`.toLowerCase().includes(query));
    const nextIndex = items.findIndex(item => Date.parse(item.date) >= now);
    $('#calendarRows').innerHTML = items.map((item, index) => {
      const date = new Date(item.date);
      const dayRaw = date.toLocaleDateString('ru-RU', {day:'numeric', month:'short', weekday:'short'});
      const day = dayRaw.charAt(0).toUpperCase() + dayRaw.slice(1);
      const time = date.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'});
      return `<tr${index === nextIndex ? ' class="next-event"' : ''}><td class="calendar-date"><strong>${escape(day)}</strong><small>${escape(time)}</small></td><td><span class="calendar-currency">${escape(item.currency || '—')}</span></td><td><span class="impact impact-${escape(item.impact.toLowerCase())}"><i></i>${escape(impactLabels[item.impact] || 'Не указана')}</span></td><td class="calendar-event">${escape(item.title)}${item.unit ? `<small class="event-unit">${escape(item.unit)}</small>` : ''}</td><td class="num"><b>${escape(item.actual || '—')}</b></td><td class="num">${escape(item.forecast || '—')}</td><td class="num secondary">${escape(item.previous || '—')}</td></tr>`;
    }).join('');
    $('#calendarEmpty').hidden = items.length > 0;
    $('#calendarEmpty').textContent = calendar.loading ? 'Загружаем календарь…' : calendar.items.length ? 'Событий по выбранным фильтрам не найдено.' : 'События не загружены. Попробуйте обновить календарь.';
    $('#calendarCount').textContent = `Показано ${items.length} из ${calendar.items.length} событий`;
  }
  async function refreshCalendar() {
    const button = $('#calendarRefresh');
    button.disabled = true; calendar.loading = true; renderCalendar();
    try {
      const response = await fetch('/api/calendar', {cache:'no-store'});
      if (!response.ok) throw new Error(`сервер ответил ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data.items)) throw new Error('некорректный ответ сервера');
      calendar.items = data.items;
      calendar.loaded = true;
      $('#calendarUpdated').textContent = 'Переводим события…';
      renderCalendar();
      const translated = await window.translateItemsToRussian(data.items, ['title','unit']);
      calendar.items = translated.items;
      $('#calendarScope').textContent = `${data.scope || 'Экономические события'} · время вашего устройства`;
      $('#calendarSource').textContent = `Источник: ${data.source || 'не указан'} · Значения могут отсутствовать`;
      $('#calendarAttribution').hidden = data.source !== 'XOOMAR';
      $('#calendarAttribution').textContent = data.source === 'XOOMAR' ? `Data: XOOMAR. ${data.attribution || ''}` : '';
      const selector = $('#calendarCurrency'), selected = selector.value;
      const currencies = [...new Set(calendar.items.map(item => item.currency).filter(Boolean))].sort();
      selector.innerHTML = '<option value="all">Все валюты</option>' + currencies.map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join('');
      selector.value = currencies.includes(selected) ? selected : 'all';
      const updated = new Date(data.fetchedAt);
      $('#calendarUpdated').textContent = Number.isNaN(updated.getTime()) ? '' : `Обновлено в ${updated.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'})}`;
      const warnings = [];
      if (data.stale) warnings.push('Источник временно недоступен. Показаны последние сохранённые данные; расписание могло измениться.');
      if (translated.failed) warnings.push('Часть событий не удалось перевести — показаны оригинальные названия.');
      $('#calendarNotice').hidden = !warnings.length;
      $('#calendarNotice').textContent = warnings.join(' ');
    } catch (error) {
      $('#calendarNotice').hidden = false;
      $('#calendarNotice').textContent = `Не удалось загрузить календарь (${error.message}). Проверьте интернет или повторите попытку позже.`;
      $('#calendarUpdated').textContent = 'Ошибка обновления';
    } finally { calendar.loading = false; button.disabled = false; renderCalendar(); }
  }
  function showView() {
    const showCalendar = location.hash === '#calendar';
    document.querySelector('.news-section').hidden = showCalendar;
    document.querySelector('.calendar-section').hidden = !showCalendar;
    document.querySelectorAll('.briefing-tab').forEach(button => { const on = button.dataset.view === (showCalendar ? 'calendar' : 'news'); button.classList.toggle('active', on); button.setAttribute('aria-selected', String(on)); });
    document.querySelector('.crumbs strong').textContent = showCalendar ? 'Календарь' : 'Новости';
    document.querySelector('.page-head h1').textContent = showCalendar ? 'Календарь' : 'Новости мира';
    document.querySelector('.page-head .eyebrow').textContent = showCalendar ? 'Макроэкономика · неделя' : 'Экономика · геополитика · торговля';
    window.MP?.syncSegmented?.();
    if (showCalendar && !calendar.loaded && !calendar.loading) refreshCalendar();
  }
  document.querySelectorAll('.briefing-tab').forEach(button => button.addEventListener('click', () => {
    const hash = button.dataset.view === 'calendar' ? '#calendar' : '#news';
    if (location.hash === hash) showView(); else location.hash = hash;
  }));
  window.addEventListener('hashchange', showView);
  ['calendarCurrency','calendarImpact','calendarPeriod','calendarSearch'].forEach(id => $(`#${id}`).addEventListener(id === 'calendarSearch' ? 'input' : 'change', renderCalendar));
  $('#calendarReset').addEventListener('click', () => {
    $('#calendarCurrency').value = 'all'; $('#calendarImpact').value = 'all';
    $('#calendarPeriod').value = 'all'; $('#calendarSearch').value = ''; renderCalendar();
  });
  $('#calendarRefresh').addEventListener('click', refreshCalendar);
  showView();
  const visible = () => document.visibilityState !== 'hidden';
  setInterval(() => { if (calendar.loaded && visible()) refreshCalendar(); }, 300000);
  refresh(); setInterval(() => { if (visible()) refresh(); }, 300000);
  window.MP?.palette?.register(() => state.items.slice(0, 30).map(item => ({ group:'Новости', label:item.title, hint:item.source, icon:'news', run:() => window.open(item.url, '_blank', 'noopener') })));
})();
