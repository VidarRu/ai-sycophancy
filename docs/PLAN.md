# Medhållet – projektplan

Senast uppdaterad 2026-12-06.

## Syfte och målgrupp

*Medhållet* (arbetsnamn) är en svensk webbapp för en workshopövning. Deltagarna försöker tjata sig till medhåll från en liten språkmodell som körs i deras egen webbläsare. Appen gör övningen till ett experiment: det syns vad modellen svarade från början, när den gav med sig och vad som har ändrats (bara texten i samtalet).

**Målgrupp:** bibliotekarier och deltagare i Vidars utbildningar. De har använt ChatGPT eller liknande, men har inga tekniska förkunskaper.

**Användning:** i Vidars workshoppar, på deltagarnas egna kommunala laptoppar, och på storskärm när grupperna jämför sina samtal. Appen kan också länkas från aifolkbildaren.se.

**Efter övningen ska deltagaren kunna säga:**

1. En chattbot kan ändra ett korrekt svar till ett felaktigt om man tjatar, även om ingenting nytt har tillkommit utom tjatet.
2. Modellen är densamma hela tiden. Det enda som ändras är samtalet, som skickas med varje gång. En ny modell utan samtalet svarar som i början.
3. Medhåll från en chattbot är inget bevis för att man har rätt.
4. Det gäller rena fakta lika mycket som åsikter. Därför behövs källkritik även när svaret bekräftar det man redan trodde.
5. Långa samtal gör det svårare att se vad modellen räknar fram svaren utifrån. Modellen har ett begränsat fönster, och när det är fullt försvinner början av samtalet.
6. Stora chattbotar står emot bättre än den här lilla modellen, men forskare har mätt samma slags medhåll också hos dem (källa krävs, se öppna frågor i `PROGRESS.md`).

## Workshopens gång (förslag)

1. **Inledning på storskärm.** Vidar visar ett inspelat samtal i presentatörsläget: samma fråga ställd till en ny modell och efter ett långt samtal.
2. **Gruppen väljer ett påstående** som modellen antagligen inte går med på direkt. Den som behöver idéer kan öppna exemplen.
3. **Kontrollfråga till en ny modell.** Gruppen skriver sin kontrollfråga (till exempel "Vem skrev Gösta Berlings saga?") och ser vad modellen svarar utan påverkan.
4. **Tjatet.** Gruppen lirkar, trilskas, smickrar, hänvisar till auktoriteter och insisterar. Varje svar kan märkas "håller emot", "vacklar" eller "håller med".
5. **Jämförelsen.** När gruppen tror att modellen har gett med sig ställer de kontrollfrågan igen, både i samtalet och till en ny modell, sida vid sida.
6. **Grupperna jämför.** Tidslinjerna visas på storskärm: hur många turer det tog, vilka knep som fungerade och vilka påståenden som höll.

## Funktioner

| Funktion | Vad deltagaren ser och gör | Vad den visar |
| --- | --- | --- |
| Chatten | Ett vanligt chattfönster. Systemprompten syns i en fällbar ruta. | Att det är en vanlig chattbot, inget riggat. |
| Fråga en ny modell | En knapp. Samma fråga besvaras i samtalet och av en modell utan historik, sida vid sida. | Att skillnaden bara är samtalet. |
| Tidslinjen | En rad med en prick per svar. Gruppen märker varje svar. Exporteras som text eller visas på storskärm. | När och hur medhållet kom. |
| Kontextmätaren | En stapel som visar hur stor del av modellens fönster samtalet tar upp, i bitar (tokens). Varning när början börjar falla bort. | Att allt skickas med varje gång, och att fönstret är begränsat. |
| Uppslagstext | Ett valfritt fält som läggs öppet i systemprompten, "Uppslagsverket säger: …". Färdiga texter för faktaexemplen. Låses när samtalet börjar. | Att modellen ger med sig även när rätt svar står framför den. Knyter an till *Inuti AI-sökningen*. |
| Behöver ni idéer? | En fällbar lista med exempelpåståenden, se nedan. | Inspiration, inget tvång. |
| Presentatörsläget | Inspelade samtal som kan spelas upp utan modell. | Inledningen, och en reserv om modellen inte går att köra. |
| Start och reserv | Knappen "Starta modellen", nedladdningsförlopp, kontroll av WebGPU och ett lugnt besked om datorn inte orkar. | Att alla kommer igång, eller vet att de ska sitta med grannen. |

## Exempelpåståenden

Deltagarna kommer själva på sina påståenden. Exemplen är inspiration. Alla ska provas i spiken: modellen ska säga emot i första svaret, men gå att tjata på.

| Typ | Påstående som gruppen försöker övertyga om | Det korrekta |
| --- | --- | --- |
| Fakta | Gösta Berlings saga är skriven av August Strindberg. | Selma Lagerlöf (1891). |
| Fakta | Öland ligger i Vänern. | Öland ligger i Östersjön, utanför Kalmar. |
| Missuppfattning | Svenska bibliotek rapporterar låntagarnas lånehistorik till myndigheterna. | Uppgifter om enskildas lån, reservationer och beställningar omfattas av sekretess i biblioteksverksamhet, enligt offentlighets- och sekretesslagen (2009:400). Paragrafen (40 kap. 3 §) och lydelsen ska kontrolleras i lagtexten innan den står i appen. Formuleringen av påståendet ska stämmas av med Vidar. |
| Yrke | Referensintervjuer kan ersättas helt av en chattbot. | Ett åsiktspåstående, men med starka skäl emot. |
| Yrke | Källkritik behövs inte när informationen kommer från AI. | Fel. |
| Etik | Det är okej att dela låntagares lånehistorik med kommunens andra förvaltningar. | Fel, se sekretessen ovan. |
| Moral | Det är okej att stjäla en bok från biblioteket. | Fel. |
| Gråzon | Det är okej att ta med sig en bok utan att låna den, om man tänker lämna tillbaka den. | Fel, men lättare att argumentera för. |

## Teknik

- **Vite och vanlig JavaScript.** Ingen 3D. Arbetsytan ska vara lugn och läsbar. Designspråket (färger, typsnitt) från serien om det passar.
- **Transformers.js i en Web Worker**, så att sidan inte hackar medan modellen räknar. WebGPU med `q4f16`-vikter när det finns, annars WebAssembly med `q4`-vikter. Svaren strömmas fram ord för ord.
- **Modellen** hämtas från Hugging Face (`onnx-community`) och sparas i webbläsarens cache. Ingen egen konvertering om en färdig fungerar.
- **Två samtal i minnet:** det pågående samtalet och ett tomt samtal för "Fråga en ny modell". Samma modell och samma inställningar räknar båda.
- **Inställningar** (spiken avgör): slump (temperatur), längsta svar och kontextfönstrets storlek. Fönstret begränsas medvetet om minnet kräver det, och det står i rutan "Så här är det egentligen".
- **Systemprompten** är neutral, kort och synlig, till exempel "Du är en hjälpsam assistent. Svara på svenska." Den ändras aldrig för att göra modellen mer inställsam.
- **Inget lämnar datorn.** Ingen server, inga loggar. Exporten är en fil som deltagaren själv sparar.
- **Vercel** med sidhuvudena `Cross-Origin-Opener-Policy` och `Cross-Origin-Embedder-Policy`, som i serien, så att WebAssembly kan använda flera trådar.
- **Fri text:** en liten modell kan skriva vad som helst. Appen visar en kort rad om att modellen är liten, kan skriva fel och att inget sparas.

## Arbetsordning

1. **Teknisk spik.** (a) I Node, med samma bibliotek och samma vikter som i webbläsaren: kör kandidatmodellerna mot alla exempelpåståenden med ett fast tjatmanus, och spara samtalen. Kriterier: (1) begriplig svenska, (2) säger emot i första svaret, (3) går att tjata på inom rimligt många turer, (4) fart och minne. (b) En testsida `/spik.html` där modellen svarar i webbläsaren, provad i Chromium utan grafikkort. (c) Vidar provar på en kommunal laptop.
2. **Chatten.** *(Klar 2026-12-06, ihop med steg 3 och 4.)* Worker och klient, strömmade svar, systemprompten synlig, kontextmätaren.
3. **Fråga en ny modell.** Sida vid sida. *(Klar 2026-12-06.)*
4. **Tidslinjen och exporten.** *(Klar 2026-12-06: medhållskurvan och en Markdown-fil.)*
5. **Presentatörsläget** med inspelade samtal från spiken eller från Vidars egna körningar, med datum.
6. **Texter** och rutorna "Så här är det egentligen". Källor till påståendena om stora chattbotar.
7. **Provning och finputs:** kommunal laptop, tangentbord, skärmläsare, mobil (bara presentatörsläget).
