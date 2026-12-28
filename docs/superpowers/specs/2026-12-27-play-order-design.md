# Ablauf je Blatt: Notenrolle mit Reihenfolge, Löchern und Blättermarken

Stand: 2026-12-27 · Status: freigegeben (Sebastian, 2026-12-27) · Ersetzt: den Teiler-Modus aus `2026-11-23-page-divider-design.md` (die
gespeicherten Teiler bleiben gültig, siehe „Standard-Ablauf“) · Ergänzt: `2026-11-22-folder-config-design.md`,
`2026-11-25-favorites-design.md` (neues Feld im Eintrag eines Blatts)

Geändert durch: `2026-12-28-play-order-marks-design.md` (Marken unter Löchern und hinter dem Ende, Anhängen) und
`2026-12-28-play-order-overview-layout-design.md` (Gesamtübersicht: eine Reihe, Rolle nebeneinander, Vorschau der Drücke).

> Der Abschnitt „Stift-Modus“ ist abgelöst durch `2026-12-28-always-on-editing-design.md` (Bearbeiten ohne Modus auf jedem Teil am Bildschirm).

## Warum

Manche Stücke springen beim Spielen zurück: vom Ende von Seite 2 oder 3 an den Anfang von Seite 1 (D.C.), an
ein Segno mitten auf einer Seite (D.S.) oder von einem „To Coda“ mitten auf der Seite zur Coda. Heute blättert
der Viewer nur Seite 1 → 2 → 3; beim Spielen muss man den Sprung von Hand suchen. Sebastian will je Stück
einen **Ablauf** speichern, dem das Pedal folgt, z. B. Seite 1, 2, 1, 2, 3, und Sprünge auch mitten auf eine
Seite. Bedient wird fast nur per Touch, ohne Tastatur.

## Das Bild, auf das wir uns geeinigt haben

- Jedes Blatt wird als **Notenrolle** angezeigt: die Seiten in einer festgelegten **Reihenfolge**
  untereinander, aus der **Löcher** herausgeschnitten sind (übersprungene Bereiche). Was nach einem Loch
  kommt, schließt direkt an.
- In der Rolle liegen **Blättermarken**: „Wenn ich hier bin, drücke ich.“ Jeder Druck ersetzt den Teil, den
  man gerade fertig gespielt hat, durch das, was als Nächstes kommt. Was man gerade liest, bewegt sich nie;
  man liest wie heute abwechselnd oben und unten.
- Ohne eigene Einstellung ist die Rolle `1, 2, 3 …` ohne Löcher, die Blättermarken liegen an den heutigen
  Seitenteilern und an jedem Seitenanfang: Das Blatt blättert genau wie heute.
- Eingestellt wird in einer **Gesamtübersicht** der Rolle, nur per Touch.

Beispiel (Sebastian, 2026-12-27, so bestätigt): Segno in der Mitte von Seite 1, D.S. am Ende von Seite 2,
danach bis zum Ende von Seite 2. Reihenfolge `1, 2, 1, 2`, Loch auf dem zweiten Mal Seite 1 vom Anfang bis
zum Segno, Blättermarken in den Seitenmitten und an den Seitenanfängen:

| | oberer Teil | unterer Teil | man liest |
|---|---|---|---|
| Start | S1 oben | S1 unten | oben |
| Druck 1 | **S2 oben** | S1 unten | unten |
| Druck 2 | S2 oben | **S2 unten** | oben |
| Druck 3 | **S1 ab Segno** | S2 unten | unten (bis D.S.) |
| Druck 4 | S1 ab Segno | **S2 oben** | oben |
| Druck 5 | **S2 unten** | S2 oben | unten |

Fett: der neue Teil; er liegt genau dort, wo der gerade fertig gespielte lag.

## Ziele

- Je Blatt lassen sich Reihenfolge der Seiten (Seiten auch mehrfach), Löcher und Blättermarken festlegen und
  speichern; sie gelten auf jedem PC mit demselben Notenordner und folgen einer verschobenen PDF wie die
  anderen Einstellungen des Blatts.
- Pedal, Pfeiltasten und Tippen links/rechts folgen der Rolle, vorwärts und rückwärts.
- Ein Sprung landet auch mitten auf einer Seite; ein D.S. am Seitenende bringt das Segno nach oben.
- Alles ist per Touch einstellbar, ohne Texteingabe.
- Blätter ohne eigenen Ablauf blättern genau wie heute, mit ihren gespeicherten Teilern.

## Nicht-Ziele

- Zusammenführen gleichzeitiger Änderungen zweier PCs (der zuletzt gespeicherte Ablauf gilt, wie bei den
  Teilern).
- Anpassung, wenn ein anderes Programm Seiten der PDF einfügt oder entfernt (siehe „Fehlerfälle“).
- Eine eigene Vorschau in der Gesamtübersicht: Ausprobiert wird in der normalen Ansicht *(Entscheidung
  Claude)*.
- Unterschiedliche Abläufe für dasselbe Blatt in verschiedenen Setlisten.
- Ältere Versionen der App folgen dem Ablauf nicht; sie blättern weiter nach ihren Teilern.
- Warteschlange und Wiederholung für einen nicht gespeicherten Ablauf (ein Fehlschlag wird gemeldet, wie bei
  den Teilern).

## Anti-Ziele (wäre ein Fehlschlag, auch wenn es „funktioniert“)

- Ein Druck verschiebt Noten, die man gerade liest, oder verdeckt sie.
- Beim Blättern wird Musik übersprungen, die nie auf dem Bildschirm zu sehen war.
- Ein Blatt ohne eigenen Ablauf sieht bei irgendeinem Druck anders aus als heute (gleich große Seiten).
- Eine Berührung beim Spielen ändert den Ablauf.
- Der Ablauf verändert die PDF (auch nur ein Byte).
- Öffnen, Blättern oder Öffnen und Schließen der Gesamtübersicht ohne Änderung schreibt `.config.json`.
- Das Speichern eines Ablaufs verändert Setlisten, `markupMigrated`, unbekannte Felder, andere Felder des
  Blatts oder andere Blätter; eine nicht lesbare `.config.json` wird überschrieben.
- Die Einstellung braucht eine Tastatur.

## Randbedingungen

- Windows-Tablets mit Touch und Pedal (das Pedal sendet Pfeil links/rechts); Notenordner in Nextcloud.
- Der Ablauf hat nichts mit der PDF zu tun: Er muss auch für PDFs gehen, in die keine Markierungen
  gespeichert werden können.
- Hauptprogramm ohne Electron-Importe, in Node unit-getestet; GUI-Tests headless.
- Laden Seite für Seite (`2026-11-26-progressive-sheet-loading-design.md`), Markierungen, Stift-Modus und
  Zoom bleiben wie beschrieben.

## Ansätze

Wie ein Sprung aussieht:

1. Landemarke auf der ganzen Seite: Nach dem Sprung ganze Seite 1, darüber grau, eine Linie am Segno
   (verworfen, Sebastian: lieber steht die Landestelle oben).
2. **Gewählt (Sebastian, 2026-12-27): Notenrolle.** Die Landestelle rückt nach oben, darunter geht es
   weiter.

Wie das Pedal auf der Rolle blättert:

1. **Gewählt (Sebastian): in Teilen wie heute, an den festgelegten Stellen** (nicht in Bildschirmhälften).
   Was man liest, bleibt stehen.
2. Die Rolle bei jedem Druck um eine halbe Bildschirmhöhe schieben (verworfen: das Gelesene springt weg).

Sprung mitten auf einer Seite (z. B. „To Coda“):

1. **Gewählt (Sebastian): direkt darunter anschließen**; man sieht die Coda schon vorher.
2. Erst beim nächsten Druck oben, bis dahin leer (verworfen).

Wie der Ablauf festgelegt wird:

1. Je Sprung zwei Stellen antippen, „Hier springen“ und „Hier weiter“ (Vorschlag Claude, ersetzt).
2. **Gewählt (Sebastian): Reihenfolge der Seiten, dann Löcher in die Gesamtrolle schneiden, dann
   Blättermarken in die Rolle setzen.** Allgemeiner: D.C., D.S., Coda, Wiederholungen und Kürzungen sind
   alle dasselbe Werkzeug.

Eingabe der Reihenfolge:

1. Textfeld `1, 2, 1, 2, 3` (verworfen, Sebastian: nur Touch).
2. **Gewählt (Sebastian): Seitenbilder antippen und ziehen** (siehe „Gesamtübersicht“).

Wie die Anzeige gebaut wird:

1. Eigene Anzeige nur für Blätter mit Ablauf, die übrigen auf dem heutigen Code (Vorschlag Claude,
   verworfen von Sebastian).
2. **Gewählt (Sebastian): die ganze Anzeige auf die Notenrolle umbauen.** Ein Weg für alle Blätter; ein Blatt
   ohne Ablauf ist die Standard-Rolle. Preis: Blättern, Teiler, Laden und ihre Tests werden angefasst; ein
   Fehler trifft jedes Blatt. Deshalb verlangt dieser Entwurf einen Vergleich mit dem heutigen Stand (siehe
   „Tests“).
3. Jeden Teil der Rolle eigens aus dem PDF zeichnen lassen (verworfen: bei vielen Wiederholungen langsam,
   ohne Gewinn).

Wo gespeichert wird *(Entscheidung Claude, kein Einwand)*: `.config.json` beim Blatt, wie Teiler und Favorit.

## Design

### Modell (rein, ohne Electron, unit-getestet; z. B. `src/playOrder.ts`)

- Ein **Ablauf** ist eine Liste von **Schritten**. Ein Schritt ist eine Seite der PDF (1 … Seitenzahl), dazu
  seine Löcher und Blättermarken. Dieselbe Seite darf in mehreren Schritten vorkommen.
- Positionen innerhalb eines Schritts sind **Anteile der angezeigten Seitenhöhe** von oben (0 = Seitenanfang,
  1 = Seitenende), drei Nachkommastellen, wie bei den Teilern. Sie gelten damit für jede Fenstergröße.
- **Loch:** ein Bereich `[von, bis]` innerhalb eines Schritts. Ein Loch, das in der Übersicht über eine
  Schrittgrenze gezogen wird, wird als je ein Loch in den betroffenen Schritten gespeichert *(Entscheidung
  Claude: dann wandern Löcher beim Umsortieren mit ihrem Schritt)*. Löcher eines Schritts überlappen sich
  nicht (überlappende werden zusammengefasst). Ein Schritt, der ganz Loch ist, trägt nichts zur Rolle bei.
- **Rolle:** die sichtbaren Bereiche aller Schritte in Reihenfolge, aneinandergehängt. Ihre Länge `L` und
  jede Position darin werden aus den Anteilen und den angezeigten Seitenhöhen berechnet (Pixel des Viewers).
- **Blättermarke:** eine Position in einem Schritt, nicht in einem Loch (eine Marke genau am Rand eines Lochs
  ist erlaubt und gilt als die sichtbare Stelle dort). Der Anfang der Rolle ist immer eine Marke und wird
  nicht gespeichert.
- **Bildschirm:** ein Ring der Höhe `H` = angezeigte Seitenhöhe (wie heute: die Seite passt in Höhe oder
  Breite ins Fenster). Die Rollenposition `y` erscheint auf dem Bildschirm bei `y mod H`.
- **Zustand** ist die Marke `a`, an der man steht. Sichtbar ist der Rollenbereich `[a, a + H)`; was über das
  Rollenende hinausgeht, bleibt leer (weiß).
- **Weiter:** `a` geht zur nächsten Marke `m`, solange `a + H < L` (danach ist der Rest schon ganz sichtbar
  und weiter tut nichts, wie heute auf der letzten Seite). Neu sichtbar wird `[a + H, m + H)`, genau an den
  Bildschirmstellen von `[a, m)`, das man fertig gespielt hat. **Zurück:** `a` geht zur vorherigen Marke; am
  Anfang tut zurück nichts.
- **Bedingung:** Zwischen zwei aufeinanderfolgenden Marken (und vom Anfang zur ersten, und von der letzten
  zum Rollenende) liegt höchstens `H`, sonst würde Musik übersprungen oder das Ende nie gezeigt. Die Gesamtübersicht lässt einen solchen Ablauf nicht
  speichern; ein gespeicherter, der sie (z. B. nach einer Größenänderung oder auf einem anderen Bildschirm)
  verletzt, wird beim Anzeigen behandelt wie in „Fehlerfälle“.
- Beim Sprung: Was nach einem Loch kommt, steht auf dem Bildschirm direkt unter dem, was davor kam (Ringregel).
  Endet das Davor an einem Seitenende, das am unteren Bildschirmrand liegt, steht die Landestelle oben.

Bei gleich großen Seiten, Reihenfolge `1 … n`, ohne Löcher und mit den Standard-Marken ergibt das exakt die
heutigen Zustände: ganze Seite n (`a` = Anfang von n) und den halben Schritt n → n+1 (`a` = Teiler).

Seiten unterschiedlicher Größe: dem Builder überlassen, mit diesen Bedingungen: Gleich große Seiten verhalten
sich exakt wie oben, nichts Gelesenes bewegt sich, nichts wird ungesehen übersprungen.

### Standard-Ablauf

- Ein Blatt ohne gespeicherten Ablauf hat die Reihenfolge `1 … n` ohne Löcher. Marken: der Anfang jeder Seite
  ab Seite 2 und auf jeder Seite n < Seitenzahl eine Marke beim Anteil des gespeicherten Teilers des Wechsels
  n → n+1 (`pageDividers`, Standard 0,5).
- Dabei werden die Teiler genau so gelesen wie heute (Begrenzung auf 0,05–0,95, fremde Schlüssel ignoriert).
- Die Gesamtübersicht startet bei einem Blatt ohne Ablauf mit diesem Standard.

### Speichern in `.config.json`

```json
"sheets": {
  "Ordner/Stück.pdf": {
    "pageDividers": { "2": 0.62 },
    "playOrder": {
      "version": 1,
      "steps": [
        { "page": 1, "marks": [0.5] },
        { "page": 2, "marks": [0, 0.5] },
        { "page": 1, "holes": [[0, 0.5]], "marks": [0.5] },
        { "page": 2, "marks": [0, 0.5] }
      ]
    },
    "fingerprint": { "sha256": "…", "length": 12345 }
  }
}
```

- Das Beispiel ist der Ablauf aus der Tabelle oben (Segno bei 0,5). Mehrere Marken an derselben
  Rollenposition (etwa das Ende eines Schritts und der Anfang des nächsten) zählen als eine.
- Neues Feld `playOrder` im Eintrag des Blatts. `holes` und `marks` sind optional (leer = weglassen); `marks`
  sortiert, ohne Doppelte.
- **Ein Ablauf, der dem Standard gleich ist** (Reihenfolge `1 … n`, keine Löcher, Marken wie der Standard),
  wird nicht gespeichert: Speichern entfernt dann `playOrder` *(Entscheidung Claude: so bleibt ein Blatt
  ohne Änderung ohne Eintrag, und „Zurücksetzen“ führt sauber zu den Teilern zurück)*.
- `pageDividers` bleibt unangetastet. Für ein Blatt mit `playOrder` liest die neue App die Teiler nicht mehr
  (die Marken stehen im Ablauf); ältere Versionen der App lesen weiter nur die Teiler und erhalten
  `playOrder` beim Schreiben als unbekanntes Feld *(Entscheidung Claude)*.
- **Schreiben** nur mit „Fertig“ und nur, wenn sich der Ablauf geändert hat: Das Hauptprogramm liest den Stand
  frisch und ersetzt nur `playOrder` dieses Blatts (wie jeder Schreibvorgang eines Eintrags mit Umzug und
  Fingerabdruck, `saveSheetSetting` in `src/sheetSettings.ts`), atomar mit Zurücklesen. Unbekannte Felder im
  Eintrag bleiben. Eine nicht lesbare Datei wird nie geschrieben.
- Das Schema prüft `playOrder` **nicht** streng für die ganze Datei: Ein kaputtes `playOrder` macht nicht
  `.config.json` unlesbar (Setlisten und Schranke laufen weiter), es gilt als „Ablauf beschädigt“ (siehe
  „Fehlerfälle“) *(Entscheidung Claude, wie bei vertippten Teilern)*.
- `playOrder.version` größer als 1: wie „neuere Version“, siehe „Fehlerfälle“.

### Blättern (normale Ansicht)

- Beim Öffnen werden Ablauf und Teiler mit `loadSheetSettings` geladen (wie heute die Teiler, parallel zu PDF
  und Markierungen). Bis sie da sind, gilt der Standard-Ablauf mit Teilern in der Mitte; kommen sie später,
  wird neu aufgebaut, wie heute bei spät geladenen Teilern. Der Zustand springt dabei an den Anfang, falls
  man noch nicht geblättert hat; sonst an die nächstgelegene Marke davor *(Entscheidung Claude)*.
- Pedal und Pfeil rechts, Tippen in die rechte Hälfte: weiter. Pfeil links, Tippen links: zurück.
- Zwischen altem und neuem Teil liegt wie heute der schwarze Streifen von 5 px unter dem neuen Teil; die roten
  Marken am Seitenrand zeigen die Bildschirmhöhe der **nächsten** Blättermarke.
- An jeder Stelle, an der in der Rolle ein Loch ausgeschnitten ist, zeigt eine feine Linie die Nahtstelle
  *(Entscheidung Claude: man sieht, dass hier ein Sprung liegt)*.
- Die Markierungen einer Seite erscheinen auf jedem Teil dieser Seite, auch mehrfach, wenn die Seite mehrfach
  in der Rolle steht.
- Laden Seite für Seite wie heute: Teile von Seiten, die noch nicht gezeichnet sind, bleiben weiß; Fortschritt,
  Stift-Sperre, Marker für Tests bleiben (siehe „Tests“).
- Nach einer Größenänderung bleibt man an derselben Marke.
- Wie die Teile auf den Bildschirm kommen (z. B. Ausschnitte der einmal gezeichneten Seitenbilder samt
  Markierungs-Overlays per `drawImage` zusammensetzen), entscheidet der Builder. Bedingung: Jede Seite wird
  von pdf.js nur einmal je Durchgang gezeichnet, egal wie oft sie in der Rolle steht.

### Stift-Modus

- Der Stift zeigt wie heute eine **ganze Seite**: die des Schritts, der am oberen Bildschirmrand beginnt
  (die erste Rollenposition `y ≥ a` mit `y mod H = 0`). Das ist genau das Verhalten von heute: auf einer
  ganzen Seite diese Seite, im halben Schritt n → n+1 die Seite n+1 *(Entscheidung Claude, damit sich der
  Stift für kein Blatt ändert)*. Zeichnen, Zoom und Speichern bleiben unverändert.
- Beim Verlassen des Stift-Modus steht man an der letzten Marke `≤ y` (heute: die ganze Seite n+1).
- Wie sich der Stift-Modus auf Blättern mit eigenem Ablauf verhalten soll, klärt Sebastian nach dem Bau
  (2026-12-27: „was das Thema mit dem Editiermodus angeht, gehen wir danach noch mal ran“). Bis dahin gilt
  die Regel oben.

### Gesamtübersicht (ersetzt den Teiler-Modus)

```
┌ Ablauf bearbeiten ─────────── [Loch schneiden] [Blättermarke] [Abbrechen] [Fertig] ┐
│ Seiten im PDF (antippen = hinten anhängen):   [1] [2] [3]                             │
│ Reihenfolge (ziehen = verschieben, × = entfernen):  [1×][2×][1×][2×][3×] [Zurücksetzen]│
├───────────────────────────────────────────────────────────────────────────────────────┤
│  Seite 1  ┌──────────────┐                                                            │
│           │ ═══════════  │ ── grüne Linie = Blättermarke                              │
│           └──────────────┘                                                            │
│  Seite 2  ┌──────────────┐                                                            │
│  Seite 1  │▒▒▒ Loch ▒▒▒▒▒│ ── grau = übersprungen                                     │
│           │ ═══════════  │                                                            │
│  …        (die Rolle scrollt nach unten)                                              │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

- **Knopf** in der App-Leiste des Viewers an der Stelle des heutigen Teiler-Knopfs; die Leiste wird teal wie
  heute im Teiler-Modus. Stift und Gesamtübersicht schließen sich aus. Gesperrt, solange das Blatt lädt; ein
  Blatt außerhalb des Notenordners hat keinen. Konnte `.config.json` nicht gelesen werden (auch neuere
  Version), bleibt der Knopf bedienbar, ein Druck zeigt den Grund und öffnet nichts (wie heute beim
  Teiler-Modus). Unabhängig davon, ob Markierungen in die PDF gespeichert werden können.
- **Seiten im PDF:** kleine Vorschaubilder aller Seiten; Antippen hängt die Seite als neuen Schritt hinten an.
  Ein neuer Schritt bekommt Marken am Anfang und in der Mitte *(Entscheidung Claude)*.
- **Reihenfolge:** die Schritte als Reihe kleiner Seitenbilder; mit dem Finger an eine andere Stelle ziehen,
  × entfernt den Schritt samt seinen Löchern und Marken. „Zurücksetzen“ stellt den Standard-Ablauf her.
  Mindestens ein Schritt bleibt.
- **Rolle:** alle Schritte untereinander, groß genug, um ein Segno oder „To Coda“ sicher zu treffen (Breite
  und ob man darin zoomen kann: Builder), senkrecht scrollbar; Löcher grau, Marken als grüne Linien,
  Markierungen sichtbar.
- **Loch schneiden:** Werkzeug antippen, dann mit dem Finger über den Bereich ziehen (auch über
  Seitengrenzen). Marken im neuen Loch fallen weg.
- **Blättermarke:** Werkzeug antippen, dann auf die Stelle tippen.
- Vorhandene Löcher (ihre Ränder) und Marken lassen sich ziehen; Antippen zeigt einen „Löschen“-Knopf daneben.
  Ohne gewähltes Werkzeug scrollt Ziehen die Rolle.
- **Lücke zu groß:** Liegt zwischen zwei Marken mehr als ein Bildschirm (`H`), wird der Bereich rot markiert;
  „Fertig“ speichert dann nicht und sagt, dass dort eine Blättermarke fehlt *(Entscheidung Claude: nichts
  ungefragt einfügen)*.
- **Fertig** speichert (nur bei Änderung) und führt zur normalen Ansicht an den Anfang der Rolle. Scheitert
  das Speichern, meldet die App den Grund; der Ablauf gilt bis zum Schließen des Blatts (wie bei den Teilern).
  **Abbrechen** und der Zurück-Pfeil verwerfen die Änderungen ohne Rückfrage *(Entscheidung Claude)*; der
  Zurück-Pfeil verlässt wie heute zugleich das Blatt.
- Pfeiltasten und Pedal tun in der Übersicht nichts.
- Texte auf Deutsch.

### Fehlerfälle

- `playOrder` beschädigt (falscher Aufbau, eine Seite, die es in der PDF nicht gibt, kein sichtbarer Bereich)
  oder verletzt beim Anzeigen die Bedingung „höchstens `H` zwischen zwei Marken“: Das Blatt blättert mit dem
  Standard-Ablauf, beim Öffnen erscheint einmal ein Hinweis („Der gespeicherte Ablauf passt nicht zu diesem
  Blatt …“). Die Gesamtübersicht startet dann mit dem Standard und sagt, dass Speichern den gespeicherten
  Ablauf ersetzt; „Fertig“ gilt hier auch ohne Änderung als Änderung (der Standard entfernt `playOrder`)
  *(Entscheidung Claude)*.
- `playOrder.version` > 1: Standard-Ablauf und Hinweis, die App zu aktualisieren; die Gesamtübersicht öffnet
  nicht (nichts überschreiben, was eine neuere Version geschrieben hat).
- `.config.json` nicht lesbar: Standard-Ablauf mit Teilern in der Mitte, kein eigener Hinweis beim Öffnen
  (wie heute bei den Teilern); die Gesamtübersicht öffnet nicht und nennt den Grund.

### Tests

- **Unit:** Modell (Rolle, Ring, Weiter/Zurück, Ende, Standard-Marken aus Teilern, Lücken-Bedingung, Löcher
  über Schrittgrenzen, Zusammenfassen), Lesen/Schreiben von `playOrder` (Standard entfernt das Feld, andere
  Felder und Blätter unverändert, kaputtes `playOrder` macht die Datei nicht unlesbar, neuere Version).
- **Gleich wie heute:** Für synthetische Blätter ohne Ablauf (mit und ohne gespeicherte Teiler, mehrere Seiten,
  eine Seite) zeigt jeder Druck vorwärts und rückwärts dasselbe Bild wie die App vor dieser Änderung (Commit
  `02db1ee`), mit der Toleranz der bestehenden Bildvergleiche *(Entscheidung Claude: der Preis von Weg 2 muss
  geprüft werden)*.
- **Visuell, neu (`tests/visual/playOrder.visual.ts`, synthetische Ordner):** das Beispiel oben Druck für
  Druck (das Gelesene bleibt pixelgleich, das Segno steht nach dem Sprung oben); „To Coda“ mitten auf der
  Seite (Coda direkt darunter); dieselbe Seite mehrfach mit ihren Markierungen; Bedienung der Übersicht nur
  mit Touch (antippen, ziehen, ×, Loch über eine Seitengrenze, Marke setzen, ziehen, löschen); „Fertig“
  schreibt nur `playOrder`, „Abbrechen“ und Öffnen/Schließen ohne Änderung schreiben nichts; Lücke zu groß;
  kaputtes `playOrder`, neuere Version, unlesbare `.config.json`; jede PDF bleibt byte-gleich.
- **Bestehende Tests:** `pageDivider.visual.ts` (Teiler-Modus fällt weg; die Teiler wirken als Standard-Marken),
  `sheetLoading.visual.ts`, `favorites.visual.ts` und `electronDriver.ts` werden an die neue Anzeige
  angepasst und behalten ihre Absicht. Die Marker `canvas[data-page="<n>"][data-rendered]` (Seite n fertig)
  und `#sheetViewerWrapper[data-sheet-loaded="true"]` bleiben oder werden gleichwertig ersetzt und in
  `AGENTS.md` beschrieben.
- `AGENTS.md`: neuer Abschnitt zum Ablauf; „Page divider“ anpassen.

## Dem Builder überlassen

- Ob die roten Marken erscheinen, wenn die nächste Marke am oberen oder unteren Bildschirmrand liegt (heute:
  nur auf ganzen Seiten), solange Blätter ohne Ablauf aussehen wie heute.
- Wie die Teile gezeichnet werden (Zusammensetzen aus Seitenbildern, DOM oder Canvas), solange jede Seite nur
  einmal von pdf.js gezeichnet wird.
- Seiten unterschiedlicher Größe (Bedingungen oben).
- Aufteilung, Größe, Zoom und Icons der Gesamtübersicht; ob sie eine eigene Route oder ein Modus im Viewer ist.
- Namen von Dateien, Funktionen, tRPC-Aufrufen.
