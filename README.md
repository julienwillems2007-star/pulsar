# Pulsar

iPhone-app (iOS 16 of nieuwer) die je hartslag en slaap bijhoudt met een Bluetooth-band of -horloge en met Apple Gezondheid.

## Op je iPhone zetten, zonder Mac

Eén keer klaarzetten:

1. Maak op github.com een nieuwe **openbare** repository. Alleen de code van de app is dan zichtbaar, nooit je metingen: die blijven op je iPhone.
2. Kies **uploading an existing file**, sleep de *inhoud* van de map `Pulsar` erin (ook `.github`) en klik op **Commit changes**. GitHub bouwt de app nu vanzelf; volg dat bij **Actions**.
3. Ga naar **Settings > Pages**, kies bij Branch **main** en klik op **Save**.

Je installatiepagina staat daarna op `https://JOUWNAAM.github.io/REPOSITORY/`. Daar staan de installatieknop, de downloadknop en de eenmalige stappen voor AltStore.

Met een gratis Apple-account verloopt de app na 7 dagen; AltStore kan hem via wifi vernieuwen zolang je pc aanstaat. Verwijder de app niet, dan blijven je metingen staan. Sideloadly werkt ook, met de downloadknop en een kabel.

Volgens Apple mag Gezondheid ook met een gratis account ([overzicht](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)). Of AltStore of Sideloadly dat recht meeneemt, is niet getest. Zegt Pulsar "Geen toegang tot Gezondheid", dan werkt de Bluetooth-band nog wel en heb je voor Gezondheid een Mac met Xcode of TestFlight nodig.
## Met een Mac

`brew install xcodegen`, dan `xcodegen` in deze map, `Pulsar.xcodeproj` openen, bij Signing je team kiezen en op Run drukken. Meldt Xcode dat de bundle identifier bezet is, vervang dan `app.pulsar.hartslag` overal in `project.yml` en in `Shared/WidgetData.swift` door dezelfde nieuwe naam, met "pulsar" erin.

## Widget

Houd een lege plek op je beginscherm ingedrukt, tik op **Wijzig** > **Voeg widget toe** en zoek Pulsar. Er is een kleine en een middelgrote. Voor het toegangsscherm: houd dat ingedrukt, tik op **Pas aan** en kies onder de klok een ronde of brede Pulsar-widget.

- Het getal is je laatste meting, met de tijd erbij. Het loopt niet per slag mee: iOS laat widgets maar een beperkt aantal keer per dag verversen. Met een verbonden band vraagt Pulsar hoogstens elk kwartier een verversing aan.
- Metingen uit Apple Gezondheid komen in de widget zodra je Pulsar opent.
- Laat AltStore of Sideloadly de app-extensies behouden, anders ontbreekt de widget. Blijft hij leeg nadat je Pulsar hebt geopend, dan is de gedeelde map (App Group) niet meegekomen.

## Welke apparaten

- Hartslagbanden en horloges met het standaard Bluetooth-hartslagprofiel (0x180D). Bij veel sporthorloges moet je "hartslag uitzenden" eerst aanzetten.
- Een Apple Watch zendt zijn hartslag niet zo uit. Die metingen, en zijn slaap, komen via Apple Gezondheid.

## Hoe er gerekend wordt

- **Gemiddelde**: per minuut gemeten, dan per dag. Over 7 of 30 dagen telt elke dag even zwaar.
- **Rusthartslag**: het laagste gemiddelde over een half uur aaneengesloten.
- **Verhoging**: minstens 3 minuten boven rusthartslag + 40, of in je slaap boven je normale slaaphartslag + 18. Beide grenzen stel je in.
- **Slaap**: uit Gezondheid als het kan, anders van de slaapknop, anders geschat uit je hartslag. Een schatting kent geen slaapfasen en kan een rustige avond meetellen.
- **Slaapscore**: duur 50, doorslapen 30, hartslagdaling 20 punten. Een eigen formule, geen medische maat.

Pulsar is geen medisch hulpmiddel.

## Bestanden

- `index.html`: de installatiepagina.
- `App/`: Swift. Bluetooth, Gezondheid, meten op de achtergrond, meldingen, opslag.
- `Widget/`: de widget. `Shared/`: de gegevens die app en widget delen.
- `web/`: de schermen. `core.js` rekent, `bridge.js` praat met Swift, `app.js` tekent.
- `tests/`: start `server.ps1` en open `http://localhost:8791/tests/tests.html` en `/tests/native.html`.
