# Tesseract.js для распознавания фото отчёта Uli Bonus

Всё лежит здесь, чтобы фото читалось прямо на телефоне, без внешних сервисов
и без ослабления CSP (скрипты только с 'self').

- `tesseract.min.js`, `worker.min.js` — tesseract.js 7.0.0 (Apache-2.0, см. LICENSE)
- `tesseract-core-simd-lstm.wasm.js`, `tesseract-core-lstm.wasm.js` — tesseract.js-core 7.0.0;
  приложение само выбирает SIMD или обычное ядро
- `eng.traineddata.gz` — @tesseract.js-data/eng 1.0.0, модель 4.0.0_best_int

Обновить: `npm i tesseract.js@X tesseract.js-core@X @tesseract.js-data/eng` и скопировать те же файлы.
