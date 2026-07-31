# Listing Figma Community

Tekst i checklist do publikacji **Finally — Better exports for Figma** w Figma
Community. Publikacja odbywa się w Figmie: **Plugins → Manage → Publish**.

## Nazwa

Finally — Better exports for Figma

## Tagline

Natywny PDF Figmy z wektorami, boxami wydruku i raportem struktury pliku.

## Opis

Eksportuj ramki Figmy do **natywnego PDF Figmy**, bez zamiany całej strony na
obraz.

- **Zachowaj wektory** — plugin eksportuje PDF bezpośrednio z Figmy, scala strony
  w strukturze PDF i nie przepisuje artworku przez canvas. Tekst, ścieżki i inne
  elementy pozostają tak edytowalne, jak zapisuje je sam Figma PDF.
- **Jeden PDF albo osobne pliki** — połącz wybrane ramki w dokument wielostronicowy
  lub pobierz osobne PDF-y w ZIP-ie. Ustaw kolejność stron metodą drag-and-drop.
- **Boxy wydruku i znaczniki cięcia** — dodaj spad, `MediaBox`, `TrimBox`,
  `BleedBox` oraz wektorowe crop marks bez rasteryzacji strony. Istniejący
  `CropBox` jest rozszerzany razem z `MediaBox`, aby znaczniki nie zostały
  obcięte przez viewer lub RIP.
- **Mniejszy plik bez zmiany obrazów** — opcjonalna optymalizacja redukuje
  precyzję współrzędnych w bezpiecznych strumieniach operatorów PDF. Obrazy i
  wartości kolorów nie są ponownie kodowane.
- **Rzetelny raport finalnego PDF-a** — po eksporcie zobacz liczbę stron, rozmiar,
  wymiary i boxy w pt/mm, obrazy, fonty, strukturę źródłowego artworku `vector`
  / `mixed` / `raster-only` (bez znaków dodanych przez plugin), wykryte
  przestrzenie kolorów, profil dokumentu Figmy oraz ograniczenia edytowalności.
- **Wygodna praca** — miniatury ram, pamiętane ustawienia, szablony nazw,
  interfejs po polsku i angielsku oraz motyw jasny/ciemny.
- **Anulowanie eksportu** — przycisk Stop i klawisz Escape przerywają trwający
  eksport na granicy kolejnych ramek bez rasteryzacji.
- **Zakładki PDF** — natywne outline'u `/Outlines` oparte na nazwach stron,
  widoczne w każdym viewerze obsługującym zakładki, które przetrwają
  optymalizację i deduplikację.

Wszystko działa lokalnie we wtyczce — bez uploadów i bez dostępu do sieci.

> PDF może zawierać zdjęcia, maski, efekty, przezroczystości lub fonty, które
> ograniczają edycję w programach zewnętrznych. Raport opisuje wykrywalną
> strukturę pliku; nie jest gwarancją pełnej edytowalności w każdym edytorze.

## Tagi

pdf, export, figma, vector, print, preflight, bleed, crop-marks, bookmarks

## Assety

- `assets/icon.svg` — ikona wtyczki; przed publikacją wyeksportuj ją jako PNG
  128×128.
- `publikacja/screenshots/` — katalog przeznaczony na **nowe** screenshoty
  aktualnego workflowu. Historyczne obrazy zostały usunięte, bo pokazywały
  nieistniejące już kontrolki.

## Identyfikator wtyczki

`manifest.json` używa identyfikatora Community `1653737759217582417`.

## Checklist przed publikacją

- [ ] `npm run build` generuje aktualny `ui.html`.
- [ ] `npm test` jest zielone.
- [ ] Ikona została wyeksportowana do PNG.
- [ ] Wykonano nowe screenshoty aktualnego native-PDF workflowu.
- [ ] Ręcznie sprawdzono jeden scalony PDF i jeden ZIP w prawdziwym dokumencie Figmy.
- [ ] Zweryfikowano boxy, crop marks i raport po eksporcie.
