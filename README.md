# Der Dümmste fliegt, Staffel 6

Echtzeit-Quizshow mit Leben, Abstimmungen und Gamemaster.

| Seite | Zweck |
| --- | --- |
| `/` | Name eingeben und mitspielen |
| `/p/<Name>` | Direktlink für einen Kandidaten |
| `/gm` | Gamemaster |
| `/stats` | Archiv des freigegebenen Spiels |

## Starten

Benötigt Node.js 22 oder neuer.

```bash
npm install
npm start
```

Ohne Firebase-Zugangsdaten speichert der Server in `data/`. Das ist nur für die Entwicklung gedacht.

## Umgebungsvariablen

| Variable | Bedeutung |
| --- | --- |
| `GM_PASSWORD` | Passwort für `/gm`. Fehlt es, erzeugt der Server bei jedem Start ein zufälliges und schreibt es ins Log. |
| `FIREBASE_CREDENTIALS` | Service-Account als JSON. Alternativ `service-account-key.json` im Projektordner. |
| `ARCHIVE_GAME_ID` | Spiel, das `/stats` zeigt. Standard: `game_1771440909023` |
| `PORT` | Standard: 3000 |
| `DATA_DIR` | Ordner für den lokalen Speicher. Standard: `data/` |

## Aufbau

- `src/game.js`: Spielregeln, ohne Netzwerk und Datenbank
- `src/sockets.js`: Echtzeit-Ereignisse und Rechte
- `src/storage.js`: Firestore oder lokale Dateien
- `src/media.js`: hochgeladene Bilder und Audios (nur während ihrer Frage, nicht nach einem Neustart)
- `public/`: Oberfläche ohne Build-Schritt
- `assets/`: Logo in Originalgröße

Tests: `npm test`
