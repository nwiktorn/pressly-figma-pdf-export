# Finally — dalszy rozwój eksportu PDF: backlog i plan implementacji

> **For agents:** Każdy feature = oddzielny task z cyklem RED → GREEN → REFACTOR.
> Wszystkie zmiany zachowują **jedyny, natywny pipeline wektorowy** (patrz AGENTS.md §1, §5).
> Nie ma nowej trasy raster / canvas / JPEG-rasterize ani ICC embedding — to celowe
> ograniczenia produktu, nie do przełamywania.

- **Cel produktowy:** *Finally* dalej eksportuje **tylko natywny PDF Figmy** (wektory, tekst,
  obrazy jako obrazy). Poniższe feature'uje rozszerzają **strukturę i UX**, nie zmieniają
  filozofii "wektor-first, offline, bezpieczne strumienie geometryczne".
- **Cel techniczny:** podnieść użyteczność dla druku i prezentacji oraz **eliminować żywe
  ryzyko** (np. brak cancel / brak szacunku rozmiaru wyprzedzającego merge).

---

## 0. Status wyjściowy (potwierdzony przed planem)

`master` = `44ab2a9`. Testy: 25 zielonych. Brak CI (celowo pomijamy — GitHub Actions ma ~40 min
latency w tym środowisku, nie opłaca się). Repo prywatne.

### Co plugin już potrafi (inventory)
- Sandbox (`code.js`): skanuje `FRAME`/`COMPONENT` w `SECTION`/`GROUP`, przesyła PNG-thumby,
  zawsze `exportAsync({ format: 'PDF' })`, przekazuje `documentColorProfile`.
- UI (`src/ui.html`): liosta ram, lazy thumby; **Arrange Mode** (full-window, drag+drop+klawiatura,
  focus trap); tryb `multi` (1 PDF) / `separate` (ZIP); filename z tokenami `{name}{index}{date}{time}{w}{h}`;
  bleed + crop marks + **live schematic preview**; optymalizacja Off/Standard/Max (precision reduction)
  + dedupe + **size-budget auto-fit** (buduje off→std→max, wybiera najmniejszy/under-limit);
  metadata Title/Author/Subject; EN/PL; light/dark; persistent settings.
- Merge/native (`pdf-lib`): `buildMergedNativeBaseBytes`, `buildMergedNativePdfWithBudget`,
  `buildSingleNativePdf`, `finalizeNativeDoc` (optimizeStreams + dedupeStreams), `applyPrintMarks`.
- Preflight: `PDFInspect.inspectPdf` na finalnych bajtach → raport (strony, rozmiar, boxy w mm,
  obrazy/fonty/Form XObjects, vector/mixed/raster, profil Figmy, OutputIntent, image color spaces).

### Co ZAŁOŻENIOWO poza zakresem (NIE proponować ani wdrażać)
- CMYK / PDF-X / ICC embedding — konwersja w narzędziu prepress.
- Downscale/recompress istniejących obrazów — `Max` = *precision only*, obrazy nigdy nie są
  dekodowane. Potwierdzane asercją `doesNotMatch(ui, /getJpegTools|optimizeImages|.../)`.
- Raster całej strony / canvas rewrite / PNG całej strony.
- Eksport poza PDF.

---

## 1. Cancelable export — ANULOWANIE W TRAKCIE EKSPORTU (wysoki priorytet, niski nakład)

### Uzasadnienie
Użytkownicy CVs i długich raportów potrzebują `Stop`/Esc — konkurencja (`dorsch5000`) to ma.
Brak anulowania = zatrzaśnięcie UI na wielu sekund/minut bez reakcji.

### Kontrakt
- Nadal `exportAsync({ format: 'PDF' })` per frame. Anulowanie ma **granicę ramkowa** (NIE
  anuluje `exportAsync` w locie — Figma go nie wspiera; przerywa pętlę po zakończenia bieżącej
  ramki). To dopuszczalne i jasne.
- UI nie może "zamrozić" — overlay musi reagować na klik.

### Pliki
- `code.js`
- `src/ui.html` (+ `test/vector-export-contract.test.mjs`)

### RED
Dodaj asercję do `test/vector-export-contract.test.mjs`:
```js
await test('sandbox supports export cancellation between frames', () => {
  const sandbox = readFileSync('code.js', 'utf8');
  assert.match(sandbox, /cancelExport/i);
  const handler = sandbox.slice(sandbox.indexOf("if (msg.type === 'export')"));
  assert.match(handler, /aborted|cancelled|cancelExport/i);
});
```
Oraz UI:
```js
const ui = readFileSync('src/ui.html', 'utf8');
assert.match(ui, /id="btnCancelExport"/);
assert.match(ui, /cancelExport/i);
```

### GREEN
**`code.js`:**
```js
let cancelExport = false;                       // reset na początek
...
if (msg.type === 'cancelExport') { cancelExport = true; return; }
...
if (msg.type === 'export') {
  cancelExport = false;
  ...
  for (...) {
    const node = await figma.getNodeByIdAsync(frameIds[i]);
    if (!node || !node.exportAsync) continue;
    if (cancelExport) { figma.ui.postMessage({ type: 'exportCancelled' }); return; }
    figma.ui.postMessage({ type: 'progress', ... });
    const bytes = await node.exportAsync(exportSettings);
    if (cancelExport) { figma.ui.postMessage({ type: 'exportCancelled' }); results = []; return; }
    results.push({ name, bytes, width, height });
  }
  figma.ui.postMessage({ type: 'exportDone', data: results });
}
```

**`src/ui.html`:**
- Dodaj przycisk `btnCancelExport` w overlay (ikona ✕ + `t('cancelExport')`).
- `keydown`: jeśli `e.key === 'Escape'` i overlay visible → `postMessage({type:'cancelExport'})`.
- Handler `if (msg.type === 'exportCancelled')` → `hideProgress()`, przywróć `resultsCard` w stanie neutralnym (lub istniejące wyniki), pokaż baner `exportCancelled`.
- `updateBleedPreview`/focus: na czas exportu focus na cancel button.

### i18n klucze
`cancelExport`, `exportCancelled`, `cancelledHint`.

### REFACTOR
- Extract `isCancelledGuard()` jeśli logika rośnie. Upewnij się, że `exportErrors`/partial state
  się nie mylą z `exportCancelled`.

### Testy
- Statyczny contract w `vector-export-contract.test.mjs` (patrz RED).
- `git diff --check` + `awk '...' src/ui.html | node --check`.

---

## 2. PDF bookmarks / outlines z nazw stron (wysoki priorytet, medium nakład)

### Uzasadnienie
Część wielostronicowych CV/raportów wygasa nawigacją po dokumencie. To **czysta struktura PDF**,
idealnie pasuje do filozofii native-PDF (nic nie jest rasteryzowane — `/Outlines` → `/Dest` na
poszczególne strony).

### Kontrakt
- Outline'u tworzy `pdf-lib` niskopoziomo (`/Outlines`, `/Count`, `/First`/`/Last`,
  łańcuch `/Prev`/`, /Next`, `/Parent`, `/Title`, `/Dest [pageRef /Fit]`).
- Nazwy = `pageOrder` (kolejność ustalona przez Arrange Mode), źródło = `data[i].name`.
- W trybie `separate` każdy plik ma własne outline'y z nazwy tej ramki.
- `/PageMode /UseOutlines` (opcjonalne — można pominąć, by nie wymuszać zachowania w viewerze).
- Inspektor może (opcjonalnie) czytać liczbę outline'ów w raporcie.

### Pliki
- `src/lib/pdf-core.js` (+ `test/pdf-core.test.mjs`)
- `src/lib/pdf-inspect.js` (+ `test/pdf-inspect.test.mjs`) — *opcjonalnie*: `outlineCount`
- `src/ui.html` (+ i18n)

### RED
```js
// test/pdf-core.test.mjs
await test('addOutlines: creates a readable outline tree from page titles', async () => {
  const doc = PDFLib.PDFDocument.create();
  doc.addPage([100, 100]); doc.addPage([100, 100]);
  PDFCore.addOutlines(PDFLib, doc, ['Cover', 'Content']);
  const saved = await doc.save();
  const reloaded = await PDFLib.PDFDocument.load(saved);
  // outline count readable back
  assert.equal(PDFCore.countOutlines?.(PDFLib, reloaded), 2);
});
```

### GREEN
`src/lib/pdf-core.js` — nowy, DOM-free helper:
```js
function addOutlines(PDFLib, doc, pageTitles) {
  const { PDFName, PDFNumber, PDFString, PDFArray } = PDFLib;
  const ctx = doc.context;
  if (!pageTitles.length) return;
  const pagesRoot = doc.catalog.get(PDFName.of('Pages'));
  const items = [];
  let prevRef = null;
  for (let i = 0; i < pageTitles.length; i++) {
    const item = ctx.obj({});
    item.set(PDFName.of('Title'), PDFString.of(String(pageTitles[i] || `Page ${i + 1}`)));
    const page = doc.getPage(i);          // 0-based
    const dest = ctx.obj([page.ref, PDFName.of('Fit')]);
    item.set(PDFName.of('Dest'), dest);
    if (prevRef) { item.set(PDFName.of('Prev'), prevRef); }
    const itemRef = ctx.register(item);   // indirect ref
    items.push({ item, ref: itemRef });
    prevRef = itemRef;
  }
  // łańcuch Prev/Next + Parent
  for (let i = 0; i < items.length; i++) {
    if (i > 0) items[i].item.set(PDFName.of('Prev'), items[i - 1].ref);
    if (i < items.length - 1) items[i].item.set(PDFName.of('Next'), items[i + 1].ref);
    items[i].item.set(PDFName.of('Parent'), /* root ref */ );
  }
  const root = ctx.obj({});
  root.set(PDFName.of('Type'), PDFName.of('Outlines'));
  root.set(PDFName.of('Count'), PDFNumber.fromNumber(pageTitles.length));
  root.set(PDFName.of('First'), items[0].ref);
  root.set(PDFName.of('Last'), items[items.length - 1].ref);
  const rootRef = ctx.register(root);
  for (const it of items) it.item.set(PDFName.of('Parent'), rootRef);
  doc.catalog.set(PDFName.of('Outlines'), rootRef);
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}
```
> Uwaga implementerskie: `ctx.register()` vs `ctx.obj()` — upewnić się, że `Dest` i item-y są
> *indirect objects* (referencje), bo viewerzy wymagają `/Dest` jako array z page-ref.
> `doc.getPage(i).ref` daje ref strony. Test powinien otworzyć w Acrobat/validátorze.

**`src/ui.html`:**
- Checkbox `bookmarksCheck` w karcie metadata; `S.bookmarks = false`.
- W `buildMergedNativeBaseBytes` / `buildSingleNativePdf`: po `addPage` → jeśli `S.bookmarks`,
  `PDFCore.addOutlines(PDFLib, doc, pageOrderNames)`.
- `collectSettings`/`applySettings` przenoszą `bookmarks`.

### i18n
`bookmarks: 'Bookmarks (from page names)'`, `bookmarksBadge: 'bookmarks'`.

### REFACTOR
- Jeśli `inspectPdf` odczytuje `outlineCount`, dodać asercję w raporcie (`reportImages` → grupa resources).

### Testy
- `pdf-core.test.mjs`: addOutlines roundtrip (save→load→read).
- `pdf-inspect.test.mjs`: `outlineCount` w raporcie gdy outlines istnieją / 0 gdy nie.

---

## 3. Szacunek rozmiaru PRZED finalizacją (medium priorytet, medium nakład)

### Uzasadnienie
Budget mode buduje **trzy** pełne PDF-y i mierzy — to kosztowne. Użytkownik nie wie, co
wyjdzie, zanim kliknie Export. `dorsch5000` pokaże "predicted size" na żywo.

### Kontrakt
- Szacunek = **źródła × empiryczny współczynnik shrink** (off≈1.0, standard≈0.55, max≈0.45).
  Współczynniki pochodzą z obserwacji budget mode (realne buildy off/std/max na typowych CV).
  Są **przybliżeniem** — etykietować wyraźnie `estimated`.
- Szacunek wyliczamy **po przybyciu `exportDone`** (mamy real `bytes` ze źródła), zanim
  uruchomimy merge/optimize. Dzięki temu można pokazać "Off ≈ X KB, Standard ≈ Y KB, Max ≈ Z KB"
  i ewentualnie przyspieszyć budget (nie musi buildować wszystkich — tylko ten, który wybrał).
- Nie myślimy szacunku na bazie px area (zbyt nieszczelny: wektor ≠ zdjęcie).

### Pliki
- `src/lib/pdf-core.js` (+ test) — `estimateMergedBytes(sourceBytes, preset)`
- `src/ui.html` (+ i18n)

### RED
```js
// test/pdf-core.test.mjs
await test('estimateMergedBytes: heuristic for off/standard/max', () => {
  const est = PDFCore.estimateMergedBytes;
  assert.equal(est(100000, 'off'), 100000);            // off = źródło
  assert.ok(est(100000, 'standard') < 100000);         // std < source
  assert.ok(est(100000, 'max') <= est(100000, 'standard')); // max <= std
  assert.equal(est(100000, 'max'), Math.round(100000 * 0.45)); // deterministyczne
});
```

### GREEN
`src/lib/pdf-core.js`:
```js
const OPTIMIZE_SHRINK = Object.freeze({ off: 1.0, standard: 0.55, max: 0.45 });
function estimateMergedBytes(sourceBytes, preset) {
  const f = OPTIMIZE_SHRINK[preset] ?? 1.0;
  return Math.max(0, Math.round(sourceBytes * f));
}
```

`src/ui.html`:
- W `handleExportDone`, zaraz po otrzymaniu `data` → policz `sourceBytes = sum(d.bytes.length)`.
- Pokaż w progressie / overlay: `t('sizeEstimate')` + trzy wartości (`{preset}: {size}`).
- Opcjonalnie: w trybie budget użyj szacunku jako *pre-filter* (pomiń build, jeśli szacunek ≫
  limit, ale wciąż zweryfikuj faktyczny build dla najbliższego kandydata — bezpieczeństwo).

### i18n
`sizeEstimate: 'Estimated size'`, `sizeEstimateHint: 'estimated before final optimization'`,
`sizeEstimateOff: 'Off: {size}'`, `sizeEstimateStandard: 'Standard: {size}'`,
`sizeEstimateMax: 'Max: {size}'`.

### REFACTOR
- Wyekstrahuj `OPTIMIZE_SHRINK` jako `PDFCore.OPTIMIZE_SHRINK` (export) → test może asercjonować.
- Szacunek mieszać tylko z `formatBytes` (już istnieje).

---

## 4. Page range / wybór stron w ramce (medium priorytet, medium-niski nakład)

### Uzasadnienie
`exportAsync({format:'PDF'})` zwraca pełną ramkę (wszystkie strony). Czasem chcesz strony 1–3.

### Kontrakt
- **Nie modyfikuje** sandbox export — nadal pełny native PDF na wejściu.
- **Trim**: w merge `copyPages(src, idxArray)` zamiast `copyPages(src, allIdx)`.
- Stronicę wybiera się **per ramka** (różne ramki → różna liczba stron).
- Page count źródłowy: dostępny po `exportDone` (inspectujemy każdy `bytes`), pokazujemy w liście.

### Pliki
- `src/ui.html` (arrange modal: per-frame pole "Pages"), `src/lib/pdf-core.js` (helper parse), `test/...`

### RED → GREEN
- Helper `PDFCore.parsePageRange(spec, max)` → `[0-based indices]` albo `null` (=all).
  Obsługa: `""` → all, `"1-3"` → [0,1,2], `"2,4"` → [1,3], `"1-3,5"` → [0,1,2,4].
- W `buildMergedNativeBaseBytes`: `const pageIdx = rangeForFrame(f); const copy = src.get(PageCount)`;
  `merged.copyPages(src, range ? range : all)`.
- UI: w `arrange-grid` card — pole tekstowe `pc-pages` + badge liczby stron (gdy znany).

### i18n
`pageRange: 'Page range'`, `pageRangeHint: 'e.g. 1-3 (empty = all)'`, `pageCount: '{n} pages'`.

### Testy
- `pdf-core.test.mjs`: `parsePageRange` edge cases (oob, empty, reversed).
- Statyczny contract: `copyPages` z indeksami w `src/ui.html`.

---

## 5. Custom page size / fit-to-paper (wysoki nakład, niższy priorytet)

### Uzasadnienie
Dla druku: wymuś A4/Letter z ramką wycentrowaną i marginesem. Obecnie ramka = strona (native size).

### Kontrakt
- **Nadal native**: nie rasteryzujemy. Umieszczamy natywną stronę jako **Form XObject**
  z macierzą transformacji (`cm`) na wymaganym `MediaBox`. `applyPrintMarks` ustawia box.
- Opcje: Page size `{native | A4 | Letter | Legal | Custom}`, Scale `{fit | fill | fill-crop}`,
  Margin mm.

### Pliki
- `src/lib/pdf-core.js` — `placePageOnto(doc, page, sourcePage, targetBox, scaleMode, marginMm)`.
- `src/ui.html` + i18n.

### Trudności
- pdf-lib: tworzymy Form XObject z `src`'s page content → `new PDFFormXObject` / `ctx.obj` +
  `/Subtype /Form`, /BBox, /Matrix, /Resources, i `.drawWithContent`? Praktyczniej: użyj
  `pdf-lib`'s `StandardFonts`? Nie — potrzebny `PDFXObject` / `beginFormXObject`-equivalent.
  pdf-lib ma ograniczone wsparcie; trzeba budować /Form ręcznie (dict + stream ze `contents`
  źródła). To wymaga deepcopy `page.node`'s `/Contents` do nowego Form XObject.
- Położenie: `cm a 0 0 b tx ty` — wyliczamy z `scaleMode` + `marginMm`.

### i18n
`pageSize: 'Page size'`, `scaleMode: 'Scale'`, `margin: 'Margin'`, `pageNative: 'Native (frame size)'`,
`pageA4: 'A4'`, `pageLetter: 'Letter'`, `pageCustom: 'Custom'`.

### Testy
- `pdf-core.test.mjs`: po `placePageOnto` MediaBox = target; source zawiera się w Trim; `pdf-inspect`
  czyta właściwe `MediaBox`.

> ⚠️ Ten task ma **najwyższy nakład** i najwięcej ryzyka kompatybilności z różnymi viewerami.
> Zaproponuję wdrożyć **na końcu**, po potwierdzeniu, że features 1–4 działają.

---

## 6. Export presets (medium priorytet, niski nakład)

### Uzasadnienie
Użytkownicy CV vs prezentacji powtarzają ustawienia. Zapis nazwanych bundle'ów (`S`).

### Kontrakt
- Presets w `clientStorage` (lokalnie), JSON: `{ name, settings }`.
- UI: dropdown + "Save current as preset" + "Apply".
- Każdy preset = pełny snapshot `collectSettings()` + `optimize`/`bleed`/`mode`.

### Pliki
- `src/ui.html` (+ i18n). Nie dotyka `code.js` (wszystko w UI/clientStorage).

### i18n
`presets: 'Presets'`, `savePreset: 'Save preset'`, `applyPreset: 'Apply'`, `presetName: 'Preset name'`.

---

## Priorytetyzacja + szacunkowy nakład

| # | Feature | Priorytet | Nakład | Dlaczego teraz |
|---|---|---|---|---|
| 1 | Cancelable export | **wysoki** | **niski** | największy UX-win vs konkurencja, nie łamie filozofji |
| 2 | PDF bookmarks/outlines | **wysoki** | medium | czysta struktura PDF, idealny fit do vector-first |
| 3 | Szacunek rozmiaru przed finalizacją | średni | medium | lepsze dopasowanie budżetu, używa już istniejących `bytes` |
| 4 | Page range per-frame | średni | medium-niski | wygoda dla multi-page frames |
| 6 | Export presets | średni | niski | powtarzalność dla stałych workflow |
| 5 | Custom page size / fit-to-paper | niski | **wysoki** | wysokie ryzyko pdf-lib Form XObject; na koniec |

### Kolejność wdrażania rekomendowana
**1 → 2 → 3 → 4 → 6 → 5.** (5 = najtrudniejsze, zostawiamy na końcu po potwierdzeniu 1–4.)

### Globalne zasady akceptacji (obowiązują po każdym feature)
```bash
npm test
npm run build
awk '/^<script>$/{f=1;next} /^<\/script>$/{f=0} f' src/ui.html > /tmp/finally-ui.js && node --check /tmp/finally-ui.js
git -c core.whitespace=cr-at-eol diff --check
```
- `ui.html` generowany **wyłącznie** przez `npm run build` (nigdy ręcznie).
- Każdy nowy `<button>`: jawny `color: var(--fg)` w obu motywach.
- Każdy nowy tekst w `I18N.en` **i** `I18N.pl`.
- Brak `getJpegTools|optimizeImages|createElement('canvas')` w `src/ui.html` (asercja w `vector-export-contract`).

---

## Ryzyka i kompromisy

| Ryzyko | Decyzja |
|---|---|
| Anulowanie nie przerywa `exportAsync` w locie | Dopuszczalne (granica ramkowa); UI musi reagować od razu. |
| Szacunek shrink jest heurystyką | Etykietować `*estimated*`; nie używać jako jedynego wyznacznika budżetu bez weryfikacji buildem. |
| `addOutlines` ręcznie w pdf-lib | Wymaga testu save→load; niektóre viewery wymagają `/Count` jako liczby ujemnej dla domyślnie złożonych. |
| Custom page size = Form XObject | Wysoki nakład + ryzyko kompatybilności; opcjonalny na koniec. |
| Presets w clientStorage | Nie synchronizowane między maszynami — to OK dla ustawień UI. |

---

## Do zrobienia jako następny krok (rekomendacja)
Zacznij od **Task 1 (cancelable export)** — najniższy nakład, najwyższy UX-wins, zerowe ryzyko
filozoficzne. Po jego zielonym zamknięciu + `npm test` + `npm run build`, przejdź do **Task 2
(bookmarks)**. Tasks 3–4 są niezależne i mogą być rozdzielone. Task 5 osobnym milestone.

## Status — koniec sesji 2026-08-01

**Wdrożone i zielone (commit `14f1ace`, wypchnięte na `origin/master`):**

- **✅ Task 1 — Cancelable export**
  - `code.js`: flaga `cancelRequested`; handler `if (msg.type === 'cancelExport')`; pętla
    sprawdza flagę **przed i po** każdej ramce i na anulowanie wysyła `exportCancelled`.
    `exportAsync({ format: 'PDF' })` nie jest rasteryzowany — granica anulowania = 1 ramka.
  - `src/ui.html`: przycisk **Stop ✕** w overlayze (`btnCancelExport`), **Esc** anuluje,
    handler `exportCancelled` → neutralny stan `showCancelledNotice()`. i18n `cancelExport`,
    `exportCancelled`, `cancelledHint` (EN/PL). Nowy przycisk ma jawny `color` w obu motywach.
  - Testy: `vector-export-contract` — 2 nowe (sandbox + UI), asercja `doesNotMatch` na canvas/JPEG.

- **✅ Task 2 — PDF bookmarks / /Outlines**
  - `src/lib/pdf-core.js`: nowy DOM-free `addOutlines(PDFLib, doc, pageTitles)` → `/Outlines`
    root (`/Type`, `/Count` via `PDFNumber.of`, `/First`/`/Last`, łańcuch `/Next`/`/Prev`,
    `/Parent`, `/Title` jako `PDFString`, `/Dest [pageRef /Fit]`), `/PageMode /UseOutlines`.
    Bez dotyku strumieni contents/CharProcs/Form → kompatybilny z `optimizeStreams`+`dedupeStreams`.
  - `src/lib/pdf-inspect.js`: read-only `outlineCount` w raporcie finalnego PDF-a.
  - `src/ui.html`: checkbox `bookmarksCheck` w karcie metadata + badge; podpięty w
    `buildMergedNativeBaseBytes` (tytuły = nazwy ramek × ich strony) i `buildSingleNativePdf(bytes, name)`;
    stat `reportBookmarks` w raporcie; i18n (EN/PL).
  - Testy: `pdf-core` (roundtrip Count/titles/`/Next`/`/Dest`), `pdf-inspect` (outlineCount +
    **przetrwanie przez `dedupeStreams`**), `vector-export-contract` (checkbox + podpięcie + brak CMYK/canvas).

- **Weryfikacja (AGENTS.md §8):** `npm test` → **32/32 zielone** (pdf-core 14, pdf-inspect 6,
  native 1, vector-contract 11); `npm run build` → `ui.html` (796 KB, 3 libs + 3 modules);
  `node --check` skryptu UI — OK; `git -c core.whitespace=cr-at-eol diff --check` — czysty.

**Pozostałe (🔲) — zgodnie z tabelą powyżej:** Tasks 3–6. CI GitHub Actions nie ma (celowo
pomijany, ~40 min latency) — weryfikacja lokalna to jedyne źródło prawdy.
