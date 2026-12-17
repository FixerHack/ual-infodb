// Бекенд сайту УАЛ Львів (Google Apps Script). Інструкція — у README.md поруч.
//
// Скрипт прив'язаний до таблиці «Бібліотека» і сам створює та веде ще дві таблиці:
//   Бібліотека (ця)        — Стан книжок, Журнал
//   УАЛ · Сайт             — Люди, Пристрої, Логи, Блокування, Запити доступу, Налаштування
//   УАЛ · F4               — Календар, Запити (з причинами, рішення) — лише для адміністрації
//   (розклад F4 для студентів — на сайті, сторінка f4-rozklad; публічної таблиці F4 більше немає)
//   Розклад дня бере зі «Стежини» (stezhyna.ual.ua) — див. розділ «Розклад зі «Стежини»» нижче.
// ID нових таблиць зберігаються у властивостях скрипта. Посилання на них — у журналі виконання setup().
//
// Як працює вхід:
//   • у кожної людини є постійне особисте посилання (…/vhid?k=КОД);
//   • відкрив його на пристрої — пристрій додається в «Пристрої» й отримує власний код сесії;
//   • пристроїв на людину не більше за ліміт (колонка «Ліміт пристроїв» або значення з «Налаштувань»);
//   • «Вийти» в «Пристроях» — відключає один пристрій; «Нове посилання» в «Людях» — перевипускає посилання.
// Ролі: Студент — усе; Ментор — усе, але входить лише за особистим посиланням; Адмін — усе + запис книжки на будь-кого.
// F4 у режимі тестування («Налаштування») — лише ментори й адміни.

const SHEET_LOG = "Журнал";
const SHEET_STATUS = "Стан книжок";
const SHEET_PEOPLE = "Люди";
const SHEET_OLD_STUDENTS = "Студенти";
const SHEET_ARCHIVE = "Студенти (архів)";
const SHEET_DEVICES = "Пристрої";
const SHEET_EVENTS = "Логи";
const SHEET_BLOCK = "Блокування";
const SHEET_LINKS = "Посилання";
const SHEET_ACCESS = "Запити доступу";
const SHEET_SETTINGS = "Налаштування";
const SHEET_F4 = "Запити";
const SHEET_F4_DAYS = "По днях";
const SHEET_F4_REASONS = "Причини";
const SHEET_F4_CAL = "Календар";
const SHEET_ONLINE = "Онлайн";
// Склад самоврядування — аркуші «Каденція I/II/III» (див. розділ «Склад самоврядування»)
const SHEET_BDAYS = "Дні народження";   // ПІБ · День · Місяць — сайт віддає лише тим, хто ввійшов
// Тех роботи: «Весь сайт» або окремі розділи (назви — як у меню сайту, assets/site.js → SECTIONS)
// (окремий аркуш «Тех роботи» був раніше — тепер це рядки «🛠 Тех роботи: …» в «Налаштуваннях»)
const SHEET_MAINT = "Тех роботи", MAINT_ALL = "Весь сайт", MAINT_PREFIX = "🛠 Тех роботи: ";
const MAINT_SECTIONS = [MAINT_ALL, "Головна", "Розклад", "F4", "Таймлайн", "Бібліотека", "Навчання", "«ГЕНОМ» Лідера", "Самоврядування", "Партнерства", "Учасники", "Дні народження"];
const BAN_WHAT = [MAINT_ALL].concat(MAINT_SECTIONS.filter((x) => x !== MAINT_ALL && x !== "Головна"));
const SHEET_NOTICES = "Повідомлення";
const NOTICE_HEADERS = ["ID", "Текст", "Кому", "Показувати з", "Показувати до", "Увімкнено", "Тип", "Прочитали", "Важливість"];
const N_ID = 1, N_TEXT = 2, N_TO = 3, N_FROM = 4, N_UNTIL = 5, N_ON = 6, N_KIND = 7, N_SEEN = 8, N_LEVEL = 9;
// Важливість — як виглядає: звичайна смужка / червона смужка / вікно посеред екрану
const L_INFO = "Звичайне", L_IMPORTANT = "Важливе", L_CRITICAL = "Критичне", N_LEVELS = [L_INFO, L_IMPORTANT, L_CRITICAL];
const noticeLevel_ = (t) => ({ [L_IMPORTANT]: "important", [L_CRITICAL]: "critical" })[String(t).trim()] || "info";
const N_ALL = "Усім", N_ONCE = "Одноразове", N_PINNED = "Закріплене";
// Кому: усім відвідувачам (і без входу) / лише учасникам академії (хто ввійшов) / конкретній людині.
// Старе «Усім» = учасникам академії.
const N_PUBLIC = "Усім (і гостям)", N_MEMBERS = "Учасникам академії";
const noticeGroup_ = (to) => (to === N_PUBLIC ? "public" : !to || to === N_MEMBERS || to === N_ALL ? "members" : "person");
const N_TYPES = [N_ONCE, N_PINNED];
// Одноразове — людина закрила «Зрозуміло» і більше не бачить; закріплене — закрити не можна, лише адмін вимикає.
// Старі назви типів («Звичайне», «Важливе», «Один раз», «Критичне») вважаємо одноразовими.
const noticeKind_ = (t) => (String(t).trim() === N_PINNED ? "pinned" : "once");
const ONLINE_HEADERS = ["Ім'я", "Зараз", "Сторінка", "Пристрій", "Сесія з", "Остання активність", "Сесія, хв", "Сьогодні, хв", "Вийшов"];
const O_NAME = 1, O_NOW = 2, O_PAGE = 3, O_DEV = 4, O_START = 5, O_LAST = 6, O_SESSION = 7, O_TODAY = 8, O_BYE = 9;
const ONLINE_GAP_MS = 5 * 60 * 1000;   // перерва довша за 5 хв — нова сесія
const ONLINE_STEP_MS = 150 * 1000;     // до «Сьогодні» за один пульс зараховуємо не більше 2,5 хв
const CAL_WEEKS_BACK = 0, CAL_WEEKS = 5; // поточний тиждень + 4 наступні (минулі не показуємо)
// Колонки «F4 → Запити»
const F4_HEADERS = ["ID", "Подано", "Студент", "Дата", "Причина", "Рішення", "Коментар", "Інших схвалених F4", "Звіт за день", "Звіт подано", "Бан 3 дні", "Підтвердження", "Звіт: дедлайн / бан"];
const F_ID = 1, F_AT = 2, F_NAME = 3, F_DATE = 4, F_REASON = 5, F_STATUS = 6, F_COMMENT = 7, F_COUNT = 8, F_REPORT = 9, F_REPORT_AT = 10, F_BAN = 11, F_PROOF = 12, F_STATE = 13;
// Підтвердження до звіту: фото / відео / файли — на Диск власника (папка «УАЛ · F4 підтвердження»)
const PROOF_MAX_BYTES = 10 * 1024 * 1024, PROOF_MAX_FILES = 5, PROOF_FOLDER = "УАЛ · F4 підтвердження";
const PROOF_KEEP_DAYS = 14, PROOF_GONE = "🗑 файли видалено автоматично (" + PROOF_KEEP_DAYS + " днів)";
const PROOF_MIME = /^(image|video|audio)\/|^application\/(pdf|msword|vnd\.openxmlformats|vnd\.ms-|vnd\.oasis)|^text\/plain$/;
// Бан F4: 3 відхилені заявки, подані за один день — 3 дні без права подавати
const F4_BAN_AFTER = 3, F4_BAN_DAYS = 3, SHEET_F4_BANS = "Бани F4";
// Між двома F4 однієї людини — щонайменше F4_GAP_DAYS днів: F4 у вівторок → наступний не раніше середи через тиждень.
// Рахуються дозволені й ті, що на розгляді (відхилені й скасовані місце звільняють).
const F4_GAP_DAYS = 7, SET_F4_GAP = "F4: мінімум днів між F4";
const f4Gap_ = () => { const v = settings_()[SET_F4_GAP]; return v === "" || v == null || isNaN(Number(v)) ? F4_GAP_DAYS : Math.max(0, Math.floor(Number(v))); };
// Немає звіту за дозволений F4 (вікно — до 23:59 наступного дня) → F4 закрито на місяць від дати того F4.
// Діє для F4 з цієї дати; ментор знімає бан галочкою «Зняти бан» у «Бани F4» (у звіт допишеться «пробачено»).
const F4_REPORT_BAN_FROM = "2026-12-15", F4_REPORT_FORGIVEN = "— звіту немає, бан знято ментором";
const F4_OTHER = "Інше";
// «Заборонені дні» (приватна таблиця F4): важливі події, на які F4 брати не можна. Студенти бачать дати й причину.
const SHEET_F4_CLOSED = "Заборонені дні";
// Початковий список причин (далі його веде адміністрація в аркуші «Причини»)
const F4_REASONS = [
  "Проєктна діяльність",
  "Домашнє завдання",
  "Індивідуальне завдання для саморозвитку",
  "Індивідуальна рефлексія (узгоджена з персональним ментором)",
  "Зовнішня зустріч / навчання (профільний для студента тренінг, що триває не довше 1 дня)",
  "Навчання в університеті",
  "Робота по департаменту",
  "Екстрене дочитування книги",
  "Підготовка до зовнішніх заходів",
];
const SET_GATE = "Вхід лише для студентів";
const SET_LIMIT = "Пристроїв на людину (за замовчуванням)";
const SET_F4TEST = "F4 — режим тестування";
const SET_STZ_CITY = "Стежина: місто", SET_STZ_TOKEN = "Стежина: новий токен", SET_STZ_STATE = "Стежина: стан";
const SET_LINK_SITE = "Посилання: таблиця «УАЛ · Сайт»", SET_LINK_F4 = "Посилання: таблиця «УАЛ · F4»";
// Бани (аркуш «Бани»): кому — ім'я з «Людей» або код пристрою; що — весь сайт або розділ. Розділ для людини «зникає»:
// його немає ні в меню, ні на головній, а за прямим посиланням — «Такої сторінки немає»; сервер даних розділу не віддає.
const SHEET_BANS = "Бани", BAN_ALL = "Весь сайт";
const BAN_HEADERS = ["Кого (ім'я або код пристрою)", "Що", "Від", "До (необов'язково)", "Причина"];
const B_WHO = 1, B_WHAT = 2, B_FROM = 3, B_UNTIL = 4, B_WHY = 5;
// Розділи лише для тих, хто ввійшов: гостям їх теж не видно
const MEMBER_SECTIONS = ["Розклад", "Учасники", "Дні народження"];
const TAKEN = "Взято";
const RETURNED = "Повернено";
const PHONE = "Телефон";
const LAPTOP = "Ноутбук";
const BLOCK_SITE = "Увесь сайт";
const BLOCK_BOOKS = "Лише книжки";
const ROLE_STUDENT = "Студент", ROLE_MENTOR = "Ментор", ROLE_ADMIN = "Адмін", ROLE_HEAD = "Керівник осередку";
// ментор або керівник осередку: входять лише за посиланням, F4 відкрите й у тестовому режимі
const isStaff_ = (role) => role === ROLE_MENTOR || role === ROLE_HEAD;
// Хто входить лише за особистим посиланням (запит доступу на їхнє ім'я не приймаємо): ментори, керівник і адміни
const linkOnly_ = (role) => isStaff_(role) || role === ROLE_ADMIN;
const TEST_ACCOUNT = "Тестовий акаунт";
const ROLE_LEFT = "Пішов(ла) з УАЛ"; // доступ закрито; у «Учасниках» — у розділі «Пішли з УАЛ»
const F4_WAIT = "На розгляді", F4_YES = "Дозволено", F4_NO = "Заборонено", F4_CANCEL = "Скасовано";
const F4_PER_DAY = 4;          // за правилами: в один день у F4 щонайбільше 4 студенти (на сайті — «вільних місць»)
const F4_CANCEL_HOUR = 22;   // дозволений F4 можна скасувати до 22:00 попереднього дня
const ACC_WAIT = "Очікує", ACC_YES = "Підтвердити", ACC_NO = "Відхилити", ACC_DONE = "Підтверджено", ACC_REJ = "Відхилено";
const SITE_URL = "https://fixerhack.github.io/ual-infodb/";
const MAX_EVENTS = 5000;       // скільки останніх рядків тримати в «Логах»
const SEEN_EVERY_MS = 60 * 60 * 1000; // «Востаннє на сайті» оновлюємо не частіше ніж раз на годину
const SESSION_IDLE_DAYS = 90;          // пристрій, з якого стільки днів не заходили, мусить увійти знову (посилання чи запит)
const sessionStale_ = (d) => d.seen instanceof Date && Date.now() - d.seen.getTime() > SESSION_IDLE_DAYS * 864e5;

// Колонки аркуша «Люди»
const P_NAME = 1, P_ROLE = 2, P_ACCESS = 3, P_BLOCKED = 4, P_LIMIT = 5, P_DEVICES = 6, P_COUNT = 7, P_BOOKS = 8,
  P_LINK = 9, P_RELINK = 10, P_CODE = 11, P_OLD = 12, P_ACCOUNT = 13, P_F4BAN = 14, P_F4BAN_UNTIL = 15;
const ACC_ACTIVE = "Активний", ACC_INACTIVE = "Неактивний";
const PEOPLE_HEADERS = ["Ім'я", "Роль", "Доступ", "Заблоковано", "Ліміт пристроїв", "Пристроїв", "Книжок на руках", "Які книжки",
  "Особисте посилання", "Нове посилання", "Код посилання", "Старий код", "Акаунт", "Бан F4", "Бан F4 до"];
// Колонки аркуша «Пристрої»
const D_NAME = 1, D_TYPE = 2, D_UA = 3, D_ADDED = 4, D_SEEN = 5, D_LOGOUT = 6, D_DEV = 7, D_SESSION = 8;
const DEVICE_HEADERS = ["Людина", "Тип", "Браузер", "Додано", "Востаннє на сайті", "Вийти", "Код пристрою", "Сесія"];
// Колонки старого аркуша «Студенти» (для перенесення)
const OLD_NAME = 1, OLD_BLOCKED = 8, OLD_TOKEN = 11, OLD_ACCESS = 12, OLD_INVITE = 13;

// Імен людей у коді немає: список — лише в аркуші «Люди» (приватна таблиця сайту).
const STUDENTS = [];

// ============================================================================
// Таблиці
// ============================================================================
const PROPS = PropertiesService.getScriptProperties();
const memo_ = {};
function lib_() { return SpreadsheetApp.getActive(); }
function open_(key) {
  if (memo_[key] !== undefined) return memo_[key];
  const id = PROPS.getProperty(key);
  let ss = null;
  try { ss = id ? SpreadsheetApp.openById(id) : null; } catch (e) { ss = null; }
  return (memo_[key] = ss);
}
function site_() { return open_("siteId") || lib_(); }
function f4_() { return open_("f4Id"); }
const siteSheet_ = (name) => site_().getSheetByName(name);

// Кеш читань (CacheService): сайт питає сервер на кожній сторінці, а читати таблиці щоразу — повільно.
// Будь-яка зміна таблиць скриптом або вручну (тригери onSiteEdit/onSiteChange/onLibEdit) кеш скидає;
// про всяк випадок записи живуть щонайбільше CACHE_TTL секунд.
const CACHE_TTL = 300, SITE_KEYS = ["settings", "bans", "people", "devices", "notices", "maint", "bdays", "council", "depts", "sched"], LIB_KEYS = ["loans"];
const cache_ = () => CacheService.getScriptCache();
function cached_(key, fn) {
  try { const hit = cache_().get(key); if (hit) return JSON.parse(hit); } catch (e) {}
  const v = fn();
  try { cache_().put(key, JSON.stringify(v), CACHE_TTL); } catch (e) {}
  return v;
}
function dropCache_(keys) { try { cache_().removeAll(keys || SITE_KEYS.concat(LIB_KEYS)); } catch (e) {} edgeDirty_(); }
const listRule_ = (items) => SpreadsheetApp.newDataValidation().requireValueInList(items, true).setAllowInvalid(false).build();
const bold_ = (sh, headers) => sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
const stamp_ = (d, f) => Utilities.formatDate(d, Session.getScriptTimeZone(), f || "dd.MM.yyyy HH:mm");

// ============================================================================
// Налаштування. Запусти setup() після вставлення коду. Можна запускати повторно:
// створює лише те, чого ще немає, і не чіпає твоє оформлення.
// ============================================================================
function setup() {
  dropCache_();
  const lib = lib_();

  // Журнал
  let log = lib.getSheetByName(SHEET_LOG);
  if (!log) {
    log = lib.insertSheet(SHEET_LOG, 0);
    bold_(log, ["Дата", "ID книжки", "Назва", "Студент", "Дія", "Пристрій", "Браузер", "Примітка"]);
    log.setFrozenRows(1);
    log.getRange("A2:A").setNumberFormat("dd.MM.yyyy HH:mm");
  }

  splitSite_();
  const site = site_();
  setupPeople_(site);
  setupDevices_(site);

  // Логи
  if (!site.getSheetByName(SHEET_EVENTS)) {
    const ev = site.insertSheet(SHEET_EVENTS);
    bold_(ev, ["Час", "Подія", "Сторінка / книжка", "Людина", "Пристрій", "Тип пристрою", "Деталі"]);
    ev.setFrozenRows(1);
    ev.getRange("A2:A").setNumberFormat("dd.MM.yyyy HH:mm:ss");
    ev.setColumnWidth(3, 260);
    ev.setColumnWidth(7, 380);
  }

  // Запити доступу (вхід без посилання)
  let ac = site.getSheetByName(SHEET_ACCESS);
  if (!ac) {
    ac = site.insertSheet(SHEET_ACCESS);
    bold_(ac, ["ID", "Час", "Ім'я", "Нова людина", "Пристрій", "Тип пристрою", "Рішення", "Статус", "Сесія"]);
    ac.setFrozenRows(1);
    ac.getRange("B2:B").setNumberFormat("dd.MM.yyyy HH:mm");
    ac.getRange("G2:G").setDataValidation(listRule_([ACC_WAIT, ACC_YES, ACC_NO]));
    ac.setColumnWidth(3, 220);
    ac.hideColumns(1);
  }
  if (!String(ac.getRange(1, 9).getValue()).trim()) ac.getRange(1, 9).setValue("Сесія").setFontWeight("bold");
  ac.hideColumns(9);
  if (!String(ac.getRange(1, A_CHECK).getValue()).trim()) ac.getRange(1, A_CHECK).setValue("Перевірка").setFontWeight("bold");
  ac.setColumnWidth(A_CHECK, 420);
  ac.getRange(2, A_CHECK, 999, 1).setWrap(true);

  // Налаштування
  let se = site.getSheetByName(SHEET_SETTINGS);
  if (!se) {
    se = site.insertSheet(SHEET_SETTINGS);
    bold_(se, ["Параметр", "Значення", "Пояснення"]);
    se.setColumnWidth(1, 300);
    se.setColumnWidth(3, 520);
    se.setFrozenRows(1);
  }
  const have = se.getLastRow() > 1 ? se.getRange(2, 1, se.getLastRow() - 1, 1).getValues().map((r) => String(r[0]).trim()) : [];
  if (have.indexOf(SET_GATE) < 0) {
    se.appendRow([SET_GATE, "Ні", "Так — без підтвердження особи сайт не відкривається; Ні — відкритий для всіх"]);
    se.getRange(se.getLastRow(), 2).setDataValidation(listRule_(["Так", "Ні"]));
  }
  if (have.indexOf(SET_LIMIT) < 0) {
    se.appendRow([SET_LIMIT, 3, "Скільки пристроїв може додати одна людина за своїм посиланням. Для окремої людини — колонка «Ліміт пристроїв» у «Людях»"]);
  }
  if (have.indexOf(SET_F4TEST) < 0) {
    se.appendRow([SET_F4TEST, "Ні", "Так — F4 у розробці: користуються лише ментори й адміни (тестові заявки позначено «ТЕСТ»); Ні — F4 працює для всіх: студентів, менторів і адмінів"]);
    se.getRange(se.getLastRow(), 2).setDataValidation(listRule_(["Так", "Ні"]));
  } else if (!PROPS.getProperty("f4Launched")) {     // F4 запущено: один раз вимикаємо режим тестування
    const v = se.getRange(2, 1, se.getLastRow() - 1, 1).getValues();
    const at = v.findIndex((r) => String(r[0]).trim() === SET_F4TEST);
    if (at >= 0) se.getRange(at + 2, 2).setValue("Ні");
    dropCache_(["settings"]);
  }
  PROPS.setProperty("f4Launched", "1");

  // Одноразово: Марія й Ілля пішли з УАЛ, Ростислав Юник — керівник осередку
  if (!PROPS.getProperty("roles20261128")) {
    const pp = siteSheet_(SHEET_PEOPLE), last = pp ? lastPersonRow_(pp) : 1;
    if (last >= 2) {
      const names = pp.getRange(2, P_NAME, last - 1, 1).getValues().map((r) => String(r[0]).replace(/\s+/g, " ").trim());
      const set = (test, role) => names.forEach((n, i) => { if (test(n)) pp.getRange(i + 2, P_ROLE).setValue(role); });
      set((n) => n === "Ткаченко Марія" || n === "Марія Ткаченко", ROLE_LEFT);
      set((n) => n === "Чубай Ілля" || n === "Ілля Чубай", ROLE_LEFT);
      set((n) => /Юник/.test(n) && /Ростислав|Ростик/.test(n), ROLE_HEAD);
      dropCache_(["people"]);
    }
    PROPS.setProperty("roles20261128", "1");
  }

  // Тестовий акаунт — дивитися сайт очима студента (у списках не видно, F4 — з позначкою «ТЕСТ»)
  const ppl0 = people_();
  if (!ppl0.byName[TEST_ACCOUNT]) {
    ppl0.sheet.getRange(lastPersonRow_(ppl0.sheet) + 1, 1, 1, P_OLD).setValues([[TEST_ACCOUNT, ROLE_STUDENT, true, false, "", "", "", "", "", false, newToken_(), ""]]);
    dropCache_(["people"]);
  }

  // Одноразово: хто вже входив (має пристрій), тому старий код першої версії не потрібен — стираємо
  if (!PROPS.getProperty("oldCodes20261205")) {
    const pp = siteSheet_(SHEET_PEOPLE), last = pp ? lastPersonRow_(pp) : 1, has = {};
    devices_().rows.forEach((x) => { has[x.name] = true; });
    if (last >= 2) {
      const v = pp.getRange(2, P_NAME, last - 1, P_OLD).getValues();
      v.forEach((r, i) => { if (has[String(r[0]).trim()] && String(r[P_OLD - 1]).trim()) pp.getRange(i + 2, P_OLD).setValue(""); });
      dropCache_(["people"]);
    }
    PROPS.setProperty("oldCodes20261205", "1");
  }

  const links = site.getSheetByName(SHEET_LINKS);   // посилання тепер прямо в «Людях»
  if (links && site.getSheets().length > 1) site.deleteSheet(links);

  setupOnline_(site);
  setupBdays_(site);
  setupSchedule_(site);
  setupCadences_(site);
  setupNotices_(site);
  setupSettingsMore_(site);
  setupF4_();
  ensurePeople_();
  setupBans_(site);
  // «Студенти (архів)» — старий аркуш першої версії; усе давно в «Людях»
  const arch = site.getSheetByName(SHEET_ARCHIVE);
  if (arch && site.getSheetByName(SHEET_PEOPLE) && lastPersonRow_(site.getSheetByName(SHEET_PEOPLE)) >= 2) site.deleteSheet(arch);
  try { orderSheets_(site); } catch (e) { Logger.log("Порядок аркушів: " + e); }
  try { setupWarnings_(); } catch (e) { Logger.log("Попередження: " + e); }
  journalNames_();
  writeStatus_(loans_());
  installTriggers_();
  dropCache_();

  const blank = lib.getSheetByName("Аркуш1") || lib.getSheetByName("Sheet1");
  if (blank && blank.getLastRow() === 0 && lib.getSheets().length > 2) lib.deleteSheet(blank);

  Logger.log("Таблиця «Сайт»: " + site.getUrl());
  if (f4_()) Logger.log("Таблиця «F4»: " + f4_().getUrl());
}

// Переносимо аркуші сайту в окрему таблицю «УАЛ · Сайт» (лише один раз).
// Спершу копіюємо все, звіряємо кількість рядків — і тільки тоді прибираємо старі аркуші.
function splitSite_() {
  if (PROPS.getProperty("siteId")) return;
  const lib = lib_();
  const site = SpreadsheetApp.create("УАЛ · Сайт");
  const first = site.getSheets()[0];
  const moved = [];
  [SHEET_OLD_STUDENTS, SHEET_EVENTS, SHEET_BLOCK].forEach((name) => {
    const sh = lib.getSheetByName(name);
    if (!sh) return;
    const copy = sh.copyTo(site).setName(name);
    if (copy.getLastRow() !== sh.getLastRow() || copy.getLastColumn() !== sh.getLastColumn()) {
      throw new Error("Аркуш «" + name + "» скопіювався не повністю — нічого не видаляю. Спробуй запустити setup ще раз.");
    }
    moved.push(sh);
  });
  if (site.getSheets().length > 1) site.deleteSheet(first);
  else first.setName(SHEET_EVENTS);
  PROPS.setProperty("siteId", site.getId());
  memo_.siteId = site;
  const log = lib.getSheetByName(SHEET_LOG);
  if (log && STUDENTS.length) log.getRange("D2:D").setDataValidation(listRule_(STUDENTS));
  moved.forEach((sh) => lib.deleteSheet(sh));
}

// «Люди»: створюємо або переносимо зі старих «Студентів» (старий аркуш ховаємо як архів)
function setupPeople_(site) {
  let pp = site.getSheetByName(SHEET_PEOPLE);
  if (!pp) {
    pp = site.insertSheet(SHEET_PEOPLE, 0);
    bold_(pp, PEOPLE_HEADERS);
    const old = site.getSheetByName(SHEET_OLD_STUDENTS);
    let rows;
    if (old && old.getLastRow() > 1) {
      rows = old.getRange(2, 1, old.getLastRow() - 1, Math.max(OLD_INVITE, old.getLastColumn())).getValues()
        .filter((r) => String(r[OLD_NAME - 1]).trim())
        .map((r) => [String(r[OLD_NAME - 1]).trim(), ROLE_STUDENT, r[OLD_ACCESS - 1] === false ? false : true, r[OLD_BLOCKED - 1] === true,
                     "", "", "", "", "", false, String(r[OLD_INVITE - 1] || "").trim() || newToken_(), String(r[OLD_TOKEN - 1] || "").trim()]);
      old.setName(SHEET_ARCHIVE);
      old.hideSheet();
    } else {
      rows = STUDENTS.map((n) => [n, ROLE_STUDENT, true, false, "", "", "", "", "", false, newToken_(), ""]);
    }
    if (rows.length) pp.getRange(2, 1, rows.length, P_OLD).setValues(rows);
    pp.setFrozenRows(1);
    pp.setColumnWidth(P_NAME, 220);
    pp.setColumnWidth(P_BOOKS, 320);
    pp.setColumnWidth(P_LINK, 420);
    pp.hideColumns(P_CODE, 2);
  }
  PEOPLE_HEADERS.forEach((h, i) => {
    const cell = pp.getRange(1, i + 1);
    if (String(cell.getValue()).trim()) return;
    cell.setValue(h).setFontWeight("bold");
    if (i + 1 === P_ACCOUNT) {                       // колонка «Акаунт» з'явилась уперше — кольори
      const col = pp.getRange(2, P_ACCOUNT, 1000, 1);
      pp.setConditionalFormatRules(pp.getConditionalFormatRules().concat([
        SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(ACC_ACTIVE).setBackground("#e2f5ea").setFontColor("#1f8a5a").setBold(true).setRanges([col]).build(),
        SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(ACC_INACTIVE).setFontColor("#9a9a9a").setRanges([col]).build(),
      ]));
      pp.setColumnWidth(P_ACCOUNT, 120);
    }
  });
  formatPeople_(pp);
}

// Останній рядок «Людей», де є ім'я (галочки в порожніх рядках Google рахує як заповнені)
function lastPersonRow_(pp) {
  if (pp.getLastRow() < 2) return 1;
  const names = pp.getRange(2, P_NAME, pp.getLastRow() - 1, 1).getValues();
  for (let i = names.length - 1; i >= 0; i--) if (String(names[i][0]).trim()) return i + 2;
  return 1;
}

// Роль-список, галочки й перенесення тексту — для всіх рядків з іменами (і для щойно доданих)
function formatPeople_(pp) {
  const n = lastPersonRow_(pp) - 1;
  if (n < 1) return;
  pp.getRange(2, P_ROLE, n, 1).setDataValidation(listRule_([ROLE_STUDENT, ROLE_MENTOR, ROLE_HEAD, ROLE_ADMIN, ROLE_LEFT]));
  [P_ACCESS, P_BLOCKED, P_RELINK, P_F4BAN].forEach((c) => pp.getRange(2, c, n, 1).insertCheckboxes());
  pp.getRange(2, P_F4BAN_UNTIL, n, 1).setNumberFormat("dd.MM.yyyy HH:mm");
  pp.getRange(2, P_BOOKS, n, 1).setWrap(true).setVerticalAlignment("top");
}

function setupDevices_(site) {
  if (site.getSheetByName(SHEET_DEVICES)) return;
  const dv = site.insertSheet(SHEET_DEVICES);
  bold_(dv, DEVICE_HEADERS);
  dv.setFrozenRows(1);
  dv.getRange("D2:E").setNumberFormat("dd.MM.yyyy HH:mm");
  dv.setColumnWidth(D_NAME, 220);
  dv.setColumnWidth(D_UA, 180);
  dv.hideColumns(D_SESSION);
}

// F4: приватна таблиця з причинами і публічна — без них
function setupF4_() {
  if (!f4_()) {
    const ss = SpreadsheetApp.create("УАЛ · F4");
    const q = ss.getSheets()[0].setName(SHEET_F4);
    bold_(q, F4_HEADERS.slice(0, 7));
    q.setFrozenRows(1);
    q.getRange("B2:B").setNumberFormat("dd.MM.yyyy HH:mm");
    q.getRange("D2:D").setNumberFormat("dd.MM.yyyy (ddd)");
    q.getRange("F2:F").setDataValidation(listRule_([F4_WAIT, F4_YES, F4_NO]));
    q.setColumnWidth(3, 200);
    q.setColumnWidth(4, 130);
    q.setColumnWidth(5, 420);
    q.getRange("E2:E").setWrap(true).setVerticalAlignment("top");
    q.hideColumns(1);
    statusColors_(q, "F2:F");
    PROPS.setProperty("f4Id", ss.getId());
    memo_.f4Id = ss;
  }
  // Публічну таблицю «УАЛ · F4 (публічна)» більше не ведемо: розклад F4 тепер на сайті (сторінка f4-rozklad).
  // Від'єднуємо її один раз — сам файл можна видалити з Диска.
  if (PROPS.getProperty("f4PubId")) {
    Logger.log("Публічну таблицю F4 від'єднано — її можна видалити з Диска. Розклад тепер на сайті: сторінка «Розклад F4».");
    PROPS.deleteProperty("f4PubId");
    delete memo_.f4PubId;
  }
  // нові колонки «Запитів» (кількість схвалених, звіт) — і для вже створеної таблиці
  const q = f4_().getSheetByName(SHEET_F4);
  if (q) {
    F4_HEADERS.forEach((h, i) => {
      const cell = q.getRange(1, i + 1);
      if (!String(cell.getValue()).trim()) cell.setValue(h).setFontWeight("bold");
    });
    q.getRange(2, F_REPORT_AT, 1000, 1).setNumberFormat("dd.MM.yyyy HH:mm");
    q.getRange(2, F_REPORT, 1000, 1).setWrap(true).setVerticalAlignment("top");
    q.setColumnWidth(F_COUNT, 150);
    q.setColumnWidth(F_REPORT, 420);
    q.getRange(2, F_STATUS, 999, 1).setDataValidation(listRule_([F4_WAIT, F4_YES, F4_NO, F4_CANCEL]));
    statusColors_(q, "F2:F");
    q.setColumnWidth(F_BAN, 90);
    q.setColumnWidth(F_PROOF, 260);
    q.setColumnWidth(F_STATE, 300);
    q.getRange(2, F_STATE, 1000, 1).setWrap(true).setVerticalAlignment("top");
    q.getRange(2, F_PROOF, 1000, 1).setWrap(true).setVerticalAlignment("top");
    // фільтри на всі колонки (сортування, статус, ім'я, дата…); за замовчуванням — без минулих днів
    if (!q.getFilter()) q.getRange(1, 1, q.getMaxRows(), F_REPORT_AT).createFilter();
    f4DefaultFilter_(q);
  }
  // «По днях» більше не ведемо — ховаємо (дані лишаються)
  [f4_()].forEach((ss) => { const d = ss && ss.getSheetByName(SHEET_F4_DAYS); if (d && !d.isSheetHidden()) d.hideSheet(); });
  // «Причини»: список, з якого обирають на сайті (плюс завжди є «Інше» з власним текстом)
  let rs = f4_().getSheetByName(SHEET_F4_REASONS);
  if (!rs) {
    rs = f4_().insertSheet(SHEET_F4_REASONS);
    bold_(rs, ["Причина"]);
    rs.setColumnWidth(1, 560);
    rs.getRange(1, 3).setValue("Кожна причина — окремий рядок у колонці A. На сайті до списку автоматично додається «Інше» з полем для власного тексту.");
  }
  if (rs.getLastRow() < 2 || !f4Reasons_().length) rs.getRange(2, 1, F4_REASONS.length, 1).setValues(F4_REASONS.map((x) => [x]));
  f4ClosedSheet_();
  rebuildF4_();
  writeBans_();
  syncProofAccess_();
}

function statusColors_(sh, a1) {
  const col = sh.getRange(a1);
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(F4_YES).setBackground("#e2f5ea").setFontColor("#1f8a5a").setBold(true).setRanges([col]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(F4_NO).setBackground("#fde8ec").setFontColor("#c4465d").setBold(true).setRanges([col]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(F4_WAIT).setBackground("#fff4d6").setFontColor("#8a6a12").setRanges([col]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(F4_CANCEL).setBackground("#eeeeee").setFontColor("#8a8a8a").setItalic(true).setRanges([col]).build(),
  ]);
}

// Тригери на редагування (простий onEdit не може відкривати інші таблиці)
function installTriggers_() {
  const have = ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction() + "|" + t.getTriggerSourceId());
  [["onLibEdit", lib_().getId()], ["onSiteEdit", PROPS.getProperty("siteId")], ["onF4Edit", PROPS.getProperty("f4Id")]].forEach(([fn, id]) => {
    if (id && have.indexOf(fn + "|" + id) < 0) ScriptApp.newTrigger(fn).forSpreadsheet(id).onEdit().create();
  });
  // кожні 5 хв: «Онлайн» — хто зник без «bye», стає ⚪
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === "onOnlineTick"))
    ScriptApp.newTrigger("onOnlineTick").timeBased().everyMinutes(5).create();
  // щохвилини: знімок для швидкого сервера (якщо його налаштовано — інакше тригер одразу виходить)
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === "onEdgeTick"))
    ScriptApp.newTrigger("onEdgeTick").timeBased().everyMinutes(1).create();
  // щоночі зсуваємо «Календар» F4 на новий день
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === "onF4Daily"))
    ScriptApp.newTrigger("onF4Daily").timeBased().everyDays(1).atHour(0).nearMinute(5).create();
  const sid = PROPS.getProperty("siteId");
  if (sid && have.indexOf("onSiteChange|" + sid) < 0) ScriptApp.newTrigger("onSiteChange").forSpreadsheet(sid).onChange().create();
}

// Спадний список імен у журналі (оновлюється разом зі списком людей)
function journalNames_() {
  const log = lib_().getSheetByName(SHEET_LOG);
  if (!log) return;
  const ppl = people_();
  log.getRange("D2:D").setDataValidation(listRule_(ppl.list.concat(ppl.left, ["—"])));
  const ns = siteSheet_(SHEET_NOTICES);
  if (ns) ns.getRange(2, N_TO, 500, 1).setDataValidation(listRule_([N_MEMBERS, N_PUBLIC].concat(ppl.list)));
  if (!log.getRange("E2").getDataValidation()) log.getRange("E2:E").setDataValidation(listRule_([TAKEN, RETURNED]));
}

// ============================================================================
// Люди, пристрої, сесії
// ============================================================================
const newToken_ = () => Utilities.getUuid().replace(/-/g, "").slice(0, 16);
const cleanToken_ = (t) => String(t || "").replace(/[^a-z0-9]/gi, "").slice(0, 32);
const cleanDev_ = (d) => String(d || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
// Текст від користувача → у клітинку. Рядок, що починається з = + - @, Таблиці сприйняли б як формулу
// (=HYPERLINK, =IMAGE, =IMPORTXML… могли б тягнути дані з аркушів). Апостроф робить його звичайним текстом
// і в клітинці не видно; getValues() повертає текст без апострофа — тож safe_ і при кожному повторному записі.
const safe_ = (v) => { const s = String(v == null ? "" : v); return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; };
// Обмеження частоти: true — ліміт вичерпано (max разів за sec секунд для цього ключа)
function throttle_(key, max, sec) {
  try {
    const c = cache_(), k = ("t:" + key).slice(0, 240), n = Number(c.get(k)) || 0;
    if (n >= max) return true;
    c.put(k, String(n + 1), sec);
  } catch (e) {}
  return false;
}
const typeOf_ = (d) => (d.type === PHONE || d.type === LAPTOP ? d.type : /iPhone|iPad|Android/.test(String(d.ua)) ? PHONE : LAPTOP);

function settings_() {
  return cached_("settings", () => {
    const se = siteSheet_(SHEET_SETTINGS), out = {};
    if (se && se.getLastRow() > 1) se.getRange(2, 1, se.getLastRow() - 1, 2).getValues().forEach((r) => { out[String(r[0]).trim()] = r[1]; });
    return out;
  });
}
const gateOn_ = () => String(settings_()[SET_GATE] || "").trim() === "Так";
const f4Test_ = () => String(settings_()[SET_F4TEST] == null ? "Так" : settings_()[SET_F4TEST]).trim() !== "Ні";
// Хто може подавати F4: у тестовому режимі — ментори й адміни, у робочому — усі
const f4Allowed_ = (role, test) => !test || role === ROLE_ADMIN || isStaff_(role);
const defaultLimit_ = () => { const v = Number(settings_()[SET_LIMIT]); return v > 0 ? Math.floor(v) : 3; };

function people_() {
  const byName = {}, byCode = {}, byOld = {}, list = [], choose = [], left = [];
  const def = defaultLimit_();
  const raw = cached_("people", () => {
    const pp = siteSheet_(SHEET_PEOPLE), last = pp ? lastPersonRow_(pp) : 1;
    return last >= 2 ? pp.getRange(2, 1, last - 1, P_F4BAN_UNTIL).getValues().map((r) => r.map((v) => (v instanceof Date ? { t: v.getTime() } : v))) : [];
  });
  {
    raw.forEach((r, i) => {
      const name = String(r[P_NAME - 1]).trim();
      if (!name) return;
      const lim = Number(r[P_LIMIT - 1]);
      const role = String(r[P_ROLE - 1]).trim();
      const rec = {
        row: i + 2, name, role: [ROLE_MENTOR, ROLE_HEAD, ROLE_ADMIN, ROLE_LEFT].indexOf(role) >= 0 ? role : ROLE_STUDENT,
        access: r[P_ACCESS - 1] !== false, blocked: r[P_BLOCKED - 1] === true, limit: lim > 0 ? Math.floor(lim) : def,
        code: String(r[P_CODE - 1]).trim(), old: String(r[P_OLD - 1]).trim(),
      };
      // бан F4: галочка + «до» (порожньо — до зняття вручну); минулий — не діє
      const until = r[P_F4BAN_UNTIL - 1] && r[P_F4BAN_UNTIL - 1].t ? new Date(r[P_F4BAN_UNTIL - 1].t) : null;
      rec.f4ban = r[P_F4BAN - 1] === true && (!until || until.getTime() > Date.now());
      rec.f4banUntil = rec.f4ban ? until : null;
      rec.ok = rec.access && !rec.blocked && rec.role !== ROLE_LEFT;
      byName[name] = rec;
      if (rec.role === ROLE_LEFT) left.push(name);       // пішли з УАЛ — ні входу, ні бібліотеки
      else list.push(name);
      if (!linkOnly_(rec.role) && rec.role !== ROLE_LEFT && name !== TEST_ACCOUNT) choose.push(name);   // ментори й адміни входять лише за своїм посиланням
      if (rec.code) byCode[rec.code] = rec;
      if (rec.old) byOld[rec.old] = rec;
    });
  }
  return { get sheet() { return siteSheet_(SHEET_PEOPLE); }, byName, byCode, byOld, list, choose, left };
}

function devices_() {
  const rows = [], bySession = {};
  const raw = cached_("devices", () => {
    const dv = siteSheet_(SHEET_DEVICES);
    if (!dv || dv.getLastRow() < 2) return [];
    return dv.getRange(2, 1, dv.getLastRow() - 1, D_SESSION).getValues()
      .map((r) => r.map((v) => (v instanceof Date ? { t: v.getTime() } : v)));
  });
  {
    raw.forEach((r, i) => {
      const seen = r[D_SEEN - 1] && r[D_SEEN - 1].t ? new Date(r[D_SEEN - 1].t) : r[D_SEEN - 1];
      const d = { row: i + 2, name: String(r[D_NAME - 1]).trim(), type: r[D_TYPE - 1], seen,
                  dev: String(r[D_DEV - 1]).trim(), session: String(r[D_SESSION - 1]).trim() };
      if (!d.name || !d.session) return;
      rows.push(d);
      bySession[d.session] = d;
    });
  }
  return { get sheet() { return siteSheet_(SHEET_DEVICES); }, rows, bySession };
}
const activeCount_ = (devs, name) => devs.rows.filter((d) => d.name === name).length;

// Новий пристрій людини → рядок у «Пристроях» і власний код сесії. Той самий пристрій вдруге не рахується.
function addDevice_(person, dev, type, ua, why, devs) {
  devs = devs || devices_();
  const same = dev && devs.rows.find((d) => d.name === person.name && d.dev === dev);
  if (same) return same.session;
  const session = newToken_(), now = new Date();
  const sh = devs.sheet;
  sh.appendRow([safe_(person.name), safe_(type), safe_(ua), now, now, false, safe_(dev), session]);
  sh.getRange(sh.getLastRow(), D_LOGOUT).insertCheckboxes();
  dropCache_(["devices"]);
  logEvent_("Новий пристрій", "", person.name, dev, type, why);
  countDevices_();
  return session;
}

// Хто ти за кодом сесії. Старі коди (з першої версії входу) приймаємо й міняємо на сесію пристрою.
// Людина за вписаним ім'ям: «мельник аріна», «Аріна Мельник», «Мельник Аріна Іванівна» → «Мельник Аріна»
const nameKey_ = (n) => String(n).toLowerCase().replace(/[ʼ'’`]/g, "").replace(/ё/g, "е").split(/\s+/).filter(Boolean).slice(0, 2).sort().join(" ");
function findPerson_(typed) {
  const ppl = people_(), k = nameKey_(typed), k3 = String(typed).trim().split(/\s+/).length >= 3 ? nameKey_(typed.split(/\s+/).slice(0, 2).join(" ")) : "";
  for (const n of ppl.list.concat(ppl.left)) { const key = nameKey_(n); if (key === k || (k3 && key === k3)) return ppl.byName[n]; }
  return null;
}
function whoBySession_(token, dev, type, ua) {
  token = cleanToken_(token);
  if (!token) return null;
  const devs = devices_(), ppl = people_();
  const d = devs.bySession[token];
  if (!d) {
    // Старий код (перша версія входу) спрацьовує один раз: переносимо на код пристрою в межах ліміту
    // і стираємо зі «Старого коду». Далі людина входить лише за особистим посиланням.
    const legacy = ppl.byOld[token];
    if (!legacy || !legacy.ok) return null;
    const same = dev && devs.rows.find((x) => x.name === legacy.name && x.dev === dev);
    if (!same && activeCount_(devs, legacy.name) >= legacy.limit) {
      logEvent_("Ліміт пристроїв", "", legacy.name, dev, type, "старий код: спроба додати пристрій понад ліміт " + legacy.limit);
      return null;
    }
    const fresh = addDevice_(legacy, dev || "", type || LAPTOP, ua || "", "перенесено зі старого входу", devs);
    ppl.sheet.getRange(legacy.row, P_OLD).setValue("");
    dropCache_(["people"]);
    return { name: legacy.name, role: legacy.role, ok: legacy.ok, rec: legacy, newToken: fresh };
  }
  const rec = ppl.byName[d.name];
  if (!rec) return null;
  if (sessionStale_(d)) return null;              // давно не заходили — код сесії більше не діє
  if (!(d.seen instanceof Date) || Date.now() - d.seen.getTime() > SEEN_EVERY_MS) {
    const sh = devs.sheet;                         // рядок із кешу — перевіряємо, що це той самий пристрій
    if (String(sh.getRange(d.row, D_SESSION).getValue()).trim() === token) sh.getRange(d.row, D_SEEN).setValue(new Date());
    dropCache_(["devices"]);
  }
  // Блокування пристрою діє на сервері: за кодом пристрою, з якого ця сесія входила (його не підміниш,
  // очистивши браузер), і за тим, що надіслав браузер зараз. «Увесь сайт» — жодних даних; «Лише книжки» — без бібліотеки.
  const banned = bansFor_(rec.name, [d.dev, cleanDev_(dev)]);
  const block = banned.indexOf(BAN_ALL) >= 0 ? BLOCK_SITE : banned.indexOf("Бібліотека") >= 0 ? BLOCK_BOOKS : "";
  return { name: rec.name, role: rec.role, ok: rec.ok && block !== BLOCK_SITE, rec, device: d, block, hide: banned.filter((x) => x !== BAN_ALL) };
}

// Коди посилань, ролі, галочки, посилання й кількість пристроїв — для всіх людей
function ensurePeople_() {
  const pp = siteSheet_(SHEET_PEOPLE);
  if (!pp || lastPersonRow_(pp) < 2) return;
  formatPeople_(pp);
  const n = lastPersonRow_(pp) - 1;
  const rows = pp.getRange(2, 1, n, P_OLD).getValues();
  rows.forEach((r) => {
    const name = String(r[P_NAME - 1]).trim();
    if (!name) { r[P_LINK - 1] = ""; return; }
    if (!String(r[P_ROLE - 1]).trim()) r[P_ROLE - 1] = ROLE_STUDENT;
    if (!String(r[P_CODE - 1]).trim()) { r[P_CODE - 1] = newToken_(); r[P_ACCESS - 1] = true; }   // нова людина
    if (r[P_RELINK - 1] === true) {                        // «Нове посилання»: старе (і старий код першої версії) перестає працювати
      r[P_CODE - 1] = newToken_();
      r[P_OLD - 1] = "";
      logEvent_("Нове посилання", "", name, "", "", "адміністратор перевипустив посилання");
    }
    r[P_RELINK - 1] = false;
    if (r[P_ACCESS - 1] !== true && r[P_ACCESS - 1] !== false) r[P_ACCESS - 1] = true;
    if (r[P_BLOCKED - 1] !== true) r[P_BLOCKED - 1] = false;
    r[P_LINK - 1] = SITE_URL + "vhid?k=" + r[P_CODE - 1];
  });
  pp.getRange(2, P_ROLE, n, 3).setValues(rows.map((r) => [r[P_ROLE - 1], r[P_ACCESS - 1], r[P_BLOCKED - 1]]));
  pp.getRange(2, P_LINK, n, 4).setValues(rows.map((r) => [r[P_LINK - 1], r[P_RELINK - 1], r[P_CODE - 1], r[P_OLD - 1]]));
  dropCache_(["people"]);
  countDevices_();
}

function countDevices_() {
  const pp = siteSheet_(SHEET_PEOPLE);
  const last = pp ? lastPersonRow_(pp) : 1;
  if (last < 2) return;
  const cnt = {};
  devices_().rows.forEach((d) => { cnt[d.name] = (cnt[d.name] || 0) + 1; });
  const names = pp.getRange(2, P_NAME, last - 1, 1).getValues();
  pp.getRange(2, P_DEVICES, names.length, 1).setValues(names.map(([nm]) => [String(nm).trim() ? cnt[String(nm).trim()] || 0 : ""]));
  // «Акаунт»: активний, якщо людина вже ввійшла хоч з одного пристрою
  pp.getRange(2, P_ACCOUNT, names.length, 1).setValues(names.map(([nm]) => [!String(nm).trim() ? "" : cnt[String(nm).trim()] ? ACC_ACTIVE : ACC_INACTIVE]));
}

// ---------------------------------------------------------------------------
// Бани: аркуш «Бани» (замість «Блокування» і «Розклад · без доступу»)
// ---------------------------------------------------------------------------
function setupBans_(site) {
  let sh = site.getSheetByName(SHEET_BANS);
  if (!sh) {
    sh = site.insertSheet(SHEET_BANS);
    bold_(sh, BAN_HEADERS);
    sh.setFrozenRows(1);
    [[B_WHO, 280], [B_WHAT, 170], [B_FROM, 140], [B_UNTIL, 140], [B_WHY, 360]].forEach(([c, w]) => sh.setColumnWidth(c, w));
    sh.getRange(1, B_WHY + 2).setValue("Кого: ім'я з «Людей» (бан людини — на всіх її пристроях) або код пристрою (з «Пристроїв» чи «Логів»).\n"
      + "Що: «Весь сайт» — сайт закрито екраном блокування; розділ — він для цієї людини зникає: немає ні в меню, ні на головній, "
      + "а за прямим посиланням — «Такої сторінки немає». «Бібліотека» — ще й не можна брати книжки.\n"
      + "Від ставиться сам. До — необов'язково: після цього дня бан знімається сам. Щоб зняти раніше — видали рядок.").setWrap(true);
    sh.setColumnWidth(B_WHY + 2, 460);
  }
  sh.getRange(2, B_FROM, 999, 2).setNumberFormat("dd.MM.yyyy HH:mm");
  sh.getRange(2, B_WHAT, 999, 1).setDataValidation(listRule_(BAN_WHAT));
  const names = people_().list.slice(0, 450);
  if (names.length) sh.getRange(2, B_WHO, 999, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(names, true).setAllowInvalid(true).build());
  const add = [], now = new Date();
  // переносимо старе «Блокування» (пристрої)
  const old = site.getSheetByName(SHEET_BLOCK);
  if (old) {
    if (old.getLastRow() > 1) old.getRange(2, 1, old.getLastRow() - 1, Math.max(4, old.getLastColumn())).getValues().forEach((r) => {
      const d = String(r[0]).trim();
      if (d) add.push([d, String(r[3]).trim() === BLOCK_BOOKS ? "Бібліотека" : BAN_ALL, r[2] instanceof Date ? r[2] : now, "", String(r[1] || "")]);
    });
  }
  // переносимо «Розклад · без доступу»
  const deny = site.getSheetByName(SHEET_SCHED_DENY);
  if (deny && deny.getLastRow() > 1) deny.getRange(2, 1, deny.getLastRow() - 1, 2).getValues().forEach((r) => {
    if (String(r[0]).trim()) add.push([String(r[0]).trim(), "Розклад", now, "", String(r[1] || "")]);
  });
  // галочки «Заблоковано» в «Людях» → бан «Весь сайт» (колонку ховаємо)
  const pp = siteSheet_(SHEET_PEOPLE), last = pp ? lastPersonRow_(pp) : 1;
  if (last >= 2) {
    const v = pp.getRange(2, 1, last - 1, P_BLOCKED).getValues();
    v.forEach((r, i) => {
      if (r[P_BLOCKED - 1] !== true || !String(r[P_NAME - 1]).trim()) return;
      add.push([String(r[P_NAME - 1]).trim(), BAN_ALL, now, "", "перенесено з «Люди» → «Заблоковано»"]);
      pp.getRange(i + 2, P_BLOCKED).setValue(false);
    });
    try { pp.hideColumns(P_BLOCKED); } catch (e) {}
  }
  if (add.length) sh.getRange(banLast_(sh) + 1, 1, add.length, BAN_HEADERS.length).setValues(add);
  if (old && site.getSheets().length > 1) site.deleteSheet(old);
  if (deny && site.getSheets().length > 1) site.deleteSheet(deny);
  dropCache_(["bans", "people"]);
  return sh;
}
// Порядок вкладок: щоденне → доступ → налаштування → довідники → службові журнали
function orderSheets_(site) {
  let pos = 1;
  [SHEET_PEOPLE, SHEET_SCHED, SHEET_NOTICES, SHEET_ONLINE, SHEET_ACCESS, SHEET_BANS, SHEET_SETTINGS,
   ...CADS.map(cadSheet_), SHEET_BDAYS, SHEET_DEVICES, SHEET_EVENTS].forEach((name) => {
    const sh = site.getSheetByName(name);
    if (!sh) return;
    site.setActiveSheet(sh);
    site.moveActiveSheet(pos++);
  });
  const first = site.getSheetByName(SHEET_PEOPLE);
  if (first) site.setActiveSheet(first);
}
function banLast_(sh) {
  const n = sh.getLastRow();
  if (n < 2) return 1;
  const v = sh.getRange(2, 1, n - 1, 1).getValues();
  let i = v.length;
  while (i > 0 && !String(v[i - 1][0]).trim()) i--;
  return i + 1;
}
// Діючі бани: [{ k: ключ, n: nameKey_, what }]. «До» без часу — до кінця того дня.
function bans_() {
  return cached_("bans", () => {
    const sh = siteSheet_(SHEET_BANS), out = [], now = Date.now();
    if (!sh || sh.getLastRow() < 2) return out;
    sh.getRange(2, 1, sh.getLastRow() - 1, BAN_HEADERS.length).getValues().forEach((r) => {
      const who = String(r[B_WHO - 1]).trim();
      if (!who) return;
      const from = r[B_FROM - 1], until = r[B_UNTIL - 1];
      if (from instanceof Date && from.getTime() > now) return;
      if (until instanceof Date) {
        const end = new Date(until.getTime());
        if (!end.getHours() && !end.getMinutes()) end.setHours(23, 59, 59);
        if (end.getTime() < now) return;
      }
      let what = String(r[B_WHAT - 1]).trim();
      if (!what || what === BLOCK_SITE) what = BAN_ALL;
      if (what === BLOCK_BOOKS) what = "Бібліотека";
      out.push({ k: who.toLowerCase(), n: nameKey_(who), what });
    });
    return out;
  });
}
// Що забанено для ключів (ім'я людини й коди пристроїв)
function bansFor_(name, devs) {
  const nk = name ? nameKey_(name) : "", keys = (devs || []).filter(Boolean).map((d) => String(d).toLowerCase());
  const out = [];
  bans_().forEach((b) => {
    if ((nk && (b.n === nk || b.k === String(name).trim().toLowerCase())) || keys.indexOf(b.k) >= 0) { if (out.indexOf(b.what) < 0) out.push(b.what); }
  });
  return out;
}
// Що заблоковано для пристрою: "" — нічого, BLOCK_SITE — увесь сайт, BLOCK_BOOKS — бібліотека
function blockOf_(dev) {
  if (!dev) return "";
  const w = bansFor_("", [dev]);
  return w.indexOf(BAN_ALL) >= 0 ? BLOCK_SITE : w.indexOf("Бібліотека") >= 0 ? BLOCK_BOOKS : "";
}
// Які розділи сховати для відвідувача (гостям — ще й розділи лише для своїх)
function hiddenFor_(who, dev) {
  if (who && who.ok) return (who.hide || []).filter((x) => x !== BAN_ALL);
  return MEMBER_SECTIONS.concat(bansFor_("", [dev]).filter((x) => x !== BAN_ALL && MEMBER_SECTIONS.indexOf(x) < 0));
}
const isHidden_ = (who, section) => !who || !who.ok || (who.hide || []).indexOf(section) >= 0;
const HIDDEN_ = { ok: false, hidden: true, error: "Сторінку не знайдено" };

// ============================================================================
// Запити доступу (вхід без посилання)
// ============================================================================
const A_CHECK = 10;                                // «Перевірка» — підказка адміністратору
// Що адмін має знати про запит: чи вже входила ця людина й з якого пристрою
function accessCheck_(known, name) {
  if (!known) return "Людини немає в «Людях» — після підтвердження її буде додано студентом";
  const mine = devices_().rows.filter((x) => x.name === known.name);
  const pend = accessRows_().rows.filter((r) => String(r[2]).trim() === name && !String(r[7]).trim()).length;
  const parts = [];
  if (mine.length) {
    const last = mine.map((x) => (x.seen instanceof Date ? x.seen.getTime() : 0)).reduce((a, b) => Math.max(a, b), 0);
    parts.push("⚠️ У цієї людини вже " + mine.length + " пристр. (" + mine.map((x) => x.type).join(", ") + ")" +
      (last ? ", востаннє на сайті " + stamp_(new Date(last), "dd.MM HH:mm") : "") + ". Перепитай особисто, чи це справді вона.");
  } else parts.push("Ще жодного входу. Перепитай особисто, чи це справді вона.");
  if (pend) parts.push("⚠️ Ще " + pend + " відкр. запит(и) на це ім'я з інших пристроїв.");
  return parts.join(" ");
}

function accessRows_() {
  const ac = siteSheet_(SHEET_ACCESS);
  if (!ac || ac.getLastRow() < 2) return { sheet: ac, rows: [] };
  return { sheet: ac, rows: ac.getRange(2, 1, ac.getLastRow() - 1, 9).getValues() };
}

// Рішення адміністратора в «Запитах доступу». Підтвердження додає пристрій навіть понад ліміт.
function processAccess_() {
  const { sheet, rows } = accessRows_();
  if (!sheet) return;
  rows.forEach((r, i) => {
    const decision = String(r[6]).trim(), status = String(r[7]).trim(), name = String(r[2]).trim();
    if (status === ACC_DONE || status === ACC_REJ || !name) return;
    if (decision === ACC_NO) {
      sheet.getRange(i + 2, 8).setValue(ACC_REJ);
      logEvent_("Доступ відхилено", "", name, r[4], r[5], "");
      return;
    }
    if (decision !== ACC_YES) return;
    let ppl = people_(), rec = ppl.byName[name];
    if (rec && rec.role === ROLE_LEFT) {
      sheet.getRange(i + 2, 8).setValue(ACC_REJ);
      logEvent_("Доступ відхилено", "", name, r[4], r[5], "людина пішла з УАЛ");
      return;
    }
    if (rec && linkOnly_(rec.role)) {             // ментори, керівник і адміни — лише за особистим посиланням
      sheet.getRange(i + 2, 8).setValue(ACC_REJ);
      logEvent_("Доступ відхилено", "", name, r[4], r[5], rec.role + " входить лише за особистим посиланням");
      return;
    }
    if (!rec) {                                     // нова людина — дописуємо в «Люди» студентом
      ppl.sheet.getRange(lastPersonRow_(ppl.sheet) + 1, 1, 1, P_OLD).setValues([[safe_(name), ROLE_STUDENT, true, false, "", "", "", "", "", false, newToken_(), ""]]);
      ensurePeople_();
      ppl = people_(); rec = ppl.byName[name];
      if (!rec) { logEvent_("Помилка", "", name, r[4], r[5], "запит доступу: людину не вдалося додати в «Люди»"); return; }
    } else if (!rec.access) {
      ppl.sheet.getRange(rec.row, P_ACCESS).setValue(true);
      dropCache_(["people"]);
    }
    const session = addDevice_(rec, String(r[4]).trim(), String(r[5]).trim() === PHONE ? PHONE : LAPTOP, "", "підтверджений запит доступу");
    sheet.getRange(i + 2, 8, 1, 2).setValues([[ACC_DONE, session]]);
    logEvent_("Доступ підтверджено", "", name, r[4], r[5], "");
  });
  journalNames_();
}

// ============================================================================
// F4 — заявки на вільний день
// ============================================================================
const dayKey_ = (d) => stamp_(d, "yyyy-MM-dd");
function parseDay_(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return isNaN(d) ? null : d;
}

// Заявки читаємо з таблиці F4 раз на запит (memo_) і тримаємо в кеші: відкривати іншу таблицю — повільно.
// Після кожного запису — f4Changed_() (rebuildF4_ робить це сам).
function f4Changed_() { delete memo_.f4rows; try { cache_().removeAll(["f4rows"]); } catch (e) {} edgeDirty_(); }
function f4Rows_() {
  if (!memo_.f4rows) {
    const raw = cached_("f4rows", () => {
      const ss = f4_();
      const q = ss && ss.getSheetByName(SHEET_F4);
      if (!q || q.getLastRow() < 2) return [];
      return q.getRange(2, 1, q.getLastRow() - 1, F_PROOF).getValues().map((r) => r.map((v) => (v instanceof Date ? { t: v.getTime() } : v)));
    });
    memo_.f4rows = raw.map((r) => r.map((v) => (v && typeof v === "object" && v.t ? new Date(v.t) : v)))
    .map((r, i) => ({ row: i + 2, id: String(r[F_ID - 1]), at: r[F_AT - 1], name: String(r[F_NAME - 1]).trim(), date: r[F_DATE - 1], reason: String(r[F_REASON - 1]),
                      status: [F4_YES, F4_NO, F4_CANCEL].indexOf(String(r[F_STATUS - 1]).trim()) >= 0 ? String(r[F_STATUS - 1]).trim() : F4_WAIT,
                      comment: String(r[F_COMMENT - 1] || ""), report: String(r[F_REPORT - 1] || ""), reportAt: r[F_REPORT_AT - 1],
                      proof: String(r[F_PROOF - 1] || "").split("\n").map((x) => x.trim()).filter((x) => x && x.indexOf("🗑") !== 0) }))
    .filter((r) => r.name && r.date instanceof Date);
  }
  return memo_.f4rows.slice();
}
const isTestF4_ = (r) => /^ТЕСТ(\s|·|$)/.test(String(r.comment).trim().toUpperCase()) || r.name === TEST_ACCOUNT;

// Розклад для сайту: дозволені й ті, що на розгляді, з понеділка поточного тижня; без причин і коментарів.
// Тестові заявки — лише поки F4 у режимі тестування (як було в публічній таблиці).
function f4cal_() {
  const now = new Date(), mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12);
  const from = dayKey_(mon), test = f4Test_(), days = {};
  f4Rows_().forEach((r) => {
    if (r.status !== F4_YES && r.status !== F4_WAIT) return;
    if (!test && isTestF4_(r)) return;
    const k = dayKey_(r.date);
    if (k < from) return;
    (days[k] = days[k] || []).push({ n: r.name, s: r.status === F4_YES ? "yes" : "wait" });
  });
  Object.keys(days).forEach((k) => days[k].sort((a, b) => (a.s === b.s ? 0 : a.s === "yes" ? -1 : 1) || a.n.localeCompare(b.n, "uk")));
  return { today: dayKey_(now), from, last: dayKey_(f4LastDay_()), max: F4_PER_DAY, days, closed: f4Closed_() };
}

// Причини зі списку (аркуш «Причини» в приватній таблиці F4)
function f4Reasons_() {
  const sh = f4_() && f4_().getSheetByName(SHEET_F4_REASONS);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map((r) => String(r[0]).trim())
    .filter((v, i, a) => v && v !== F4_OTHER && a.indexOf(v) === i).slice(0, 50);
}

// Останній день, на який можна подати F4: 1 липня поточного навчального року
function f4LastDay_() {
  const t = new Date(), y = t.getMonth() > 6 || (t.getMonth() === 6 && t.getDate() > 1) ? t.getFullYear() + 1 : t.getFullYear();
  return new Date(y, 6, 1, 12);
}
// Аркуш «Заборонені дні»: З · По (необов'язково) · Чому. Створюється сам, якщо його ще немає.
function f4ClosedSheet_() {
  const ss = f4_();
  if (!ss) return null;
  let sh = ss.getSheetByName(SHEET_F4_CLOSED);
  if (!sh) {
    sh = ss.insertSheet(SHEET_F4_CLOSED);
    bold_(sh, ["З", "По (необов'язково)", "Чому (бачать студенти)"]);
    sh.setFrozenRows(1);
    sh.getRange("A2:B").setNumberFormat("dd.MM.yyyy (ddd)")
      .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).setHelpText("Обери дату").build());
    sh.setColumnWidth(1, 160);
    sh.setColumnWidth(2, 170);
    sh.setColumnWidth(3, 420);
    sh.getRange(1, 5).setValue("Один день — заповни лише «З». Кілька днів поспіль — «З» і «По». На ці дні подати F4 на сайті не можна; " +
      "студенти бачать дати й причину. Уже подані заявки на ці дні не змінюються — вирішуй їх як завжди.").setWrap(true);
    sh.setColumnWidth(5, 420);
  }
  return sh;
}
// Актуальні (сьогодні й далі) заборонені проміжки: [{ from, to, why }], дати — "yyyy-MM-dd"
function f4Closed_() {
  const sh = f4ClosedSheet_();
  if (!sh || sh.getLastRow() < 2) return [];
  const today = dayKey_(new Date());
  return sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues()
    .filter((r) => r[0] instanceof Date)
    .map((r) => {
      const from = dayKey_(r[0]), to = r[1] instanceof Date && dayKey_(r[1]) > from ? dayKey_(r[1]) : from;
      return { from, to, why: String(r[2] || "").trim().slice(0, 200) };
    })
    .filter((x) => x.to >= today)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

// Перший вільний рядок «Запитів» (якщо рядки почистили вручну — пишемо в них, а не в кінець)
function f4FreeRow_(q) {
  const last = q.getLastRow();
  if (last >= 2) {
    const v = q.getRange(2, F_NAME, last - 1, 2).getValues();
    for (let i = 0; i < v.length; i++) if (!String(v[i][0]).trim() && !String(v[i][1]).trim()) return i + 2;
  }
  return last + 1;
}

// ---------------------------------------------------------------------------
// Бан F4. Зберігається в «Людях» (☐ Бан F4 + «Бан F4 до»); у приватній F4 — дзеркало «Бани F4».
// ---------------------------------------------------------------------------
function f4BanInfo_(name, rows) {
  const rec = people_().byName[name], rep = f4ReportBan_(name, rows);
  const man = rec && rec.f4ban ? { until: rec.f4banUntil, why: "manual" } : null;
  // діє той бан, що довший (ручний «до зняття» — найдовший)
  const b = !man ? rep : !rep ? man : !man.until ? man : rep.until > man.until ? rep : man;
  if (!b) return null;
  return b.until ? { until: b.until.toISOString(), untilText: stamp_(b.until, "dd.MM о HH:mm"), why: b.why, day: b.day || "" }
                 : { until: "", untilText: "", why: b.why };
}
// Бан за відсутній звіт: { until, why: "report", day: "yyyy-MM-dd" } або null
const f4Days_ = (a, b) => Math.round((parseDay_(a) - parseDay_(b)) / 864e5);
function f4ReportBan_(name, rows) {
  const test = f4Test_(), now = Date.now();
  let best = null;
  (rows || f4Rows_()).forEach((r) => {
    if (r.name !== name || (!test && isTestF4_(r)) || reportState_(r) !== "missed") return;
    const day = dayKey_(r.date);
    if (day < F4_REPORT_BAN_FROM) return;
    const until = new Date(r.date.getFullYear(), r.date.getMonth() + 1, r.date.getDate(), 0, 0, 0);
    if (until.getTime() > now && (!best || until > best.until)) best = { until, why: "report", day };
  });
  return best;
}
// Найближчий F4 цієї людини ближче ніж за F4_GAP_DAYS днів від key (той самий день не рахуємо — це «вже є заявка»)
function f4Near_(name, key, rows) {
  const test = f4Test_(), gap = f4Gap_();
  if (!gap) return null;
  return (rows || f4Rows_()).filter((r) => r.name === name && (r.status === F4_YES || r.status === F4_WAIT) && (test || !isTestF4_(r)))
    .map((r) => ({ day: dayKey_(r.date), status: r.status }))
    .filter((r) => r.day !== key && Math.abs(f4Days_(r.day, key)) <= gap)
    .sort((a, b) => Math.abs(f4Days_(a.day, key)) - Math.abs(f4Days_(b.day, key)))[0] || null;
}
function f4Ban_(name, why) {
  const rec = people_().byName[name], pp = siteSheet_(SHEET_PEOPLE);
  if (!rec || !pp) return;
  const until = new Date(Date.now() + F4_BAN_DAYS * 864e5);
  pp.getRange(rec.row, P_F4BAN, 1, 2).setValues([[true, until]]);
  dropCache_(["people"]);
  const from = JSON.parse(PROPS.getProperty("f4BanFrom") || "{}");
  from[name] = Date.now();                       // від цього моменту відмови рахуються заново
  PROPS.setProperty("f4BanFrom", JSON.stringify(from));
  logEvent_("F4: бан", "", name, "", "", why + " · до " + stamp_(until, "dd.MM HH:mm"));
  writeBans_();
}
function f4Unban_(name, why) {
  const rec = people_().byName[name], pp = siteSheet_(SHEET_PEOPLE);
  if (!rec || !pp) return;
  pp.getRange(rec.row, P_F4BAN, 1, 2).setValues([[false, ""]]);
  // бан за відсутній звіт: дописуємо в «Звіт за день» позначку — такий F4 більше не рахується пропущеним
  const q = f4_() && f4_().getSheetByName(SHEET_F4), test = f4Test_();
  if (q) f4Rows_().forEach((r) => {
    if (r.name === name && reportState_(r) === "missed" && (test || !isTestF4_(r))) q.getRange(r.row, F_REPORT).setValue(F4_REPORT_FORGIVEN + " " + stamp_(new Date(), "dd.MM"));
  });
  f4Changed_();
  dropCache_(["people"]);
  logEvent_("F4: бан знято", "", name, "", "", why);
}
// 3 відхилені заявки, подані за один день (спам) → бан. Відмови в різні дні не складаються.
function autoBanF4_(rows) {
  const test = f4Test_(), from = JSON.parse(PROPS.getProperty("f4BanFrom") || "{}"), ppl = people_(), cnt = {};
  rows.forEach((r) => {
    if (r.status !== F4_NO || (!test && isTestF4_(r))) return;   // у робочому режимі тестові заявки не рахуємо
    const at = r.at instanceof Date ? r.at : r.date;
    if (from[r.name] && at.getTime() <= from[r.name]) return;    // після бану рахуємо заново
    const k = r.name + "|" + dayKey_(at);
    cnt[k] = (cnt[k] || 0) + 1;
  });
  const done = {};
  Object.keys(cnt).forEach((k) => {
    const name = k.split("|")[0], rec = ppl.byName[name];
    if (cnt[k] < F4_BAN_AFTER || done[name] || !rec || rec.f4ban) return;
    done[name] = true;
    f4Ban_(name, F4_BAN_AFTER + " відхилені заявки за один день");
  });
}
// Прострочені бани: знімаємо галочку в «Людях»
function expireBans_() {
  const pp = siteSheet_(SHEET_PEOPLE), last = pp ? lastPersonRow_(pp) : 1;
  if (last < 2) return;
  const v = pp.getRange(2, P_F4BAN, last - 1, 2).getValues();
  let changed = false;
  v.forEach((r, i) => {
    if (r[0] === true && r[1] instanceof Date && r[1].getTime() <= Date.now()) {
      pp.getRange(i + 2, P_F4BAN, 1, 2).setValues([[false, ""]]); changed = true;
    }
  });
  if (changed) { dropCache_(["people"]); writeBans_(); }
}
// «Бани F4» у приватній таблиці: хто зараз не може подавати + галочка «Зняти бан»
function writeBans_() {
  const ss = f4_();
  if (!ss) return;
  let sh = ss.getSheetByName(SHEET_F4_BANS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_F4_BANS);
    bold_(sh, ["Ім'я", "Бан до", "Зняти бан"]);
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 220); sh.setColumnWidth(2, 150);
    sh.getRange(1, 5).setValue("Бан ставиться сам, якщо за один день відхилили " + F4_BAN_AFTER + " заявки людини (на " + F4_BAN_DAYS + " дні), або вручну: галочка «Бан 3 дні» в «Запитах» чи «Бан F4» у «Людях».");
  }
  sh.getRange(1, 5).setValue("Бан ставиться сам: якщо за один день відхилили " + F4_BAN_AFTER + " заявки людини (на " + F4_BAN_DAYS + " дні) " +
    "або якщо за дозволений F4 немає звіту (на місяць від дати F4). Вручну — галочка «Бан 3 дні» в «Запитах» чи «Бан F4» у «Людях». " +
    "«Зняти бан» знімає обидва; за пропущений звіт у «Звіт за день» допишеться, що бан знято.").setWrap(true);
  const ppl = people_(), rows = f4Rows_(), list = [];
  ppl.list.concat(ppl.left).forEach((n) => {
    const b = f4BanInfo_(n, rows);
    if (b) list.push([n, (b.until ? stamp_(new Date(b.until), "dd.MM.yyyy HH:mm") : "до зняття") + (b.why === "report" ? " · немає звіту за F4 " + stamp_(parseDay_(b.day), "dd.MM") : ""), false]);
  });
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 3).clearContent().removeCheckboxes();
  if (list.length) { sh.getRange(2, 1, list.length, 3).setValues(list); sh.getRange(2, 3, list.length, 1).insertCheckboxes(); }
}

// Папка для підтверджень (на Диску власника скрипта); доступ — як у приватної таблиці F4 (syncProofAccess_)
function proofFolder_() {
  const id = PROPS.getProperty("f4ProofFolder");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(PROOF_FOLDER);
  PROPS.setProperty("f4ProofFolder", f.getId());
  return f;
}
// Доступ до папки з підтвердженнями = доступ до приватної таблиці «УАЛ · F4» (лише перегляд).
// Додали людину до таблиці — бачить файли; прибрали — доступ до папки теж знімається.
function syncProofAccess_() {
  const ss = f4_(), id = PROPS.getProperty("f4ProofFolder");
  if (!ss || !id) return;
  try {
    const folder = DriveApp.getFolderById(id), file = DriveApp.getFileById(ss.getId());
    const owner = (file.getOwner() && file.getOwner().getEmail() || "").toLowerCase();
    const want = {};
    file.getEditors().concat(file.getViewers()).forEach((u) => { const e = (u.getEmail() || "").toLowerCase(); if (e && e !== owner) want[e] = true; });
    const have = {};
    folder.getViewers().concat(folder.getEditors()).forEach((u) => { const e = (u.getEmail() || "").toLowerCase(); if (e) have[e] = true; });
    const add = Object.keys(want).filter((e) => !have[e]);
    if (add.length) folder.addViewers(add);
    folder.getViewers().forEach((u) => { const e = (u.getEmail() || "").toLowerCase(); if (e && !want[e]) folder.removeViewer(e); });
  } catch (e) { Logger.log("Доступ до папки підтверджень: " + e); }
}
// Щоночі: файли старші за 14 днів — у кошик Диска (звідти ще 30 днів можна відновити),
// у «Запитах» їхні рядки замінюємо позначкою «🗑 файли видалено автоматично».
function cleanupProofs_() {
  const id = PROPS.getProperty("f4ProofFolder"), q = f4_() && f4_().getSheetByName(SHEET_F4);
  if (!id || !q) return;
  const limit = Date.now() - PROOF_KEEP_DAYS * 864e5, gone = {};
  try {
    const it = DriveApp.getFolderById(id).getFiles();
    while (it.hasNext()) { const f = it.next(); if (f.getDateCreated().getTime() < limit) { gone[f.getId()] = true; f.setTrashed(true); } }
  } catch (e) { Logger.log("Очищення підтверджень: " + e); return; }
  if (!Object.keys(gone).length || q.getLastRow() < 2) return;
  for (let row = 2; row <= q.getLastRow(); row++) {
    const cell = q.getRange(row, F_PROOF), items = linkLines_(cell);
    if (!items.length) continue;
    const keep = items.filter((x) => { const fid = (String(x.url).match(/[-\w]{25,}/) || [])[0]; return !(fid && gone[fid]) && x.label.indexOf("🗑") !== 0; });
    if (keep.length === items.length) continue;
    writeLinkLines_(cell, keep.concat([{ label: PROOF_GONE, url: "" }]));
  }
  logEvent_("F4: старі файли видалено", "", "", "", "", Object.keys(gone).length + " файл(ів), старших за " + PROOF_KEEP_DAYS + " днів");
}
// Клітинка «Підтвердження»: рядки «📎 назва», кожен — посилання на файл
const fileIdOf_ = (url) => (String(url || "").match(/[-\w]{25,}/) || [])[0] || "";
function linkLines_(cell) { return richLines_(cell.getRichTextValue(), cell.getValue()); }
function richLines_(rich, plain) {
  const text = rich ? rich.getText() : String(plain || "");
  if (!text) return [];
  const urlAt = [];                                   // для кожного символу — його посилання
  if (rich) { let pos = 0; rich.getRuns().forEach((run) => { const t = run.getText(), u = run.getLinkUrl(); for (let i = 0; i < t.length; i++) urlAt[pos + i] = u; pos += t.length; }); }
  let pos = 0;
  return text.split("\n").map((label) => { const u = urlAt[pos] || ""; pos += label.length + 1; return { label, url: u }; }).filter((x) => x.label.trim());
}
function writeLinkLines_(cell, items) {
  if (!items.length) return cell.setValue("");
  const text = items.map((x) => x.label).join("\n"), b = SpreadsheetApp.newRichTextValue().setText(text);
  let pos = 0;
  items.forEach((x) => { if (x.url) b.setLinkUrl(pos, pos + x.label.length, x.url); pos += x.label.length + 1; });
  cell.setRichTextValue(b.build());
}
const addLinkLine_ = (cell, label, url) => writeLinkLines_(cell, linkLines_(cell).concat([{ label, url }]));

// До коли можна скасувати: на розгляді — до кінця дня F4; дозволену — до 22:00 попереднього дня; інакше — null
function cancelUntil_(r) {
  if (r.status !== F4_WAIT && r.status !== F4_YES) return null;
  const d = r.date, until = r.status === F4_YES
    ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, F4_CANCEL_HOUR, 0, 0)
    : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
  return Date.now() < until.getTime() ? until : null;
}

// Звіт за день: з дня F4 до 23:59 наступного дня
const nextDayKey_ = (d) => dayKey_(new Date(d.getTime() + 864e5));
function reportState_(r) {
  if (r.status !== F4_YES) return "";
  const today = dayKey_(new Date()), day = dayKey_(r.date), last = nextDayKey_(r.date);
  if (today < day) return "soon";
  if (today <= last) return "open";
  return r.report ? "closed" : "missed";
}

// «Звіт: дедлайн / бан» у «Запитах» — щоб ментори бачили, хто пропустив звіт і до коли в нього бан
function reportNote_(r, test) {
  if (r.status !== F4_YES) return ["", null];
  const st = reportState_(r), dl = stamp_(parseDay_(nextDayKey_(r.date)), "dd.MM");
  if (st === "soon" || st === "open") return ["⏳ звіт до " + dl + " 23:59", null];
  if (st === "closed") return String(r.report).indexOf(F4_REPORT_FORGIVEN) === 0 ? ["🤝 звіту немає — бан знято ментором", "#eeeeee"] : ["✅ звіт є", null];
  if (!test && isTestF4_(r)) return ["⛔ звіту немає (тестова заявка — без бану)", null];
  if (dayKey_(r.date) < F4_REPORT_BAN_FROM) return ["⛔ звіту немає (до правила про бан)", null];
  const until = new Date(r.date.getFullYear(), r.date.getMonth() + 1, r.date.getDate(), 0, 0, 0);
  return until.getTime() > Date.now()
    ? ["⛔ дедлайн " + dl + " пропущено → бан F4 до " + stamp_(until, "dd.MM.yyyy"), "#fce8e6"]
    : ["⛔ дедлайн " + dl + " пропущено (бан до " + stamp_(until, "dd.MM.yyyy") + " минув)", null];
}

// Лічильник у «Запитах» і «Календар» приватної таблиці (розклад для студентів — на сайті, f4cal_)
function rebuildF4_() {
  f4Changed_();
  const rows = f4Rows_().sort((a, b) => a.date - b.date || String(a.name).localeCompare(b.name, "uk"));
  const write = (sh, data, width) => {
    if (!sh) return;
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, width).clearContent();
    if (data.length) {
      sh.getRange(2, 1, data.length, width).setValues(data);
      sh.getRange(2, 1, data.length, 1).setNumberFormat("dd.MM.yyyy (ddd)");
      if (width > 2) sh.getRange(2, 2, data.length, width - 1).setWrap(true).setVerticalAlignment("top");
    }
  };
  const pv = f4_();
  // «Інших схвалених F4» — скільки ще днів уже дозволили цій людині (без тестових заявок)
  const yes = {};
  rows.forEach((r) => { if (r.status === F4_YES && !isTestF4_(r)) yes[r.name] = (yes[r.name] || 0) + 1; });
  const others = (r) => (yes[r.name] || 0) - (r.status === F4_YES && !isTestF4_(r) ? 1 : 0);
  const q = pv && pv.getSheetByName(SHEET_F4);
  if (q && q.getLastRow() >= 2) {
    const byRow = {};
    rows.forEach((r) => { byRow[r.row] = others(r); });
    const n = q.getLastRow() - 1;
    q.getRange(2, F_COUNT, n, 1).setValues(Array.from({ length: n }, (_, i) => [byRow[i + 2] === undefined ? "" : byRow[i + 2]]));
    const test = f4Test_(), notes = {};
    rows.forEach((r) => { notes[r.row] = reportNote_(r, test); });
    const nv = Array.from({ length: n }, (_, i) => notes[i + 2] || ["", null]);
    q.getRange(2, F_STATE, n, 1).setValues(nv.map((x) => [x[0]])).setBackgrounds(nv.map((x) => [x[1]]));
  }
  if (q) refreshFilter_(q);
  if (q) {                                          // кнопка «Бан 3 дні» — галочки лише в рядках із заявками
    const lastRow = rows.reduce((m, r) => Math.max(m, r.row), 1);
    if (lastRow >= 2) q.getRange(2, F_BAN, lastRow - 1, 1).insertCheckboxes();
  }
  autoBanF4_(rows);
  if (pv) writeCal_(pv, rows.filter((r) => r.status !== F4_CANCEL), others);
  if (pv) try { writeStats_(pv, rows); } catch (e) { Logger.log("Статистика F4: " + e); }
}

// ============================================================================
// «Статистика» (приватна таблиця F4): підсумки за навчальний рік, лідерборд і пріоритет —
// кому давати F4 першим, коли на день заявок більше, ніж місць. Оновлюється разом із «Запитами».
// Бал = 100 − 8 за кожен дозволений F4 − 15 за кожен пропущений звіт (не прощений) − 2 за скасований
//       + до 10 за частку поданих звітів (хто ще не мав звітів — 5)
//       + до 15 за очікування: ½ бала за день від останнього F4 (хто ще не брав — 15; уже має майбутній — 0).
// Хто зараз у бані — внизу, без балу.
// ============================================================================
const SHEET_F4_STATS = "Статистика";
const PRIO_W = { yes: 8, missed: 15, cancel: 2, reports: 10, noReports: 5, waitMax: 15, waitPerDay: 0.5 };
function f4YearStart_() { return new Date(f4LastDay_().getFullYear() - 1, 7, 1, 0, 0, 0); }   // 1 серпня
function f4Stats_(rows) {
  const test = f4Test_(), from = f4YearStart_(), today = dayKey_(new Date()), ppl = people_();
  const mine = rows.filter((r) => r.date >= from && (test || !isTestF4_(r)));
  const P = {};
  const get = (n) => (P[n] = P[n] || { name: n, yes: 0, wait: 0, no: 0, cancel: 0, rep: 0, miss: 0, forgiven: 0, open: 0, last: "", next: "", waiting: [] });
  const student = (n) => { const rec = ppl.byName[n]; return !!rec && rec.role === ROLE_STUDENT && (test || n !== TEST_ACCOUNT); };
  ppl.list.forEach((n) => { if (student(n)) get(n); });   // лише студенти (ментори, адміни й ті, хто пішов, — ні)
  mine.forEach((r) => {
    if (!student(r.name)) return;
    const p = get(r.name), day = dayKey_(r.date);
    if (r.status === F4_WAIT) { p.wait++; if (day >= today) p.waiting.push(day); return; }
    if (r.status === F4_NO) { p.no++; return; }
    if (r.status === F4_CANCEL) { p.cancel++; return; }
    p.yes++;
    if (day <= today) { if (day > p.last) p.last = day; } else if (!p.next || day < p.next) p.next = day;
    const st = reportState_(r);
    if (st === "soon" || st === "open") p.open++;
    else if (st === "missed") p.miss++;
    else if (String(r.report).indexOf(F4_REPORT_FORGIVEN) === 0) p.forgiven++;
    else p.rep++;
  });
  const list = Object.keys(P).map((n) => {
    const p = P[n], done = p.rep + p.miss + p.forgiven, why = [];
    let score = 100;
    const add = (v, t) => { if (v) { score += v; why.push((v > 0 ? "+" : "−") + Math.abs(Math.round(v * 10) / 10) + " " + t); } };
    add(-PRIO_W.yes * p.yes, "за " + p.yes + " F4");
    add(-PRIO_W.missed * p.miss, "без звіту ×" + p.miss);
    add(-PRIO_W.cancel * p.cancel, "скасовано ×" + p.cancel);
    p.rate = done ? p.rep / done : null;
    add(done ? Math.round(PRIO_W.reports * p.rate) : PRIO_W.noReports, done ? "звіти " + Math.round(p.rate * 100) + "%" : "звітів ще не було");
    const waitDays = p.next ? 0 : p.last ? f4Days_(today, p.last) : null;
    add(p.next ? 0 : waitDays === null ? PRIO_W.waitMax : Math.min(PRIO_W.waitMax, Math.floor(waitDays * PRIO_W.waitPerDay)),
        p.next ? "" : waitDays === null ? "ще не брав(ла) F4" : waitDays + " дн. від останнього F4");
    if (p.next) why.push("уже має F4 " + stamp_(parseDay_(p.next), "dd.MM"));
    const ban = f4BanInfo_(n, rows);
    return Object.assign(p, { score: Math.round(score), why: why.join(" · "), ban, waitDays });
  });
  list.sort((a, b) => (!!a.ban - !!b.ban) || b.score - a.score || a.yes - b.yes || a.name.localeCompare(b.name, "uk"));
  const sum = { yes: 0, wait: 0, no: 0, cancel: 0, rep: 0, miss: 0, forgiven: 0, open: 0 };
  list.forEach((p) => Object.keys(sum).forEach((k) => { sum[k] += p[k]; }));
  return { from, list, sum };
}
function writeStats_(ss, rows) {
  // Розкладка: угорі впритул одна до одної три таблиці (A–M пріоритет, N–Q лідерборд, S–W наступні 3 дні, усе в межах A–Z),
  // кожна в рамці; під ними — пояснення і підсумки.
  const st = f4Stats_(rows), W = 26, P0 = 1, L0 = 14, D0 = 19;
  let sh = ss.getSheetByName(SHEET_F4_STATS);
  if (!sh) { sh = ss.insertSheet(SHEET_F4_STATS, 1); try { sh.setHiddenGridlines(true); } catch (e) {} }
  sh.clear();
  [[1, 36], [2, 200], [13, 340], [14, 40], [15, 190], [16, 40], [17, 70], [18, 16], [19, 64], [20, 190], [21, 50], [22, 110], [23, 70]]
    .forEach(([c, w]) => sh.setColumnWidth(c, w));
  sh.setColumnWidths(3, 10, 82);
  const grid = [];                                           // grid[r][c], 0-based
  const put = (r, c, vals) => { vals.forEach((v, j) => { (grid[r] = grid[r] || [])[c - 1 + j] = v; }); };
  const fmt = [];                                            // [r, c, nr, nc, fn] — застосувати після setValues
  const box = (r, c, nr, nc, head) => fmt.push([r, c, nr, nc, (g) => { try { g.setBorder(true, true, true, true, true, true, "#9e9e9e", null); } catch (e) {} }],
                                                [r, c, 1, nc, (g) => g.setFontWeight("bold").setBackground(head).setWrap(true).setVerticalAlignment("middle")]);
  const place = {}, nOk = st.list.filter((p) => !p.ban).length;
  st.list.forEach((p, i) => { place[p.name] = i + 1; });
  const tone = (p) => !p ? "#eeeeee" : p.ban ? "#f4c7c3" : place[p.name] <= nOk / 3 ? "#d9f0dd" : place[p.name] <= (2 * nOk) / 3 ? "#fff2c2" : "#fde0c5";

  // 1) Пріоритет — A1
  put(0, P0, ["№", "Студент (пріоритет: хто вище — тому першим)", "Бал", "Дозволено F4", "Звітів є", "Звітів немає", "Звіт чекає", "% звітів",
              "Відхилено", "Скасовано", "Останній F4", "На розгляді", "Чому такий бал"]);
  st.list.forEach((p, i) => put(i + 1, P0, [i + 1, p.name, p.ban ? "бан" : p.score, p.yes, p.rep, p.miss + p.forgiven, p.open,
    p.rate === null ? "—" : Math.round(p.rate * 100) + "%", p.no, p.cancel, p.last ? stamp_(parseDay_(p.last), "dd.MM") : "—",
    p.waiting.sort().map((d) => stamp_(parseDay_(d), "dd.MM")).join(", "),
    (p.ban ? "⛔ бан F4 " + (p.ban.untilText ? "до " + p.ban.untilText : "до зняття") + (p.ban.why === "report" ? " (немає звіту)" : "") + " · " : "") + p.why]));
  const n = st.list.length;
  box(1, P0, n + 1, 13, "#e8eaf6");
  if (n) {
    fmt.push([2, P0, n, 13, (g) => g.setBackgrounds(st.list.map((p) => Array(13).fill(p.ban ? "#fce8e6" : p.miss ? "#fff4e5" : null)))]);
    fmt.push([2, P0 + 2, n, 1, (g) => g.setFontWeight("bold")]);
    fmt.push([2, P0 + 12, n, 1, (g) => { g.setFontColor("#555555"); try { g.setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP); } catch (e) { g.setWrap(false); } }]);
  }

  // 2) Лідерборд — впритул праворуч (N–Q)
  const lead = st.list.filter((p) => p.yes > 0).slice().sort((a, b) => b.yes - a.yes || a.name.localeCompare(b.name, "uk"));
  const L = [["🏆", "Лідерборд: найбільше F4", "F4", "Звітів є"]];
  let pl = 0, prev = -1;
  lead.forEach((p, i) => { if (p.yes !== prev) { pl = i + 1; prev = p.yes; } L.push([pl === 1 ? "🥇" : pl === 2 ? "🥈" : pl === 3 ? "🥉" : pl, p.name, p.yes, p.rep + " з " + (p.rep + p.miss + p.forgiven)]); });
  if (L.length === 1) L.push(["", "Ще ніхто не брав F4", "", ""]);
  L.forEach((r, i) => put(i, L0, r));
  box(1, L0, L.length, 4, "#fff8e1");

  // 3) Наступні 3 дні — заявки, від найвищого пріоритету; колір — місце в пріоритеті
  const test = f4Test_(), WD = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"], now = new Date();
  const D = [["#", "Наступні 3 дні: заявки на F4", "Бал", "Статус", "F4 до цього"]], tones = [Array(5).fill(null)];
  const from = f4YearStart_(), yesBefore = (name, key) => rows.filter((x) => x.name === name && x.status === F4_YES && x.date >= from &&
    dayKey_(x.date) < key && (test || !isTestF4_(x))).length;
  for (let k = 1; k <= 3; k++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k, 12), key = dayKey_(d);
    const reqs = rows.filter((r) => r.status !== F4_CANCEL && dayKey_(r.date) === key && (test || !isTestF4_(r)))
      .sort((a, b) => (place[a.name] || 1e9) - (place[b.name] || 1e9) || a.name.localeCompare(b.name, "uk"));
    const yes = reqs.filter((r) => r.status === F4_YES).length;
    D.push([WD[d.getDay()] + " " + stamp_(d, "dd.MM"), "заявок: " + reqs.length + " · дозволено " + yes + " з " + F4_PER_DAY, "", "", ""]);
    tones.push(Array(5).fill("#e3f2fd"));
    if (!reqs.length) { D.push(["", "немає заявок", "", "", ""]); tones.push(Array(5).fill(null)); }
    reqs.forEach((r) => {
      const p = st.list[place[r.name] - 1];
      D.push([p ? place[r.name] : "—", r.name, p ? (p.ban ? "бан" : p.score) : "не студент", (CAL_ICON[r.status] || "") + " " + r.status, yesBefore(r.name, key)]);
      tones.push(Array(5).fill(tone(p)));
    });
  }
  D.forEach((r, i) => put(i, D0, r));
  box(1, D0, D.length, 5, "#e0f2f1");
  fmt.push([2, D0, D.length - 1, 5, (g) => g.setBackgrounds(tones.slice(1))]);
  D.forEach((r, i) => { if (i && tones[i][0] === "#e3f2fd") fmt.push([i + 1, D0, 1, 5, (g) => g.setFontWeight("bold")]); });

  // 4) Під таблицями: пояснення, далі підсумки
  let r0 = Math.max(n + 1, L.length, D.length) + 2;
  const s = st.sum, done = s.rep + s.miss + s.forgiven, pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "—");
  const notes = [
    "Статистика F4 — навчальний рік з " + stamp_(st.from, "dd.MM.yyyy") + " · оновлено " + stamp_(new Date(), "dd.MM HH:mm") + " (сама — при кожній зміні в «Запитах» і щоночі)",
    "Пріоритет (ліворуч): коли на день заявок більше, ніж " + F4_PER_DAY + " місця, F4 першим отримує той, хто вище. Лише студенти; рахується навчальний рік з 1 серпня.",
    "Як рахується бал: 100 − " + PRIO_W.yes + " за кожен дозволений F4 − " + PRIO_W.missed + " за кожен пропущений звіт (прощений — без штрафу) − " + PRIO_W.cancel +
      " за скасований + до " + PRIO_W.reports + " за частку поданих звітів (хто ще не мав звітів — " + PRIO_W.noReports + ") + до " + PRIO_W.waitMax +
      " за очікування (½ бала за день від останнього F4; хто ще не брав — " + PRIO_W.waitMax + "; хто вже має майбутній F4 — 0). Відхилені заявки на бал не впливають.",
    "Кольори в пріоритеті: червоний — зараз бан F4 (стоїть унизу, без балу); помаранчевий — колись не подав(ла) звіт. Колонка «Чому такий бал» — з чого склався бал (повністю видно, якщо клацнути клітинку).",
    "Лідерборд (посередині): хто скільки F4 узяв (дозволених) і скільки звітів подав із тих, що вже мали бути.",
    "Наступні 3 дні (праворуч): усі заявки на завтра й два дні після, від найвищого пріоритету; # — місце в пріоритеті; «F4 до цього» — скільки дозволених F4 людина мала цього навчального року до того дня. Колір: зелений — верхня третина, жовтий — середня, помаранчевий — нижня, червоний — бан, сірий — не студент.",
    "Аркуш перезаписується повністю — правити тут нічого не треба: рішення приймай у «Календарі» чи «Запитах».",
  ];
  put(r0 - 1, 1, ["ℹ️ Як читати цю сторінку"]); fmt.push([r0, 1, 1, 1, (g) => g.setFontWeight("bold").setFontSize(12)]);
  notes.forEach((t, i) => put(r0 + i, 2, [t]));
  fmt.push([r0 + 1, 2, notes.length, 1, (g) => g.setFontColor("#555555")]);
  r0 += notes.length + 2;
  const S = [
    ["Заявок усього", s.yes + s.wait + s.no + s.cancel, ""], ["✅ Дозволено", s.yes, ""], ["⏳ На розгляді", s.wait, ""], ["❌ Відхилено", s.no, ""],
    ["↩️ Скасовано", s.cancel, ""], ["📝 Звітів подано", s.rep, pct(s.rep, done)],
    ["⛔ Звітів немає", s.miss + s.forgiven, s.forgiven ? "з них прощено: " + s.forgiven : ""], ["⏳ Звіт ще можна подати", s.open, ""],
  ];
  put(r0 - 1, 1, ["📊 Підсумки за рік"]); fmt.push([r0, 1, 1, 1, (g) => g.setFontWeight("bold").setFontSize(12)]);
  S.forEach((r, i) => put(r0 + i, 2, r));
  box(r0 + 1, 2, S.length, 3, null);
  fmt.push([r0 + 1, 2, S.length, 1, (g) => g.setFontWeight("bold").setBackground(null)]);

  const H = grid.length, out = [];
  for (let i = 0; i < H; i++) { const r = grid[i] || []; out.push(Array.from({ length: W }, (_, j) => (r[j] === undefined ? "" : r[j]))); }
  sh.getRange(1, 1, H, W).setValues(out);
  fmt.forEach(([r, c, nr, nc, fn]) => fn(sh.getRange(r, c, nr, nc)));
  sh.getRange(1, 1, H, 23).setVerticalAlignment("middle");
  sh.setFrozenRows(1);
}

// «Календар»: тиждень — рядок дат і під ним по рядку на кожну заявку; Пн…Нд у колонках.
// Вікно: поточний тиждень + 4 наступні; щоночі зсувається само (тригер onF4Daily).
// others — лише для приватної таблиці: там кожна заявка — випадний список ⏳/✅/❌,
// вибір одразу записується в «Запити» (onF4Edit → calDecide_). ID заявок — на схованому аркуші.
const CAL_ICON = { [F4_YES]: "✅", [F4_WAIT]: "⏳", [F4_NO]: "❌" };
const CAL_BY_ICON = { "✅": F4_YES, "⏳": F4_WAIT, "❌": F4_NO };
const CAL_ORDER = { [F4_YES]: 0, [F4_WAIT]: 1, [F4_NO]: 2 };
const CAL_MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
const SHEET_F4_CAL_IDS = "Календар · ID";
function writeCal_(ss, rows, others) {
  let sh = ss.getSheetByName(SHEET_F4_CAL);
  if (!sh) {
    sh = ss.insertSheet(SHEET_F4_CAL, 0);
    sh.setFrozenRows(2);
    try { sh.setHiddenGridlines(true); } catch (e) {}
  }
  let ids = null;
  if (others) {
    ids = ss.getSheetByName(SHEET_F4_CAL_IDS);
    if (!ids) { ids = ss.insertSheet(SHEET_F4_CAL_IDS); ids.hideSheet(); }
  }
  const now = new Date(), today = dayKey_(now);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 7 * CAL_WEEKS_BACK);
  const byDay = {};
  rows.forEach((r) => { const k = dayKey_(r.date); (byDay[k] = byDay[k] || []).push(r); });

  const W = 7, val = [], bg = [], fc = [], fw = [], idv = [], dvs = [], notes = [], heights = [];
  const fill = (x) => Array(W).fill(x);
  const row = (v, b, c, w, h, id, dv, nt) => { val.push(v); bg.push(b); fc.push(c); fw.push(w); heights.push(h); idv.push(id || fill("")); dvs.push(dv || fill(null)); notes.push(nt || fill("")); };
  // примітка до клітинки (лише приватний): причина, коментар, звіт — видно при наведенні
  const note = (r) => [r.reason && "Причина: " + r.reason, r.at instanceof Date && "Подано: " + stamp_(r.at, "dd.MM HH:mm"),
    r.comment && "Коментар: " + r.comment,
    r.proof.length && "Підтвердження (" + r.proof.length + "): " + r.proof.join(", ") + " — посилання в «Запитах»",
    r.status === F4_YES && (r.report ? "Звіт" + (r.reportAt instanceof Date ? " (" + stamp_(r.reportAt, "dd.MM HH:mm") + ")" : "") + ": " + r.report : "Звіту ще немає")]
    .filter(Boolean).join("\n\n");
  const label = (r) => CAL_ICON[r.status] + " " + r.name + (others && others(r) ? " (" + others(r) + ")" : "") + (others && isTestF4_(r) ? " · тест" : "");
  row(["F4 · календар", others ? "✅ / ❌ у клітинці → рішення в «Запити»  ·  наведи на клітинку — причина і звіт  ·  (2) — скільки F4 уже дозволили" : "✅ дозволено  ·  ⏳ на розгляді",
       "", "", "", "", "оновлено " + stamp_(now, "dd.MM HH:mm")], fill("#ffffff"), ["#1f2a44", "#6b7280", "#000000", "#000000", "#000000", "#000000", "#9ca3af"],
      ["bold", "normal", "normal", "normal", "normal", "normal", "normal"], 36);
  row(["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"], fill("#1f2a44"), fill("#ffffff"), fill("bold"), 32);
  for (let w = 0; w < CAL_WEEKS; w++) {
    const days = [];
    for (let i = 0; i < W; i++) {
      const d = new Date(start.getTime()); d.setDate(start.getDate() + w * 7 + i);
      const k = dayKey_(d);
      days.push({ d, k, past: k < today, today: k === today, weekend: i >= 5,
                  list: (byDay[k] || []).slice().sort((a, b) => CAL_ORDER[a.status] - CAL_ORDER[b.status] || a.name.localeCompare(b.name, "uk")) });
    }
    row(days.map((x) => x.d.getDate() + (x.d.getDate() === 1 || (w === 0 && x === days[0]) ? " " + CAL_MONTHS[x.d.getMonth()] : "") + (x.today ? " · сьогодні" : "") + (x.list.length ? "   👥 " + x.list.length : "")),
        days.map((x) => (x.today ? "#2f6fed" : x.past ? "#f1f2f4" : x.weekend ? "#f6f1ff" : "#eef3ff")),
        days.map((x) => (x.today ? "#ffffff" : x.past ? "#9ca3af" : "#1f2a44")),
        days.map((x) => (x.today ? "bold" : "normal")), 34);
    const lines = Math.max(1, ...days.map((x) => x.list.length));
    for (let j = 0; j < lines; j++) {
      row(days.map((x) => (x.list[j] ? label(x.list[j]) : "")),
          days.map((x) => (!x.list[j] ? "#ffffff" : x.list[j].status === F4_YES ? "#e2f5ea" : x.list[j].status === F4_NO ? "#fde8ec" : "#fff4d6")),
          days.map((x) => (x.past ? "#8b8f98" : "#1f2a44")), fill("normal"), j === lines - 1 ? 48 : 34,
          days.map((x) => (x.list[j] ? x.list[j].id : "")),
          days.map((x) => (others && x.list[j] ? SpreadsheetApp.newDataValidation().requireValueInList([F4_WAIT, F4_YES, F4_NO].map((st) => label(Object.assign({}, x.list[j], { status: st }))), true).setAllowInvalid(false).build() : null)),
          days.map((x) => (others && x.list[j] ? note(x.list[j]) : "")));
    }
  }
  const H = val.length;
  const all = sh.getRange(1, 1, Math.max(H, sh.getMaxRows()), W);
  all.clear(); all.clearDataValidations(); all.clearNote();
  sh.setColumnWidths(1, W, 215);
  sh.getRange(1, 1, H, W).setNumberFormat("@").setValues(val).setBackgrounds(bg).setFontColors(fc).setFontWeights(fw).setHorizontalAlignment("left");
  sh.getRange(1, W).setHorizontalAlignment("right");
  sh.getRange(3, 1, H - 2, W).setVerticalAlignment("middle").setWrap(true)
    .setBorder(true, true, true, true, true, false, "#d7dbe3", SpreadsheetApp.BorderStyle.SOLID);
  sh.getRange(1, 1, 1, W).setWrap(false);
  if (others) sh.getRange(1, 1, H, W).setDataValidations(dvs).setNotes(notes);
  heights.forEach((h, i) => sh.setRowHeight(i + 1, h));
  if (ids) {
    const ia = ids.getRange(1, 1, Math.max(H, ids.getMaxRows()), W);
    ia.clearContent();
    ids.getRange(1, 1, H, W).setValues(idv);
  }
}

// Приватний «Календар»: у клітинці обрали ✅/⏳/❌ — переносимо рішення в «Запити»
function calDecide_(range) {
  const ss = range.getSheet().getParent(), ids = ss.getSheetByName(SHEET_F4_CAL_IDS), q = ss.getSheetByName(SHEET_F4);
  if (!ids || !q || q.getLastRow() < 2) return;
  const vals = range.getValues(), idv = ids.getRange(range.getRow(), range.getColumn(), range.getNumRows(), range.getNumColumns()).getValues();
  const qIds = q.getRange(2, F_ID, q.getLastRow() - 1, 1).getValues().map((r) => String(r[0]));
  vals.forEach((rv, i) => rv.forEach((v, j) => {
    const id = String(idv[i][j] || ""), st = CAL_BY_ICON[String(v).trim().slice(0, 1)] || CAL_BY_ICON[String(v).trim().slice(0, 2)];
    const at = id ? qIds.indexOf(id) : -1;
    if (at < 0 || !st) return;
    const cell = q.getRange(at + 2, F_STATUS);
    if (String(cell.getValue()).trim() === st || (st === F4_WAIT && !String(cell.getValue()).trim())) return;
    cell.setValue(st);
    if (st !== F4_WAIT) {
      const day = q.getRange(at + 2, F_DATE).getValue();
      logEvent_("F4: " + st.toLowerCase(), day instanceof Date ? stamp_(day, "dd.MM.yyyy") : "", q.getRange(at + 2, F_NAME).getValue(), "", "", "з календаря");
    }
  }));
}

// Фільтр «Запитів» за замовчуванням: з учорашнього дня (учора ще пишуть звіт), минулі — сховані.
// Порожні рядки лишаються видимими — туди скрипт пише нові заявки (інакше вони б з'являлись схованими).
// Формула без «,» / «;», щоб працювала в будь-якій мові таблиці; TODAY() — межа зсувається сама.
const F4_FILTER_FORMULA = '=NOT(D2+(D2="")*999999<TODAY()-1)';
function f4DefaultFilter_(q) {
  const f = q.getFilter();
  if (!f) return;
  f.setColumnFilterCriteria(F_DATE, SpreadsheetApp.newFilterCriteria().whenFormulaSatisfied(F4_FILTER_FORMULA).build());
}
// Після нової заявки чи рішення — перезастосувати фільтри, щоб нові рядки не лишались схованими
function refreshFilter_(q) {
  const f = q.getFilter();
  if (!f) return;
  for (let c = 1; c <= F_REPORT_AT; c++) {
    const cr = f.getColumnFilterCriteria(c);
    if (cr) f.setColumnFilterCriteria(c, cr.copy().build());
  }
}

function onF4Daily() {
  f4Changed_();
  expireBans_();
  writeBans_();                                    // нові бани за пропущені звіти з'являються опівночі
  syncProofAccess_();
  cleanupProofs_();
  const q = f4_() && f4_().getSheetByName(SHEET_F4);
  if (q) f4DefaultFilter_(q);
  rebuildF4_();
}

function myF4_(name) {
  const mine = f4Rows_().filter((r) => r.name === name).sort((a, b) => b.date - a.date).slice(0, 30);
  // ID файлів-підтверджень (з посилань у клітинці) — щоб прибирати файл саме за ним
  const ids = {}, q = mine.some((r) => r.proof.length) && f4_().getSheetByName(SHEET_F4);
  if (q) {
    const rich = q.getRange(2, F_PROOF, q.getLastRow() - 1, 1).getRichTextValues();
    mine.forEach((r) => { const rt = rich[r.row - 2] && rich[r.row - 2][0]; ids[r.row] = richLines_(rt, "").filter((x) => x.label.trim().indexOf("🗑") !== 0).map((x) => fileIdOf_(x.url)); });
  }
  return mine
    .map((r) => ({ id: r.id, date: dayKey_(r.date), status: r.status, reason: r.reason, comment: r.comment,
                   report: r.report, reportAt: r.reportAt instanceof Date ? r.reportAt.toISOString() : "",
                   reportState: reportState_(r), deadline: r.status === F4_YES ? nextDayKey_(r.date) : "", proof: r.proof, proofIds: ids[r.row] || [],
                   cancelUntil: cancelUntil_(r) ? cancelUntil_(r).toISOString() : "" }));
}

// ============================================================================
// Дні народження (аркуш «Дні народження» в таблиці сайту): ПІБ · День · Місяць.
// Порожні День/Місяць — «дата ще не вказана». Сайт отримує їх лише після входу.
// ============================================================================
function setupBdays_(site) {
  let sh = site.getSheetByName(SHEET_BDAYS);
  if (sh) return sh;
  sh = site.insertSheet(SHEET_BDAYS);
  bold_(sh, ["ПІБ", "День", "Місяць"]);
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, 320); sh.setColumnWidths(2, 2, 80);
  sh.getRange(1, 5).setValue("Прізвище Ім'я По батькові · день (1–31) · місяць (1–12). Без дати — залиш День і Місяць порожніми. "
    + "Сторінка «Дні народження» і таймлайн оновляться самі.");
  return sh;
}
function bdays_() {
  return cached_("bdays", () => {
    const sh = siteSheet_(SHEET_BDAYS);
    if (!sh || sh.getLastRow() < 2) return [];
    return sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues()
      .map((r) => ({ n: String(r[0]).replace(/\s+/g, " ").trim(), d: Number(r[1]) || 0, m: Number(r[2]) || 0 }))
      .filter((x) => x.n)
      .map((x) => (x.d >= 1 && x.d <= 31 && x.m >= 1 && x.m <= 12 ? x : { n: x.n, d: 0, m: 0 }));
  });
}

// ============================================================================
// Склад самоврядування: аркуші «Каденція I / II / III» (як у тестовій апці УАЛ App).
// Кожна каденція — свій аркуш: Рада осередку (голова РО, студадмін тижня, 3 капітанки — самі з купок),
// 3 менторські купки (ментор, капітанка, 15 учасників) і 7 квадратів департаментів
// (ментор, голова — в Експедицій менеджер/ка, 8 працівників). Імена — зі спадного списку «Люди».
// Поточна каденція — сама за датами старту з «Налаштувань» (або вручну I / II / III).
// Сайт віддає склад лише тим, хто ввійшов. Розміри квадратів фіксовані — сервер читає імена за місцями.
// ============================================================================
const CADS = ["I", "II", "III"];
const cadSheet_ = (c) => "Каденція " + c;
const SET_CAD = "Поточна каденція", SET_START = (c) => "Старт каденції " + c, CAD_AUTO = "авто";
const CAD_DEFAULT_START = { I: "25.09", II: "25.11", III: "25.02" };   // день.місяць — щороку
// Ролі у відповіді сайту (сторінки sklad і depy)
const C_ROLES = ["Голова РО", "Студадмін", "Капітан", "Ментор купки", "Склад купки"];
const C_DEPTS = ["Освіти", "Комунікацій", "Фізичного розвитку та безпеки", "Суспільний", "Експедицій і традицій", "Партнерств", "Комфорту і затишку"];
const DEP_TITLES = ["Департамент освіти", "Департамент комунікацій", "Департамент фізичного розвитку та безпеки", "Суспільний департамент",
  "Департамент експедицій і традицій", "Департамент партнерств", "Департамент комфорту і затишку"];
const D_MENTOR = "Ментор департаменту", D_MEMBER = "Учасник/ця";
const D_LEADS = ["Голова департаменту", "Менеджер/ка департаменту"];
const depLead_ = (i) => (C_DEPTS[i] === "Експедицій і традицій" ? D_LEADS[1] : D_LEADS[0]);
// Розкладка аркуша
const DEP_WORKERS = 8, CAPTAINS = 3, KUPKY = 3, KUPKA_MEMBERS = 15, GRID_COLS = 4;
const COUNCIL = { r: 3, c: 2 };
const C_HEAD = 0, C_ADMIN = 1, C_CAP0 = 2;            // рядки Ради
const kupkaOrigin_ = (k) => ({ r: 3, c: 2 + (k + 1) * 3 });
const KUPKA_H = 3 + KUPKA_MEMBERS;
const DEP_R0 = 3 + KUPKA_H + 2, DEP_H = 3 + DEP_WORKERS;
const depOrigin_ = (i) => ({ r: DEP_R0 + Math.floor(i / GRID_COLS) * (DEP_H + 2), c: 2 + (i % GRID_COLS) * 3 });
const CAD_ROWS = DEP_R0 + Math.ceil(C_DEPTS.length / GRID_COLS) * (DEP_H + 2), CAD_COLS = 1 + GRID_COLS * 3;
const COLOR = { council: "#17182c", dep: "#6c6fe0", kupka: "#3f8f5a", label: "#f1f1f8", lead: "#f7f9d4", line: "#c9cbe6" };
const str_ = (v) => String(v == null ? "" : v).replace(/[ \t]+/g, " ").trim();
const splitNames_ = (v) => str_(v).split(/\s*[,;\n]\s*/).map((n) => n.trim()).filter(Boolean);

// --- поточна каденція: «авто» — за датами старту (навчальний рік вересень → серпень)
const dayMonth_ = (v) => {
  if (v instanceof Date) return { d: v.getDate(), m: v.getMonth() + 1 };
  const x = str_(v).match(/^(\d{1,2})[.\/-](\d{1,2})/);
  return x ? { d: +x[1], m: +x[2] } : null;
};
const yearPos_ = (d, m) => ((m + 4) % 12) * 100 + d;   // вересень = 0 … серпень = 11
function cadByDate_(now) {
  const st = settings_(), t = now || new Date(), today = yearPos_(t.getDate(), t.getMonth() + 1);
  let cur = CADS[0];
  CADS.forEach((c) => {
    const dm = dayMonth_(st[SET_START(c)]) || dayMonth_(CAD_DEFAULT_START[c]);
    if (yearPos_(dm.d, dm.m) <= today) cur = c;
  });
  return cur;
}
const curCad_ = () => { const c = str_(settings_()[SET_CAD]).toUpperCase(); return CADS.indexOf(c) >= 0 ? c : cadByDate_(); };

// --- побудова аркушів
function nameRule_() {
  const pp = siteSheet_(SHEET_PEOPLE);
  return SpreadsheetApp.newDataValidation().requireValueInRange(pp.getRange(2, P_NAME, Math.max(pp.getMaxRows() - 1, 1), 1), true)
    .setAllowInvalid(true).setHelpText("Обери людину зі списку «Люди»").build();
}
// Квадрат: заголовок на дві клітинки, ліворуч — місце, праворуч — ім'я
function block_(sh, r, c, title, labels, color, leads) {
  sh.getRange(r, c, 1, 2).merge().setValue(title).setBackground(color).setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
  sh.getRange(r + 1, c, labels.length, 1).setValues(labels.map((x) => [x])).setBackground(COLOR.label).setFontColor("#5f6280");
  sh.getRange(r + 1, c + 1, labels.length, 1).setDataValidation(nameRule_());
  if (leads) sh.getRange(r + 1, c + 1, leads, 1).setBackground(COLOR.lead);
  sh.getRange(r, c, labels.length + 1, 2).setBorder(true, true, true, true, true, true, COLOR.line, SpreadsheetApp.BorderStyle.SOLID);
}
// Капітани в Раді — ті самі люди, що й капітанки купок цієї каденції: клітинки лише показують купку
function linkCaptains_(sh) {
  for (let k = 0; k < CAPTAINS; k++) {
    const o = kupkaOrigin_(k), r = COUNCIL.r + 1 + C_CAP0 + k;
    sh.getRange(r, COUNCIL.c + 1).clearDataValidations().setFormula("=" + String.fromCharCode(64 + o.c + 1) + (o.r + 2))
      .setBackground(COLOR.label).setFontColor("#5f6280").setNote("Береться з купки праворуч — міняй капітанку там");
  }
}
function buildCad_(site, cad) {
  const sh = site.insertSheet(cadSheet_(cad));
  sh.getRange(1, 2).setValue("Каденція " + cad + " — склад").setFontWeight("bold").setFontSize(14);
  sh.getRange(1, 5).setValue("Обирай людей зі спадного списку. Порожня клітинка — місце вакантне. Капітанки в Раді беруться з купок самі. "
    + "Назви купок і департаментів можна змінити в заголовках квадратів.").setFontColor("#5f6280").setWrap(false);
  block_(sh, COUNCIL.r, COUNCIL.c, "Рада осередку", ["Голова ради осередку", "Студадмін тижня"]
    .concat(Array.from({ length: CAPTAINS }, (_, i) => "Капітанка · Купка " + (i + 1))), COLOR.council, 1);
  linkCaptains_(sh);
  for (let k = 0; k < KUPKY; k++) {
    const o = kupkaOrigin_(k);
    block_(sh, o.r, o.c, "Купка " + (k + 1), ["Ментор купки", "Капітанка"].concat(Array.from({ length: KUPKA_MEMBERS }, (_, i) => "Учасник " + (i + 1))), COLOR.kupka, 2);
  }
  DEP_TITLES.forEach((t, i) => {
    const o = depOrigin_(i);
    block_(sh, o.r, o.c, t, ["Ментор депу", i === 4 ? "Менеджер/ка депу" : "Голова депу"]
      .concat(Array.from({ length: DEP_WORKERS }, (_, k) => "Працівник " + (k + 1))), COLOR.dep, 2);
  });
  sh.setColumnWidth(1, 24);
  for (let k = 0; k < GRID_COLS; k++) { sh.setColumnWidth(2 + k * 3, 150); sh.setColumnWidth(3 + k * 3, 210); sh.setColumnWidth(4 + k * 3, 24); }
  sh.setHiddenGridlines(true);
  return sh;
}
// Переносимо склад зі старих аркушів «Самоврядування» / «Департаменти» (рядки × колонки каденцій).
// Нічого не губимо: зайві імена дописуються через кому в останнє місце квадрата, старі аркуші лишаються з позначкою «(старе)».
const OLD_COUNCIL = "Самоврядування", OLD_DEPTS = "Департаменти";
function fillFromOld_(site, sh, i) {
  const oc = site.getSheetByName(OLD_COUNCIL), od = site.getSheetByName(OLD_DEPTS);
  const rowsOf = (s) => (s && s.getLastRow() > 1 ? s.getRange(2, 1, s.getLastRow() - 1, 5).getValues() : [])
    .map((r) => ({ a: str_(r[0]), b: str_(r[1]), n: splitNames_(r[2 + i]) }));
  const put = (r, c, names, slots) => {                    // імена в клітинки r, r+1, … (slots місць), залишок — у останню
    if (!names.length) return;
    const v = []; for (let k = 0; k < slots; k++) v.push([k < slots - 1 ? names[k] || "" : names.slice(k).join(", ")]);
    sh.getRange(r, c, slots, 1).setValues(v);
  };
  const council = rowsOf(oc);
  put(COUNCIL.r + 1 + C_HEAD, COUNCIL.c + 1, [].concat(...council.filter((x) => x.a === "Голова РО").map((x) => x.n)), 1);
  put(COUNCIL.r + 1 + C_ADMIN, COUNCIL.c + 1, [].concat(...council.filter((x) => x.a === "Студадмін").map((x) => x.n)), 1);
  // купки: назва — з рядка «Капітан» (у порядку аркуша), склад — з «Складу купки» з тією ж назвою
  const names = [];
  council.forEach((x) => { if ((x.a === "Капітан" || x.a === "Склад купки") && x.b && names.indexOf(x.b) < 0) names.push(x.b); });
  names.slice(0, KUPKY).forEach((title, k) => {
    const o = kupkaOrigin_(k);
    sh.getRange(o.r, o.c).setValue(title);
    put(o.r + 2, o.c + 1, [].concat(...council.filter((x) => x.a === "Капітан" && x.b === title).map((x) => x.n)), 1);
    put(o.r + 3, o.c + 1, [].concat(...council.filter((x) => x.a === "Склад купки" && x.b === title).map((x) => x.n)), KUPKA_MEMBERS);
  });
  const depts = rowsOf(od);
  C_DEPTS.forEach((d, k) => {
    const o = depOrigin_(k), mine = depts.filter((x) => x.a === d);
    put(o.r + 2, o.c + 1, [].concat(...mine.filter((x) => D_LEADS.indexOf(x.b) > -1).map((x) => x.n)), 1);
    put(o.r + 3, o.c + 1, [].concat(...mine.filter((x) => D_LEADS.indexOf(x.b) < 0).map((x) => x.n)), DEP_WORKERS);
  });
}
function setupCadences_(site) {
  let made = 0;
  CADS.forEach((cad, i) => {
    const old = site.getSheetByName(cadSheet_(cad));
    if (old) { linkCaptains_(old); return; }              // уже є — склад не чіпаємо
    fillFromOld_(site, buildCad_(site, cad), i);
    made++;
  });
  if (made) [OLD_COUNCIL, OLD_DEPTS].forEach((n) => { const s = site.getSheetByName(n); if (s && !site.getSheetByName(n + " (старе)")) s.setName(n + " (старе)"); });
  dropCache_(["council", "depts"]);
}

// --- читання: той самий формат відповіді, що й раніше (рядки з трьома каденціями)
function cadGrids_() {
  return CADS.map((c) => { const sh = siteSheet_(cadSheet_(c)); return sh ? sh.getRange(1, 1, CAD_ROWS, CAD_COLS).getValues() : null; });
}
const cell_ = (v, r, c) => ((v && v[r - 1]) || [])[c - 1];
// Рада й купки: [{ role, where, c: [[I], [II], [III]] }]
function council_() {
  return cached_("council", () => {
    const grids = cadGrids_(), out = [], at = {};
    const add = (role, where, i, names) => {
      const k = role + "|" + where;
      if (!at[k]) { at[k] = { role, where, c: [[], [], []] }; out.push(at[k]); }
      names.forEach((n) => { if (at[k].c[i].indexOf(n) < 0) at[k].c[i].push(n); });
    };
    grids.forEach((v, i) => {
      add("Голова РО", "", i, v ? splitNames_(cell_(v, COUNCIL.r + 1 + C_HEAD, COUNCIL.c + 1)) : []);
      add("Студадмін", "цього тижня", i, v ? splitNames_(cell_(v, COUNCIL.r + 1 + C_ADMIN, COUNCIL.c + 1)) : []);
    });
    grids.forEach((v, i) => {
      if (!v) return;
      for (let k = 0; k < KUPKY; k++) {
        const o = kupkaOrigin_(k), title = str_(cell_(v, o.r, o.c)) || "Купка " + (k + 1);
        add("Капітан", title, i, splitNames_(cell_(v, o.r + 2, o.c + 1)));
        add("Ментор купки", title, i, splitNames_(cell_(v, o.r + 1, o.c + 1)));
        let m = [];
        for (let j = 0; j < KUPKA_MEMBERS; j++) m = m.concat(splitNames_(cell_(v, o.r + 3 + j, o.c + 1)));
        add("Склад купки", title, i, m);
      }
    });
    return out;
  });
}
// Департаменти: [{ dept, role, c: [[I], [II], [III]] }] — ментор, голова (менеджер/ка), учасники
function depts_() {
  return cached_("depts", () => {
    const grids = cadGrids_(), out = [];
    C_DEPTS.forEach((d, k) => {
      const o = depOrigin_(k), rows = [{ dept: d, role: D_MENTOR, c: [[], [], []] }, { dept: d, role: depLead_(k), c: [[], [], []] }, { dept: d, role: D_MEMBER, c: [[], [], []] }];
      grids.forEach((v, i) => {
        if (!v) return;
        rows[0].c[i] = splitNames_(cell_(v, o.r + 1, o.c + 1));
        rows[1].c[i] = splitNames_(cell_(v, o.r + 2, o.c + 1));
        for (let j = 0; j < DEP_WORKERS; j++) rows[2].c[i] = rows[2].c[i].concat(splitNames_(cell_(v, o.r + 3 + j, o.c + 1)));
      });
      out.push(...rows);
    });
    return out;
  });
}

// ============================================================================
// Тех роботи (аркуш «Тех роботи» в таблиці сайту): галочка — розділ або весь сайт закрито
// екраном «Технічні роботи». Адміни бачать сайт як завжди (зі смужкою-нагадуванням).
// ============================================================================
// «Налаштування» — усе в одному аркуші: загальні параметри, «Стежина», посилання на таблиці й тех роботи.
function settingsSheet_() { return siteSheet_(SHEET_SETTINGS); }
function settingRow_(sh, name) {
  if (!sh || sh.getLastRow() < 2) return 0;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]).trim() === name) return i + 2;
  return 0;
}
function setSetting_(name, value) {
  const sh = settingsSheet_(), r = settingRow_(sh, name);
  if (r) { sh.getRange(r, 2).setValue(value); dropCache_(["settings"]); }
}
function setupSettingsMore_(site) {
  const se = site.getSheetByName(SHEET_SETTINGS);
  const addRow = (name, value, note) => {
    if (settingRow_(se, name)) return 0;
    se.getRange(se.getLastRow() + 1, 1, 1, 3).setValues([[name, value, note]]);
    return se.getLastRow();
  };
  addRow(SET_STZ_CITY, String(PROPS.getProperty("STEZHYNA_CITY") || "lviv_27"), "Місто в «Стежині», з якого береться розклад (lviv_27, kyiv_27…)");
  addRow(SET_STZ_TOKEN, "", "🔑 Встав сюди новий токен «Стежини» (refresh-токен, без лапок). Протягом 15 хв (або одразу — stezhynaCheck) скрипт забере його у свої властивості й очистить клітинку. Сам токен у таблиці не зберігається.");
  addRow(SET_STZ_STATE, "", "Пише скрипт: коли востаннє оновлено розклад зі «Стежини» і чи все гаразд");
  addRow(SET_F4_GAP, F4_GAP_DAYS, "Скільки днів мають минути між двома F4 однієї людини (7: F4 у вівторок → наступний з середи через тиждень). 0 — без обмеження");
  const cadRow = addRow(SET_CAD, CAD_AUTO, "авто — каденція перемикається сама за датами старту нижче; I / II / III — вручну");
  if (cadRow) se.getRange(cadRow, 2).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList([CAD_AUTO].concat(CADS), true).build());
  CADS.forEach((c) => addRow(SET_START(c), "'" + CAD_DEFAULT_START[c], "День.місяць, з якого щороку починається каденція " + c));
  addRow(SET_EDGE_URL, "", "Адреса Cloudflare Worker'а (https://….workers.dev) — сайт тоді відкривається миттєво. Порожньо — сайт ходить напряму в Apps Script. Як налаштувати — edge/README.md у репозиторії");
  addRow(SET_EDGE_STATE, "", "Пише скрипт: коли востаннє надіслано знімок на швидкий сервер");
  addRow(SET_LINK_SITE, "", "Пише скрипт");
  addRow(SET_LINK_F4, "", "Пише скрипт");
  setSetting_(SET_LINK_SITE, site.getUrl());
  if (f4_()) setSetting_(SET_LINK_F4, f4_().getUrl());
  // Тех роботи: рядок на розділ; переносимо стан зі старого аркуша «Тех роботи»
  const old = site.getSheetByName(SHEET_MAINT), was = {};
  if (old && old.getLastRow() > 1) old.getRange(2, 1, old.getLastRow() - 1, 3).getValues().forEach((r) => { if (String(r[0]).trim()) was[String(r[0]).trim()] = r; });
  MAINT_SECTIONS.forEach((sec, i) => {
    const r = addRow(MAINT_PREFIX + sec, false, i === 0 ? "Галочка — закрити екраном «Технічні роботи» (текст для відвідувачів пиши тут, у цій колонці). Адміни бачать сайт як завжди." : "");
    if (!r) return;
    se.getRange(r, 2).insertCheckboxes();
    if (was[sec]) { se.getRange(r, 2).setValue(was[sec][1] === true); if (String(was[sec][2] || "").trim()) se.getRange(r, 3).setValue(String(was[sec][2])); }
  });
  se.getRange(2, 3, se.getLastRow() - 1, 1).setWrap(true);
  if (old && site.getSheets().length > 1) site.deleteSheet(old);
  dropCache_(["settings", "maint"]);
}
function maint_() {
  return cached_("maint", () => {
    const sh = settingsSheet_(), out = {};
    if (!sh || sh.getLastRow() < 2) return out;
    sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach((r) => {
      const name = String(r[0]).trim();
      if (name.indexOf(MAINT_PREFIX) === 0 && r[1] === true) out[name.slice(MAINT_PREFIX.length)] = String(r[2] || "").trim().slice(0, 500);
    });
    if (MAINT_ALL in out && /^Галочка — закрити/.test(out[MAINT_ALL])) out[MAINT_ALL] = "";
    return out;
  });
}

// ============================================================================
// Попередження перед зміною важливих клітинок (захист «лише попередження»):
// Google показує «Ви впевнені?» перед редагуванням чи видаленням (і рядка теж) — і лише тоді змінює.
// Галочки, ролі, рішення й інші щоденні колонки лишаються без попереджень.
// ============================================================================
const WARN_DESC = "УАЛ: попередження перед зміною";
function warnRange_(range, what) {
  const sh = range.getSheet(), desc = WARN_DESC + " — " + what;
  if (sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).some((p) => p.getDescription() === desc)) return;
  range.protect().setDescription(desc).setWarningOnly(true);
}
function setupWarnings_() {
  const pp = siteSheet_(SHEET_PEOPLE);
  if (pp) {
    warnRange_(pp.getRange(2, P_NAME, 999, 1), "імена в «Людях» (за іменем прив'язані пристрої, книжки й F4)");
    warnRange_(pp.getRange(2, P_CODE, 999, 2), "приховані коди посилань");
  }
  const dv = siteSheet_(SHEET_DEVICES);
  if (dv) {
    warnRange_(dv.getRange(2, D_NAME, 999, D_LOGOUT - 1), "пристрої (щоб вийти з пристрою — галочка «Вийти»)");
    warnRange_(dv.getRange(2, D_DEV, 999, 2), "коди пристроїв і сесій");
  }
  const q = f4_() && f4_().getSheetByName(SHEET_F4);
  if (q) warnRange_(q.getRange(2, F_ID, 999, F_DATE), "заявки F4: ID, подано, студент, дата");
}

// ============================================================================
// Повідомлення від адміна (аркуш «Повідомлення» в таблиці сайту)
// Рядок = повідомлення: Текст · Кому (Усім / людина) · з · до · ☐ Увімкнено · Тип · Прочитали.
// Сайт отримує їх разом із перевіркою статусу (раз на хвилину) і показує смужкою під шапкою.
// ============================================================================
function setupNotices_(site) {
  let sh = site.getSheetByName(SHEET_NOTICES);
  if (sh) {
    if (!String(sh.getRange(1, N_LEVEL).getValue()).trim()) sh.getRange(1, N_LEVEL).setValue("Важливість").setFontWeight("bold");
    sh.getRange(2, N_KIND, 500, 1).setDataValidation(listRule_(N_TYPES));
    sh.getRange(2, N_LEVEL, 500, 1).setDataValidation(listRule_(N_LEVELS));
    fillNotices_();
    return sh;
  }
  sh = site.insertSheet(SHEET_NOTICES, 1);
  bold_(sh, NOTICE_HEADERS);
  sh.setFrozenRows(1);
  sh.hideColumns(N_ID);
  sh.setColumnWidth(N_TEXT, 460); sh.setColumnWidth(N_TO, 200); sh.setColumnWidths(N_FROM, 2, 130); sh.setColumnWidth(N_SEEN, 320);
  sh.getRange(2, N_TEXT, 500, 1).setWrap(true).setVerticalAlignment("top");
  sh.getRange(2, N_SEEN, 500, 1).setWrap(true).setVerticalAlignment("top");
  sh.getRange(2, N_FROM, 500, 2).setNumberFormat("dd.MM.yyyy HH:mm");
  sh.getRange(2, N_KIND, 500, 1).setDataValidation(listRule_(N_TYPES));
  sh.getRange(2, N_LEVEL, 500, 1).setDataValidation(listRule_(N_LEVELS));
  sh.getRange(1, 11).setValue("Новий рядок = нове повідомлення. Кому: «Учасникам академії» (хто ввійшов), «Усім (і гостям)» або конкретна людина. Дати можна не ставити. "
    + "Зняти «Увімкнено» — сховати. Тип: Одноразове — людина закриває «Зрозуміло» і більше не бачить; "
    + "Закріплене — закрити не можна, висить, доки не знімеш «Увімкнено». Хто закрив одноразове — у «Прочитали». "
    + "Важливість: Звичайне — смужка, Важливе — червона смужка, Критичне — вікно посеред екрану.");
  return sh;
}
// Новий текст — ставимо ID, «Усім», «Звичайне», «Увімкнено» і дату початку, якщо порожні
function fillNotices_() {
  const sh = siteSheet_(SHEET_NOTICES);
  if (!sh || sh.getLastRow() < 2) return;
  const n = sh.getLastRow() - 1, v = sh.getRange(2, 1, n, N_LEVEL).getValues();
  let changed = false;
  v.forEach((r) => {
    if (!String(r[N_TEXT - 1]).trim()) return;
    if (!String(r[N_ID - 1]).trim()) { r[N_ID - 1] = newToken_(); r[N_ON - 1] = true; changed = true; }
    if (!String(r[N_TO - 1]).trim() || String(r[N_TO - 1]).trim() === N_ALL) { r[N_TO - 1] = N_MEMBERS; changed = true; }
    if (N_LEVELS.indexOf(String(r[N_LEVEL - 1]).trim()) < 0) {        // старі типи «Важливе»/«Критичне» → у важливість
      const old = String(r[N_KIND - 1]).trim();
      r[N_LEVEL - 1] = N_LEVELS.indexOf(old) >= 0 ? old : L_INFO; changed = true;
    }
    if (N_TYPES.indexOf(String(r[N_KIND - 1]).trim()) < 0) { r[N_KIND - 1] = noticeKind_(r[N_KIND - 1]) === "pinned" ? N_PINNED : N_ONCE; changed = true; }
    if (!(r[N_FROM - 1] instanceof Date)) { r[N_FROM - 1] = new Date(); changed = true; }
  });
  if (changed) sh.getRange(2, 1, n, N_LEVEL).setValues(v);
  sh.getRange(2, N_ON, n, 1).insertCheckboxes();
  dropCache_(["notices"]);
}
function notices_() {
  return cached_("notices", () => {
    const sh = siteSheet_(SHEET_NOTICES);
    if (!sh || sh.getLastRow() < 2) return [];
    return sh.getRange(2, 1, sh.getLastRow() - 1, N_LEVEL).getValues()
      .filter((r) => String(r[N_ID - 1]).trim() && String(r[N_TEXT - 1]).trim() && r[N_ON - 1] === true)
      .map((r) => ({ id: String(r[N_ID - 1]).trim(), text: String(r[N_TEXT - 1]).trim().slice(0, 1000), to: String(r[N_TO - 1]).trim() || N_MEMBERS,
                     from: r[N_FROM - 1] instanceof Date ? r[N_FROM - 1].getTime() : 0,
                     until: r[N_UNTIL - 1] instanceof Date ? r[N_UNTIL - 1].getTime() : 0,
                     kind: noticeKind_(r[N_KIND - 1]), level: noticeLevel_(r[N_LEVEL - 1]),
                     seen: String(r[N_SEEN - 1]).split(",").map((x) => x.trim()).filter(Boolean) }));
  });
}
function noticesFor_(name) {
  const now = Date.now();
  // name порожнє — гість без входу: лише «Усім (і гостям)»
  return notices_().filter((n) => {
    const g = noticeGroup_(n.to);
    if (g === "public" ? false : g === "members" ? !name : n.to !== name) return false;
    return (!n.from || n.from <= now) && (!n.until || n.until > now) && (n.kind === "pinned" || !name || n.seen.indexOf(name) < 0);
  }).map((n) => ({ id: n.id, text: n.text, kind: n.kind, level: n.level, personal: noticeGroup_(n.to) === "person" }));
}
function noticeSeen_(id, name) {
  if (!id) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const sh = siteSheet_(SHEET_NOTICES);
    if (!sh || sh.getLastRow() < 2) return;
    const ids = sh.getRange(2, N_ID, sh.getLastRow() - 1, 1).getValues().map((r) => String(r[0]).trim());
    const i = ids.indexOf(id);
    if (i < 0) return;
    const cell = sh.getRange(i + 2, N_SEEN), seen = String(cell.getValue()).split(",").map((x) => x.trim()).filter(Boolean);
    if (seen.indexOf(name) >= 0) return;
    seen.push(name);
    cell.setValue(seen.join(", "));
    dropCache_(["notices"]);
  } finally { lock.releaseLock(); }
}

// ============================================================================
// Онлайн: хто зараз на сайті і скільки часу (аркуш «Онлайн» у таблиці сайту)
// Сайт шле «пульс» раз на хвилину, поки вкладка видима, і «bye», коли її ховають.
// «Зараз» — текст: 🟢 на пульс, ⚪ на «bye»; хто зник мовчки — ⚪ через тригер кожні 5 хв.
// ============================================================================
function setupOnline_(site) {
  let sh = site.getSheetByName(SHEET_ONLINE);
  if (!sh) {
    sh = site.insertSheet(SHEET_ONLINE, 1);
    bold_(sh, ONLINE_HEADERS);
    sh.setFrozenRows(1);
    sh.setColumnWidth(O_NAME, 220); sh.setColumnWidth(O_NOW, 130); sh.setColumnWidth(O_PAGE, 220); sh.setColumnWidth(O_DEV, 150);
    sh.getRange(2, O_START, 1000, 2).setNumberFormat("dd.MM HH:mm");
    sh.hideColumns(O_BYE);
    const col = sh.getRange(2, O_NOW, 1000, 1);
    sh.setConditionalFormatRules([
      SpreadsheetApp.newConditionalFormatRule().whenTextStartsWith("🟢").setBackground("#e2f5ea").setFontColor("#1f8a5a").setBold(true).setRanges([col]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenTextStartsWith("⚪").setFontColor("#9a9a9a").setRanges([col]).build(),
    ]);
  }
  try { site.setRecalculationInterval(SpreadsheetApp.RecalculationInterval.MINUTE); } catch (e) {}
  return sh;
}
// «Зараз» — звичайний текст (без формул, щоб не залежати від мови таблиці):
// 🟢 — був пульс за останні 3 хв і вкладку не закривали; інакше ⚪.
const ONLINE_LIVE_MS = 3 * 60 * 1000;
const onlineMark_ = (last, bye, now) => (!(last instanceof Date) ? "" : !bye && now - last.getTime() < ONLINE_LIVE_MS ? "🟢 на сайті" : "⚪ не на сайті");
// Кожні 5 хв (тригер): хто зник без «bye» (вимкнувся телефон, пропав інтернет) — ⚪
function onOnlineTick() {
  const sh = siteSheet_(SHEET_ONLINE);
  if (!sh || sh.getLastRow() < 2) return;
  const n = sh.getLastRow() - 1, v = sh.getRange(2, 1, n, O_BYE).getValues(), now = Date.now();
  const marks = v.map((r) => [onlineMark_(r[O_LAST - 1], r[O_BYE - 1] === true, now)]);
  if (marks.some((m, i) => m[0] !== v[i][O_NOW - 1])) sh.getRange(2, O_NOW, n, 1).setValues(marks);
}
function presence_(name, page, dev, bye) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return;
  try {
    const sh = siteSheet_(SHEET_ONLINE);
    if (!sh) return;
    const last = sh.getLastRow(), now = new Date();
    let row = 0, cur = null;
    if (last >= 2) {
      const v = sh.getRange(2, 1, last - 1, O_BYE).getValues();
      const i = v.findIndex((r) => String(r[O_NAME - 1]).trim() === name);
      if (i >= 0) { row = i + 2; cur = v[i]; }
    }
    if (!row) row = last + 1;
    const prev = cur && cur[O_LAST - 1] instanceof Date ? cur[O_LAST - 1] : null;
    const gap = prev ? now.getTime() - prev.getTime() : Infinity;
    const start = !prev || gap > ONLINE_GAP_MS || !(cur[O_START - 1] instanceof Date) ? now : cur[O_START - 1];
    let today = prev && dayKey_(prev) === dayKey_(now) ? Number(cur[O_TODAY - 1]) || 0 : 0;
    if (prev && gap <= ONLINE_GAP_MS && !(bye && cur[O_BYE - 1] === true)) today += Math.min(gap, ONLINE_STEP_MS) / 60000;
    sh.getRange(row, 1, 1, O_BYE).setValues([[
      safe_(name), onlineMark_(now, bye === true, now.getTime()),
      safe_(page || (cur ? cur[O_PAGE - 1] : "")), safe_(dev || (cur ? cur[O_DEV - 1] : "")),
      start, now, Math.round((now - start) / 60000), Math.round(today * 10) / 10, bye === true,
    ]]);
    // і заодно оновлюємо «Зараз» в усіх (хто давно без пульсу — ⚪)
    const n = sh.getLastRow() - 1, all = sh.getRange(2, 1, n, O_BYE).getValues(), t = now.getTime();
    sh.getRange(2, O_NOW, n, 1).setValues(all.map((x) => [onlineMark_(x[O_LAST - 1], x[O_BYE - 1] === true, t)]));
  } finally { lock.releaseLock(); }
}

// ============================================================================
// Логи
// ============================================================================
function logEvent_(event, page, name, dev, type, details) {
  const ev = siteSheet_(SHEET_EVENTS);
  if (!ev) return;
  ev.appendRow([new Date(), event, safe_(String(page || "").slice(0, 200)), safe_(name || ""), safe_(dev || ""), safe_(type || ""), safe_(String(details || "").slice(0, 300))]);
  const extra = ev.getLastRow() - 1 - MAX_EVENTS;
  if (extra > 50) ev.deleteRows(2, extra);
}

// ============================================================================
// Стан книжок
// ============================================================================
function loans_(fresh) {
  if (fresh) dropCache_(["loans"]);
  return cached_("loans", () => {
    const log = lib_().getSheetByName(SHEET_LOG);
    const loans = {};
    if (!log || log.getLastRow() < 2) return loans;
    log.getRange(2, 1, log.getLastRow() - 1, 5).getValues().forEach(([date, id, , name, act]) => {
      id = String(id).trim();
      if (!id) return;
      if (act === TAKEN) loans[id] = { name: String(name), date: date instanceof Date ? date.toISOString() : "" };
      else if (act === RETURNED) delete loans[id];
    });
    return loans;
  });
}

// Гостям (без входу) — лише «вільна / на руках», без імен
function guestLoans_() {
  const loans = loans_(), out = {};
  Object.keys(loans).forEach((id) => { out[id] = { name: "", date: loans[id].date }; });
  return out;
}

function catalog_() {
  try { return JSON.parse(PROPS.getProperty("books") || "[]"); } catch (e) { return []; }
}
function saveCatalog_(books) {
  if (!Array.isArray(books) || !books.length) return;
  const clean = books.slice(0, 1000).map((b) => ({
    id: String(b.id || "").slice(0, 100), title: String(b.title || "").slice(0, 200), author: String(b.author || "").slice(0, 200),
  })).filter((b) => b.id);
  PROPS.setProperty("books", JSON.stringify(clean));
}

// Аркуш «Стан книжок». Оформлення — лише при створенні; далі оновлюються тільки значення.
function writeStatus_(loans) {
  const ss = lib_();
  let sh = ss.getSheetByName(SHEET_STATUS);
  if (!sh) sh = createStatusSheet_(ss);
  const books = catalog_();
  const known = {};
  books.forEach((b) => { known[b.id] = true; });
  Object.keys(loans).forEach((id) => { if (!known[id]) books.push({ id, title: id, author: "" }); });
  books.sort((a, b) => a.title.localeCompare(b.title, "uk"));
  const rows = books.map((b) => {
    const l = loans[b.id];
    return [safe_(b.title), safe_(b.author), l ? "На руках" : "Вільна", l ? safe_(l.name) : "", l && l.date ? new Date(l.date) : ""];
  });
  sh.getRange(1, 1, 1, 5).setValues([["Книжка", "Автор", "Статус", "У кого", "З якого числа"]]);
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, 5).clearContent();
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 5).setValues(rows);
    sh.getRange(2, 5, rows.length, 1).setNumberFormat("dd.MM.yyyy");
  }
  writePeopleBooks_(loans, books);
}

// «Книжок на руках» і «Які книжки» в «Людях»
function writePeopleBooks_(loans, books) {
  const pp = siteSheet_(SHEET_PEOPLE);
  const last = pp ? lastPersonRow_(pp) : 1;
  if (last < 2) return;
  const title = {};
  books.forEach((b) => { title[b.id] = b.title; });
  const byName = {};
  Object.keys(loans).forEach((id) => {
    const n = String(loans[id].name).trim();
    (byName[n] = byName[n] || []).push(title[id] || id);
  });
  const rows = pp.getRange(2, P_NAME, last - 1, 1).getValues().map(([n]) => {
    const list = (byName[String(n).trim()] || []).sort((a, b) => a.localeCompare(b, "uk"));
    return String(n).trim() ? [list.length, list.map((t) => "• " + t).join("\n")] : ["", ""];
  });
  pp.getRange(2, P_COUNT, rows.length, 2).setValues(rows);
}

function createStatusSheet_(ss) {
  const sh = ss.insertSheet(SHEET_STATUS, 0);
  sh.getRange(1, 1, 1, 5).setFontWeight("bold");
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, 380);
  sh.setColumnWidth(2, 220);
  sh.setColumnWidths(3, 3, 150);
  const col = sh.getRange("C2:C");
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("Вільна").setBackground("#e2f5ea").setFontColor("#1f8a5a").setBold(true).setRanges([col]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("На руках").setBackground("#fde8ec").setFontColor("#c4465d").setBold(true).setRanges([col]).build(),
  ]);
  return sh;
}

// ============================================================================
// Ручні правки в таблицях (встановлювані тригери — їх ставить setup)
// ============================================================================
function onLibEdit(e) {
  if (!e || !e.range) return;
  if (e.range.getSheet().getName() === SHEET_LOG) writeStatus_(loans_(true));
}

// Зміни структури «УАЛ · Сайт» (видалені/вставлені рядки тощо) — скидаємо кеш
function onSiteChange() { dropCache_(SITE_KEYS); }

function onSiteEdit(e) {
  dropCache_(SITE_KEYS);
  if (!e || !e.range) return;
  const sh = e.range.getSheet(), name = sh.getName();
  // Новий рядок у «Банах»: ставимо «Від», якщо порожньо («Що» порожнє = весь сайт)
  if (name === SHEET_BANS && e.range.getColumn() <= B_WHAT) {
    for (let r = Math.max(e.range.getRow(), 2); r <= e.range.getLastRow(); r++) {
      if (!String(sh.getRange(r, B_WHO).getValue()).trim()) continue;
      if (!sh.getRange(r, B_FROM).getValue()) sh.getRange(r, B_FROM).setValue(new Date());
      if (!String(sh.getRange(r, B_WHAT).getValue()).trim()) sh.getRange(r, B_WHAT).setValue(BAN_ALL);
    }
  }
  // «Люди»: нова людина, роль, доступ, «Нове посилання» — коди, посилання, галочки
  if (name === SHEET_PEOPLE) {
    if (e.range.getColumn() <= P_F4BAN && e.range.getLastColumn() >= P_F4BAN) {
      for (let r = Math.max(e.range.getRow(), 2); r <= e.range.getLastRow(); r++) {
        const v = sh.getRange(r, 1, 1, P_F4BAN_UNTIL).getValues()[0], who = String(v[P_NAME - 1]).trim();
        if (!who) continue;
        if (v[P_F4BAN - 1] === true && !(v[P_F4BAN_UNTIL - 1] instanceof Date)) {
          sh.getRange(r, P_F4BAN_UNTIL).setValue(new Date(Date.now() + F4_BAN_DAYS * 864e5));
          logEvent_("F4: бан", "", who, "", "", "вручну в «Людях» на " + F4_BAN_DAYS + " дні");
        } else if (v[P_F4BAN - 1] !== true && v[P_F4BAN_UNTIL - 1]) {
          sh.getRange(r, P_F4BAN_UNTIL).setValue("");
          logEvent_("F4: бан знято", "", who, "", "", "вручну в «Людях»");
        }
      }
      dropCache_(["people"]);
      writeBans_();
    }
    ensurePeople_(); journalNames_();
  }
  // «Пристрої»: галочка «Вийти» — видаляємо пристрій (його код сесії перестає діяти)
  if (name === SHEET_DEVICES && e.range.getColumn() <= D_LOGOUT && e.range.getLastColumn() >= D_LOGOUT) {
    for (let r = e.range.getLastRow(); r >= Math.max(e.range.getRow(), 2); r--) {
      if (sh.getRange(r, D_LOGOUT).getValue() !== true) continue;
      const v = sh.getRange(r, 1, 1, D_DEV).getValues()[0];
      sh.deleteRow(r);
      dropCache_(["devices"]);
      logEvent_("Вихід з пристрою", "", v[D_NAME - 1], v[D_DEV - 1], v[D_TYPE - 1], "адміністратор вийшов з пристрою");
    }
    countDevices_();
  }
  if (name === SHEET_ACCESS) processAccess_();
  if (name === SHEET_NOTICES) fillNotices_();
}

// «F4 → Запити»: рішення змінилося — оновлюємо «По днях» і публічну таблицю
function onF4Edit(e) {
  if (!e || !e.range) return;
  f4Changed_();
  const sh = e.range.getSheet();
  if (sh.getName() === SHEET_F4_CAL) { calDecide_(e.range); return rebuildF4_(); }
  if (sh.getName() === SHEET_F4_BANS) {             // галочка «Зняти бан»
    if (e.range.getLastColumn() >= 3) {
      for (let r = Math.max(e.range.getRow(), 2); r <= e.range.getLastRow(); r++) {
        if (sh.getRange(r, 3).getValue() === true) f4Unban_(String(sh.getRange(r, 1).getValue()).trim(), "у таблиці F4");
      }
    }
    rebuildF4_();                                   // «Звіт: дедлайн / бан» у «Запитах» — «бан знято»
    return writeBans_();
  }
  if (sh.getName() !== SHEET_F4) return;
  if (e.range.getColumn() <= F_BAN && e.range.getLastColumn() >= F_BAN) {   // кнопка «Бан 3 дні»
    for (let r = Math.max(e.range.getRow(), 2); r <= e.range.getLastRow(); r++) {
      const cell = sh.getRange(r, F_BAN);
      if (cell.getValue() !== true) continue;
      cell.setValue(false);
      const who = String(sh.getRange(r, F_NAME).getValue()).trim();
      if (who) f4Ban_(who, "вручну в таблиці F4");
    }
  }
  if (e.range.getColumn() <= 6 && e.range.getLastColumn() >= 6) {
    for (let r = Math.max(e.range.getRow(), 2); r <= e.range.getLastRow(); r++) {
      const v = String(sh.getRange(r, 6).getValue()).trim(), day = sh.getRange(r, 4).getValue();
      if (v === F4_YES || v === F4_NO) logEvent_("F4: " + v.toLowerCase(), day instanceof Date ? stamp_(day, "dd.MM.yyyy") : "", sh.getRange(r, 3).getValue(), "", "", "");
    }
  }
  rebuildF4_();
}

// ============================================================================
// Розклад зі «Стежини» (stezhyna.ual.ua → сторінка rozklad на сайті)
// ============================================================================
// «Стежина» тримає розклад у Supabase (db.ual.ua, схема stezhyna) і віддає його лише тим, хто ввійшов.
// Розклад переноситься в аркуш «Розклад» таблиці сайту (його можна правити руками — див. нижче);
// сайт читає вже аркуш. Скрипт ходить у «Стежину» від імені одного акаунта: його refresh-токен лежить у властивості скрипта
// STEZHYNA_REFRESH (вносиш руками: Налаштування проєкту → Властивості скрипта). Supabase щоразу видає
// новий refresh-токен — скрипт сам записує його назад, тож токен «живе», поки ним користуємось.
// Публічний anon-ключ «Стежини» скрипт сам дістає з її сторінки (і помітить, якщо його змінять).
// Місто — властивість STEZHYNA_CITY (типово lviv_27). Перший запуск і перевірка — функція stezhynaCheck().
// Сайт отримує лише розклад: час, назву, позначку, тему, відповідальних і чергових.
// Службові нотатки (staff_notes) та id людей сюди не потрапляють.
const STZ_DB = "https://db.ual.ua", STZ_SITE = "https://stezhyna.ual.ua", STZ_SCHEMA = "stezhyna", STZ_DAYS = 14;
const STZ_ROLES = [["mentor_duty", "Черговий ментор"], ["student_admin", "Студ. адмін"], ["student_duty", "Чергові"],
                   ["mentor_night", "Нічний ментор"], ["mentor_off", "Вихідний ментор"]];
const STZ_MSG = {
  setup: "Розклад ще не підключено до «Стежини»",
  auth: "Зв'язок зі «Стежиною» розірвався: адміністраторам треба оновити токен",
  down: "«Стежина» зараз не відповідає. Спробуй трохи пізніше",
};
const stzErr_ = (kind, detail) => { const e = new Error("Стежина: " + kind + (detail ? " · " + detail : "")); e.stz = kind; return e; };

// anon-ключ — публічний (він у коді сторінки «Стежини»), але міняється разом із їхньою базою
function stzAnon_(fresh) {
  if (!fresh) { try { const c = cache_().get("stzAnon"); if (c) return c; } catch (e) {} }
  const get = (u) => UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true });
  const page = get(STZ_SITE + "/?_v=" + Date.now());
  const js = page.getResponseCode() === 200 && page.getContentText().match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);
  if (!js) throw stzErr_("down", "немає сторінки");
  const m = get(STZ_SITE + js[0]).getContentText().match(/url:"https:\/\/db\.ual\.ua",anonKey:"([A-Za-z0-9._-]+)"/);
  if (!m) throw stzErr_("down", "не знайшов anon-ключ");
  try { cache_().put("stzAnon", m[1], 21600); } catch (e) {}
  return m[1];
}

// Короткий access-токен (живе ~1 год). Оновлення — під замком: refresh-токен одноразовий,
// і два одночасні оновлення одним токеном Supabase сприйме як крадіжку й закриє сесію.
function stzAccess_(force) {
  const hit = () => { try { return cache_().get("stzAccess"); } catch (e) { return null; } };
  if (!force && hit()) return hit();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (!force && hit()) return hit();
    const rt = String(PROPS.getProperty("STEZHYNA_REFRESH") || "").trim();
    if (!rt) throw stzErr_("setup");
    const call = (anon) => UrlFetchApp.fetch(STZ_DB + "/auth/v1/token?grant_type=refresh_token", {
      method: "post", contentType: "application/json", headers: { apikey: anon },
      payload: JSON.stringify({ refresh_token: rt }), muteHttpExceptions: true });
    let r = call(stzAnon_());
    if (r.getResponseCode() === 401) r = call(stzAnon_(true));         // ключ могли змінити
    let j = {};
    try { j = JSON.parse(r.getContentText()); } catch (e) {}
    const code = r.getResponseCode();
    if (code !== 200 || !j.access_token) {
      if (code >= 400 && code < 500) throw stzErr_("auth", code + " " + (j.error_code || j.msg || j.error || ""));
      throw stzErr_("down", "token " + code);
    }
    if (j.refresh_token && j.refresh_token !== rt) PROPS.setProperty("STEZHYNA_REFRESH", j.refresh_token);
    PROPS.setProperty("STEZHYNA_OK", stamp_(new Date()));
    try { cache_().put("stzAccess", j.access_token, Math.max(60, Math.min(21600, (Number(j.expires_in) || 3600) - 300))); } catch (e) {}
    return j.access_token;
  } finally { lock.releaseLock(); }
}

// Кілька запитів до бази за раз; на 401 — один повтор зі свіжим токеном
function stzFetchAll_(reqs) {
  const anon = stzAnon_();
  const build = (tok) => reqs.map((q) => ({
    url: STZ_DB + "/rest/v1/" + q.path, method: q.body ? "post" : "get", muteHttpExceptions: true,
    contentType: "application/json", payload: q.body ? JSON.stringify(q.body) : undefined,
    headers: { apikey: anon, Authorization: "Bearer " + tok, "Accept-Profile": STZ_SCHEMA, "Content-Profile": STZ_SCHEMA } }));
  let rs = UrlFetchApp.fetchAll(build(stzAccess_()));
  if (rs.some((r) => r.getResponseCode() === 401)) rs = UrlFetchApp.fetchAll(build(stzAccess_(true)));
  return rs.map((r) => {
    if (r.getResponseCode() !== 200) throw stzErr_(r.getResponseCode() === 401 ? "auth" : "down", "rest " + r.getResponseCode());
    return JSON.parse(r.getContentText() || "null");
  });
}

const stzTime_ = (t) => String(t || "").slice(0, 5);
function stzDay_(d) {
  if (!d || !d.is_published) return null;
  const roles = {};
  (d.duties || []).forEach((x) => {
    const p = String(x.person || "").trim();
    if (!p) return;
    (roles[x.role] = roles[x.role] || []).indexOf(p) < 0 && roles[x.role].push(p);
  });
  const items = (d.entries || []).slice()
    .sort((a, b) => stzTime_(a.starts_at).localeCompare(stzTime_(b.starts_at)) || (a.order_index || 0) - (b.order_index || 0))
    .map((x) => {
      const o = { s: stzTime_(x.starts_at), t: String(x.title || "").trim() };
      const e = stzTime_(x.ends_at);
      if (e && e !== o.s) o.e = e;
      if (x.marker_code) o.m = String(x.marker_code);
      if (x.theme) o.th = String(x.theme);
      if (x.location) o.loc = String(x.location);
      if (x.responsible) o.who = String(x.responsible);
      if (x.notes) o.n = String(x.notes);
      if (x.outside_osered) o.out = true;
      return o;
    }).filter((x) => x.t);
  return { title: d.title ? String(d.title) : "", duty: STZ_ROLES.filter(([r]) => roles[r]).map(([r, label]) => ({ r: label, p: roles[r] })), items };
}

// Цей і наступний тиждень зі «Стежини» (з понеділка) + позначки (КСП → «Командний спорт»)
function stzFetch_() {
  const city = String(settings_()[SET_STZ_CITY] || PROPS.getProperty("STEZHYNA_CITY") || "lviv_27").trim();
  const now = new Date(), mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12);
  const keys = Array.from({ length: STZ_DAYS }, (_, i) => dayKey_(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i, 12)));
  const res = stzFetchAll_([{ path: "schedule_markers?select=code,name,category&is_active=eq.true&order=order_index.asc" }]
    .concat(keys.map((k) => ({ path: "rpc/schedule_day", body: { p_date: k, p_city: city } }))));
  const markers = {};
  (res[0] || []).forEach((m) => { if (m.code) markers[m.code] = { n: String(m.name || ""), c: String(m.category || "") }; });
  const days = {};
  keys.forEach((k, i) => { const d = stzDay_(res[i + 1]); if (d) days[k] = d; });
  return { keys, days, markers };
}

// ---------------------------------------------------------------------------
// Аркуш «Розклад» у таблиці сайту — те, що бачить сайт.
// Скрипт кожні 15 хв переносить сюди розклад зі «Стежини». Рядок із галочкою «Не замінювати»
// синхронізація не чіпає, і він ЗАМІНЮЄ пункт «Стежини» з тим самим часом початку
// (для чергових — ту саму роль, для «Назви дня» — назву). Галочка + порожня назва — сховати пункт.
// День, якого «Стежина» не віддала (ще не опублікований або «Стежина» лежить), лишається як є —
// тож розклад можна скласти руками. Минулі дні сховані фільтром; старші за 60 днів — видаляються.
// ---------------------------------------------------------------------------
const SHEET_SCHED = "Розклад", SHEET_SCHED_DENY = "Розклад · без доступу";   // другий — старий, переноситься в «Бани»
const SC_DATE = 1, SC_TYPE = 2, SC_START = 3, SC_END = 4, SC_TITLE = 5, SC_MARK = 6, SC_THEME = 7, SC_LOC = 8,
      SC_WHO = 9, SC_NOTE = 10, SC_OUT = 11, SC_LOCK = 12, SC_SRC = 13, SC_COLS = 13;
const SC_HEAD = ["Дата", "Тип", "Початок", "Кінець", "Назва / хто", "Позначка", "Тема", "Місце", "Відповідальні", "Примітка",
                 "Поза осередком", "Не замінювати", "Звідки"];
const SC_ITEM = "Пункт", SC_DAYTITLE = "Назва дня", SC_FROM_STZ = "Стежина", SC_FROM_HAND = "вручну";
const SC_TYPES = [SC_DAYTITLE].concat(STZ_ROLES.map((r) => r[1]), [SC_ITEM]);
const SC_KEEP_DAYS = 60, SC_TOKEN_ROW = 5;      // клітинка для токена: праворуч від таблиці (колонка O), рядок 5
const SC_FILTER_FORMULA = '=NOT(A2+(A2="")*999999<TODAY())';

function setupSchedule_(site) {
  let sh = site.getSheetByName(SHEET_SCHED);
  if (!sh) {
    sh = site.insertSheet(SHEET_SCHED);
    bold_(sh, SC_HEAD);
    sh.setFrozenRows(1);
    sh.getRange(2, SC_DATE, 999, 1).setNumberFormat("dd.MM.yyyy (ddd)");
    sh.getRange(2, SC_START, 999, 2).setNumberFormat("@");                     // час — текстом «09:30», без перетворень
    sh.getRange(2, SC_TYPE, 999, 1).setDataValidation(listRule_(SC_TYPES));
    sh.getRange(2, SC_OUT, 999, 2).insertCheckboxes();
    [[SC_DATE, 130], [SC_TYPE, 130], [SC_START, 70], [SC_END, 70], [SC_TITLE, 300], [SC_MARK, 80], [SC_THEME, 200],
     [SC_LOC, 220], [SC_WHO, 160], [SC_NOTE, 200], [SC_OUT, 110], [SC_LOCK, 120], [SC_SRC, 90]].forEach(([c, w]) => sh.setColumnWidth(c, w));
    sh.getRange(1, SC_COLS + 2).setValue("Розклад для сторінки «Розклад» на сайті. Кожні 15 хв скрипт оновлює його зі «Стежини».\n"
      + "✏️ Щоб змінити пункт — виправ рядок і постав галочку «Не замінювати»: синхронізація його не чіпатиме, а пункт «Стежини» з тим самим "
      + "часом початку (чергового з тією ж роллю) сховає.\n➕ Свій пункт — додай рядок (дата, тип «Пункт», час, назва) з галочкою.\n"
      + "🙈 Прибрати пункт «Стежини» — галочка й порожня назва.\n🛟 «Стежина» лежить або день ще не опублікований — пиши розклад сам: "
      + "дні, яких «Стежина» не віддала, не перезаписуються.\nМинулі дні сховані фільтром (зняти — «Фільтр» у колонці «Дата»).").setWrap(true);
    sh.setColumnWidth(SC_COLS + 2, 420);
  }
  if (!sh.getFilter()) sh.getRange(1, 1, sh.getMaxRows(), SC_COLS).createFilter();
  sh.getFilter().setColumnFilterCriteria(SC_DATE, SpreadsheetApp.newFilterCriteria().whenFormulaSatisfied(SC_FILTER_FORMULA).build());

  // старі службові клітинки праворуч (стан і токен тепер у «Налаштуваннях»)
  [2, SC_TOKEN_ROW - 1, SC_TOKEN_ROW].forEach((r) => { const c = sh.getRange(r, SC_COLS + 2); if (/^[✅❌🔑⚠]/.test(String(c.getValue()))) c.setValue(""); });
  return sh;
}

// «9:00», «9.00», час-дата з таблиці → «09:00»
function scTime_(v) {
  if (v instanceof Date) return stamp_(v, "HH:mm");
  const m = String(v == null ? "" : v).trim().match(/^(\d{1,2})[:.\s](\d{2})/);
  return m ? (m[1].length === 1 ? "0" : "") + m[1] + ":" + m[2] : "";
}
function scDate_(v) {
  if (v instanceof Date) return dayKey_(v);
  const m = String(v == null ? "" : v).trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  return m ? m[3] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[1]).slice(-2) : "";
}
const scDateObj_ = (k) => { const p = k.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };

function scRead_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, SC_COLS).getValues().map((r) => ({
    d: scDate_(r[SC_DATE - 1]), type: String(r[SC_TYPE - 1] || "").trim() || SC_ITEM, s: scTime_(r[SC_START - 1]), e: scTime_(r[SC_END - 1]),
    t: String(r[SC_TITLE - 1] || "").trim(), m: String(r[SC_MARK - 1] || "").trim(), th: String(r[SC_THEME - 1] || "").trim(),
    loc: String(r[SC_LOC - 1] || "").trim(), who: String(r[SC_WHO - 1] || "").trim(), n: String(r[SC_NOTE - 1] || "").trim(),
    out: r[SC_OUT - 1] === true, lock: r[SC_LOCK - 1] === true, src: String(r[SC_SRC - 1] || "").trim(),
    blank: r.every((v) => v === "" || v === false || v == null), raw0: r[SC_DATE - 1],
  })).filter((x) => !x.blank);                                                 // рядки без дати теж тримаємо: їх, може, саме заповнюють
}
const scOrder_ = (x) => (SC_TYPES.indexOf(x.type) < 0 ? SC_TYPES.length : SC_TYPES.indexOf(x.type));
const scRow_ = (x) => [x.d ? scDateObj_(x.d) : x.raw0 == null ? "" : x.raw0, x.type].concat(["s", "e", "t", "m", "th", "loc", "who", "n"].map((f) => x[f] || ""),
  [!!x.out, !!x.lock, x.src || (x.lock ? SC_FROM_HAND : "")]);

// Злиття: дні, що прийшли зі «Стежини», замінюються (крім рядків із галочкою), решта — як були
function scMerge_(rows, fetched) {
  const oldest = dayKey_(new Date(Date.now() - SC_KEEP_DAYS * 864e5));
  const out = rows.filter((x) => !x.d || (x.d >= oldest && (!fetched[x.d] || x.lock)));
  Object.keys(fetched).forEach((k) => {
    const day = fetched[k], locked = rows.filter((x) => x.d === k && x.lock);
    const taken = (type, s) => locked.some((x) => x.type === type && (type !== SC_ITEM || x.s === s));
    if (day.title && !taken(SC_DAYTITLE)) out.push({ d: k, type: SC_DAYTITLE, s: "", e: "", t: day.title, src: SC_FROM_STZ });
    day.duty.forEach((x) => { if (!taken(x.r)) out.push({ d: k, type: x.r, s: "", e: "", t: x.p.join(", "), src: SC_FROM_STZ }); });
    day.items.forEach((it) => {
      if (taken(SC_ITEM, it.s)) return;
      out.push({ d: k, type: SC_ITEM, s: it.s, e: it.e || "", t: it.t, m: it.m || "", th: it.th || "", loc: it.loc || "", who: it.who || "", n: it.n || "", out: !!it.out, src: SC_FROM_STZ });
    });
  });
  return out.sort((a, b) => (!a.d - !b.d) || a.d.localeCompare(b.d) || scOrder_(a) - scOrder_(b) || a.s.localeCompare(b.s));   // без дати — у кінці
}

function scWrite_(sh, rows) {
  // getLastRow рахує й порожні рядки з галочками (FALSE), тож межу даних шукаємо самі
  const raw = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, SC_COLS).getValues() : [];
  const isBlank = (r) => r.every((v) => v === "" || v === false || v == null);
  let used = raw.length;
  while (used > 0 && isBlank(raw[used - 1])) used--;
  const vals = rows.map(scRow_);
  const norm = (r) => r.map((c, j) => (j === SC_DATE - 1 ? scDate_(c) || c : j === SC_START - 1 || j === SC_END - 1 ? scTime_(c) : c == null ? "" : c));
  if (JSON.stringify(raw.slice(0, used).map(norm)) === JSON.stringify(vals.map(norm))) return false;
  if (vals.length) sh.getRange(2, 1, vals.length, SC_COLS).setValues(vals);
  if (used > vals.length) sh.getRange(vals.length + 2, 1, used - vals.length, SC_COLS)
    .setValues(Array.from({ length: used - vals.length }, () => ["", "", "", "", "", "", "", "", "", "", false, false, ""]));
  refreshFilter_(sh);
  return true;
}

// Токен можна вставити просто в клітинку аркуша «Розклад» (якщо властивості скрипта не зберігаються):
// забираємо у властивості, клітинку чистимо. Токен одноразовий — після першого ж оновлення він уже нічого не відкриває.
function scTakeToken_() {
  const se = settingsSheet_(), r = settingRow_(se, SET_STZ_TOKEN);
  if (!r) return false;
  const cell = se.getRange(r, 2), v = String(cell.getValue() || "").trim();
  if (!v) return false;
  if (!/^[A-Za-z0-9._-]{6,}$/.test(v)) { setSetting_(SET_STZ_STATE, "⚠️ У «" + SET_STZ_TOKEN + "» не токен — встав лише сам токен, без лапок і пробілів"); cell.setValue(""); return false; }
  PROPS.setProperty("STEZHYNA_REFRESH", v);
  try { cache_().removeAll(["stzAccess"]); } catch (e) {}
  cell.setValue("");
  setSetting_(SET_STZ_STATE, "✅ Токен прийнято " + stamp_(new Date()));
  return true;
}

// Синхронізація зі «Стежиною» → аркуш. Повертає {ok, kind?, days, changed}
function scSync_() {
  const sh = siteSheet_(SHEET_SCHED) || setupSchedule_(site_());
  scTakeToken_();
  const say = (t) => { try { setSetting_(SET_STZ_STATE, t); } catch (e) {} };
  let got;
  try { got = stzFetch_(); }
  catch (err) {
    const kind = (err && err.stz) || "down";
    say("❌ " + stamp_(new Date()) + " — " + (STZ_MSG[kind] || STZ_MSG.down) + ". На сайті — те, що зараз в аркуші.");
    console.warn(String(err && err.message || err));
    return { ok: false, kind, days: 0, changed: false };
  }
  if (Object.keys(got.markers).length) PROPS.setProperty("STEZHYNA_MARKERS", JSON.stringify(got.markers));
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let changed = false;
  try { changed = scWrite_(sh, scMerge_(scRead_(sh), got.days)); }
  finally { lock.releaseLock(); }
  if (changed) dropCache_(["sched"]);
  PROPS.setProperty("STEZHYNA_SYNC", stamp_(new Date(), "dd.MM HH:mm"));
  say("✅ " + stamp_(new Date()) + " — оновлено зі «Стежини» (днів: " + Object.keys(got.days).length + ")");
  return { ok: true, days: Object.keys(got.days).length, changed };
}

// Для сайту: цей і наступний тиждень з аркуша
function schedule_() {
  return cached_("sched", () => {
    const now = new Date(), mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12);
    const from = dayKey_(mon), to = dayKey_(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + STZ_DAYS - 1, 12));
    const sh = siteSheet_(SHEET_SCHED), days = {};
    (sh ? scRead_(sh) : []).filter((x) => x.d >= from && x.d <= to).sort((a, b) => a.d.localeCompare(b.d) || a.s.localeCompare(b.s)).forEach((x) => {
      if (!x.t) return;                                                        // порожня назва — сховано
      const day = days[x.d] = days[x.d] || { title: "", duty: [], items: [] };
      if (x.type === SC_DAYTITLE) day.title = x.t;
      else if (x.type !== SC_ITEM && SC_TYPES.indexOf(x.type) >= 0) day.duty.push({ r: x.type, p: x.t.split(/\s*[,;\n]\s*/).filter(Boolean) });
      else {
        const o = { s: x.s, t: x.t };
        if (x.e && x.e !== x.s) o.e = x.e;
        ["m", "th", "loc", "who", "n"].forEach((f) => { if (x[f]) o[f] = x[f]; });
        if (x.out) o.out = true;
        day.items.push(o);
      }
    });
    Object.keys(days).forEach((k) => days[k].duty.sort((a, b) => SC_TYPES.indexOf(a.r) - SC_TYPES.indexOf(b.r)));
    let markers = {};
    try { markers = JSON.parse(PROPS.getProperty("STEZHYNA_MARKERS") || "{}"); } catch (e) {}
    return { today: dayKey_(now), from, to, days, markers, at: String(PROPS.getProperty("STEZHYNA_SYNC") || "") };
  });
}


// Запусти вручну після того, як вписав STEZHYNA_REFRESH: створює аркуші, тягне розклад, ставить тригер на кожні 15 хв.
function stezhynaCheck() {
  try { cache_().removeAll(["stzAccess", "sched"]); } catch (e) {}
  setupSchedule_(site_());
  ScriptApp.getProjectTriggers().forEach((t) => { if (t.getHandlerFunction() === "stezhynaKeepAlive") ScriptApp.deleteTrigger(t); });
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === "stezhynaSync"))
    ScriptApp.newTrigger("stezhynaSync").timeBased().everyMinutes(15).create();
  const r = scSync_();
  if (r.ok) Logger.log("✅ «Стежина» відповідає. Днів у розкладі: " + r.days + (r.changed ? " — аркуш «Розклад» оновлено" : " — без змін"));
  else Logger.log("❌ " + (STZ_MSG[r.kind] || STZ_MSG.down) + ". Аркуш «Розклад» не змінено.");
}
// Тригер кожні 15 хв (і він же тримає токен «Стежини» живим)
function stezhynaSync() {
  if (!PROPS.getProperty("STEZHYNA_REFRESH") && !scTakeToken_()) return;
  scSync_();
}

// ============================================================================
// Веб-застосунок
// ============================================================================
// ============================================================================
// Швидкий сервер (Cloudflare Worker, папка edge/ у репозиторії).
// Apps Script відповідає 1–3 с, Worker — десятки мілісекунд. Тому Apps Script складає знімок усього, що
// бачать люди (розділи, повідомлення, бани, сесії — коди сесій лише як SHA-256), і надсилає його Worker'у;
// сайт читає вже з Worker'а. Запис (F4, книжки, вхід) і далі йде в Apps Script.
// Налаштування: «Швидкий сервер: адреса» в «Налаштуваннях» + секрет EDGE_SECRET у властивостях скрипта
// (функція edgeSecret() створить його й покаже в журналі виконання). Без адреси все працює як раніше.
// Знімок надсилається, коли щось змінилося (тригер onEdgeTick щохвилини), і щонайменше раз на EDGE_BEAT_MIN хв.
// ============================================================================
const SET_EDGE_URL = "Швидкий сервер: адреса", SET_EDGE_STATE = "Швидкий сервер: стан";
const EDGE_EVERY_MIN = 10, EDGE_BEAT_MIN = 20;
function edgeDirty_() { try { cache_().put("edgeDirty", "1", 21600); } catch (e) {} }
const hex_ = (bytes) => bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, "0")).join("");
const sha_ = (s) => hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8));
// Адресу з «Налаштувань» запам'ятовуємо (властивість EDGE_URL) при першому знімку. Якщо її потім змінили в таблиці,
// знімок (а з ним секрет і всі сесії) і далі йде на стару адресу, доки зміну не підтвердять функцією edgeTrustUrl()
// у редакторі скрипта: так той, хто має доступ лише до таблиці, не перенаправить секрет на свій сервер.
function edgeConf_() {
  const url = String(settings_()[SET_EDGE_URL] || "").trim().replace(/\/+$/, ""), key = PROPS.getProperty("EDGE_SECRET");
  if (!/^https:\/\//.test(url) || !key) return null;
  const pinned = PROPS.getProperty("EDGE_URL");
  if (!pinned) { PROPS.setProperty("EDGE_URL", url); return { url, key }; }
  return pinned === url ? { url, key } : { url: pinned, key, changed: url };
}
// Запусти вручну, якщо справді переніс Worker на нову адресу (вписану в «Налаштування»)
function edgeTrustUrl() {
  const url = String(settings_()[SET_EDGE_URL] || "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//.test(url)) { Logger.log("У «" + SET_EDGE_URL + "» немає адреси https://…"); return; }
  PROPS.setProperty("EDGE_URL", url);
  Logger.log("✅ Нова адреса Worker'а прийнята: " + url);
  edgePush_(true);
}
// Секрет для Worker'а: запусти один раз і встав показане значення в `npx wrangler secret put EDGE_SECRET`
// Журнал виконання бачать усі редактори проєкту, тому повністю секрет показується лише щойно створений.
// Потрібно ще раз (або він міг потрапити не туди) — edgeSecretNew(): новий секрет, старий перестає діяти.
function edgeSecret() {
  let key = PROPS.getProperty("EDGE_SECRET");
  if (key) { Logger.log("EDGE_SECRET уже є (" + key.slice(0, 4) + "…). Новий: функція edgeSecretNew()"); return; }
  return edgeSecretNew();
}
function edgeSecretNew() {
  const key = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  PROPS.setProperty("EDGE_SECRET", key);
  Logger.log("EDGE_SECRET = " + key + "\nВстав його: npx wrangler secret put EDGE_SECRET. До того Worker відповідатиме «запасним шляхом» через Apps Script.");
  return key;
}
// Усе, що Worker'у треба, щоб відповідати як ?all=1. Логіка входу й банів — та сама, що в whoBySession_/hiddenFor_.
function edgeSnapshot_() {
  const ppl = people_(), devs = devices_(), sessions = {}, people = {};
  devs.rows.forEach((d) => { if (ppl.byName[d.name] && ppl.byName[d.name].ok && !sessionStale_(d)) sessions[sha_(d.session)] = { n: d.name, d: d.dev }; });
  // спільні розділи — один раз; ім'я й роль Worker підставляє сам
  const all = { ok: true, name: "", role: "", hide: [] }, shared = {};
  ["schedule", "f4cal", "members", "council", "bdays"].forEach((k) => { shared[k] = section_(k, all); });
  const sched0 = section_("schedule", { ok: true, name: "", role: "", hide: ["F4"] });   // для тих, у кого F4 «зник»
  ppl.list.forEach((name) => {
    const rec = ppl.byName[name];
    if (!rec.ok) return;
    const nb = bansFor_(name, []);
    const who = { ok: true, name, role: rec.role, hide: nb.filter((x) => x !== BAN_ALL) };
    people[name] = { r: rec.role, nb, notices: noticesFor_(name), f4: who.hide.indexOf("F4") >= 0 ? HIDDEN_ : section_("f4", who) };
  });
  const bans = {};
  bans_().forEach((b) => { (bans[b.k] = bans[b.k] || []).indexOf(b.what) < 0 && bans[b.k].push(b.what); });
  return { v: Date.now(), gate: gateOn_(), maint: maint_(), notices: noticesFor_(""), members: MEMBER_SECTIONS, all: BAN_ALL, books: "Бібліотека",
           labels: SEC_LABEL, f4test: f4Test_(), sessions, people, bans, shared, schedNoF4: sched0 };
}
function edgePush_(force) {
  const conf = edgeConf_();
  if (!conf) return "off";
  if (conf.changed) { try { setSetting_(SET_EDGE_STATE, "⚠️ " + stamp_(new Date()) + " · адресу в таблиці змінено на " + conf.changed.slice(0, 80) + " — знімок і далі йде на " + conf.url + ". Якщо зміна справжня, запусти edgeTrustUrl() у редакторі скрипта."); } catch (e) {} }
  const snap = edgeSnapshot_(), body = JSON.stringify(snap);
  const hash = sha_(JSON.stringify(Object.assign({}, snap, { v: 0 })));
  const at = Number(PROPS.getProperty("edgeAt") || 0);
  if (!force && hash === PROPS.getProperty("edgeHash") && Date.now() - at < EDGE_BEAT_MIN * 60000) return "same";
  const r = UrlFetchApp.fetch(conf.url + "/snapshot", { method: "post", contentType: "application/json", payload: body,
                                                       headers: { Authorization: "Bearer " + conf.key }, muteHttpExceptions: true });
  const ok = r.getResponseCode() === 200;
  if (ok) { PROPS.setProperty("edgeHash", hash); PROPS.setProperty("edgeAt", String(Date.now())); }
  if (!conf.changed || !ok) try { setSetting_(SET_EDGE_STATE, (ok ? "✅ " : "❌ ") + stamp_(new Date()) + (ok ? " · " + Math.round(body.length / 1024) + " КБ" : " · " + r.getResponseCode() + " " + String(r.getContentText()).slice(0, 120))); } catch (e) {}
  return ok ? "sent" : "error";
}
// Щохвилини: якщо щось змінилося (edgeDirty_) або давно не надсилали — новий знімок
function onEdgeTick() {
  if (!edgeConf_()) return;
  const dirty = (() => { try { return cache_().get("edgeDirty"); } catch (e) { return "1"; } })();
  const age = Date.now() - Number(PROPS.getProperty("edgeLook") || 0);
  if (!dirty && age < EDGE_EVERY_MIN * 60000) return;
  // Без LockService: спільне блокування скрипта потрібне входу, F4 і книжкам — знімок не має їх затримувати.
  // Від двох знімків одночасно береже позначка в кеші.
  const c = cache_();
  if (c.get("edgeBusy")) return;
  c.put("edgeBusy", "1", 240);
  try {
    try { c.removeAll(["edgeDirty"]); } catch (e) {}
    PROPS.setProperty("edgeLook", String(Date.now()));
    edgePush_(false);
  } finally { try { c.removeAll(["edgeBusy"]); } catch (e) {} }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
const whoJson_ = (who) => (who && who.ok ? { who: "ok", name: who.name, role: who.role } : { who: "none" });

// Розділи «лише для своїх». Кожен — функція (who) → відповідь, як у окремого запиту (?schedule=1 тощо).
// Їх же віддає один запит ?all=1 (core.js: усе за раз, сторінки беруть із кешу браузера)
// і знімок для швидкого сервера (edgeSnapshot_).
const NEED_LOGIN_ = { ok: false, auth: false, error: "Спершу підтверди, хто ти" };
const SEC_LABEL = { schedule: "Розклад", f4cal: "F4", f4: "F4", members: "Учасники", council: "Самоврядування", bdays: "Дні народження" };
function secSchedule_(who) {
  const sc = schedule_(), f4 = {};
  if (!isHidden_(who, "F4")) {                       // хто на F4 (лише дозволені) — з тієї ж таблиці, що й «Розклад F4»
    const fc = f4cal_();
    Object.keys(fc.days).forEach((k) => { if (k >= sc.from && k <= sc.to) { const y = fc.days[k].filter((x) => x.s === "yes").map((x) => x.n); if (y.length) f4[k] = y; } });
  }
  return Object.assign({ ok: true, name: who.name, f4 }, sc);
}
const secF4cal_ = (who) => Object.assign({ ok: true, name: who.name }, f4cal_());
function secMembers_(who) {
  const ppl = people_(), heads = [], mentors = [], students = [];
  ppl.list.forEach((n) => {
    if (n === TEST_ACCOUNT) return;
    const r = ppl.byName[n].role;
    (r === ROLE_HEAD ? heads : r === ROLE_MENTOR ? mentors : students).push(n);
  });
  return { ok: true, name: who.name, role: who.role, heads, mentors, students, left: ppl.left };
}
const secCouncil_ = (who) => ({ ok: true, name: who.name, rows: council_(), depts: depts_(), leads: D_LEADS, member: D_MEMBER, mentor: D_MENTOR,
  cur: CADS.indexOf(curCad_()) });
const secBdays_ = () => ({ ok: true, people: bdays_() });
function secF4_(who) {
  const test = f4Test_(), allowed = f4Allowed_(who.role, test);
  return { ok: true, test, allowed, name: who.name, role: who.role, mine: allowed ? myF4_(who.name) : [], reasons: allowed ? f4Reasons_() : [],
           ban: f4BanInfo_(who.name), closed: allowed ? f4Closed_() : [], last: dayKey_(f4LastDay_()), gap: f4Gap_() };
}
const SECTIONS_ = { schedule: secSchedule_, f4cal: secF4cal_, members: secMembers_, council: secCouncil_, bdays: secBdays_, f4: secF4_ };
// Відповідь розділу з перевірками входу й «зникання»
function section_(key, who) {
  if (!who || !who.ok) return key === "f4" ? Object.assign({ test: f4Test_() }, NEED_LOGIN_) : NEED_LOGIN_;
  if (isHidden_(who, SEC_LABEL[key])) return HIDDEN_;
  try { return SECTIONS_[key](who); } catch (err) { return { ok: false, error: "Помилка: " + err.message }; }
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.check || p.all) {
    const dev = cleanDev_(p.device), b = blockOf_(dev);
    const res = { ok: true, block: b === BLOCK_SITE ? "site" : b ? "books" : "", gate: gateOn_(), who: "" };
    res.notices = noticesFor_("");
    res.maint = maint_();
    res.hide = hiddenFor_(null, dev);                           // { "Розділ": "текст" } — що зараз на тех роботах                  // для гостей — лише «Усім (і гостям)»; нижче замінимо, якщо людина впізнана
    let who = null;
    if (cleanToken_(p.token)) {
      who = whoBySession_(p.token, dev, p.type, p.ua);
      if (who && who.block === BLOCK_SITE) { res.block = "site"; res.who = "blocked"; return json_(res); }   // вхід не скидаємо — після розблокування все запрацює
      Object.assign(res, whoJson_(who));
      if (who && who.newToken) res.newToken = who.newToken;
      if (who && who.ok) res.notices = noticesFor_(who.name);
      res.hide = hiddenFor_(who, dev);             // які розділи «зникають» (бани; гостям — ще й розділи лише для своїх)
      res.sched = res.hide.indexOf("Розклад") < 0; // для старого core.js
      if (who && who.ok && p.page) presence_(who.name, String(p.page).slice(0, 80), String(p.ua || "").slice(0, 40), false);
    }
    if (p.all) {                                   // усе одним запитом: сторінки показують це з кешу браузера
      res.data = {};
      Object.keys(SECTIONS_).forEach((k) => { res.data[k] = section_(k, who); });
      res.v = Date.now();
    }
    return json_(res);
  }
  if (p.students) return json_({ ok: true, students: [] });   // список імен без входу більше не віддаємо: на «Хто ти воїн?» ім'я вписують руками
  if (p.req) {                                       // статус запиту доступу
    const id = String(p.req).replace(/[^a-z0-9]/gi, "").slice(0, 40);
    const row = accessRows_().rows.find((r) => String(r[0]) === id);
    if (!row) return json_({ ok: false, error: "Запит не знайдено" });
    const status = String(row[7]).trim();
    if (status === ACC_DONE) return json_({ ok: true, status: "ok", name: String(row[2]).trim(), token: String(row[8]).trim() });
    return json_({ ok: true, status: status === ACC_REJ ? "rejected" : "pending" });
  }
  // окремі розділи (старі сторінки й запасний шлях)
  const one = { birthdays: "bdays", council: "council", members: "members", schedule: "schedule", f4cal: "f4cal", f4: "f4" };
  for (const q in one) if (p[q]) return json_(section_(one[q], whoBySession_(p.token)));
  // Імена (хто взяв книжку, список людей) — лише тим, хто ввійшов; гостям — тільки «вільна / на руках»
  const viewer = cleanToken_(p.token) ? whoBySession_(p.token) : null, member = !!(viewer && viewer.ok);
  return json_({ ok: true, loans: member ? loans_() : guestLoans_(), students: member ? people_().list : [], catalog: catalog_().map((b) => b.id).sort().join(",") });
}

const BAD_LINK_ = "Посилання недійсне або вже замінене новим. Впиши своє прізвище та ім'я нижче — адміністратор підтвердить, або попроси в нього нове посилання.";
function doPost(e) {
  let d = {};
  try { d = JSON.parse(e.postData.contents || "{}"); } catch (err) { return json_({ ok: false, error: "Некоректний запит" }); }
  const dev = cleanDev_(d.device);
  const ua = String(d.ua || "").slice(0, 60);
  const type = typeOf_(d);
  // запис у F4 — завжди за свіжими рядками таблиці, не з кешу
  if (/^f4/.test(String(d.action))) { delete memo_.f4rows; try { cache_().removeAll(["f4rows"]); } catch (e) {} }

  // Перегляд сторінки — просто записуємо в логи
  if (d.action === "view") {
    // проти спаму: та сама сторінка з того самого пристрою — раз на 10 хв, з пристрою — до 60 за годину, усього — до 400 за 10 хв
    const pg = String(d.page || "").slice(0, 80);
    if (!dev || throttle_("v:" + dev + ":" + pg, 1, 600) || throttle_("vd:" + dev, 60, 3600) || throttle_("vg", 400, 600)) return json_({ ok: true });
    const who = whoBySession_(d.token, dev, type, ua);
    // гості (без входу) можуть міняти код пристрою скільки завгодно — їхні перегляди пишемо з малим спільним лімітом,
    // щоб спамом не витерти «Логи» (там лише MAX_EVENTS рядків)
    if (!(who && who.ok) && throttle_("vguest", 20, 600)) return json_({ ok: true });
    logEvent_(blockOf_(dev) === BLOCK_SITE ? "Перегляд (заблоковано)" : "Перегляд", d.page, who ? who.name : "", dev, type, String(d.title || "") + (ua ? " · " + ua : ""));
    return json_({ ok: true });
  }

  // Підтвердження до звіту F4: один файл за запит (base64), лише власник заявки й лише поки відкрито вікно звіту.
  // Перевірка кількості, створення файлу й запис у клітинку — під одним блокуванням, щоб паралельні
  // завантаження не перевищили ліміт PROOF_MAX_FILES.
  if (d.action === "f4file") {
    const who = whoBySession_(d.token, dev, type, ua);
    if (!who || !who.ok) return json_({ ok: false, auth: false, error: "Спершу підтверди, хто ти" });
    if (isHidden_(who, "F4")) return json_(HIDDEN_);
    const mime = String(d.mime || "").slice(0, 120);
    if (!PROOF_MIME.test(mime)) return json_({ ok: false, error: "Такий тип файлу не підходить — фото, відео, аудіо, PDF чи документ" });
    let bytes;
    try { bytes = Utilities.base64Decode(String(d.data || "")); } catch (e) { return json_({ ok: false, error: "Файл пошкоджено, спробуй ще раз" }); }
    if (!bytes.length) return json_({ ok: false, error: "Порожній файл" });
    if (bytes.length > PROOF_MAX_BYTES) return json_({ ok: false, error: "Файл більший за 10 МБ — завантаж його на Диск чи YouTube і встав посилання в текст звіту" });
    const orig = String(d.name || "файл").replace(/[\\/:*?"<>|\n\r]+/g, " ").trim().slice(0, 80) || "файл";
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) return json_({ ok: false, error: "Сервер зайнятий — спробуй ще раз за хвилинку" });
    let r;
    try {
      r = f4Rows_().find((x) => x.id === String(d.id || "") && x.name === who.name);
      if (!r) return json_({ ok: false, error: "Заявку не знайдено" });
      if (reportState_(r) !== "open") return json_({ ok: false, error: "Файли додають лише разом зі звітом — у день F4 або наступного дня до 23:59" });
      if (r.proof.length >= PROOF_MAX_FILES) return json_({ ok: false, error: "Можна додати не більше " + PROOF_MAX_FILES + " файлів", mine: myF4_(who.name) });
      const file = proofFolder_().createFile(Utilities.newBlob(bytes, mime, orig)).setName(stamp_(r.date, "yyyy-MM-dd") + " · " + who.name + " · " + orig);
      addLinkLine_(f4_().getSheetByName(SHEET_F4).getRange(r.row, F_PROOF), "📎 " + orig, file.getUrl());
      f4Changed_();
    } finally { lock.releaseLock(); }
    syncProofAccess_();
    logEvent_("F4: файл", stamp_(r.date, "dd.MM.yyyy"), who.name, dev, type, orig + " · " + Math.round(bytes.length / 1024) + " КБ");
    return json_({ ok: true, mine: myF4_(who.name) });
  }

  // Прибрати файл зі звіту (поки відкрито вікно звіту): рядок зникає з клітинки, файл — у кошик Диска.
  // Файл шукаємо за його ID на Диску (а не за номером у списку), щоб з двох вкладок не прибрати не той.
  if (d.action === "f4fileDel") {
    const who = whoBySession_(d.token, dev, type, ua);
    if (!who || !who.ok) return json_({ ok: false, auth: false, error: "Спершу підтверди, хто ти" });
    if (isHidden_(who, "F4")) return json_(HIDDEN_);
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) return json_({ ok: false, error: "Сервер зайнятий — спробуй ще раз за хвилинку" });
    let gone = null, r;
    try {
      r = f4Rows_().find((x) => x.id === String(d.id || "") && x.name === who.name);
      if (!r) return json_({ ok: false, error: "Заявку не знайдено" });
      if (reportState_(r) !== "open") return json_({ ok: false, error: "Змінювати файли можна лише до 23:59 наступного дня після F4" });
      const cell = f4_().getSheetByName(SHEET_F4).getRange(r.row, F_PROOF), items = linkLines_(cell);
      const fileId = String(d.fileId || "").replace(/[^-\w]/g, "");
      const i = fileId ? items.findIndex((x) => fileIdOf_(x.url) === fileId) : Number(d.index);
      if (!(i >= 0 && i < items.length)) return json_({ ok: false, error: "Файл не знайдено — можливо, його вже прибрали", mine: myF4_(who.name) });
      gone = items.splice(i, 1)[0];
      writeLinkLines_(cell, items);
      f4Changed_();
    } finally { lock.releaseLock(); }
    const fid = fileIdOf_(gone.url);
    if (fid) { try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) {} }
    logEvent_("F4: файл прибрано", stamp_(r.date, "dd.MM.yyyy"), who.name, dev, type, gone.label);
    return json_({ ok: true, mine: myF4_(who.name) });
  }

  // «Зрозуміло» на повідомленні — дописуємо людину в «Прочитали»
  if (d.action === "noticeSeen") {
    const who = whoBySession_(d.token, dev, type, ua);
    if (who && who.ok) noticeSeen_(String(d.id || "").replace(/[^a-z0-9]/gi, "").slice(0, 32), who.name);
    return json_({ ok: true });
  }

  // «Це не я» / «Вийти» на сайті: код сесії цього пристрою перестає діяти (рядок у «Пристроях» видаляється)
  if (d.action === "logout") {
    const token = cleanToken_(d.token);
    if (!token || throttle_("lo:" + (dev || "none"), 10, 600)) return json_({ ok: true });
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) return json_({ ok: false, error: "Сервер зайнятий — спробуй ще раз за хвилинку" });
    try {
      const sh = siteSheet_(SHEET_DEVICES), n = sh ? sh.getLastRow() - 1 : 0;
      if (n > 0) {
        const v = sh.getRange(2, 1, n, D_SESSION).getValues();
        for (let i = v.length - 1; i >= 0; i--) {
          if (String(v[i][D_SESSION - 1]).trim() !== token) continue;
          sh.deleteRow(i + 2);
          logEvent_("Вихід з пристрою", "", v[i][D_NAME - 1], v[i][D_DEV - 1], v[i][D_TYPE - 1], "людина вийшла на сайті");
        }
        dropCache_(["devices"]);
        countDevices_();
      }
    } finally { lock.releaseLock(); }
    return json_({ ok: true });
  }

  // Вкладку закрили або сховали — позначаємо «не на сайті»
  if (d.action === "bye") {
    const who = whoBySession_(d.token, dev, type, ua);
    if (who && who.ok) presence_(who.name, "", "", true);
    return json_({ ok: true });
  }

  // Усе, крім входу й запиту доступу, — лише для впізнаних. Чужі запити відсіюємо ще до блокування,
  // щоб спам не тримав чергу (LockService) і не заважав справжнім людям.
  const isOpen = d.action === "claim" || d.action === "access";
  const pre = isOpen ? null : whoBySession_(d.token, dev, type, ua);
  if (!isOpen && (!pre || !pre.ok)) {
    if (throttle_("anon", 300, 600)) return json_({ ok: false, error: "Забагато запитів — спробуй трохи пізніше" });
    const libAct = ["f4", "f4cancel", "f4report"].indexOf(d.action) < 0;
    return json_(libAct ? { ok: false, auth: false, error: "Спершу підтверди, хто ти", loans: guestLoans_() } : { ok: false, auth: false, error: "Спершу підтверди, хто ти" });
  }
  if (isOpen && throttle_("o:" + (dev || "none"), 10, 600)) {
    return json_({ ok: false, error: "Забагато спроб — зачекай кілька хвилин і спробуй ще раз" });
  }
  // Недійсне посилання — відповідаємо одразу, без блокування скрипта. Спільний ліміт обмежує лише записи в «Логи»,
  // тож спам фальшивими кодами не заважає входити тим, у кого посилання справжнє.
  if (d.action === "claim" && !people_().byCode[cleanToken_(d.token)]) {
    if (!throttle_("cbad", 60, 600)) logEvent_("Недійсне посилання", "", "", dev, type, "");
    return json_({ ok: false, error: BAD_LINK_ });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return json_({ ok: false, error: "Сервер зайнятий — спробуй ще раз за хвилинку" });
  try {
    // Вхід за особистим посиланням: додаємо пристрій (у межах ліміту) і видаємо код сесії
    if (d.action === "claim") {
      const rec = people_().byCode[cleanToken_(d.token)];
      if (!rec) return json_({ ok: false, error: BAD_LINK_ });
      if (!rec.ok) return json_({ ok: false, error: "Доступ для «" + rec.name + "» закрито. Звернись до адміністратора." });
      if (blockOf_(dev) === BLOCK_SITE) return json_({ ok: false, error: "З цього пристрою доступ заборонено." });
      const devs = devices_();
      const same = dev && devs.rows.find((x) => x.name === rec.name && x.dev === dev);
      if (!same && activeCount_(devs, rec.name) >= rec.limit) {
        logEvent_("Ліміт пристроїв", "", rec.name, dev, type, "спроба додати пристрій понад ліміт " + rec.limit);
        return json_({ ok: false, limit: true, error: "У «" + rec.name + "» вже " + rec.limit + " пристр. — це ліміт. Попроси адміністратора збільшити ліміт або вийти з одного з пристроїв." });
      }
      const session = addDevice_(rec, dev, type, ua, "вхід за особистим посиланням", devs);
      logEvent_("Вхід за посиланням", "", rec.name, dev, type, ua);
      return json_({ ok: true, name: rec.name, role: rec.role, token: session });
    }

    // Запит доступу без посилання
    if (d.action === "access") {
      const typed = String(d.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (typed.split(" ").length < 2 || typed.length < 5) return json_({ ok: false, error: "Вкажи прізвище та ім'я" });
      // лише літери, пробіли, апостроф, дефіс і крапка — щоб у «Людей» не потрапив HTML чи скрипт
      if (!/^[\p{L}\s'’ʼ.\-]+$/u.test(typed)) return json_({ ok: false, error: "Ім'я може містити лише літери, пробіли, апостроф і дефіс" });
      if (blockOf_(dev)) return json_({ ok: false, error: "З цього пристрою доступ заборонено." });
      // ім'я вписують руками — шукаємо в «Людях» без урахування регістру, апострофів і порядку слів
      const known = findPerson_(typed), name = known ? known.name : typed, isNew = !known;
      if (known && known.role === ROLE_LEFT) return json_({ ok: false, error: "Доступ закрито. Звернись до адміністратора." });
      if (known && linkOnly_(known.role)) return json_({ ok: false, error: "Ментори, керівник і адміністратори входять лише за своїм особистим посиланням. Попроси його в адміністратора." });
      const { sheet, rows } = accessRows_();
      const open = rows.find((r) => String(r[4]) === dev && String(r[2]).trim() === name && !String(r[7]).trim());
      if (open) return json_({ ok: true, req: String(open[0]) });
      // ліміт: з пристрою; на ім'я відомої людини — окремо (спам на одне ім'я не блокує решту); на нові імена — спільний
      if (throttle_("a:" + (dev || "none"), 3, 3600) || (known ? throttle_("an:" + nameKey_(name), 5, 3600) : throttle_("ag", 30, 3600))) return json_({ ok: false, error: "Забагато запитів доступу — спробуй пізніше або попроси в адміністратора особисте посилання" });
      const check = accessCheck_(known, name);
      if (!String(sheet.getRange(1, A_CHECK).getValue()).trim()) sheet.getRange(1, A_CHECK).setValue("Перевірка").setFontWeight("bold");
      const id = newToken_();
      sheet.appendRow([id, new Date(), safe_(name), isNew ? "так" : "", dev, type, ACC_WAIT, "", "", check]);
      if (check.indexOf("⚠️") === 0) sheet.getRange(sheet.getLastRow(), A_CHECK).setBackground("#fce8b2");
      logEvent_("Запит доступу", "", name, dev, type, isNew ? "людини немає у списку" : "");
      return json_({ ok: true, req: id });
    }

    // Усе нижче — лише для впізнаних людей (перевірено вище, до блокування)
    const who = pre;
    if (who && who.ok && /^f4/.test(String(d.action)) && isHidden_(who, "F4")) return json_(HIDDEN_);

    // F4: заявка на вільний день (робочий режим — усі; тестовий — ментори й адміни)
    if (d.action === "f4") {
      if (!who || !who.ok) return json_({ ok: false, auth: false, error: "Спершу підтверди, хто ти" });
      const test = f4Test_();
      if (!f4Allowed_(who.role, test)) return json_({ ok: false, test, allowed: false,
        error: test ? "F4 ще в розробці — скоро запрацює." : "Заявки F4 подають студенти. Рішення — у таблиці F4." });
      const ban = f4BanInfo_(who.name);
      if (ban) return json_({ ok: false, ban, error: "Подавати F4 тобі тимчасово заборонено" + (ban.until ? " — до " + ban.untilText : "") + "." });
      const day = parseDay_(d.date);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      if (!day) return json_({ ok: false, error: "Обери дату" });
      if (day < today) return json_({ ok: false, error: "Дата вже минула" });
      if (dayKey_(day) === dayKey_(new Date())) return json_({ ok: false, error: "На сьогодні F4 уже не взяти — день почався. Заявку подають наперед, щонайпізніше напередодні." });
      if (day > f4LastDay_()) return json_({ ok: false, error: "F4 можна подати щонайпізніше на " + stamp_(f4LastDay_(), "dd.MM.yyyy") });
      const key = dayKey_(day), closed = f4Closed_().find((x) => x.from <= key && key <= x.to);
      if (closed) return json_({ ok: false, error: "На цей день F4 брати не можна" + (closed.why ? ": " + closed.why : "") + "." });
      const list = f4Reasons_(), kind = String(d.reasonType || F4_OTHER).trim(), text = String(d.reason || "").trim().slice(0, 600);
      let reason;
      if (kind !== F4_OTHER && list.indexOf(kind) >= 0) reason = kind + (text ? " — " + text : "");
      else {
        if (text.length < 5) return json_({ ok: false, error: "Напиши причину трохи докладніше" });
        reason = list.length ? F4_OTHER + ": " + text : text;
      }
      const all = f4Rows_();
      if (all.some((r) => r.name === who.name && dayKey_(r.date) === dayKey_(day) && r.status !== F4_NO && r.status !== F4_CANCEL)) {
        return json_({ ok: false, error: "На цей день у тебе вже є заявка", mine: myF4_(who.name) });
      }
      const near = f4Near_(who.name, key, all);
      if (near) {
        const nd = parseDay_(near.day), g = f4Gap_(), after = new Date(nd.getTime() + (g + 1) * 864e5), before = new Date(nd.getTime() - (g + 1) * 864e5);
        return json_({ ok: false, mine: myF4_(who.name), error: "Між F4 має минути щонайменше " + f4Gap_() + " днів: у тебе вже є F4 на " + stamp_(nd, "dd.MM") + " (" + ["нд", "пн", "вт", "ср", "чт", "пт", "сб"][nd.getDay()] + ")" +
          (near.status === F4_WAIT ? " (на розгляді)" : "") + ". Можна до " + stamp_(before, "dd.MM") + " або з " + stamp_(after, "dd.MM") + "." });
      }
      const q = f4_().getSheetByName(SHEET_F4), at = f4FreeRow_(q);
      q.getRange(at, 1, 1, F_REPORT_AT).setValues([[newToken_(), new Date(), who.name, day, safe_(reason), F4_WAIT, test || who.name === TEST_ACCOUNT ? "ТЕСТ" : "", "", "", ""]]);
      q.getRange(at, F_PROOF).setValue("");          // у почищеному рядку могли лишитися старі файли
      logEvent_("F4: заявка", stamp_(day, "dd.MM.yyyy"), who.name, dev, type, "");
      rebuildF4_();
      return json_({ ok: true, mine: myF4_(who.name) });
    }

    // F4: звіт за дозволений день (з дня F4 до 23:59 наступного дня)
    // Скасувати свою заявку: «Скасовано» в «Рішенні» + позначка в «Коментарі». Бан за це не дається.
    if (d.action === "f4cancel") {
      if (!who || !who.ok) return json_({ ok: false, auth: false, error: "Спершу підтверди, хто ти" });
      const r = f4Rows_().find((x) => x.id === String(d.id || "") && x.name === who.name);
      if (!r) return json_({ ok: false, error: "Заявку не знайдено" });
      if (r.status === F4_CANCEL) return json_({ ok: true, mine: myF4_(who.name) });
      if (!cancelUntil_(r)) return json_({ ok: false, mine: myF4_(who.name), error: r.status === F4_YES
        ? "Дозволений F4 можна скасувати лише до " + F4_CANCEL_HOUR + ":00 попереднього дня. Напиши адміністратору."
        : "Цю заявку вже не можна скасувати" });
      const q = f4_().getSheetByName(SHEET_F4), was = r.status;
      const note = "скасовано людиною " + stamp_(new Date(), "dd.MM HH:mm") + (was === F4_YES ? " (було дозволено)" : "");
      q.getRange(r.row, F_STATUS, 1, 2).setValues([[F4_CANCEL, r.comment ? r.comment + " · " + note : note]]);
      logEvent_("F4: скасовано", stamp_(r.date, "dd.MM.yyyy"), who.name, dev, type, was === F4_YES ? "було дозволено" : "було на розгляді");
      rebuildF4_();
      return json_({ ok: true, mine: myF4_(who.name) });
    }

    if (d.action === "f4report") {
      if (!who || !who.ok) return json_({ ok: false, auth: false, error: "Спершу підтверди, хто ти" });
      const r = f4Rows_().find((x) => x.id === String(d.id || "") && x.name === who.name);
      if (!r) return json_({ ok: false, error: "Заявку не знайдено" });
      const st = reportState_(r);
      if (st === "soon") return json_({ ok: false, error: "Звіт можна написати в день F4 або наступного дня" });
      if (st !== "open") return json_({ ok: false, error: r.status === F4_YES ? "Час на звіт минув (до 23:59 наступного дня)" : "Звіт пишуть лише за дозволений день", mine: myF4_(who.name) });
      const text = String(d.report || "").trim().slice(0, 3000);
      if (text.length < 10) return json_({ ok: false, error: "Напиши звіт трохи докладніше" });
      f4_().getSheetByName(SHEET_F4).getRange(r.row, F_REPORT, 1, 2).setValues([[safe_(text), new Date()]]);
      f4Changed_();
      logEvent_(r.report ? "F4: звіт оновлено" : "F4: звіт", stamp_(r.date, "dd.MM.yyyy"), who.name, dev, type, "");
      return json_({ ok: true, mine: myF4_(who.name) });
    }

    // Каталог книжок замінюють лише адмін, ментори й керівник: інакше будь-хто міг би стерти його одним запитом
    if (d.books && who && who.ok && (who.role === ROLE_ADMIN || isStaff_(who.role))) saveCatalog_(d.books);
    const log = lib_().getSheetByName(SHEET_LOG);
    const loans = loans_(true);                      // для запису — завжди свіжий стан, не з кешу

    if (d.action === "sync") {
      writeStatus_(loans);
      return json_({ ok: true, loans });
    }

    // Бібліотека: студенти, ментори й адміни
    const id = String(d.bookId || "").trim();
    const book = catalog_().find((b) => b.id === id);
    const title = book ? book.title : String(d.title || "").slice(0, 200);
    if (!id || !log) return json_({ ok: false, error: "Не вказано книжку", loans });
    if (!who || !who.ok) return json_({ ok: false, auth: false, error: "Спершу підтверди, хто ти", loans });
    if (blockOf_(dev) || who.block) {
      logEvent_("Відмова", title, who.name, dev, type, "пристрій у списку блокування");
      return json_({ ok: false, error: "З цього пристрою брати книжки заборонено. Звернись до адміністратора.", loans });
    }

    // Взяти — лише на себе; адмін може записати книжку на будь-кого зі списку
    if (d.action === "take") {
      let name = who.name;
      if (who.role === ROLE_ADMIN && d.name && people_().byName[String(d.name).trim()]) name = String(d.name).trim();
      if (!book) return json_({ ok: false, error: "Такої книжки немає в каталозі. Онови сторінку й спробуй ще раз.", loans });
      if (loans[id]) return json_({ ok: false, error: "Книжку вже взяли: " + loans[id].name, loans });
      const now = new Date(), note = name !== who.name ? "записав(ла) " + who.name : "";
      log.appendRow([now, safe_(id), safe_(title), safe_(name), TAKEN, dev, safe_(ua), safe_(note)]);
      logEvent_("Взяття", title, name, dev, type, note);
      loans[id] = { name, date: now.toISOString() };
      dropCache_(["loans"]);
      writeStatus_(loans);
      return json_({ ok: true, loans, name });
    }

    // Повернути може будь-хто впізнаний (наприклад, приніс книжку за друга)
    if (d.action === "return") {
      if (!loans[id]) return json_({ ok: false, error: "Цю книжку ніхто не брав", loans });
      const holder = loans[id].name, note = holder !== who.name ? "повернув(ла) " + who.name : "";
      log.appendRow([new Date(), safe_(id), safe_(title), safe_(holder), RETURNED, dev, safe_(ua), safe_(note)]);
      logEvent_("Повернення", title, holder, dev, type, note);
      delete loans[id];
      dropCache_(["loans"]);
      writeStatus_(loans);
      return json_({ ok: true, loans });
    }

    return json_({ ok: false, error: "Невідома дія", loans });
  } catch (err) {
    try { logEvent_("Помилка", d.title || d.action, d.name, dev, type, err.message); } catch (e2) {}
    return json_({ ok: false, error: "Помилка: " + err.message });
  } finally {
    lock.releaseLock();
  }
}
