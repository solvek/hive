# Як розгорнути Вулик: крок за кроком

[In English](deploy.md)

Інструкція для власника. Займе 30–40 хвилин. Замість `<domain>` та інших позначок у кутових дужках підставляйте свої значення. Справжні значення ніколи не комітьте: репозиторій відкритий.

Кроки звірені з кодом на `main` і з джерелами бібліотек у `pnpm-lock.yaml` (наприклад, як `pg` читає `sslmode`) станом на 31.12.2026. Сторінки Vercel і Supabase з робочого середовища прочитати не вдалося, тож крок зі значком **†** не перевірено: кнопка може називатися інакше. На справжніх Vercel і Supabase Вулик ще ніхто не розгортав.

## 0. Перед початком
- [ ] Код є в `main`: застосунок і `.github/workflows/release.yml` для релізу за тегом (частина 6).
- [ ] На комп'ютері: Git, Node.js 22 або новіший, виконано `corepack enable` (для pnpm).
- [ ] Облікові записи: GitHub (власник `solvek/hive`), Supabase, Vercel і той Cloudflare, де лежить домен.

```sh
git clone https://github.com/solvek/hive.git
cd hive
pnpm install
cp .env.example .env      # цей файл не потрапляє в git, заповните його нижче
```

## 1. Supabase: база даних
1. Відкрийте https://supabase.com/dashboard/new (вхід через GitHub).
2. Заповніть:
   - **Project name**: `hive`.
   - **Database password**: згенеруйте й збережіть у менеджері паролів. Вдруге його не покажуть.
   - **Region**: Frankfurt (`eu-central-1`). Він має відповідати `regions` у `vercel.json` (`fra1`).
   - **Automatically expose new tables**: не позначайте.
   - Тариф: **Free** (не більше 2 активних безкоштовних проєктів на обліковий запис).
3. Створіть проєкт і дочекайтеся, поки він запуститься.
4. **Вимкніть Data API.** Вулик працює з PostgreSQL напряму, REST API від Supabase йому не потрібен. Відкрийте https://supabase.com/dashboard/project/_/integrations/data_api/overview (виберіть проєкт) і вимкніть **Enable Data API**.
5. **Скопіюйте два рядки підключення.** Натисніть **Connect** угорі сторінки проєкту.
   - **Transaction pooler** (порт 6543) → `DATABASE_URL`.
   - **Session pooler** (порт 5432) → `MIGRATIONS_DATABASE_URL`.
6. В обох замініть `[YOUR-DATABASE-PASSWORD]` на пароль. Символи `& # ? @ : /` і пробіл треба кодувати (`#` це `%23`). Пароль лише з літер і цифр позбавить цього клопоту.
7. Допишіть у кінець обох рядків: `?uselibpqcompat=true&sslmode=require`
   - З таким закінченням з'єднання шифрується, але сертифікат сервера не перевіряється. Зі звичайним `sslmode=require` драйвер Node перевіряє сертифікат, і з пулером Supabase це **†** зазвичай дає помилку `SELF_SIGNED_CERT_IN_CHAIN`. Без `sslmode` з'єднання не шифрується.

Забули пароль: **Connect → Reset database password**. Потім оновіть обидва рядки всюди.

## 2. Заповніть `.env`
Створіть два секрети:

```sh
openssl rand -base64 32   # BETTER_AUTH_SECRET
openssl rand -hex 32      # CRON_SECRET
```

| Назва | Значення |
| --- | --- |
| `DATABASE_URL` | рядок Transaction pooler із закінченням з пункту 1.7 |
| `MIGRATIONS_DATABASE_URL` | рядок Session pooler із тим самим закінченням |
| `APP_URL` | `https://<domain>`, без скісної риски в кінці |
| `BETTER_AUTH_SECRET` | перший секрет (не менше 32 символів) |
| `CRON_SECRET` | другий секрет (не менше 32 символів) |
| `ADMIN_EMAIL` | ваш e-mail, це логін суперадміна |

## 3. Створіть таблиці й суперадміна
У теці репозиторію:

```sh
pnpm exec tsx --env-file=.env scripts/migrate.ts
```
Має з'явитися `Applied: 0001_hive.sql, ...`. Повторний запуск відповість `No pending migrations.`

```sh
pnpm exec tsx --env-file=.env scripts/bootstrap.ts
```
Має з'явитися `Created <e-mail>. Password, shown only now: ...`. **Одразу збережіть пароль.** Повторний запуск відповість `An admin already exists.`

У Supabase в **Table Editor** тепер видно `projects`, `pages`, `user` та інші таблиці.

## 4. Vercel: сайт
1. Зареєструйтесь на https://vercel.com/signup через GitHub, тариф **Hobby** (безкоштовний, **лише для некомерційних проєктів**).
2. Створіть проєкт зі свого комп'ютера. **Не** імпортуйте репозиторій у вебінтерфейсі: релізи йдуть через GitHub (частина 6), тому підключати репозиторій не треба.

```sh
npm install --global vercel@69.12.0
vercel login
vercel link          # відповіді: set up, ваш обліковий запис, новий проєкт hive, тека ./
cat .vercel/project.json   # збережіть orgId і projectId для частини 6
```
3. Додайте змінні. Відкрийте https://vercel.com/dashboard → проєкт **hive** → **Environment Variables** у боковому меню. Для кожної введіть **Name** і **Value**, виберіть лише середовище **Production**, тип лишіть **Secret** **†**, натисніть **Save**.
   - `DATABASE_URL`
   - `APP_URL`
   - `BETTER_AUTH_SECRET`
   - `CRON_SECRET`

   `MIGRATIONS_DATABASE_URL` і `ADMIN_EMAIL` на Vercel не потрібні.
4. Змінене значення потрапляє на сайт лише з наступним деплоєм.
5. **Settings → Deployment Protection**: лишіть **Standard Protection** (основний домен тоді відкритий для всіх). Якщо відвідувачів просять увійти у Vercel, там вибрано **All Deployments**, змініть.

## 5. Домен
1. У проєкті Vercel: **Settings → Domains → Add Existing**, введіть `<domain>` (наприклад піддомен `hive.example.org`).
2. Vercel покаже, який запис створити. Для піддомену це **CNAME** зі значенням, унікальним для вашого проєкту.
3. Відкрийте https://dash.cloudflare.com, перемкніться на обліковий запис із доменом, виберіть домен, далі **DNS → Records → Add record**:

| Поле | Значення |
| --- | --- |
| Type | `CNAME` (для кореневого домену запис `A`, який покаже Vercel) |
| Name | частина піддомену, наприклад `hive` |
| Target | скопіюйте з Vercel |
| Proxy status | **DNS only** (сіра хмаринка) **†** |

4. Якщо Vercel покаже ще й запис **TXT** (домен уже є в іншому обліковому записі Vercel), додайте його там само: ім'я `_vercel`, значення з Vercel.
5. Поверніться у Vercel і дочекайтеся, поки домен позначиться як правильний. Сертифікат видається сам.

## 6. Реліз
У `vercel.json` автоматичний деплой гілки `main` вимкнений, бо агенти пушать прямо в `main`. Сайт змінюється лише тоді, коли ви пушите тег `v*`: `.github/workflows/release.yml` перевіряє код, застосовує міграції й деплоїть.

1. Створіть токен: https://vercel.com/account/tokens **†** → **Create**. Одразу скопіюйте.
2. Відкрийте https://github.com/solvek/hive/settings/secrets/actions **†** → **New repository secret**, чотири рази:

| Секрет | Значення |
| --- | --- |
| `VERCEL_TOKEN` | токен |
| `VERCEL_ORG_ID` | `orgId` з `.vercel/project.json` |
| `VERCEL_PROJECT_ID` | `projectId` з того самого файлу |
| `MIGRATIONS_DATABASE_URL` | рядок Session pooler із закінченням з пункту 1.7 |

3. Зробіть реліз:

```sh
git pull
git tag v0.1.0
git push origin v0.1.0
```
4. Стежте тут: https://github.com/solvek/hive/actions. Останній крок виведе адресу деплою. Наступні релізи: `v0.1.1`, `v0.2.0` тощо.


## 7. Перевірте, що все працює
- [ ] `https://<domain>` відкривається й веде на сторінку входу.
- [ ] Увійдіть з `ADMIN_EMAIL` і паролем із частини 3, потім змініть пароль.
- [ ] Додайте другого користувача: сайт покаже його пароль один раз.
- [ ] Адреса keepalive відмовляє стороннім і приймає секрет:

```sh
curl -i https://<domain>/api/cron/keepalive                                        # 401
curl -i -H "Authorization: Bearer <CRON_SECRET>" https://<domain>/api/cron/keepalive   # 200
```
- [ ] У проєкті Vercel в **Cron Jobs** (або **Schedules**) є одне щоденне завдання **†**. Воно не дає Supabase призупинити базу.
- [ ] Вхід не обривається за часом. Помилки дивіться в **Logs** проєкту (на Hobby зберігаються 1 годину).

## 8. Підключіть агента
- Claude у браузері чи застосунку: https://claude.ai/customize/connectors → додайте свій конектор з адресою `https://<domain>/mcp` **†**, увійдіть на своєму сайті й дозвольте доступ.
- Claude Code: `claude mcp add --transport http hive https://<domain>/mcp`, потім `/mcp` у сесії, щоб увійти.

## Зміни пізніше
| Що хочете | Що зробити |
| --- | --- |
| Щоб кожен пуш у `main` одразу йшов на сайт | вилучити `"git"` з `vercel.json`, підключити репозиторій у Vercel (**Settings → Git**), міграції запускати самому перед пушем |
| Інший регіон | змінити `regions` у `vercel.json` і створити проєкт Supabase у відповідному регіоні |
| Інший домен | додати його у Vercel, створити DNS-запис, змінити `APP_URL`, зробити реліз |
| Новий секрет чи пароль бази | змінити у Vercel (а `MIGRATIONS_DATABASE_URL` ще й у GitHub), зробити реліз |

## Якщо щось не так
| Ознака | Ймовірна причина |
| --- | --- |
| `SELF_SIGNED_CERT_IN_CHAIN` | бракує закінчення з пункту 1.7 |
| `password authentication failed` | неправильний пароль або символи в ньому не закодовані |
| `ENETUNREACH` або тайм-аут | вказано пряме підключення (IPv6), потрібен рядок пулера |
| Сайт працював, а тепер усі сторінки з помилкою | Supabase призупинив проєкт після тижня без активності: відкрийте його панель і відновіть |
| Вхід ходить по колу або `invalid origin` | `APP_URL` не збігається з адресою в браузері |
| Деплой падає на cron-виразі | на Hobby завдання можна запускати не частіше разу на день |

## Джерела
Перелік сторінок документації є в [англійській версії](deploy.md#sources).
