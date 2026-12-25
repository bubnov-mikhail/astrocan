# Astrocan

Astrocan — нативное приложение для астросъёмки на macOS. Оно управляет камерой по USB через gphoto2: показывает Live View, помогает навести резкость, снимает кадры и серии, записывает поток и при необходимости удерживает выбранный объект в центре кадра.

Приложение рассчитано на съёмку планет, Луны, звёзд и других ярких объектов, когда важны стабильный Live View, контроль фокуса и сохранение материала в удобном для обработки формате.

## Возможности

- Подключение камеры по USB и обход системного перехвата `ptpcamerad`.
- Live View с масштабом 1×, 2×, 4×, 6× и лупой по выбранной области.
- Звуковой гид резкости: частота сигнала меняется вместе с резкостью выбранного участка.
- Отдельные параметры Live View и фото: ISO, выдержка, баланс белого, цвет или чёрно-белый режим.
- Съёмка одного кадра и серии с паузой после зеркала и между кадрами. Серию можно остановить кнопкой «Завершить серию».
- Форматы фото: JPEG, RAW, FITS для Siril и TIFF 16 бит.
- Запись Live View по времени или по числу кадров: сжатое видео, AVI без сжатия или последовательность TIFF.
- Трекинг планет, звёзд и спутников: найденные объекты отмечаются рамкой, выбранный объект остаётся в центре кадра. Съёмка и запись берут стабилизированный crop с настраиваемыми полями.
- Дневная и ночная темы, иконка в строке меню.
- Режим отладки: клик по статусу USB подменяет Live View закольцованным роликом, чтобы проверить фокус, трекинг, съёмку и запись без камеры.

Снимки по умолчанию сохраняются в `~/Pictures/Astrocan/дд.мм.гггг`.

Страница релизов: [bubnov-mikhail.github.io/astrocan](https://bubnov-mikhail.github.io/astrocan/). Её собирает GitHub Actions из каталога `landing/`. Ссылки на скачивание ведут на [релизы GitHub](https://github.com/bubnov-mikhail/astrocan/releases).

## Установка для использования

Нужны macOS 12 или новее и [Homebrew](https://brew.sh).

Astrocan вызывает внешние программы, поэтому их нужно установить отдельно:

```bash
brew install gphoto2 ffmpeg libraw
```

- **gphoto2** — обязателен для работы с камерой.
- **ffmpeg** — обязателен для записи Live View.
- **LibRaw** (`dcraw_emu`) — нужен для сохранения FITS и TIFF 16 бит.

Готовое приложение:

1. Откройте `dist-macos/Astrocan_0.1.1_aarch64.dmg` или `Astrocan.app`.
2. Перетащите Astrocan в «Программы» либо запустите `.app` напрямую.
3. Подключите камеру по USB и откройте Astrocan.

Сборка подписана локально. Если macOS блокирует первый запуск, откройте приложение через контекстное меню «Открыть».

Без камеры интерфейс можно проверить в самом приложении: нажмите статус USB и выберите ролик Луны, Юпитера, Сатурна или Марса. Эти ролики входят в сборку.

## Установка для разработки

Нужны:

- macOS 12 или новее
- Xcode Command Line Tools: `xcode-select --install`
- [Homebrew](https://brew.sh)
- Node.js и npm
- Rust и Cargo
- зависимости запуска: `gphoto2`, `ffmpeg`, `libraw`

Текущая версия хранится в файле `VERSION`. Скрипты `npm run dev` и `npm run build` записывают её в `package.json`, `src-tauri/Cargo.toml` и `src-tauri/tauri.conf.json`.

```bash
brew install gphoto2 ffmpeg libraw
npm install
npm run tauri dev
```

Сборка `.app` и `.dmg`:

```bash
npm run tauri build
```

Готовые файлы появляются в каталоге сборки Tauri.

Лендинг релизов:

```bash
npm run landing
```

Готовые файлы появятся в `dist-landing/`. В репозитории workflow `.github/workflows/release.yml` собирает DMG по тегу `v*` или ручному запуску, публикует GitHub Release и обновляет GitHub Pages. Для публикации в настройках репозитория источник Pages должен быть GitHub Actions.

Ролики отладки уже лежат в `public/debug-media/` и попадают в `.app` и DMG. Пересобрать их можно так:

```bash
python3 -m pip install pillow
python3 scripts/prepare-debug-media.py
```

Для скрипта нужен Python 3 с Pillow и `ffmpeg`.

## Credits

Astrocan использует сторонние программы и библиотеки. Они остаются под своими лицензиями.

### Программы запуска

- [gphoto2](http://www.gphoto.org/) / libgphoto2 — GPL-2.0-or-later
- [FFmpeg](https://ffmpeg.org/) — GPL-3.0-or-later
- [LibRaw](https://www.libraw.org/) — LGPL-2.1-only OR CDDL-1.0

### Интерфейс и сборка

- [Tauri](https://tauri.app/) 2, `@tauri-apps/api`, `@tauri-apps/cli`, `tauri-plugin-dialog` — Apache-2.0 OR MIT
- [React](https://react.dev/) и React DOM — MIT
- [Vite](https://vite.dev/) и `@vitejs/plugin-react` — MIT
- [TypeScript](https://www.typescriptlang.org/) — Apache-2.0
- [oxlint](https://oxc.rs/) — MIT

### Rust

- `serde`, `serde_json`, `chrono`, `dirs`, `parking_lot`, `regex`, `thiserror`, `image`, `base64`, `uuid` — MIT OR Apache-2.0
- `portable-pty` — MIT

### Ролики отладки

- Луна: [Moon Close Up (Free to Use Stock Video Footage)](https://commons.wikimedia.org/wiki/File:Moon_Close_Up_(Free_to_Use_Stock_Video_Footage).webm), Jeffrey Beach, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Кадр стабилизирован, обрезан и дополнен плавным изменением резкости.
- Юпитер: [Jupiter-HubbleSpaceTelescope-Animation-20190823](https://commons.wikimedia.org/wiki/File:Jupiter-HubbleSpaceTelescope-Animation-20190823.webm), NASA, ESA, A. Simon, M.H. Wong и L. Hustak / Hubble OPAL.
- Сатурн: [Saturn - HST 2019-06-20 full size](https://commons.wikimedia.org/wiki/File:Saturn_-_HST_2019-06-20_full_size.jpg), NASA, ESA, A. Simon, M.H. Wong и OPAL Team, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Марс: [Mars at Closest Approach 2016](https://commons.wikimedia.org/wiki/File:Mars_at_Closest_Approach_2016.webm), Jesús Santos Garzás / APOD Videos, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

### Подготовка роликов отладки

- [Pillow](https://python-pillow.org/)

## Лицензия

Astrocan распространяется по лицензии [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0).

Можно копировать и изменять. Нельзя продавать и использовать в коммерческих целях. При распространении нужно сохранить указание автора: Mikhail Bubnov.

Полный текст — в файле [LICENSE](LICENSE).

Уведомления о сторонних компонентах, которые входят в приложение, собраны в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
