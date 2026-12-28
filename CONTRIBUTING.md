# Как помочь проекту

## Запуск из исходников

```bash
git clone https://github.com/mpdata-dev/ozon-wb-shop-scout && cd ozon-wb-shop-scout
npm install
npm test          # проверки, без сети
npm run demo      # панель с примером на http://localhost:5555
npm run dev -- doctor
```

`npm run dev -- <команда>` запускает любую команду из исходников. Чтобы опыты не задели настоящие данные, задайте `SHOP_SCOUT_HOME=/tmp/scout`. Переменная `MPDATA_BASE_URL` направит запросы на другой сервер.

## Что где лежит

```
src/
  adapters/      Ozon и Wildberries: ссылки, какую цену сравнивать, сколько товаров в кредите
  agents/        spy (что изменилось), scout (идеи), brief (сводка), planner (расписание)
  http.ts        запросы к mpdata: ключ, повторы, понятные ошибки
  brain.ts       как программа спрашивает Claude (Claude Code, API или никак)
  db.ts          данные в одном файле JSON в ~/.shop-scout
  server.ts      сервер панели, только 127.0.0.1
  cli.ts         команды
dashboard/       index.html: вся панель, без сборки; photos: снимки для примера
tests/           vitest, вместо сети сохранённые ответы
```

## Перед pull request

- `npm test` и `npm run typecheck` проходят.
- К новой логике есть проверка, к новому полю ответа — пример в `tests/fixtures/`.
- Программа только советует и ничего не меняет в кабинете продавца.
