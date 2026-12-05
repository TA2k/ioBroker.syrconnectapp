![Logo](../../admin/syrconnectapp.png)

# ioBroker.syrconnectapp

Adapter für die Enthärtungsanlagen, Filter und Leckageschutz-Geräte von SYR und seinen Partnermarken (CONEL, Sanibel, concept, DITECH, Optima, TAKE, Hansgrohe, RWC, POLYGONVATRO). Er liest die Werte der Geräte und schreibt ihre Einstellungen, entweder über die Cloud der App oder direkt im lokalen Netzwerk.

## Verbindungen

| Verbindung | Geräte | Einstellungen |
| ------ | ------ | ------ |
| Cloud (App-Konto) | Alle Geräte des Kontos, in allen Projekten | App, Benutzername und Passwort der App |
| Lokales Netzwerk (Gerät) | Ein Gerät, über seine lokale JSON-API (Port 5333) | IP-Adresse oder Hostname, Modell |

Die Cloud unterstützt die Apps SYR Connect, CONEL CLEAR PRO, Sanibel comfort CONNECT, concept CONNECT, DITECH Haustechnik, Optima CONNECT, RWC MultiSafe und POLYGONVATRO Connect. Jede App hat eigene Konten: Es muss die App gewählt werden, in der das Konto angelegt wurde.

Das lokale Netzwerk braucht kein Konto und antwortet schneller. Es steht für die Geräte mit lokaler JSON-API zur Verfügung (SafeTech, SafeTech+, Trio, NeoSoft, All-in-One+, CONEL CLEAR PRO, Pontos Base und die Partnermodelle). Das Modell des Geräts muss gewählt werden, da die lokale API es nicht zuverlässig meldet.

Das Aktualisierungsintervall beträgt mindestens 60 Sekunden für die Cloud und mindestens 10 Sekunden für das lokale Netzwerk.

## Geräte

Das Modell jedes Geräts wird aus seiner Geräteart und seinen Werten erkannt. Jedes Modell erhält nur die Zustände, die es wirklich hat, mit Einheit, Rolle und übersetzten Namen. Unterstützt werden unter anderem:

- Leckageschutz: SafeTech, SafeTech+, SafeTech V3/V4, Safe-T+, Trio DFR/LS, TRIO Lock, SafeFloor, Pontos Base und die Partnermodelle
- Enthärtungsanlagen: NeoSoft 2500/5000, NeoSoft Lock, LEX-Familie (LEX, i-LEX, LEXplus 10/10 S/10 SL), AC 3200, AC All-in-One 3228, All-in-One+ und die Partnermodelle
- Filter und MultiController: RSA, Rückspülfilter, Connection Module Plus, Dosierpumpe, HygBox, Hygienemodule

Ein Gerät mit unbekanntem Modell erhält keine Zustände; eine Warnung im Log nennt seine Geräteart. Diese Zeile bitte in einem Issue melden.

## Objekte

Jedes Gerät ist ein Geräteobjekt mit seiner Seriennummer als Name, mit diesen Kanälen:

| Kanal | Inhalt |
| ------ | ------ |
| `info` | `unreach` (`true` = nicht erreichbar), `model`, `manufacturer`, `serialNumber` |
| `status` | Messwerte, Zustände und technische Werte (Durchfluss, Druck, Volumen, Salz, Alarm, Firmware, Netzwerk, Zähler, Flags, ...) |
| `settings` | Schreibbare Einstellungen: Auswahlen (`common.states` nennt die Optionen) und Schalter |
| `remote` | Tasten (Regeneration, Mikroleckage-Test, Zurücksetzen von Alarm, Hinweis und Warnung, Firmware-Update) und das Absperrventil `getAB` (`true` = geschlossen) |
| `statistic` | Nur SafeFloor über die Cloud, alle 12 Stunden abgerufen: je Messreihe (`getCEL` Temperatur, `getHMD` Luftfeuchtigkeit) Minimum, Maximum und Durchschnitt (`<key>_min`, `<key>_max`, `<key>_avg`) und die Messwerte als JSON (`<key>_measurements`, `[{"ts": <ms>, "val": <Wert>}, ...]`) |

Einstellungen und Tasten werden mit `ack=false` geschrieben. Der Adapter prüft den Wert, bevor er gesendet wird: Eine Option, die das Gerät nicht anbietet, eine Regeneration während einer laufenden oder ein Zurücksetzen ohne aktiven Alarm wird mit einer Warnung im Log abgelehnt. Ein geschriebener Wert wird bestätigt (`ack=true`), wenn das Gerät den Befehl angenommen hat; Schalter werden direkt nach dem Schreiben neu gelesen.

Eine fehlgeschlagene Aktualisierung behält die letzten Werte. Fällt die Verbindung länger als eine Stunde aus, wird `info.connection` `false` und `info.unreach` jedes Geräts `true`, und ein Fehler wird einmal geloggt.

## Umstieg von Version 1

Version 2 ist ein neuer Adapter. Der Objektbaum ist anders, und die Objekte der Version 1 werden beim ersten Start gelöscht. Skripte, Visualisierungen und Verlaufseinstellungen müssen an die neuen Zustände angepasst werden. Die Einstellungen (App, Benutzername, Passwort, Intervall) werden übernommen.

## Entwicklung

Das Gerätewissen des Adapters (Modelle und ihre Erkennung, Geräteprofile, Beschreibungen der Werte, Alarm-, Benachrichtigungs- und Warncodes, Werte der Einstellungen, Übersetzungen) stammt aus der Home Assistant-Integration [syr_connect](https://github.com/alexhass/syr_connect), die es in ihrer Bibliothek aiosyrconnect pflegt. Ihr Skript `scripts/export_iobroker_data.py` schreibt es in diese Dateien des Adapters:

- `lib/syrconnect/data/protocol.json`
- `lib/syrconnect/data/signatures.json`
- `lib/data/datapoints.json`
- `lib/data/profiles.json`
- `lib/data/i18n.json`
- die Optionen der App- und Modellauswahl in `admin/jsonConfig.json`

Diese Dateien werden nicht von Hand geändert: Ein neues Modell, ein neuer Code oder ein neuer Text wird in syr_connect ergänzt und neu exportiert. Der Code, der die Daten liest (`lib/syrconnect/*.js`, `lib/datapoints.js`), ist eine Portierung des Python-Codes und wird von Hand angepasst.

Export der Daten:

1. syr_connect wird neben diesem Repository ausgecheckt, und seine virtuelle Umgebung wird eingerichtet (Python 3.14 mit Home Assistant, `pip install -r requirements-dev.txt`).
2. Im Checkout von syr_connect wird `python scripts/export_iobroker_data.py ../ioBroker.syrconnectapp` ausgeführt.
3. In diesem Repository werden `npm test`, `npm run lint` und `npm run check` ausgeführt, und die geänderten Dateien werden zusammen mit dem Code committet, der sie braucht.

Das Skript, seine Voraussetzungen und die Quellen jeder geschriebenen Datei sind in [scripts/export_iobroker_data.md](https://github.com/alexhass/syr_connect/blob/main/scripts/export_iobroker_data.md) beschrieben (auf Englisch).

## Haftungsausschluss

SYR, das SYR-Logo sowie die Namen und Logos der Partnermarken (CONEL, Sanibel, concept, DITECH, Optima, TAKE, Hansgrohe, RWC, POLYGONVATRO) sind Marken ihrer jeweiligen Inhaber. Dieser Adapter steht mit keinem von ihnen in Verbindung und wird von ihnen weder empfohlen noch unterstützt; die Marken werden nur genannt, um die unterstützten Geräte und Apps zu bezeichnen.
