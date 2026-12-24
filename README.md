# ZiemKotujemy.NA

Serwis plików z polskim interfejsem i zdjęciem kota z przezroczystym tłem. Użytkownicy zakładają konta, logują się i pobierają pliki. Tylko konto Ziemkot może dodawać i usuwać pliki. Każdy plik ma nazwę oraz opcjonalny opis i zdjęcie.

## Wdrożenie na Netlify

1. Umieść zawartość tego folderu w repozytorium Git i połącz je z projektem Netlify.
2. W ustawieniach projektu dodaj zmienną środowiskową dostępną dla Functions:
   - `ZIEMKOT_PASSWORD` — wybrane przez Ciebie hasło konta Ziemkot, minimum 8 znaków.
   - `SESSION_SECRET` — opcjonalnie, własny losowy ciąg co najmniej 32 znaków. Bez niego strona sama wygeneruje klucz sesji i zapisze go w Netlify Blobs.
3. Uruchom wdrożenie. Konfiguracja w `netlify.toml` wskazuje folder publiczny i funkcje.
4. Zaloguj się jako `Ziemkot` przy użyciu ustawionego hasła. Panel dodawania plików pojawi się w bibliotece.

Nie zapisuj haseł ani sekretu w repozytorium. Po zmianie zmiennych wykonaj nowe wdrożenie. Dane kont i pliki są przechowywane w Netlify Blobs. Samo otwarcie HTML lub opublikowanie wyłącznie folderu public nie uruchomi funkcji.

## Podgląd lokalny

Plik `public/index.html` można otworzyć w przeglądarce, aby obejrzeć wygląd. Logowanie i pliki wymagają funkcji Netlify. Do lokalnego uruchomienia z funkcjami użyj Netlify CLI i polecenia `netlify dev` po instalacji zależności oraz ustawieniu zmiennych.

## Zakres

- Limit pojedynczego pliku wynosi 100 MB. Pliki są wysyłane i pobierane w częściach po 4 MB, bo jedno żądanie do funkcji Netlify może mieć najwyżej 6 MB.
- Zdjęcia są przed wysłaniem zmniejszane w przeglądarce do 1000 pikseli.
- Nick Ziemkot jest zarezerwowany. Pozostałe konta mogą się rejestrować samodzielnie.
- Biblioteka jest dostępna po zalogowaniu. Wyszukiwanie działa po nazwie i opisie.
- Przed udostępnieniem większej grupie odbiorców warto zaplanować ograniczanie prób logowania, odzyskiwanie kont i kopie zapasowe.

Dokumentacja platformy
- https://docs.netlify.com/build/data-and-storage/netlify-blobs/
- https://docs.netlify.com/build/functions/environment-variables/
