// Zeichenbreiten von Saira Condensed SemiBold in 1/1000 der Schriftgröße (Tabelle hmtx der mitgelieferten TTF, der Test vergleicht).
// Damit lässt sich Text ohne DOM und schon vor dem Laden der Schrift einpassen. Ohne Unterschneidung: Der gesetzte Text
// ist höchstens so breit wie hier berechnet, nie breiter.

const list = (text) => text.trim().split(' ').map(Number);
/** Zusammenhängende Bereiche: [erstes Zeichen, Breiten]. */
export const RUNS = [
  [0x20, list(
    '186 240 350 561 409 700 542 198 274 274 406 475 224 300 224 314 477 299 445 431 467 447 474 416 489 474 224 224 475 475 475 382 696 495 488 ' +
    '396 495 423 395 485 521 235 280 486 378 690 524 509 470 509 490 442 414 509 476 737 494 452 432 283 314 282 396 347 175 422 445 342 445 425 ' +
    '296 444 449 214 214 420 214 671 449 435 445 445 302 373 291 449 412 631 419 449 387 296 231 296 453 ',
  )],
  [0xa0, list(
    '186 237 359 436 526 498 231 500 292 577 327 398 475 300 577 301 317 475 296 294 175 451 466 224 155 221 335 398 597 633 650 352 495 495 495 ' +
    '495 495 495 674 396 423 423 423 423 235 235 235 235 496 524 509 509 509 509 509 442 509 509 509 509 509 452 470 458 422 422 422 422 422 422 ' +
    '648 342 425 425 425 425 214 214 214 214 438 449 435 435 435 435 435 475 435 449 449 449 449 449 445 449 495 422 495 422 495 422 396 342 396 ' +
    '342 396 342 396 342 495 481 496 445 423 425 423 425 423 425 423 425 423 425 485 444 485 444 485 444 485 444 521 449 521 449 235 214 235 214 ' +
    '235 214 235 214 235 214 515 428 280 214 486 420 420 378 214 378 214 378 260 383 295 378 220 524 449 524 449 524 449 533 524 449 509 435 509 ' +
    '435 509 435 721 673 490 302 490 302 490 302 442 373 442 373 442 373 442 373 414 291 414 365 414 291 509 449 509 449 509 449 509 449 509 449 ' +
    '509 449 737 631 452 449 452 432 387 432 387 432 387 286 ',
  )],
];
export const EXTRA = { 0x1e9e: 566, 0x2013: 440, 0x2014: 818, 0x2018: 214, 0x2019: 214, 0x201a: 219, 0x201c: 383, 0x201d: 383, 0x201e: 389, 0x2022: 292, 0x2026: 674, 0x20ac: 443, 0x2212: 475 };

const WIDTHS = new Map(Object.entries(EXTRA).map(([c, w]) => [Number(c), w]));
for (const [first, widths] of RUNS) widths.forEach((w, i) => WIDTHS.set(first + i, w));

/** Breite eines Zeichens bei Schriftgröße 1. Zeichen, die der Schrift fehlen, kommen aus einer anderen: großzügig geschätzt. */
export const advance = (char) => {
  const code = char.codePointAt(0);
  return (WIDTHS.get(code) ?? (code > 0xffff ? 1400 : 1050)) / 1000;
};
