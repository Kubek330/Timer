# CubeClock

Timer do kostki Rubika działający w przeglądarce, na komputerze i na telefonie.

## Funkcje
- Start i stop spacją (komputer) albo przytrzymaniem ekranu (telefon)
- Wybór dokładności czasu w trakcie ułożenia: 0,01 s, 0,1 s, pełne sekundy albo ukryty (wynik zawsze z dokładnością do 0,01 s)
- Inspekcja 15 s (WCA) z sygnałem po 8 i 12 s, automatyczne +2 i DNF
- Scramble: 2x2–7x7, 3x3 OH, Pyraminx, Skewb, Megaminx, Square-1, Clock
- Warianty treningowe 3x3: 2-gen (R, U), 2-gen (L, U), 3-gen (R, U, F), LSE (M, U)
- Podgląd ułożenia kostki po scramble'u (2x2–7x7)
- Kostka 3D „Jak pomieszać”: animacja scramble'a ruch po ruchu z opisem każdego ruchu (2x2–7x7)
- Statystyki: najlepszy czas, średnia, mo3, ao5, ao12, ao50, ao100, ao1000 i wykres
- Kary +2 i DNF, usuwanie czasów, szczegóły każdego ułożenia
- Trening (zakładka w panelu): 2-look OLL (10 algorytmów) i PLL (21); algorytm krok po kroku z opisem ruchów i regulowanym tempem animacji z losowym obrotem góry, przycisk „Poprzedni”, podsumowanie w statystykach
- Trener F2L: 41 przypadków na kostce 3D (biały na dole), ruchy do ustawienia, czas, algorytm z animacją, częstsze losowanie wolniejszych przypadków
- Osiągnięcia (34 odznaki), seria dni z rzędu i animacja nowego rekordu (pojedynczy, ao5, ao12)
- Zaawansowane statystyki: historia dni, rozkład czasów, rekordy z datami, kalendarz aktywności, porównanie sesji
- Passa (dni z rzędu) jak w aplikacjach do nauki języków: licznik na pasku i animacja płomienia po pierwszym ułożeniu dnia
- Codzienne przypomnienie o treningu w aplikacji na Androida (różne teksty o passie, wieczorne „ostatnia szansa”; nie przychodzi, jeśli tego dnia już układałeś)
- Timer Stackmat (SpeedStacks Gen3/Gen4/Gen5 i zgodne) przez kabel do wejścia mikrofonowego: start i stop na macie, czas na żywo, automatyczny zapis ułożenia (komputer w przeglądarce Chrome/Edge/Firefox, także aplikacja na Androida)
- Ręczne wpisywanie czasów (np. z timera Stackmat): 1234 = 12.34, 10523 = 1:05.23, z karą +2/DNF
- Usuwanie wielu czasów naraz i całej sesji, z możliwością cofnięcia
- Sesje: tworzenie, zmiana nazwy, usuwanie, eksport i import do pliku JSON
- 6 motywów kolorystycznych, tryb pełnoekranowy, tryb skupienia
- Na telefonie dolny panel, który można schować lub wysunąć (stuknięcie albo przeciągnięcie)

Czasy zapisują się w pamięci przeglądarki.

## Skróty
- `Spacja` – start/stop
- `Esc` – anuluj inspekcję
- dowolny klawisz – zatrzymanie czasu

## Narzędzia
- `python3 tools/build_preview.py wyjście.html` – cała aplikacja w jednym pliku HTML
- `node tools/stackmat_test.js` – test dekodera Stackmata na sztucznym sygnale
- `node tools/f2l_verify.js`, `node tools/ll_verify.js` – sprawdzenie algorytmów F2L, OLL i PLL na symulatorze

## Uruchomienie
Wystarczy otworzyć `index.html` w przeglądarce. Strona nie wymaga instalacji ani serwera,
więc można ją opublikować na GitHub Pages.

Czcionka cyfrowa: [DSEG](https://www.keshikan.net/fonts-e.html) (SIL Open Font License 1.1).
