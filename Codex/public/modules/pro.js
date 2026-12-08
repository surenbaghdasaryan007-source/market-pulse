import {content} from "/workbench.js";

export function mount() {
  content.innerHTML = `<section class="tool-panel">
    <h2>От всплеска до проверки сделки</h2>
    <p>Найди необычную активность, оцени стоимость входа и проверь, что рынок сделал дальше. Без ключей биржи и без отправки ордеров.</p>
    <a class="btn" href="/volume-bridge?source=binance%3Aspot&amp;target=bingx%3Aspot&amp;watch=ZEC">Пройти на примере ZEC · живые данные</a>
  </section>
  <div class="tool-grid">
    <section class="tool-panel">
      <h2>1. Что сейчас происходит?</h2>
      <p>Выбери две биржи: где искать всплеск исполненных сделок и на каком рынке смотреть изменение цены и объёма.</p>
      <div class="tool-toolbar"><a class="btn" href="/volume-bridge?view=spikes">Открыть всплески</a></div>
    </section>
    <section class="tool-panel">
      <h2>2. Сколько съест вход?</h2>
      <p>Проверь одинаковый размер позиции на двух биржах. Сравни спред, проскальзывание и стоимость входа и сразу выхода по видимым уровням стакана.</p>
      <div class="tool-toolbar"><a class="btn" href="/trade-check?venue=binance%3Aspot&amp;product=ZECUSDT&amp;compareVenue=bingx%3Aspot&amp;compareProduct=ZEC-USDT">Сравнить на примере ZEC</a></div>
    </section>
    <section class="tool-panel">
      <h2>3. Что было после всплеска?</h2>
      <p>Открой «Разбор» у обнаруженного события в журнале. Посмотри, куда изменилась цена на второй бирже спустя 1, 5 и 15 минут после начала окна наблюдения.</p>
      <div class="tool-toolbar"><a class="btn" href="/volume-bridge?view=history">Открыть журнал всплесков</a></div>
    </section>
    <section class="tool-panel">
      <h2>С чего начать?</h2>
      <p>Выбери пару и получи понятный учебный сценарий, если закрытые свечи подтверждают условия. У каждого сценария есть ориентиры и причина отмены.</p>
      <div class="tool-toolbar"><a class="btn" href="/trade-planner">Открыть AI Trade Planner</a></div>
    </section>
  </div>
  <p class="tool-note">Бесплатно: скринер, график с рисунками и сравнение стаканов. Закрытая бета Pro по приглашению, без списаний: сканер сценариев и проверка сценария на истории в планировщике. Расчёты не являются сделками, прогнозами или обещаниями прибыли.</p>`;
}
