# Baggersim

Browserbasierter Baggersimulator als PWA (Prototyp v0.1).

## Stand des Prototyps

- Höhenraster (80 x 80 m) mit Schichten: Mutterboden, Untergrund, Kies, Asphalt
- Bagger mit Fahrwerk, Oberwagen-Drehung, Ausleger und Stiel
- Graben (abtragen) und Abladen (Untergrund aufschütten)
- Erste Aufgabe: Mutterboden abtragen, danach Verdienst
- Gamepad-Unterstützung (Standard-Mapping) und Tastatur
- Offline-fähig über Service Worker

Noch nicht enthalten: Stereo-/VR-Rendering, Walze, Fertiger, Betonpumpe, Kran, echte Verdichtung, Bewertung nach Güte, Speichern.

## Steuerung

| Aktion | Gamepad | Tastatur |
|---|---|---|
| Fahren | linker Stick vertikal | Pfeil hoch/runter |
| Lenken | linker Stick horizontal | Pfeil links/rechts |
| Ausleger | rechter Stick vertikal | W / S |
| Löffel | rechter Stick horizontal | A / D |
| Schwenken | Taste B / X | Q / E |
| Graben / Abladen | Taste A | Leertaste |

Ist der Löffel voll, wird beim Drücken von Graben/Abladen abgeladen statt gegraben.

## Lokal testen

Einfach einen statischen Server im Ordner starten, z. B.:

```
python3 -m http.server 8000
```

Dann `http://localhost:8000` im Browser öffnen. Service Worker brauchen HTTPS oder localhost.

## Deployment

GitHub Pages: Repository auf GitHub, unter Settings > Pages den Branch `main` und den Ordner `/ (root)` wählen. Die App liegt danach unter `https://<nutzername>.github.io/<repo>/`.

Hinweis: Nach Änderungen die Version im Cache-Namen in `sw.js` (`baggersim-v1`) erhöhen, sonst sieht der Browser die alte Version.

## Lizenz

Noch offen.
