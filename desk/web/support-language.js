// Only bind the static controls selected by each page before it loads any records.
export const russian = () => document.documentElement.lang === 'ru';
export const text = (en, ru) => russian() ? ru : en;
export const t = value => russian() && Object.hasOwn(labels,value) ? labels[value] : value;

export function bindControls(selector) {
  const bindings = [];
  for (const control of document.querySelectorAll(selector)) {
    for (const child of control.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE || !child.data.trim()) continue;
      const original = child.data;
      bindings.push(()=>{ child.data = t(original); });
    }
    for (const key of ['aria-label','placeholder']) {
      const original = control.getAttribute(key);
      if (original) bindings.push(()=>control.setAttribute(key,t(original)));
    }
  }
  const update = () => bindings.forEach(apply=>apply());
  window.addEventListener('deskflow:language',update);
  update();
}

const labels = {
  Tickets:'Заявки', Refresh:'Обновить', 'New ticket':'Новая заявка', Profile:'Профиль',
  'Quick filters for all tickets':'Быстрые фильтры очереди', Queue:'Очередь','Clear all':'Сбросить',
  'Subject or #ID':'Тема или #номер','Search by subject or ticket ID':'Поиск по теме или номеру',
  Filters:'Фильтры',Filter:'Статус','All statuses':'Все статусы',New:'Новая','In progress':'В работе',
  Resolved:'Решена',Closed:'Закрыта','Sort by':'Сортировка','Newest first':'Сначала новые',
  'Reply deadline':'Срок ответа','Longest wait':'Дольше ждут',Priority:'Приоритет',
  'All priorities':'Все приоритеты',Urgent:'Срочный',Normal:'Обычный',Low:'Низкий',
  'First reply':'Первый ответ', All:'Все',Overdue:'Просрочен',Pending:'Ожидается',
  'On time':'Вовремя',Late:'С опозданием','Needs reply':'Ждут ответа','All tickets':'Все заявки',
  Yes:'Да',No:'Нет',Assignment:'Исполнитель','Assigned to me':'Мои заявки',Unassigned:'Не назначен',
  'Queue pages':'Страницы очереди',Previous:'Назад',Next:'Далее','Ticket details':'Карточка заявки',
  'DeskFlow · Demo workspace':'DeskFlow · Демо', 'Close form':'Закрыть форму', Subject:'Тема',
  Description:'Описание','Submit ticket':'Создать заявку',Total:'Всего','Overdue replies':'Просрочено',
  'Due by ':'Срок до ', 'Waiting since ':'Ждёт с ', 'Earliest customer message still awaiting a reply':'Первое сообщение без ответа',
  'No tickets found':'Заявок нет','Try another filter or clear your search.':'Измените фильтр или очистите поиск.',
  'Loading ticket…':'Загрузка заявки…','Loading queue…':'Загрузка очереди…','Loading profiles…':'Загрузка профилей…',
  'Profiles unavailable. Use Refresh to try again.':'Не удалось получить профили. Нажмите «Обновить».',
  '↑ Back to queue':'↑ К очереди', Customer:'Клиент', Agent:'Специалист','Ticket history':'История заявки',
  'claimed the ticket':'· заявка принята','proposed a resolution':'· предложено решение',
  'closed the ticket':'· заявка закрыта','reopened the ticket':'· заявка возвращена в работу',
  'transferred the ticket to ':'· передача заявки → ','Claim ticket':'Взять в работу',
  'Write a reply to the customer':'Напишите ответ клиенту','Add details for the support team':'Уточните детали обращения',
  'Reply to customer':'Ответ клиенту',Comment:'Комментарий','Send reply':'Ответить','Add comment':'Добавить комментарий',
  Resolve:'Предложить решение','Accept resolution':'Принять решение',Reopen:'Вернуть в работу',
  'Transfer to':'Кому передать', Transfer:'Передать', 'Changes saved.':'Изменения сохранены.',
  'Ticket created.':'Заявка создана.', 'Enter a reply before sending.':'Введите ответ перед отправкой.',
  'Enter a comment before sending.':'Введите комментарий перед отправкой.',
  'This ticket has changed. Refresh the page.':'Заявка изменилась. Проверьте обновлённые данные.',
  'Check field lengths and remove blank values.':'Проверьте длину полей и заполните пустые значения.',
  'Unable to load data. Please try again.':'Не удалось загрузить данные. Повторите попытку.',
  'Failed to fetch':'Нет связи с сервером', 'Try again':'Повторить',
  '← Back to tickets':'← К заявкам', 'QA Playground':'Полигон QA', 'Test mode':'Режим проверки',
  Stable:'Стабильный', Buggy:'С ошибками', Challenge:'Испытание','New session':'Новый сеанс',
  Scenarios:'Сценарии','Choose a scenario':'Выберите сценарий','Find the defect':'Найдите дефект',
  'One scenario has a hidden defect. You get one guess per session.':'В одном сценарии скрыт дефект. На сеанс даётся одна попытка.',
  'Suspected defect':'Предполагаемый дефект','Submit guess':'Проверить ответ','Next step':'Следующий шаг',
  'Run all steps':'Все шаги',Expected:'Ожидаемый результат',Observed:'Фактический результат',
  'Your verdict':'Ваш вердикт', Pass:'Пройдено', Fail:'Ошибка', Notes:'Заметки',
  'What did you observe?':'Что вы заметили?', 'Create defect':'Создать дефект',
  'Download bug report (.md)':'Скачать отчёт (.md)',
  'Download contains the last run of this scenario.':'В файл войдёт последний запуск сценария.',
  'Virtual clock':'Виртуальные часы','Manual clock adjustment':'Время изменено вручную',
  'Advance time':'Перевести часы вперёд','+1s':'+1 с','+15m':'+15 мин','+1h':'+1 ч','+24h':'+24 ч',
  '↺ Reset ticket & clock':'↺ Сбросить заявку и время','Ticket state':'Состояние заявки',
  'HTTP inspector':'Журнал HTTP','DeskFlow · Isolated test data':'DeskFlow · Изолированные тестовые данные',
  'Back to tickets':'К заявкам',State:'Статус',Version:'Версия','Due UTC':'Срок UTC',Events:'События',
  'SQLite history':'История SQLite','Start new session':'Начать новый сеанс','Restart scenario':'Начать сценарий заново',
  'Lab session not found or expired.':'Сеанс не найден или истёк.',
  'Close a lab session and retry.':'Закройте один из сеансов и повторите попытку.',
  'Test the standard ticket workflow in an isolated session.':'Проверьте обработку заявки в отдельном сеансе.',
  'Explore four known defects in the ticket workflow.':'Воспроизведите четыре известных дефекта в работе с заявками.',
  'Investigate one hidden defect. Switching scenarios keeps the same challenge.':'Найдите скрытый дефект. При смене сценария задание сохранится.',
  'Claim race':'Одновременный захват','Deadline boundary':'Граница срока','Resolution rules':'Условия решения',
  'Follow-up reply':'Повторный ответ','Reopen ticket':'Возврат в работу',
  'Irina opens a ticket':'Ирина создаёт заявку','Mark claims the ticket':'Марк берёт заявку в работу',
  'Mark sends the first reply':'Марк отправляет первый ответ','Mark proposes a resolution':'Марк предлагает решение',
  'Send both claims in parallel and read back the ticket':'Отправить оба запроса одновременно и перечитать заявку',
  'Irina opens an urgent ticket':'Ирина создаёт срочную заявку','Advance 15 minutes':'Перевести часы на 15 минут',
  'Advance 30 minutes':'Перевести часы на 30 минут','Advance 1 hour':'Перевести часы на час',
  'Mark sends a follow-up':'Марк отвечает повторно','Irina reopens the ticket':'Ирина возвращает заявку в работу',
  'Mark and Nina try to claim the same ticket using the same version.':'Марк и Нина одновременно берут одну версию заявки в работу.',
  'One claim returns HTTP 200 and the other 409 (stale). The winner owns version 2 with exactly one claim event.':'Один запрос вернёт HTTP 200, другой — 409 (stale). В версии 2 записаны победитель и одно событие назначения.',
  'Check an urgent ticket at the exact 15-minute first reply deadline.':'Проверьте ответ на срочную заявку ровно через 15 минут.',
  'A first reply at or before the deadline is on time (met). Later replies are late.':'Если первый ответ пришёл до срока или точно в срок, SLA выполнен (met). Более поздний ответ просрочен (late).',
  'Try to resolve an assigned ticket before sending a reply.':'Попробуйте предложить решение до первого ответа.',
  'HTTP 409 (answer). The ticket stays in progress (working) at version 2.':'HTTP 409 (answer). Заявка остаётся в работе (working), версия 2.',
  'Compare the first reply time before and after a second reply.':'Сравните время первого ответа до и после повторного сообщения.',
  'The second reply must preserve the original first response time and SLA.':'Второй ответ не меняет время первого ответа и результат SLA.',
  'Inspect ownership after the customer reopens a resolved ticket.':'Проверьте исполнителя после возврата заявки в работу.',
  'The ticket returns to working. Mark remains assigned and earlier events stay in the history.':'Заявка снова в работе. Марк остаётся исполнителем, история сохраняется.',
  new:'Новая', working:'В работе', resolved:'Решена', closed:'Закрыта', urgent:'Срочный',normal:'Обычный',low:'Низкий',
  pending:'Ожидается',met:'Вовремя',late:'С опозданием',overdue:'Просрочен',
  create:'Создание',claim:'Назначение',reply:'Ответ',resolve:'Решение',reopen:'Возврат в работу'
};
