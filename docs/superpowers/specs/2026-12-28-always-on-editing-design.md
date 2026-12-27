# Bearbeiten ohne Modus: Markierungen immer greifbar, Stift in der Titelleiste, Zoom immer

Stand: 2026-12-28 · Status: freigegeben (Sebastian, 2026-12-28) · Ersetzt: den Stift-Modus (ganze Seite, Knöpfe unten rechts) aus
`2026-11-15-markup-in-pdf-design.md` und den Abschnitt „Stift-Modus“ aus `2026-12-27-play-order-design.md` ·
Ändert: `2026-11-23-edit-zoom-design.md` (Zoom jetzt immer, nicht nur im Stift-Modus)

## Warum

Heute ist Bearbeiten ein eigener Modus: Stift in der Titelleiste drücken, die App zeigt eine ganze Seite mit
Knöpfen unten rechts, nach dem Bearbeiten wieder schließen. Das ist umständlich, gerade mitten in der Probe,
wenn nur schnell ein *f* verschoben oder ein Atemzeichen gelöscht werden soll. Seit dem Ablauf je Blatt
(Notenrolle) zeigt der Bildschirm außerdem oft Teile verschiedener Seiten, und der Stift-Modus kann nur eine
ganze Seite.

Sebastian will (2026-12-28):

- Bearbeiten ist **immer** möglich, ohne Modus: Markierungen lassen sich ohne Werkzeug auswählen, verschieben,
  klonen und löschen.
- In der Titelleiste gibt es einen **Stift** zum Zeichnen; ist er aktiv, zeigt die Titelleiste die
  Stift-Einstellungen. Knöpfe für **Symbole und Text** stehen **immer** in der Titelleiste, unabhängig vom
  Stift.
- **Zoomen** geht immer.
- Bei geändertem Ablauf kann man **auf allen Seiten und Teilseiten** am Bildschirm arbeiten; eine Änderung ist
  auf **allen Kopien** derselben Seite zu sehen.

Geblättert wird in Proben meistens mit dem Finger (Tippen links/rechts), bei Auftritten meistens mit dem
Pedal (Sebastian). Daraus folgt die wichtigste Regel: **Kurzes Tippen blättert immer**, auch auf einer
Markierung.

## Das vereinbarte Bild

```
Titelleiste, Stift aus:   ←  Titel            [Ablauf] [✏] [♪] [T] [♥] [+]
Titelleiste, Stift an:    ←  [Stift|Marker] [Farbe] [Dicke]  [♪] [T]  [✕]     (rot wie heute)
```

| Geste                                    | Stift aus                                         | Stift an                         |
|------------------------------------------|---------------------------------------------------|----------------------------------|
| kurz tippen (links/rechts)               | blättert (auch auf einer Markierung)               | zeichnet einen Punkt, blättert nicht |
| kurz tippen, während etwas ausgewählt ist | hebt nur die Auswahl auf                           | –                                |
| lang drücken auf Markierung (~0,5 s)     | wählt sie aus: Rahmen, Klonen, Löschen (Text: Bearbeiten) | zeichnet                  |
| ziehen an ausgewählter Markierung        | verschiebt sie, auch über die Teilgrenze auf eine andere Seite | –                     |
| ziehen an nicht ausgewählter Markierung  | nichts (nichts verrutscht beim Spielen)            | zeichnet                         |
| zwei Finger                              | zoomen / verschieben                               | zoomen / verschieben             |
| Pedal, Pfeiltasten                       | blättern, heben eine Auswahl auf                   | blättern                         |
| Symbol/Text gewählt, dann tippen         | setzt es an diese Stelle, blättert nicht           | ebenso                           |

## Ziele

- Markierungen ohne Moduswechsel auswählen (langes Drücken), verschieben, klonen, löschen, Text bearbeiten.
- Stift als Werkzeug in der Titelleiste mit seinen Einstellungen dort; Symbole und Text immer erreichbar.
- Neue Symbole und Texte werden per Tippen an die gewünschte Stelle gesetzt.
- Eine Markierung lässt sich auf eine andere Seite (einen anderen Teil am Bildschirm) ziehen.
- Zoom immer, mit scharfer Seite wie heute im Stift-Modus.
- Bearbeiten auf jedem Teil am Bildschirm, auch angeschnittenen Teilen und Kopien; jede fertige Änderung
  erscheint sofort auf allen Teilen derselben Seite.
- Automatisches Speichern ohne „Modus schließen“.

## Nicht-Ziele

- Rückgängig/Wiederholen.
- Neue Werkzeuge, Farben, Symbole oder Stiftgrößen (es bleiben die heutigen).
- Änderungen am Speicherformat im PDF, am Schreibweg, an der Prüfung beim Öffnen oder an der Migration.
- Bearbeiten in der Gesamtübersicht des Ablaufs.

## Anti-Ziele (wäre ein Fehlschlag, auch wenn es technisch geht)

- Ein Tippen zum Blättern wählt etwas aus, verschiebt etwas oder zeichnet etwas (Stift aus).
- Beim Spielen verrutscht eine Markierung, weil ein Finger sie streift.
- Blättern und Anzeige eines Blatts, an dem man nichts tut, sehen anders aus als heute (Ausnahme: kein
  Stift-Modus mehr, der eine ganze Seite zeigt).
- Eine Markierung geht verloren (beim Verschieben auf eine andere Seite, beim Blättern während einer Geste,
  beim Schließen der App).

## Randbedingungen

- Electron, Vue 3, Vuetify, fabric; Markierungen je Seite in PDF-Punkten (`payloadFromCanvas`,
  `fabricJsonForDisplay`), gespeichert über `markupSaves` (Warteschlange, Wiederholung alle 30 s,
  Schließen-Schutz) als inkrementelles Update ins PDF.
- Sperren bleiben: Bearbeiten erst, wenn alle Seiten gezeichnet sind, die Prüfung beim Öffnen ohne Sperre
  zurückkam und die Blatt-Einstellungen geladen sind; bei einem nicht beschreibbaren PDF bleiben die
  Markierungen nur sichtbar (`markupEditDisabled`, Hinweis mit Grund).
- Bestehende Regeln für Symbol-Rahmen (`tightenIconBounds`), weißen Stift (`whiteout`), Gesten mit Stift und
  Fingern (`editGestures`, `editTouchInput`), Zoom-Mathematik (`editZoom`), scharfe Seite (`zoomPageRenderer`).
- Notenrolle: der Bildschirm zeigt Teile (Pieces) von Seiten, mehrfach möglich (`screenLayout`).
- Bedienung vor allem per Touch; Text eingeben darf die Bildschirmtastatur nutzen (wie heute).

## Ansätze

Wie man auf jedem Teil am Bildschirm bearbeiten kann:

1. **Jeder sichtbare Teil ist eine eigene bearbeitbare Seite** — je Teil eine fabric-Fläche der Seite, auf den
   Teil zugeschnitten, in Seitenkoordinaten wie heute die Stift-Fläche; nach jeder fertigen Änderung
   übernehmen die anderen Teile derselben Seite sie. Speichern, Symbol-Rahmen und weißer Stift bleiben fast
   unverändert. Kopien zeigen einen Strich erst beim Loslassen.
2. **Eine bearbeitbare Fläche je Seite, Kopien als Spiegelbild** — Berührungen auf Kopien werden auf das
   Original umgerechnet. Live-Kopien, aber anfälliges Umleiten von Eingaben; Auswahl auf einer Kopie nur als
   Bild.
3. **Eine Fläche über den ganzen Bildschirm** — alle Markierungen in Bildschirmkoordinaten, Kopien als doppelte
   Objekte. Ein Zoom, aber bei jedem Blättern alles neu umrechnen und beim Speichern zurückrechnen.

**Gewählt: 1** (Sebastian, 2026-12-28).

Wie Markierungen ausgewählt werden: **langes Drücken** (A) statt kurzem Tippen (B), weil in Proben mit dem
Finger geblättert wird (Sebastian, 2026-12-28).

Wie neue Symbole und Texte auf die richtige Seite kommen: **per Tippen setzen**, und Markierungen lassen sich
**über die Teilgrenze auf eine andere Seite ziehen** (Sebastian, 2026-12-28).

## Design

### Grundzustand (Stift aus)

- Jeder gezeichnete Teil am Bildschirm trägt eine bearbeitbare Fläche seiner Seite statt des heutigen
  Anzeige-Overlays. Sie zeigt die Markierungen genau wie heute (gleiche Pixel wie das Anzeige-Overlay, siehe
  „Tests“).
- **Kurzes Tippen** (Finger, Maus, Stift-Eingabegerät) blättert wie heute nach der Bildschirmhälfte. Es wählt
  nichts aus und bewegt nichts.
- **Langes Drücken** auf eine Markierung: etwa 500 ms, der Finger bewegt sich dabei höchstens etwa 10 px
  *(Werte: Entscheidung Claude)*. Danach ist sie ausgewählt: Rahmen und die heutigen Knöpfe (Löschen, Klonen,
  bei Texten Bearbeiten, Verschieben-Griff) wie heute im Bearbeiten-Modus. Ein kurzes Feedback (Rahmen sofort
  sichtbar) zeigt, dass das lange Drücken gegriffen hat.
- Langes Drücken und Ziehen sind **eine** Geste: bleibt der Finger nach dem Auswählen liegen und bewegt sich,
  verschiebt er die Markierung sofort. Hebt man ihn ab, bleibt sie ausgewählt und kann mit einer neuen
  Berührung gezogen werden. Das Abheben nach einem langen Drücken blättert nie *(Entscheidung Claude: wie
  langes Drücken zum Verschieben auf dem Handy; ein Blätter-Tippen liegt nie eine halbe Sekunde)*.
- **Langes Drücken auf leeres Papier, dann ziehen:** zieht einen Auswahlrahmen auf und wählt alle Markierungen
  darin, innerhalb dieses Teils *(Entscheidung Claude: ersetzt das heutige Aufziehen im Hand-Modus)*. Langes
  Drücken auf leeres Papier **ohne** Ziehen gilt beim Abheben als Tippen und blättert *(Entscheidung Claude:
  auch ein langsames Tippen blättert)*.
- Ist etwas ausgewählt: **Ziehen** an der Auswahl verschiebt sie; die Knöpfe am Rahmen wirken wie heute;
  **kurzes Tippen** daneben hebt nur die Auswahl auf (blättert nicht); **Pedal/Pfeiltaste** blättert und hebt
  die Auswahl auf.
- Ziehen an einer **nicht** ausgewählten Markierung und ziehen auf leerem Papier tut nichts (außer gezoomt:
  dann verschiebt ein Finger nichts, zwei Finger verschieben, siehe „Zoom“).
- Der heutige Umschalter Hand/Stift im Bearbeiten-Modus entfällt: ohne Stift ist man immer im „Hand“-Zustand.

### Stift

- Der Knopf ✏ in der Titelleiste schaltet den Stift ein. Die Titelleiste wird rot (wie heute im
  Stift-Modus) und zeigt links Stift/Marker, Farbe (bei Marker ohne Weiß, wie heute), Dicke (nur Stift, wie
  heute), dazu Symbole ♪ und Text T, rechts ✕ zum Ausschalten. Die übrigen Knöpfe (Ablauf, Favorit, Setliste)
  sind ausgeblendet, solange der Stift an ist *(Entscheidung Claude, Platz in der Leiste)*; der Zurück-Pfeil
  bleibt und schaltet den Stift beim Verlassen aus.
- Stift an: ein Finger (oder Stift-Eingabegerät) zeichnet auf dem Teil, auf dem der Strich beginnt, und der
  Strich gehört zu dessen Seite. Geht der Strich über die Grenze des Teils hinaus, wird nur das **Bild** dort
  abgeschnitten; die Daten bleiben ganz und liegen auf der Seite dort, wo der Finger war (unmittelbar
  anschließend auf derselben Seite, sichtbar sobald dieser Teil der Seite gezeigt wird) *(Entscheidung Claude:
  wie auf Papier, und keine zerschnittenen Striche)*. Dasselbe gilt für Symbole, Texte und verschobene
  Markierungen, die über den Rand ihres Teils ragen. Kurzes Tippen blättert **nicht**.
  Pedal und Pfeiltasten blättern weiter. Zwei Finger zoomen und verschieben (heutige Gestenregeln: der Stift
  startet nie eine Geste, ein junger erster Finger wird verworfen usw.).
- Die Stift-Einstellungen gelten wie heute für die laufende Sitzung.

### Symbole und Text

- ♪ und T stehen immer in der Titelleiste (Stift an oder aus), solange Bearbeiten erlaubt ist (sonst
  deaktiviert, Antippen zeigt den Grund wie heute der Stift).
- Symbol: der heutige Symbol-Dialog; Text: der heutige Text-Dialog (Bildschirmtastatur). Nach der Wahl zeigt die
  Titelleiste „Tippe auf die Stelle“ und ✕ zum Abbrechen; das **nächste kurze Tippen** auf einen gezeichneten
  Teil setzt das Symbol bzw. den Text genau dort (Mitte des Symbols unter dem Finger) auf die Seite dieses
  Teils. Dieses Tippen blättert nicht. Pedal und Pfeiltasten blättern weiter, das Setzen bleibt bereit
  *(Entscheidung Claude)*. Tippen auf den schwarzen Streifen, eine weiße Fläche hinter dem Rollenende oder einen
  noch nicht gezeichneten Teil setzt nichts.
- Text bearbeiten: ausgewählten Text über den Bearbeiten-Knopf am Rahmen (wie heute) → Text-Dialog.

### Über die Teilgrenze ziehen

- Während eine Auswahl gezogen wird, schwebt sie über allen Teilen (sie wird nicht an der Grenze des
  Ausgangsteils abgeschnitten).
- Loslassen über einem anderen gezeichneten Teil: die Auswahl gehört danach zur Seite dieses Teils, an genau
  der Stelle unter dem Finger (umgerechnet in dessen Seitenkoordinaten); sie verschwindet von der alten Seite.
  Beide Seiten werden gespeichert. Ist der Zielteil eine andere Stelle derselben Seite (z. B. eine Kopie), ist
  es ein normales Verschieben innerhalb der Seite.
- Loslassen auf dem schwarzen Streifen, einer Naht, hinter dem Rollenende oder außerhalb der Noten: die Auswahl
  springt an ihren alten Platz zurück.
- Eine Auswahl aus mehreren Markierungen zieht als Ganzes mit; Bezugspunkt ist der Finger.

### Teile und Kopien

- Jeder Teil hat seine Fläche, zugeschnitten auf `srcTop…srcBottom` der Seite. Eine Seite, die mehrfach am
  Bildschirm steht, hat mehrere Flächen.
- Nach jeder **fertigen** Änderung (Strich losgelassen, Verschieben beendet, Löschen, Klonen, Setzen, Text
  geändert) übernehmen alle anderen Flächen derselben Seite den neuen Stand sofort. Während eines Strichs oder
  Ziehens sieht man die Änderung nur auf dem Teil, auf dem man arbeitet.
- Eine Auswahl gibt es immer nur auf einem Teil. Blättern hebt sie auf.
- Markierungsdaten einer Seite liegen einmal je Seite vor (`markupPages`); Flächen sind Ansichten darauf.
- Beim Blättern entstehen und verschwinden Flächen mit den Teilen; der Stand kommt aus `markupPages`.

### Zoom

- Immer: zwei Finger (Pinch und Verschieben), Strg+Mausrad, Trackpad-Pinch; das einfache Mausrad und
  Umschalt+Mausrad verschieben, **nur wenn gezoomt** (sonst nichts). 1–20× wie heute (`MIN_ZOOM`, `MAX_ZOOM`).
- Gezoomt wird der ganze Bildschirm (alle Teile gemeinsam, ein Ausschnitt); jede Fläche bekommt denselben
  Ausschnitt, und die scharfe Seite (`zoomPageRenderer`) wird je sichtbarem Teil gezeichnet.
- Blättern behält den Zoom (der Bildschirm verschiebt sich nicht, nur der fertig gelesene Bereich wird
  getauscht). Kurzes Tippen blättert auch gezoomt nach der Hälfte des **Fensters**.
- Solange gezoomt ist, zeigt die Titelleiste „ganze Seite“ (`mdi-fit-to-page-outline`), das setzt zurück.
  Zurückgesetzt wird auch bei einer Größenänderung des Fensters (wie heute).
- Neue Symbole/Texte landen gezoomt dort, wo getippt wird (kein `viewCenter` mehr nötig).

### Speichern

- Automatisch: etwa 2 s nach der letzten fertigen Änderung einer Seite *(Entscheidung Claude)*, beim Verlassen
  des Blatts und beim Schließen des Fensters (Schließen-Schutz wie heute). Gespeichert wird je Seite über
  `markupSaves` wie heute, nur ausgelöst ohne Modusende.
- Ein Verschieben auf eine andere Seite speichert beide Seiten.
- Fehler: wie heute (Hinweis, Wiederholung alle 30 s, Nachfrage beim Schließen).
- Eine gerade laufende Geste beim Verlassen des Blatts oder Schließen: ein Strich wird beendet und behalten, ein
  Ziehen springt zurück *(Entscheidung Claude)*; dann wird gespeichert.

### Blättern während einer Geste

- Pedal oder Pfeiltaste während eines Strichs: der Strich wird beendet und behalten, dann wird geblättert.
- Während eines Ziehens: die Auswahl springt an ihren alten Platz zurück, dann wird geblättert *(Entscheidung
  Claude: nichts geht verloren, nichts landet ungewollt woanders)*.

### Wann Bearbeiten gesperrt ist

- Bis alle Seiten gezeichnet sind, die Prüfung beim Öffnen ohne Sperre zurückkam und die Blatt-Einstellungen
  geladen sind: langes Drücken tut nichts, ✏ ♪ T sind deaktiviert. Blättern und Zoomen gehen.
- Nicht beschreibbares PDF (Sperre beim Öffnen) oder nicht lesbare Markierungen: Markierungen nur sichtbar; ✏ ♪
  T deaktiviert, ihr Antippen zeigt den Grund (heutiger Hinweis); langes Drücken auf eine Markierung tut nichts.
- In der Gesamtübersicht des Ablaufs: kein Bearbeiten (die Übersicht liegt darüber); ✏ ♪ T ausgeblendet oder
  deaktiviert. Der Stift und die Übersicht schließen sich wie heute aus.

### Was wegfällt

- Der Stift-Modus mit ganzer Seite, der Knopfgruppe unten rechts (`fabContainer`), dem Umschalter Hand/Stift
  und `editTarget`/`editing`/Rückkehr an eine Marke beim Verlassen.
- Die roten Marken im Stift-Modus (es gibt keinen solchen Modus mehr; im normalen Blättern bleiben sie).

## Fehlerfälle

- Speichern schlägt fehl: Hinweis wie heute, Änderung bleibt sichtbar und in der Warteschlange.
- Verschieben auf eine andere Seite, und eine der beiden Seiten lässt sich nicht speichern: beide Seiten bleiben
  in der Warteschlange; die Markierung ist nie auf keiner der beiden Seiten.
- Größenänderung des Fensters während einer Auswahl: Auswahl aufheben, Zoom zurück, neu zeichnen (wie heute ein
  neuer Durchgang); laufende Gesten wie „Blättern während einer Geste“.

## Tests

- Ein Blatt ohne Berührung blättert und sieht aus wie heute: `sameAsBefore.visual.ts` bleibt grün (ohne den
  Fall `penMode`, der entfällt). Markierungen auf den Flächen ergeben dieselben Pixel wie das heutige
  Anzeige-Overlay.
- Kurzes Tippen auf eine Markierung blättert und verändert nichts (Markierungsdaten und PDF unverändert).
- Langes Drücken wählt aus; Ziehen verschiebt; Löschen, Klonen; Tippen daneben hebt nur auf; Pedal blättert und
  hebt auf. Ziehen an einer nicht ausgewählten Markierung verschiebt nichts.
- Stift: Strich auf einem Teil, abgeschnitten an der Teilgrenze, gespeichert auf dessen Seite; Tippen blättert
  nicht; Pedal blättert.
- Symbol und Text per Tippen gesetzt, auf zwei verschiedenen sichtbaren Seiten; Tippen auf den Streifen setzt
  nichts.
- Ablauf mit derselben Seite zweimal am Bildschirm: Änderung auf einem Teil erscheint auf dem anderen
  (Pixel), gespeichert einmal auf der Seite.
- Ziehen über die Teilgrenze auf eine andere Seite: alte Seite ohne, neue Seite mit der Markierung an der
  richtigen Stelle (PDF-Punkte), beide gespeichert; Loslassen auf dem Streifen setzt zurück.
- Zoom ohne Stift: Pinch, Blättern behält den Zoom, „ganze Seite“ setzt zurück; gezoomt gesetztes Symbol landet
  unter dem Finger.
- Automatisches Speichern nach etwa 2 s; Verlassen des Blatts mit ungespeicherter Änderung speichert; Blättern
  während eines Ziehens setzt zurück.
- Sperren: Laden, nicht beschreibbares PDF (Hinweis, nichts änderbar), Gesamtübersicht.
- Bestehende Tests werden angepasst, nicht verworfen: `editZoom`, `iconHitbox`, `whitePen`, `writeBlock`,
  `sheetLoading` (Sperre), `playOrder` (`pencilAfterJump` entfällt bzw. wird zu „Bearbeiten nach einem
  Sprung“).
- Alle visuellen Tests headless; jeder Fall prüft, dass nichts im PDF geändert wird, was nicht geändert werden
  sollte.

## Dem Builder überlassen

- Wie die Flächen technisch aufgebaut und zugeschnitten werden (z. B. fabric-Canvas je Teil mit
  `clipPath`/CSS-Zuschnitt), wie die Übernahme auf andere Teile geschieht (z. B. JSON der Seite neu laden oder
  Objekte gezielt nachziehen), solange Pixel und Daten stimmen.
- Wie langes Drücken mit fabric zusammenspielt (z. B. eigene Erkennung vor fabric, fabric-Auswahl erst danach
  freigeben).
- Wie das schwebende Ziehen über die Teilgrenze umgesetzt wird.
- Aussehen der Titelleiste im Detail (Reihenfolge, Abstände); die Knöpfe und Regeln oben gelten.
- Genaue Werte für langes Drücken und die Speicher-Pause, wenn Tests andere nahelegen (Richtwerte oben).
