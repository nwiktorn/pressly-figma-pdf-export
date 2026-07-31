# Vector-First PDF i Preflight eksportu — plan wdrożenia

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.
> **Lokalne ograniczenie:** użytkownik preferuje bezpośrednią realizację zamiast subagentów. Wykonuj zadania bez delegacji, w ścisłym cyklu RED → GREEN → REFACTOR. Nie commituj ani nie pushuj bez wyraźnego polecenia użytkownika.

**Goal:** Usunąć mylący, rasterowy tryb CMYK i zostawić jeden, najlepszy możliwy eksport natywnego PDF-a Figmy zachowujący obiekty wektorowe; dodać wiarygodny preflight z rzeczywistymi wymiarami końcowego PDF-a, liczbą stron, rozmiarem pliku, źródłowym profilem dokumentu i informacją o strukturze zasobów.

**Architecture:** Plugin zawsze eksportuje wybrane ramki przez `node.exportAsync({ format: 'PDF' })`, scala je natywnie przez `pdf-lib` i zachowuje wektorowe treści oddane przez Figmę. Spady oraz znaczniki cięcia pozostają operacjami PDF-native. Nowy moduł DOM-free analizuje finalne bajty PDF po eksporcie; UI pokazuje osobno estymację przed eksportem i autorytatyczny raport po eksporcie.

**Tech Stack:** Figma Plugin API, PDF native export, `pdf-lib`, `pako`, JSZip, Node `assert`; bez nowych zależności i bez zewnętrznej usługi kolorystycznej.

---

## Decyzja produktowa i granice zakresu

### W zakresie

- Jeden tryb: **Figma PDF — Vector / editable artwork**.
- Zachowanie istniejących trybów „jeden PDF” i „osobne PDF-y w ZIP-ie”.
- Zachowanie metadanych, spadów, znaczników cięcia, kolejności stron, optymalizacji strumieni i opcjonalnego budżetu rozmiaru.
- Wyświetlanie profilu dokumentu Figmy jako informacji źródłowej (`LEGACY`, `SRGB`, `DISPLAY_P3`), bez fałszywego nazywania każdego eksportu „sRGB”.
- Preflight przed eksportem oraz raport faktycznie wygenerowanego PDF-a po eksporcie.
- Pełne usunięcie CMYK raster, PDF/X-1a, FOGRA39, konwersji RGBA→CMYK, kodera JPEG CMYK i związanych z nimi tekstów/dokumentacji/assetów.

### Poza zakresem

- Nie implementować pozornego „CMYK Vector” przez podmianę tokenów PDF lub samo osadzenie ICC.
- Nie wykonywać konwersji ICC/PDF-X w pluginie.
- Nie obiecywać, że każdy element będzie edytowalnym *live text* w Illustratorze: Figma może wyeksportować tekst jako Type3/krzywe, a obrazy i część efektów pozostają rastrowe już na poziomie źródła.
- Nie zmieniać manifestu ani polityki sieciowej; plugin nadal działa lokalnie i bez uploadów.

### Kryteria akceptacji

1. Interfejs nie zawiera żadnego wyboru, opisu, ustawienia ani postępu CMYK/PDF-X/FOGRA39.
2. Główny export (`code.js`) zawsze wywołuje Figma API z `{ format: 'PDF' }`; PNG pozostaje używany wyłącznie dla miniaturek.
3. Scalony i osobny eksport nie rasteryzują całej strony w pluginie; kopiują strony natywnego PDF Figmy, a spady/marki są dodawane jako wektorowe operacje PDF.
4. Wynik po eksporcie pokazuje: nazwę, dokładny rozmiar pliku, strony, źródłowe px, rzeczywiste `MediaBox`/`TrimBox`/`BleedBox` w mm, profil dokumentu Figmy, typ pipeline’u oraz liczbę obrazów/fontów/Form XObjects.
5. Przy ZIP-ie raport pokazuje rozmiar ZIP-a oraz osobne statystyki wszystkich PDF-ów wewnątrz.
6. Przy braku spadu/znaczników `MediaBox` jest oznaczony jako równy implicit Trim; UI nie udaje, że nieistniejący `TrimBox` był eksplicytnie zapisany w pliku.
7. `npm test`, `npm run build`, syntaktyczna kontrola skryptu z `src/ui.html` oraz `git diff --check` przechodzą pomyślnie.

---

## Docelowy kontrakt danych

### Wiadomość sandbox → UI `init`

Rozszerzyć aktualną wiadomość o bezpieczne, opcjonalne pole:

```js
{
  type: 'init',
  frames,
  selectedFrameIds,
  settings,
  documentColorProfile: figma.root.documentColorProfile || null,
}
```

`null` ma być renderowane jako „Unavailable / Niedostępny”, nie jako domyślne sRGB. Jest to **profil dokumentu źródłowego Figmy**, a nie deklaracja, że finalny PDF zawiera osadzony ICC.

### Wiadomość UI → sandbox `export`

Uprościć do:

```js
{ type: 'export', frameIds: ids }
```

Sandbox zawsze wykonuje:

```js
await node.exportAsync({ format: 'PDF' });
```

Nie przekazywać już `format` ani `scale`. `PNG` w `sendThumbnails()` jest wyjątkiem wyłącznie dla podglądów listy i nie wolno go usuwać.

### Obiekt raportu finalnego PDF

Nowy moduł ma zwracać dane, nie gotowy HTML:

```js
{
  byteLength,
  pdfVersion,                 // np. "1.7", gdy nagłówek jest czytelny
  pageCount,
  pipeline: 'figma-native-pdf',
  documentColorProfile,       // źródłowy profil Figmy lub null
  resources: { images, fonts, forms },
  pages: [{
    index,
    source: { name, widthPx, heightPx } | null,
    mediaBox: { widthPt, heightPt, widthMm, heightMm, explicit: true },
    trimBox:  { widthPt, heightPt, widthMm, heightMm, explicit: boolean },
    bleedBox: { widthPt, heightPt, widthMm, heightMm, explicit: boolean },
    resources: { images, fonts, forms },
  }],
}
```

Jeżeli `TrimBox` albo `BleedBox` nie występuje jawnie, raport ma użyć wymiaru `MediaBox` jako wartości pochodnej i oznaczyć `explicit: false`. To jest uczciwe i nadal daje użytkownikowi praktyczny wymiar cięcia.

---

## Zadania wdrożeniowe

### Task 1: Zabezpieczyć istniejącą ścieżkę wektorową i przygotować testy preflightu

**Objective:** Najpierw utworzyć testy opisujące oczekiwany raport PDF i geometrię drukową, zanim powstanie nowy kod.

**Files:**
- Modify: `package.json:7-11`
- Modify: `test/pdf-core.test.mjs:1-532`
- Create: `test/pdf-inspect.test.mjs`

**Step 1 — RED: dodać testy modułu inspekcji PDF.**

W `test/pdf-inspect.test.mjs` użyć prawdziwego `pdf-lib` do utworzenia małego dokumentu z dwiema stronami, jedną osadzoną bitmapą JPEG, fontem i ręcznie zapisanymi boxami. Dodać osobne testy zachowania:

```js
await test('inspectPdf: reads actual MediaBox, TrimBox and BleedBox in mm', async () => {
  const stats = await PDFInspect.inspectPdf(PDFLib, bytes, {
    documentColorProfile: 'SRGB',
    sources: [{ name: 'Cover', widthPx: 794, heightPx: 1123 }],
  });
  assert.equal(stats.pageCount, 1);
  assert.equal(stats.pages[0].trimBox.explicit, true);
  assert.equal(stats.pages[0].mediaBox.widthMm, expectedMediaWidthMm);
});
```

Pokryć dokładnie:

- odczyt liczby stron i bajtów;
- konwersję punktów PDF na mm (`25.4 / 72`), z jedną wspólną zasadą zaokrąglania do prezentacji;
- explicit `MediaBox`, `TrimBox`, `BleedBox`;
- fallback `TrimBox === MediaBox` z `explicit: false`;
- mapowanie `sources` do stron w kolejności eksportu;
- bezpieczne rozpoznanie nagłówka `%PDF-1.x`;
- liczenie unikalnych obrazów, fontów i Form XObjects także wewnątrz Form XObject;
- profil dokumentu przekazany jako metadana źródłowa, bez udawania osadzonego ICC.

W `test/pdf-core.test.mjs` dodać testy dla API geometrii/znaczników, które zastąpią testy CMYK:

```js
await test('applyPrintMarks: preserves trim and creates vector crop-mark geometry', async () => {
  const page = doc.addPage([300, 200]);
  PDFCore.applyPrintMarks(PDFLib, page, { bleedMm: 3, cropMarks: true });
  assert.equal(page.getTrimBox().width, 300);
  assert.ok(page.getMediaBox().width > 300);
  await PDFDocument.load(await doc.save());
});
```

**Step 2 — uruchomić RED.**

Run:

```bash
node test/pdf-inspect.test.mjs
npm test
```

Expected: test inspekcji kończy się błędem `Cannot find module '../src/lib/pdf-inspect.js'` albo brakiem `PDFInspect`; istniejący suite może jeszcze przechodzić przed usunięciem CMYK.

**Step 3 — dopiero po potwierdzonym RED zmienić skrypt testowy.**

Po utworzeniu testu aktualizować `package.json` do:

```json
"test": "node test/pdf-core.test.mjs && node test/pdf-inspect.test.mjs"
```

Nie usuwać `jpeg-js`: po wycofaniu CMYK nadal jest używany przez test `PDFMerge.optimizeImages` do generowania/dekodowania realnego JPEG-a.

**Step 4 — checkpoint.**

Nie implementować UI w tym zadaniu. Pozostawić testy czerwone i przejść od razu do Task 2.

---

### Task 2: Wydzielić testowalną geometrię drukową i inspektor finalnego PDF-a

**Objective:** Dodać DOM-free API, które jednocześnie eliminuje ryzyko rozjazdu geometrii w preview i daje źródło prawdziwych danych post-export.

**Files:**
- Modify: `src/lib/pdf-core.js:1-747`
- Create: `src/lib/pdf-inspect.js`
- Modify: `build.mjs:27-31`
- Modify: `test/pdf-core.test.mjs`
- Modify: `test/pdf-inspect.test.mjs`

**Step 1 — GREEN: zredukować `PDFCore` do API potrzebnego przez vector path.**

Zachować UMD i eksporty używane przez `PDFMerge`:

- `MM_TO_PT`;
- `looksLikeOperatorStream(bytes)`;
- `reduceOperatorPrecision(bytes, options)`.

Dodać wyłącznie vector-native helpers:

```js
function getPrintGeometry(trimWidthPt, trimHeightPt, { bleedMm = 0, cropMarks = false })
function applyPrintMarks(PDFLib, page, { bleedMm = 0, cropMarks = false })
```

`applyPrintMarks` ma używać `page.drawLine()`/`PDFLib.rgb()` oraz `getPrintGeometry`, ustawiać właściwe `MediaBox`, `TrimBox`, `BleedBox` i rysować crop marks poza trimem. Wszystkie stałe (`gap=2 mm`, `length=5 mm`, `buffer=1 mm`) mają mieszkać w jednym miejscu, zamiast być kopiowane między PDF builderem a UI preview.

Usunąć z tego pliku całą logikę CMYK: `rgbaToCmyk`, `assembleCmykPdf`, `encodeCmykPage*`, `encodeCmykJpeg*`, tablice JPEG, `resolvePako` używane tylko przez tę ścieżkę, ICC/PDF-X i DeviceCMYK. Nie zmieniać algorytmu tokenizer/precision reduction poza dostosowaniem komentarzy.

**Step 2 — GREEN: zaimplementować `src/lib/pdf-inspect.js`.**

Moduł ma być UMD, bez DOM i bez globalnego `PDFLib`; `PDFLib` dostaje jako argument. Implementować:

```js
async function inspectPdf(PDFLib, bytes, options = {})
function formatDocumentColorProfile(profile)
function ptToMm(value)
function getExplicitPageBox(PDFLib, page, key)
```

Zasady implementacyjne:

- Ładować **finalne** `bytes` przez `PDFDocument.load`, nigdy nie wyliczać wyników wyłącznie z konfiguracji UI.
- Czytać jawne boxy niskopoziomowo przez `page.node` + `PDFName`; publiczne `getTrimBox()` może zwrócić fallback i nie informuje, czy `/TrimBox` fizycznie istnieje.
- Rekurencyjnie przeglądać `/Resources`, przechodząc do `/Subtype /Form`, deduplikując indirect refs, i liczyć `/Image`, `/Font`, `/Form`.
- Nie wystawiać tych liczników jako absolutnej diagnozy „edytowalny / nieedytowalny”. Raport ma mówić „Figma native PDF — zachowuje wektory oddane przez Figmę; może zawierać obrazy i efekty rastrowe”.
- Gdy mapowanie source frame → strona nie jest jednoznaczne, przypisać `source: null` zamiast błędnej nazwy.

**Step 3 — podłączyć moduł do builda.**

Dodać `src/lib/pdf-inspect.js` do `APP_MODULES` w `build.mjs` za `pdf-core.js` i `pdf-merge.js`. Nie dodawać nowej biblioteki NPM.

**Step 4 — GREEN verification.**

Run:

```bash
node test/pdf-core.test.mjs
node test/pdf-inspect.test.mjs
npm test
node build.mjs
```

Expected: wszystkie testy przechodzą; `ui.html` zawiera `PDFInspect`, ale nie ma jeszcze usuniętego UI CMYK.

**Step 5 — REFACTOR.**

Usunąć z testów wszystkie helpery i importy wykorzystywane wyłącznie przez CMYK, dopiero gdy nowe testy geometrii i inspekcji są zielone. Zachować testy deduplikacji, `optimizeImages` i tokenizer precision reduction.

---

### Task 3: Zmienić kontrakt sandboxu na bezwarunkowy native PDF i przekazać profil dokumentu

**Objective:** Uniemożliwić przypadkowe wejście do PNG/raster ścieżki podczas właściwego eksportu.

**Files:**
- Modify: `code.js:63-79,112-153`
- Create: `test/vector-export-contract.test.mjs`
- Modify: `package.json:7-11`

**Step 1 — RED: test kontraktu eksportu.**

Dodać mały test source-contract, bo Figma runtime nie jest wykonywany przez Node suite:

```js
const sandbox = readFileSync('code.js', 'utf8');
assert.match(sandbox, /const exportSettings = \{ format: 'PDF' \};/);
assert.doesNotMatch(sandbox, /format === 'PNG'/);
assert.match(sandbox, /documentColorProfile/);
```

Test ma jawnie dopuszczać PNG w `sendThumbnails()` i zabraniać go wyłącznie w handlerze `msg.type === 'export'`.

**Step 2 — potwierdzić RED.**

Run:

```bash
node test/vector-export-contract.test.mjs
```

Expected: FAIL, ponieważ obecny handler rozgałęzia `format === 'PNG'` i nie przekazuje profilu dokumentu.

**Step 3 — GREEN: uprościć `code.js`.**

- W `pushInit()` bezpiecznie odczytać `figma.root.documentColorProfile`; jeśli host nie wystawia pola, przesłać `null`.
- W handlerze export destructuryzować tylko `{ frameIds }`.
- Zastąpić ternary `format === 'PNG' ? ... : ...` jedną stałą `{ format: 'PDF' }`.
- Nie przesyłać `scale`; szerokość/wysokość w danych result pozostaje, ponieważ jest potrzebna do raportu źródłowych px.
- Nie ruszać `sendThumbnails()`.

**Step 4 — verification.**

Run:

```bash
node test/vector-export-contract.test.mjs
npm test
node --check code.js
```

Expected: zielony test kontraktu, bez błędów składni.

---

### Task 4: Usunąć z UI cały wybór CMYK i bezpiecznie zmigrować zapisane ustawienia

**Objective:** Użytkownik ma mieć jedną, uczciwie opisaną ścieżkę wektorową, bez starych CMYK settings odtwarzanych z `clientStorage`.

**Files:**
- Modify: `src/ui.html:1-1913`
- Modify: `test/vector-export-contract.test.mjs`

**Step 1 — RED: rozszerzyć test kontraktu produktu.**

Test powinien wykazać, że `src/ui.html` nadal zawiera niepożądane elementy. Sprawdzić precyzyjnie brak:

- `name="profile"`, `profileCMYKCard`, `bannerCMYK`, `qualityCard`;
- `rgbaToCmyk`, `pngToRgba`, `buildCmykPdf`, `cmykOpts`;
- `pdfxCheck`, `whiteBgCheck`, `dpiGroup`, `compression`, `inkLimit`;
- tekstów/kluczy i18n CMYK/PDF-X/FOGRA39.

Nie sprawdzać globalnie słowa `PNG`, bo miniaturki pozostają prawidłowe.

**Step 2 — GREEN: przebudować markup i stan.**

- Usunąć `<!-- @INJECT:ICC_PROFILE -->`.
- Zastąpić cały selector profilu (obecnie okolice `src/ui.html:394-432`) jednym cardem „Output” z badge `Vector PDF`, profilem dokumentu i ostrzeżeniem:
  - EN: „Native Figma PDF. Vector artwork is preserved where Figma exports it. Convert to the printer’s CMYK/ICC profile in a prepress tool.”
  - PL: „Natywny PDF Figmy. Elementy wektorowe pozostają wektorami w zakresie, w jakim eksportuje je Figma. Konwersję do docelowego CMYK/ICC wykonaj później w narzędziu prepress.”
- Usunąć quality card CMYK, DPI pills, JPEG/Flate select, ink limit, PDF/X and white-background control.
- Pozostawić optimization card. Zmienić opis `Max`: obniża tylko duże, osadzone JPEG-i; nie rasteryzuje całych stron.
- Zmienić `S` na whitelistę realnych ustawień:

```js
const S = {
  mode: 'multi', lang: 'en', theme: 'light',
  bleed: false, bleedMm: 3, cropMarks: false,
  optimize: 'standard', sizeBudget: false, budgetMb: 2,
};
```

- Uprościć `syncQualityControls()`, handler keyboard radiogroup i `updateBtn()` tak, aby nie zależały od `S.profile`.
- Usunąć `updateDpiReadout()` i zastąpić go renderingiem vector preflightu; dla wektora nie pokazywać fikcyjnego DPI.
- W `collectSettings()` zapisywać wyłącznie whitelistę. W `applySettings()` ignorować stare klucze `profile`, `scale`, `compression`, `jpegQuality`, `inkLimit`, `pdfx`, `whiteBg` oraz dawny `qualityPreset`; nie wysyłać ich z powrotem do storage.
- Zaktualizować **każdy** tekst w `I18N.en` i `I18N.pl`, a w `applyLocale()` usunąć odwołania do skasowanych DOM IDs.

**Step 3 — zachować dostępność i motywy.**

- Każdy nowy `<button>` musi mieć jawne `color: var(--fg)` także w dark mode.
- Zachować poprawne `aria-*` przy collapsible cards i segmentach mode.
- Nie wstrzykiwać nazw ramek przez nieescaped `innerHTML`; dla nowego raportu używać `textContent`/tworzenia DOM lub istniejącego `esc()` dla kontrolowanych fragmentów HTML.

**Step 4 — verification.**

Run:

```bash
node test/vector-export-contract.test.mjs
awk '/^<script>$/{f=1;next} /^<\/script>$/{f=0} f' src/ui.html > /tmp/finally-ui.js && node --check /tmp/finally-ui.js
npm test
```

Expected: brak odniesień do CMYK w UI; skrypt UI parsuje się; testy pozostają zielone.

---

### Task 5: Zbudować estymację przed eksportem oraz raport autorytatyczny po eksporcie

**Objective:** Użytkownik widzi zarówno przewidywaną geometrię przed kliknięciem, jak i dane odczytane z finalnego PDF-a po eksporcie.

**Files:**
- Modify: `src/ui.html:430-527,1349-1451,1588-1895`
- Modify: `test/pdf-inspect.test.mjs`

**Step 1 — RED: rozszerzyć testy o artefakty merged i ZIP.**

Dodać testy funkcji pomocniczych/UI-agnostic data shaping (wydzielić małą, czystą funkcję jeśli potrzeba), które potwierdzają:

- jeden wynik merged ma `pageCount`, sumę zasobów i każdy source frame w poprawnej kolejności;
- osobne PDF-y mają własny raport, a ZIP ma `archiveByteLength`, `pdfCount`, `pdfByteLengthTotal` i listę zawartości;
- finalne boxy z `applyPrintMarks()` odpowiadają raportowi `inspectPdf()`;
- brak jawnych bleed/crop boxes nie produkuje fałszywego `explicit: true`.

**Step 2 — GREEN: stworzyć preflight przed eksportem.**

W nowej karcie „Export preflight / Kontrola przed eksportem” wyświetlać dla zaznaczonych ramek:

- kolejność stron;
- nazwa ramki;
- source px;
- Trim, Bleed i Media (mm), obliczone przez `PDFCore.getPrintGeometry()` z tych samych stałych co finalny PDF;
- znacznik „Figma native PDF · vector-preserving”;
- profil dokumentu Figmy;
- w trybie osobnych plików informację, że wynik będzie ZIP-em PDF-ów.

Dla wielu rozmiarów ramki wyświetlić zwięzłe podsumowanie oraz rozwijalną tabelę per strona; nie sugerować, że jedna wartość mm opisuje wszystkie strony.

`updateBleedPreview()` ma przestać mieć własne `gapMm/lenMm/bufMm`; ma korzystać z geometrii dostarczonej przez `PDFCore`.

**Step 3 — GREEN: przebudować result pipeline.**

- W `handleExportDone` zachować kolejność `data` zwróconą przez sandbox.
- Dla merged PDF wywołać `PDFInspect.inspectPdf(PDFLib, finalBytes, { sources: data, documentColorProfile })` **po** finalizacji, deduplikacji i dodaniu spadów/znaczników.
- Dla separate ZIP wywoływać inspekcję dla każdego indywidualnego PDF-a przed `zip.generateAsync`, a po spakowaniu dodać rozmiar archiwum.
- Nie blokować pobierania, jeśli sama inspekcja zawiedzie: pobranie ma działać, a UI pokazuje lokalne, przetłumaczone „Nie udało się odczytać statystyk finalnego PDF-a”. Błąd ma być widoczny w console z kontekstem.
- Rozszerzyć `showResults()` do komponentu raportu. Pierwszy wiersz: nazwa i rzeczywisty size. Dalej: pages, PDF version, vector pipeline, document color profile, total resources. Tabela per-page: source px, Trim/Bleed/Media mm, images/fonts/forms.
- W ZIP-ie: wyświetlić „ZIP: X MB · N PDF-ów” i rozwijalne `Files inside ZIP / Pliki w ZIP-ie` z raportami każdego PDF-a.

**Step 4 — język i formatowanie.**

Dodać komplet kluczy EN/PL dla: `output`, `nativeVector`, `sourceColorProfile`, `profileUnavailable`, `preflight`, `finalReport`, `page`, `sourcePixels`, `trimBox`, `bleedBox`, `mediaBox`, `implicit`, `images`, `fontResources`, `formXObjects`, `archive`, `filesInsideArchive`, `inspectionUnavailable`, `vectorCaveat`.

Dla jednostek stosować konsekwentnie:

- px: liczby całkowite;
- mm: maks. 2 miejsca, locale-aware separator;
- rozmiar: B / KB / MB z maks. 2 miejscami;
- PDF box: zawsze szerokość × wysokość, nie pozycja lewego dolnego rogu.

**Step 5 — verification.**

Run:

```bash
node test/pdf-inspect.test.mjs
npm test
node build.mjs
awk '/^<script>$/{f=1;next} /^<\/script>$/{f=0} f' src/ui.html > /tmp/finally-ui.js && node --check /tmp/finally-ui.js
```

Expected: raport jest oparty o finalne bytes, nie tylko ustawienia UI; nie ma DPI w wektorowym pipeline.

---

### Task 6: Usunąć martwy CMYK/ICC bundle i jego testy bez naruszenia RGB optimizerów

**Objective:** Nie zostawić ukrytego, nieużywanego kodu ani 650 KB ICC w produkcie.

**Files:**
- Modify: `build.mjs:27-90`
- Delete: `assets/CoatedFOGRA39.icc`
- Delete: `publikacja/screenshots/02-cmyk-print-settings.png`
- Modify: `NOTICE.md:1-13`
- Modify: `test/pdf-core.test.mjs:1-275`
- Modify: `src/lib/pdf-core.js`
- Modify: `src/ui.html`
- Modify: `ui.html` via build only

**Step 1 — RED: dodać test/brakową asercję bundle contract.**

W `test/vector-export-contract.test.mjs` dopisać asercje, że:

```js
assert.doesNotMatch(readFileSync('build.mjs', 'utf8'), /ICC_PROFILE|ICC_MARKER|__ICC_CMYK__/);
assert.equal(existsSync('assets/CoatedFOGRA39.icc'), false);
```

Najpierw musi to failować.

**Step 2 — GREEN: uprościć build.**

- Usunąć `ICC_PROFILE`, `ICC_MARKER`, `buildIccBlock()`, ICC marker validation/replacement oraz wzmianki o ICC w logu buildu.
- Zachować callback replacement (`.replace(MARKER, () => code)`) dla vendorów/modułów — jest konieczny do nieuszkadzania `$` w bundlowanych bibliotekach.
- Usunąć marker ICC z `src/ui.html`.
- Usunąć asset ICC i CMYK screenshot z Gita.
- Usunąć blok ICC z `NOTICE.md`; zachować noty `pdf-lib`, JSZip i pako.

**Step 3 — zachować tylko potrzebne testy i zależności.**

Usunąć CMYK-only testy: RGB→CMYK, PDF/X, FOGRA39 roundtrip, JPEG CMYK, `/Decode` regresję, async JPEG encoding i helpery, które są wyłącznie dla nich.

Pozostawić:

- `PDFMerge.optimizeImages` — wymaga `jpeg-js` tylko w testach;
- `dedupeStreams`;
- `looksLikeOperatorStream`;
- `reduceOperatorPrecision`;
- integration test precision reduction;
- nowe testy `applyPrintMarks` i `PDFInspect`.

Nie usuwać `pako`, `jpeg-js` ani `@pdf-lib/fontkit` z `package.json` bez osobnego `npm test` potwierdzającego, że są nieużywane.

**Step 4 — verification.**

Run:

```bash
node test/vector-export-contract.test.mjs
npm test
npm run build
```

Expected: build nie próbuje czytać pliku ICC, wygenerowane `ui.html` jest zauważalnie mniejsze i nie zawiera `__ICC_CMYK__`, `DeviceCMYK`, `PDF/X-1a` ani kodera CMYK JPEG.

---

### Task 7: Zaktualizować dokumentację produktu i publiczny opis bez fałszywych deklaracji drukowych

**Objective:** Kod, README, listing Community i instrukcje dla agentów opisują ten sam, uczciwy produkt.

**Files:**
- Modify: `README.md`
- Modify: `AGENTS.md`
- Modify: `docs/community.md`
- Modify: `package.json:2-5`
- Modify: `NOTICE.md`

**Step 1 — zmienić opis produktu.**

W `package.json` i README opisać produkt jako multi-page **native/vector PDF exporter for Figma**, z crop marks, bleed, metadata, page ordering i optymalizacją rozmiaru. Nie używać „print-ready CMYK”, „PDF/X”, „FOGRA39”, „ink limit” ani „CMYK raster”.

**Step 2 — dodać uczciwy workflow drukowy.**

W README dodać krótką sekcję:

1. Eksportuj natywny PDF Vector z Finally.
2. Przed wysłaniem zapytaj drukarnię o wymagany standard/PDF-X/ICC.
3. Konwertuj/proofuj w narzędziu prepress lub pozostaw konwersję drukarni.
4. Jeżeli potrzebna jest edycja, użyj natywnego PDF-a w Illustratorze; zakres edycji zależy od tego, jak Figma wyeksportowała tekst/efekty/obrazy.

**Step 3 — zaktualizować `AGENTS.md`.**

Usunąć z canonical onboarding dokumentu cały opis dwóch silników, CMYK JPEG, ICC/PDF-X, ink-limit i Ghostscriptowy regression workflow. Zastąpić go:

- jedną architekturą native Figma PDF;
- opisem vector-preserving i ograniczeń editability;
- modułem preflight;
- wskazaniem, że optymalizacja `Max` może tylko recompress/downscale istniejące JPEG-i, ale nie rasteryzuje całości strony;
- testami i realnym manualnym verification w Figma/Illustratorze.

**Step 4 — zaktualizować Community listing i screenshoty.**

- Usunąć CMYK/PDF-X keywords i claims.
- Zastąpić screenshot CMYK zrzutem preflightu vector PDF albo usunąć go z checklisty, jeśli nowy screenshot nie jest jeszcze gotowy.
- Dopisać preflight, page dimensions i editable vector artwork jako funkcje.

**Step 5 — verification.**

Run:

```bash
node - <<'NODE'
const fs = require('fs');
for (const file of ['README.md', 'AGENTS.md', 'docs/community.md', 'package.json', 'NOTICE.md']) {
  const s = fs.readFileSync(file, 'utf8');
  if (/CMYK|PDF\/X|FOGRA39|DeviceCMYK/i.test(s)) throw new Error(`stale print claim in ${file}`);
}
NODE
```

Expected: brak starych claims. Historyczne wzmianki w changelogu byłyby dopuszczalne tylko, gdy wyraźnie opisują usuniętą funkcję; w tym repo lepiej ich nie utrzymywać.

---

### Task 8: Pełna walidacja techniczna i manualna w Figmie/Illustratorze

**Objective:** Udowodnić, że nic nie spłaszcza całych stron oraz że preflight pokazuje finalne wartości.

**Files:**
- No production-file changes expected.
- Optional temporary fixtures only outside repo or ignored by Git.

**Step 1 — testy automatyczne i build.**

Run:

```bash
npm test
npm run build
awk '/^<script>$/{f=1;next} /^<\/script>$/{f=0} f' src/ui.html > /tmp/finally-ui.js && node --check /tmp/finally-ui.js
git diff --check
git status -sb
```

Expected: wszystkie testy green, build bez błędów, zero nowych błędów składni i tylko planowane zmiany w Git diff.

**Step 2 — manualny dokument testowy w Figma.**

Utworzyć dwa lub trzy frame’y o różnych wymiarach z:

- edytowalnym tekstem;
- prostokątami, ścieżkami i ikonami wektorowymi;
- jednym zdjęciem JPEG/PNG;
- gradientem, maską i cienkimi liniami;
- jednym frame’em ze spadem i crop marks.

Wykonać eksport merged oraz separate ZIP, przynajmniej w optymalizacji `Off`, `Standard`, `Max`.

**Step 3 — sprawdzić raport UI.**

Porównać preflight i final report:

- liczba stron i kolejność;
- `MediaBox`, `TrimBox`, `BleedBox` w mm;
- różne wymiary per-page;
- `Document sRGB` i `Document Display P3` na odpowiednich dokumentach Figmy;
- rozmiary plików oraz zawartość ZIP-a;
- brak DPI/CMYK/PDF-X w komunikatach wektorowego eksportu.

**Step 4 — sprawdzić edytowalność.**

Otworzyć wynik w Adobe Illustratorze lub Acrobat:

- zaznaczyć pojedynczy prostokąt/ścieżkę, a nie pełnostronicowy obraz;
- potwierdzić, że źródłowe zdjęcie pozostaje obrazem, a nie cała strona;
- sprawdzić tekst na reprezentatywnych fontach (tekst lub krzywe zależnie od serializacji Figmy);
- sprawdzić crop marks i spad poza trimem.

Nie uznać tego za dowód „pełnej edytowalności każdego typu layera”; zapisać wynik jako manualny test reprezentatywnego pliku Figmy.

**Step 5 — końcowy przegląd diffu.**

Sprawdzić, że `ui.html` został wygenerowany wyłącznie przez `npm run build`, a nie edytowany ręcznie; nie commitować bez decyzji użytkownika.

---

## Ryzyka i świadome kompromisy

| Ryzyko / pytanie | Decyzja w tym planie |
| --- | --- |
| Figma może zrasteryzować blur, maskę lub obraz | Nie zmieniamy tego; nie dodajemy własnej rasteryzacji. UI komunikuje „vector-preserving”, nie „100% live editable”. |
| Dokument P3 jest nazywany sRGB | Usuwamy tę etykietę; pokazujemy source `documentColorProfile` od Figmy. |
| Użytkownik interpretuje OutputIntent jako konwersję CMYK | Całkowicie usuwamy PDF/X/FOGRA39 z produktu, zamiast tworzyć pozorną prepress funkcję. |
| Dwa miejsca liczą geometrię inaczej | `PDFCore.getPrintGeometry()` jest jedynym źródłem stałych dla realnego PDF-a i preview. Raport po eksporcie dodatkowo czyta finalne boxy z bytes. |
| Inspekcja PDF nie może absolutnie udowodnić edytowalności | Raport podaje mierzalne zasoby i znany pipeline; ręczny Illustrator smoke test pozostaje obowiązkowy. |
| ZIP ma inne statystyki niż PDF | Raport ma warstwę archiwum i osobne raporty każdego PDF-a. |
| Usunięcie CMYK redukuje funkcje dla części użytkowników | To świadoma decyzja produktu: nie utrzymujemy funkcji, która daje mylący, nieedytowalny wynik. Prawdziwy CMYK vector wymaga osobnego silnika prepress. |

## Planowane pliki końcowe

| Plik | Zmiana |
| --- | --- |
| `code.js` | Zawsze eksport PDF, przekazuje profil dokumentu Figmy. |
| `src/ui.html` | Jeden vector workflow, preflight/report, migracja settings, komplet EN/PL. |
| `src/lib/pdf-core.js` | Tylko vector print geometry + tokenizer precision reduction; bez CMYK. |
| `src/lib/pdf-inspect.js` | Nowy, czysty inspektor finalnych PDF bytes. |
| `src/lib/pdf-merge.js` | Zachowany; ewentualnie tylko komentarze odnoszące się do CMYK. |
| `build.mjs` | Bez ICC injection; wstrzykuje `pdf-inspect.js`. |
| `test/pdf-core.test.mjs` | Bez testów CMYK, z testami vector geometry. |
| `test/pdf-inspect.test.mjs` | Nowe testy finalnego preflightu. |
| `test/vector-export-contract.test.mjs` | Kontrakt braku raster export path w sandbox/UI/build. |
| `README.md`, `AGENTS.md`, `docs/community.md`, `NOTICE.md`, `package.json` | Zgodny opis vector-first produktu. |
| `assets/CoatedFOGRA39.icc` | Usunięty. |
| `publikacja/screenshots/02-cmyk-print-settings.png` | Usunięty/zastąpiony preflight screenshotem. |
| `ui.html` | Tylko wygenerowany przez build. |
