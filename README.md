# Baggersim

Browserbasierter Kettenbagger-Simulator als PWA. Aktueller Stand: Prototyp v0.3.

## Stand

- Kabinenansicht: Blick aus dem Führerhaus nach vorne-unten, der Boden vor den Raupen ist sichtbar
- Kinematik: Ausleger, Stiel und Löffel mit Grenzen, der Stiel kann nicht bis hinter den Ausleger klappen
- Fahren über zwei Raupen (Kipphebel-Prinzip), Drehkranz getrennt davon
- Steuerung nach ISO-Schema (SAE per Schalter in `main.js` umstellbar)
- Schichtgelände (Asphalt, Kies, Mutterboden, Untergrund) mit 0,5 m Zellen
- Graben über die Löffelkante, Abladen auf das Gelände, Beladungsgrenze 1,2 m³
- Aufgabenkette: Mutterboden abtragen (40 m³), Untergrund ausheben (60 m³), Kies vom Haufen auf das Gelände bringen (20 m³)
- Gamepad (Standard-Mapping) und Tastatur, Offline-Nutzung über Service Worker

Noch nicht enthalten: Stereo-/VR-Rendering, Walze, Fertiger, Betonpumpe, Kran, Verdichtung, Bewertung nach Güte, Speichern.

## Steuerung

Gamepad, ISO-Schema:

| Funktion | Eingabe |
|---|---|
| Raupe links vor / zurück | L2 / L1 |
| Raupe rechts vor / zurück | R2 / R1 |
| Drehkranz | linker Stick links/rechts |
| Stiel aus-/einfahren | linker Stick vor/zurück |
| Ausleger senken/heben | rechter Stick vor/zurück |
| Löffel einrollen/kippen | rechter Stick links/rechts |
| Graben | A halten |
| Abladen | B halten |

Tastatur: Pfeile fahren, A/D Drehkranz, W/S Stiel, I/K Ausleger, J/L Löffel, Leertaste graben, B abladen.

Graben funktioniert nur, wenn die Löffelkante am Boden oder darunter ist. Die HUD-Zeile zeigt den Abstand zum Gelände.

## Lokal testen

```
python3 -m http.server 8000
```

Danach `http://localhost:8000` öffnen. Der Service Worker braucht HTTPS oder localhost. Three.js kommt per CDN, also braucht der Test eine Internetverbindung.

## Deployment

GitHub Pages: unter Settings → Pages den Branch `main` und den Ordner `/ (root)` wählen. Erreichbar unter `https://chratzon.github.io/BauVR/`.

Bei jeder Änderung den Cache-Namen in `sw.js` erhöhen (aktuell `baggersim-v3`), sonst sieht der Browser die alte Version.

## Lizenz

Noch offen.
