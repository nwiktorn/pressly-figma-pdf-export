# Finally — Better exports for Figma

**Finally** eksportuje ramki Figmy jako **natywny PDF Figmy**. To jedyny format
wyjściowy wtyczki: zachowuje to, co Figma zapisuje jako tekst, ścieżki i inne
wektorowe struktury PDF, zamiast zamieniać całą stronę w obraz.

Wtyczka działa lokalnie w Figmie — bez uploadów i bez połączeń sieciowych.

## Co otrzymujesz

- **Natywny PDF Figmy** — pojedynczy dokument wielostronicowy albo osobne PDF-y
  w archiwum ZIP. Wtyczka pobiera PDF bezpośrednio z API eksportu Figmy i kopiuje
  jego strony w strukturze PDF.
- **Bez rasteryzacji artworku** — wtyczka nie tworzy pełnostronicowych obrazów,
  nie korzysta z canvasa do przepisywania strony i nie zmienia istniejących danych
  obrazów. Powtarzające się zasoby o identycznych bajtach i tym samym słowniku
  PDF mogą zostać zapisane tylko raz w scalonym PDF-ie.
- **Spad i znaczniki cięcia** — zapisane jako natywne boxy i operatory PDF:
  `MediaBox`, `TrimBox`, `BleedBox` oraz wektorowe crop marks. Jeżeli PDF
  źródłowy ma `CropBox`, wtyczka rozszerza go razem z `MediaBox`, aby znaczniki
  nie zostały obcięte przez viewer lub RIP.
- **Kontrolowana optymalizacja rozmiaru** — opcja Standard zaokrągla bezpiecznie
  współrzędne operatorów do 2 miejsc dziesiętnych, a Max do 1 miejsca. Dane obrazów
  i operandy koloru pozostają nietknięte. Limit rozmiaru dla scalonego PDF-a
  automatycznie porównuje warianty Wył. → Standard → Max.
- **Raport finalnego PDF-a** — po eksporcie pokazuje faktyczne parametry gotowego
  pliku: strony, wielkość, boxy w pt/mm, obrazy, fonty, klasyfikację źródłowego
  artworku (`vector`, `mixed`, `raster-only`) bez znaków cięcia dodanych przez
  wtyczkę, wykryte przestrzenie kolorów i OutputIntent, profil dokumentu Figmy
  oraz ostrożną ocenę edytowalności. W ZIP-ie raport jest wyświetlany osobno dla
  każdego PDF-a.
- **Praca wygodna na dużych plikach** — miniatury, kolejność stron, pamiętane
  ustawienia, szablony nazw, motyw jasny/ciemny i interfejs EN/PL.
- **Anulowanie eksportu** — przycisk **Stop** oraz klawisz **Escape** przerywają
  trwający eksport w dowolnym momencie. Anulowanie działa na granicy ramek
  (`exportAsync` Figma nie da się przerwać w locie) i nie rasteryzuje żadnego
  elementu — natywny strumień PDF pozostaje nietknięty.
- **Zakładki PDF** — włącz opcję w karcie metadanych, a wtyczka doda natywne
  outline'u `/Outlines` oparte na kolejności stron w dokumencie. Są one częścią
  struktury PDF (każda zakładka ma `/Dest` do konkretnej strony) i przetrwają
  optymalizację oraz deduplikację.

## Ważne ograniczenia

„Natywny PDF Figmy” nie oznacza bezwarunkowej pełnej edytowalności w każdym
programie. Figma może zapisać element jako tekst, wektor, ścieżkę lub obraz.
Zdjęcia pozostają bitmapami; maski, efekty, przezroczystości, blend modes oraz
fonty mogą ograniczać późniejszą edycję. Raport opisuje wykrywalną strukturę,
ale nie jest gwarancją zachowania każdej właściwości w Adobe Illustratorze ani
innym edytorze PDF.

Wtyczka raportuje profil **dokumentu Figmy** (`LEGACY`, `SRGB` lub `DISPLAY_P3`),
gdy Figma go udostępnia. Nie deklaruje konwersji kolorystycznej. Jeśli drukarnia
wymaga konkretnego procesu prepress, przekaż jej ten natywny PDF Figmy i wykonaj
konwersję zgodnie z jej specyfikacją poza wtyczką.

## Architektura

| Plik | Rola |
| --- | --- |
| `manifest.json` | Manifest Figmy: `documentAccess: dynamic-page` i brak dozwolonych domen sieciowych. |
| `code.js` | Sandbox: znajduje eksportowalne elementy i zawsze wywołuje `exportAsync({ format: 'PDF' })`. Przekazuje też profil dokumentu Figmy. |
| `src/ui.html` | **Źródło** interfejsu oraz pipeline'u budowania/scalania PDF. Edytuj ten plik. |
| `ui.html` | **Wygenerowany** entry point: źródło z wbudowanymi bibliotekami. Nie edytuj ręcznie. |
| `src/lib/pdf-core.js` | Czyste, testowalne helpery geometrii wydruku i bezpiecznej redukcji precyzji operatorów PDF. |
| `src/lib/pdf-merge.js` | Deduplikacja identycznych strumieni oraz optymalizacja wyłącznie bezpiecznych strumieni operatorów. |
| `src/lib/pdf-inspect.js` | Read-only preflight gotowego PDF-a używany przez UI i testy. |
| `assets/icon.svg` | Ikona Community/wtyczki. |
| `build.mjs` | Wbudowuje `pdf-lib`, `jszip`, `pako` i moduły aplikacji w `src/ui.html`, tworząc `ui.html`. |
| `test/` | Testy Node dla rdzenia, inspektora i kontraktów native-PDF. |

Biblioteki są wbudowane podczas builda, dzięki czemu wtyczka działa offline i
spełnia politykę `networkAccess` Figmy. `build.mjs` używa callbacków w
`String.replace`, aby znaki `$` z minifikowanych bibliotek nie były interpretowane
jako sekwencje zastępcze.

## Rozwój

```bash
npm install        # instaluje zależności
npm run build      # generuje ui.html z src/ui.html
npm run watch      # przebudowuje ui.html po zmianach w src/
npm test           # uruchamia pełny zestaw testów Node
```

Następnie w Figma Desktop wybierz **Plugins → Development → Import plugin from
manifest…** i wskaż `manifest.json`. Po zmianie `src/ui.html` uruchom
`npm run build` i przeładuj wtyczkę.

> Edytuj `src/ui.html`, nigdy wygenerowany `ui.html`.

## Publikacja

Manifest używa identyfikatora Community `1653737759217582417`. Aktualny tekst
listingu znajduje się w [`docs/community.md`](docs/community.md). Stare zrzuty
interfejsu zostały celowo usunięte po zmianie workflowu; przed publikacją wykonaj
nowe zrzuty z bieżącego `ui.html` lub z wtyczki zaimportowanej do Figmy.
