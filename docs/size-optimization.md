# Optymalizacja rozmiaru natywnego PDF Figmy

> Status: zaimplementowane w `src/lib/pdf-core.js`, `src/lib/pdf-merge.js` i
> `src/ui.html`.

## Cel

Natywny PDF Figmy zachowuje wektory i zaznaczalny tekst, ale jego strumienie
operatorów często zawierają współrzędne z sześcioma miejscami dziesiętnymi. W
dokumentach z dużą liczbą ścieżek powtarzająca się precyzja dominuje rozmiar
pliku, choć jest znacznie większa niż rozdzielczość druku lub ekranu.

Optymalizacja zmniejsza ten narzut bez tworzenia obrazu strony i bez
ponownego kodowania istniejących obrazów.

## Co robi wtyczka

1. Eksportuje natywny PDF Figmy i kopiuje jego strony do wyniku.
2. Opcjonalnie analizuje wyłącznie bezpieczne strumienie operatorów:
   - `/Contents` stron,
   - `/CharProcs` fontów Type3,
   - Form XObjects.
3. Tokenizuje zawartość bajt po bajcie i zaokrągla tylko liczby użyte przez
   geometrię oraz pozycjonowanie tekstu.
4. Zostawia bez zmian literalne i heksadecymalne stringi, nazwy, komentarze,
   inline images, operandy koloru i niebędące tekstem strumienie binarne.
5. Kompresuje zmodyfikowane strumienie poziomem deflate 9 i deduplikuje tylko
   zasoby o identycznych bajtach oraz tym samym słowniku PDF po scaleniu stron.

### Presety

| Preset | Precyzja | Zastosowanie |
| --- | ---: | --- |
| Wył. | bez zmian | Gdy ma zostać zachowany każdy operand eksportu Figmy. |
| Standard | 2 miejsca | Zalecany kompromis dla większości dokumentów. |
| Max | 1 miejsce | Najmniejszy plik; bardzo drobna geometria może minimalnie się przesunąć. |

Tryb limitu rozmiaru dla jednego PDF-a buduje kolejno warianty Wył. → Standard
→ Max i zwraca pierwszy mieszczący się w limicie; jeśli żaden nie mieści się,
zwraca najmniejszy z nich.

## Dlaczego nie używamy prostego regexu

PDF content stream jest językiem tokenów, nie zwykłym tekstem. Liczby mogą
wystąpić w stringach, danych obrazu inline, nazwach lub binarnych danych.
Globalne zastąpienie liczb mogłoby uszkodzić dokument. `reduceOperatorPrecision`
rozpoznaje składnię PDF i przepuszcza nieobsługiwane dane bez modyfikacji.

## Bezpieczeństwo znaków wydruku

Gdy włączone są spad lub znaczniki cięcia, `PDFCore.applyPrintMarks` rozszerza
`MediaBox` i ustawia `TrimBox` oraz `BleedBox`. Jeżeli strona źródłowa zawiera
`CropBox`, rozszerza go również do nowego obszaru wydruku. Bez tej operacji
niektóre viewery, drukarki lub RIP-y mogłyby przyciąć wektorowe znaczniki poza
starym CropBoxem.

## Gwarancje i granice

- Wtyczka nie rasteruje artworku i nie używa canvasa do zmiany stron.
- Dane obrazów nie są zmniejszane, dekodowane ani ponownie kodowane.
- Wartości kolorów nie są zaokrąglane przez optymalizator.
- Deduplikacja łączy wyłącznie strumienie o tym samym rozmiarze, hashu, pełnej
  zawartości bajtowej i zserializowanym słowniku PDF. Chroni to semantykę
  renderingu, m.in. `ColorSpace`, `Decode`, maski, wymiary i filtry.
- PDF pozostaje tak edytowalny, jak pozwala jego źródłowa struktura Figmy;
  efekty, maski, przezroczystości, fonty i zdjęcia nadal mogą ograniczać edycję
  w programie docelowym.

## Testy

`npm test` obejmuje tokenizer, bezpieczeństwo stringów i inline images,
boxy wydruku oraz znaczniki cięcia (w tym rozszerzanie istniejącego `CropBox`),
deduplikację z kontrolą słownika strumienia, integrację optymalizacji strumieni
i preflight finalnego PDF-a.

Po zmianach w pipeline uruchom:

```bash
npm test
npm run build
```

Na koniec zaimportuj wtyczkę w Figma Desktop i zweryfikuj rzeczywisty dokument,
zwłaszcza przy presetach Standard i Max.
