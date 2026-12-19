# Baggersim

Browserbasierter Kettenbagger-Simulator als PWA. Aktueller Stand: Prototyp v0.11.

## Stand (v0.11)

- VR-Modus für Handy in einer VR-Brille (Cardboard-Prinzip): geteiltes Bild für beide Augen, Kopfbewegung über die Lagesensoren, Rundumblick in der Kabine. Ein- und ausschaltbar, ohne Brille bleibt die normale Ansicht
- Geräusche (Web Audio, ohne Audiodateien, in `audio.js`): Dieselmotor mit lastabhängiger Drehzahl und Turbo, Hydraulikrauschen, Druckbegrenzungsventil am Anschlag, Drehwerk, Kettenrasseln, Fahrwarner, Graben mit Schlag beim Eindringen, Rutschen beim Auskippen, Schläge in der leeren Mulde, LKW mit Richtungsklang, Hupe und Druckluftbremse, Signal bei erledigter Aufgabe
- Kabinenansicht mit Fahrhebeln, Fensterrahmen und Monitor (Ladung, Höhe, LKW, Verdienst); Außenansichten per Start/Options oder Taste V
- Kettenbagger ca. 22 t: geknickter Monoblock-Ausleger, Stiel mit Umlenkhebel, Hydraulikzylinder und Schläuche, Gegengewicht, Geländer, Laufwerk mit Antriebs- und Leitrad
- Löffel als Schale mit Zähnen, Öffnung zur Kabine
- Bodenphysik: Die Zahnspitzen schneiden den Boden auf ihrer Höhe ab, das Material wandert in den Löffel. Ist er voll, wird Material vor der Schneide hergeschoben. Beim Graben bremst der Boden die Bewegung
- Ausschütten durch Kippen des Löffels: Zeigt die Öffnung nicht mehr nach oben, rutscht das Material heraus
- Lockeres Material rutscht auf seinen Schüttwinkel ab (ca. 34°), zu steile Grubenwände brechen nach
- Bagger neigt sich mit dem Gelände
- Kipper mit Doppel-Vorderachse, Dreiachs-Hinterachse und Schüttgutmulde. Die Ladung bildet einen Schüttkegel in der Mulde, bei 12 m³ fährt der LKW ab und kommt leer zurück
- Absteckung der Baugrube, Baucontainer, Halle
- Aufgabenkette: Mutterboden abtragen (30 m³), Aushub in den LKW laden (12 m³), Untergrund ausheben (40 m³), Kies vom Haufen auf das Gelände bringen (15 m³)

Noch nicht enthalten: Linsenentzerrung für bestimmte Brillen, Walze, Fertiger, Betonpumpe, Kran, Verdichtung, Bewertung nach Güte, Speichern.

## Steuerung

Gamepad, ISO-Schema (SAE per `SAE_PATTERN` in `main.js`):

| Funktion | Eingabe |
|---|---|
| Kette links vor / zurück | L2 / L1 |
| Kette rechts vor / zurück | R2 / R1 |
| Oberwagen drehen | linker Stick links/rechts |
| Stiel aus-/einfahren | linker Stick vor/zurück |
| Ausleger senken/heben | rechter Stick vor/zurück |
| Löffel einrollen/auskippen | rechter Stick links/rechts |
| Ansicht wechseln | Start/Options |
| Anzeigen ein/aus | Steuerkreuz hoch, Knopf „Anzeigen“ oder Taste N |
| Hilfe ein/aus | Steuerkreuz runter, Knopf „Hilfe“ oder Taste H |
| Ton ein/aus | Y/Dreieck, Knopf „Ton“ oder Taste M |
| VR-Brille ein/aus | Select/Share |
| Linsenabstand (nur VR) | Steuerkreuz links/rechts |
| Sitz vor/zurück (nur VR) | Steuerkreuz hoch/runter |
| Blick geradeaus ausrichten | Stick drücken (L3/R3) oder Bildschirm antippen |

Graben: Ausleger senken, bis die Zähne im Boden sind, dann Stiel heranziehen und Löffel einrollen. Abladen: Ausleger heben, über die Mulde schwenken und den Löffel auskippen.

Tastatur: Pfeile fahren, A/D drehen, W/S Stiel, I/K Ausleger, J/L Löffel, V Ansicht, C VR, R ausrichten.

## VR-Brille

1. Gamepad per Bluetooth mit dem Handy koppeln.
2. Seite über GitHub Pages (HTTPS) öffnen, „Starten mit VR-Brille“ tippen. Auf dem iPhone die Abfrage für Bewegungsdaten erlauben.
3. Handy quer in die Brille schieben, geradeaus schauen und einmal ausrichten (Stick drücken oder Taste der Brille).
4. Mit Select/Share oder dem Knopf oben in der Mitte wieder ausschalten.

Wirken ferne Objekte (z. B. der Kipper) doppelt oder unscharf, mit dem Steuerkreuz links/rechts den Linsenabstand anpassen (Standard 64 mm, wird gespeichert).

Kopfposition in der Kabine:

- Nackenmodell (immer an): Neigt man den Kopf, wandern die Augen wie beim echten Kopf mit
- Sitz vor/zurück mit dem Steuerkreuz
- Experimentell: Knopf „Kopfposition (Kamera)“ für echte Bewegung vor/zurück/seitlich, über WebXR mit ARCore. Nur auf unterstützten Android-Geräten mit Chrome, die Rückkamera muss in der Brille frei sein. Die Bewegung ist auf den Kabineninnenraum begrenzt

Ohne Lagesensor (z. B. am PC) lässt sich der Blick im VR-Modus mit der Maus ziehen.

## Leistung

- Feste Bauteile werden beim Start zu wenigen Meshes zusammengefasst (Bagger, LKW, Bäume)
- Schatten werden einmal pro Bild berechnet, auch in VR
- Die Auflösung passt sich automatisch der Bildrate an

## Controller prüfen

Hilfe einschalten (Steuerkreuz runter oder Knopf „Hilfe“): Unten steht live, welche Achsen und Tasten das Gamepad meldet und welche Baggerfunktion daraus wird.

## Lokal testen

```
python3 -m http.server 8000
```

Danach `http://localhost:8000` öffnen. Der Service Worker braucht HTTPS oder localhost. Three.js kommt per CDN, also braucht der Test eine Internetverbindung.

## Deployment

GitHub Pages: unter Settings → Pages den Branch `main` und den Ordner `/ (root)` wählen. Erreichbar unter `https://chratzon.github.io/BauVR/`.

Bei jeder Änderung den Cache-Namen in `sw.js` erhöhen (aktuell `baggersim-v11`), sonst sieht der Browser die alte Version.

## Lizenz

Noch offen.
