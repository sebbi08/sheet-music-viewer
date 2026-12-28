# Blättermarken unter Löchern und am Ende (Kurzentwurf)

Stand: 2026-12-28 · Status: freigegeben (Sebastian, 2026-12-28) · ergänzt `2026-12-27-play-order-design.md`

## Warum

In der Übersicht soll man frei probieren können, ohne Blättermarken zu verlieren, und beim Spielen geht kein Druck
ins Leere.

## Heute

- Eine Marke, über die ein Loch geschnitten oder gezogen wird, wird beim Aufräumen der Reihenfolge gelöscht
  (`normalizePlayOrder`) und kommt nie wieder, auch wenn das Loch weiterwandert.
- Eine angehängte Seite bekommt Marken oben und in der Mitte (`appendStep`). Die vorher letzte Seite behält, was sie
  hat. Beispiel mit 2 Seiten: Seite 1 hat die Mitte, Seite 2 oben. Hängt man Seite 3 an, bekommt Seite 3 oben und
  Mitte, Seite 2 bleibt ohne Mitte.
- Beim Spielen erreicht die App eine Marke hinter der ersten Marke, an der das Ende schon ganz zu sehen ist, ohnehin
  nicht (`lastIndex`). Die Übersicht zeigt aber nicht, dass sie nichts tut, und erlaubt, sie zu setzen.

## Wie es werden soll

- **Marken unter einem Loch bleiben erhalten.** Sie wirken beim Spielen nicht, zählen nicht für die Lückenprüfung und
  sind in der Übersicht blass. Wird das Loch verschoben, verkleinert oder gelöscht, sind sie wieder normal da. Sie
  werden mitgespeichert.
- **Endbereich:** Ab der Marke, bei der das Ende des Stücks schon ganz auf dem Bildschirm steht (bei gleich großen
  Seiten der Anfang der letzten Seite), ist keine weitere Marke sinnvoll. Die Übersicht zeigt diesen Bereich grau.
  Eine Marke dort setzen (Tippen mit „Blättermarke“) wird verweigert, mit dem Hinweis „Hier ist das Ende schon zu
  sehen.“; eine Marke dorthin ziehen bleibt, wo sie war (wie beim Ziehen in ein Loch).
- **Marken, die durch eine Änderung in den Endbereich rutschen** (Seite entfernt, Reihenfolge geändert, Loch
  verändert), bleiben erhalten und sind blass wie unter einem Loch; sie werden wieder aktiv, wenn sie es nach einer
  späteren Änderung wieder sind.
- **Anhängen einer Seite:** Die neue Seite bekommt nur oben eine Marke. Die bisher letzte Seite bekommt eine Marke in
  der Mitte, wenn sie noch keine Marke innerhalb der Seite hat. Beispiel: Seite 1 Mitte, Seite 2 oben, Seite 3
  anhängen → Seite 2 bekommt die Mitte, Seite 3 nur oben.
- Bestehende gespeicherte Abläufe spielen wie bisher; an der Datei ändert sich nichts, bis man in der Übersicht
  speichert.

## Ansätze

1. **Marken behalten, Wirkung berechnen (gewählt):** Die Reihenfolge speichert alle Marken; ob eine wirkt, ergibt sich
   aus Löchern und Seitenhöhen beim Aufbau der Rolle. Einfach, nichts geht verloren, eine Regel für Loch und Ende.
2. Gelöschte Marken nur während des Ziehens eines Lochs merken: verliert sie nach dem Loslassen, also genau das, was
   stört.
3. Marken im Endbereich sofort löschen: Die Mitte-Marke der vorletzten Seite wäre nach einem späteren Anhängen weg.

## Meine Entscheidungen

- Der Endbereich folgt der Regel „ab der Marke, an der das Ende ganz zu sehen ist“ statt „letzte Seite“, weil sie auch
  mit Löchern und unterschiedlich großen Seiten stimmt.
- Eine blasse Marke unter einem Loch ist nicht antippbar (das Loch liegt darüber); eine blasse Marke im Endbereich
  lässt sich antippen und löschen.
- Die Mitte-Marke beim Anhängen wird nur ergänzt, wenn die bisher letzte Seite keine Marke strikt zwischen oben und
  unten hat, damit selbst gesetzte Marken nicht überschrieben werden.
