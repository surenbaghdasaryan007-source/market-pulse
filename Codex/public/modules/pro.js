import {content} from "/workbench.js";

export function mount() {
  content.innerHTML = `<section class="tool-panel">
    <h2>От всплеска до проверки сделки</h2>
    <p>Найди необычную активность, оцени стоимость входа и проверь, что рынок сделал дальше. Без ключей биржи и без отправки ордеров.</p>
  </section>
  <div class="tool-grid">
    <section class="tool-panel">
      <h2>1. Что сейчас происходит?</h2>
      <p>Выбери две биржи: где искать всплеск исполненных сделок и на каком рынке смотреть изменение цены и объёма.</p>
      <div class="tool-toolbar"><a class="btn" href="/volume-bridge?view=spikes">Открыть всплески</a></div>
    </section>
    <section class="tool-panel">
      <h2>2. Сколько съест вход?</h2>
      <p>Укажи пару, направление, размер и свою комиссию. Оценим цену исполнения и издержки по текущим уровням стакана, а не по красивой цене на графике.</p>
      <div class="tool-toolbar"><a class="btn" href="/trade-check">Проверить сделку</a></div>
    </section>
    <section class="tool-panel">
      <h2>3. Что было после всплеска?</h2>
      <p>Открой «Разбор» у обнаруженного события в журнале. Посмотри, куда изменилась цена на второй бирже спустя 1, 5 и 15 минут после начала окна наблюдения.</p>
      <div class="tool-toolbar"><a class="btn" href="/volume-bridge?view=history">Открыть журнал всплесков</a></div>
    </section>
    <section class="tool-panel">
      <h2>С чего начать?</h2>
      <p>Выбери пару и получи понятный учебный сценарий, если закрытые свечи подтверждают условия. У каждого сценария есть ориентиры и причина отмены.</p>
      <div class="tool-toolbar"><a class="btn" href="/trade-planner">Открыть AI Trade Planner</a><a href="/trade-scenarios">Учебные сценарии для новичков</a></div>
    </section>
  </div>
  <p class="tool-note">Базовый планировщик доступен бесплатно. Расширенные функции планировщика требуют доступа PRO. Расчёты не являются сделками, прогнозами или обещаниями прибыли.</p>`;
}
