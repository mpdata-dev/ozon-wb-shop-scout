<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/cover-phone-dark-still.svg">
    <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="assets/cover-phone-light-still.svg">
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="assets/cover-dark-still.svg">
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/cover-light-still.svg">
    <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/cover-phone-dark.svg">
    <source media="(max-width: 600px)" srcset="assets/cover-phone-light.svg">
    <source media="(prefers-color-scheme: dark)" srcset="assets/cover-dark.svg">
    <img src="assets/cover-light.svg" width="100%" alt="Конкурент снизил цену. Вы это увидите. Бинокль ведёт вдоль полок магазина и останавливается на домике для кошки: 1 990 рублей вместо 2 290. Магазины и цены выдуманы.">
  </picture>
</p>

<p align="center"><a href="#demo"><img src="assets/button-demo.svg" height="44" alt="Посмотреть пример"></a>&nbsp; <a href="#start"><img src="assets/button-start.svg" height="44" alt="Следить за магазином"></a></p>

<h1 align="center">Что изменилось у конкурентов на Ozon и Wildberries, на одной странице</h1>

**Разведчик магазинов** следит за ценами и товарами конкурентов. Работает на вашем компьютере, код открыт. В ваш кабинет не заходит и доступа не просит. <a id="demo"></a>Вот готовый пример с тремя выдуманными зоомагазинами, ключ для него не нужен:

```bash
npx ozon-wb-shop-scout demo
```

<details>
<summary>Куда вставить эту строку</summary>

1. Установите [Node.js](https://nodejs.org) 18 или новее, если его ещё нет.
2. На Mac нажмите ⌘ + пробел и наберите «Терминал». На Windows откройте «Пуск» и наберите PowerShell.
3. Вставьте строку и нажмите Enter. Если программа спросит `Ok to proceed?`, нажмите Enter ещё раз.

</details>

<p>
<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/tour-still-phone-dark.webp">
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="assets/tour-still-phone-light.webp">
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="assets/tour-still-dark.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/tour-still-light.webp">
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/tour-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="assets/tour-phone-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="assets/tour-dark.webp">
  <img src="assets/tour-light.webp" width="100%" alt="Панель в движении. Гавлинк снизил цену на плед: 670 рублей вместо 790. Ниже снижения, которые ждут решения. Открывается домик для кошки с графиком цены, затем товары магазина Хвостолап и три идеи.">
</picture>
</p>

## <img src="assets/icon-why.svg" width="30" height="30" align="top" alt=""> Что вы увидите утром

Обходить чужие магазины самому больше не нужно. Вот что Разведчик замечает:

<p>
<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/notices-phone-dark-still.svg">
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="assets/notices-phone-light-still.svg">
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="assets/notices-dark-still.svg">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/notices-light-still.svg">
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/notices-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="assets/notices-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/notices-dark.svg">
  <img src="assets/notices-light.svg" width="100%" alt="Четыре находки. Цена ниже: плед за 670 рублей вместо 790. Скидка на бумаге: зачёркнутую цену подняли, а дешевле не стало. Закончился: комплекса для кошек больше нет в продаже. Новинка: домик для кошки появился у третьего магазина.">
</picture>
</p>

- **Сначала главное.** Наверху свежая новость, под ней снижения цен, которые вы ещё не разобрали. Настраивать отчёты не нужно.
- **Короткая сводка.** Сначала снижения цен, в конце одно действие на сегодня.
- **Цены для Москвы.** На Ozon по карте Ozon Банка или банка-партнёра, на Wildberries для всех, без WB Кошелька. У товара с размерами это цена самого дешёвого. В новости попадают изменения от 3%.
- **Данные остаются у вас.** Магазины, цены и история лежат в папке на вашем компьютере.

## <a id="start"></a><img src="assets/icon-start.svg" width="30" height="30" align="top" alt=""> Начните с одного магазина

Вставьте ссылку, и Разведчик запомнит товары и цены этого магазина.

```bash
npx ozon-wb-shop-scout run
```

<p>
<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/steps-phone-dark-still.svg">
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="assets/steps-phone-light-still.svg">
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="assets/steps-dark-still.svg">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/steps-light-still.svg">
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/steps-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="assets/steps-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/steps-dark.svg">
  <img src="assets/steps-light.svg" width="100%" alt="Три шага. Вставьте ссылку на магазин. Скажите «да»: сначала программа назовёт расход и подождёт. Смотрите новости: их покажет следующая проверка.">
</picture>
</p>

Настройка откроется в браузере и попросит ключ. Данные даёт наш сервис mpdata. Бесплатно 1 000 кредитов в месяц, карта не нужна: этого хватит, чтобы каждый день проверять два магазина на Ozon, на 40 и 100 товаров, и один на Wildberries, на 500. Расход программа назовёт до первой проверки. Если нужно больше, есть [тарифы](https://mpdata.dev/pricing?utm_source=github&utm_medium=readme&utm_content=ozon-wb-shop-scout). [Взять ключ](https://app.mpdata.dev/keys?new=1&utm_source=github&utm_medium=readme&utm_content=ozon-wb-shop-scout).

Магазины он проверяет раз в день, пока открыто окно терминала, а новости ждут вас в панели. На Ozon смотрит первые 100 товаров магазина, на Wildberries первые 500, число можно поменять.

## <img src="assets/icon-ideas.svg" width="30" height="30" align="top" alt=""> Что продавать, если вы только начинаете

Добавьте два-три магазина из своей ниши. Разведчик покажет, какие товары есть сразу у нескольких, что у них кончается и что дорожает.

<p>
<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/ideas-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="assets/ideas-phone-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="assets/ideas-dark.webp">
  <img src="assets/ideas-light.webp" width="100%" alt="Раздел «Идеи». Домик для кошки есть у трёх магазинов: 1 990, 2 790 и 2 790 рублей по карте. Комплекс для кошек есть у двух, купить можно у одного. Магазины и цены выдуманы.">
</picture>
</p>

## <img src="assets/icon-data.svg" width="30" height="30" align="top" alt=""> Кто видит ваши данные

Панель открывается только на вашем компьютере, другим её не видно.

| Где | Какие данные |
|---|---|
| **Папка `~/.shop-scout`** | Всё: магазины, цены, история, настройки и отдельным файлом ключ |
| **mpdata** | Номера магазинов и товаров, ключ |
| **Claude, если он подключён** | Ниша, названия магазинов и товаров, в том числе ваших, если вы добавили свой магазин, цены и изменения |

<details>
<summary>Кто пишет сводку</summary>

| Режим | Когда включается | Цена |
|---|---|---|
| **Claude Code** | `claude` установлен, и вы в него вошли | входит в вашу подписку |
| **Anthropic API** | задан `ANTHROPIC_API_KEY`, а Claude Code нет | по тарифу Anthropic |
| **Без Claude** | нет ни того ни другого или вы выбрали `config brain=off` | бесплатно, по простым правилам |

</details>

<details>
<summary>Все команды</summary>

Каждая начинается с `npx ozon-wb-shop-scout`:

```text
demo                                 Пример без ключа
run                                  Панель и проверки по расписанию, http://localhost:5555
setup                                Настройка в терминале
add-store <ссылка> [--limit 100]     Следить за магазином, сначала покажет расход
stores | remove-store <номер>        Список магазинов | больше не следить
check | scout | brief                Проверить сейчас | найти идеи | написать сводку
config niche="товары для кошек" storeCheckEvery=2880
                                     Настройки: ниша, проверка раз в 2880 минут, то есть в два дня
doctor                               Всё ли готово к работе
```

Для терминала ключ можно задать переменной `MPDATA_API_KEY`.

</details>

## <img src="assets/icon-help.svg" width="30" height="30" align="top" alt=""> Помочь проекту

Нашли ошибку или остались вопросы? [Напишите](https://github.com/mpdata-dev/ozon-wb-shop-scout/issues), ответим. Если хотите поправить код, начните с [CONTRIBUTING.md](CONTRIBUTING.md).

<p>
<a href="https://github.com/mpdata-dev/ozon-prices-mcp">
  <picture>
    <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/next-phone-dark.svg">
    <source media="(max-width: 600px)" srcset="assets/next-phone-light.svg">
    <source media="(prefers-color-scheme: dark)" srcset="assets/next-dark.svg">
    <img src="assets/next-light.svg" width="100%" alt="Нужна одна цена прямо сейчас? Спросите Claude: ozon-prices-mcp найдёт её на Ozon">
  </picture>
</a>
</p>

Код открыт по лицензии MIT, её текст [лежит здесь](LICENSE). Чужой код и шрифты внутри, вместе с их лицензиями, перечислены в [THIRD_PARTY.md](THIRD_PARTY.md).

*Competitor price and stock monitoring for Ozon and Wildberries: a local dashboard, open source.*
