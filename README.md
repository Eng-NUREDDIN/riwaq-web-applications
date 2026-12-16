# رواق

متجر لمستلزمات الدراسة لمادة تطبيقات الإنترنت. يضم واجهة للزبون والمسؤول، وخدمة مخزون مستقلة تتصل بالتطبيق عبر gRPC. تعمل خدمات المشروع مع Docker Compose.

## التشغيل

شغّل `node start-demo.js` من مجلد المشروع بعد تشغيل Docker Desktop. يعمل المتجر على `http://127.0.0.1:3100/`، وتوجد واجهة Swagger في `/docs/`. يُنشئ برنامج التشغيل ملف `.env` محلياً ويحدد فيه كلمة مرور حساب `admin`.

## الاختبارات

بعد تشغيل الحاويات، يفحص `npm test` الصلاحيات وتزامن الحجز والطابور وتوزيع الحمل والتنبيهات. تُرسل رسائل الاختبار إلى صندوق Mailpit المحلي على المنفذ 8025.

## الروابط وبيانات الدخول المحلية

يُنشئ `node start-demo.js` ملف `.env` محلياً يحتوي على كلمات المرور العشوائية عند أول تشغيل على أي جهاز:

| الخدمة | الرابط | اسم المستخدم | كلمة المرور (في `.env`) |
|---|---|---|---|
| المتجر | `http://127.0.0.1:3100/` | `admin` (أو حساب زبون جديد) | `ADMIN_PASSWORD` |
| Swagger | `http://127.0.0.1:3100/docs/` | `admin` (عبر `POST /login` ثم Authorize) | `ADMIN_PASSWORD` |
| Grafana | `http://127.0.0.1:3200/d/campus` | `admin` | `GRAFANA_PASSWORD` |
| RabbitMQ | `http://127.0.0.1:15672/` | `store` | `MQ_PASSWORD` |
| Mailpit | `http://127.0.0.1:8025/` | — | — |
| Prometheus | `http://127.0.0.1:9090/` | — | — |
| PostgreSQL | `docker compose exec primary psql -U postgres -d store` | `postgres` | `POSTGRES_PASSWORD` |

لتتبع طلب واحد عبر جميع الخدمات باستخدام `X-Correlation-ID`:

```powershell
docker compose logs api1 api2 api3 warehouse worker1 worker2 worker3 | Select-String -SimpleMatch 'CORRELATION_ID'
```
