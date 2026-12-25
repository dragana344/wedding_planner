# Production setup — checklist

Сè што треба да се направи **надвор од кодот** за апликацијата да оди во production.
Редоследот е важен: секој чекор зависи од претходните.

Легенда:
- 🧑 = ти го правиш (dashboard / плаќање / DNS)
- 🔌 = поврзување за Claude (CLI login или MCP connector)
- 📤 = ми праќаш во чат (само **не-тајни** вредности)
- 🔒 = тајна: **никогаш во чат, никогаш во git.** Само во Vercel env или во локален `.env.production.local`

---

## 0. Поврзи ме со алатките (🔌)

Без ова можам само да пишувам код. Со ова можам сам да пуштам миграции, да поставам env vars, да проверам deploy и логови.

### 0.1 CLI логини (во терминал, еднаш)

- [ ] **Supabase CLI**: `npx supabase login`. Отвора browser; ако не отвори, копирај го access token-от од https://supabase.com/dashboard/account/tokens
- [ ] **Vercel CLI**: `npm i -g vercel@latest`, потоа `vercel login` (сега е 59.5.0 и тековниот token не важи)
- [ ] **Cloudflare (R2)**: `npm i -g wrangler`, потоа `wrangler login`
- [ ] **GitHub**: `gh auth status`. Сега си логиран како `godevlabproduction`, а repo-то е `dragana344/wedding_planner`. Или додај го `godevlabproduction` како collaborator (Admin, за branch protection и secrets), или префрли го repo-то во org на GoDevLab.

### 0.2 MCP connectors во Claude Code

Во интерактивна Claude Code сесија напиши `/mcp` и авторизирај ги:

- [ ] `plugin:supabase:supabase`: SQL, миграции, advisors, логови на прод проектот
- [ ] `plugin:vercel:vercel`: deployments, env, логови
- [ ] `plugin:cloudflare:cloudflare-bindings`: R2 bucket-и
- [ ] `plugin:cloudflare:cloudflare-api`: по желба, за DNS ако доменот е на Cloudflare
- [ ] `plugin:cloudflare:cloudflare-observability`: по желба

> При авторизација на Supabase MCP избери **само прод организацијата/проектот**. Ако сакаш да бидеш посигурен, дај ми read-only пристап. Тогаш миграции пуштаме преку CLI или CI, кога ти ќе потврдиш.

---

## 1. Supabase — прод проект

### 1.1 Проектот (веќе постои)

Прод проектот е веќе креиран: **`kade-sum`**, ref `vltzigldrqcvkxwylzbx`, регион **`eu-west-1` (Ireland)** — ист регион како Vercel функциите (`dub1`, Dublin). Нов проект не треба (`HOSTING.md`, `ENVIRONMENTS.md`).

- [ ] 🧑 Организацијата *Wedding Planner* на план **Pro** (daily backups, поголеми лимити, leaked password protection) — одлука ⚑ (DECISIONS.md, Open 1). На 25.12.2026 е на **Free**
- [ ] 🔒 **Database password**: во password manager. Ќе треба за `supabase link` и `db push`
- [x] Посебен staging проект `wedding-planner-staging`, исто `eu-west-1`, во своја бесплатна организација: 23.12.2026 (ENVIRONMENTS.md)

### 1.2 API клучеви — кои да ги земеш

Settings → **API Keys**. Supabase сега има два сета:

| Нов (препорачано) | Legacy (JWT) | Каде оди кај нас | Тајна? |
|---|---|---|---|
| **Publishable key** `sb_publishable_...` | `anon` key `eyJ...` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Не, оди во browser |
| **Secret key** `sb_secret_...` | `service_role` key `eyJ...` | `SUPABASE_SERVICE_ROLE_KEY` | 🔒 **ДА**, заобиколува RLS |
| — | — | `NEXT_PUBLIC_SUPABASE_URL` = `https://<ref>.supabase.co` | Не |

- [ ] 🧑 Земи ги **новите** клучеви (publishable + secret). `@supabase/supabase-js` 2.112 и `@supabase/ssr` 0.12 ги поддржуваат без промена во кодот. Имињата на env променливите остануваат исти.
- [ ] 🧑 Кога прод ќе работи на новите клучеви: Settings → API Keys → **Disable legacy API keys**. Така стариот `service_role` JWT никогаш не може да протече.
- [ ] 🔒 Secret key-от **не го праќај во чат**. Го внесуваш директно во Vercel (чекор 3.3).
- [ ] 📤 Publishable key-от и URL-то смееш да ми ги пратиш, јавни се.

> Зошто новите: secret key-от може да се ротира без да се сменат сите JWT-а и Supabase го одбива ако дојде од browser. Legacy `service_role` е JWT што важи до 2030+ и не може да се поништи без да се ротира JWT secret-от на целиот проект.

### 1.3 Миграции

Во repo-то има **68 миграции**, `0001`–`0084` со празнини по опсези на сесиите: `0001`–`0053` (0047–0053 = admin и пакети), `0060`–`0062` (гости), `0070`–`0077` (распоред), `0080`–`0081` (албум), `0083`–`0084` (follow-ups). Сите се применуваат од нула по редослед на број.

Важно: сесиите работеа паралелно, па 0047–0053 се **пониски** од 0060–0077, а се споени подоцна. Ако на прод веќе е применета некоја повисока миграција (пр. 0060+) а пониска (пр. 0047) не е, обичниот `supabase db push` одбива. Затоа прво провери што има на прод:

- [ ] 🔌 `npx supabase link --project-ref vltzigldrqcvkxwylzbx` (бара DB password; внеси ја ти во терминалот)
- [ ] 🔌 `npx supabase migration list --linked`: колоната *Remote* покажува што е применето. Не претпоставувај — провери (може да е до 0030 или до 0046)
- [ ] 🔌 `npx supabase db push --linked --dry-run --include-all`: листа на тоа што ќе се пушти
- [ ] 🔌 `npx supabase db push --linked --include-all`: `--include-all` е потребно само ако на прод веќе постои миграција со повисок број од некоја што недостасува; инаку е безопасно. После првиот push, `deploy.yml` (без `--include-all`) работи нормално, бидејќи новите миграции се секогаш со повисок број
- [ ] Провери: `npx supabase migration list --linked` — секоја Local има и Remote, до `0084`; `npx supabase db diff --linked --schema public` не печати ништо
- [ ] Storage ги има bucket-ите (ги креираат миграциите): `menu-item-photos`, `event-showcase-photos`, `invitation-photos` (јавни), `event-media`, `event-media-uploads` (приватни, албумот на гостите)
- [ ] Dashboard → **Advisors** (Security + Performance): прати ми листа ако има предупредувања

Чекорите со команди: `docs/production/LAUNCH.md` §2.

### 1.4 Auth поставки (Authentication → URL Configuration)

Треба прво доменот (чекор 2). Дотогаш користи Vercel URL-то.

- [ ] **Site URL**: `https://<tvojdomen>`. Важно: reset мејлот слета на root-от, а `RecoveryRedirect` пренасочува на `/reset-password`
- [ ] **Redirect URLs**:
  - `https://<tvojdomen>/**`
  - `https://<tvojdomen>/reset-password`
  - `https://*-<vercel-team>.vercel.app/**` (preview deployments)
  - `https://admin.<tvojdomen>/**` и `https://admin.<tvojdomen>/reset-password` (админ поддомен, чекор 3.2.1 — `docs/production/ADMIN.md`)
- [ ] **Email → Confirm email**: одлука ⚑ (SEC-012). Локално е исклучено. Препорака за прод: **вклучено**, за да не се регистрира сала со туѓ мејл
- [ ] **Allow new users to sign up: Off** (задолжително). Јавната регистрација е затворена, локалите ги отвора тимот (админ панел → Локали → Нов локал, ADMIN.md)
- [ ] **Minimum password length**: 10+; **Leaked password protection**: ON (само на Pro)
- [ ] **Rate limits**: провери ги default вредностите за sign-up, reset и OTP

### 1.5 Backups

- [ ] 🧑 Database → Backups: daily backups се вклучени на Pro. **PITR** (+$) по желба
- [ ] Storage фајловите **не** се во овие backup-и, затоа постои чекор 5 (R2)

---

## 2. Домен

- [ ] 🧑 Купи домен (пр. `.mk` преку MARnet регистрар, или `.com`)
- [ ] 🧑 Одлучи каде е DNS-от. Препорака: **Cloudflare DNS** (бесплатно, и R2 и Turnstile се веќе таму)
- [ ] 📤 Прати ми: доменот и дали е `www.` или без (канонски host)

---

## 3. Vercel

### 3.1 Проект

- [ ] 🧑 План **Pro** најдоцна пред првиот вистински локал: Hobby не дозволува комерцијална употреба. Засега Hobby (DECISIONS.md, 22.12.2026)
- [ ] 🔌 `vercel link` во root на repo-то, или Import од GitHub во dashboard
- [ ] 🧑 Settings → Git: Production branch = `main`
- [ ] 🧑 Settings → Functions → **Region: `dub1` (Dublin)**, до Supabase (`eu-west-1`)
- [ ] 🧑 Settings → General → Node.js version: **22.x**

### 3.2 Домен

- [ ] 🧑 Settings → Domains → додај `<tvojdomen>` и `www.<tvojdomen>`; redirect кон доменот без `www` прави апликацијата
- [ ] 🧑 Внеси ги DNS записите што ги дава Vercel (A / CNAME). TLS е автоматски
- [ ] Врати се на чекор 1.4 и стави го вистинскиот Site URL

### 3.2.1 Админ поддомен (`admin.<tvojdomen>`)

Админ панелот (`app/admin/**`) не е посебен Vercel проект — истата апликација, рутирана по host (`proxy.ts`). Само уште еден домен на истиот проект:

- [ ] 🧑 Settings → Domains → додај `admin.<tvojdomen>` (истиот проект; **не** ново `vercel link`)
- [ ] 🧑 Внеси го DNS записот што го дава Vercel за `admin` (обично `CNAME admin → cname.vercel-dns.com`) — доменот и `www` од 3.2 не го покриваат ова поддоменско име автоматски
- [ ] Врати се на чекор 1.4 и додади `https://admin.<tvojdomen>/**` во Redirect URLs (потребно за линкот за нова лозинка на админ сметките)
- [ ] ✅ Тест: `https://admin.<tvojdomen>/login` враќа login екран (не 404); `https://<tvojdomen>/admin` враќа 404 (главниот домен никогаш не го служи админ панелот)
- [ ] Прво создај го првиот админ: `node --env-file=<prod env> scripts/make-admin.mjs <твојот мејл>` (детали во `docs/production/ADMIN.md`)

### 3.3 Environment variables

Settings → Environment Variables. **Production** и **Preview** се посебни. Целосниот опис и ротација: `docs/production/SECRETS.md`. Env промените важат дури по нов deploy.

| Име | Production | Preview | Sensitive | Задолжително? |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://vltzigldrqcvkxwylzbx.supabase.co` | staging URL* | не | **да** (build паѓа без него) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | прод publishable | staging publishable* | не | **да** |
| `SUPABASE_SERVICE_ROLE_KEY` | прод secret | staging secret* | ✅ | **да** |
| `NEXT_PUBLIC_SITE_URL` | `https://<tvojdomen>` (канонски, без `/` на крај) | — | не | да за прод: линкови во мејлови, QR кодови, reset линкови |
| `CRON_SECRET` | случајни 32+ знаци (`openssl rand -hex 32`) | — | ✅ | **да**: без него cron рутите одбиваат (3.4) |
| `RESEND_API_KEY` | Resend `app` клуч (чекор 4) | — | ✅ | за мејлови (покани, потсетници, контакт, известувања); без него не се праќа ништо |
| `EMAIL_FROM` | `КАДЕ СУМ? <no-reply@mail.<tvojdomen>>` | — | не | со `RESEND_API_KEY` |
| `CONTACT_NOTIFY_EMAIL` | тимски inbox за контакт формата | — | не | препорачано |
| `SUPPORT_EMAIL` | адреса на страницата „Поддршка“ (инаку `CONTACT_NOTIFY_EMAIL`) и на почетната страница (инаку `support@kadesi.mk`) | — | не | по желба |
| `CONTACT_PHONE` | телефон за копчињата Viber, WhatsApp и „Јави се“ на почетната страница, на пр. `070 123 456`; без него копчињата не се прикажуваат | — | не | препорачано |
| `SECURITY_CONTACT_EMAIL` | за `/.well-known/security.txt` (инаку адресата за поддршка од правните страни) | — | не | по желба |
| `MEDIA_RETENTION_ENABLED` | **не го сетирај** додека не одобриш (RETENTION.md); потоа `true` | — | не | не — исклучено = албумите не се бришат |
| `R2_MEDIA_ENDPOINT`, `R2_MEDIA_BUCKET` | адресата на R2 и `kade-si-media` (SECRETS.md) | — | **не** (build-от ги чита) | за албумот на гостите; без нив новите датотеки одат во Supabase |
| `R2_MEDIA_ACCESS_KEY_ID`, `R2_MEDIA_SECRET_ACCESS_KEY` | token само за таа кофа | — | ✅ | со нив |
| `NEXT_PUBLIC_SENTRY_DSN` | DSN (чекор 6) | — | **не** (build-от го чита) | да (празно = Sentry исклучен) |
| `SENTRY_ORG`, `SENTRY_PROJECT` | `kadesi-bq`, `kade-si` | — | **не** | со Sentry |
| `SENTRY_AUTH_TOKEN` | org token (чекор 6) | — | **не**, иако е таен: build-от на GitHub не може да прочита Sensitive | со Sentry (читлив stack trace) |
| `IP_PSEUDONYM_SECRET` | случајни 32+ бајти | посебна вредност | ✅ | препорачано (инаку се користи service key-от) |
| `MAINTENANCE_MODE` | **не** (само за време на одржување: `1`) | — | не | не |
| `MAINTENANCE_BYPASS_TOKEN` | случаен токен | — | ✅ | сетирај го однапред, за да можеш да влезеш за време на одржување |

`VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA` ги поставува Vercel, а `RELEASE_SHA` го поставува `deploy.yml`. **Не** го поставувај стариот `MEDIA_RETENTION_DAYS` (не се чита повеќе; ако постои, избриши го).

\* **Preview никогаш не смее да покажува кон прод базата** (DATA-010). Staging проектот постои, но за Preview сè уште нема внесени вредности: што треба прво да се среди е во `ENVIRONMENTS.md`.

- [ ] 🧑 Внеси ги сите за Production; тајните означи ги како **Sensitive**
- [ ] 🧑 Staging Supabase проект + Preview env vars (или preview исклучен)
- [ ] 🔌 Кога ќе завршиш, кажи ми и ќе проверам со `vercel env ls` дека се сите тука (вредностите не ги гледам)

### 3.4 Cron jobs (`vercel.json`)

Се креираат автоматски при production deploy. На Hobby една задача смее да оди најмногу еднаш дневно (почеста го запира deploy-от) и тргнува во која било минута од закажаниот час, затоа потсетниците се 14 дневни задачи на иста рута. На Pro доволна е една, `7 * * * *` (тогаш се менува и тестот `tests/security/cron-reminders.test.ts`). Vercel ги повикува со `Authorization: Bearer $CRON_SECRET`, затоа `CRON_SECRET` мора да е поставен.

| Рута | Распоред (UTC) | Што прави |
|---|---|---|
| `/api/cron/storage-cleanup` | `23 3 * * *` (еднаш дневно, 03:23 UTC; Vercel Hobby дозволува само дневни cron-ови) | ги брише фајловите од cleanup queue, непотврдените upload-и постари од 24 h, и (само со `MEDIA_RETENTION_ENABLED=true`) албумите по истекот на пакетот, со известување 5 дена пред |
| `/api/cron/reminders` | `7 7 * * *` до `7 20 * * *`, по една за секој час (од 8 до 21 часот во Скопје во зима, од 9 до 22 во лето). Преку ден потсетникот заминува најдоцна околу два часа по избраниот час; избран ноќен час заминува со првото утринско праќање. | ги праќа потсетниците до гостите (default 15 дена пред, 10:00 Скопје); само ако Resend е конфигуриран и пакетот има `reminders`. Истата рута ги праќа и бројките за салата што парот не ги пратил |
| `/api/cron/retention` | `41 2 * * *` (еднаш дневно, 02:41 UTC) | ги брише податоците со истечен рок и локалите со закажано бришење, ги затвора поминатите настани (RETENTION.md) |

- [ ] 🧑 По првиот production deploy: Settings → **Cron Jobs** ги покажува сите 16; „Run“ на по една од секоја рута → Logs без 401

Во базата (pg_cron, од миграциите) работат и: `purge-expired-couple-sessions` (дневно) и чистење на `rate_limits`.

## 4. Email — Resend

- [ ] 🧑 Сметка на https://resend.com
- [ ] 🧑 Domains → Add → **поддомен** `mail.<tvojdomen>` (така главниот домен не губи репутација)
- [ ] 🧑 Внеси ги DNS записите што ги дава Resend: **SPF** (TXT), **DKIM** (TXT/CNAME), **MX** за bounce; чекај статус *Verified*
- [ ] 🧑 Додај **DMARC** на главниот домен: TXT `_dmarc.<tvojdomen>` = `v=DMARC1; p=none; rua=mailto:dmarc@<tvojdomen>`. По 2–4 недели смени на `p=quarantine`
- [ ] 🧑 API Keys → нов клуч, **Sending access**, само за тој домен
- [ ] 🧑 Supabase → Authentication → **SMTP Settings** → Enable custom SMTP:
  - Host `smtp.resend.com`, Port `465`, User `resend`, Password = 🔒 Resend API key
  - Sender: `no-reply@mail.<tvojdomen>`, име на продуктот
- [ ] 🧑 Supabase → Auth → Rate Limits → *emails per hour*: подигни (пр. 100)
- [ ] ✅ Тест: „Заборавена лозинка“ на `/login` → мејлот стига → линкот носи на `/reset-password` → новата лозинка работи
- [ ] 📤 Кажи ми: на која адреса да стигнуваат пораките од контакт формата (OBS-005)

Подоцна (INFRA-008): email templates на македонски во Supabase → Auth → Email Templates. Јас ќе ги напишам текстовите.

---

## 5. Cloudflare R2 — off-site backup

Албумите на гостите се во посебна кофа `kade-si-media` (види SECRETS.md, `R2_MEDIA_*`). Овој чекор е само за backup (DATA-001).

- [ ] 🧑 Cloudflare → R2 → Enable (бара картичка; 10 GB бесплатно)
- [ ] 🧑 Create bucket `kade-si-backups` (копии) и `kade-si-media` (албуми на гостите), локација **EU**, **без** public access
- [ ] 🧑 Bucket → Settings → **Object lifecycle**: бриши објекти постари од 35 дена
- [ ] 🧑 R2 → Manage API Tokens → Create: **Object Read & Write**, **само за овој bucket**
- [ ] 🔒 Ќе добиеш `Access Key ID`, `Secret Access Key` и endpoint `https://<account_id>.eu.r2.cloudflarestorage.com` (со `.eu`, бидејќи bucket-от е во EU). Тие одат во **GitHub Actions secrets** (чекор 7), не во Vercel
- [ ] 📤 Прати ми: account ID и името на bucket-от (не се тајни)

---

## 6. Sentry — error tracking

- [x] Организација KadeSi (`kadesi-bq`), регион на податоци **EU** (`de.sentry.io`), проект **`kade-si`** (Next.js). Направено на 22.12.2026; три пробни грешки стигнаа без лични податоци
- [ ] 🧑 Alerts: правилото за мејл при важна грешка е вклучено само по себе. Провери дали мејлот за пробните грешки стигнал кај сметката во Sentry
- [x] Settings на проектот → Security & Privacy → Advanced Data Scrubbing: две правила, `[Remove] [Anything] from [$user.geo.city]` и `[Remove] [Anything] from [$user.geo.subdivision]`. Без нив Sentry го чува и градот на посетителот, а политиката за приватност вели само земјата. Внесени на 24.12.2026 и проверени со грешка од живиот сајт
- [x] 🧑 Settings на организацијата → Legal & Compliance: прифати го договорот за обработка на податоци (Data Processing Addendum). Условите на Sentry не дозволуваат лични податоци без него. Прифатен на 22.12.2026; кога ќе се запише фирмата, таму оди нејзиниот назив
- [x] 🧑 Settings → Developer Settings → Organization Tokens → нов token. Се гледа само еднаш. Направено на 22.12.2026
- [x] 🔒 Vercel → Environment Variables, само **Production** и **без** Sensitive (Vercel го вика и Secret): `NEXT_PUBLIC_SENTRY_DSN` (Sentry → проектот → Settings → Client Keys), `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`. Внесени на 22.12.2026, се потврдуваат со проверката по deploy
- [x] ✅ По deploy: пробна грешка од живиот сајт стигнува со читлив stack trace и со commit-от како release. Проверено на 24.12.2026

---

## 7. GitHub — CI и secrets

- [ ] 🧑 Пристап до repo-то (види 0.1)
- [ ] 🧑 Settings → Secrets and variables → Actions → додај:

| Secret | Од каде | За што |
|---|---|---|
| `SUPABASE_ACCESS_TOKEN` 🔒 | supabase.com/dashboard/account/tokens | миграции од CI |
| `SUPABASE_DB_PASSWORD` 🔒 | чекор 1.1 | `db push` / `pg_dump` |
| `SUPABASE_PROJECT_REF` | чекор 1.1 | |
| `R2_ACCESS_KEY_ID` 🔒 | чекор 5 | backup |
| `R2_SECRET_ACCESS_KEY` 🔒 | чекор 5 | backup |
| `R2_ENDPOINT` | чекор 5 | backup |
| `R2_BUCKET` | чекор 5 | backup |

- [ ] 🧑 Settings → Environments → `production` со **Required reviewer** (ти). Така миграциите на прод чекаат твое одобрување
- [ ] Branch protection на `main`: ќе ја поставам јас (CICD-006) кога CI ќе постои

---

## 8. Rate limiting

Не треба ништо: лимитите се чуваат во Postgres (миграција 0037), без Upstash.

---

## 9. Monitoring

- [ ] 🧑 Sentry (еден монитор е во бесплатниот план), UptimeRobot или Better Stack: монитор на `https://<tvojdomen>/api/health` (endpoint-от го правам јас, REL-001), интервал 5 мин
- [ ] 📤 Кажи ми: **кој прима аларми** (мејл/телефон)

---

## 10. Правни документи

- [ ] Privacy policy + Terms, МК и EN (COMP-001). Нацртот го пишувам јас, а ти ги потврдуваш податоците за фирмата:
  - 📤 Правно име на фирмата, адреса, ЕМБС, контакт мејл за приватност
- [ ] DPA договор со салите (COMP-005)
- [ ] Препорака: еднократен преглед од вистински правник, бидејќи чуваме податоци за гости

---

## 11. Отворени одлуки (одговори ми)

- [ ] Vercel Pro и Supabase Pro: кога? (засега Hobby и Free, DECISIONS.md, Open 1)
- [ ] Email confirmation при регистрација на сала: да/не?
- [ ] Колку долго се чуваат податоците за гостите по свадбата?
- [ ] При бришење на сметка на сала, дали нешто останува (анонимизирани финансии)?
- [ ] Периодите за бришење на албумите (15/30/40/60 дена по пакет) и дали да се вклучи `MEDIA_RETENTION_ENABLED`

(Next.js 16, RSVP промена преку линк и одјава при нова лозинка се веќе решени — DECISIONS.md.)

---

## Резиме: што ми треба од тебе

**Поврзување** (🔌): `supabase login`, `vercel login`, `wrangler login`, GitHub пристап до repo-то, `/mcp` авторизација за Supabase, Vercel и Cloudflare.

**Вредности во чат** (📤, не се тајни):
- Supabase project ref + регион, publishable key
- Домен + канонски host
- R2 account ID + bucket име
- Sentry DSN, org и project slug
- Мејл за контакт форма и за аларми
- Податоци за фирмата за правните текстови
- Одговори на одлуките од чекор 11

**Никогаш во чат** (🔒, ги внесуваш ти директно во Vercel / GitHub / Supabase):
- Supabase secret key (или `service_role`), DB password, access token
- Resend API key
- R2 Access Key ID + Secret
- Sentry auth token
