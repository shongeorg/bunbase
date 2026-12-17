Нижче — продовження ТЗ, частина 2. Розширюємо BunBase: додаємо тестовий frontend-клієнт на React + чистий JavaScript, який використовуватиме наш SaaS BaaS як сторонній сервіс.

# **Частина 2. BunBase Demo Frontend**

## **1. Призначення**

Створити демонстраційний frontend для тестування всіх можливостей BunBase.

React + JavaScript + Vite

Frontend не повинен мати власного backend. Він працює виключно через BunBase REST API та SDK.

Стек:

- React.
- JavaScript — без TypeScript.
- Vite.
- React Router.
- Чистий CSS.
- Bun як runtime та package manager.
- `@bunbase/sdk` — власна бібліотека SDK, створена в рамках проєкту.
- WebSocket через SDK.
- ESLint.

Заборонено:

- Next.js.
- TypeScript.
- Tailwind CSS.
- Redux без необхідності.
- Supabase / Firebase як сторонні BaaS.
- Mock API замість реального BunBase.
- Backend усередині React-проєкту.

Структура репозиторію:

```
bunbase/
├── apps/
│   ├── platform/
│   ├── api-gateway/
│   ├── auth-service/
│   ├── database-service/
│   ├── realtime-service/
│   ├── analytics-service/
│   └── demo-frontend/
├── packages/
│   └── sdk/
├── infrastructure/
├── tests/
├── docker-compose.yml
└── package.json
```

Демо frontend повинен бути окремим застосунком у монорепозиторії.

## **2. Інтерфейс Demo Frontend**

[My highlights from the new Deno Deploy | Deno](https://images.openai.com/static-rsc-4/QvYOAxhXiGTdI8YVcMNSpJzKMWsD5d6fNDoTItAQOhq6uAN1Yt-o-lZvQflViTgk403mSKN0zGaA83sDMijfglHHcZP5JkTcBKIDJEfFZINfqatRZzBFxJNePyfjqrybQDcFOeetEhARvnmThFcQJ7jNqsm1pRhwjXD21KShBzk?purpose=inline)

[Getting Started with Firestore:CRUD Operations on Google Firebases NOSQL Platform | by Aymankhan | Medium](https://images.openai.com/static-rsc-4/Fkd8iumFeZgvwOyoDI2vSZa9fsUfxhTj4TQC5aUBM4lt_2VhrW9WYow-t6S8_0v34TVLyXHmeEoAEriuCPU1gZUwJ-3tIdpH361d34xj3M66oeGj9GqFbEKK2EBJskGM1C-BftnA2IMijqsifG4WTVKfk2fV45476RMYBEbx2fw?purpose=inline)

12

Зробити сучасний developer dashboard у стилі Firebase Console / Supabase Dashboard, але з власним дизайном.

Основні сторінки:

**Dashboard**

Загальний стан workspace, проєкти, статистика API requests, активні підключення.

**Projects**

Створення, видалення, налаштування проєктів та отримання API credentials.

**Database Explorer**

Колекції, документи, JSON editor, CRUD, пошук, фільтрація, пагінація.

**Realtime Playground**

WebSocket підписки, події, presence, live updates.

**Security Rules**

Редактор правил читання, запису, оновлення та видалення.

**Authentication**

Користувачі проєкту, реєстрація, login, сесії, JWT.

**Analytics**

API usage, запити, помилки, latency, realtime connections.

**API Playground**

HTTP-запити до BunBase з переглядом headers, body, status та response time.

## **3. Реєстрація та авторизація**

Frontend повинен повністю тестувати Identity Service.

Реалізувати:

- Sign Up.
- Sign In.
- Sign Out.
- Email/password authentication.
- JWT access token.
- Refresh token.
- Відновлення сесії після перезавантаження сторінки.
- Protected routes.
- Workspace selection.
- Обробку 401 та 403.
- Обробку expired token.

Сценарій:

```
User
  ↓
Sign Up
  ↓
Identity Service
  ↓
JWT + User
  ↓
Create Workspace
  ↓
Create Project
  ↓
Open Project Dashboard
```

JWT не зберігати у `localStorage`, якщо refresh token має довготривалий характер. Для refresh token використовувати HttpOnly cookie, якщо це підтримує backend. Access token тримати в пам'яті застосунку.

## **4. Project Dashboard**

Кожен проєкт має окрему сторінку.

Наприклад:

```
BunBase Console
└── Workspace: Personal
    └── Project: Todo App
        ├── Overview
        ├── Database
        ├── Realtime
        ├── Authentication
        ├── Security Rules
        ├── API Playground
        ├── API Keys
        └── Usage
```

У Project Overview відображати:

- Project ID.
- Project URL.
- Public API key.
- Project status.
- Database size.
- Total requests.
- Realtime connections.
- Errors.
- Recent activity.

API key можна скопіювати через clipboard.

Secret keys не повинні повертатися в frontend після первинного створення. Публічний ключ — це не секрет, його безпека забезпечується rules та серверною авторизацією.

## **5. Database Explorer**

[Getting Started with Firestore:CRUD Operations on Google Firebases NOSQL Platform | by Aymankhan | Medium](https://images.openai.com/static-rsc-4/Fkd8iumFeZgvwOyoDI2vSZa9fsUfxhTj4TQC5aUBM4lt_2VhrW9WYow-t6S8_0v34TVLyXHmeEoAEriuCPU1gZUwJ-3tIdpH361d34xj3M66oeGj9GqFbEKK2EBJskGM1C-BftnA2IMijqsifG4WTVKfk2fV45476RMYBEbx2fw?purpose=inline)

[medium.com](https://medium.com/%40aymankhan92/getting-started-with-firestore-4550169106f0?utm_source=chatgpt.com)

Реалізувати повноцінний CRUD Explorer.

Функції:

- Створити collection.
- Переглянути список collections.
- Створити document.
- Переглянути document.
- Редагувати JSON.
- Видалити document.
- Видалити collection.
- Пошук.
- Фільтрування.
- Сортування.
- Cursor pagination.
- Refresh.
- Відображення помилок API.

JSON editor повинен валідовувати JSON перед відправленням.

Приклад документа:

```
{
  "name": "Alex",
  "email": "alex@example.com",
  "age": 25,
  "active": true
}
```

UI повинен показувати типи полів: string, number, boolean, array, object, null.

## **6. Realtime Playground**

Це ключова демонстраційна сторінка.

[Get Started With Firebase for Android | Envato Tuts+](https://images.openai.com/static-rsc-4/xPCOQcBdUpROZ4ZnyfVxQlzjIOadSduogOhhFht931Jk3edKmxtmlmzeM3PnsPEJEBOLZsD-C9gOT-Qvwsxy2aLE3otaZ02hf2ffuw1SVrcdddRzwp8XPV1f05Kv9d8Vcn1NcybDv1IDs1QaQiRza9KCwm3d8XtycnlpA6PI1UM?purpose=inline)

[code.tutsplus.com](https://code.tutsplus.com/get-started-with-firebase-for-android--cms-27248t?utm_source=chatgpt.com)

Реалізувати:

- Підключення до WebSocket.
- Connection status.
- Subscribe до path.
- Unsubscribe.
- Set value.
- Update value.
- Delete value.
- Live event log.
- Timestamp події.
- Event type.
- Event payload.
- Кількість активних підписок.
- Reconnection status.

Інтерфейс:

```
Realtime Playground

Path: /rooms/room_1

[Connect] [Subscribe] [Unsubscribe]

Connection: Connected

Event Log:
---------------------------------
12:00:01  SUBSCRIBED
12:00:03  DATA_UPDATED
12:00:03  {"players": 3}
12:00:05  DATA_UPDATED
12:00:05  {"players": 4}
---------------------------------
```

Для тесту відкрити дві вкладки браузера з одним проєктом. Змінити дані у першій вкладці. Друга повинна отримати update через WebSocket без перезавантаження.

## **7. Security Rules Playground**

Створити редактор правил із тестуванням доступу.

Наприклад:

```
{
  "collections": {
    "posts": {
      "read": "auth != null",
      "create": "auth != null",
      "update": "auth.uid == document.ownerId",
      "delete": "auth.uid == document.ownerId"
    }
  }
}
```

Це лише приклад синтаксису. Реальний Rules Engine повинен мати власну граматику, parser та безпечний evaluator. Не виконувати правила через `eval()`.

У frontend:

- Редактор rules.
- Save.
- Publish.
- Test Rules.
- Симуляція authenticated user.
- Симуляція anonymous user.
- Перевірка read/write.
- Відображення причини відмови.

## **8. API Playground**

Створити аналог Postman Lite без необхідності підключення стороннього backend.

Функціональність:

- GET.
- POST.
- PATCH.
- PUT.
- DELETE.
- URL.
- Headers.
- JSON Body.
- Bearer token.
- Response status.
- Response headers.
- Response body.
- Request duration.
- History.

Наприклад:

```
POST /v1/projects/proj_123/collections/posts/documents
Authorization: Bearer <JWT>
Content-Type: application/json
```

API Playground повинен звертатися безпосередньо до BunBase Gateway.

## **9. React SDK Demo**

Окрім Console, у frontend створити окрему сторінку `SDK Demo`.

Це демонстрація того, як звичайний frontend-розробник використовуватиме BunBase у власному застосунку.

Сценарій:

- Вибрати проєкт.
- Підключити SDK.
- Авторизувати тестового користувача.
- Виконати CRUD.
- Створити realtime subscription.
- Показати код прикладу.
- Показати результат виконання.

SDK Demo не повинен використовувати внутрішні методи сервісів. Тільки публічний SDK та API.

## **10. Архітектура React**

```
apps/demo-frontend/
├── src/
│   ├── app/
│   │   ├── router.js
│   │   └── providers.jsx
│   ├── components/
│   │   ├── ui/
│   │   ├── layout/
│   │   └── common/
│   ├── features/
│   │   ├── auth/
│   │   ├── workspaces/
│   │   ├── projects/
│   │   ├── database/
│   │   ├── realtime/
│   │   ├── security-rules/
│   │   ├── analytics/
│   │   └── api-playground/
│   ├── hooks/
│   ├── services/
│   ├── lib/
│   ├── styles/
│   │   ├── reset.css
│   │   ├── variables.css
│   │   ├── base.css
│   │   └── components.css
│   ├── pages/
│   ├── App.jsx
│   └── main.jsx
├── public/
├── index.html
├── vite.config.js
└── package.json
```

CSS:

- CSS variables.
- CSS Cascade Layers через `@layer`.
- Container Queries.
- Responsive layout.
- CSS Grid / Flexbox.
- Нативні CSS transitions.
- Мінімум залежностей.
- Без Tailwind.
- Без SCSS.
- Без CSS-in-JS.

## **11. Тестування frontend**

Обов'язково:

| Тип             | Інструмент            |
| --------------- | --------------------- |
| Unit tests      | Bun Test              |
| Component tests | React Testing Library |
| E2E             | Playwright            |
| API integration | Bun Test              |
| Load tests      | k6                    |

E2E сценарії:

1. Реєстрація нового користувача.
2. Створення workspace.
3. Створення проєкту.
4. Створення collection.
5. Створення document.
6. Редагування document.
7. Видалення document.
8. Підключення Realtime.
9. Отримання події в другій вкладці.
10. Перевірка Security Rules.
11. Перевірка відсутності доступу до чужого проєкту.
12. Відновлення сесії.
13. API Playground.
14. SDK Demo.

## **12. Definition of Done**

Frontend вважається реалізованим, коли:

- React застосунок запускається окремо від backend.
- Реєстрація та login працюють через BunBase.
- Проєкти створюються через API.
- Database Explorer працює з реальною PostgreSQL.
- CRUD виконується через API або SDK.
- Realtime працює через WebSocket.
- Security Rules реально блокують unauthorized requests.
- SDK Demo працює без власного backend.
- API Playground відправляє справжні HTTP-запити.
- Відсутні mock data у функціональних сценаріях.
- E2E тести проходять.
- Frontend не має прямого доступу до PostgreSQL, Redis або Kafka.

**Ключове рішення:** React frontend тут не просто адмінка. Це одночасно SaaS Console, інтеграційний клієнт та тестовий стенд для перевірки власного BaaS SDK і API.
