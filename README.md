# Astrocan

Astrocan — приложение для астросъёмки на macOS, Windows и Linux. Оно управляет фотокамерой по USB через gphoto2, а также показывает поток камер SVBONY SV105/SV205 и встроенной камеры: Live View, наведение резкости, съёмка кадров и серий, запись потока и удержание выбранного объекта в центре кадра.

Приложение рассчитано на съёмку планет, Луны, звёзд и других ярких объектов, когда важны стабильный Live View, контроль фокуса и сохранение материала в удобном для обработки формате.

## Возможности

- Подключение фотокамеры по USB и обход системного перехвата `ptpcamerad`.
- Видеопоток камер SVBONY SV105 и SV205, а также встроенной камеры Mac. Их выбирают кнопкой «Источник».
- Live View с масштабом 1×, 2×, 4×, 6× и лупой по выбранной области.
- Звуковой гид резкости: частота сигнала меняется вместе с резкостью выбранного участка.
- Отдельные параметры Live View и фото: ISO, выдержка, баланс белого, цвет или чёрно-белый режим. Если камера не умеет задавать ISO и выдержку по отдельности, вместо них показывается один параметр «Экспозиция».
- Съёмка одного кадра и серии с паузой после зеркала и между кадрами. Серию можно остановить кнопкой «Завершить серию».
- Форматы фото: JPEG, RAW, FITS для Siril и TIFF 16 бит.
- Запись Live View по времени или по числу кадров: сжатое видео, AVI без сжатия или последовательность TIFF.
- Трекинг планет, звёзд, спутников и области: найденные объекты отмечаются рамкой, выбранный объект остаётся в центре кадра. Область задаётся прямоугольником и удерживается по текстуре участка. Съёмка и запись берут стабилизированный crop с настраиваемыми полями. Переключатель «Оповещение о приближении к краю» включает звук и подсветку стороны, когда стабилизированная область подходит к границе изображения или цель теряется.
- Дневная и ночная темы: кнопка в окне и пункты в меню «Вид». Иконка в строке меню.
- Дополненная реальность: переключатель вкл/выкл, параметры телескопа и камеры, место и UTC, подписи морей, кратеров и гор поверх Live View. В режиме «Звездное небо» кадр привязывается к небу, показываются координаты окуляра и подписи звёзд, галактик, туманностей, планет и комет. Для звёзд задаётся лимит: сначала подписываются самые яркие. Поиск планеты ставит стрелку к краю кадра, если планета ещё вне поля. Каталог Луны, каталог звёзд, эфемериды и решатель лежат в каталоге приложения. Привязка считается локально и не входит в цикл отрисовки кадра.
- Режим отладки: кнопка «Источник» справа внизу подменяет Live View закольцованным роликом, чтобы проверить фокус, трекинг, съёмку и запись без камеры.

Снимки по умолчанию сохраняются в `~/Pictures/Astrocan/дд.мм.гггг`.

Страница релизов: [bubnov-mikhail.github.io/astrocan](https://bubnov-mikhail.github.io/astrocan/). Её собирает GitHub Actions из каталога `landing/`. Ссылки на скачивание ведут на [релизы GitHub](https://github.com/bubnov-mikhail/astrocan/releases).

## Установка для использования

Astrocan вызывает внешние программы, поэтому их нужно установить отдельно:

- **gphoto2** — нужен для фотокамер PTP.
- **ffmpeg** — обязателен для записи Live View и для потока SVBONY и встроенной камеры.
- **LibRaw** (`dcraw_emu`) — нужен для сохранения FITS и TIFF 16 бит.

### macOS

Нужны macOS 12 или новее и [Homebrew](https://brew.sh).

```bash
brew install gphoto2 ffmpeg libraw
```

1. Откройте DMG со страницы релизов или локальный `dist-macos/Astrocan_1.3.1_aarch64.dmg`.
2. Перетащите Astrocan в «Программы» либо запустите `.app` напрямую.
3. Подключите камеру по USB и откройте Astrocan. Для SVBONY или встроенной камеры нажмите «Источник» и выберите её. macOS может спросить доступ к камере.

Сборка подписана локально. Если macOS блокирует первый запуск, откройте приложение через контекстное меню «Открыть».

### Windows

Нужна 64-битная Windows 10 или новее и [MSYS2](https://www.msys2.org/).

В терминале MSYS2 UCRT64:

```bash
pacman -S mingw-w64-ucrt-x86_64-gphoto2 mingw-w64-ucrt-x86_64-ffmpeg mingw-w64-ucrt-x86_64-libraw
```

Добавьте `C:\msys64\ucrt64\bin` в PATH и перезапустите сеанс. Затем установите Astrocan из установщика на странице релизов.

### Linux

Сборка рассчитана на Ubuntu 22.04 и новее или Debian 12. В Ubuntu и Debian:

```bash
sudo apt update
sudo apt install gphoto2 ffmpeg libraw-bin libwebkit2gtk-4.1-0
```

AppImage сделайте исполняемым и запустите. Пакет DEB ставится командой `sudo apt install ./Astrocan_*_amd64.deb`. Если файловый менеджер уже открыл фотокамеру, извлеките её перед запуском Astrocan.

Без камеры интерфейс можно проверить в самом приложении: нажмите «Источник» и выберите ролик Луны, «Луна - трекинг области», Юпитера, Сатурна, Марса или «Звездное небо». Эти ролики входят в сборку.

## Установка для разработки

Нужны:

- macOS 12 или новее
- Xcode Command Line Tools: `xcode-select --install`
- [Homebrew](https://brew.sh)
- Node.js и npm
- Rust и Cargo
- зависимости запуска: `gphoto2`, `ffmpeg`, `libraw`
- для дополненной реальности в режиме разработки: Python из `.venv` с `skyfield`, `opencv-python-headless`, `numpy`, `pillow` и `scipy`. Готовое приложение уже содержит каталоги Луны и звёзд и решатель в своём каталоге.

Текущая версия хранится в файле `VERSION`. Скрипты `npm run dev` и `npm run build` записывают её в `package.json`, `src-tauri/Cargo.toml` и `src-tauri/tauri.conf.json`.

```bash
brew install gphoto2 ffmpeg libraw
npm install
python3 -m venv .venv
.venv/bin/pip install skyfield numpy opencv-python-headless pillow scipy pytest
npm run tauri dev
```

Проверка решателя:

```bash
.venv/bin/python -m pytest tests/test_lunar_solver.py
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

Готовые файлы появятся в `dist-landing/`. В репозитории workflow `.github/workflows/release.yml` собирает DMG, установщик Windows, AppImage и DEB по тегу `v*` или ручному запуску, публикует GitHub Release и обновляет GitHub Pages. Для публикации в настройках репозитория источник Pages должен быть GitHub Actions.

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

- `serde`, `serde_json`, `chrono`, `dirs`, `parking_lot`, `regex`, `thiserror`, `image`, `uuid` — MIT OR Apache-2.0
- `portable-pty` — MIT

### Ролики отладки

- Луна: [Moon Close Up (Free to Use Stock Video Footage)](https://commons.wikimedia.org/wiki/File:Moon_Close_Up_(Free_to_Use_Stock_Video_Footage).webm), Jeffrey Beach, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Кадр стабилизирован, обрезан и дополнен плавным изменением резкости.
- Луна - трекинг области: собственная съёмка автора. Участок лунной поверхности смещается по кадру. Ролик уменьшен до 960×540 и 15 кадр/с для Live View.
- Луна · общий план: [2022-09-11 LJUBLJANA doma Luna 3](https://commons.wikimedia.org/wiki/File:2022-09-11_LJUBLJANA_doma_Luna_3.webm), NaIzletuSi, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Вырезан фрагмент, где полный диск целиком помещается в кадр и почти неподвижен, без облаков. Кадр стабилизирован и обрезан.
- Луна · крупный план: [2012-07-26 22-00-15-moon.ogv](https://commons.wikimedia.org/wiki/File:2012-07-26_22-00-15-moon.ogv), Thomas Bresson, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Съёмка через телескоп Celestron C8. Вырезан фрагмент с кратерами, медленное смещение поверхности стабилизировано.
- Юпитер: [Jupiter-HubbleSpaceTelescope-Animation-20190823](https://commons.wikimedia.org/wiki/File:Jupiter-HubbleSpaceTelescope-Animation-20190823.webm), NASA, ESA, A. Simon, M.H. Wong и L. Hustak / Hubble OPAL.
- Сатурн: собственная съёмка автора.
- Марс: [Mars at Closest Approach 2016](https://commons.wikimedia.org/wiki/File:Mars_at_Closest_Approach_2016.webm), Jesús Santos Garzás / APOD Videos, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- Звездное небо: [Астрономические наблюдения с помощью EAA (Electronically Assisted Astronomy)](https://vkvideo.ru/video-189670266_456239486), Астротеатр. Live View через 80-мм ED рефрактор. Из записи взят фрагмент 21:15–21:45, обрезана правая панель камеры.

### Подготовка роликов отладки

- [Pillow](https://python-pillow.org/)

## Лицензия

Astrocan распространяется по лицензии [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0).

Можно копировать и изменять. Нельзя продавать и использовать в коммерческих целях. При распространении нужно сохранить указание автора: Mikhail Bubnov.

Полный текст — в файле [LICENSE](LICENSE).

Уведомления о сторонних компонентах, которые входят в приложение, собраны в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
