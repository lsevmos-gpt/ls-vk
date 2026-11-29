# Проверка и восстановление авторизации VK ID

Публикатор вертикального видео работает в `lsevmos-gpt/ls-vk` на ветке `main`. Он обновляет пользовательскую авторизацию и затем обращается к VK API `5.199` внутри одного GitHub Actions job. Диагностика `vk-refresh-probe.yml` проверяет эту цепочку без загрузки видео и отправки записи.

| Параметр | Значение |
|---|---|
| Сайт подключения | `https://vk.liniyasporta.ru/` |
| VK ID | LS VK Publisher, `54806879` |
| OAuth `redirect_uri` | `https://vk.liniyasporta.ru/oauth/callback` |
| Сообщество | `liniya__sporta`, `48198173` |
| Секреты | `VK_REFRESH_TOKEN`, `VK_DEVICE_ID`, `VK_SECRETS_WRITE_PAT`, `VK_GROUP_TOKEN` |

Хост обслуживает callback на пути `/oauth/callback/` после HTTP 301. В параметре OAuth используйте точное значение из таблицы без завершающего слеша. Его использует сайт при выдаче токенов.

## Начальная авторизация и восстановление пары

1. Откройте сайт подключения и авторизуйтесь в LS VK Publisher под администратором сообщества. Завершите вход в той же вкладке.
2. Обновите в [Actions Secrets](https://github.com/lsevmos-gpt/ls-vk/settings/secrets/actions) оба существующих секрета `VK_REFRESH_TOKEN` и `VK_DEVICE_ID`, полученных в одном сеансе. Для работы публикатора используйте эту пару. Пользовательский access-токен формируется при запуске на runner.
3. Закройте сеанс на сайте после сохранения и очистите буфер обмена. Не отправляйте токены, `device_id`, авторизационный URL и приватные выгрузки в чат.
4. Проверьте, что на момент обновления пары отсутствуют параллельные ротации. Запустите диагностику после сохранения обоих секретов.

`VK_SECRETS_WRITE_PAT` должен иметь `Secrets: Read and write` для `lsevmos-gpt/ls-vk`. Проверка записи создаёт и удаляет временный `VK_REFRESH_WRITE_PROBE`. При отказе записи запуск останавливается до обращения к VK ID.

## Проверка действующей авторизации

Откройте [VK ID refresh probe](https://github.com/lsevmos-gpt/ls-vk/actions/workflows/vk-refresh-probe.yml) и выберите `Run workflow` на `main`.

- `offline` проверяет код без секретов и сетевых запросов.
- `refresh_and_check` с подтверждением `ROTATE_REFRESH_TOKEN` выполняет действительную ротацию. Запуск доступен владельцу. Признаки результата перечислены ниже.

1. `GITHUB_SECRET_WRITE_PREFLIGHT=OK` и проверка свежести полученной запуском пары. GitHub загружает секреты репозитория в момент постановки запуска в очередь. При `GITHUB_VK_SECRET_SNAPSHOT_STALE` нужен новый запуск после завершения предыдущей ротации.
2. `VK_ID_REFRESH=ACCEPTED` после запроса к `id.vk.ru/oauth2/auth` и проверки `state`.
3. `VK_REFRESH_TOKEN_PERSIST=OK` после сохранения нового refresh-токена. При ошибке записи повторяется запись того же значения. Она не инициирует дополнительную ротацию VK.
4. `VK_ID_USER_INFO=OK`, `VK_API_USERS_GET=OK`, `VK_API_VIDEO_PERMISSION=YES` после проверки свежего access-токена на том же runner.
5. `VK_PUBLISHER_GROUP=48198173:liniya__sporta` и `VK_GITHUB_SAME_RUNNER_ACCESS=PASS` после проверки сообщества.

Публикатор выполняет ту же авторизацию самостоятельно перед проверкой дублей. Успешная диагностика не заменяет квитанцию о видео и записи. При потере runner между ответом VK и записью нового refresh-токена остановите следующие запуски и восстановите пару через сайт подключения.

## История восстановления

- 27 октября 2026 г. VK подтвердил ротацию, сохранение нового секрета и право `video` непосредственно на GitHub Actions runner. [Диагностический запуск](https://github.com/lsevmos-gpt/ls-vk/actions/runs/40478590731).
- 28 ноября 2026 г. в попытке публикации refresh был принят, но запись нового секрета завершилась `GH_SECRET_WRITE_FAILED`. Позже обновлённый PAT прошёл проверку, однако хранившаяся пара не прошла обновление VK ID. [Сбой записи](https://github.com/lsevmos-gpt/ls-vk/actions/runs/46158511174) · [Отказ VK ID](https://github.com/lsevmos-gpt/ls-vk/actions/runs/46197274660).
- 29 ноября 2026 г. обновлённая диагностика подтвердила запись Secrets и получила `OAUTH_ERROR=invalid_grant` при обновлении старой пары. Старая пара больше не проходила проверку. [Проверочный запуск](https://github.com/lsevmos-gpt/ls-vk/actions/runs/46239352964).
- 29 ноября в 12:03 МСК свежая пара прошла диагностический запуск. Сохранение очередного refresh-токена, доступ к VK API, право `video` и сообщество `48198173` подтверждены. В 12:07 МСК публикатор выполнил следующую ротацию и подтвердил видео `456240889` и запись `5393` обратными вызовами VK API. [Диагностика](https://github.com/lsevmos-gpt/ls-vk/actions/runs/46245449230) · [Квитанция](https://github.com/lsevmos-gpt/ls-vk/blob/main/results/campaigns/ls-vk-20261128-1800.json).
- Перенос пользовательского access-токена с машины владельца на GitHub-hosted runner приводил к `VK API error 5 / subcode 1130`. Код публикатора получает свежий access-токен внутри текущего job.

[Тесты VK ID SDK](https://github.com/VKCOM/vkid-web-sdk/blob/master/__tests__/auth/auth.tests.ts) · [Время загрузки секретов GitHub Actions](https://docs.github.com/en/actions/reference/security/secrets#when-github-actions-reads-secrets)
