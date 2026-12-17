# Baggersim

Browserbasierter Kettenbagger-Simulator als PWA. Aktueller Stand: Prototyp v0.5.

## Stand

- Kabinenansicht: Blick aus dem Führerhaus nach vorne-unten, der Boden vor den Raupen ist sichtbar
- Fahren über zwei Raupen (Kipphebel-Prinzip), Drehkranz getrennt davon
- Steuerung nach ISO-Schema (SAE per Schalter in `main.js` umstellbar)
- Schichtgelände (Asphalt, Kies, Mutterboden, Untergrund) mit 0,5 m Zellen
- Graben über die Schneidkante, Abladen auf das Gelände, Beladungsgrenze 1,2 m³, Erdladung sichtbar im Löffel
- Hydraulikzylinder und Schläuche folgen den Gelenken, Gelenkwinkel sind begrenzt
- Erdtextur mit Klumpen, Körnung und Steinen, Raupenglieder laufen beim Fahren mit
- LKW rechts neben dem Bagger: Den Aushub über der Mulde abladen, 12 m³ bringen die Aufgabe. Außerhalb der Mulde wird auf den Boden geschüttet
- Aufgabenkette: Mutterboden abtragen (40 m³), Aushub in den LKW laden (12 m³), Untergrund ausheben (60 m³), Kies vom Haufen auf das Gelände bringen (20 m³)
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

Graben funktioniert, wenn die Schneidkante höchstens 0,6 m über dem Gelände ist. Wird dabei eingerollt, füllt sich der Löffel schneller. Die HUD-Zeile zeigt den Abstand zum Gelände und die Ladung.

## Lokal testen

```
python3 -m http.server 8000
```

Danach `http://localhost:8000` öffnen. Der Service Worker braucht HTTPS oder localhost. Three.js kommt per CDN, also braucht der Test eine Internetverbindung.

## Deployment

GitHub Pages: unter Settings → Pages den Branch `main` und den Ordner `/ (root)` wählen. Erreichbar unter `https://chratzon.github.io/BauVR/`.

Bei jeder Änderung den Cache-Namen in `sw.js` erhöhen (aktuell `baggersim-v5`), sonst sieht der Browser die alte Version.

## Lizenz

Noch offen.
