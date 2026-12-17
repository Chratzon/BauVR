# Baggersim

Browserbasierter Baumaschinen-Simulator als PWA. Aktueller Stand: Prototyp v0.2.

## Stand

- Kabinenansicht: Blick aus dem Führerhaus, Ausleger und Löffel sind durch die Scheibe sichtbar
- Schichtgelände (Asphalt, Kies, Mutterboden, Untergrund) als Höhenraster mit 0,5 m Zellen
- Graben über die Löffelkante, Abladen auf das Gelände, Beladungsgrenze 1,2 m³
- Texturen für Boden, Halle (Wellblech) und Umland, weicher Schatten der Sonne
- Aufgabenkette mit Verdienst: Mutterboden abtragen (40 m³), Untergrund ausheben (60 m³), Kies vom Haufen auf das Gelände bringen (20 m³)
- Gamepad (Standard-Mapping) und Tastatur, Offline-Nutzung über Service Worker

Noch nicht enthalten: Stereo-/VR-Rendering für die Brille, Walze, Fertiger, Betonpumpe, Kran, Verdichtung, Bewertung nach Güte, Speichern.

## Steuerung

| Aktion | Gamepad | Tastatur |
|---|---|---|
| Fahren | linker Stick vertikal | Pfeil hoch/runter |
| Lenken | linker Stick horizontal | Pfeil links/rechts |
| Ausleger | rechter Stick vertikal | W / S |
| Stiel/Löffel | rechter Stick horizontal | A / D |
| Schwenken | LB / RB | Q / E |
| Graben | A halten | Leertaste halten |
| Abladen | B halten | B halten |

Graben funktioniert nur, wenn die Löffelkante am Boden oder darunter ist. Die HUD-Zeile zeigt den Abstand zum Gelände.

## Lokal testen

```
python3 -m http.server 8000
```

Danach `http://localhost:8000` öffnen. Der Service Worker braucht HTTPS oder localhost. Three.js kommt per CDN, also braucht der Test eine Internetverbindung.

## Deployment

GitHub Pages: unter Settings → Pages den Branch `main` und den Ordner `/ (root)` wählen. Erreichbar unter `https://chratzon.github.io/BauVR/`.

Bei jeder Änderung den Cache-Namen in `sw.js` erhöhen (aktuell `baggersim-v2`), sonst sieht der Browser die alte Version.

## Lizenz

Noch offen.
