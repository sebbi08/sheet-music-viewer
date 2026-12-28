# Ablauf-Übersicht: eine Reihe, Seiten nebeneinander, Vorschau der Blätterschritte

Stand: 2026-12-28 · Status: freigegeben (Sebastian, 2026-12-28) · ändert die „Gesamtübersicht“ aus `2026-12-27-play-order-design.md`;
enthält den Übersichts-Teil von `2026-12-28-play-order-marks-design.md` (blasse Marken, Endbereich)

## Warum

Einen Ablauf in einem Rutsch bauen und sofort kontrollieren, ohne die Übersicht zu schließen und durchzublättern.
Die Bilder müssen so scharf sein, dass man die Noten erkennt.

## Heute

- Oben zwei Reihen: „Seiten im PDF“ (antippen = anhängen) und darunter „Reihenfolge“ (ziehen, ×, „Zurücksetzen“).
- Darunter die Rolle: alle Schritte als ganze Seiten **untereinander**, senkrecht zu scrollen, mit Löchern und Marken;
  die höchste Seite ist 0,6 der Höhe der Fläche; beim Ziehen scrollt ein Finger am oberen/unteren Rand.
- Die Bilder entstehen, indem die Seite, wie der Viewer sie gezeichnet hat, in **einem** Schritt auf die kleine Größe
  gezeichnet wird. Dabei fallen 1 px dünne Notenlinien heraus.

## Wie es werden soll

```
[Loch schneiden] [Blättermarke]                    [Abbrechen] [Fertig]
PDF: [1][2][3] │ Ablauf: [1×][2×][1×][2×][3×] [Zurücksetzen]     ← eine Reihe, bricht nur bei Bedarf um
┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐
│Seite1│ │Seite2│ │Seite1│ │Seite2│ │Seite3│   → seitlich wischen
│──────│ │▒▒▒▒▒▒│ │      │ │──────│ │░░░░░░│     (Marken = Linien, Löcher = grau, Endbereich = hellgrau)
└──────┘ └──────┘ └──────┘ └──────┘ └──────┘
Vorschau: [Start] [Druck 1] [Druck 2] [Druck 3] …                 → seitlich wischen
```

1. **Eine Reihe oben:** links die Seiten des PDFs (antippen = hinten anhängen), ein Trenner, rechts der Ablauf
   (ziehen = verschieben, × = entfernen) und „Zurücksetzen“. Reicht die Breite nicht, bricht die Reihe um (lieber
   eine zweite Zeile als zwei feste Reihen). Kurze Beschriftungen „PDF:“ und „Ablauf:“.
2. **Rolle nebeneinander:** die Schritte als ganze Seiten **von links nach rechts**, seitlich zu wischen; die Seiten
   sind so hoch wie die Rollenfläche (abzüglich Rand und Beschriftung „Seite n“ über der Seite). Löcher sind graue
   Bereiche quer über die Seite, Marken waagerechte Linien, wie heute; Werkzeuge, Ziehen von Marken und Lochkanten,
   Antippen + „Löschen“ wie heute. Ein Loch über eine Seitengrenze schneidet man, indem man vom Startpunkt auf der
   einen Seite zum Endpunkt auf einer späteren Seite zieht; die Vorschau des Schnitts zeigt auf jeder betroffenen
   Seite den Teil, der wegfällt. Beim Ziehen scrollt ein Finger am **linken/rechten** Rand der Fläche die Rolle (wie
   heute oben/unten).
3. **Blasse Marken und Endbereich** (aus `2026-12-28-play-order-marks-design.md`): Marken unter einem Loch oder hinter
   dem Ende sind blass; der Endbereich (ab der Marke, an der das Ende ganz zu sehen ist) ist hellgrau; eine Marke
   dort setzen wird mit „Hier ist das Ende schon zu sehen.“ verweigert, eine dorthin gezogene bleibt, wo sie war.
4. **Vorschau der Blätterschritte:** unter der Rolle eine Reihe von Bildern, je eines pro Druck: „Start“, „Druck 1“,
   „Druck 2“, … bis zur letzten erreichbaren Marke, seitlich zu wischen. Jedes Bild zeigt den **ganzen Bildschirm**
   des Viewers nach diesem Druck, genau wie beim Spielen: die Seitenteile an ihrem Platz, der schwarze Streifen, die
   feinen Linien an Nahtstellen, die rote Marke der nächsten Blätterstelle und das Weiß nach dem Ende. Der Teil, der bei
   diesem Druck neu dazukommt, ist leicht eingefärbt. Die Vorschau ändert sich sofort mit jeder Änderung (Loch, Marke,
   Reihenfolge). Antippen eines Vorschaubilds tut nichts.
5. **Bildqualität:** Alle Bilder der Übersicht (PDF-Reihe, Ablauf-Reihe, Rolle, Vorschau) werden aus der Seite des
   Viewers in mehreren Halbierungsschritten mit hoher Glättung verkleinert (statt in einem Sprung), in der
   Pixeldichte des Geräts. Kein neues Rendern der PDF. Ein Bild je Seite und Größe wird einmal gemacht und
   wiederverwendet.
6. **Größen:** Unter der oberen Reihe teilen sich Rolle und Vorschau den Platz: die Vorschau bekommt etwa ein Drittel,
   die Rolle den Rest. Ein Vorschaubild hat das Seitenverhältnis des Viewer-Bildschirms.

Unverändert: Werkzeuge, „Fertig“ / „Abbrechen“ / Zurück-Pfeil, Lückenprüfung (rot markiert, „Fertig“ verweigert),
Hinweis bei beschädigtem Ablauf, Speichern, nur Touch, ein Tippen in der Übersicht blättert nie.

Später möglich (nicht jetzt): passt das auf dem Tablet nicht, ein Umschalter zwischen „Bearbeiten“ und „Vorschau“.

## Ansätze

- **Bildqualität:** (A, gewählt von Sebastian) schrittweise mit hoher Glättung verkleinern — schnell, kein neues
  Rendern; (B) jede Seite für die Vorschaugröße neu aus der PDF rendern — schärfer, aber spürbar langsamer.
- **Vorschau:** (A, gewählt von Sebastian) aus den Seitenbildern mit derselben Bildschirmrechnung wie beim Blättern
  (`screenLayout`) zusammensetzen — sofort und live; (B) die echte Ansicht unsichtbar mitlaufen lassen und
  Bildschirmfotos machen — genau, aber langsam und anfällig.
- **Anordnung:** wie Sebastian sie beschrieben hat; der Umschalter ist der Plan B.

## Meine Entscheidungen

- Beschriftung „Seite n“ über jeder Seite statt der Spalte links (die Spalte kostet in der Breite zu viel).
- Vorschau etwa ein Drittel der Höhe unter der oberen Reihe; Rolle den Rest.
- Der neu dazukommende Teil eines Drucks wird leicht türkis eingefärbt (die Farbe der Übersicht).
- Antippen eines Vorschaubilds tut nichts.
- **Welche Bilder die Vorschau zeigt:** genau die Drücke beim Spielen: Marke 0 („Start“) bis zur letzten erreichbaren
  Marke der Rolle (`roll.marks[0..lastIndex]`). Blasse Marken (unter einem Loch, im Endbereich) erzeugen kein Bild.
- **Der neu dazukommende Teil** eines Drucks ist der Rollenbereich, der vorher nicht zu sehen war: von „vorherige
  Marke + Bildschirmhöhe“ bis „diese Marke + Bildschirmhöhe“, an seinem Platz auf dem Bildschirm. Nach einem Sprung
  (D.S.) zählt eine Seite, die wieder kommt, als neu, weil sie in der Rolle neu ist. „Start“ hat keine Einfärbung.
- **Seitengrößen in der Rolle:** ein gemeinsamer Maßstab für alle Seiten (die höchste füllt die Höhe der Fläche),
  sodass unterschiedlich große Seiten ihr Verhältnis behalten, wie heute. Die Breite der Rolle ist nicht begrenzt.
- **Bildschirm der Vorschau:** so hoch wie der Viewer-Bildschirm und so breit wie die breiteste Seite (geändert nach
  dem ersten Testbuild, Sebastian 2026-12-28: die schwarzen Balken neben den Seiten störten auf breiten Bildschirmen);
  Seiten schmaler als die breiteste stehen mittig wie im Viewer, daneben schwarz.
- **Loch über Seitengrenzen:** wie heute senkrecht: zwischen zwei Seiten (Lücke, Beschriftung) zählt die nähere
  Seitenkante, vor der ersten Seite ihr Anfang, nach der letzten ihr Ende; von rechts nach links ziehen schneidet
  genauso; die Randzone zum Scrollen bleibt 60 px, jetzt links und rechts.
- **Speicher der Bilder:** je Seite höchstens ein Bild je aktuell gebrauchter Größe; ändert sich eine Größe (z. B.
  Fenster), werden die alten Bilder verworfen; die Pixeldichte wird für die Bilder auf höchstens 2 begrenzt.
- Blasse Marken und Endbereich nutzen die schon gebauten Funktionen (`markState`, `endZoneStart`) unverändert.

## Für den Bauenden offen

- Genaue Abstände, Schriftgrößen, Farbtöne, Höhe der oberen Reihe.
- Wie die Vorschaubilder gezeichnet werden (ein Canvas je Bild ist naheliegend), solange sie live und flüssig bleiben.
