# Manu's Resto API

Express and MongoDB backend for the Expo frontend in `../frontend`.

## Run locally

1. Install dependencies: `npm install`
2. Keep the existing `backend/.env` and set `MONGOURI` to the MongoDB connection string.
3. Set `CORS_ORIGIN` to the frontend origin(s), comma-separated. Expo development commonly uses `http://localhost:8081`.
4. Set `BREVO_API_KEY` to a Brevo API key and `BREVO_SENDER_EMAIL` to a sender verified in Brevo.
5. To enable ManuAI providers, configure any provider keys you use: `OPENROUTER_API_KEY`, `DEPLOY_API_KEY`, `GOOGLE_AI_API_KEY`, `AIMLAPI_API_KEY`, and/or `GROQ_API_KEY`. Optional model overrides are `OPENROUTER_MODEL`, `DEPLOY_MODEL`, `GOOGLE_AI_MODEL`, `AIMLAPI_MODEL`, and `GROQ_MODEL` (defaults to the faster `openai/gpt-oss-20b`). Voice transcription uses Groq's `whisper-large-v3-turbo` by default; override it with `GROQ_STT_MODEL`. Only configured providers are enabled in the chat selector. Keep all provider keys in backend environment variables; never put them in the frontend or commit them.
6. Set `NOTIFICATION_TIME_ZONE` to an IANA time zone (default `Africa/Douala`).
7. Start the server with `npm run dev` (or `npm start`).
8. Check `http://localhost:3000/api/health`.

The frontend currently uses `https://manuapi.vildashnetwork.com/api`. For local development set `EXPO_PUBLIC_API_URL=http://localhost:3000/api` in the frontend environment.

On Render, the backend automatically pings its health endpoint every 10 minutes to reduce cold starts on free web services. Set `KEEP_ALIVE_URL` to override the target, `KEEP_ALIVE_ENABLED=false` to disable it, or `KEEP_ALIVE_ENABLED=true` to enable it outside Render. Render free services can still spin down or be suspended under plan limits; use a paid instance if uptime is critical.

## Seed mock drinks

`data/mock-drinks.json` is an example catalog with drink images, sample FCFA retail prices, and 12 opening units per product. The names and images are based on public beverage catalogs where available; prices are mock values, not verified current shop prices. “Planet Energy Drink” is a mock catalog entry and should be replaced if it does not match the actual product you sell.

The seed script targets `https://manuapi.vildashnetwork.com/api` by default. Review the list and preview its actions first:

```bash
npm run seed:drinks -- --dry-run
npm run seed:drinks -- --yes
```

It skips exact product-name matches already returned by `GET /products`, uploads each new product through `POST /products`, and stops on API read errors. Set `API_BASE_URL` to use another API deployment. Barcode scanning works for products with a barcode entered in the Stock editor. The mock catalog does not guess manufacturer barcodes.

## Seed mock meals

`data/mock-meals.json` contains Achu with Yellow Soup, Fufu and Vegetables, Conchaf Rice, Eru, and Water Fufu. The images and FCFA prices are mock examples; confirm them against your actual menu before using them for sales. Each new meal is tracked with 12 opening plates.

```bash
npm run seed:meals -- --dry-run
npm run seed:meals -- --yes
```

The uploader uses `API_BASE_URL` or defaults to `https://manuapi.vildashnetwork.com/api`, skips exact product-name matches, and sends products to `POST /products`.

## Endpoints

- `GET /api/health`
- `GET|POST /api/products`, `PUT /api/products/:id` (including optional `barcode`)
- `POST /api/stock/movements`
- `GET /api/stock/movements`, `GET /api/settlements/activities`
- `POST /api/stock/exchanges`, `PUT|DELETE /api/stock/exchanges/:id`
- `GET|POST /api/customers`, `GET /api/customers/:id`, `GET /api/customers/:id/statement`, `GET /api/customers/:id/transactions/:entryId`
- `POST /api/payments/repayments`
- `POST /api/payments/goods-settlements`
- `POST|GET /api/sales`, `POST /api/sales/:id/cancel`, `PUT /api/sales/:id/payment`
- `POST /api/expenses`
- `GET|PUT /api/settings` (admin notification email and notification preferences)
- `POST|DELETE /api/settings/push-token` (register or remove an Expo device token)
- `POST /api/settings/test-email` (sends a test email to the saved admin recipient; one-minute cooldown)
- `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/ai/providers`, `GET|POST /api/ai/threads`, `GET|DELETE /api/ai/threads/:id`, `POST /api/ai/threads/:id/messages`
- `GET /api/reports`

Sale, repayment, goods-settlement, and stock-exchange writes use MongoDB transactions. Use a MongoDB replica set or Atlas deployment that supports transactions. Product images are uploaded by the frontend to Cloudinary; this API stores the secure image URL, not the image file.

Stock additions are also recorded in a separate `StockIntake` ledger linked to the product. Opening quantities, purchases, and positive stock adjustments appear in the Reports screen for the selected date range; they are reference-only and do not change sales, cash, or revenue. The ledger begins recording when this version is deployed and does not backfill older stock movements.

Notification preferences and registered Expo push tokens are stored in the MongoDB `settings` collection. Email sends and failures are recorded in the notifications collection with the complete rendered email for the app's notification screen. Only emails sent after this history feature is deployed are available there; previously sent emails were not stored for backfill. When enabled, Brevo sends a business summary every hour, at the top of each hour, in `NOTIFICATION_TIME_ZONE`. Event-based sale, stock, customer repayment, expense, low-stock, debt-increase, and out-of-stock alerts are sent after their corresponding actions succeed. The backend also sends one combined Expo push reminder every 10 minutes while customer debt, low/out-of-stock, or at least one local calendar day without a recorded sale remains active. Push delivery is subject to Expo, network, and device power-management availability; it is not an exact-time guarantee. Configure Brevo only with backend environment variables; never put the API key in the frontend.

ManuAI saves chat threads and messages in MongoDB and supports OpenRouter, Deploy, Google AI, AI/ML API, and Groq through OpenAI-compatible chat-completions endpoints. The provider selector only enables services with a backend API key; configured providers are tried automatically if the selected service is unavailable. Defaults are `z-ai/glm-5.4`, `deepseek-ai/deepseek-v4.1-flash-1017`, `gemini-4-hydrogen`, and `alibaba/qwen3.7-max`; override them using the corresponding `*_MODEL` environment variable if you prefer a different tool-calling model. Deploy's documented default endpoint is `https://api.deploy.com/api/v1/chat/completions`; AI/ML API uses `https://api.aimlapi.com/v1/chat/completions`. ManuAI uses the same business instructions and read-only, bounded data tools for sales, customer history, products, expenses, stock movements, notification delivery, and business summaries with each provider. Provider keys never leave the backend. The database records shared across business data and chat history are not currently separated by authenticated user.

Business totals and trend data are aggregated in MongoDB before they reach ManuAI, and independent tool lookups run in parallel, so the model receives compact calculated results instead of raw business records.

Voice questions are recorded in the app, uploaded to the backend (24 MB maximum), and transcribed by Groq using `GROQ_API_KEY`; the resulting text is sent through the current chat so it retains conversation history. Replies to voice questions are spoken by the device using its installed speech voices. Groq usage limits apply, and a new mobile build may be required for the microphone permission change.

For Android push, configure an FCM v1 service-account credential for the Expo/EAS project with `eas credentials --platform android`; keep the credential outside the repository. On Render, add `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` (verified in Brevo), the provider key(s) and model overrides you plan to use, and `NOTIFICATION_TIME_ZONE` in the service environment, then deploy the backend. Keep the API process running for scheduled reminders; a sleeping or stopped service cannot send them on schedule. In the app Settings screen, enable app push on each device and save the alert preferences. Save the recipient email and use **Send test email** to verify email delivery. Check backend and EAS logs if push or email delivery fails. The scheduler runs in the API process, so keep a single API instance/process to avoid duplicate scheduled summaries and urgent reminders.

Sales accept an optional per-line `unitPrice` and a `customerName` for named walk-in receipts. Payment adjustments reverse the prior sale-payment entries and record the corrected payment in a transaction, updating the customer ledger and balance when credit changes. Deploy backend changes before using barcode fields, discounted sale prices, or payment adjustments with the hosted API.

## Deployment

Set `MONGOURI`, `PORT` (provided by the host), and `CORS_ORIGIN` in the backend service environment. Never use the MongoDB URL in the frontend. Configure the frontend API base URL separately if the deployed service or API prefix changes.

This MVP API does not implement backend user authentication or roles. The Expo app's local biometric lock does not protect API endpoints. The settings endpoints follow the existing unauthenticated API model, so anyone who can reach the API can view or change settings. Do not expose the API publicly until authentication and authorization are added.
